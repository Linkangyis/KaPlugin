import type { Diagnostic, Project } from '../core/types';
import { getPhysicsSettings } from '../physics/types';
import { beginExportProgress } from '../io/export-progress';
import { prepareIsolatedUnifiedMechanismRuntime } from './unified-runtime';
import { runConstructionWorker } from './check-tools';
import { inspectUnifiedMechanism, hasCompleteMechanismMaterialCertificate } from './unified-inspection';
import { runMechanismPhysicsWorker } from './physics-tools';
import {
  groundPhysicalCoverageProblem,
  groundPhysicsSourceDigest,
  groundPhysicsFamily,
  type GroundMechanismPhysicsReport,
} from './ground-physics-coverage';
import type { MechanismCheckReport } from './check-tools';

export interface MechanismProductionReport {
  projectId: string;
  revision: number;
  status: 'passed' | 'failed' | 'incomplete' | 'cancelled';
  sourceDigest: string;
  sourcePartIds: string[];
  diagnostics: Diagnostic[];
  checks: MechanismProductionRow[];
  scope: string;
  elapsedMs: number;
  cacheHit?: boolean;
}
export type MechanismProductionStageStatus = 'passed' | 'failed' | 'incomplete' | 'cancelled' | 'skipped';
export interface MechanismProductionRow {
  mechanismId: string;
  name?: string;
  sourcePartIds?: string[];
  requiredInputTurns: number;
  construction: MechanismCheckReport | null;
  physics: GroundMechanismPhysicsReport | null;
  constructionError?: string;
  physicsStatus?: MechanismProductionStageStatus;
  physicsReason?: string;
}
/** Presentation is derived from original reports, never a new certificate. A
 * G1 motion report is produced only after construction passes; G2 world-motion
 * failure remains separate from its already recorded actual support evidence. */
export function mechanismProductionStages(row: MechanismProductionRow) {
  const c = row.construction;
  const m = c?.motion;
  const g = c?.g2;
  const stale = c?.diagnostics.some((d) => /SOURCE_CHANGED|STALE/.test(d.code));
  let construction: MechanismProductionStageStatus =
    c?.status ?? (row.constructionError ? 'incomplete' : 'skipped');
  if (c?.evidence.some((e) => e.check !== 'g2-world-motion' && e.status === 'failed')) {
    construction = 'failed';
  } else if (c?.evidence.some((e) => e.check !== 'g2-world-motion' && e.status === 'incomplete')) {
    construction = 'incomplete';
  } else if (
    c &&
    (m || g) &&
    !c.diagnostics.some(
      (d) =>
        d.severity === 'error' &&
        !d.code.startsWith('MECHANISM_CYCLE_') &&
        !d.code.startsWith('G2_CONSTRUCTION_MATERIAL_'),
    ) &&
    c.evidence.length
  ) {
    construction = 'passed';
  }
  if (stale) {
    construction = 'incomplete';
  }
  let motion: MechanismProductionStageStatus = 'skipped';
  if (m) {
    motion =
      m.status === 'passed' && m.completeCycleCertified
        ? 'passed'
        : m.status === 'passed'
          ? 'incomplete'
          : m.status;
  } else if (g) {
    motion =
      g.status === 'passed' && g.completeWorkingRangeCertified
        ? 'passed'
        : g.status === 'passed'
          ? 'incomplete'
          : g.status;
  } else if (c && construction === 'passed') {
    motion = 'incomplete';
  }
  if (stale && motion !== 'skipped') {
    motion = 'incomplete';
  }
  const physics: MechanismProductionStageStatus = row.physicsStatus ?? row.physics?.status ?? 'skipped';
  return { construction, motion, physics };
}
export function aggregateMechanismProductionStage(
  report: MechanismProductionReport,
  stage: keyof ReturnType<typeof mechanismProductionStages>,
): MechanismProductionStageStatus {
  const states = report.checks.map((row) => mechanismProductionStages(row)[stage]);
  if (states.includes('failed')) {
    return 'failed';
  }
  if (states.includes('cancelled')) {
    return 'cancelled';
  }
  if (states.includes('incomplete')) {
    return 'incomplete';
  }
  if (states.length && states.every((s) => s === 'passed')) {
    return 'passed';
  }
  return states.some((s) => s !== 'skipped') ? 'incomplete' : 'skipped';
}
const cache = new Map<string, MechanismProductionReport>();
export function clearMechanismProductionCache() {
  cache.clear();
}

