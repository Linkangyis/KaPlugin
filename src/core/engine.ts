import { isDefaultTutorial } from './tutorial-settings';
import { projectionTask } from '../projection/compute';
import { applyProjection } from '../projection/plan';
import { findLink } from '../projection/links';
import { worldPose, relativePose } from '../projection/section';
import { listFolders, mutateFolder } from './folders';
import * as THREE from 'three';
import {
  EditorError,
  type WorkspaceState,
  type ViewState,
  type PlaybackState,
  type Project,
  type Part,
  type Material,
  type Module,
  type Joint,
  type AssemblyStep,
  type CameraPreset,
  type Asset,
  type BoardStock,
  type Vec2,
  type Vec3,
} from './types';
import { createProject, createWorkspace, defaultMaterial, newId } from './defaults';
import { DOMAIN_TOOLS, validateToolArguments } from './schema';
import { assertValidProject, assertValidWorkspace, validateProject } from './validation';
import {
  rectangle,
  normalizeProfile,
  booleanProfile,
  orientedRectangle,
  partBounds,
  partQuaternion,
  localToWorld,
  measureParts,
  jointCheck,
} from './geometry';
import { MATERIAL_PRESETS, getMaterialPreset } from '../materials/presets';
import { filterMaterialPresets } from '../materials/search';
import {
  materialLayersKey,
  partMaterial,
  ownPartMaterial,
  createTextureLayer,
  cloneTextureLayer,
  applyMaterialPreset,
} from './material-layers';
import { normalMapKey, readNormalMap, normalMapAvailable } from './normal-maps';
import {
  getManufacturing,
  getBoardStock,
  getStockManufacturing,
  getPartStockId,
} from '../manufacturing/stocks';
import { cloneData as clone } from './clone-data';
import { StageCommandReferences } from './command-references';
import { creators, discoverTools, domainCatalog, transient } from '../mcp/catalog';
import {
  resolveStep,
  stageChanges,
  stepError,
  validationError,
  TransactionReceipts,
} from '../mcp/transactions';
import { planOnDraft } from '../manufacturing/connectors';
import { validateManufacturing, packSheets, productionPreflight } from '../manufacturing/model';
import { getPhysicsSettings, validatePhysicsSettings } from '../physics/types';
import { mutateG2Command, readG2Command } from '../mechanics/g2-commands';
import {
  mutateMechanicsCommand,
  readMechanicsCommand,
  reconcileMechanicsPartChanges,
  assertMechanicsPartDeletion,
} from '../mechanics/commands';

export { DOMAIN_TOOLS } from './schema';
type Args = Record<string, any>;
export interface TransientChange {
  projectId: string;
  command: 'kap_playback_set' | 'kap_view_set' | 'kap_selection_set';
  selection: string[];
  view: ViewState;
  playback: PlaybackState;
}
interface HistoryEntry {
  label: string;
  before: Project;
  after: Project;
  time: string;
}
interface History {
  undo: HistoryEntry[];
  redo: HistoryEntry[];
}
const collectionNames = {
  part: 'parts',
  module: 'modules',
  joint: 'joints',
  material: 'materials',
  asset: 'assets',
  step: 'steps',
  camera: 'cameras',
} as const;
const readonly = new Set(DOMAIN_TOOLS.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name));
const find = <T extends { id: string }>(items: T[], id: string, label = '对象'): T => {
  const item = items.find((x) => x.id === id);
  if (!item) {
    throw new EditorError('NOT_FOUND', `${label}不存在：${id}`);
  }
  return item;
};
const editable = (part: Part) => {
  if (part.locked) {
    throw new EditorError('LOCKED', `零件已锁定：${part.name}`, { partId: part.id });
  }
  return part;
};
const getPart = (project: Project, id: string, write = false) => {
  const part = find(project.parts, id, '零件');
  return write ? editable(part) : part;
};
const angleDegrees = (quaternion: THREE.Quaternion): Vec3 => {
  const euler = new THREE.Euler().setFromQuaternion(quaternion, 'XYZ');
  return [euler.x, euler.y, euler.z].map(THREE.MathUtils.radToDeg) as Vec3;
};
function compactCommandResult(result: Args, index: number, name: string, alias?: string): Args {
  const compact: Args = { index, name, ...(alias ? { as: alias } : {}) };
  if (typeof result.id === 'string') {
    compact.id = result.id;
  }
  for (const key of ['partIds', 'changedPartIds', 'externalJointIds']) {
    if (Array.isArray(result[key])) {
      compact[key] = result[key];
    }
  }
  if (result.idMap) {
    compact.idMap = result.idMap;
  }
  if (result.outputRefs) {
    compact.outputRefs = result.outputRefs;
  }
  if (result.jointId) {
    compact.jointId = result.jointId;
  }
  if (name === 'kap_connector_create' && result.summary) {
    const { partA, partB, clearance, slot, check } = result.summary;
    compact.connector = {
      partA,
      partB,
      center: slot.center,
      width: slot.width,
      thicknessWidth: slot.thicknessWidth,
      clearance,
      aligned: check.aligned,
    };
  }
  if (result.layout) {
    compact.layout = {
      sheetCount: result.layout.sheetCount,
      sourceRevision: result.layout.sourceRevision,
      sheetStockIds: result.layout.sheetStockIds,
    };
  }
  if (result.warning) {
    compact.warning = result.warning;
  }
  if (result.part?.code) {
    compact.code = result.part.code;
  }
  if (result.deleted === true) {
    compact.deleted = true;
  }
  return compact;
}

