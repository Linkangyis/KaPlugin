import type { Project } from '../core/types';
import { getPhysicsSettings } from '../physics/types';
import type { FloatingPhysicsReport, FloatingDriveReaction } from './floating-base-physics';
import type { PublicMechanismPhysicsReport } from './physics-report';
import type { MechanismPhysicsExecutionError } from './physics-execution-error';
import { G2_MEMBER_FIELDS } from './g2-model';
import { assessFloatingTrajectoryEnergy } from './floating-energy';
/** Admission is only a backend selection. Real source and joint compilation
 * still prove or reject the selected topology before any accepted time. */
export function groundPhysicsFamily(
  project: Project,
  mechanismId: string,
): 'external' | 'rotating-internal' | 'four-bar' | 'unsupported' {
  const m = project.mechanics?.mechanisms.find((item) => item.id === mechanismId);
  if (!m) {
    return 'unsupported';
  }
  if (!G2_MEMBER_FIELDS.some((field) => (m[field]?.length ?? 0) > 0)) {
    return 'external';
  }
  if (
    m.internalGearIds?.length === 1 &&
    m.internalMeshIds?.length === 1 &&
    m.gearIds.length === 1 &&
    !m.meshIds.length &&
    !m.sliderCrankIds.length &&
    G2_MEMBER_FIELDS.filter((field) => field !== 'internalGearIds' && field !== 'internalMeshIds').every(
      (field) => !m[field]?.length,
    )
  ) {
    return 'rotating-internal';
  }
  if (
    m.fourBarIds?.length === 1 &&
    !m.gearIds.length &&
    !m.meshIds.length &&
    !m.sliderCrankIds.length &&
    G2_MEMBER_FIELDS.filter((field) => field !== 'fourBarIds').every((field) => !m[field]?.length)
  ) {
    return 'four-bar';
  }
  return 'unsupported';
}
export interface GroundMechanismPhysicsOptions {
  direction?: 'forward' | 'reverse' | 'both';
  durationSec?: number;
  minimumInputTurns?: number;
  driveReaction?: FloatingDriveReaction;
  signal?: AbortSignal;
  onProgress?: (ratio: number, message: string) => void;
}
export interface GroundMechanismPhysicsReport {
  model: 'ideal-free-ground-board-mechanism-boundary-contact';
  projectId: string;
  revision: number;
  mechanismId: string;
  status: 'passed' | 'failed' | 'incomplete' | 'cancelled';
  sourcePartIds: string[];
  supportedFramePartIds: string[];
  unsupportedBodyIds: string[];
  directions: { direction: 'forward' | 'reverse'; physical: FloatingPhysicsReport }[];
  preparation: PublicMechanismPhysicsReport['preparation'];
  elapsedMs: number;
  reason?: string;
  sourceDigest: string;
  executionError?: MechanismPhysicsExecutionError;
  freeWorldFrameSupport: 'validated-declared-model' | 'not-validated';
  materialStrength: 'not-validated';
  scope: string;
  stabilityLimits: { displacementMm: number; dropMm: number; rotationDeg: number };
}
export type MechanismPhysicsEnvelope = PublicMechanismPhysicsReport | GroundMechanismPhysicsReport;
/** Display/query coverage still means the entire requested interval, not merely
 * that the accepted prefix (including an empty prefix) has matching counters. */
export function hasCompleteGroundPhysicsInterval(p: FloatingPhysicsReport): boolean {
  return (
    p.status === 'passed' &&
    !p.problem &&
    Number.isSafeInteger(p.steps) &&
    p.steps > 0 &&
    Number.isFinite(p.requestedSeconds) &&
    p.requestedSeconds > 0 &&
    p.simulatedSeconds === p.requestedSeconds &&
    p.groundCertifiedIntervals === p.steps &&
    p.materialCertifiedIntervals === p.steps &&
    p.singleStepEnergyCertifiedIntervals === p.steps &&
    p.trajectoryWorkCertifiedIntervals === p.steps
  );
}
export function groundPhysicsSourceJSON(project: Project) {
  return JSON.stringify({ ...project, assets: [] });
}
export async function groundPhysicsSourceDigest(project: Project) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(groundPhysicsSourceJSON(project)),
  );
  return [...new Uint8Array(digest)].map((n) => n.toString(16).padStart(2, '0')).join('');
}
const sameIds = (a: string[], b: string[]) =>
  a.length === new Set(a).size &&
  b.length === new Set(b).size &&
  a.length === b.length &&
  a.every((id) => b.includes(id));
