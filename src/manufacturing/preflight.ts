import type { Diagnostic, Project } from '../core/types';
import { validateProject } from '../core/validation';
import { productionPreflight } from './model';
import { inspectReadiness, type ReadinessReport } from './readiness-inspection';
import { checkAssembly } from './assembly-check';
import type { AssemblyReport } from './assembly-inspection';
import { checkPhysics } from '../physics/check';
import type { PhysicsReport } from '../physics/types';
import { getMaterialPreset } from '../materials/presets';
import { loadPresetImage } from '../render/preset-images';
import { solidInspectionSummary } from './solid-inspection';
import {
  checkMechanismProduction,
  aggregateMechanismProductionStage,
  type MechanismProductionReport,
} from '../mechanics/production-check';
export interface ProductionCheck {
  id: string;
  name: string;
  status: 'passed' | 'warning' | 'failed' | 'incomplete' | 'cancelled' | 'skipped';
  detail?: string;
}
export interface BuiltInMaterialDecoding {
  presetId: string;
  sourcePath: string;
  sourceSha256: string;
  status: 'passed' | 'failed' | 'skipped';
  decodePassed: boolean;
  width?: number;
  height?: number;
}
export interface ProductionReport {
  projectId: string;
  revision: number;
  valid: boolean;
  checks: ProductionCheck[];
  diagnostics: Diagnostic[];
  assembly: AssemblyReport | null;
  readiness: ReadinessReport | null;
  imageDecoding: Array<{ assetId: string; status: 'passed' | 'failed' | 'skipped' }>;
  builtInMaterialDecoding: BuiltInMaterialDecoding[];
  physics: PhysicsReport | null;
  mechanismPhysics?: MechanismProductionReport;
  elapsedMs: number;
  physicsSkippedReason?: string;
}
const grade = (issues: Diagnostic[]): ProductionCheck['status'] =>
  issues.some((d) => d.severity === 'error')
    ? 'failed'
    : issues.some((d) => d.severity === 'warning')
      ? 'warning'
      : 'passed';
const unique = (issues: Diagnostic[]) => {
  const seen = new Set<string>();
  return issues.filter((d) => {
    const key = JSON.stringify([d.code, d.partId, d.relatedPartId, d.jointId, d.stepId, d.message]);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
};
async function decodePrintAssets(project: Project, readiness: ReadinessReport) {
  const issues: Diagnostic[] = [];
  const results: ProductionReport['imageDecoding'] = [];
  for (const item of readiness.assetInspections) {
    if (item.status === 'invalid') {
      results.push({ assetId: item.assetId, status: 'failed' });
      continue;
    }
    const asset = project.assets.find((a) => a.id === item.assetId);
    if (!asset) {
      continue;
    }
    const partId = readiness.printFaces.find((f) => f.assetId === item.assetId)?.partId;
    if (typeof createImageBitmap === 'undefined') {
      results.push({ assetId: item.assetId, status: 'skipped' });
      issues.push({
        severity: 'warning',
        code: 'PRINT_DECODE_UNVERIFIED',
        partId,
        message: `${item.name} 当前环境未执行像素解码；正式浏览器生产导出时还需实际解码。`,
      });
      continue;
    }
    if ((item.width || 0) * (item.height || 0) > 100_000_000) {
      results.push({ assetId: item.assetId, status: 'failed' });
      issues.push({
        severity: 'error',
        code: 'PRINT_IMAGE_PIXEL_LIMIT',
        partId,
        message: `${item.name} 超过当前1亿像素解码上限，请先缩小源图再导入。`,
      });
      continue;
    }
    try {
      const binary = atob(asset.dataUrl.split(',')[1]);
      const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: asset.mime }));
      image.close();
      results.push({ assetId: item.assetId, status: 'passed' });
    } catch {
      results.push({ assetId: item.assetId, status: 'failed' });
      issues.push({
        severity: 'error',
        code: 'PRINT_ASSET_DECODE_FAILED',
        partId,
        message: `${item.name} 无法解码为实际印刷像素，请重新导入有效图像。`,
      });
    }
  }
  return { issues, results };
}
/** Verify only the original colour map needed by manufacturing. Loading is
 * sequential, each shared preset is decoded once, and no 4K canvas is retained. */