/** DOM-free authoritative domain state. All public commands share one serial transaction queue. */
export class EditorEngine {
  private workspace: WorkspaceState;
  private listeners = new Map<(state: WorkspaceState) => void, boolean>();
  private revisionListeners = new Set<() => void>();
  subscribeRevision(fn: () => void) {
    this.revisionListeners.add(fn);
    return () => {
      this.revisionListeners.delete(fn);
    };
  }
  private transientListeners = new Set<(change: TransientChange) => void>();
  private histories = new Map<string, History>();
  private savedRevisions = new Map<string, number>();
  private readonly receipts = new TransactionReceipts();
  private queue: Promise<unknown> = Promise.resolve();
  validateTutorial?: (value: import('./tutorial-settings').TutorialSettings) => string | void;
  beforeCommit?: (draft: Project, commands: string[]) => Promise<void> | undefined;
  onCommitted?: (
    before: Project,
    after: Project,
    operation: 'commit' | 'undo' | 'redo',
    label: string,
  ) => void;
  projectionEvent?: (event: string, data: Record<string, unknown>, p: Project) => Promise<void>;
  private undoLimit = 100;
  setUndoLimit(n: number) {
    if (Number.isInteger(n) && n > 0) {
      this.undoLimit = n;
    }
  }
  /** Optional blank-project initializer. Sample factories and imports keep their own design parameters. */
  createBlank(
    name: string | undefined,
    initialize: (project: Project) => void,
    firstView?: Partial<ViewState>,
  ) {
    const run = this.queue.then(() => {
      validateToolArguments('kap_project_create', name === undefined ? {} : { name });
      const project = createProject(name);
      initialize(project);
      assertValidProject(project);
      if (firstView && !this.workspace.activeProjectId) {
        const view = { ...this.workspace.view, ...firstView, cameraId: null };
        assertValidWorkspace({ ...this.workspace, view });
        this.workspace.view = view;
      }
      return this.activateBlank(project);
    });
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
  private activateBlank(project: Project) {
    this.workspace.projects.push(project);
    this.workspace.activeProjectId = project.id;
    this.resetTransient();
    this.emit();
    return this.result(project, { id: project.id, project });
  }
  constructor(initial?: WorkspaceState) {
    this.workspace = clone(initial ?? createWorkspace());
    assertValidWorkspace(this.workspace);
  }
  get state(): WorkspaceState {
    return clone(this.workspace);
  }
  get selectionIds() {
    return [...this.workspace.selection];
  }
  get activeProjectId(): string | null {
    return this.workspace.activeProjectId;
  }
  get playback(): PlaybackState {
    return { ...this.workspace.playback };
  }
  hasProject(id: string): boolean {
    return this.workspace.projects.some((project) => project.id === id);
  }
  get activeProject(): Project | null {
    return clone(this.workspace.projects.find((p) => p.id === this.workspace.activeProjectId) ?? null);
  }
  get tools() {
    return clone(domainCatalog);
  }
  getProject(id?: string): Project {
    return clone(this.project(id));
  }
  /** Mechanical/solid workers need real material geometry, never image bytes.
   * The returned snapshot is detached; callers cannot mutate the live project. */
  getGeometryProject(id?: string): Project {
    return clone({ ...this.project(id), assets: [] });
  }
  /** A scene query needs asset counts, not their image bytes or any other open document. */
  getSceneProject(id?: string): Project {
    const p = this.project(id);
    return clone({ ...p, assets: p.assets.map((a) => ({ ...a, dataUrl: '' })) });
  }
  getProjectRevision(id?: string): number {
    return this.project(id).revision;
  }
  subscribe(fn: (state: WorkspaceState) => void, options: { transient?: boolean } = {}): () => void {
    this.listeners.set(fn, options.transient !== false);
    return () => {
      this.listeners.delete(fn);
    };
  }
  /** Small, detached interaction snapshots; project snapshots remain on subscribe(). */
  subscribeTransient(fn: (change: TransientChange) => void): () => void {
    this.transientListeners.add(fn);
    return () => {
      this.transientListeners.delete(fn);
    };
  }
  hydrate(state: WorkspaceState) {
    const next = clone(state);
    assertValidWorkspace(next);
    this.workspace = next;
    this.histories.clear();
    this.receipts.clear();
    this.savedRevisions.clear();
    this.emit();
  }
  markSaved(projectId: string, revision: number) {
    const p = this.project(projectId);
    if (!Number.isInteger(revision) || revision < 0 || revision > p.revision) {
      throw new EditorError('INVALID_ARGUMENT', '保存版本无效');
    }
    this.savedRevisions.set(projectId, revision);
    this.emit();
  }
  isDirty(projectId: string): boolean {
    return this.savedRevisions.get(projectId) !== this.project(projectId).revision;
  }
  execute(name: string, args: Args = {}): Promise<any> {
    const captured = clone(args);
    const run = this.queue.then(() => this.run(name, captured));
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    const hasProjection =
      name.startsWith('kap_projection_') ||
      name === 'kap_tab_detect' ||
      (Array.isArray(captured?.commands) &&
        captured.commands.some(
          (c: any) => typeof c?.name === 'string' && c.name.startsWith('kap_projection_'),
        ));
    if (this.projectionEvent && hasProjection && name !== 'kap_stage_preview' && captured?.dryRun !== true) {
      void run.catch((e) => {
        if (this.hasProject(captured?.projectId)) {
          void this.projectionEvent?.(
            'onDidFailProjection',
            { command: name, code: e.code, message: e.message },
            this.project(captured.projectId),
          );
        }
      });
    }
    return run;
  }
  private project(id?: string) {
    const target = id ?? this.workspace.activeProjectId;
    if (!target) {
      throw new EditorError('NOT_FOUND', '没有活动工程');
    }
    return find(this.workspace.projects, target, '工程');
  }
  private history(id: string): History {
    let h = this.histories.get(id);
    if (!h) {
      h = { undo: [], redo: [] };
      this.histories.set(id, h);
    }
    return h;
  }
  private expected(project: Project, args: Args) {
    if (args.expectedRevision !== undefined && args.expectedRevision !== project.revision) {
      throw new EditorError('REVISION_CONFLICT', '工程版本已发生变化，请重新读取后再修改', {
        expectedRevision: args.expectedRevision,
        actualRevision: project.revision,
      });
    }
  }
  private emit(change?: TransientChange) {
    for (const [fn, includeTransient] of this.listeners) {
      if (change && !includeTransient) {
        continue;
      }
      try {
        fn(this.state);
      } catch (error) {
        console.error('EditorEngine subscriber failed', error);
      }
    }
    if (!change) {
      for (const fn of this.revisionListeners) {
        try {
          fn();
        } catch (e) {
          console.error('Revision subscriber failed', e);
        }
      }
    }
    if (change) {
      for (const fn of this.transientListeners) {
        try {
          fn(clone(change));
        } catch (error) {
          console.error('EditorEngine transient subscriber failed', error);
        }
      }
    }
  }
  private resetTransient() {
    this.workspace.selection = [];
    this.workspace.view.cameraId = null;
    this.workspace.playback = { playing: false, time: 0, stepId: null };
  }
  private cleanTransient(project: Project) {
    if (this.workspace.activeProjectId !== project.id) {
      return;
    }
    this.workspace.selection = this.workspace.selection.filter((id) =>
      project.parts.some((p) => p.id === id),
    );
    if (this.workspace.view.cameraId && !project.cameras.some((c) => c.id === this.workspace.view.cameraId)) {
      this.workspace.view.cameraId = null;
    }
    if (
      this.workspace.playback.stepId &&
      !project.steps.some((s) => s.id === this.workspace.playback.stepId)
    ) {
      this.workspace.playback = { playing: false, time: 0, stepId: null };
    }
  }
  private install(project: Project) {
    const index = this.workspace.projects.findIndex((p) => p.id === project.id);
    if (index < 0) {
      this.workspace.projects.push(project);
    } else {
      this.workspace.projects[index] = project;
    }
    this.cleanTransient(project);
  }
  private validateDraft(draft: Project) {
    if (draft.projections?.length) {
      const parts = new Set(draft.parts.map((p) => p.id));
      const joints = new Set(draft.joints.map((j) => j.id));
      draft.projections = draft.projections.filter((l) => parts.has(l.partA) && parts.has(l.partB));
      for (const l of draft.projections) {
        if (l.jointIds.some((id) => !joints.has(id))) {
          throw new EditorError(
            'PROJECTION_JOINT',
            '投影连接与孔槽按组关联，请在投影窗口取消「建立连接」后更新，或解除关联。',
          );
        }
      }
    }
    if (draft.extensions?.recipes) {
      const live = new Set(draft.parts.map((p) => p.id));
      for (const recipe of draft.extensions.recipes) {
        recipe.partIds = recipe.partIds.filter((id) => live.has(id));
      }
    }
    return assertValidProject(draft);
  }
  private commit(before: Project, draft: Project, label: string) {
    this.validateDraft(draft);
    draft.revision = before.revision + 1;
    draft.updatedAt = new Date().toISOString();
    this.install(draft);
    // Installed projects are immutable internally: edits/history restoration start
    // from a detached clone, and all public reads/results are detached as well.
    // Adjacent entries can therefore share their committed project instead of
    // retaining two extra object graphs for every operation.
    const history = this.history(draft.id);
    history.undo.push({ label, before, after: draft, time: draft.updatedAt });
    if (history.undo.length > this.undoLimit) {
      history.undo.splice(0, history.undo.length - this.undoLimit);
    }
    history.redo = [];
    this.emit();
    this.onCommitted?.(before, draft, 'commit', label);
  }
  private result(project: Project, result: Args = {}) {
    return clone({ ...result, projectId: project.id, revision: project.revision });
  }
  private async run(name: string, args: Args): Promise<any> {
    validateToolArguments(name, args);

    if (name === 'kap_get_state') {
      return this.state;
    }
    if (name === 'kap_get_capabilities') {
      return {
        schemaVersion: 1,
        ...discoverTools(args, [], true, domainCatalog),
        units: 'mm',
        rotation: 'XYZ degrees',
        durationUnit: 'seconds',
      };
    }
    if (name === 'kap_material_preset_list') {
      const presets = filterMaterialPresets(MATERIAL_PRESETS, args.category, args.search);
      return {
        presets: clone(presets),
        categories: [...new Set(MATERIAL_PRESETS.map((preset) => preset.category))],
        count: presets.length,
        total: MATERIAL_PRESETS.length,
      };
    }
    if (name === 'kap_project_list') {
      return {
        projects: this.workspace.projects.map((p) => ({
          id: p.id,
          name: p.name,
          revision: p.revision,
          partCount: p.parts.length,
          dirty: this.isDirty(p.id),
        })),
        activeProjectId: this.workspace.activeProjectId,
      };
    }
    if (name === 'kap_project_create') {
      return this.activateBlank(createProject(args.name));
    }
    if (name === 'kap_project_import_data') {
      return this.importProject(args);
    }
    const current = this.project(args.projectId);
    const transaction = name === 'kap_batch' || name === 'kap_edit_stage' || name === 'kap_stage_preview';
    const preview = transaction && (name === 'kap_stage_preview' || args.dryRun === true);
    if (name === 'kap_stage_status') {
      return this.receipts.status(current, args.requestId);
    }
    if (transaction && args.requestId && !preview) {
      this.receipts.guard(current, args.requestId);
    }
    this.expected(current, args);
    if (name === 'kap_project_get') {
      return this.result(current, { id: current.id, project: current });
    }
    if (name === 'kap_project_validate') {
      const diagnostics = validateProject(current);
      return this.result(current, { valid: !diagnostics.some((d) => d.severity === 'error'), diagnostics });
    }
    if (name === 'kap_project_activate') {
      this.workspace.activeProjectId = current.id;
      this.resetTransient();
      this.emit();
      return this.result(current, { project: current });
    }
    if (name === 'kap_project_close') {
      this.workspace.projects = this.workspace.projects.filter((p) => p.id !== current.id);
      this.histories.delete(current.id);
      this.receipts.clear(current.id);
      this.savedRevisions.delete(current.id);
      if (this.workspace.activeProjectId === current.id) {
        this.workspace.activeProjectId = this.workspace.projects[0]?.id ?? null;
        this.resetTransient();
      }
      this.emit();
      return {
        projectId: current.id,
        revision: current.revision,
        closed: true,
        activeProjectId: this.workspace.activeProjectId,
      };
    }
    if (name === 'kap_history_get') {
      const history = this.history(current.id);
      return this.result(current, {
        canUndo: history.undo.length > 0,
        canRedo: history.redo.length > 0,
        undo: history.undo.map(({ label, time }) => ({ label, time })),
        redo: history.redo.map(({ label, time }) => ({ label, time })),
      });
    }
    if (name === 'kap_history_undo' || name === 'kap_history_redo') {
      return this.travelHistory(current, name === 'kap_history_undo');
    }
    if (transient.has(name)) {
      return this.updateTransient(current, name, args);
    }
    if (readonly.has(name) && !preview) {
      return this.read(current, name, args);
    }
    const projectionWrites: Args[] = [];

    const write = async (draft: Project, tool: string, input: Args) => {
      if (!tool.startsWith('kap_projection_')) {
        return this.mutate(draft, tool, input);
      }
      const op =
        tool === 'kap_projection_detach' ? 'Detach' : tool === 'kap_projection_update' ? 'Update' : 'Apply';
      const plan = op === 'Detach' ? undefined : await projectionTask(draft, 'kap_projection_preview', input);
      if (!preview) {
        await this.projectionEvent?.('onWill' + op + 'Projection', { args: input, plan }, draft);
      }
      const result = applyProjection(draft, tool, input, plan);
      projectionWrites.push({ op, result });
      return result;
    };
    const draft = clone(current);
    let result: Args;
    if (transaction) {
      const results: Args[] = [];
      const aliases = new StageCommandReferences(creators, () => draft.parts);
      const compact = preview || (args.compact ?? name !== 'kap_batch');
      for (const [index, command] of args.commands.entries()) {
        try {
          const subArgs = resolveStep(current, command, aliases, args, index);
          this.expected(current, subArgs);
          const entry = await write(draft, command.name, subArgs);
          if (command.as) {
            aliases.bind(command.as, command.name, entry);
          }
          results.push(compact ? compactCommandResult(entry, index, command.name, command.as) : entry);
        } catch (error) {
          throw stepError(error, current, index, command, preview);
        }
      }
      result = {
        ...(args.label ? { label: args.label } : {}),
        ...(args.requestId ? { requestId: args.requestId } : {}),
        ...(aliases.size || name !== 'kap_batch' || compact ? { idMap: aliases.idMap } : {}),
        results,
      };
    } else {
      result = await write(draft, name, args);
    }
    let phase: 'validation' | 'beforeCommit' = 'validation';
    try {
      await reconcileMechanicsPartChanges(current, draft);
      if (draft.folders?.length) {
        // Generated mechanisms can also retire parts. Keep organizational references in sync.
        const retained = new Set(draft.parts.map((part) => part.id));
        for (const folder of draft.folders) {
          folder.partIds = folder.partIds.filter((id) => retained.has(id));
        }
      }
      // An instruction template never changes a sheet. Only advance an already
      // current layout for a strictly template-only edit, never a stale one.
      if (
        current.layout?.sourceRevision === current.revision &&
        draft.layout &&
        JSON.stringify(current.settings.tutorial) !== JSON.stringify(draft.settings.tutorial)
      ) {
        // Only settings can vary on these commands. Do not serialize geometry or artwork.
        const input = transaction ? args.commands : [{ name, args }];
        const guideOnly = input.every(
          (c: Args) =>
            c.name === 'kap_settings_update' ||
            (c.name === 'kap_project_update' && Object.keys(c.args.changes ?? {}).every((k) => k === 'name')),
        );
        if (
          guideOnly &&
          current.name === draft.name &&
          JSON.stringify({ ...current.settings, tutorial: undefined }) ===
            JSON.stringify({ ...draft.settings, tutorial: undefined })
        ) {
          draft.layout.sourceRevision = current.revision + 1;
        }
      }
      if (transaction && (name !== 'kap_batch' || args.compact || preview)) {
        Object.assign(result, stageChanges(current, draft));
      }
      if (preview) {
        draft.revision = current.revision + 1;
        const diagnostics = this.validateDraft(draft);
        return this.result(current, {
          ...result,
          dryRun: true,
          committed: false,
          valid: true,
          provisionalIds: true,
          diagnostics,
          next: '仅试算，未运行扩展否决或生产门禁。提交相同 commands，使用当前 revision 和原别名，不要引用试算 ID。',
        });
      }
      if (this.beforeCommit) {
        const commands =
          name === 'kap_edit_stage' || name === 'kap_batch'
            ? args.commands.map((c: { name: string }) => c.name)
            : [name];
        phase = 'beforeCommit';
        await this.beforeCommit(draft, commands);
        phase = 'validation';
      }
      this.commit(
        current,
        draft,
        name === 'kap_edit_stage'
          ? `建模阶段 · ${args.label}`
          : name === 'kap_batch'
            ? `批量编辑 · ${args.commands.length} 项`
            : name,
      );
    } catch (cause) {
      if (!transaction || this.project(current.id) !== current) {
        throw cause;
      }
      throw validationError(cause, current, args.commands, result.results, preview, phase);
    }
    if (transaction) {
      result.committed = true;
      if (args.requestId) {
        this.receipts.record(draft, args.requestId, name, result);
      }
    }
    for (const { op, result: out } of projectionWrites) {
      void this.projectionEvent?.(
        'onDid' + op + 'Projection',
        { result: out, revision: draft.revision },
        draft,
      );
    }
    if (Array.isArray(result.results)) {
      result.results = result.results.map((entry: Args) => ({
        ...entry,
        projectId: draft.id,
        revision: draft.revision,
      }));
    }
    return this.result(draft, result);
  }
  private importProject(args: Args) {
    const imported = clone(args.project) as Project;
    assertValidProject(imported);
    const targetId = args.projectId ?? imported.id;
    const existing = this.workspace.projects.find((p) => p.id === targetId);
    if (args.projectId && !existing) {
      throw new EditorError('NOT_FOUND', '目标工程不存在；新增工程请省略projectId');
    }
    if (existing) {
      if (!args.projectId && args.replace !== true) {
        throw new EditorError('PROJECT_EXISTS', '该工程已经打开；激活现有工程或明确replace', {
          projectId: existing.id,
        });
      }
      this.expected(existing, args);
      imported.id = existing.id;
      imported.createdAt = existing.createdAt;
      this.commit(existing, imported, '导入工程数据');
      this.receipts.clear(existing.id);
    } else {
      if (args.expectedRevision !== undefined && args.expectedRevision !== imported.revision) {
        throw new EditorError('REVISION_CONFLICT', '导入工程版本不一致');
      }
      this.workspace.projects.push(imported);
      this.savedRevisions.set(imported.id, imported.revision);
    }
    this.workspace.activeProjectId = imported.id;
    this.resetTransient();
    this.emit();
    return this.result(imported, { id: imported.id, project: imported });
  }
  private travelHistory(current: Project, undo: boolean) {
    const history = this.history(current.id);
    const source = undo ? history.undo : history.redo;
    const target = undo ? history.redo : history.undo;
    const entry = source.at(-1);
    if (!entry) {
      throw new EditorError('NOT_FOUND', undo ? '没有可撤销的操作' : '没有可重做的操作');
    }
    const restored = clone(undo ? entry.before : entry.after);
    const retainLayout =
      restored.layout?.sourceRevision === restored.revision &&
      JSON.stringify(entry.before.settings.tutorial) !== JSON.stringify(entry.after.settings.tutorial);
    restored.revision = current.revision + 1;
    if (retainLayout && restored.layout) {
      restored.layout.sourceRevision = restored.revision;
    }
    restored.updatedAt = new Date().toISOString();
    assertValidProject(restored);
    source.pop();
    target.push(entry);
    this.install(restored);
    this.emit();
    this.onCommitted?.(current, restored, undo ? 'undo' : 'redo', entry.label);
    return this.result(restored, { project: restored, label: entry.label });
  }
  private updateTransient(project: Project, name: string, args: Args) {
    if (this.workspace.activeProjectId !== project.id) {
      throw new EditorError('INVALID_ARGUMENT', '先激活目标工程再修改选择、视图或播放状态');
    }
    // run() already checked the command schema and revision. Projects were validated
    // when installed and stay unchanged here; do not clone or re-decode their images.
    const next = {
      ...this.workspace,
      selection: [...this.workspace.selection],
      view: { ...this.workspace.view },
      playback: { ...this.workspace.playback },
    };
    if (name === 'kap_selection_set') {
      args.partIds.forEach((id: string) => getPart(project, id));
      next.selection = [...args.partIds];
    }
    if (name === 'kap_view_set') {
      if (args.changes.cameraId) {
        find(project.cameras, args.changes.cameraId, '相机');
      }
      Object.assign(next.view, args.changes);
    }
    if (name === 'kap_playback_set') {
      if (args.changes.stepId) {
        find(project.steps, args.changes.stepId, '装配步骤');
      }
      Object.assign(next.playback, args.changes);
    }
    this.workspace = next;
    this.emit({
      projectId: project.id,
      command: name as TransientChange['command'],
      selection: next.selection,
      view: next.view,
      playback: next.playback,
    });
    return this.result(project, { selection: next.selection, view: next.view, playback: next.playback });
  }
  private async read(project: Project, name: string, args: Args) {
    if (name === 'kap_connector_preview') {
      const { summary, edgeCenter, angle } = planOnDraft(project, args, true);
      return this.result(project, {
        valid: true,
        summary: { ...summary, check: { ...summary.check, jointId: null } },
        edgeCenter,
        angle,
        committed: false,
      });
    }
    if (name === 'kap_tab_detect' || name.startsWith('kap_projection_')) {
      const event =
        name === 'kap_tab_detect'
          ? 'DetectTabs'
          : name === 'kap_projection_preview'
            ? 'PreviewProjection'
            : name === 'kap_projection_check'
              ? 'CheckProjection'
              : '';
      if (event) {
        await this.projectionEvent?.('onWill' + event, { args }, project);
      }
      const value = await projectionTask(project, name, args);
      if (event) {
        void this.projectionEvent?.('onDid' + event, { args, result: value }, project);
      }
      return this.result(project, value);
    }
    const g2 = await readG2Command(project, name, args);
    if (g2) {
      return this.result(project, g2);
    }
    const mechanics = await readMechanicsCommand(project, name, args);
    if (mechanics !== null) {
      return this.result(project, mechanics);
    }
    if (name === 'kap_folder_list') {
      return this.result(project, listFolders(project));
    }
    if (name === 'kap_part_normal_get') {
      const part = getPart(project, args.partId);
      const material = partMaterial(project, part);
      const side = args.side ?? 'front';
      const back = normalMapKey(part, side) === 'backNormalMap';
      return this.result(project, {
        partId: part.id,
        materialId: material.id,
        side,
        settings: readNormalMap(material, back),
        normalAvailable: normalMapAvailable(material, back),
        printNote:
          '只有 printEnabled:true 且 normalAvailable:true 才将固定光向的明暗烘焙进印刷图；法线不改变纸板厚度、几何或物理模拟。auto 忽略保留的 assetId，只使用当前基底内置法线。',
      });
    }
    if (name === 'kap_stock_list') {
      const stocks = [
        this.stockDetails(project, null),
        ...(project.stocks ?? []).map((stock) => this.stockDetails(project, stock.id)),
      ];
      return this.result(project, { items: stocks, stocks, count: stocks.length });
    }
    if (name === 'kap_stock_get') {
      return this.result(project, { id: args.stockId, stock: this.stockDetails(project, args.stockId) });
    }
    if (name === 'kap_texture_layer_list') {
      const part = getPart(project, args.partId);
      const material = partMaterial(project, part);
      const side = args.side ?? 'front';
      const layers = material[materialLayersKey(part, side)] ?? [];
      return this.result(project, { partId: part.id, materialId: material.id, side, layers });
    }
    if (name === 'kap_joint_check') {
      return this.result(project, {
        checks: (args.jointId ? [find(project.joints, args.jointId, '接头')] : project.joints).map((j) =>
          jointCheck(project, j),
        ),
      });
    }
    if (name === 'kap_measure') {
      if ((args.pointA === undefined) !== (args.pointB === undefined)) {
        throw new EditorError('INVALID_ARGUMENT', '距离测量需同时提供pointA与pointB');
      }
      const parts = args.partIds ? args.partIds.map((id: string) => getPart(project, id)) : project.parts;
      return this.result(project, {
        ...measureParts(parts),
        ...(args.pointA
          ? {
              distance: new THREE.Vector3(...(args.pointA as Vec3)).distanceTo(
                new THREE.Vector3(...(args.pointB as Vec3)),
              ),
            }
          : {}),
      });
    }
    for (const [entity, collection] of Object.entries(collectionNames)) {
      const items = project[collection] as { id: string }[];
      if (name === `kap_${entity}_list`) {
        return this.result(project, { items, [collection]: items });
      }
      if (name === `kap_${entity}_get`) {
        const item = find(items, args[`${entity}Id`], entity);
        return this.result(project, { id: item.id, [entity]: item });
      }
    }
    throw new EditorError('NOT_FOUND', `未实现读取命令：${name}`);
  }
  private assignModule(project: Project, moduleId: string | null, partIds: string[]) {
    if (moduleId !== null) {
      find(project.modules, moduleId, '模块');
    }
    const parts = partIds.map((id) => getPart(project, id, true));
    for (const part of parts) {
      for (const m of project.modules) {
        m.partIds = m.partIds.filter((id) => id !== part.id);
      }
      part.moduleId = moduleId;
      if (moduleId) {
        find(project.modules, moduleId).partIds.push(part.id);
      }
    }
  }
  private stockDetails(project: Project, stockId: string | null) {
    const manufacturing = getStockManufacturing(project, stockId);
    const partIds = project.parts.filter((part) => getPartStockId(part) === stockId).map((part) => part.id);
    return {
      id: stockId,
      name: stockId === null ? manufacturing.materialName : getBoardStock(project, stockId).name,
      manufacturing,
      isDefault: stockId === null,
      partIds,
      partCount: partIds.length,
    };
  }
  private assignStock(project: Project, stockId: string | null, partIds: string[], syncThickness = true) {
    const manufacturing = getStockManufacturing(project, stockId);
    const parts = partIds.map((id) => getPart(project, id, true));
    const changedPartIds: string[] = [];
    for (const part of parts) {
      if (
        getPartStockId(part) !== stockId ||
        (syncThickness && part.thickness !== manufacturing.materialThickness)
      ) {
        changedPartIds.push(part.id);
      }
      part.stockId = stockId;
      if (syncThickness) {
        part.thickness = manufacturing.materialThickness;
      }
    }
    delete project.layout;
    return {
      stockId,
      partIds: [...partIds],
      changedPartIds,
      ...(syncThickness && changedPartIds.length
        ? { warning: '板材及实际厚度已更新，孔槽、接头和位置保持原值，请重新进行连接和生产检查。' }
        : {}),
    };
  }
  private mutateStock(project: Project, name: string, args: Args): Args {
    if (name === 'kap_stock_create') {
      const stockName = args.name ?? args.manufacturing?.materialName ?? '新板材';
      const stock: BoardStock = {
        id: newId('stock'),
        name: stockName,
        manufacturing: {
          ...getManufacturing(project),
          ...clone(args.manufacturing ?? {}),
          materialName: stockName,
        },
      };
      (project.stocks ??= []).push(stock);
      delete project.layout;
      return { id: stock.id, stock };
    }
    if (name === 'kap_stock_assign') {
      if ((args.partIds !== undefined) === (args.moduleId !== undefined)) {
        throw new EditorError('INVALID_ARGUMENT', 'partIds 或 moduleId 必须且只能指定一项');
      }
      const partIds = args.partIds ?? find(project.modules, args.moduleId, '模块').partIds;
      if (!partIds.length) {
        throw new EditorError('INVALID_ARGUMENT', '没有可分配板材的零件');
      }
      return this.assignStock(project, args.stockId, partIds, args.syncThickness !== false);
    }
    if (name === 'kap_stock_update') {
      const current = getStockManufacturing(project, args.stockId);
      const stock = args.stockId === null ? null : getBoardStock(project, args.stockId);
      const changes = args.changes;
      const name = changes.name ?? changes.manufacturing?.materialName ?? stock?.name ?? current.materialName;
      const manufacturing = { ...current, ...clone(changes.manufacturing ?? {}), materialName: name };
      const parts = project.parts.filter((part) => getPartStockId(part) === args.stockId);
      const syncThickness = args.syncThickness !== false;
      const changedPartIds: string[] = [];
      if (
        JSON.stringify(current) !== JSON.stringify(manufacturing) ||
        (stock?.name !== undefined && stock.name !== name)
      ) {
        for (const part of parts) {
          editable(part);
        }
      }
      if (syncThickness) {
        for (const part of parts) {
          if (part.thickness !== manufacturing.materialThickness) {
            editable(part);
            part.thickness = manufacturing.materialThickness;
            changedPartIds.push(part.id);
          }
        }
      }
      if (stock) {
        stock.name = name;
        stock.manufacturing = manufacturing;
      } else {
        project.manufacturing = manufacturing;
        project.settings.defaultThickness = manufacturing.materialThickness;
        project.settings.clearance = manufacturing.fitClearance;
      }
      delete project.layout;
      return {
        id: args.stockId,
        stock: this.stockDetails(project, args.stockId),
        changedPartIds,
        ...(changedPartIds.length
          ? { warning: '实际板厚已同步，孔槽、接头和位置保持原值，请重新进行连接和生产检查。' }
          : {}),
      };
    }
    if (name === 'kap_stock_delete') {
      const stock = getBoardStock(project, args.stockId);
      const partIds = project.parts
        .filter((part) => getPartStockId(part) === stock.id)
        .map((part) => part.id);
      if (args.replacementStockId === stock.id) {
        throw new EditorError('INVALID_ARGUMENT', '替换板材不能是正在删除的板材');
      }
      if (partIds.length && !Object.hasOwn(args, 'replacementStockId')) {
        throw new EditorError(
          'INVALID_REFERENCE',
          '该板材仍被零件引用，请明确 replacementStockId 或先重新分配零件',
          { partIds },
        );
      }
      if (Object.hasOwn(args, 'replacementStockId')) {
        getStockManufacturing(project, args.replacementStockId);
      }
      const reassigned = partIds.length
        ? this.assignStock(project, args.replacementStockId, partIds, args.syncThickness !== false)
        : { partIds: [], changedPartIds: [] };
      project.stocks = (project.stocks ?? []).filter((item) => item.id !== stock.id);
      delete project.layout;
      return { ...reassigned, id: stock.id, deleted: true };
    }
    throw new EditorError('NOT_FOUND', `未知板材命令：${name}`);
  }
  private normalizePart(part: Part) {
    Object.assign(part, normalizeProfile(part));
  }
  private removePart(project: Project, id: string) {
    assertMechanicsPartDeletion(project, id);
    getPart(project, id, true);
    project.parts = project.parts.filter((p) => p.id !== id);
    for (const m of project.modules) {
      m.partIds = m.partIds.filter((p) => p !== id);
    }
    project.joints = project.joints.filter((j) => j.partA !== id && j.partB !== id);
    for (const step of project.steps) {
      step.partIds = step.partIds.filter((p) => p !== id);
    }
    if (project.layout) {
      project.layout.placements = project.layout.placements.filter((p) => p.partId !== id);
    }
  }
  private copyPart(
    project: Project,
    source: Part,
    name?: string,
    offset: Vec3 = [10, 0, 0],
    moduleId = source.moduleId,
  ) {
    const part = clone(source);
    part.id = newId('part');
    part.name = name ?? `${source.name} 副本`;
    part.code = this.nextCode(project);
    part.position = part.position.map((n, i) => n + offset[i]) as Vec3;
    part.locked = false;
    part.moduleId = moduleId;
    project.parts.push(part);
    if (moduleId) {
      find(project.modules, moduleId).partIds.push(part.id);
    }
    const folder = project.folders?.find((f) => f.partIds.includes(source.id));
    if (folder) {
      folder.partIds.push(part.id);
    }
    return part;
  }
  private nextCode(project: Project) {
    let n = 1;
    while (project.parts.some((p) => p.code === `P${String(n).padStart(2, '0')}`)) {
      n++;
    }
    return `P${String(n).padStart(2, '0')}`;
  }
  private async mutate(project: Project, name: string, args: Args): Promise<Args> {
    if (name === 'kap_connector_create') {
      const { commands, summary, edgeCenter, angle } = planOnDraft(project, args);
      // All three mutations operate on this same draft. No nested queue, commit or intermediate history.
      const results: Args[] = [];
      for (const c of commands) {
        validateToolArguments(c.name, c.args);
        results.push(await this.mutate(project, c.name, c.args));
      }
      const jointId = results[2].id as string;
      summary.check = { ...summary.check, jointId };
      const partIds = [args.partA, args.partB];
      return {
        id: jointId,
        jointId,
        partIds,
        changedPartIds: partIds,
        summary,
        edgeCenter,
        angle,
        results,
        outputRefs: { jointId, partA: args.partA, partB: args.partB, partIds },
      };
    }
    if (name === 'kap_physics_settings_set') {
      const physics = { ...getPhysicsSettings(project), ...args.changes };
      validatePhysicsSettings(physics);
      project.physics = physics;
      return { project, physics };
    }
    if (name === 'kap_manufacturing_set') {
      const manufacturing = { ...getStockManufacturing(project, args.stockId), ...args.changes };
      validateManufacturing(manufacturing);
      if (Object.hasOwn(args, 'stockId') || args.syncThickness !== undefined) {
        return this.mutateStock(project, 'kap_stock_update', {
          stockId: args.stockId ?? null,
          changes: { manufacturing: args.changes },
          syncThickness: args.syncThickness ?? true,
        });
      }
      project.manufacturing = manufacturing;
      delete project.layout;
      return { project, manufacturing };
    }
    if (name === 'kap_layout_pack' || name === 'kap_layout_set') {
      const layout =
        name === 'kap_layout_pack'
          ? packSheets(project)
          : {
              placements: args.placements,
              sheetCount: args.sheetCount,
              ...(args.sheetStockIds ? { sheetStockIds: args.sheetStockIds } : {}),
              sourceRevision: project.revision,
            };
      layout.sourceRevision = project.revision + 1;
      if (name === 'kap_layout_set') {
        const diagnostics = productionPreflight(
          { ...project, revision: layout.sourceRevision },
          layout,
          false,
        );
        if (diagnostics.some((d) => d.severity === 'error')) {
          throw new EditorError('INVALID_LAYOUT', '拼板存在需要修复的问题', diagnostics);
        }
      }
      project.layout = layout;
      return { project, layout };
    }
    if (name.startsWith('kap_folder_')) {
      return mutateFolder(project, name, args);
    }
    const g2 = await mutateG2Command(project, name, args);
    if (g2) {
      return g2;
    }
    const mechanics = await mutateMechanicsCommand(project, name, args);
    if (mechanics !== null) {
      return mechanics;
    }
    if (name.startsWith('kap_stock_')) {
      return this.mutateStock(project, name, args);
    }
    if (name === 'kap_project_update') {
      Object.assign(project, args.changes);
      return { project };
    }
    if (name === 'kap_settings_update') {
      const guide = args.changes.tutorial;
      const paperId = guide && this.validateTutorial?.(guide);
      Object.assign(project.settings, args.changes);
      if (guide) {
        if (isDefaultTutorial(guide)) {
          delete project.settings.tutorial;
        } else if (paperId) {
          project.settings.tutorial = { ...guide, paperId };
        }
      }
      return { settings: project.settings };
    }
    if (name === 'kap_part_create') {
      const shape = args.shape ?? (args.outline ? 'polygon' : 'rectangle');
      let outline: Vec2[];
      if (shape === 'polygon') {
        if (!args.outline) {
          throw new EditorError('INVALID_ARGUMENT', '多边形需要outline');
        }
        outline = clone(args.outline);
      } else if (shape === 'circle') {
        const radius = args.radius ?? 25;
        const count = args.segments ?? 48;
        outline = Array.from({ length: count }, (_, i) => [
          Math.cos((i / count) * 2 * Math.PI) * radius,
          Math.sin((i / count) * 2 * Math.PI) * radius,
        ]);
      } else {
        const width = args.width ?? 100;
        const height = args.height ?? 80;
        outline = rectangle(-width / 2, -height / 2, width, height);
      }
      const materialId = args.materialId ?? project.materials[0].id;
      find(project.materials, materialId, '材质');
      if (args.moduleId) {
        find(project.modules, args.moduleId, '模块');
      }
      const manufacturing = getStockManufacturing(project, args.stockId);
      const part: Part = {
        id: newId('part'),
        name: args.name ?? '新零件',
        code: args.code ?? this.nextCode(project),
        outline,
        holes: clone(args.holes ?? []),
        thickness: args.thickness ?? manufacturing.materialThickness,
        position: clone(args.position ?? [0, 0, 0]),
        rotation: clone(args.rotation ?? [0, 0, 0]),
        moduleId: args.moduleId ?? null,
        materialId,
        visible: args.visible ?? true,
        locked: args.locked ?? false,
        notes: args.notes ?? '',
        ...(args.stockId !== undefined ? { stockId: args.stockId } : {}),
        ...(args.flipPrint !== undefined ? { flipPrint: args.flipPrint } : {}),
        ...(args.printFeatures ? { printFeatures: clone(args.printFeatures) } : {}),
      };
      this.normalizePart(part);
      project.parts.push(part);
      if (part.moduleId) {
        find(project.modules, part.moduleId).partIds.push(part.id);
      }
      return { id: part.id, part };
    }
    if (name === 'kap_part_update') {
      const part = getPart(project, args.partId);
      const changes = args.changes;
      if (part.locked && !(Object.keys(changes).length === 1 && changes.locked === false)) {
        editable(part);
      }
      if (changes.moduleId !== undefined && changes.moduleId !== part.moduleId) {
        this.assignModule(project, changes.moduleId, [part.id]);
      }
      if (changes.stockId !== undefined) {
        const manufacturing = getStockManufacturing(project, changes.stockId);
        if (changes.thickness === undefined) {
          part.thickness = manufacturing.materialThickness;
        }
        delete project.layout;
      }
      Object.assign(part, clone(changes));
      this.normalizePart(part);
      return { id: part.id, part };
    }
    if (name === 'kap_part_duplicate') {
      const part = this.copyPart(project, getPart(project, args.partId), args.name, args.offset);
      return { id: part.id, part };
    }
    if (name === 'kap_part_transform') {
      const part = getPart(project, args.partId, true);
      if (args.position) {
        if (args.relative) {
          const delta = new THREE.Vector3(...(args.position as Vec3));
          if (args.space === 'local') {
            delta.applyQuaternion(partQuaternion(part));
          }
          part.position = new THREE.Vector3(...part.position).add(delta).toArray() as Vec3;
        } else {
          part.position = clone(args.position);
        }
      }
      if (args.rotation) {
        if (args.relative) {
          const q = partQuaternion(part);
          const delta = partQuaternion({ rotation: args.rotation });
          part.rotation = angleDegrees(args.space === 'local' ? q.multiply(delta) : q.premultiply(delta));
        } else {
          part.rotation = clone(args.rotation);
        }
      }
      return { id: part.id, part };
    }
    if (name === 'kap_part_resize') {
      const part = getPart(project, args.partId, true);
      const bounds = partBounds(part);
      const sx = (args.width ?? bounds.width) / bounds.width;
      const sy = (args.height ?? bounds.height) / bounds.height;
      const sz = (args.thickness ?? part.thickness) / part.thickness;
      const cx = bounds.x + bounds.width / 2;
      const cy = bounds.y + bounds.height / 2;
      const scale = (p: Vec2): Vec2 => [cx + (p[0] - cx) * sx, cy + (p[1] - cy) * sy];
      part.outline = part.outline.map(scale);
      part.holes = part.holes.map((h) => h.map(scale));
      if (args.thickness !== undefined) {
        part.thickness = args.thickness;
      }
      if (part.printFeatures) {
        part.printFeatures = part.printFeatures.map((f) => ({
          ...f,
          from: scale(f.from),
          to: scale(f.to),
          width: f.width * Math.sqrt(sx * sy),
        }));
      }
      for (const joint of project.joints) {
        if (joint.partA === part.id) {
          joint.anchorA = [...scale([joint.anchorA[0], joint.anchorA[1]]), joint.anchorA[2] * sz];
          if (joint.tab) {
            const d = new THREE.Vector2(...joint.tab.direction).normalize();
            joint.tab.width *= Math.hypot(-d.y * sx, d.x * sy);
            joint.tab.depth *= Math.hypot(d.x * sx, d.y * sy);
            joint.tab.direction = new THREE.Vector2(d.x * sx, d.y * sy).normalize().toArray() as Vec2;
          }
        }
        if (joint.partB === part.id) {
          joint.anchorB = [...scale([joint.anchorB[0], joint.anchorB[1]]), joint.anchorB[2] * sz];
        }
      }
      this.normalizePart(part);
      return { id: part.id, part };
    }
    if (name.startsWith('kap_profile_')) {
      return this.profile(project, name, args);
    }
    if (name === 'kap_module_assign') {
      this.assignModule(project, args.moduleId, args.partIds);
      return { module: args.moduleId ? find(project.modules, args.moduleId) : null, partIds: args.partIds };
    }
    if (name === 'kap_module_transform') {
      const module = find(project.modules, args.moduleId, '模块');
      const parts = module.partIds.map((id) => getPart(project, id, true));
      if (!parts.length) {
        throw new EditorError('INVALID_ARGUMENT', '空模块没有可变换的零件');
      }
      const translation = new THREE.Vector3(...((args.translation ?? [0, 0, 0]) as Vec3));
      const rotation = partQuaternion({ rotation: args.rotation ?? [0, 0, 0] });
      if (translation.lengthSq() === 0 && rotation.x ** 2 + rotation.y ** 2 + rotation.z ** 2 < 1e-28) {
        throw new EditorError('INVALID_ARGUMENT', '请提供非零平移或旋转增量');
      }
      const bounds = measureParts(parts).bounds!;
      const pivot = new THREE.Vector3(
        ...((args.pivot ?? bounds.min.map((value, index) => (value + bounds.max[index]) / 2)) as Vec3),
      );
      for (const part of parts) {
        part.position = new THREE.Vector3(...part.position)
          .sub(pivot)
          .applyQuaternion(rotation)
          .add(pivot)
          .add(translation)
          .toArray() as Vec3;
        part.rotation = angleDegrees(rotation.clone().multiply(partQuaternion(part)));
      }
      const ids = new Set(module.partIds);
      const externalJointIds = project.joints
        .filter((joint) => ids.has(joint.partA) !== ids.has(joint.partB))
        .map((joint) => joint.id);
      return {
        id: module.id,
        module: { id: module.id, name: module.name, partIds: [...module.partIds] },
        changedPartIds: [...module.partIds],
        pivot: pivot.toArray(),
        externalJointIds,
        ...(externalJointIds.length ? { warning: '模块已整体变换，与模块外零件的连接需要重新检查。' } : {}),
      };
    }
    if (name === 'kap_module_duplicate') {
      const source = find(project.modules, args.moduleId, '模块');
      const module: Module = {
        ...clone(source),
        id: newId('module'),
        name: args.name ?? `${source.name} 副本`,
        partIds: [],
      };
      project.modules.push(module);
      const mapping = new Map<string, string>();
      for (const id of source.partIds) {
        const part = this.copyPart(
          project,
          getPart(project, id),
          undefined,
          args.offset ?? [20, 0, 0],
          module.id,
        );
        mapping.set(id, part.id);
      }
      const jointMap = new Map<string, string>();
      for (const joint of [...project.joints]) {
        if (mapping.has(joint.partA) && mapping.has(joint.partB)) {
          const copied = clone(joint);
          copied.id = newId('joint');
          copied.partA = mapping.get(joint.partA)!;
          copied.partB = mapping.get(joint.partB)!;
          project.joints.push(copied);
          jointMap.set(joint.id, copied.id);
        }
      }
      for (const l of [...(project.projections ?? [])]) {
        if (mapping.has(l.partA) && mapping.has(l.partB)) {
          project.projections!.push({
            ...clone(l),
            id: newId('projection'),
            partA: mapping.get(l.partA)!,
            partB: mapping.get(l.partB)!,
            jointIds: l.jointIds.map((id) => jointMap.get(id)!),
          });
        }
      }
      return {
        id: module.id,
        module,
        partIds: module.partIds,
        idMap: Object.fromEntries(mapping),
        outputRefs: { partIds: module.partIds },
      };
    }
    if (name === 'kap_material_assign') {
      find(project.materials, args.materialId, '材质');
      for (const id of args.partIds) {
        getPart(project, id, true).materialId = args.materialId;
      }
      return { material: find(project.materials, args.materialId), partIds: args.partIds };
    }
    if (name === 'kap_part_normal_set') {
      const part = getPart(project, args.partId, true);
      const side = args.side ?? 'front';
      const material = ownPartMaterial(project, part);
      const key = normalMapKey(part, side);
      material[key] = { ...material[key], ...clone(args.changes) };
      return {
        partId: part.id,
        materialId: material.id,
        side,
        settings: readNormalMap(material, key === 'backNormalMap'),
        normalAvailable: normalMapAvailable(material, key === 'backNormalMap'),
      };
    }
    if (name === 'kap_material_preset_apply') {
      if (!getMaterialPreset(args.presetId)) {
        throw new EditorError('NOT_FOUND', `内置材质不存在：${args.presetId}`);
      }
      const parts = args.partIds.map((id: string) => getPart(project, id, true));
      const side = args.side ?? 'both';
      const assignments = parts.map((part: Part) => {
        const material = ownPartMaterial(project, part);
        applyMaterialPreset(material, part, args.presetId, side);
        return { partId: part.id, materialId: material.id };
      });
      return { presetId: args.presetId, side, partIds: args.partIds, assignments };
    }
    if (name.startsWith('kap_texture_layer_')) {
      const part = getPart(project, args.partId, true);
      const side = args.side ?? 'front';
      const material = ownPartMaterial(project, part);
      const key = materialLayersKey(part, side);
      const layers = (material[key] ??= []);
      const result = { partId: part.id, materialId: material.id, side };
      if (name === 'kap_texture_layer_add') {
        const { projectId, expectedRevision, partId, side: ignoredSide, ...properties } = args;
        find(project.assets, args.assetId, '图片资源');
        const layer = createTextureLayer(properties as Parameters<typeof createTextureLayer>[0]);
        layers.push(layer);
        return { ...result, id: layer.id, layer };
      }
      if (name === 'kap_texture_layer_reorder') {
        if (
          args.layerIds.length !== layers.length ||
          args.layerIds.some((id: string) => !layers.some((layer) => layer.id === id))
        ) {
          throw new EditorError('INVALID_ARGUMENT', '必须包含所选面全部图层 ID 且各一次');
        }
        material[key] = args.layerIds.map((id: string) => find(layers, id, '图片图层'));
        return { ...result, layers: material[key] };
      }
      const layer = find(layers, args.layerId, '图片图层');
      if (name === 'kap_texture_layer_update') {
        Object.assign(layer, clone(args.changes));
        return { ...result, id: layer.id, layer };
      }
      if (name === 'kap_texture_layer_duplicate') {
        const copy = cloneTextureLayer(layer, args.name, args.offset);
        layers.splice(layers.indexOf(layer) + 1, 0, copy);
        return { ...result, id: copy.id, layer: copy };
      }
      if (name === 'kap_texture_layer_delete') {
        material[key] = layers.filter((item) => item.id !== layer.id);
        return { ...result, id: layer.id, deleted: true };
      }
      throw new EditorError('NOT_FOUND', `未知图片图层命令：${name}`);
    }
    if (name === 'kap_joint_align') {
      const joint = find(project.joints, args.jointId, '接头');
      const movingA = args.movingPart === 'A';
      const moving = getPart(project, movingA ? joint.partA : joint.partB, true);
      const fixed = getPart(project, movingA ? joint.partB : joint.partA);
      const movingAnchor = movingA ? joint.anchorA : joint.anchorB;
      const fixedAnchor = movingA ? joint.anchorB : joint.anchorA;
      const projection = findLink(project, joint);
      if (args.alignRotation && projection) {
        Object.assign(
          moving,
          movingA
            ? worldPose(projection.relative, fixed)
            : worldPose(
                relativePose({ position: [0, 0, 0], rotation: [0, 0, 0] }, projection.relative),
                fixed,
              ),
        );
      } else if (args.alignRotation) {
        const q = partQuaternion(fixed);
        if (joint.type !== 'glue') {
          q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2));
        }
        moving.rotation = angleDegrees(q);
      }
      const target = new THREE.Vector3(...localToWorld(fixed, fixedAnchor));
      const current = new THREE.Vector3(...localToWorld(moving, movingAnchor));
      moving.position = new THREE.Vector3(...moving.position).add(target.sub(current)).toArray() as Vec3;
      return { id: joint.id, joint, part: moving, check: jointCheck(project, joint) };
    }
    if (name === 'kap_step_reorder') {
      if (
        args.stepIds.length !== project.steps.length ||
        args.stepIds.some((id: string) => !project.steps.some((s) => s.id === id))
      ) {
        throw new EditorError('INVALID_ARGUMENT', '必须包含所有步骤ID且各一次');
      }
      project.steps = args.stepIds.map((id: string) => find(project.steps, id));
      return { steps: project.steps };
    }
    for (const [entity, collection] of Object.entries(collectionNames)) {
      const items = project[collection] as any[];
      const idKey = `${entity}Id`;
      if (name === `kap_${entity}_create`) {
        return this.createEntity(project, entity, args);
      }
      if (name === `kap_${entity}_update`) {
        const item = find(items, args[idKey], entity) as any;
        if (entity === 'material') {
          for (const p of project.parts.filter((p) => p.materialId === item.id)) {
            editable(p);
          }
        }
        const changes = clone(args.changes);
        if (
          entity === 'joint' &&
          findLink(project, item) &&
          Object.keys(changes).some(
            (k) => !['name', 'notes'].includes(k) && JSON.stringify(item[k]) !== JSON.stringify(changes[k]),
          )
        ) {
          throw new EditorError('PROJECTION_JOINT', '请在插舌与开槽窗口调整此连接的孔位和配合参数。');
        }
        if (entity === 'material') {
          // A changed base must not retain the previous base's explicit normal map.
          // A simultaneously supplied normal configuration belongs to the new base.
          for (const [presetKey, normalKey] of [
            ['presetId', 'normalMap'],
            ['backPresetId', 'backNormalMap'],
          ]) {
            if (Object.hasOwn(changes, presetKey) && changes[presetKey] !== item[presetKey]) {
              delete item[normalKey];
            }
          }
          for (const key of ['textureFilters', 'backTextureFilters', 'normalMap', 'backNormalMap']) {
            if (changes[key]) {
              changes[key] = { ...item[key], ...changes[key] };
            }
          }
        }
        Object.assign(item, changes);
        return { id: item.id, [entity]: item };
      }
      if (name === `kap_${entity}_delete`) {
        const item = find(items, args[idKey], entity) as any;
        if (entity === 'part') {
          this.removePart(project, item.id);
        } else {
          if (entity === 'module') {
            this.assignModule(project, null, [...item.partIds]);
          }
          if (
            entity === 'material' &&
            (project.materials.length === 1 || project.parts.some((p) => p.materialId === item.id))
          ) {
            throw new EditorError('INVALID_REFERENCE', '先将引用零件换用其他材质，工程需至少保留一种材质');
          }
          if (
            entity === 'asset' &&
            project.materials.some(
              (m) =>
                m.textureAssetId === item.id ||
                m.backTextureAssetId === item.id ||
                m.normalMap?.assetId === item.id ||
                m.backNormalMap?.assetId === item.id ||
                [...(m.textureLayers ?? []), ...(m.backTextureLayers ?? [])].some(
                  (layer) => layer.assetId === item.id,
                ),
            )
          ) {
            throw new EditorError(
              'INVALID_REFERENCE',
              '图片仍被材质、图片图层或法线设置引用，请先解除引用（隐藏图层和关闭的法线也会保留引用）',
            );
          }
          if (entity === 'camera') {
            for (const step of project.steps) {
              if (step.cameraId === item.id) {
                step.cameraId = null;
              }
            }
          }
          (project[collection] as any[]) = items.filter((x) => x.id !== item.id);
        }
        return { id: item.id, deleted: true };
      }
    }
    throw new EditorError('NOT_FOUND', `未实现写入命令：${name}`);
  }
  private createEntity(project: Project, entity: string, args: Args) {
    const { projectId, expectedRevision, ...properties } = args;
    if (entity === 'module') {
      const module: Module = {
        id: newId('module'),
        name: '新模块',
        color: '#d3a55e',
        partIds: [],
        notes: '',
        ...clone(properties),
      };
      const members = [...module.partIds];
      module.partIds = [];
      project.modules.push(module);
      this.assignModule(project, module.id, members);
      return { id: module.id, module };
    }
    if (entity === 'material') {
      const material: Material = { ...defaultMaterial(), ...clone(properties) };
      project.materials.push(material);
      return { id: material.id, material };
    }
    if (entity === 'joint') {
      const joint: Joint = {
        id: newId('joint'),
        name: '新连接',
        type: 'tab-slot',
        partA: args.partA,
        partB: args.partB,
        anchorA: [0, 0, 0],
        anchorB: [0, 0, 0],
        clearance: project.settings.clearance,
        notes: '',
        ...clone(properties),
      };
      project.joints.push(joint);
      return { id: joint.id, joint };
    }
    if (entity === 'step') {
      const step: AssemblyStep = {
        id: newId('step'),
        name: `步骤 ${project.steps.length + 1}`,
        partIds: [],
        direction: [0, 1, 0],
        distance: 40,
        duration: 2,
        notes: '',
        cameraId: null,
        ...clone(properties),
      };
      project.steps.push(step);
      return { id: step.id, step };
    }
    if (entity === 'camera') {
      const camera: CameraPreset = {
        id: newId('camera'),
        name: '相机视角',
        position: [300, 250, 400],
        target: [0, 50, 0],
        projection: 'perspective',
        zoom: 1,
        ...clone(properties),
      };
      project.cameras.push(camera);
      return { id: camera.id, camera };
    }
    if (entity === 'asset') {
      const asset: Asset = { id: newId('asset'), name: args.name, mime: args.mime, dataUrl: args.dataUrl };
      project.assets.push(asset);
      return { id: asset.id, asset };
    }
    throw new EditorError('NOT_FOUND', `未知对象类型：${entity}`);
  }
  private profile(project: Project, name: string, args: Args) {
    const part = getPart(project, args.partId, true);
    if (name === 'kap_profile_set') {
      part.outline = clone(args.outline);
      if (args.holes !== undefined) {
        part.holes = clone(args.holes);
      }
    } else if (name.startsWith('kap_profile_vertex_')) {
      const ring = args.ring === 'hole' ? part.holes[args.holeIndex ?? -1] : part.outline;
      if (!ring) {
        throw new EditorError('NOT_FOUND', '目标孔洞不存在');
      }
      const add = name === 'kap_profile_vertex_add';
      if (args.index > ring.length || (args.index === ring.length && !add)) {
        throw new EditorError('INVALID_ARGUMENT', '顶点索引超出范围');
      }
      if (add) {
        ring.splice(args.index, 0, clone(args.point));
      } else if (name === 'kap_profile_vertex_update') {
        ring[args.index] = clone(args.point);
      } else {
        ring.splice(args.index, 1);
      }
    } else if (name === 'kap_profile_hole_add') {
      part.holes.push(clone(args.outline));
    } else if (name === 'kap_profile_hole_update' || name === 'kap_profile_hole_delete') {
      if (!part.holes[args.holeIndex]) {
        throw new EditorError('NOT_FOUND', '孔洞索引不存在');
      }
      if (name === 'kap_profile_hole_update') {
        part.holes[args.holeIndex] = clone(args.outline);
      } else {
        part.holes.splice(args.holeIndex, 1);
      }
    } else if (name === 'kap_profile_boolean') {
      Object.assign(part, booleanProfile(part, args.polygon, args.operation));
    } else if (name === 'kap_profile_tab_add' || name === 'kap_profile_slot_add') {
      Object.assign(
        part,
        booleanProfile(
          part,
          orientedRectangle(args.center, args.width, args.depth, args.angle ?? 0),
          name === 'kap_profile_tab_add' ? 'union' : 'difference',
        ),
      );
    } else {
      throw new EditorError('NOT_FOUND', `未知轮廓命令：${name}`);
    }
    this.normalizePart(part);
    delete project.layout;
    return { id: part.id, part };
  }
}
