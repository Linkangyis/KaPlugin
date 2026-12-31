import type { Diagnostic, PhysicsSettings } from '../core/types';
import type { AssemblyMovement, ModuleMovement, PartMovement, PhysicsReport } from './types';
import type { PhysicsContactQuality } from './contact-quality';

/** Only strict running maxima can change a first-crossing time. Retain doubles
 * in solver order, never a sampled or rounded approximation. */
export interface MotionHistory {
  rows: { id: string; peaks: Float64Array }[];
  initialDiagnostics: Diagnostic[];
}
export type HistorySink = (trace: MotionHistory) => void;

export function assessMovement(unsorted: PartMovement[], s: PhysicsSettings) {
  for (const m of unsorted) {
    m.reasons = [];
    const prefix = m.motionKind === 'rigid-assembly' ? '随胶接整体' : '';
    if (m.maxDisplacementMm > s.displacementThresholdMm) {
      m.reasons.push(prefix + '大幅位移');
    }
    if (m.maxDropMm > s.dropThresholdMm) {
      m.reasons.push(prefix + '掉落');
    }
    if (m.maxRotationDeg > s.rotationThresholdDeg) {
      m.reasons.push(prefix + '转动/倾倒');
    }
    m.failed = m.reasons.length > 0;
  }
  const groups = new Map<string, ModuleMovement>();
  for (const r of unsorted) {
    const m = r;
    const key = m.moduleId || '__unassigned__';
    let group = groups.get(key);
    if (!group) {
      group = {
        moduleId: m.moduleId,
        moduleName: m.moduleName,
        partCount: 0,
        movedPartIds: [],
        maxDisplacementMm: 0,
        maxDropMm: 0,
        maxRotationDeg: 0,
        failed: false,
      };
      groups.set(key, group);
    }
    group.partCount++;
    group.maxDisplacementMm = Math.max(group.maxDisplacementMm, m.maxDisplacementMm);
    group.maxDropMm = Math.max(group.maxDropMm, m.maxDropMm);
    group.maxRotationDeg = Math.max(group.maxRotationDeg, m.maxRotationDeg);
    if (m.failed) {
      group.failed = true;
      group.movedPartIds.push(m.partId);
    }
  }

  return [...groups.values()].sort((a, b) => b.maxDisplacementMm - a.maxDisplacementMm);
}
export function movementDiagnostics(
  diagnostics: Diagnostic[],
  parts: PartMovement[],
  modules: ModuleMovement[],
  assemblies: AssemblyMovement[],
  contactQuality: PhysicsContactQuality,
  s: PhysicsSettings,
) {
  const moved = parts.filter((p) => p.failed);
  const reliable = contactQuality.status === 'passed';
  const passed = reliable && moved.length === 0;
  for (const assembly of assemblies.filter((a) => reliable && a.failed)) {
    diagnostics.push({
      severity: 'error',
      code: 'PHYSICS_ASSEMBLY_MOVED',
      message: `胶接总装（${assembly.partCodes.join('、')}）整体移动：下落 ${assembly.maxDropMm.toFixed(2)} mm；内部相对姿态保持固定，应检查总装承托，不能将这些片件分别解释为脱胶。`,
    });
  }
  diagnostics.push(...contactQuality.diagnostics);
  diagnostics.push({
    severity: passed ? 'info' : 'error',
    code: !reliable ? 'PHYSICS_CONTACT_QUALITY_ERROR' : passed ? 'PHYSICS_PASSED' : 'PHYSICS_FAILED',
    message: !reliable
      ? '模拟末态存在超出数值容差的穿模或接触检查未完成，本次位移结果不能直接解释为实物松脱。'
      : passed
        ? `物理模拟通过：${parts.length} 片在 ${s.durationSec} 秒重力模拟中均未超过阈值。`
        : `物理模拟不通过：${moved.length} 片、${modules.filter((m) => m.failed).length} 组存在掉落或大幅移动。`,
  });
  for (const group of modules.filter((m) => reliable && m.failed)) {
    diagnostics.push({
      severity: 'error',
      code: 'PHYSICS_MODULE_MOVED',
      moduleId: group.moduleId || undefined,
      message: `${group.moduleName}：最大位移 ${group.maxDisplacementMm.toFixed(2)} mm，下落 ${group.maxDropMm.toFixed(2)} mm；异常零件 ${parts
        .filter((p) => group.movedPartIds.includes(p.partId))
        .map((p) => `${p.code} ${p.name}`)
        .join('、')}。`,
    });
  }

  return passed;
}
/** Re-evaluate decision limits only. No pose, contact, or time integration depends on these limits. */
export function reassessMotion(cached: PhysicsReport, trace: MotionHistory, settings: PhysicsSettings) {
  if (
    cached.status === 'error' ||
    cached.contactQuality?.status !== 'passed' ||
    trace.rows.length !== cached.parts.length
  ) {
    return;
  }
  const report = structuredClone(cached);
  const byId = new Map(report.parts.map((p) => [p.partId, p]));
  const unsorted: PartMovement[] = [];
  for (const { id, peaks } of trace.rows) {
    const m = byId.get(id);
    if (!m) {
      return;
    }
    unsorted.push(m);
    m.firstFailureTimeSec = null;
    for (let i = 0; i < peaks.length; i += 4) {
      if (
        peaks[i + 1] > settings.displacementThresholdMm ||
        peaks[i + 2] > settings.dropThresholdMm ||
        peaks[i + 3] > settings.rotationThresholdDeg
      ) {
        m.firstFailureTimeSec = peaks[i];
        break;
      }
    }
  }
  report.settings = { ...settings };
  report.modules = assessMovement(unsorted, settings);
  for (const assembly of report.assemblies) {
    assembly.failed = assembly.partIds.some((id) => byId.get(id)!.failed);
  }
  report.diagnostics = structuredClone(trace.initialDiagnostics);
  report.passed = movementDiagnostics(
    report.diagnostics,
    report.parts,
    report.modules,
    report.assemblies,
    report.contactQuality!,
    settings,
  );
  report.status = report.passed ? 'passed' : 'failed';
  return report;
}