export async function decodeBuiltInPrintMaterials(
  readiness: ReadinessReport,
  onProgress: (text: string) => void = () => {},
) {
  const issues: Diagnostic[] = [];
  const results: BuiltInMaterialDecoding[] = [];
  const seen = new Set<string>();
  const count = new Set(
    readiness.printFaces
      .filter((face) => face.source === 'scan' && face.presetId)
      .map((face) => face.presetId),
  ).size;
  for (const face of readiness.printFaces) {
    if (face.source !== 'scan' || !face.presetId || seen.has(face.presetId)) {
      continue;
    }
    seen.add(face.presetId);
    const preset = getMaterialPreset(face.presetId);
    const base: BuiltInMaterialDecoding = {
      presetId: face.presetId,
      sourcePath: face.sourcePath || '',
      sourceSha256: face.sourceSha256 || '',
      status: 'failed',
      decodePassed: false,
    };
    const label = `内置扫描材质「${face.presetName || face.presetId}」`;
    const field = `materials.presets.${face.presetId}`;
    if (face.status === 'invalid' || !preset?.scan) {
      results.push(base);
      issues.push({
        severity: 'error',
        code: 'PRINT_PRESET_DECODE_FAILED',
        partId: face.partId,
        field,
        message: `${label}缺少有效原色贴图清单，无法验证印刷资源。`,
      });
      continue;
    }
    if (typeof document === 'undefined') {
      results.push({ ...base, status: 'skipped' });
      issues.push({
        severity: 'warning',
        code: 'PRINT_PRESET_DECODE_UNVERIFIED',
        partId: face.partId,
        field,
        message: `${label}当前环境未验证原图文件摘要和像素解码；正式浏览器生产导出时必须完成校验。`,
      });
      continue;
    }
    let image: HTMLCanvasElement | undefined;
    try {
      onProgress(`验证内置扫描材质原图 ${results.length + 1}/${count} · ${face.presetName || face.presetId}`);
      image = await loadPresetImage(preset, 'print');
      results.push({
        ...base,
        status: 'passed',
        decodePassed: true,
        width: image.width,
        height: image.height,
      });
    } catch (error) {
      results.push(base);
      issues.push({
        severity: 'error',
        code: 'PRINT_PRESET_DECODE_FAILED',
        partId: face.partId,
        field,
        message: `${label}原色贴图校验或解码失败：${error instanceof Error ? error.message : String(error)}。请修复应用内置材质资源后再导出。`,
      });
    } finally {
      if (image) {
        image.width = image.height = 1;
      }
    }
  }
  return { issues, results };
}
import { registry } from '../extensions/registry';
export async function inspectProduction(
  project: Project,
  onProgress: (text: string) => void = () => {},
  extraDiagnostics: Diagnostic[] = [],
  signal?: AbortSignal,
): Promise<ProductionReport> {
  registry.leases++;
  try {
    await registry.emit('onWillPreflight', { revision: project.revision }, project, undefined, signal);
    const report = await inspectSnapshot(project, onProgress, extraDiagnostics, signal);
    await registry.emit(
      'onDidPreflight',
      { valid: report.valid, checks: report.checks, diagnostics: report.diagnostics },
      project,
      undefined,
      signal,
    );
    return report;
  } finally {
    registry.leases--;
  }
}
async function inspectSnapshot(
  project: Project,
  onProgress: (text: string) => void,
  extraDiagnostics: Diagnostic[],
  signal?: AbortSignal,
): Promise<ProductionReport> {
  const observer = onProgress;
  onProgress = (text) => {
    signal?.throwIfAborted();
    observer(text);
  };
  signal?.throwIfAborted();
  const started = performance.now();
  const report: ProductionReport = {
    projectId: project.id,
    revision: project.revision,
    valid: false,
    checks: [],
    diagnostics: [],
    assembly: null,
    readiness: null,
    imageDecoding: [],
    builtInMaterialDecoding: [],
    physics: null,
    elapsedMs: 0,
  };
  const domain = validateProject(project).filter((d) => d.code !== 'JOINT_ALIGNMENT');
  report.checks.push({ id: 'domain', name: '工程数据与轮廓', status: grade(domain) });
  report.diagnostics.push(...domain);
  if (domain.some((d) => d.severity === 'error')) {
    report.physicsSkippedReason = '工程数据无效，后续检查未执行';
    if (project.mechanics?.mechanisms.length) {
      report.checks.push(
        ...[
          ['mechanism-construction', '机构构造与连接'],
          ['mechanism-motion', '完整周期 / 有限行程'],
          ['physics', '机构受载与稳定性'],
        ].map(([id, name]) => ({
          id,
          name,
          status: 'skipped' as const,
          detail: report.physicsSkippedReason,
        })),
      );
    }
    report.elapsedMs = performance.now() - started;
    return report;
  }
  onProgress('检查制造、编号、说明书和印刷资源…');
  const manufacturing = productionPreflight(project, project.layout, false).filter(
    (d) => d.code !== 'PART_WITHOUT_STEP',
  );
  const readiness = inspectReadiness(project);
  report.readiness = readiness;
  const decoded = await decodePrintAssets(project, readiness);
  report.imageDecoding = decoded.results;
  if (readiness.printFaces.some((face) => face.source === 'scan')) {
    onProgress('验证内置扫描材质原图、文件摘要和印刷像素…');
  }
  const builtIn = await decodeBuiltInPrintMaterials(readiness, onProgress);
  report.builtInMaterialDecoding = builtIn.results;
  const readyIssues = [...readiness.diagnostics, ...decoded.issues, ...builtIn.issues];
  report.checks.push(
    {
      id: 'manufacturing',
      name: '工艺、板材、刀线与拼板',
      status: grade([...manufacturing, ...extraDiagnostics]),
    },
    { id: 'readiness', name: '编号、装配覆盖与印刷质量', status: grade(readyIssues) },
  );
  report.diagnostics.push(...manufacturing, ...extraDiagnostics, ...readyIssues);
  report.assembly = await checkAssembly(project, onProgress);
  const a = report.assembly;
  report.diagnostics.push(...a.diagnostics);
  report.checks.push(
    {
      id: 'solids',
      name: '全部片件实体穿模',
      status: a.solids?.status === 'passed' ? 'passed' : a.solids ? 'failed' : 'skipped',
      detail: a.solids ? solidInspectionSummary(a.solids) : '未完成',
    },
    {
      id: 'connections',
      name: '真实连接与孔槽匹配',
      status: a.connections ? grade(a.connections.diagnostics) : 'skipped',
      detail: a.connections
        ? `${a.connections.validJoints.length} 个有效连接 / ${a.connections.connectedComponents.length} 个连通组件`
        : '未完成',
    },
    {
      id: 'paths',
      name: '装配顺序与连续装入路径',
      status:
        a.paths?.status === 'passed'
          ? 'passed'
          : a.paths?.status === 'skipped' || !a.paths
            ? 'skipped'
            : 'failed',
      detail: a.paths?.scope,
    },
  );
  if (!report.diagnostics.some((d) => d.severity === 'error')) {
    await registry.emit('onWillPhysics', { revision: project.revision }, project, undefined, signal);
  }
  if (project.mechanics?.mechanisms.length) {
    if (report.diagnostics.some((d) => d.severity === 'error')) {
      report.physicsSkippedReason =
        '先修复结构、制造或装配错误，再进行机构受载检查；仍核验并保留可完成的机构构造与运动范围。';
    }
    report.mechanismPhysics = await checkMechanismProduction(project, onProgress, signal, {
      skipPhysicsReason: report.physicsSkippedReason,
    });
    report.diagnostics.push(...report.mechanismPhysics.diagnostics);
    report.checks.push(
      {
        id: 'mechanism-construction',
        name: '机构构造与连接',
        status: aggregateMechanismProductionStage(report.mechanismPhysics, 'construction'),
        detail: '逐机构核对真实板件、胶接、承轴孔、挡圈、导轨和传动连接。',
      },
      {
        id: 'mechanism-motion',
        name: '完整周期 / 有限行程',
        status: aggregateMechanismProductionStage(report.mechanismPhysics, 'motion'),
        detail: '按原始运动报告核验完整重复周期或实际有限工作范围。',
      },
      {
        id: 'physics',
        name: '机构受载与稳定性',
        status: aggregateMechanismProductionStage(report.mechanismPhysics, 'physics'),
        detail: report.mechanismPhysics.scope,
      },
    );
  } else if (report.diagnostics.some((d) => d.severity === 'error')) {
    report.physicsSkippedReason = '先修复结构、制造或装配错误，再进行重力检查；未用胶接掩盖穿模。';
    report.checks.push({
      id: 'physics',
      name: '重力稳定性',
      status: 'skipped',
      detail: report.physicsSkippedReason,
    });
  } else {
    report.physics = await checkPhysics(project, { signal, onProgress: (p) => onProgress(p.message) });
    report.diagnostics.push(...report.physics.diagnostics);
    report.checks.push({
      id: 'physics',
      name: '重力稳定性',
      status: report.physics.passed ? 'passed' : 'failed',
    });
  }
  signal?.throwIfAborted();
  if (report.physics || report.mechanismPhysics) {
    await registry.emit(
      'onDidPhysics',
      { physics: report.physics, mechanismPhysics: report.mechanismPhysics },
      project,
      undefined,
      signal,
    );
  }
  const extra = await registry.checks(project, signal);
  report.checks.push(...extra.checks);
  report.diagnostics.push(...extra.diagnostics);
  report.diagnostics = unique(report.diagnostics);
  report.valid =
    !report.diagnostics.some((d) => d.severity === 'error') &&
    (!!report.physics?.passed || report.mechanismPhysics?.status === 'passed');
  report.elapsedMs = performance.now() - started;
  return report;
}
