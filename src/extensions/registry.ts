import Ajv from 'ajv';
import { beginExportProgress } from '../io/export-progress';
import satisfies from 'semver/functions/satisfies';
import type { EditorEngine } from '../core/engine';
import type { Diagnostic, Project, ToolDefinition } from '../core/types';
import { hostRequest, nativeHost } from '../bridge/desktop';
import {
  error,
  EXT_TOOLS,
  hooks,
  keyOf,
  mcpName,
  safeKey,
  type Kind,
  type Item,
  type RecordInfo,
} from './api';
import {
  binaryRequest,
  endpoint,
  getState,
  loadPackage,
  post,
  removePackage,
  setState,
  sha,
  storePackage,
  unpack,
  type PackageData,
} from './packages';

export type Entry = { ext: Installed; item: Item };
export type UIAction = { kind: string; payload: any };
type Request = {
  type: 'start' | 'command' | 'hook' | 'stop';
  name: string;
  payload?: any;
  project?: Project;
  signal?: AbortSignal;
  readonly?: boolean;
  revision?: number;
  recipeId?: string;
  pixels?: Uint8Array<ArrayBuffer>;
  compact?: boolean;
  context?: object;
};
type UI = {
  refresh: () => void;
  apply: (e: Installed, action: UIAction) => void;
  progress: (text: string, ratio?: number) => void;
  camera: () => unknown;
  context?: () => object;
  confirm: (text: string) => Promise<boolean>;
};
export const genericFormats = [
  ...['svg', 'dxf', 'ai'].map((id) => ({ id, scope: ['sheet', 'production'] })),
  ...['pdf', 'tif', 'csv', 'html', 'zip'].map((id) => ({ id, scope: ['production'] })),
  ...['png', 'jpeg', 'webp'].map((id) => ({ id, scope: ['image'] })),
  { id: 'glb', scope: ['media'] },
  { id: 'mp4', scope: ['media'] },
  { id: 'kaproj', scope: ['project'] },
  { id: 'json', scope: ['project'] },
];
export const tools = EXT_TOOLS;
function fingerprint(parts: any[]) {
  return sha(new TextEncoder().encode(JSON.stringify(parts)));
}
const grants: Partial<Record<Kind, string>> = {
  projectionProviders: 'project.read',
  mcp: 'mcp',
  timeline: 'ui.contribute',
  validators: 'production.inspect',
  exporters: 'production.write',
  productionPackage: 'production.write',
  printOutputs: 'production.write',
  tutorial: 'production.write',
  importers: 'files.import',
  canvas2D: 'canvas.draw',
  viewport3D: 'canvas.draw',
  menus: 'ui.contribute',
  views: 'ui.contribute',
  keybindings: 'ui.contribute',
};
const ajv = new Ajv({ strict: false, allErrors: true, ownProperties: true, addUsedSchema: false });
export class Installed {
  worker?: Worker;
  listeners = new Set<string>();
  activating?: Promise<void>;
  storage: Record<string, any> = {};
  module?: PackageData;
  running = 0;
  waitingForEditor = false;
  inWriteCommand = false;
  lastMS = 0;
  calls = 0;
  logs: { time: string; message: string; level: string }[] = [];
  failure = '';
  private serial = Promise.resolve<any>(null);
  private index = 0;
  private reject?: (e: Error) => void;
  constructor(
    public info: RecordInfo,
    public owner: Registry,
  ) {}
  get id() {
    return this.info.manifest.id;
  }
  get manifest() {
    return this.info.manifest;
  }
  has(permission: string) {
    return this.info.grants.includes(permission);
  }
  require(permission: string) {
    if (!this.has(permission)) {
      throw error('扩展未获授权 ' + permission, 'EXTENSION_FORBIDDEN');
    }
  }
  log(message: string, level = 'info') {
    this.logs.push({ time: new Date().toISOString(), message: String(message).slice(0, 1200), level });
    if (this.logs.length > 100) {
      this.logs.shift();
    }
  }
  json() {
    return {
      id: this.id,
      name: this.manifest.name,
      version: this.manifest.version,
      enabled: this.info.enabled,
      active: !!this.worker,
      permissions: this.info.grants,
      reason: this.owner.reason(this),
    };
  }
  async pkg() {
    return (this.module ??= await loadPackage(this.info.digest));
  }
  async start() {
    if (this.activating) {
      return this.activating;
    }
    this.activating = (async () => {
      this.storage = this.has('storage') ? await getState('storage:' + this.id, {}) : {};
      const pkg = await this.pkg();
      if (this.owner.reason(this)) {
        throw error('插件已暂停');
      }
      if (!pkg.code) {
        return;
      }
      this.worker = new Worker(new URL('./runtime.worker.ts', import.meta.url), {
        type: 'module',
        name: this.id,
      });
      const started = await this.dispatch({ type: 'start', name: 'activate', readonly: true });
      for (const cmd of this.manifest.contributes.commands ?? []) {
        if (!started.commands?.includes(cmd.id)) {
          throw error('没有注册命令 ' + cmd.id);
        }
      }
    })().catch((e) => {
      this.failure = String(e);
      this.log(e.message, 'error');
      this.kill();
      throw e;
    });
    return this.activating;
  }
  private dispatch(request: Request): Promise<any> {
    const work = this.serial.then(async () => {
      const worker = this.worker;
      if (!worker) {
        throw error('插件未运行 ' + this.id);
      }
      this.inWriteCommand = request.type === 'command' && !request.readonly;
      const id = ++this.index;
      const started = performance.now();
      const canRead = this.has('project.read') && !request.compact;
      const p = request.project ?? (canRead ? this.owner.engine?.activeProject : undefined);
      const selection = canRead ? this.owner.engine?.selectionIds : [];
      const project =
        p && canRead ? { ...p, assets: p.assets.map(({ dataUrl, ...meta }) => meta) } : undefined;
      const json = JSON.stringify({
        type: request.type,
        name: request.name,
        payload: request.payload,
        context: this.has('project.read') ? (request.context ?? this.owner.ui?.context?.()) : undefined,
        settings: this.info.settings,
        project,
        selection,
        storage: this.storage,
        camera: this.has('canvas.draw') ? this.owner.ui?.camera() : undefined,
      });
      request.signal?.throwIfAborted();
      let task: ReturnType<typeof beginExportProgress> | undefined;
      const cancel = () => this.kill();
      request.signal?.addEventListener('abort', cancel, { once: true });
      try {
        const response = await new Promise<any>((resolve, reject) => {
          this.reject = reject;
          worker.onmessage = ({ data }) => {
            if (data.id !== id) {
              return;
            }
            try {
              if (data.progress) {
                const { message, ratio } = JSON.parse(data.progress);
                if (!task && !request.signal) {
                  task = beginExportProgress(
                    p || { id: this.id, name: this.manifest.name },
                    this.manifest.name,
                    { cancellable: true, cancelMessage: '正在取消扩展任务…' },
                  );
                  task.signal.addEventListener('abort', cancel, { once: true });
                }
                task?.update(String(message), ratio);
                this.owner.ui?.progress(String(message), ratio);
                return;
              }
              if (data.error) {
                reject(error(data.error));
              } else {
                const reply = JSON.parse(data.value);
                if (request.pixels) {
                  if (!(data.pixels instanceof ArrayBuffer)) {
                    throw error('图块提供程序未返回像素');
                  }
                  reply.result = new Uint8Array(data.pixels);
                }
                resolve(reply);
              }
            } catch (e) {
              reject(e);
            }
          };
          worker.onerror = (e) => {
            reject(error(e.message || '插件进程异常'));
            this.kill();
          };
          worker.postMessage({
            pixels: request.pixels?.buffer,
            id,
            type: request.type,
            code: request.type === 'start' ? this.module?.code : undefined,
            json,
          });
        });
        this.reject = undefined;
        if (worker !== this.worker) {
          throw error('扩展已停止');
        }
        if (
          !Array.isArray(response.hooks) ||
          response.hooks.some((key: string) => !hooks.includes(key as any))
        ) {
          throw error('未知 Hook');
        }
        this.listeners = new Set(response.hooks);
        const edits = response.actions.filter((a: UIAction) => a.kind === 'edit');
        if (edits.length > 1) {
          throw error('一次调用只允许一个原子编辑阶段');
        }
        if (
          request.readonly &&
          response.actions.some((a: UIAction) => ['selection', 'edit'].includes(a.kind))
        ) {
          throw error('只读回调不能修改工程');
        }
        for (const action of response.actions) {
          const { kind, payload } = action;
          if (kind === 'projectionOpen') {
            this.require('ui.contribute');
            this.require('project.read');
            if (request.readonly) {
              throw error('只读回调不能打开投影窗口');
            }
            this.owner.ui?.apply(this, action);
          } else if (kind === 'edit') {
            this.require('project.write');
            if (!p) {
              throw error('没有活动工程');
            }
            this.waitingForEditor = true;
            try {
              await this.owner.edit(this, p, request, payload);
            } finally {
              this.waitingForEditor = false;
            }
          } else if (kind === 'storage') {
            this.require('storage');
            if (!safeKey(payload.key)) {
              throw error('无效的存储键');
            }
            this.storage[payload.key] = payload.value;
            await setState('storage:' + this.id, this.storage);
          } else if (kind === 'selection') {
            this.require('selection.write');
            this.waitingForEditor = true;
            try {
              await this.owner.engine?.execute('kap_selection_set', { partIds: payload, projectId: p?.id });
            } finally {
              this.waitingForEditor = false;
            }
          } else if (kind === 'log' || kind === 'error') {
            this.log(payload, kind);
          } else {
            this.require(kind === 'draw' ? 'canvas.draw' : 'ui.contribute');
            this.owner.ui?.apply(this, action);
          }
        }
        return response.result;
      } finally {
        task?.signal.removeEventListener('abort', cancel);
        task?.finish();
        this.calls++;
        this.lastMS = performance.now() - started;
        this.reject = undefined;
        this.inWriteCommand = false;
        request.signal?.removeEventListener('abort', cancel);
      }
    });
    this.serial = work.catch(() => {});
    return work;
  }
  async call(request: Request) {
    const reason = this.owner.reason(this);
    if (reason) {
      throw error(this.id + ' ' + reason, 'EXTENSION_UNAVAILABLE');
    }
    this.running++;
    try {
      if (!this.worker && request.type === 'hook' && this.manifest.main === undefined) {
        return;
      }
      await this.start();
      if (request.type === 'hook' && !this.listeners.has(request.name)) {
        return;
      }
      return await this.dispatch(request);
    } catch (e: any) {
      this.log(e.message, 'error');
      throw e;
    } finally {
      this.running--;
    }
  }
  async stop() {
    if (this.worker && !this.running) {
      try {
        await this.dispatch({ type: 'stop', name: 'deactivate', readonly: true });
      } catch (e) {
        this.log(String(e), 'error');
      }
    }
    this.kill();
  }
  kill() {
    this.reject?.(error('已终止扩展 ' + this.id, 'EXTENSION_STOPPED'));
    this.worker?.terminate();
    this.worker = undefined;
    this.activating = undefined;
    this.listeners.clear();
    this.owner.ui?.apply(this, { kind: 'clear', payload: null });
  }
}
export const DEFAULT_SOURCE =
  'https://raw.githubusercontent.com/Linkangyis/KaPluginExtensionRegistry/main/index.json';