function energyCoverageProblem(p: FloatingPhysicsReport): string | null {
  if (
    p.conditions.positionStabilization !== 'split-mass-metric-configuration' ||
    p.conditions.energyNormalization !== 'absolute-actual-trajectory-work-throughput' ||
    p.conditions.contactIntegration !== 'fixed-step-coupled-unilateral' ||
    p.conditions.maximumCorrectionMm !== 0.01 ||
    p.conditions.maximumRelativeEnergyResidual !== 0.02 ||
    p.conditions.maximumRelativeProjectionEnergyAdded !== 0.0005
  ) {
    return '受载算子或能量预算不属于当前核验模型';
  }
  if (p.singleStepEnergyCertifiedIntervals !== p.steps || p.trajectoryWorkCertifiedIntervals !== p.steps) {
    return '逐步与累计真实位移功审计未覆盖全部接受步';
  }
  const fields = [
    p.initialKineticEnergyKgMm2PerSec2,
    p.finalKineticEnergyKgMm2PerSec2,
    p.trajectoryMotorPositiveWorkKgMm2PerSec2,
    p.trajectoryMotorNegativeWorkKgMm2PerSec2,
    p.trajectoryMotorAbsoluteWorkKgMm2PerSec2,
    p.trajectoryGravityPositiveWorkKgMm2PerSec2,
    p.trajectoryGravityNegativeWorkKgMm2PerSec2,
    p.trajectoryGravityAbsoluteWorkKgMm2PerSec2,
    p.energyReferenceKgMm2PerSec2,
    p.relativeTrajectoryEnergyResidual,
    p.relativeMotorTrajectoryWorkDiscrepancy,
    p.relativeGravityTrajectoryWorkDiscrepancy,
    p.maximumSingleStepWorkResidualRatio,
    p.maximumSingleStepRepairGainRatio,
    p.positiveContactWorkKgMm2PerSec2,
  ];
  if (
    fields.some((n) => !Number.isFinite(n) || n < 0) ||
    p.maximumSingleStepWorkResidualRatio > 0.02 ||
    p.maximumSingleStepRepairGainRatio > 0.0005 ||
    p.relativeTrajectoryEnergyResidual > 0.02 ||
    p.relativeMotorTrajectoryWorkDiscrepancy > 0.02 ||
    p.relativeGravityTrajectoryWorkDiscrepancy > 0.02
  ) {
    return '真实位移功、单步或累计能量门槛未满足';
  }
  try {
    const assessment = assessFloatingTrajectoryEnergy(
      {
        initialKineticEnergy: p.initialKineticEnergyKgMm2PerSec2,
        finalKineticEnergy: p.finalKineticEnergyKgMm2PerSec2,
        potentialChange: p.potentialEnergyChangeKgMm2PerSec2,
        contactWork: p.contactWorkKgMm2PerSec2,
        positionEnergyChange: p.positionEnergyChangeKgMm2PerSec2,
        acceptedPositiveRepairEnergy: p.acceptedProjectionPositiveEnergyKgMm2PerSec2,
        work: {
          motor: {
            positive: p.trajectoryMotorPositiveWorkKgMm2PerSec2,
            negative: p.trajectoryMotorNegativeWorkKgMm2PerSec2,
          },
          gravity: {
            positive: p.trajectoryGravityPositiveWorkKgMm2PerSec2,
            negative: p.trajectoryGravityNegativeWorkKgMm2PerSec2,
          },
        },
      },
      { work: 0.02, repairGain: 0.0005 },
    );
    const near = (a: number, b: number | null) =>
      b !== null &&
      Number.isFinite(a) &&
      Math.abs(a - b) <= 64 * Number.EPSILON * Math.max(1, Math.abs(a), Math.abs(b));
    if (
      assessment.status !== 'passed' ||
      !near(p.energyReferenceKgMm2PerSec2, assessment.scale) ||
      !near(p.independentTrajectoryEnergyResidualKgMm2PerSec2, assessment.physicalEnergyResidual) ||
      !near(p.relativeTrajectoryEnergyResidual, assessment.relativePhysicalEnergyResidual) ||
      !near(p.relativeProjectionPositiveEnergy, assessment.relativePositiveRepairEnergy) ||
      !near(p.trajectoryMotorWorkKgMm2PerSec2, assessment.motor.signed) ||
      !near(p.trajectoryGravityWorkKgMm2PerSec2, assessment.gravity.signed) ||
      !near(p.trajectoryMotorAbsoluteWorkKgMm2PerSec2, assessment.motor.absolute) ||
      !near(p.trajectoryGravityAbsoluteWorkKgMm2PerSec2, assessment.gravity.absolute)
    ) {
      return '实际位移功原始账本与汇总值不一致，不能放行';
    }
  } catch {
    return '缺少有效的真实位移功与能量账本';
  }
  return null;
}

