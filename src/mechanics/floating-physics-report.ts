import type { Project } from '../core/types';
import {
  mechanismPhysicsExecutionError,
  recordMechanismPhysicsExecutionError,
} from './physics-execution-error';
import { getPhysicsSettings } from '../physics/types';
import {
  prepareFloatingBoardMechanism,
  createFloatingBoardStepper,
  type FloatingPhysicsReport,
  type FloatingPhysicsOptions,
} from './floating-base-physics';
import { prepareG2FloatingBoardMechanism, createG2FloatingBoardStepper } from './g2-floating-adapter';
import { prepareFourBarFloatingMechanism, createFourBarFloatingStepper } from './g2-fourbar-floating-adapter';
import { prepareIsolatedUnifiedMechanismRuntime } from './unified-runtime';
import {
  groundPhysicalCoverageProblem,
  groundPhysicsSourceDigest,
  groundPhysicsSourceJSON as sourceJSON,
  groundPhysicsFamily,
  type GroundMechanismPhysicsOptions,
  type GroundMechanismPhysicsReport,
} from './ground-physics-coverage';
export type {
  GroundMechanismPhysicsOptions,
  GroundMechanismPhysicsReport,
  MechanismPhysicsEnvelope,
} from './ground-physics-coverage';

const sameIds = (a: string[], b: string[]) =>
  a.length === new Set(a).size &&
  b.length === new Set(b).size &&
  a.length === b.length &&
  a.every((id) => b.includes(id));

/** Full, single floating-frame production boundary. Unsupported kinematic families
 * return incomplete with all source IDs retained; they are never frozen. */