export class Registry {
  installed = new Map<string, Installed>();
  engine?: EditorEngine;
  ui?: UI;
  safe = false;
  leases = 0;
  private write = Promise.resolve<any>(null);
  private generation = 0;
  private watch?: ReturnType<typeof setInterval>;
  sources: string[] = [];
  market: any[] = [];
  private cachedTools = new Map<
    string,
    { entry: Entry; definition: ToolDefinition; validate: ReturnType<typeof ajv.compile> }
  >();
  async init(engine: EditorEngine, ui: UI) {
    this.engine = engine;
    this.ui = ui;
    engine.projectionEvent = (event, data, p) => this.emit(event, data, p);
    this.safe =
      new URLSearchParams(location.search).has('safe') || localStorage.getItem('ka-safe-next') === '1';
    localStorage.removeItem('ka-safe-next');
    this.sources = await getState('sources', [DEFAULT_SOURCE]);
    this.market = await getState('market', []);
    for (const info of await getState<RecordInfo[]>('installed', [])) {
      const e = new Installed(info, this);
      this.installed.set(e.id, e);
      if (info.enabled && !this.safe) {
        try {
          const p = await loadPackage(info.digest);
          if (!info.grants.every((v) => p.manifest.permissions.includes(v))) {
            throw error('扩展授权记录无效');
          }
          if (JSON.stringify(p.manifest) !== JSON.stringify(info.manifest) || p.signer !== info.signer) {
            throw error('插件索引已改变');
          }
          e.module = p;
        } catch (ex) {
          e.failure = String(ex);
        }
      }
    }
    await this.refresh(false);
    if (!this.safe) {
      for (const e of this.installed.values()) {
        if (e.info.dev && e.manifest.permissions.includes('native.execute')) {
          e.info.dev = undefined;
        }
      }
    }
    void this.emit('onDidStart', {});
    if (!this.safe && nativeHost() && [...this.installed.values()].some((e) => e.info.dev)) {
      this.watchDev();
    }
  }
  reason(e: Installed, chain = new Set<string>()): string {
    if (this.safe) {
      return 'SAFE_MODE';
    }
    if (!e.info.enabled) {
      return 'EXTENSION_DISABLED';
    }
    if (this.installed.get(e.id) !== e && this.installed.has(e.id)) {
      return 'UNLOADED';
    }
    if (e.failure) {
      return e.failure;
    }
    if (chain.has(e.id)) {
      return 'DEPENDENCY_CYCLE';
    }
    chain.add(e.id);
    for (const [id, range] of Object.entries(e.manifest.dependencies ?? {})) {
      const dep = this.installed.get(id);
      if (!dep || !satisfies(dep.manifest.version, range) || this.reason(dep, new Set(chain))) {
        return 'DEPENDENCY_UNAVAILABLE ' + id;
      }
    }
    if (e.manifest.permissions.includes('native.execute') && !nativeHost()) {
      return 'DESKTOP_REQUIRED';
    }
    return '';
  }
  entries(kind: Kind, includeDisabled = false): Entry[] {
    return [...this.installed.values()]
      .flatMap((ext) =>
        (!includeDisabled && this.reason(ext)) || (grants[kind] && !ext.has(grants[kind]!))
          ? []
          : (ext.manifest.contributes[kind] ?? []).map((item) => ({ ext, item })),
      )
      .sort(
        (a, b) =>
          (a.item.group || '').localeCompare(b.item.group || '') ||
          (a.item.order ?? 100) - (b.item.order ?? 100) ||
          a.ext.id.localeCompare(b.ext.id),
      );
  }
  private checkConflicts(m: RecordInfo['manifest']) {
    for (const kind of ['exporters', 'importers', 'mcp', 'printOutputs'] as const) {
      const occupied = new Set(
        this.entries(kind, true)
          .filter((v) => v.ext.id !== m.id)
          .map((v) => (kind === 'mcp' ? mcpName(v.ext.id, v.item.id!) : v.item.id)),
      );
      for (const i of m.contributes[kind] ?? []) {
        const key = kind === 'mcp' ? mcpName(m.id, i.id!) : i.id!;
        const other =
          kind === 'exporters' ? 'printOutputs' : kind === 'printOutputs' ? 'exporters' : undefined;
        if (
          occupied.has(key) ||
          genericFormats.some((v) => v.id === key) ||
          (other &&
            (m.contributes[other]?.some((v) => v.id === key) ||
              this.entries(other, true).some((v) => v.ext.id !== m.id && v.item.id === key)))
        ) {
          throw error('重复工具或格式 ' + key);
        }
        occupied.add(key);
        if (kind === 'mcp') {
          if (/"\$(ref|dynamicRef|recursiveRef|id|schema)"/.test(JSON.stringify(i.inputSchema))) {
            throw error('仅支持本地内联 Schema');
          }
          ajv.compile(i.inputSchema!);
        }
      }
    }
  }
  async refresh(persist = true) {
    this.cachedTools.clear();
    for (const entry of this.entries('mcp')) {
      const { item, ext } = entry;
      const name = mcpName(ext.id, item.id!);
      const definition: ToolDefinition = {
        name,
        description: item.description || item.title || name,
        inputSchema: item.inputSchema!,
        annotations: { readOnlyHint: !!item.readOnly, openWorldHint: false },
      };
      this.cachedTools.set(name, { entry, definition, validate: ajv.compile(item.inputSchema!) });
    }
    this.generation++;
    this.ui?.refresh();
    if (persist) {
      await setState(
        'installed',
        [...this.installed.values()].map((e) => e.info),
      );
    }
    if (nativeHost()) {
      await post('tools', this.dynamicTools());
      await post('formats', { extensions: this.entries('exporters').map(({ item }) => item.id) });
    }
    if (persist) {
      void this.emit('onDidChangeExtensions', { generation: this.generation });
    }
  }
  dynamicTools() {
    return [...this.cachedTools.values()].map((t) => t.definition);
  }
  private change(fn: () => Promise<void>) {
    const work = this.write.then(async () => {
      if (this.leases) {
        throw error('生产任务进行中，完成后再修改扩展', 'EXTENSION_BUSY');
      }
      await fn();
    });
    this.write = work.catch(() => {});
    return work;
  }
  async install(
    bytes: ArrayBuffer,
    approve: (p: PackageData, old?: RecordInfo) => Promise<boolean>,
    dev?: string,
    expected?: { id: string; version: string; signer: string },
  ) {
    const pkg = await unpack(bytes);
    const m = pkg.manifest;
    if (
      expected &&
      (m.id !== expected.id ||
        m.version !== expected.version ||
        !pkg.signer ||
        expected.signer !== pkg.signer)
    ) {
      throw error('扩展 ID、版本或发布者指纹不符');
    }
    if (m.permissions.includes('native.execute') && !nativeHost()) {
      throw error('原生扩展需要 Windows 桌面版');
    }
    return this.change(async () => {
      const old = this.installed.get(m.id);
      if (old?.running) {
        throw error('扩展正在运行', 'EXTENSION_BUSY');
      }
      this.checkConflicts(m);
      if (old?.info.signer && old.info.signer !== pkg.signer) {
        throw error('更新签名与已有版本不一致');
      }
      if (!(await approve(pkg, old?.info))) {
        return;
      }
      if (this.leases) {
        throw error('生产任务进行中');
      }
      await storePackage(pkg, bytes);
      if (this.leases || old?.running) {
        throw error('任务已启动，暂不能切换版本', 'EXTENSION_BUSY');
      }
      const info: RecordInfo = {
        manifest: m,
        digest: pkg.digest,
        grants: [...m.permissions],
        signer: pkg.signer,
        enabled: true,
        settings: {
          ...Object.fromEntries((m.contributes.configuration || []).map((v) => [v.id, v.default])),
          ...old?.info.settings,
        },
        dev,
      };
      if (old && old.info.digest !== pkg.digest) {
        const { previous, ...last } = old.info;
        info.previous = last;
      } else {
        info.previous = old?.info.previous;
      }
      const e = new Installed(info, this);
      e.module = pkg.binary ? undefined : pkg;
      await old?.stop();
      this.installed.set(e.id, e);
      try {
        await this.refresh();
      } catch (ex) {
        if (old) {
          this.installed.set(e.id, old);
        } else {
          this.installed.delete(e.id);
        }
        await this.refresh();
        throw ex;
      }
      if (old?.info.previous && ![info.digest, info.previous?.digest].includes(old.info.previous.digest)) {
        await removePackage(old.info.previous.digest);
      }
      if (dev) {
        this.watchDev();
      }
      if (m.activationEvents?.includes('onDidStart')) {
        void this.emit('onDidStart', {}, undefined, e);
      }
    });
  }
  async manage(id: string, action: 'enable' | 'disable' | 'remove' | 'rollback' | 'restart') {
    return this.change(async () => {
      const e = this.installed.get(id);
      if (!e) {
        throw error('扩展不存在');
      }
      if (e.running) {
        throw error('扩展正在运行，请先取消任务');
      }
      const prev = e.info.previous;
      if (action === 'rollback' && !prev) {
        throw error('没有历史版本');
      }
      if (action === 'enable' || action === 'restart' || action === 'rollback') {
        await loadPackage(action === 'rollback' ? prev!.digest : e.info.digest);
      }
      if (this.leases || e.running) {
        throw error('任务正在运行', 'EXTENSION_BUSY');
      }
      await e.stop();
      if (action === 'remove') {
        e.info.enabled = false;
        this.installed.delete(id);
      } else if (action === 'rollback') {
        const { previous, ...last } = e.info;
        this.installed.set(id, new Installed({ ...prev!, previous: last }, this));
      } else {
        e.info.enabled = action !== 'disable';
        e.failure = '';
      }
      await this.refresh();
      if (action === 'remove') {
        for (const hash of new Set([e.info.digest, prev?.digest])) {
          if (hash) {
            await removePackage(hash);
          }
        }
      }
    });
  }
  private watchDev() {
    if (this.watch || !nativeHost()) {
      return;
    }
    const times: Record<string, number> = {};
    this.watch = setInterval(async () => {
      try {
        if (this.leases || this.safe) {
          return;
        }
        const files = await hostRequest(endpoint + 'dev-list');
        for (const e of this.installed.values()) {
          const name = e.info.dev;
          if (!name || !files[name] || e.running || !e.info.enabled || times[name] === files[name]) {
            continue;
          }
          const bytes = await binaryRequest('dev?key=' + encodeURIComponent(name));
          if ((await sha(bytes)) !== e.info.digest) {
            await this.install(
              bytes,
              async (p) =>
                p.manifest.id === e.id &&
                !p.binary &&
                p.manifest.permissions.every((v) => e.info.grants.includes(v)),
              name,
            );
          }
          times[name] = files[name];
        }
      } catch (e) {
        console.warn('扩展热更新', String(e));
      }
    }, 1600);
  }
  observes(name: string) {
    for (const e of this.installed.values()) {
      if ((e.listeners.has(name) || e.manifest.activationEvents?.includes(name)) && !this.reason(e)) {
        return true;
      }
    }
    return false;
  }
  // Keep at most one pending sample per stream. End/commit events are not dropped.
  private latest = new Map<string, () => Promise<void>>();
  private streams = new Set<string>();
  sample(name: string, payload: object, key = name) {
    if (!this.observes(name)) {
      return;
    }
    const context = this.ui?.context?.();
    this.latest.set(key, () =>
      this.emit(
        name,
        payload,
        undefined,
        undefined,
        undefined,
        !['onDidChangeTime', 'onDidChangeView'].includes(name),
        context,
      ),
    );
    if (this.streams.has(key)) {
      return;
    }
    this.streams.add(key);
    void (async () => {
      try {
        while (this.latest.has(key)) {
          const next = this.latest.get(key)!;
          this.latest.delete(key);
          await next();
        }
      } finally {
        this.streams.delete(key);
      }
    })();
  }
  async emit(
    name: string,
    payload: any,
    project?: Project,
    only?: Installed,
    signal?: AbortSignal,
    compact = false,
    context?: object,
  ) {
    if (!this.installed.size) {
      return;
    }
    for (const e of [...this.installed.values()].sort((a, b) => a.id.localeCompare(b.id))) {
      if (name === 'onWillCommit' && !e.has('project.read')) {
        continue;
      }
      // A command waiting for its own edit cannot be re-entered on the same serial VM.
      if ((name.includes('Projection') || name.endsWith('DetectTabs')) && !e.has('project.read')) {
        continue;
      }
      if (name.startsWith('onWill') && (e.waitingForEditor || (e.running && e.inWriteCommand))) {
        continue;
      }
      if (
        (only && e !== only) ||
        this.reason(e) ||
        (!e.listeners.has(name) && !e.manifest.activationEvents?.includes(name))
      ) {
        continue;
      }
      const printing =
        /^on(?:Will|Did)(?:Print|ConvertPrint|RenderPrint|WriteProduction|PackageProduction|FailPrint|ChangePrintProfile)/.test(
          name,
        );
      if (printing && !e.has('production.inspect')) {
        continue;
      }
      try {
        const result = await e.call({
          type: 'hook',
          compact: compact || printing,
          context: (context ??= e.has('project.read') ? this.ui?.context?.() : undefined),
          name,
          payload:
            printing ||
            e.has('project.read') ||
            ['onDidReceiveMessage', 'onDidChangeConfiguration'].includes(name)
              ? payload
              : { event: name },
          project,
          readonly: true,
          signal,
        });
        if (name.startsWith('onWill') && (result === false || result?.cancel)) {
          if (
            printing ||
            name === 'onWillPreflight' ||
            name === 'onWillPhysics' ||
            name === 'onWillExport' ||
            (name === 'onWillCommand' && /^kap_(export|production|physics)/.test(payload?.command))
          ) {
            continue;
          }
          throw error(result?.message || e.id + ' 已取消操作', 'EXTENSION_VETO');
        }
      } catch (err: any) {
        if (err?.code === 'EXTENSION_VETO') {
          throw err;
        }
        e.log(String(err), 'error');
        signal?.throwIfAborted();
      }
    }
  }
  async edit(ext: Installed, p: Project, request: Request, edit: any) {
    const commands = edit.commands as any[];
    for (const c of commands) {
      if (typeof c.name === 'string' && c.name.startsWith('kap_projection_')) {
        ext.require('project.read');
        c.args = { ...c.args, expectedRevision: c.args?.expectedRevision ?? edit.options?.expectedRevision };
      }
    }
    if (typeof edit.options?.expectedRevision !== 'number') {
      throw error('插件写入必须声明 expectedRevision', 'INVALID_ARGUMENT');
    }
    if (commands.some((c) => c.name === 'kap_project_update' && c.args?.changes?.extensions)) {
      throw error('不能重写其他插件的工程记录');
    }
    if (
      commands.some(
        (c) =>
          typeof c?.name !== 'string' ||
          c.name.startsWith('kap_project_') ||
          c.name.startsWith('kap_extension_') ||
          c.args?.changes?.locked === false,
      )
    ) {
      throw error('扩展不能修改工程级授权或绕过板件锁定');
    }
    if (request.revision !== undefined && request.revision !== p.revision) {
      throw error('工程版本冲突', 'REVISION_CONFLICT');
    }
    if (edit.options?.expectedRevision !== undefined && edit.options.expectedRevision !== p.revision) {
      throw error('工程版本冲突', 'REVISION_CONFLICT');
    }
    const engine = this.engine!;
    const previous = p.extensions?.recipes?.find((r) => r.provider === ext.id && r.id === request.recipeId);
    if (
      previous &&
      previous.fingerprint &&
      (await fingerprint(
        p.parts.filter((d) => previous.partIds.includes(d.id)).map(({ id, ...part }) => part),
      )) !== previous.fingerprint
    ) {
      if (!(await this.ui?.confirm('这些板件有手动修改或已删除，是否根据原参数重新生成？'))) {
        throw error('已取消重新生成');
      }
    }
    const params = edit.options?.parameters;
    if (params || previous) {
      const aliases = commands.filter((c) => c.name === 'kap_part_create');
      if (!aliases.length) {
        throw error('配方需要创建板件');
      }
      const mock = new (engine.constructor as typeof EditorEngine)({
        ...engine.state,
        projects: [structuredClone(p)],
        activeProjectId: p.id,
        selection: [],
      });
      if (previous) {
        if (commands.length !== aliases.length || previous.partIds.length !== aliases.length) {
          throw error('片数或连接关系有变化，请作为新配方生成，原件已保留');
        }
        // Simulate replacements in the detached draft only. The real transaction keeps the original IDs.
        for (const c of commands) {
          delete c.args.code;
        }
      }
      const draft = await mock.execute('kap_edit_stage', {
        projectId: p.id,
        expectedRevision: p.revision,
        label: edit.label,
        commands,
      });
      const pieces = mock.activeProject!.parts.filter((d) => draft.createdPartIds.includes(d.id));
      if (previous && this.ui) {
        const dimensions = (part: Project['parts'][number]) => {
          const extent = (axis: number) =>
            part.outline.reduce((v, p) => Math.max(v, p[axis]), -Infinity) -
            part.outline.reduce((v, p) => Math.min(v, p[axis]), Infinity);
          return (
            [extent(0), extent(1), part.thickness].map((v) => Number(v.toFixed(3))).join(' × ') +
            ' mm · ' +
            part.holes.length +
            ' 孔'
          );
        };
        const changes = previous.partIds.map((id, i) => {
          const original = p.parts.find((v) => v.id === id)!;
          return original.code + '  ' + dimensions(original) + ' → ' + dimensions(pieces[i]);
        });
        if (!(await this.ui.confirm(changes.join('\n') + '\n确认重新生成？'))) {
          throw error('已取消重新生成');
        }
      }
      const recipe = {
        id: previous?.id || crypto.randomUUID(),
        provider: ext.id,
        version: ext.manifest.version,
        command: request.name,
        parameters: params ?? previous?.parameters,
        partIds: aliases.map((c, i) => ({ $ref: c.as ?? (c.as = 'generated' + i) })),
        fingerprint: await fingerprint(pieces.map(({ id, ...part }) => part)),
      };
      if (previous) {
        recipe.partIds = previous.partIds as any;
        const rewritten = pieces.map((part, index) => ({
          name: 'kap_part_update',
          args: {
            partId: previous.partIds[index],
            changes: { outline: part.outline, holes: part.holes, thickness: part.thickness },
          },
        }));
        commands.splice(0, commands.length, ...rewritten);
        const after = previous.partIds.map((id, index) => ({
          ...p.parts.find((v) => v.id === id)!,
          ...rewritten[index].args.changes,
        }));
        recipe.fingerprint = await fingerprint(after.map(({ id, ...part }) => part));
      }
      commands.push({
        name: 'kap_project_update',
        args: {
          changes: {
            extensions: {
              ...p.extensions,
              recipes: [...(p.extensions?.recipes || []).filter((v) => v.id !== previous?.id), recipe],
            },
          },
        },
      });
    }
    if (engine.activeProjectId !== p.id) {
      throw error('请先切换回对应工程', 'PROJECT_NOT_ACTIVE');
    }
    return await engine.execute('kap_edit_stage', {
      label: edit.label,
      commands,
      expectedRevision: p.revision,
      projectId: p.id,
    });
  }
  async run(ext: Installed, command: string, payload: any = {}, other: Partial<Request> = {}) {
    if (this.installed.get(ext.id) !== ext) {
      throw error('扩展已卸载', 'NOT_FOUND');
    }
    if (!ext.manifest.contributes.commands?.some((v) => v.id === command)) {
      throw error('未声明的命令 ' + command);
    }
    return ext.call({ ...other, type: 'command', name: command, payload });
  }
  async query(name: string, args: any) {
    const matching = [...this.installed.values()].filter((e) => !args.id || e.id === args.id);
    const found = matching[0];
    switch (name) {
      case 'kap_export_formats':
      case 'kap_import_formats':
        return {
          generation: this.generation,
          formats: this.formats(name === 'kap_import_formats', args.scope, args.includeUnavailable),
        };
      case 'kap_extension_list':
        return { safeMode: this.safe, extensions: matching.map((e) => e.json()) };
      case 'kap_extension_get':
        if (!found) {
          throw error('扩展不存在', 'NOT_FOUND');
        }
        return { ...found.json(), manifest: found.manifest };
      case 'kap_extension_diagnostics':
        return {
          extensions: matching.map((e) => ({
            ...e.json(),
            running: e.running,
            calls: e.calls,
            lastMS: e.lastMS,
            logs: e.logs,
          })),
        };
      case 'kap_extension_tools':
        return {
          tools: [...this.cachedTools.values()]
            .filter((t) => !args.id || t.entry.ext.id === args.id)
            .map((t) => t.definition),
        };
      case 'kap_extension_commands':
        return {
          commands: matching.flatMap((e) =>
            this.reason(e) || !e.has('mcp')
              ? []
              : e.manifest.contributes.commands
                  ?.filter((c) => c.exposed)
                  .map((c) => ({ extension: e.id, ...c })) || [],
          ),
        };
      default: {
        const tool = this.cachedTools.get(name);
        if (name.startsWith('kap_ext_') && !tool) {
          throw error('插件工具已卸载或未授权', 'NOT_FOUND');
        }
        const ext = tool?.entry.ext || found;
        const command = tool?.entry.item.command ?? args.command;
        if (
          !ext ||
          (!tool &&
            (name !== 'kap_extension_invoke' ||
              !ext.manifest.contributes.commands?.some((c) => c.exposed && c.id === command)))
        ) {
          throw error('扩展工具未授权', 'EXTENSION_FORBIDDEN');
        }
        ext.require('mcp');
        if (tool && !tool.validate(args)) {
          throw error('工具参数无效', 'INVALID_ARGUMENT');
        }
        if (args.projectId && args.projectId !== this.engine?.activeProjectId) {
          throw error('请先切换工程', 'PROJECT_NOT_ACTIVE');
        }
        const readonly =
          !!tool?.entry.item.readOnly ||
          !!ext.manifest.contributes.commands?.find((c) => c.id === command)?.readOnly;
        if (!readonly && ext.has('project.write') && args.expectedRevision === undefined) {
          throw error('写入需要 expectedRevision', 'INVALID_ARGUMENT');
        }
        return (
          (await this.run(ext, command, tool ? args : args.args, {
            readonly,
            revision: args.expectedRevision,
          })) ?? { ok: true }
        );
      }
    }
  }
  formats(input = false, scope = 'all', includeUnavailable = false) {
    const formats: any[] = input
      ? ['kaproj', 'zip', 'json', 'svg', 'png', 'jpeg', 'webp'].map((id) => ({ id, scope: ['project'] }))
      : genericFormats.slice();
    const output: any[] = formats.map((v) => ({ ...v, provider: 'builtin', available: true }));
    for (const { item, ext } of this.entries(input ? 'importers' : 'exporters', true)) {
      const reason = this.reason(ext);
      output.push({
        id: item.id,
        label: item.title,
        scope: input ? ['project'] : ['sheet', 'production'],
        provider: ext.id,
        version: ext.manifest.version,
        available: !reason,
        reason: reason || undefined,
        info: item.info,
      });
    }
    if (!input) {
      for (const { ext, item } of this.entries('printOutputs', true)) {
        const reason = this.reason(ext);
        output.push({
          id: item.id,
          provider: ext.id,
          label: item.title,
          scope: ['production'],
          available: !reason,
          reason: reason || undefined,
          version: ext.manifest.version,
          info: {
            ...item.info,
            kind: 'print',
            colorSpace: item.format,
            files: ['pdf', 'tif'],
            profile: ext.info.settings['profile.' + item.id] ?? item.profile,
            enabledByDefault: item.enabledByDefault !== false,
          },
        });
      }
    }
    if (!input && !output.some((v) => v.id === 'cdr')) {
      output.push({
        id: 'cdr',
        scope: ['sheet', 'production'],
        provider: 'kaplugin.coreldraw',
        available: false,
        reason: nativeHost() ? 'EXTENSION_NOT_INSTALLED' : 'DESKTOP_REQUIRED',
      });
    }
    return output.filter(
      (v) => (v.available || includeUnavailable) && (scope === 'all' || v.scope.includes(scope)),
    );
  }
  async checks(p: Project, signal?: AbortSignal) {
    const required = new Set(p.extensions?.requiredChecks || []);
    const diagnostics: Diagnostic[] = [];
    const checks: any[] = [];
    for (const { ext, item } of this.entries('validators')) {
      const id = keyOf(ext.id, item.id!);
      const mandatory = required.delete(id);
      try {
        const result = await this.run(ext, item.command!, { id }, { project: p, readonly: true, signal });
        if (!Array.isArray(result)) {
          throw error('检查回执必须是数组');
        }
        for (const d of result) {
          if (!d || typeof d.message !== 'string') {
            throw error('检查缺少诊断文本');
          }
          diagnostics.push({
            code: 'EXTENSION_CHECK',
            severity: mandatory ? 'error' : 'warning',
            message: id + ' · ' + d.message,
            partId: p.parts.some((v) => v.id === d.partId) ? d.partId : undefined,
          });
        }
        checks.push({
          id,
          name: item.title || id,
          status: result.length ? (mandatory ? 'failed' : 'warning') : 'passed',
        });
      } catch (err) {
        signal?.throwIfAborted();
        checks.push({ id, name: id, status: 'incomplete' });
        diagnostics.push({
          code: 'EXTENSION_CHECK_FAILED',
          severity: mandatory ? 'error' : 'warning',
          message: id + ' ' + String(err),
        });
      }
    }
    for (const id of required) {
      diagnostics.push({
        code: 'REQUIRED_EXTENSION_MISSING',
        severity: 'error',
        message: '必检扩展不可用 ' + id,
      });
      checks.push({ id, name: id, status: 'incomplete' });
    }
    return { checks, diagnostics };
  }
}
export const registry = new Registry();