/** Full source/material geometry, plus both loaded intervals selected in the
 * project. Duration-only coverage is explicit and never called a full cycle. */
export async function checkMechanismProduction(
  project: Project,
  onProgress: (message: string) => void = () => {},
  signal?: AbortSignal,
  options: { skipPhysicsReason?: string } = {},
): Promise<MechanismProductionReport> {
  const started = performance.now();
  const sourceDigest = await groundPhysicsSourceDigest(project);
  const key = sourceDigest;
  const settings = getPhysicsSettings(project);
  const timed = settings.mechanismLoadMode !== 'full-cycle';
  const durationSec = settings.mechanismDurationSec ?? 1;
  const report: MechanismProductionReport = {
    projectId: project.id,
    revision: project.revision,
    status: 'incomplete',
    sourceDigest,
    sourcePartIds: project.parts.map((part) => part.id),
    diagnostics: [],
    checks: [],
    elapsedMs: 0,
    scope: `完整真实板件、原始构造与运动工作域，加${timed ? `正反每向 ${durationSec} 秒（仅该时段，非完整受载周期）` : '正反完整实际输入周期'}的自由机架受载及稳定性。孔轴/导轨为理想刚性居中，材料密度与地面摩擦为声明参数；不证明真实木料、胶水强度、加工误差或耐久。`,
  };
  const finish = () => {
    report.elapsedMs = performance.now() - started;
    return report;
  };
  const reject = (code: string, message: string, extra: Partial<Diagnostic> = {}) => {
    report.diagnostics.push({ severity: 'error', code, message, ...extra });
  };
  if (signal?.aborted) {
    report.status = 'cancelled';
    reject('MECHANISM_PHYSICS_CANCELLED', '机构生产检查已取消');
    return finish();
  }
  const mechanisms = project.mechanics?.mechanisms ?? [];
  report.checks = mechanisms.map((m) => ({
    mechanismId: m.id,
    name: m.name,
    sourcePartIds: [
      ...new Set(
        m.bodyIds.flatMap((id) => project.mechanics!.bodies.find((body) => body.id === id)?.partIds ?? []),
      ),
    ],
    requiredInputTurns: 0,
    construction: null,
    physics: null,
    physicsStatus: 'skipped',
  }));
  const old = cache.get(key);
  if (
    !options.skipPhysicsReason &&
    old?.status === 'passed' &&
    old.projectId === project.id &&
    old.revision === project.revision
  ) {
    onProgress('工程材料、连接及物理参数未变，复用完整机构生产检查');
    return { ...structuredClone(old), cacheHit: true, elapsedMs: performance.now() - started };
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  const task = beginExportProgress(project, '机构完整生产检查', {
    cancellable: true,
    cancelLabel: '取消机构检查',
    cancelMessage: '正在取消机构生产检查…',
  });
  signal?.addEventListener('abort', abort, { once: true });
  task.signal.addEventListener('abort', abort, { once: true });
  const progress = (ratio: number, message: string) => {
    controller.signal.throwIfAborted();
    task.update(message, ratio);
    onProgress(message);
  };
  try {
    controller.signal.throwIfAborted();
    // Construction and motion are useful even when a load backend is absent,
    // several mechanisms are present, or another production check has failed.
    for (const [index, row] of report.checks.entries()) {
      try {
        row.construction =
          typeof Worker !== 'undefined'
            ? await runConstructionWorker(
                project,
                row.mechanismId,
                controller.signal,
                (ratio, message) =>
                  progress((0.25 * (index + ratio)) / Math.max(1, report.checks.length), message),
                'full-cycle',
              )
            : await inspectUnifiedMechanism(project, row.mechanismId, 'full-cycle', {
                cancelled: () => controller.signal.aborted,
                onProgress: (ratio, message) =>
                  progress((0.25 * (index + ratio)) / Math.max(1, report.checks.length), message),
              });
        controller.signal.throwIfAborted();
        if (
          row.construction.projectId !== project.id ||
          row.construction.revision !== project.revision ||
          row.construction.mechanismId !== row.mechanismId
        ) {
          throw new Error('完整周期证书与实际生产源版本不一致');
        }
        report.diagnostics.push(
          ...row.construction.diagnostics.map((d) => ({
            ...d,
            mechanismId: d.mechanismId ?? row.mechanismId,
          })),
        );
        if (
          row.construction.status !== 'passed' ||
          !hasCompleteMechanismMaterialCertificate(row.construction)
        ) {
          row.physicsReason = '先完成真实构造与完整材料运动范围检查，再进行受载检查。';
          reject('MECHANISM_CYCLE_UNVERIFIED', row.physicsReason, { mechanismId: row.mechanismId });
        }
      } catch (error) {
        controller.signal.throwIfAborted();
        row.construction = null;
        row.constructionError = error instanceof Error ? error.message : String(error);
        row.physicsReason = '机构构造检查未完成，受载未执行。';
        reject('MECHANISM_CONSTRUCTION_CHECK_INCOMPLETE', row.constructionError, {
          mechanismId: row.mechanismId,
        });
      }
    }
    if (
      report.checks.some(
        (row) =>
          !row.construction ||
          row.construction.status !== 'passed' ||
          !hasCompleteMechanismMaterialCertificate(row.construction),
      )
    ) {
      report.status = report.checks.some((row) => row.construction?.status === 'failed')
        ? 'failed'
        : 'incomplete';
      return finish();
    }
    const blockPhysics = (
      code: string,
      message: string,
      status: MechanismProductionStageStatus = 'incomplete',
    ) => {
      for (const row of report.checks) {
        row.physicsStatus = status;
        row.physicsReason = message;
      }
      reject(code, message, report.checks.length === 1 ? { mechanismId: report.checks[0].mechanismId } : {});
      return finish();
    };
    if (options.skipPhysicsReason) {
      return blockPhysics('MECHANISM_LOAD_CHECK_SKIPPED', options.skipPhysicsReason, 'skipped');
    }
    if (mechanisms.length !== 1) {
      return blockPhysics(
        'MECHANISM_COMBINED_DYNAMICS_UNSUPPORTED',
        '生产受载目前需要一个完整连通的机构；多个独立机架或驱动必须建立可核验的共同受载关系，不能分别通过后拼成整机通过。',
      );
    }
    const mechanism = mechanisms[0];
    const row = report.checks[0];
    const members = mechanism.bodyIds.flatMap(
      (id) => project.mechanics!.bodies.find((body) => body.id === id)?.partIds ?? [],
    );
    const memberSet = new Set(members);
    if (
      members.length !== memberSet.size ||
      members.length !== project.parts.length ||
      project.parts.some((part) => !memberSet.has(part.id))
    ) {
      return blockPhysics(
        'MECHANISM_PHYSICS_MATERIAL_COVERAGE_MISSING',
        '受载机构必须覆盖本产品的全部真实板件，每片只能属于一个实际刚体；没有归属的板件不能在生产中忽略。',
      );
    }
    if (groundPhysicsFamily(project, mechanism.id) === 'unsupported') {
      return blockPhysics(
        'MECHANISM_LOAD_CHECK_UNAVAILABLE',
        '该扩展机构的完整受载后端尚未完成；构造与运动检查结果已保留，但不能代替自由机架的物理生产检查。',
      );
    }
    row.physicsStatus = 'incomplete';
    if (timed) {
      if (!Number.isFinite(durationSec) || durationSec <= 0) {
        throw new Error('机构受载时长必须为正数');
      }
      row.requiredInputTurns = 0;
    } else {
      const runtime = await prepareIsolatedUnifiedMechanismRuntime(project, mechanism.id);
      try {
        row.requiredInputTurns = Number(runtime.reset().fullPoseRepeatInputTurns);
      } finally {
        runtime.dispose();
      }
      if (!Number.isFinite(row.requiredInputTurns) || row.requiredInputTurns <= 0) {
        throw new Error('生产受载没有可验证的完整输入周期');
      }
    }
    const request = {
      mode: 'free-ground' as const,
      driveReaction: 'frame' as const,
      direction: 'both' as const,
      ...(timed ? { durationSec } : { minimumInputTurns: row.requiredInputTurns }),
    };
    const physical =
      typeof Worker !== 'undefined'
        ? await runMechanismPhysicsWorker(
            project,
            mechanism.id,
            request,
            controller.signal,
            (ratio, message) => progress(0.25 + 0.75 * ratio, message),
          )
        : await (
            await import('./floating-physics-report')
          ).inspectGroundMechanismDynamics(project, mechanism.id, {
            ...request,
            signal: controller.signal,
            onProgress: (ratio, message) => progress(0.25 + 0.75 * ratio, message),
          });
    controller.signal.throwIfAborted();
    if (physical.model !== 'ideal-free-ground-board-mechanism-boundary-contact') {
      throw new Error('生产受载返回了错误的支撑模型');
    }
    row.physics = physical;
    row.physicsStatus = physical.status;
    row.physicsReason = physical.reason;
    if (
      physical.sourceDigest !== sourceDigest ||
      (await groundPhysicsSourceDigest(project)) !== sourceDigest
    ) {
      throw new Error('生产受载源轮廓、板材、连接或参数已改变');
    }
    if (physical.executionError) {
      report.status = 'incomplete';
      row.physicsStatus = 'incomplete';
      row.physicsReason = physical.reason;
      reject(physical.executionError.code, physical.reason ?? physical.executionError.message, {
        mechanismId: mechanism.id,
      });
      return finish();
    }
    const problem = groundPhysicalCoverageProblem(physical, project, request);
    if (
      physical.status !== 'passed' ||
      physical.freeWorldFrameSupport !== 'validated-declared-model' ||
      problem
    ) {
      report.status =
        physical.status === 'failed'
          ? 'failed'
          : physical.status === 'cancelled'
            ? 'cancelled'
            : 'incomplete';
      row.physicsStatus = report.status;
      row.physicsReason = physical.reason ?? problem ?? '完整自由机架受载尚未通过';
      reject('MECHANISM_PRODUCTION_PHYSICS_UNVERIFIED', row.physicsReason, { mechanismId: mechanism.id });
      return finish();
    }
    progress(
      1,
      timed ? `机构材料与正反每向 ${durationSec} 秒受载检查通过` : '完整机构材料、正反受载与稳定性通过',
    );
    report.status = 'passed';
    finish();
    cache.set(key, structuredClone(report));
    while (cache.size > 4) {
      cache.delete(cache.keys().next().value!);
    }
    return report;
  } catch (error) {
    report.status = controller.signal.aborted ? 'cancelled' : 'incomplete';
    const message = controller.signal.aborted
      ? '机构生产检查已取消，缺失覆盖不能算通过'
      : error instanceof Error
        ? error.message
        : String(error);
    for (const row of report.checks) {
      if (row.physicsStatus === 'incomplete' || row.physicsStatus === 'passed' || controller.signal.aborted) {
        row.physicsStatus = report.status;
        row.physicsReason = message;
      } else {
        row.physicsReason ??= message;
      }
      if (!row.construction) {
        row.constructionError ??= message;
      }
    }
    reject(
      controller.signal.aborted ? 'MECHANISM_PHYSICS_CANCELLED' : 'MECHANISM_PRODUCTION_CHECK_INCOMPLETE',
      message,
    );
    return finish();
  } finally {
    signal?.removeEventListener('abort', abort);
    task.signal.removeEventListener('abort', abort);
    task.finish();
  }
}
