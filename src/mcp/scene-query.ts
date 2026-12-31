import { validateCall } from './catalog';
import { partEdges } from '../core/part-edges';
import { getPartStockId, getManufacturing } from '../manufacturing/stocks';
export { SCENE_QUERY_TOOLS } from './scene-schema';
import { folderIndex } from '../core/folders';
import type { EditorEngine } from '../core/engine';
import { measureParts, partBounds } from '../core/geometry';
import { EditorError, type Part } from '../core/types';

type QueryArguments = {
  projectId?: string;
  query?: string;
  partIds?: string[];
  codes?: string[];
  moduleId?: string;
  folderId?: string;
  offset?: number;
  limit?: number;
  stockId?: string | null;
  includeEdges?: boolean;
  includeJoints?: boolean;
  selectedOnly?: boolean;
  expectedRevision?: number;
  includeGeometry?: boolean;
};
const candidate = (part: Part) => ({
  id: part.id,
  code: part.code,
  name: part.name,
  moduleId: part.moduleId,
});

/** Read-only, DOM-free projection. The project and any returned arrays are snapshots. */
export function sceneQuery(engine: EditorEngine, args: QueryArguments = {}) {
  validateCall('kap_scene_query', args);
  const actualRevision = engine.getProjectRevision(args.projectId);
  if (args.expectedRevision !== undefined && args.expectedRevision !== actualRevision) {
    throw new EditorError('REVISION_CONFLICT', '场景已改变，请从第一页重新查询。', {
      expectedRevision: args.expectedRevision,
      actualRevision,
    });
  }
  const project = engine.getSceneProject(args.projectId);
  const selection = engine.activeProjectId === project.id ? engine.selectionIds : [];
  const selectedSet = new Set(selection);
  if (args.stockId != null && !project.stocks?.some((s) => s.id === args.stockId)) {
    throw new EditorError('NOT_FOUND', '查询板材不存在', { stockId: args.stockId });
  }
  const folders = folderIndex(project);
  const inFolder = args.folderId
    ? new Set(folders.descendants(args.folderId).flatMap((folder) => folder.partIds))
    : null;
  const byId = new Map(project.parts.map((part) => [part.id, part]));
  if (args.moduleId !== undefined && !project.modules.some((module) => module.id === args.moduleId)) {
    throw new EditorError('NOT_FOUND', '查询模块不存在', { moduleId: args.moduleId });
  }
  const missingPartIds = args.partIds?.filter((partId) => !byId.has(partId));
  if (missingPartIds?.length) {
    throw new EditorError('NOT_FOUND', '查询零件 ID 不存在', { partIds: missingPartIds });
  }
  const byCode = new Map<string, Part[]>();
  for (const part of project.parts) {
    const entries = byCode.get(part.code) ?? [];
    entries.push(part);
    byCode.set(part.code, entries);
  }
  const missingCodes = args.codes?.filter((code) => !byCode.has(code));
  if (missingCodes?.length) {
    throw new EditorError('NOT_FOUND', '查询零件编号不存在；codes 为精确匹配，模糊查询请使用 query', {
      codes: missingCodes,
    });
  }
  const ambiguous = args.codes?.filter((code) => byCode.get(code)!.length > 1);
  if (ambiguous?.length) {
    throw new EditorError('AMBIGUOUS_CODE', '零件编号重复，请选择候选 ID 后使用 partIds 查询', {
      codes: ambiguous,
      candidates: ambiguous.flatMap((code) => byCode.get(code)!.map(candidate)),
    });
  }

  const partIds = args.partIds === undefined ? null : new Set(args.partIds);
  const codes = args.codes === undefined ? null : new Set(args.codes);
  const query = args.query?.trim().toLocaleLowerCase();
  const matches = project.parts.filter(
    (part) =>
      (!args.selectedOnly || selectedSet.has(part.id)) &&
      (args.stockId === undefined || args.stockId === getPartStockId(part)) &&
      (!inFolder || inFolder.has(part.id)) &&
      (!partIds || partIds.has(part.id)) &&
      (!codes || codes.has(part.code)) &&
      (args.moduleId === undefined || part.moduleId === args.moduleId) &&
      (!query ||
        part.name.toLocaleLowerCase().includes(query) ||
        part.code.toLocaleLowerCase().includes(query)),
  );
  const offset = args.offset ?? 0;
  const limit = args.limit ?? 30;
  const page = matches.slice(offset, offset + limit);
  const jointIds = new Map<string, string[]>();
  const stepIds = new Map<string, string[]>();
  for (const joint of project.joints) {
    for (const partId of new Set([joint.partA, joint.partB])) {
      const entries = jointIds.get(partId) ?? [];
      entries.push(joint.id);
      jointIds.set(partId, entries);
    }
  }
  for (const step of project.steps) {
    for (const partId of step.partIds) {
      const entries = stepIds.get(partId) ?? [];
      entries.push(step.id);
      stepIds.set(partId, entries);
    }
  }
  const selected = selection.filter((id) => byId.has(id));
  const shown = new Set(page.map((p) => p.id));
  const defaultStock = getManufacturing(project);
  const stockIndex = [
    { id: null, name: defaultStock.materialName, manufacturing: defaultStock },
    ...(project.stocks ?? []),
  ];
  return {
    projectId: project.id,
    name: project.name,
    revision: project.revision,
    units: 'mm',
    coordinates: {
      outline: '局部 XY 平面；矩形/圆的默认原点在中心；自定义多边形保留输入坐标。',
      thickness: '局部 Z，范围为 -thickness/2 到 +thickness/2。',
      position: '局部原点的世界 XYZ 毫米坐标；世界 Y 向上。',
      rotation: 'XYZ 欧拉角，单位度；绕局部原点旋转。',
      bounds: 'localBounds 为局部毫米包围盒，worldBounds 包含实际轮廓顶点旋转后的厚度范围。',
    },
    selection: selected,
    active: engine.activeProjectId === project.id,
    stocks: stockIndex.map(({ id, name, manufacturing: m }) => ({
      id,
      name,
      thickness: m.materialThickness,
      fitClearance: m.fitClearance,
      process: m.process,
    })),
    ...(args.includeJoints
      ? {
          joints: project.joints
            .filter((j) => shown.has(j.partA) || shown.has(j.partB))
            .map(({ id, name, type, partA, partB, anchorA, anchorB, clearance, tab }) => ({
              id,
              name,
              type,
              partA,
              partB,
              anchorA,
              anchorB,
              clearance,
              tab,
            })),
        }
      : {}),
    folders: (project.folders ?? []).map(({ id, name, parentId, partIds }) => ({
      id,
      name,
      parentId,
      directPartCount: partIds.length,
    })),
    counts: {
      parts: project.parts.length,
      modules: project.modules.length,
      joints: project.joints.length,
      steps: project.steps.length,
      materials: project.materials.length,
      assets: project.assets.length,
    },
    settings: {
      defaultThickness: project.settings.defaultThickness,
      clearance: project.settings.clearance,
      gridSize: project.settings.gridSize,
      snap: project.settings.snap,
      tutorial: project.settings.tutorial ?? { templateId: 'builtin' },
    },
    ...(project.manufacturing ? { manufacturing: project.manufacturing } : {}),
    materials: project.materials.map((material) => ({
      id: material.id,
      name: material.name,
      type: material.type,
      ...(material.presetId ||
      material.backPresetId ||
      material.textureLayers?.length ||
      material.backTextureLayers?.length
        ? {
            presetId: material.presetId ?? null,
            backPresetId: material.backPresetId ?? null,
            frontLayerCount: material.textureLayers?.length ?? 0,
            backLayerCount: material.backTextureLayers?.length ?? 0,
          }
        : {}),
    })),
    modules: project.modules.map(({ id, name, partIds }) => ({ id, name, partCount: partIds.length })),
    parts: page.map((part) => {
      const bounds = partBounds(part);
      return {
        id: part.id,
        code: part.code,
        name: part.name,
        moduleId: part.moduleId,
        stockId: getPartStockId(part),
        ...(args.includeEdges ? { edges: partEdges(part) } : {}),
        folderId: folders.owner.get(part.id) ?? null,
        materialId: part.materialId,
        visible: part.visible,
        locked: part.locked,
        position: part.position,
        rotation: part.rotation,
        thickness: part.thickness,
        localBounds: {
          min: [bounds.x, bounds.y, -part.thickness / 2],
          max: [bounds.maxX, bounds.maxY, part.thickness / 2],
          size: [bounds.width, bounds.height, part.thickness],
        },
        worldBounds: measureParts([part]).bounds,
        holeCount: part.holes.length,
        jointIds: jointIds.get(part.id) ?? [],
        stepIds: stepIds.get(part.id) ?? [],
        ...(args.includeGeometry ? { outline: part.outline, holes: part.holes } : {}),
      };
    }),
    pagination: {
      offset,
      limit,
      returned: page.length,
      totalMatches: matches.length,
      nextOffset: offset + page.length < matches.length ? offset + page.length : null,
    },
    nextTools: {
      discover: 'kap_tool_search 支持 names、query、stageable、includeSchema。',
      plan: 'kap_stage_preview 试算整层。正式提交后可用 kap_stage_status 按 requestId 查回执。',
      connector:
        'includeEdges 查询外边，kap_connector_preview 试配正交板，kap_connector_create 可直接放进同一阶段。',
      geometry: 'kap_scene_query：指定少量 partIds 或 codes 并设置 includeGeometry:true。',
      edit: 'kap_part_update / kap_part_transform：使用返回的稳定 ID、projectId 和 expectedRevision=revision；过期时重新查询。',
      connections: 'kap_joint_get / kap_step_get：按 jointIds / stepIds 读取需要检查的局部装配关系。',
      inspect: 'kap_view_focus：聚焦当前层；kap_preview_image：明确请求渲染图观察结构。',
      workflow:
        'kap_edit_stage：按底板、墙面、楼层、屋顶等模块逐层创建，每层提交后观察并继续；kap_module_transform 整体调整模块位置。',
    },
  };
}