/** Independent public boundary: accepting a short pilot or a completed clock
 * without all actual board/ground intervals must never release production. */
export function groundPhysicalCoverageProblem(
  report: GroundMechanismPhysicsReport,
  project: Project,
  options: GroundMechanismPhysicsOptions,
): string | null {
  const mechanism = project.mechanics?.mechanisms.find((m) => m.id === report.mechanismId);
  if (!mechanism || report.projectId !== project.id || report.revision !== project.revision) {
    return '受载报告与实际工程、机构或源版本不一致';
  }
  const members = mechanism.bodyIds.flatMap(
    (id) => project.mechanics!.bodies.find((b) => b.id === id)?.partIds ?? [],
  );
  if (report.unsupportedBodyIds.length || !sameIds(report.sourcePartIds, members)) {
    return '受载质量清单未完整覆盖每片实际板件';
  }
  const directions =
    options.direction === 'forward'
      ? ['forward']
      : options.direction === 'reverse'
        ? ['reverse']
        : ['forward', 'reverse'];
  if (
    report.directions.length !== directions.length ||
    new Set(report.directions.map((d) => d.direction)).size !== directions.length ||
    directions.some((direction) => !report.directions.some((d) => d.direction === direction))
  ) {
    return '受载没有覆盖请求的全部方向';
  }
  const settings = getPhysicsSettings(project);
  if (
    report.stabilityLimits.displacementMm !== settings.displacementThresholdMm ||
    report.stabilityLimits.dropMm !== settings.dropThresholdMm ||
    report.stabilityLimits.rotationDeg !== settings.rotationThresholdDeg
  ) {
    return '稳定性门槛与实际工程参数不一致';
  }
  for (const { direction, physical: p } of report.directions) {
    if (
      p.model !== 'ideal-pin-floating-board-mechanism-ground-contact' ||
      p.projectId !== project.id ||
      p.revision !== project.revision ||
      p.mechanismId !== report.mechanismId ||
      !sameIds(p.sourcePartIds, members)
    ) {
      return '方向报告的实际板件来源或计算模型不一致';
    }
    if (!hasCompleteGroundPhysicsInterval(p) || p.conditions.stepSec !== 1 / 2000) {
      return '真实地面、材料及能量连续区间未覆盖请求的全部时长';
    }
    if (options.durationSec !== undefined && p.requestedSeconds !== options.durationSec) {
      return '模拟没有执行请求的完整时长';
    }
    const timedOnly = options.durationSec !== undefined && (options.minimumInputTurns ?? 0) === 0;
    if (
      !Number.isFinite(p.requiredInputTurns) ||
      p.requiredInputTurns < 0 ||
      (p.requiredInputTurns === 0 && !timedOnly) ||
      (direction === 'forward' ? p.inputTurns : -p.inputTurns) + 1e-12 <
        Math.max(p.requiredInputTurns, options.minimumInputTurns ?? 0)
    ) {
      return '实际输入没有完成请求方向的完整圈数';
    }
    const drive = project.mechanics!.drives.find((item) => mechanism.driveIds.includes(item.id));
    if (
      p.conditions.groundYmm !== settings.groundYmm ||
      p.conditions.groundFrictionCoefficient !== settings.friction ||
      p.conditions.densityKgM3 !== settings.densityKgM3 ||
      p.conditions.driveReaction !== (options.driveReaction ?? 'frame') ||
      p.conditions.controller !== 'bounded-proportional-velocity' ||
      p.conditions.velocityGainPerSec !== (drive?.velocityGainPerSec ?? 40)
    ) {
      return '地面、摩擦、密度、驱动反力或调速条件与实际请求不一致';
    }
    const numbers = [
      p.maximumBaseDisplacementMm,
      p.maximumBaseDropMm,
      p.maximumBaseRotationRad,
      p.maximumCorrectionMm,
      p.maximumAcceptedMaterialOverlapMm,
      p.relativePhysicalEnergyResidual,
      p.relativeProjectionPositiveEnergy,
      p.discreteEnergyResidualKgMm2PerSec2,
      p.inputTurns,
      p.motorWorkKgMm2PerSec2,
      p.acceptedToothImpulseTicks,
      p.maximumAcceptedToothNormalImpulseKgMmPerSec,
    ];
    const nonnegative = [
      p.maximumBaseDisplacementMm,
      p.maximumBaseDropMm,
      p.maximumBaseRotationRad,
      p.maximumCorrectionMm,
      p.maximumAcceptedMaterialOverlapMm,
      p.relativePhysicalEnergyResidual,
      p.relativeProjectionPositiveEnergy,
      p.acceptedToothImpulseTicks,
      p.maximumAcceptedToothNormalImpulseKgMmPerSec,
    ];
    if (
      numbers.some((n) => !Number.isFinite(n)) ||
      nonnegative.some((n) => n < 0) ||
      p.maximumCorrectionMm > 0.01 + 1e-12 ||
      p.maximumAcceptedMaterialOverlapMm > 1e-10 ||
      p.relativePhysicalEnergyResidual > 0.02 ||
      p.relativeProjectionPositiveEnergy > 0.0005
    ) {
      return '受载数值、材料或能量门槛未满足';
    }
    const energyProblem = energyCoverageProblem(p);
    if (energyProblem) {
      return energyProblem;
    }
    if (groundPhysicsFamily(project, mechanism.id) === 'four-bar') {
      const linkage = project.mechanics!.g2?.fourBars?.find((item) => item.id === mechanism.fourBarIds?.[0]);
      const pins = linkage
        ? [
            linkage.inputFrameJointId,
            linkage.inputCouplerJointId,
            linkage.couplerOutputJointId,
            linkage.outputFrameJointId,
          ]
        : [];
      if (
        pins.length !== 4 ||
        !p.pinClosure ||
        p.pinClosure.kind !== 'four-real-pin-linkage' ||
        p.pinClosure.independentCoordinateCount !== 1 ||
        p.pinClosure.rigidBodyCount !== 4 ||
        p.pinClosure.certifiedIntervals !== p.steps ||
        p.pinClosure.materialProof !== 'original-full-world-domain-and-actual-input-interval' ||
        p.pinClosure.toothContactsRequired !== false ||
        !sameIds(p.pinClosure.constraintSourceJointIds, pins) ||
        !report.preparation?.sourceDigest ||
        p.pinClosure.sourceDigest !== report.preparation.sourceDigest
      ) {
        return '四杆真实销副、原始材料证明或逐步闭合范围未完整覆盖';
      }
    } else if (
      p.pinClosure ||
      !(
        Number.isSafeInteger(p.acceptedToothImpulseTicks) &&
        p.acceptedToothImpulseTicks > 0 &&
        p.acceptedToothImpulseTicks <= p.steps &&
        p.maximumAcceptedToothNormalImpulseKgMmPerSec > 0
      )
    ) {
      return '没有真实齿面传力的接受步，不能以理想运动或无载空转代替受载';
    }
    if (
      p.maximumBaseDisplacementMm > settings.displacementThresholdMm ||
      p.maximumBaseDropMm > settings.dropThresholdMm ||
      (p.maximumBaseRotationRad * 180) / Math.PI > settings.rotationThresholdDeg
    ) {
      return '机架位移、下落或倾转超过当前工程的稳定性门槛';
    }
  }
  return null;
}