export async function inspectGroundMechanismDynamics(
  project: Project,
  mechanismId: string,
  options: GroundMechanismPhysicsOptions = {},
): Promise<GroundMechanismPhysicsReport> {
  const started = performance.now();
  const before = sourceJSON(project);
  const settings = getPhysicsSettings(project);
  const mechanism = project.mechanics?.mechanisms.find((m) => m.id === mechanismId);
  const report: GroundMechanismPhysicsReport = {
    model: 'ideal-free-ground-board-mechanism-boundary-contact',
    projectId: project.id,
    revision: project.revision,
    mechanismId,
    status: 'incomplete',
    sourcePartIds:
      mechanism?.bodyIds.flatMap((id) => project.mechanics!.bodies.find((b) => b.id === id)?.partIds ?? []) ??
      [],
    supportedFramePartIds:
      mechanism?.frameBodyIds.flatMap(
        (id) => project.mechanics!.bodies.find((b) => b.id === id)?.partIds ?? [],
      ) ?? [],
    unsupportedBodyIds: [],
    directions: [],
    preparation: null,
    sourceDigest: await groundPhysicsSourceDigest(project),
    elapsedMs: 0,
    freeWorldFrameSupport: 'not-validated',
    materialStrength: 'not-validated',
    stabilityLimits: {
      displacementMm: settings.displacementThresholdMm,
      dropMm: settings.dropThresholdMm,
      rotationDeg: settings.rotationThresholdDeg,
    },
    scope:
      '真实全板件质量、孔洞和三维惯量，六个自由机架坐标与独立轴坐标，实际齿面和地面同时接触；声明的地面库仑摩擦。当前支持可验证的平行轴外齿轮与全板件曲柄滑块，以及双独立转轴的内齿圈/小齿轮、由四个真实板销闭合的四杆；每次结果以所列实际区间为准，机架必须有实际胶接路径。孔轴/导轨保持理想居中刚性，材料密度、地面摩擦及胶水/木料强度尚未经实物标定。结果仅证明所列模型和时长，不能作为实物承载或耐久证明。',
  };
  const finish = () => {
    report.elapsedMs = performance.now() - started;
    return report;
  };
  const cancelled = () => {
    if (!options.signal?.aborted) {
      return false;
    }
    report.status = 'cancelled';
    report.reason = '受载检查已取消，缺失的区间不能算通过';
    return true;
  };
  let phase = 'preparation';
  let currentDirection: 'forward' | 'reverse' | undefined;
  let simulatedSeconds = 0;
  let steps = 0;
  try {
    if (cancelled()) {
      return finish();
    }
    if (!['forward', 'reverse', 'both'].includes(options.direction ?? 'both')) {
      throw new Error('受载方向无效');
    }
    if (!mechanism) {
      throw new Error('没有对应真实机构');
    }
    options.onProgress?.(0, '核验真实板件、胶接机架和全部质量来源…');
    const family = groundPhysicsFamily(project, mechanismId);
    if (family === 'unsupported') {
      throw new Error('该机构尚无完整的受载坐标与接触后端，不能冻结或省略其真实运动板件');
    }
    const prepared =
      family === 'four-bar'
        ? await prepareFourBarFloatingMechanism(project, mechanismId, {
            driveReaction: options.driveReaction ?? 'frame',
            signal: options.signal,
          })
        : family === 'rotating-internal'
          ? await prepareG2FloatingBoardMechanism(project, mechanismId, {
              driveReaction: options.driveReaction ?? 'frame',
              signal: options.signal,
            })
          : await prepareFloatingBoardMechanism(project, mechanismId, {
              driveReaction: options.driveReaction ?? 'frame',
            });
    const p =
      'fourBarPreparation' in prepared
        ? prepared.fourBarPreparation
        : 'g2Preparation' in prepared
          ? prepared.g2Preparation
          : prepared.preparation;
    const rotors = 'rotors' in p ? p.rotors : [];
    const loads = 'loads' in p ? p.loads : [];
    const bodies = 'rigidBodies' in p ? p.rigidBodies : [];
    const unsupported = 'unsupportedBodyIds' in p ? p.unsupportedBodyIds : [];
    report.unsupportedBodyIds = [...unsupported];
    report.preparation = {
      status: prepared.status,
      scope: prepared.scope,
      reason: prepared.reason,
      rotorIds: rotors.map((r) => r.id),
      rotorPartIds: rotors.map((r) => r.parts.map((part) => part.id)),
      loadIds: loads.map((l) => l.id),
      loadPartIds: loads.map((l) => [...l.rodParts, ...l.sliderParts].map((part) => part.id)),
      unsupportedBodyIds: [...unsupported],
      constructionStatus: p.construction?.status ?? 'incomplete',
      ...('loadGeometryEvidence' in p ? { loadGeometryStatus: p.loadGeometryEvidence?.status } : {}),
      ...('frameEnvelopeEvidence' in p ? { frameEnvelopeStatus: p.frameEnvelopeEvidence?.status } : {}),
      ...('sourceDigest' in p ? { sourceDigest: p.sourceDigest } : {}),
      ...('coordinate' in p
        ? {
            independentCoordinateCount: p.independentCoordinateCount,
            constraintSourceJointIds: p.coordinate?.closureJointIds,
            actualBodies: bodies.map((body) => ({
              id: body.id,
              role: body.role,
              partIds: body.parts.map((part) => part.id),
            })),
          }
        : {}),
    };
    if (cancelled()) {
      return finish();
    }
    if (prepared.status !== 'ready') {
      report.status = prepared.status === 'failed' ? 'failed' : 'incomplete';
      report.reason = prepared.reason;
      return finish();
    }
    const massPartIds = bodies.length
      ? bodies.flatMap((body) => body.parts.map((part) => part.id))
      : [
          ...prepared.frameParts.map((part) => part.id),
          ...rotors.flatMap((r) => r.parts.map((part) => part.id)),
          ...loads.flatMap((l) => [...l.rodParts, ...l.sliderParts].map((part) => part.id)),
        ];
    if (
      !sameIds(prepared.sourcePartIds, report.sourcePartIds) ||
      !sameIds(massPartIds, report.sourcePartIds)
    ) {
      throw new Error('浮动质量或支撑板件清单不完整');
    }
    report.supportedFramePartIds = prepared.frameParts.map((part) => part.id);
    const openStepper = (input: FloatingPhysicsOptions) =>
      'fourBarPreparation' in prepared
        ? createFourBarFloatingStepper(project, prepared, input)
        : 'g2Preparation' in prepared
          ? createG2FloatingBoardStepper(project, prepared, input)
          : createFloatingBoardStepper(prepared, input);
    let completeTurns: number;
    const runtime = await prepareIsolatedUnifiedMechanismRuntime(project, mechanismId);
    try {
      completeTurns = Number(runtime.reset().fullPoseRepeatInputTurns);
    } finally {
      runtime.dispose();
    }
    if (!Number.isFinite(completeTurns) || completeTurns <= 0) {
      throw new Error('当前受载后端没有完整姿态周期，不能伪造周期覆盖');
    }
    // A reference rpm is a bounded drive target, not the achieved loaded speed.
    // Reserve one conservative interval up front; never retry precision or
    // label missing actual turns as completed. An explicit duration is exact.
    const turns = options.minimumInputTurns ?? (options.durationSec !== undefined ? 0 : completeTurns);
    const speed = Math.abs(prepared.motor!.targetAngularVelocityRadPerSec);
    const duration = options.durationSec ?? (2 * turns * 2 * Math.PI) / speed + 0.5;
    if (
      !Number.isFinite(turns) ||
      turns < 0 ||
      (turns === 0 && options.durationSec === undefined) ||
      !Number.isFinite(speed) ||
      speed <= 0 ||
      !Number.isFinite(duration) ||
      duration <= 0
    ) {
      throw new Error('必须有有限的驱动转速和正时长；完整周期模式须有正覆盖圈数');
    }
    const directions: ('forward' | 'reverse')[] =
      options.direction === 'forward'
        ? ['forward']
        : options.direction === 'reverse'
          ? ['reverse']
          : ['forward', 'reverse'];
    for (const [index, direction] of directions.entries()) {
      phase = 'simulation';
      currentDirection = direction;
      simulatedSeconds = 0;
      steps = 0;
      let lastProgress = -Infinity;
      const stepper = openStepper({
        durationSec: duration,
        groundYmm: settings.groundYmm,
        groundFrictionCoefficient: settings.friction,
        targetAngularVelocityRadPerSec: (direction === 'forward' ? 1 : -1) * speed,
        minimumInputTurns: turns,
        signal: options.signal,
        onStep: (sample) => {
          simulatedSeconds = sample.timeSec;
          steps++;
          const now = performance.now();
          if (now - lastProgress < 50 && sample.timeSec !== duration) {
            return;
          }
          lastProgress = now;
          options.onProgress?.(
            0.2 + (0.8 * (index + sample.timeSec / duration)) / directions.length,
            `${direction === 'forward' ? '正向' : '反向'}自由机架受载 ${sample.timeSec.toFixed(3)}/${duration.toFixed(3)} s`,
          );
        },
      });
      let physical: FloatingPhysicsReport;
      while (true) {
        const batch = stepper.advance(200);
        if (batch.done) {
          physical = batch.report!;
          break;
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
      report.directions.push({ direction, physical });
      if (physical.status !== 'passed') {
        report.status = physical.status;
        report.reason = physical.problem?.message;
        return finish();
      }
      if (cancelled()) {
        return finish();
      }
    }
    phase = 'coverage';
    if (sourceJSON(project) !== before) {
      throw new Error('检查期间源工程发生改变');
    }
    const problem = groundPhysicalCoverageProblem(report, project, options);
    if (problem) {
      report.status = 'incomplete';
      report.reason = problem;
      return finish();
    }
    report.status = 'passed';
    report.freeWorldFrameSupport = 'validated-declared-model';
    options.onProgress?.(1, '声明模型下的自由机架完整受载与稳定性已核验');
    if (cancelled()) {
      report.freeWorldFrameSupport = 'not-validated';
    }
    return finish();
  } catch (error) {
    report.status = options.signal?.aborted ? 'cancelled' : 'incomplete';
    report.reason = error instanceof Error ? error.message : String(error);
    if (!options.signal?.aborted) {
      report.executionError = mechanismPhysicsExecutionError(error, {
        phase,
        direction: currentDirection,
        simulatedSeconds,
        steps,
      });
      report.reason = `受载计算异常，尚不能判断模型是否通过：${report.executionError.message}`;
      if (typeof document !== 'undefined') {
        recordMechanismPhysicsExecutionError(report);
      }
    }
    return finish();
  }
}
