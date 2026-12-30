import { folderIssue } from './folders';
import { EditorError, type Diagnostic, type Project, type WorkspaceState } from './types';
import { findLink, linkDiagnostics, validateLinks } from '../projection/links';
import { normalizeProfile, partArea, jointCheck } from './geometry';
import { validateProjectSchema, validateWorkspaceSchema } from './schema';
import { getMaterialPreset } from '../materials/presets';
import { readNormalMap } from './normal-maps';
import { validateMechanics } from '../mechanics/validation';

export function validateProject(project: Project): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  if (!validateProjectSchema(project)) {
    return (validateProjectSchema.errors ?? []).map((error) => ({
      severity: 'error',
      code: 'INVALID_ARGUMENT',
      message: `工程结构不合法：${error.instancePath} ${error.message}`,
      field: error.instancePath,
    }));
  }
  const add = (code: string, message: string, extra: Partial<Diagnostic> = {}) =>
    diagnostics.push({ severity: 'error', code, message, ...extra });
  const ids = new Set<string>();
  for (const entity of [
    project,
    ...(project.projections ?? []),
    ...project.parts,
    ...(project.folders ?? []),
    ...project.modules,
    ...project.joints,
    ...project.materials,
    ...project.assets,
    ...project.steps,
    ...project.cameras,
    ...(project.stocks ?? []),
  ]) {
    if (ids.has(entity.id)) {
      add('INVALID_REFERENCE', `重复ID：${entity.id}`);
    }
    ids.add(entity.id);
  }
  const issue = folderIssue(project);
  if (issue) {
    add('INVALID_REFERENCE', issue, { field: 'folders' });
  }
  const parts = new Map(project.parts.map((p) => [p.id, p]));
  const modules = new Map(project.modules.map((m) => [m.id, m]));
  const materials = new Map(project.materials.map((m) => [m.id, m]));
  const assets = new Map(project.assets.map((a) => [a.id, a]));
  const cameras = new Map(project.cameras.map((c) => [c.id, c]));
  const stocks = new Map((project.stocks ?? []).map((stock) => [stock.id, stock]));
  diagnostics.push(...validateMechanics(project));
  if (!project.materials.length) {
    add('INVALID_REFERENCE', '工程至少需要一种材质');
  }
  for (const part of project.parts) {
    try {
      normalizeProfile(part);
      if (partArea(part) <= 0) {
        add('INVALID_GEOMETRY', '零件净面积必须大于零', { partId: part.id });
      }
    } catch (error) {
      add('INVALID_GEOMETRY', (error as Error).message, { partId: part.id });
    }
    if (!materials.has(part.materialId)) {
      add('INVALID_REFERENCE', '零件引用的材质不存在', { partId: part.id });
    }
    if (part.stockId != null && !stocks.has(part.stockId)) {
      add('INVALID_REFERENCE', '零件引用的生产板材不存在', { partId: part.id, field: 'stockId' });
    }
    if (
      part.moduleId !== null &&
      (!modules.has(part.moduleId) || !modules.get(part.moduleId)!.partIds.includes(part.id))
    ) {
      add('INVALID_REFERENCE', '零件与模块归属不一致', { partId: part.id });
    }
    for (const ring of [part.outline, ...part.holes]) {
      if (
        ring.some(
          (p, i) =>
            Math.hypot(p[0] - ring[(i + 1) % ring.length][0], p[1] - ring[(i + 1) % ring.length][1]) <
            part.thickness / 4,
        )
      ) {
        diagnostics.push({
          severity: 'warning',
          code: 'SMALL_FEATURE',
          message: '轮廓包含比板厚四分之一更短的边，请检查切割细节。',
          partId: part.id,
        });
        break;
      }
    }
  }
  const assigned = new Set<string>();
  for (const module of project.modules) {
    for (const id of module.partIds) {
      if (assigned.has(id) || !parts.has(id) || parts.get(id)!.moduleId !== module.id) {
        add('INVALID_REFERENCE', `模块成员或归属不一致：${id}`);
      }
      assigned.add(id);
    }
  }
  for (const part of project.parts) {
    if (part.moduleId === null && assigned.has(part.id)) {
      add('INVALID_REFERENCE', '未分组零件出现在模块中', { partId: part.id });
    }
  }
  if (project.projections?.length) {
    try {
      validateLinks(project);
      diagnostics.push(...linkDiagnostics(project).map((d) => ({ ...d, severity: 'warning' as const })));
    } catch (e) {
      add('INVALID_REFERENCE', (e as Error).message);
    }
  }
  for (const joint of project.joints) {
    if (joint.partA === joint.partB || !parts.has(joint.partA) || !parts.has(joint.partB)) {
      add('INVALID_REFERENCE', '接头必须引用两个存在且不同的零件', { jointId: joint.id });
      continue;
    }
    if (joint.tab && Math.hypot(...joint.tab.direction) < 1e-7) {
      add('INVALID_GEOMETRY', '插舌方向不能为零', { jointId: joint.id });
    }
    if (findLink(project, joint)) {
      continue;
    } // full solid/sweep checks run in the assembly worker
    const check = jointCheck(project, joint);
    if (!check.aligned) {
      diagnostics.push({
        severity: 'warning',
        code: 'JOINT_ALIGNMENT',
        message: `连接尚未对齐，锚点距离 ${check.distance.toFixed(3)} mm。`,
        jointId: joint.id,
      });
    }
  }
  for (const material of project.materials) {
    for (const id of [material.textureAssetId, material.backTextureAssetId]) {
      if (id !== null && !assets.has(id)) {
        add('INVALID_REFERENCE', `材质引用的图片不存在：${id}`);
      }
    }
    for (const id of [material.presetId, material.backPresetId]) {
      if (id != null && !getMaterialPreset(id)) {
        add('INVALID_REFERENCE', `材质引用的内置材质不存在：${id}`);
      }
    }
    for (const key of ['normalMap', 'backNormalMap'] as const) {
      const normal = readNormalMap(material, key === 'backNormalMap');
      const field = `materials.${material.id}.${key}`;
      if (normal.source === 'normal' && normal.assetId === null) {
        add('INVALID_REFERENCE', '自定义法线模式需要选择已导入的图片资源', { field });
      }
      if (normal.assetId !== null && !assets.has(normal.assetId)) {
        add('INVALID_REFERENCE', `法线设置引用的图片不存在：${normal.assetId}`, { field });
      }
    }
    for (const key of ['textureLayers', 'backTextureLayers'] as const) {
      const layerIds = new Set<string>();
      for (const layer of material[key] ?? []) {
        if (layerIds.has(layer.id)) {
          add('INVALID_REFERENCE', `同一面的图片图层 ID 重复：${layer.id}`, {
            field: `materials.${material.id}.${key}`,
          });
        }
        layerIds.add(layer.id);
        if (!assets.has(layer.assetId)) {
          add('INVALID_REFERENCE', `图片图层引用的图片不存在：${layer.assetId}`, {
            field: `materials.${material.id}.${key}.${layer.id}`,
          });
        }
      }
    }
    if (material.textureScale.some((s) => s <= 0)) {
      add('INVALID_ARGUMENT', '贴图缩放必须大于零');
    }
    if (material.backTextureScale?.some((s) => s <= 0)) {
      add('INVALID_ARGUMENT', '背面贴图缩放必须大于零');
    }
  }
  for (const asset of project.assets) {
    if (!asset.dataUrl.startsWith(`data:${asset.mime};base64,`)) {
      add('INVALID_ARGUMENT', '图片MIME与数据类型不一致');
      continue;
    }
    try {
      const binary = atob(asset.dataUrl.slice(asset.dataUrl.indexOf(',') + 1));
      const byte = (n: number) => binary.charCodeAt(n);
      if (binary.length > 20 * 1024 * 1024) {
        add('INVALID_ARGUMENT', '图片资源不能超过20MB');
      }
      const valid =
        asset.mime === 'image/png'
          ? binary.length >= 24 && [137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => byte(i) === n)
          : asset.mime === 'image/jpeg'
            ? binary.length >= 4 && byte(0) === 255 && byte(1) === 216 && byte(2) === 255
            : binary.length >= 12 && binary.slice(0, 4) === 'RIFF' && binary.slice(8, 12) === 'WEBP';
      if (!valid) {
        add('INVALID_ARGUMENT', `图片文件签名无效：${asset.name}`);
      }
    } catch {
      add('INVALID_ARGUMENT', '图片Base64无效');
    }
  }
  for (const step of project.steps) {
    if (step.partIds.some((id) => !parts.has(id))) {
      add('INVALID_REFERENCE', `装配步骤引用的零件不存在：${step.name}`);
    }
    if (step.cameraId !== null && !cameras.has(step.cameraId)) {
      add('INVALID_REFERENCE', '装配步骤引用的相机不存在');
    }
    if (step.distance > 0 && Math.hypot(...step.direction) < 1e-7) {
      add('INVALID_ARGUMENT', '装配运动方向不能为零');
    }
  }
  for (const camera of project.cameras) {
    if (Math.hypot(...camera.position.map((n, i) => n - camera.target[i])) < 1e-7) {
      add('INVALID_ARGUMENT', '相机位置不能与目标重合');
    }
  }
  for (const [index, m] of [
    project.manufacturing,
    ...(project.stocks ?? []).map((stock) => stock.manufacturing),
  ].entries()) {
    if (m) {
      const field = index === 0 ? 'manufacturing' : `stocks.${index - 1}.manufacturing`;
      if (m.margin * 2 >= Math.min(m.sheetWidth, m.sheetHeight)) {
        add('INVALID_ARGUMENT', '纸张边距不能占满可用版面', { field });
      }
      if (m.process === 'die-cut' && m.kerf !== 0) {
        add('INVALID_ARGUMENT', '模切工艺的刀缝补偿必须为零；请通过试插间隙控制配合', { field });
      }
    }
  }
  if (project.layout) {
    if (project.layout.sheetStockIds) {
      if (project.layout.sheetStockIds.length !== project.layout.sheetCount) {
        add('INVALID_ARGUMENT', '排版板材列表必须与纸张数量一致', { field: 'layout.sheetStockIds' });
      }
      for (const stockId of project.layout.sheetStockIds) {
        if (stockId !== null && !stocks.has(stockId)) {
          add('INVALID_REFERENCE', '排版引用的生产板材不存在', { field: 'layout.sheetStockIds' });
        }
      }
    }
    const seen = new Set<string>();
    for (const placement of project.layout.placements) {
      const part = parts.get(placement.partId);
      if (!part) {
        add('INVALID_REFERENCE', '排版引用的零件不存在', { partId: placement.partId });
      }
      if (seen.has(placement.partId)) {
        add('INVALID_REFERENCE', '排版中零件重复', { partId: placement.partId });
      }
      seen.add(placement.partId);
      if (placement.sheet >= project.layout.sheetCount) {
        add('INVALID_ARGUMENT', '排版页码超过纸张数量');
      }
      if (part && (part.stockId ?? null) !== (project.layout.sheetStockIds?.[placement.sheet] ?? null)) {
        add('STOCK_SHEET_MISMATCH', `${part.code} 的生产板材与所在版面不一致，请重新排版`, {
          partId: part.id,
          field: 'layout.sheetStockIds',
        });
      }
    }
    if (project.layout.sourceRevision !== project.revision) {
      diagnostics.push({
        severity: 'warning',
        code: 'LAYOUT_STALE',
        message: '工程版本与排版来源不同，生产输出前请重新检查或排版。',
      });
    }
  }
  return diagnostics;
}
export function assertValidProject(project: Project) {
  const diagnostics = validateProject(project);
  const errors = diagnostics.filter((d) => d.severity === 'error');
  if (errors.length) {
    throw new EditorError(errors[0].code, errors[0].message, errors);
  }
  return diagnostics;
}
export function assertValidWorkspace(workspace: WorkspaceState) {
  if (!validateWorkspaceSchema(workspace)) {
    throw new EditorError('INVALID_ARGUMENT', '工作区结构无效', validateWorkspaceSchema.errors);
  }
  const ids = new Set<string>();
  for (const p of workspace.projects) {
    if (ids.has(p.id)) {
      throw new EditorError('INVALID_REFERENCE', '工作区工程ID重复');
    }
    ids.add(p.id);
    assertValidProject(p);
  }
  if (workspace.activeProjectId !== null && !ids.has(workspace.activeProjectId)) {
    throw new EditorError('INVALID_REFERENCE', '活动工程不存在');
  }
  const active = workspace.projects.find((p) => p.id === workspace.activeProjectId);
  if (workspace.selection.some((id) => !active?.parts.some((p) => p.id === id))) {
    throw new EditorError('INVALID_REFERENCE', '选择包含不存在的零件');
  }
  if (workspace.view.cameraId && !active?.cameras.some((c) => c.id === workspace.view.cameraId)) {
    throw new EditorError('INVALID_REFERENCE', '视图相机不存在');
  }
  if (workspace.playback.stepId && !active?.steps.some((s) => s.id === workspace.playback.stepId)) {
    throw new EditorError('INVALID_REFERENCE', '播放步骤不存在');
  }
}
