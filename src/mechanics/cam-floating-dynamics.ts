import * as THREE from 'three';
import type { Project, Vec3 } from '../core/types';
import { assembleBoardCoordinateMass } from './board-motion-chain';
import {
  isCamPhysicalPreparationCurrent,
  type CamPhysicalPreparation,
  type CamPhysicalState,
} from './g2-cam-physical-preparation';
import {
  createCamMaterialBoundaries,
  queryCamTrialMaterialContacts,
  certifyCamMaterialInterval,
  type CamMaterialBoundaryRegistry,
  type CamBoundaryContact,
} from './g2-cam-material-boundaries';
import {
  compileBoardGroundBoundaries,
  boardGroundContacts,
  boardGroundSurfaceSummary,
  boardGroundMotionBound,
  certifyBoardGroundInterval,
  type BoardGroundRegistry,
} from './board-ground-boundaries';
import type { MixedBoundaryPose } from './mixed-board-boundaries';
import {
  constrainedFloatingKick,
  solveFrozenContactForce,
  solveFloatingMass,
  floatingDriveForce,
  solveFloatingContacts,
  solveFloatingPositionConstraints,
  projectFloatingStaticConfiguration,
  acceptedFloatingProjectionEnergy,
  type FloatingContactConstraint,
  type UnitQuaternion,
} from './floating-base-physics';
import { constrainedBoardContactForce } from './floating-contact-force';
import {
  createCamContinuationGeometry,
  captureCamContinuationWitnesses,
  captureCamTrialContinuationWitnesses,
  certifyCamContactContinuationGeometry,
  isCamContinuationGeometryCurrent,
  type CamContinuationRegistry,
  type CamContinuationWitness,
} from './cam-contact-continuation';
import {
  emptyTrajectoryWork,
  addTrajectoryWork,
  assessFloatingTrajectoryEnergy,
  type FloatingTrajectoryWork,
} from './floating-energy';
import { proposeCamFiniteFaceStep } from './cam-finite-face-step';

export interface CamFloatingPose {
  positionWorldMm: Vec3;
  rotationWorld: UnitQuaternion;
  mechanism: CamPhysicalState;
}
export interface CamFloatingPreparation {
  kind: 'actual-cam-floating';
  projectId: string;
  revision: number;
  mechanismId: string;
  sourceDigest: string;
  sourcePartIds: readonly string[];
  coordinateUnits: readonly ['rad', 'mm', 'rad'];
  productionPassed: false;
}
type Prepared = {
  source: CamPhysicalPreparation;
  material: CamMaterialBoundaryRegistry;
  ground: BoardGroundRegistry;
  continuation: CamContinuationRegistry;
};
const preparations = new WeakMap<CamFloatingPreparation, Prepared>();
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: readonly number[], b: readonly number[]) =>
  a.reduce((sum, value, i) => sum + value * b[i], 0);
const coordinates = (p: CamFloatingPose) => [
  p.mechanism.camAngleDeltaRad,
  p.mechanism.followerDisplacementMm,
  p.mechanism.rollerAngleDeltaRad,
];
const clone = (p: CamFloatingPose): CamFloatingPose => ({
  positionWorldMm: [...p.positionWorldMm],
  rotationWorld: [...p.rotationWorld],
  mechanism: { ...p.mechanism },
});
const mixed = (p: CamFloatingPose): MixedBoundaryPose => ({
  positionWorldMm: p.positionWorldMm,
  rotationWorld: p.rotationWorld,
  coordinates: coordinates(p),
});
const rotate = (r: UnitQuaternion, v: Vec3): Vec3 =>
  new THREE.Vector3(...v).applyQuaternion(new THREE.Quaternion(...r)).toArray() as Vec3;
function finite(values: readonly number[], name: string) {
  if (!Array.isArray(values) || !Array.from(values).every(Number.isFinite)) {
    throw new Error(name + ' must be finite.');
  }
}
function rotateBase(r: UnitQuaternion, increment: Vec3): UnitQuaternion {
  const length = Math.hypot(...increment);
  return length
    ? (new THREE.Quaternion()
        .setFromAxisAngle(new THREE.Vector3(...increment).divideScalar(length), length)
        .multiply(new THREE.Quaternion(...r))
        .normalize()
        .toArray() as UnitQuaternion)
    : [...r];
}
function rotationDistance(a: UnitQuaternion, b: UnitQuaternion) {
  const delta = new THREE.Quaternion(...b).multiply(new THREE.Quaternion(...a).invert());
  return 2 * Math.atan2(Math.hypot(delta.x, delta.y, delta.z), Math.abs(delta.w));
}
function lookup(project: Project, prepared: CamFloatingPreparation): Prepared {
  const data = preparations.get(prepared);
  if (!data || !isCamPhysicalPreparationCurrent(project, data.source)) {
    throw new Error('Cam dynamics requires its fresh live actual source/mass capability.');
  }
  return data;
}
function validPose(data: Prepared, p: CamFloatingPose, trial = false) {
  if (p.positionWorldMm.length !== 3 || p.rotationWorld.length !== 4) {
    throw new Error('Cam base pose needs 3 position and 4 orientation entries.');
  }
  finite([...p.positionWorldMm, ...p.rotationWorld, ...coordinates(p)], 'Actual cam/base coordinates');
  if (Math.abs(Math.hypot(...p.rotationWorld) - 1) > 1e-12) {
    throw new Error('Cam base quaternion must have unit length.');
  }
  if (trial) {
    data.source.evaluateTrialBodies!(p.mechanism);
  } else {
    data.source.evaluateBodies!(p.mechanism);
  }
}
function apply(p: CamFloatingPose, delta: readonly number[]) {
  p.positionWorldMm = add(p.positionWorldMm, delta.slice(0, 3) as Vec3);
  p.rotationWorld = rotateBase(p.rotationWorld, delta.slice(3, 6) as Vec3);
  p.mechanism.camAngleDeltaRad += delta[6];
  p.mechanism.followerDisplacementMm += delta[7];
  p.mechanism.rollerAngleDeltaRad += delta[8];
}

export function prepareCamFloatingDynamics(
  project: Project,
  source: CamPhysicalPreparation,
): CamFloatingPreparation {
  if (!isCamPhysicalPreparationCurrent(project, source) || !source.motor || !source.contactSource) {
    throw new Error('Cam dynamics needs every actual source board and real support.');
  }
  const material = createCamMaterialBoundaries(project, source);
  const ground = compileBoardGroundBoundaries(
    source.rigidBodies.flatMap((body) =>
      body.parts.map((part) => ({
        bodyId: body.id,
        part,
        motion: {
          kind: 'chain' as const,
          coordinateUnits: body.motion.coordinateUnits,
          operations: body.motion.operations,
        },
      })),
    ),
    source.coordinateUnits,
  );
  if (
    ground.sourcePartIds.length !== source.sourcePartIds.length ||
    source.sourcePartIds.some((id) => !ground.sourcePartIds.includes(id))
  ) {
    throw new Error('No real board may disappear from ground geometry.');
  }
  const prepared: CamFloatingPreparation = Object.freeze({
    kind: 'actual-cam-floating',
    projectId: source.projectId,
    revision: source.revision,
    mechanismId: source.mechanismId,
    sourceDigest: source.sourceDigest!,
    sourcePartIds: Object.freeze([...source.sourcePartIds]),
    coordinateUnits: Object.freeze(['rad', 'mm', 'rad'] as const),
    productionPassed: false,
  });
  preparations.set(prepared, {
    source,
    material,
    ground,
    continuation: createCamContinuationGeometry(project, source),
  });
  return prepared;
}
export function camGroundSurfaceSummary(project: Project, prepared: CamFloatingPreparation) {
  return boardGroundSurfaceSummary(lookup(project, prepared).ground);
}
export function camGroundContacts(
  project: Project,
  prepared: CamFloatingPreparation,
  pose: CamFloatingPose,
  groundYmm: number,
  frictionCoefficient: number,
) {
  const data = lookup(project, prepared);
  validPose(data, pose, true);
  return boardGroundContacts(data.ground, mixed(pose), groundYmm, frictionCoefficient);
}
/** An independent path check never consumes or invents any force/energy step. */
export function certifyCamFloatingPath(
  project: Project,
  prepared: CamFloatingPreparation,
  from: CamFloatingPose,
  to: CamFloatingPose,
  groundYmm: number,
) {
  const data = lookup(project, prepared);
  validPose(data, from, true);
  validPose(data, to, true);
  return {
    material: certifyCamMaterialInterval(project, data.material, from.mechanism, to.mechanism),
    ground: certifyBoardGroundInterval(data.ground, mixed(from), mixed(to), groundYmm, {
      baseSweepAngleRad: rotationDistance(from.rotationWorld, to.rotationWorld),
    }),
    productionPassed: false as const,
  };
}

export interface CamFloatingOptions {
  durationSec: number;
  stepSec?: number;
  groundYmm?: number;
  groundFrictionCoefficient?: number;
  camFrictionCoefficient?: number;
  targetAngularVelocityRadPerSec?: number;
  motorEnabled?: boolean;
  motorOffAtSec?: number;
  minimumInputTurns?: number;
  initialPose?: CamFloatingPose;
  initialVelocity?: readonly number[];
  maximumCorrectionMm?: number;
  maximumProjectionIterations?: number;
  maximumRelativeEnergyResidual?: number;
  maximumRelativeProjectionEnergyAdded?: number;
  signal?: AbortSignal;
}
export interface CamFloatingSample {
  timeSec: number;
  pose: CamFloatingPose;
  velocity: number[];
  correctionMm: number;
  contactCount: number;
}
export interface CamFloatingProgress {
  kind: 'uncommitted-event-progress';
  committedTimeSec: number;
  pendingTimeSec: number;
  pendingSegments: number;
  pendingCamFeatureEvents: number;
  lastCamFeatureEvent: CamFloatingReport['acceptedCamFeatureEvents'][number] | null;
}
export interface CamFloatingReport {
  model: 'independent-cam-floating-boundary-contact';
  status: 'passed' | 'failed' | 'incomplete' | 'cancelled';
  productionPassed: false;
  projectId: string;
  revision: number;
  mechanismId: string;
  sourceDigest: string;
  sourcePartIds: string[];
  groundPointCount: number;
  conditions: {
    coordinateUnits: readonly ['rad', 'mm', 'rad'];
    velocityUnits: readonly string[];
    stepSec: number;
    groundYmm: number;
    groundFrictionCoefficient: number;
    camFrictionCoefficient: number;
    camContactSkinMm: 0;
    targetAngularVelocityRadPerSec: number;
    motorEnabled: boolean;
    motorOffAtSec: number | null;
    driveReaction: string;
    controller: 'bounded-proportional-velocity';
    velocityGainPerSec: number;
    maximumCorrectionMm: number;
    maximumRelativeEnergyResidual: number;
    maximumRelativeProjectionEnergyAdded: number;
    positionStabilization: 'configuration-only';
    camContactSelection: 'real-supporting-axis-branch/full-path-certified';
    timeIntegration: 'fixed-grid-with-actual-contact-events';
    firstForceEvaluation: 'actual-finite-face-coordinates-or-independent-kick';
  };
  steps: number;
  completedGridTicks: number;
  simulatedSeconds: number;
  requestedSeconds: number;
  requiredInputTurns: number;
  inputTurns: number;
  followerTravelMm: number;
  rollerAngleTravelRad: number;
  finalPose: CamFloatingPose;
  velocity: number[];
  materialCertifiedIntervals: number;
  groundCertifiedIntervals: number;
  energyCertifiedIntervals: number;
  materialCertifiedSegments: number;
  groundCertifiedSegments: number;
  acceptedCamImpulseTicks: number;
  acceptedEndStopImpulseTicks: number;
  acceptedInitialImpactTicks: number;
  acceptedConfigurationRepairs: number;
  acceptedCamAxisBranches: number;
  acceptedContinuingCamForceSegments: number;
  acceptedMidpointCamForceSegments: number;
  maximumMidpointForceIterations: number;
  acceptedFiniteFaceSegments: number;
  maximumCorrectionMm: number;
  maximumBaseDropMm: number;
  maximumBaseDisplacementMm: number;
  initialKineticEnergy: number;
  finalKineticEnergy: number;
  potentialEnergyChange: number;
  motorWork: number;
  gravityWork: number;
  contactWork: number;
  positionEnergyChange: number;
  acceptedPositiveRepairEnergy: number;
  independentMotorWork: number;
  independentGravityWork: number;
  trajectoryWork: FloatingTrajectoryWork;
  maximumSingleStepWorkRatio: number;
  maximumSingleStepRepairRatio: number;
  energy?: ReturnType<typeof assessFloatingTrajectoryEnergy>;
  operatorFailure?: unknown;
  geometryFailure?: unknown;
  initialForceOperator?: {
    system: ReturnType<typeof assembleBoardCoordinateMass>;
    velocity: number[];
    force: number[];
    contacts: FloatingContactConstraint[];
    durationSec: number;
  };
  continuationAttempt?: {
    geometryCertificates: number;
    used: boolean;
    reason: string;
    geometryRejections?: string[];
  };
  midpointAttempt?: { iterations: number; converged: boolean; reason: string };
  finiteFaceAttempt?: { status: string; code?: string; details?: unknown };
  rejectedTick?: {
    fromTimeSec: number;
    lastVerifiedEventTimeSec: number;
    verifiedSegments: number;
    verifiedEvents: CamFloatingReport['acceptedStopEvents'];
    verifiedCamFeatureEvents: CamFloatingReport['acceptedCamFeatureEvents'];
    lastVerifiedPose: CamFloatingPose;
    scope: string;
  };
  rejectedStep?: {
    timeSec: number;
    durationSec: number;
    initialKineticEnergy: number;
    finalKineticEnergy: number;
    actualMotorWork: number;
    actualGravityWork: number;
    forceMotorWork: number;
    forceGravityWork: number;
    contactWork: number;
    positionEnergy: number;
    candidate: CamFloatingPose;
  };
  acceptedStopEvents: {
    timeSec: number;
    side: 'lower' | 'upper';
    followerDisplacementMm: number;
    partIds: string[];
    kineticChange: number;
  }[];
  acceptedCamFeatureEvents: {
    timeSec: number;
    kind: 'incident-vertex-support-change' | 'owner-edge-end';
    ownerPartId: string;
    incidentPartId: string;
    ownerEdgeIndex: number;
    oldVertexIndex?: number;
    newVertexIndex?: number;
    newOwnerEdgeIndex?: number;
    kineticChange: number;
  }[];
  problem?: { code: string; message: string; timeSec: number };
  elapsedMs: number;
  scope: string;
}
type Query = ReturnType<typeof queryCamTrialMaterialContacts>;
type Constraint = { jacobian: number[]; gapMm: number; toleranceMm: number; kind: 'internal' | 'ground' };
type AcceptedSegmentCandidate = {
  candidate: CamFloatingPose;
  finalVelocity: number[];
  initialStepKineticEnergy: number;
  nextTime: number;
  h: number;
  motorWork: number;
  gravityWork: number;
  actualMotor: number;
  actualGravity: number;
  contactWork: number;
  positionEnergy: number;
  repair: number;
  correction: number;
  repairs: number;
  camBranches: number;
  continuationUsed: boolean;
  midpointIterations: number;
  finiteFace: boolean;
  pendingStops: CamFloatingReport['acceptedStopEvents'];
  pendingCamFeatures: CamFloatingReport['acceptedCamFeatureEvents'];
  camImpulse: boolean;
  stopImpulse: boolean;
  initialImpact: boolean;
  secondContactCount: number;
};

/** Actual convex supporting axes at a vertex are alternative separating
 * branches, not simultaneous no-slip constraints. Pick one source axis for
 * each cam/roller pair. The proposed trajectory still must pass the complete
 * material/ground and independent work gates before any time is committed. */
function materialRows(checked: Query, velocity: readonly number[], position = false) {
  const rows: CamBoundaryContact[] = [];
  const cam = new Map<string, CamBoundaryContact[]>();
  for (const row of position ? [...checked.penetrating, ...checked.contacts] : checked.contacts) {
    if (row.gapMm > 1e-8) {
      continue;
    }
    if (row.kind !== 'cam-roller') {
      rows.push(row);
      continue;
    }
    const key = JSON.stringify([row.partA, row.partB]);
    const group = cam.get(key) ?? [];
    group.push(row);
    cam.set(key, group);
  }
  for (const group of cam.values()) {
    const axes: CamBoundaryContact[][] = [];
    for (const row of group) {
      const axis = axes.find(
        (axis) =>
          Math.hypot(...axis[0].normalFrameAtoB.map((v, i) => v - row.normalFrameAtoB[i])) <=
          256 * Number.EPSILON,
      );
      if (axis) {
        axis.push(row);
      } else {
        axes.push([row]);
      }
    }
    const score = (axis: CamBoundaryContact[]) =>
      Math.min(...axis.map((row) => dot(row.normalJacobian, velocity)));
    const depth = (axis: CamBoundaryContact[]) => Math.min(...axis.map((row) => row.gapMm));
    const penetrating = position ? axes.filter((axis) => depth(axis) < -1e-10) : [];
    const best = penetrating.length
      ? penetrating.reduce((a, b) => (depth(b) < depth(a) ? b : a))
      : axes.reduce((a, b) => (score(b) > score(a) ? b : a));
    // Distinct separating axes at a convex vertex are alternatives. Distinct
    // points on the SAME axis are simultaneous inequalities: dropping the
    // closing end of a parallel face would miss the next polygon-vertex impact.
    rows.push(...best);
  }
  const unique = new Map<string, CamBoundaryContact>();
  for (const row of rows) {
    const key = JSON.stringify(row.normalJacobian);
    const old = unique.get(key);
    if (!old || row.gapMm < old.gapMm || row.kind === 'actual-end-stop') {
      unique.set(key, row);
    }
  }
  return { rows: [...unique.values()], camBranches: cam.size };
}

function* dynamics(
  project: Project,
  prepared: CamFloatingPreparation,
  options: CamFloatingOptions,
): Generator<CamFloatingSample | CamFloatingProgress, CamFloatingReport, void> {
  const began = performance.now();
  const data = lookup(project, prepared);
  const source = data.source;
  const motor = source.motor!;
  const dt = options.stepSec ?? 1 / 2000;
  const duration = options.durationSec;
  const ground = options.groundYmm ?? project.physics?.groundYmm ?? 0;
  const mu = options.groundFrictionCoefficient ?? project.physics?.friction ?? 0.6;
  const camFriction = options.camFrictionCoefficient ?? 0;
  const target = options.targetAngularVelocityRadPerSec ?? motor.targetAngularVelocityRadPerSec;
  const enabled = options.motorEnabled !== false;
  const off = options.motorOffAtSec ?? Infinity;
  const required = options.minimumInputTurns ?? 0;
  const limit = options.maximumCorrectionMm ?? 0.01;
  const iterations = options.maximumProjectionIterations ?? 30;
  const workBudget = options.maximumRelativeEnergyResidual ?? 0.02;
  const gainBudget = options.maximumRelativeProjectionEnergyAdded ?? 0.0005;
  finite(
    [dt, duration, ground, mu, camFriction, target, required, limit, workBudget, gainBudget],
    'Cam conditions',
  );
  if (
    dt <= 0 ||
    duration <= 0 ||
    mu < 0 ||
    camFriction < 0 ||
    required < 0 ||
    limit <= 0 ||
    limit > 0.01 ||
    workBudget < 0 ||
    workBudget > 0.02 ||
    gainBudget < 0 ||
    gainBudget > 0.0005 ||
    !Number.isSafeInteger(iterations) ||
    iterations < 1 ||
    !(off >= 0)
  ) {
    throw new Error('Invalid cam interval or looser-than-original correction/energy budget.');
  }
  let pose = options.initialPose
    ? clone(options.initialPose)
    : {
        positionWorldMm: [...source.basePositionWorldMm] as Vec3,
        rotationWorld: [...source.baseRotationWorld] as UnitQuaternion,
        mechanism: { camAngleDeltaRad: 0, followerDisplacementMm: 0, rollerAngleDeltaRad: 0 },
      };
  let velocity = options.initialVelocity ? [...options.initialVelocity] : Array<number>(9).fill(0);
  validPose(data, pose);
  if (velocity.length !== 9) {
    throw new Error('Cam velocity needs all six base and rad/mm/rad entries.');
  }
  finite(velocity, 'Cam velocity');
  const initial = clone(pose);
  const systemAt = (p: CamFloatingPose, v: readonly number[]) =>
    assembleBoardCoordinateMass(source.evaluateTrialBodies!(p.mechanism).bodies, p.rotationWorld, v);
  const initialBodies = source.evaluateTrialBodies!({
    camAngleDeltaRad: 0,
    followerDisplacementMm: 0,
    rollerAngleDeltaRad: 0,
  }).bodies;
  const potentialChange = (a: CamFloatingPose, b: CamFloatingPose) => {
    if (
      a.positionWorldMm.every((v, i) => v === b.positionWorldMm[i]) &&
      a.rotationWorld.every((v, i) => v === b.rotationWorld[i]) &&
      coordinates(a).every((v, i) => v === coordinates(b)[i])
    ) {
      return 0;
    }
    const bodies = source.evaluateTrialBodies!(a.mechanism).bodies;
    const delta = new THREE.Quaternion(...b.rotationWorld).multiply(
      new THREE.Quaternion(...a.rotationWorld).invert(),
    );
    if (delta.w < 0) {
      delta.set(-delta.x, -delta.y, -delta.z, -delta.w);
    }
    const sh = Math.hypot(delta.x, delta.y, delta.z);
    const axis = sh ? new THREE.Vector3(delta.x, delta.y, delta.z).divideScalar(sh) : new THREE.Vector3();
    const sine = 2 * sh * delta.w;
    const cm1 = 2 * sh * sh;
    return bodies.reduce((sum, body, i) => {
      const role = source.rigidBodies[i].role;
      let local: Vec3 = [0, 0, 0];
      if (role === 'cam' || role === 'roller') {
        const pivot = role === 'cam' ? source.camAxisFrameMm! : source.rollerPinFrameMm!;
        const sign = role === 'cam' ? 1 : source.coordinates[2].axisFrameUnit[2];
        const angle =
          sign * (role === 'cam' ? a.mechanism.camAngleDeltaRad : a.mechanism.rollerAngleDeltaRad);
        const d =
          sign *
          (role === 'cam'
            ? b.mechanism.camAngleDeltaRad - a.mechanism.camAngleDeltaRad
            : b.mechanism.rollerAngleDeltaRad - a.mechanism.rollerAngleDeltaRad);
        const r = sub(initialBodies[i].centerFrameMm, pivot);
        const x = Math.cos(angle) * r[0] - Math.sin(angle) * r[1];
        const y = Math.sin(angle) * r[0] + Math.cos(angle) * r[1];
        const c = -2 * Math.sin(d / 2) ** 2;
        const s = Math.sin(d);
        local = [c * x - s * y, s * x + c * y, 0];
      }
      if (role === 'follower' || role === 'roller') {
        local = add(
          local,
          scale(
            source.guideAxisFrameUnit!,
            b.mechanism.followerDisplacementMm - a.mechanism.followerDisplacementMm,
          ),
        );
      }
      const oldWorld = new THREE.Vector3(...rotate(a.rotationWorld, body.centerFrameMm));
      const cross = axis.clone().cross(oldWorld);
      const rotationChange = cross
        .clone()
        .multiplyScalar(sine)
        .add(axis.clone().cross(cross).multiplyScalar(cm1));
      const movement = add(sub(b.positionWorldMm, a.positionWorldMm), rotate(b.rotationWorld, local));
      return sum + 9810 * body.massKg * (movement[1] + rotationChange.y);
    }, 0);
  };
  const initialK = systemAt(pose, velocity).kineticEnergyKgMm2PerSec2;
  let work = emptyTrajectoryWork();
  const report: CamFloatingReport = {
    model: 'independent-cam-floating-boundary-contact',
    status: 'incomplete',
    productionPassed: false,
    projectId: project.id,
    revision: project.revision,
    mechanismId: source.mechanismId,
    sourceDigest: prepared.sourceDigest,
    sourcePartIds: [...prepared.sourcePartIds],
    groundPointCount: data.ground.pointCount,
    conditions: {
      coordinateUnits: ['rad', 'mm', 'rad'],
      velocityUnits: ['mm/s', 'mm/s', 'mm/s', 'rad/s', 'rad/s', 'rad/s', 'rad/s', 'mm/s', 'rad/s'],
      stepSec: dt,
      groundYmm: ground,
      groundFrictionCoefficient: mu,
      camFrictionCoefficient: camFriction,
      camContactSkinMm: 0,
      targetAngularVelocityRadPerSec: target,
      motorEnabled: enabled,
      motorOffAtSec: Number.isFinite(off) ? off : null,
      driveReaction: source.driveReaction,
      controller: 'bounded-proportional-velocity',
      velocityGainPerSec: motor.velocityGainPerSec,
      maximumCorrectionMm: limit,
      maximumRelativeEnergyResidual: workBudget,
      maximumRelativeProjectionEnergyAdded: gainBudget,
      positionStabilization: 'configuration-only',
      camContactSelection: 'real-supporting-axis-branch/full-path-certified',
      timeIntegration: 'fixed-grid-with-actual-contact-events',
      firstForceEvaluation: 'actual-finite-face-coordinates-or-independent-kick',
    },
    steps: 0,
    completedGridTicks: 0,
    simulatedSeconds: 0,
    requestedSeconds: duration,
    requiredInputTurns: required,
    inputTurns: 0,
    followerTravelMm: 0,
    rollerAngleTravelRad: 0,
    finalPose: clone(pose),
    velocity: [...velocity],
    materialCertifiedIntervals: 0,
    groundCertifiedIntervals: 0,
    energyCertifiedIntervals: 0,
    materialCertifiedSegments: 0,
    groundCertifiedSegments: 0,
    acceptedCamImpulseTicks: 0,
    acceptedEndStopImpulseTicks: 0,
    acceptedInitialImpactTicks: 0,
    acceptedConfigurationRepairs: 0,
    acceptedCamAxisBranches: 0,
    acceptedContinuingCamForceSegments: 0,
    acceptedMidpointCamForceSegments: 0,
    maximumMidpointForceIterations: 0,
    acceptedFiniteFaceSegments: 0,
    maximumCorrectionMm: 0,
    maximumBaseDropMm: 0,
    maximumBaseDisplacementMm: 0,
    initialKineticEnergy: initialK,
    finalKineticEnergy: initialK,
    potentialEnergyChange: 0,
    motorWork: 0,
    gravityWork: 0,
    contactWork: 0,
    positionEnergyChange: 0,
    acceptedPositiveRepairEnergy: 0,
    independentMotorWork: 0,
    independentGravityWork: 0,
    trajectoryWork: work,
    maximumSingleStepWorkRatio: 0,
    maximumSingleStepRepairRatio: 0,
    acceptedStopEvents: [],
    acceptedCamFeatureEvents: [],
    elapsedMs: 0,
    scope:
      'All actual source boards, holes, thickness and mass with six free base coordinates plus independent cam angle, guide displacement and roller angle. Actual cut-boundary normal contact is explicitly frictionless; ground uses declared Coulomb friction. No ideal lift curve or roller ratio is imposed. Vertex contact selects a true supporting-axis branch whose full material path and work must pass. Configuration repair never injects delta/dt velocity. Every accepted interval retains full material/ground and original per-step/cumulative true-work gates. Declared fixed grid intervals are split only at declared input shutoff and located real guide/finite-feature events, with both force halves using the actual duration of each event interval. Per-segment and whole-grid work plus the whole-grid 0.01mm correction budget must pass before a fixed tick is committed; no adaptive precision retries. Eligible compressive finite cam features use actual cut-plane coordinates with full curvature mass/bias and a curved material/ground proof; unresolved release or finite-feature events are not skipped. Remaining admitted branches use a fixed-h implicit midpoint first-force equation with actual mass/bias/support, at most 32 unconsumed iterations, exact implied-state equality and full-path/work checks; changed contact branches remain unresolved. This declared interval is not whole-cycle production, measured return force, wood/glue strength or machining acceptance.',
  };
  const problem = (code: string, message: string, status: CamFloatingReport['status'] = 'incomplete') => {
    report.status = status;
    report.problem ??= { code, message, timeSec: report.simulatedSeconds };
  };
  const query = (p: CamFloatingPose) =>
    queryCamTrialMaterialContacts(project, data.material, p.mechanism, 0.00315, p);
  const groundAt = (p: CamFloatingPose) => boardGroundContacts(data.ground, mixed(p), ground, mu);
  // These records never leave this integrator. A caller cannot supply a
  // continuation flag, reaction, contact object or source/geometry capability.
  const contactWitnesses = new WeakMap<
    FloatingContactConstraint,
    { witness: CamContinuationWitness; pose: CamFloatingPose }
  >();
  const same = (a: readonly number[], b: readonly number[]) =>
    a.length === b.length && a.every((v, i) => v === b[i]);
  const samePose = (a: CamFloatingPose, b: CamFloatingPose) =>
    same(a.positionWorldMm, b.positionWorldMm) &&
    same(a.rotationWorld, b.rotationWorld) &&
    same(coordinates(a), coordinates(b));
  const contactSet = (
    p: CamFloatingPose,
    checked: Query,
    prediction: readonly number[],
    forceIterate = false,
  ) => {
    const chosen = materialRows(checked, prediction, forceIterate);
    const groundContacts = groundAt(p);
    const contacts: FloatingContactConstraint[] = [...groundContacts];
    const witnesses = chosen.camBranches
      ? (forceIterate ? captureCamTrialContinuationWitnesses : captureCamContinuationWitnesses)(
          project,
          data.continuation,
          p.mechanism,
          p,
        )
      : [];
    for (const [row, index] of chosen.rows.map((row, index) => [row, index] as const)) {
      const constraint: FloatingContactConstraint = {
        id: `${row.kind === 'cam-roller' ? 'cam' : row.kind === 'actual-end-stop' ? 'stop' : 'material'}:${row.partA}:${row.partB}:${index}`,
        sourcePartIds: [row.partA, row.partB],
        kind: 'internal',
        frictionCoefficient: 0,
        normalJacobian: row.normalJacobian,
      };
      contacts.push(constraint);
      if (row.kind === 'cam-roller') {
        const witness = witnesses.find(
          (w) =>
            w.contact.partA === row.partA &&
            w.contact.partB === row.partB &&
            same(w.contact.normalJacobian, row.normalJacobian) &&
            same(w.contact.pointA.pointInitialFrameMm, row.pointA.pointInitialFrameMm) &&
            same(w.contact.pointB.pointInitialFrameMm, row.pointB.pointInitialFrameMm),
        );
        if (witness) {
          contactWitnesses.set(constraint, { witness, pose: clone(p) });
        }
      }
    }
    return { contacts, groundContacts, camBranches: chosen.camBranches };
  };
  const certify = (from: CamFloatingPose, to: CamFloatingPose) => {
    const material = certifyCamMaterialInterval(project, data.material, from.mechanism, to.mechanism);
    const groundProof = certifyBoardGroundInterval(data.ground, mixed(from), mixed(to), ground, {
      baseSweepAngleRad: rotationDistance(from.rotationWorld, to.rotationWorld),
      cancelled: () => !!options.signal?.aborted,
    });
    return {
      material,
      ground: groundProof,
      passed: material.status === 'passed' && groundProof.status === 'passed',
    };
  };
  if (camFriction !== 0) {
    problem(
      'CAM_FRICTION_UNSUPPORTED',
      'Nonzero cam/roller friction is not implemented; it cannot silently become a no-slip or zero-friction result.',
    );
  }
  if (options.signal?.aborted) {
    problem('CANCELLED', 'Cam interval cancelled before accepting any physical time.', 'cancelled');
  }
  if (!report.problem) {
    const verified = certify(pose, pose);
    if (!verified.passed) {
      report.geometryFailure = verified;
      problem(
        'INITIAL_GEOMETRY_UNVERIFIED',
        'Initial actual thick material or ground is not certified.',
        verified.material.status === 'failed' || verified.ground.status === 'failed'
          ? 'failed'
          : 'incomplete',
      );
    }
  }
  let nextGridTick = 1;
  let checkpoint = structuredClone(report);
  let checkpointPose = clone(pose);
  let checkpointVelocity = [...velocity];
  let tickInitialK = initialK;
  let tickWork = emptyTrajectoryWork();
  let tickContact = 0;
  let tickPosition = 0;
  let tickRepair = 0;
  let tickCorrection = 0;
  let tickCamImpulse = false;
  let tickStopImpulse = false;
  let tickInitialImpact = false;
  // All force/contact paths share this one acceptance and atomic commit gate.
  const consume = (segment: AcceptedSegmentCandidate): CamFloatingSample | CamFloatingProgress | null => {
    const {
      candidate,
      finalVelocity,
      initialStepKineticEnergy,
      nextTime,
      h,
      motorWork,
      gravityWork,
      actualMotor,
      actualGravity,
      contactWork,
      positionEnergy,
      repair,
      correction,
      repairs,
      camBranches,
      continuationUsed,
      midpointIterations,
      finiteFace,
      pendingStops,
      pendingCamFeatures,
      camImpulse,
      stopImpulse,
      initialImpact,
      secondContactCount,
    } = segment;
    if (options.signal?.aborted) {
      problem('CANCELLED', 'Cam candidate cancelled before commit.', 'cancelled');
      return null;
    }
    if (!isCamPhysicalPreparationCurrent(project, source)) {
      problem('SOURCE_STALE', 'Source changed before candidate acceptance.');
      return null;
    }
    const old = pose;
    const finalK = systemAt(candidate, finalVelocity).kineticEnergyKgMm2PerSec2;
    const nextWork = addTrajectoryWork(work, actualMotor, actualGravity);
    const nextTickWork = addTrajectoryWork(tickWork, actualMotor, actualGravity);
    const tickEnergy = assessFloatingTrajectoryEnergy(
      {
        initialKineticEnergy: tickInitialK,
        finalKineticEnergy: finalK,
        potentialChange: potentialChange(checkpointPose, candidate),
        contactWork: tickContact + contactWork,
        positionEnergyChange: tickPosition + positionEnergy,
        acceptedPositiveRepairEnergy: tickRepair + repair,
        work: nextTickWork,
      },
      { work: workBudget, repairGain: gainBudget },
    );
    const single = assessFloatingTrajectoryEnergy(
      {
        initialKineticEnergy: initialStepKineticEnergy,
        finalKineticEnergy: finalK,
        potentialChange: potentialChange(old, candidate),
        contactWork,
        positionEnergyChange: positionEnergy,
        acceptedPositiveRepairEnergy: repair,
        work: addTrajectoryWork(emptyTrajectoryWork(), actualMotor, actualGravity),
      },
      { work: workBudget, repairGain: gainBudget },
    );
    const cumulative = assessFloatingTrajectoryEnergy(
      {
        initialKineticEnergy: initialK,
        finalKineticEnergy: finalK,
        potentialChange: potentialChange(initial, candidate),
        contactWork: report.contactWork + contactWork,
        positionEnergyChange: report.positionEnergyChange + positionEnergy,
        acceptedPositiveRepairEnergy: report.acceptedPositiveRepairEnergy + repair,
        work: nextWork,
      },
      { work: workBudget, repairGain: gainBudget },
    );
    if (single.status !== 'passed' || tickEnergy.status !== 'passed' || cumulative.status !== 'passed') {
      report.rejectedStep = {
        timeSec: report.simulatedSeconds,
        durationSec: h,
        initialKineticEnergy: initialStepKineticEnergy,
        finalKineticEnergy: finalK,
        actualMotorWork: actualMotor,
        actualGravityWork: actualGravity,
        forceMotorWork: motorWork,
        forceGravityWork: gravityWork,
        contactWork,
        positionEnergy,
        candidate: clone(candidate),
      };
      report.energy =
        single.status !== 'passed' ? single : tickEnergy.status !== 'passed' ? tickEnergy : cumulative;
      problem(
        'TRAJECTORY_ENERGY_BUDGET',
        'Actual per-step/cumulative true work or repair gain exceeded the original budget.',
        'failed',
      );
      return null;
    }
    if (
      Math.abs(report.motorWork + motorWork - cumulative.motor.signed) > cumulative.scale * workBudget ||
      Math.abs(report.gravityWork + gravityWork - cumulative.gravity.signed) > cumulative.scale * workBudget
    ) {
      report.energy = cumulative;
      problem(
        'TRAJECTORY_WORK_DISCREPANCY',
        'Force-operator work disagrees with actual torque displacement or material-height work.',
        'failed',
      );
      return null;
    }
    // Stage complete event subintervals privately. A failed remainder discards
    // the entire original grid tick, while keeping its diagnostic witnesses.
    pose = candidate;
    velocity = finalVelocity;
    work = nextWork;
    tickWork = nextTickWork;
    tickContact += contactWork;
    tickPosition += positionEnergy;
    tickRepair += repair;
    tickCorrection += correction;
    report.simulatedSeconds = nextTime;
    report.materialCertifiedSegments++;
    report.groundCertifiedSegments++;
    report.acceptedConfigurationRepairs += repairs;
    report.acceptedCamAxisBranches += camBranches;
    report.acceptedContinuingCamForceSegments += continuationUsed ? 1 : 0;
    report.acceptedMidpointCamForceSegments += midpointIterations ? 1 : 0;
    report.maximumMidpointForceIterations = Math.max(
      report.maximumMidpointForceIterations,
      midpointIterations,
    );
    report.acceptedFiniteFaceSegments += finiteFace ? 1 : 0;
    report.acceptedStopEvents.push(...pendingStops);
    report.acceptedCamFeatureEvents.push(...pendingCamFeatures);
    report.motorWork += motorWork;
    report.gravityWork += gravityWork;
    report.contactWork += contactWork;
    report.positionEnergyChange += positionEnergy;
    report.acceptedPositiveRepairEnergy += repair;
    report.independentMotorWork += actualMotor;
    report.independentGravityWork += actualGravity;
    report.trajectoryWork = work;
    report.finalKineticEnergy = finalK;
    report.potentialEnergyChange = potentialChange(initial, pose);
    report.energy = cumulative;
    report.maximumSingleStepWorkRatio = Math.max(
      report.maximumSingleStepWorkRatio,
      single.relativePhysicalEnergyResidual ?? Number.MAX_VALUE,
      tickEnergy.relativePhysicalEnergyResidual ?? Number.MAX_VALUE,
    );
    report.maximumSingleStepRepairRatio = Math.max(
      report.maximumSingleStepRepairRatio,
      single.relativePositiveRepairEnergy ?? Number.MAX_VALUE,
      tickEnergy.relativePositiveRepairEnergy ?? Number.MAX_VALUE,
    );
    tickCamImpulse ||= camImpulse;
    tickStopImpulse ||= stopImpulse;
    tickInitialImpact ||= initialImpact;
    report.maximumCorrectionMm = Math.max(report.maximumCorrectionMm, tickCorrection);
    report.maximumBaseDropMm = Math.max(
      report.maximumBaseDropMm,
      initial.positionWorldMm[1] - pose.positionWorldMm[1],
    );
    report.maximumBaseDisplacementMm = Math.max(
      report.maximumBaseDisplacementMm,
      Math.hypot(...sub(pose.positionWorldMm, initial.positionWorldMm)),
    );
    if (nextTime === Math.min(nextGridTick * dt, duration)) {
      report.steps++;
      report.completedGridTicks++;
      nextGridTick++;
      report.materialCertifiedIntervals++;
      report.groundCertifiedIntervals++;
      report.energyCertifiedIntervals++;
      report.acceptedCamImpulseTicks += tickCamImpulse ? 1 : 0;
      report.acceptedEndStopImpulseTicks += tickStopImpulse ? 1 : 0;
      report.acceptedInitialImpactTicks += tickInitialImpact ? 1 : 0;
      const sample = {
        timeSec: nextTime,
        pose: clone(pose),
        velocity: [...velocity],
        correctionMm: tickCorrection,
        contactCount: secondContactCount,
      };
      checkpoint = structuredClone(report);
      checkpointPose = clone(pose);
      checkpointVelocity = [...velocity];
      tickInitialK = finalK;
      tickWork = emptyTrajectoryWork();
      tickContact = 0;
      tickPosition = 0;
      tickRepair = 0;
      tickCorrection = 0;
      tickCamImpulse = false;
      tickStopImpulse = false;
      tickInitialImpact = false;
      return sample;
    }
    // Return control even if this fixed grid tick contains many real events.
    // No uncommitted pose is exposed as an accepted sample. Cancellation or a
    // stale source on resume still restores the complete last grid checkpoint.
    return {
      kind: 'uncommitted-event-progress',
      committedTimeSec: checkpoint.simulatedSeconds,
      pendingTimeSec: report.simulatedSeconds,
      pendingSegments: report.materialCertifiedSegments - checkpoint.materialCertifiedSegments,
      pendingCamFeatureEvents:
        report.acceptedCamFeatureEvents.length - checkpoint.acceptedCamFeatureEvents.length,
      lastCamFeatureEvent: report.acceptedCamFeatureEvents.length
        ? structuredClone(report.acceptedCamFeatureEvents.at(-1)!)
        : null,
    };
  };
  while (!report.problem && report.simulatedSeconds < duration) {
    report.midpointAttempt = undefined;
    report.continuationAttempt = undefined;
    report.finiteFaceAttempt = undefined;
    if (options.signal?.aborted) {
      problem('CANCELLED', 'Cam interval cancelled.', 'cancelled');
      break;
    }
    if (!isCamPhysicalPreparationCurrent(project, source)) {
      problem('SOURCE_STALE', 'Original source changed; no next tick may be accepted.');
      break;
    }
    let nextTime = Math.min(nextGridTick * dt, duration, off > report.simulatedSeconds ? off : Infinity);
    let h = nextTime - report.simulatedSeconds;
    const old = pose;
    const originalVelocity = [...velocity];
    const originalSystem = systemAt(old, originalVelocity);
    if (!(h > 0)) {
      problem('NO_TIME_ADVANCE', 'Fixed time step cannot advance representable time.');
      break;
    }
    const oldQuery = query(old);
    const incoming = contactSet(old, oldQuery, originalVelocity);
    let v0 = [...originalVelocity];
    let initialImpactWork = 0;
    let initialImpact = false;
    const eventContacts: ReturnType<typeof solveFloatingContacts>['contacts'] = [];
    if (incoming.contacts.some((contact) => dot(contact.normalJacobian, v0) < -1e-9)) {
      const impact = solveFloatingContacts(originalSystem.matrix, v0, incoming.contacts);
      if (impact.status !== 'passed') {
        report.operatorFailure = impact;
        problem('INITIAL_IMPACT_UNRESOLVED', impact.reason ?? 'Closing actual contact cannot be resolved.');
        break;
      }
      v0 = [...impact.velocity];
      initialImpactWork = impact.kineticEnergyChangeKgMm2PerSec2;
      eventContacts.push(...impact.contacts);
      initialImpact = true;
    }
    const system0 = systemAt(old, v0);
    const torque =
      enabled && report.simulatedSeconds < off
        ? Math.max(
            -motor.torqueLimitNmm,
            Math.min(
              motor.torqueLimitNmm,
              (system0.matrix[6][6] * motor.velocityGainPerSec * (target - v0[6])) / 1000,
            ),
          )
        : 0;
    const force = floatingDriveForce(
      3,
      0,
      torque,
      rotate(old.rotationWorld, [0, 0, 1]),
      source.driveReaction,
    );
    const kick = (
      p: CamFloatingPose,
      v: number[],
      system: ReturnType<typeof systemAt>,
      f: number[],
      excludeStop?: 'lower' | 'upper',
    ) => {
      const checked = query(p);
      const groundPrediction =
        constrainedBoardContactForce(system, v, f, groundAt(p), h / 2) ??
        constrainedFloatingKick(system, v, f, groundAt(p), h / 2);
      if (groundPrediction.status !== 'passed') {
        return { result: groundPrediction, contacts: [] as FloatingContactConstraint[], camBranches: 0 };
      }
      const chosen = contactSet(p, checked, groundPrediction.velocity);
      if (excludeStop) {
        const excluded = checked.contacts
          .filter((row) => row.kind === 'actual-end-stop' && row.stopSide === excludeStop)
          .map((row) => JSON.stringify(row.normalJacobian));
        chosen.contacts = chosen.contacts.filter(
          (row) => !row.id.startsWith('stop:') || !excluded.includes(JSON.stringify(row.normalJacobian)),
        );
      }
      report.initialForceOperator ??= structuredClone({
        system,
        velocity: v,
        force: f,
        contacts: chosen.contacts,
        durationSec: h / 2,
      });
      return {
        result:
          constrainedBoardContactForce(system, v, f, chosen.contacts, h / 2) ??
          constrainedFloatingKick(system, v, f, chosen.contacts, h / 2),
        contacts: chosen.contacts,
        camBranches: chosen.camBranches,
      };
    };
    let firstStep = kick(old, v0, system0, force);
    let first = firstStep.result;
    if (first.status !== 'passed') {
      report.operatorFailure = first;
      problem(
        'FIRST_CONTACT_UNRESOLVED',
        first.reason ?? 'First actual simultaneous force/contact operator is unresolved.',
      );
      break;
    }
    // Event times come from this same frozen-force Verlet drift polynomial.
    // Re-evaluate BOTH force half-kicks over the event interval; a full-grid
    // impulse cannot be split merely by changing the later drift velocity.
    const acceleration = (2 * (first.velocity[7] - v0[7])) / h;
    const limits = source.coordinates[1].limits!;
    const roots: { time: number; side: 'lower' | 'upper' }[] = [];
    for (const side of ['lower', 'upper'] as const) {
      const target = limits[side === 'lower' ? 0 : 1];
      const d = target - old.mechanism.followerDisplacementMm;
      const v = v0[7];
      const candidateRoots: number[] = [];
      if (acceleration === 0) {
        if (v !== 0) {
          candidateRoots.push(d / v);
        }
      } else {
        const discriminant = v * v + 2 * acceleration * d;
        if (discriminant >= 0) {
          const a = 0.5 * acceleration;
          const q = -0.5 * (v + (v >= 0 ? 1 : -1) * Math.sqrt(discriminant));
          if (q !== 0) {
            candidateRoots.push(q / a, -d / q);
          } else {
            candidateRoots.push(-v / (2 * a));
          }
        }
      }
      for (const time of candidateRoots) {
        if (time > 0 && time < h && (side === 'lower' ? -1 : 1) * (v + acceleration * time) > 0) {
          roots.push({ time, side });
        }
      }
    }
    roots.sort((a, b) => a.time - b.time);
    const stopEvent = roots[0];
    if (stopEvent) {
      h = stopEvent.time;
      nextTime = report.simulatedSeconds + h;
      if (!(nextTime > report.simulatedSeconds)) {
        problem(
          'EVENT_TIME_UNREPRESENTABLE',
          'Real contact event cannot advance representable time; no repeated substep is accepted.',
        );
        break;
      }
      firstStep = kick(old, v0, system0, force);
      first = firstStep.result;
      if (first.status !== 'passed') {
        report.operatorFailure = first;
        problem('EVENT_FORCE_UNRESOLVED', first.reason ?? 'Actual pre-impact force interval unresolved.');
        break;
      }
    }
    // Real active contact has a curved guide trajectory. Its local coordinate
    // solve keeps both angles and all six base coordinates free, and must
    // reconstruct compressive reactions in the original nine-dimensional
    // equations. The raw candidate still uses the SAME common work/commit gate.
    if (!stopEvent) {
      const responses = new Map(first.contacts.map((c) => [c.id, c]));
      const impulseScale = first.contacts.reduce(
        (max, c) => Math.max(max, Math.abs(c.impulseKgMmPerSec[0])),
        0,
      );
      const active = firstStep.contacts.flatMap((contact) => {
        const record = contactWitnesses.get(contact);
        const response = responses.get(contact.id);
        return record &&
          samePose(record.pose, old) &&
          record.witness.features.length &&
          Math.abs(dot(contact.normalJacobian, v0)) <= 1e-9 &&
          (response?.impulseKgMmPerSec[0] ?? 0) > 128 * Number.EPSILON * impulseScale
          ? [record]
          : [];
      });
      let proposal: ReturnType<typeof proposeCamFiniteFaceStep> | undefined;
      for (const record of active) {
        for (let featureIndex = 0; featureIndex < record.witness.features.length; featureIndex++) {
          for (let eventSolve = 0; eventSolve < 8; eventSolve++) {
            proposal = proposeCamFiniteFaceStep(project, source, data.continuation, record.witness, old, v0, {
              durationSec: h,
              torqueNmm: torque,
              groundYmm: ground,
              groundFrictionCoefficient: mu,
              featureIndex,
            });
            if (proposal.status !== 'event') {
              break;
            }
            h = proposal.event.atSeconds;
            nextTime = report.simulatedSeconds + h;
            if (!(h > 0 && nextTime > report.simulatedSeconds)) {
              problem(
                'CAM_FACE_EVENT_TIME_UNREPRESENTABLE',
                'Actual vertex event cannot advance representable time.',
              );
              break;
            }
          }
          if (
            report.problem ||
            proposal?.status !== 'incomplete' ||
            ![
              'CAM_FACE_INITIAL_FEATURE_BOUNDARY',
              'CAM_FACE_INITIAL_NORMAL_VELOCITY',
              'CAM_FACE_INITIAL_GAP',
            ].includes(proposal.code)
          ) {
            break;
          }
        }
        if (
          report.problem ||
          proposal?.status !== 'incomplete' ||
          ![
            'CAM_FACE_INITIAL_FEATURE_BOUNDARY',
            'CAM_FACE_INITIAL_NORMAL_VELOCITY',
            'CAM_FACE_INITIAL_GAP',
          ].includes(proposal.code)
        ) {
          break;
        }
      }
      if (report.problem) {
        break;
      }
      if (proposal?.status === 'event') {
        report.finiteFaceAttempt = { status: 'event', details: proposal.event };
        problem(
          'CAM_FACE_EVENT_TIME_UNRESOLVED',
          'The same real event-time equation did not resolve; no shortened trial step was consumed.',
        );
        break;
      }
      if (proposal?.status === 'candidate') {
        report.finiteFaceAttempt = { status: 'candidate' };
        validPose(data, proposal.finalPose);
        let faceVelocity = proposal.finalVelocity;
        let featureWork = 0;
        const pendingCamFeatures: CamFloatingReport['acceptedCamFeatureEvents'] = [];
        if (proposal.endingEvent) {
          const event = proposal.endingEvent;
          const rows = contactSet(proposal.finalPose, query(proposal.finalPose), faceVelocity);
          const nextVertex = rows.contacts.find((contact) =>
            contactWitnesses.get(contact)?.witness.features.some((f) =>
              event.kind === 'incident-vertex-support-change'
                ? (f.ownerPartId === event.ownerPartId &&
                    f.incidentPartId === event.incidentPartId &&
                    f.ownerEdgeIndex === event.ownerEdgeIndex &&
                    f.incidentVertexIndex === event.newVertexIndex) ||
                  // Parallel finite faces can overlap while the new incident vertex
                  // lies beyond the other edge. The actual new contact is then the
                  // OWNER endpoint on the incident edge, with roles reversed.
                  (event.incidentEdgeIndex !== null &&
                    f.ownerPartId === event.incidentPartId &&
                    f.incidentPartId === event.ownerPartId &&
                    f.ownerEdgeIndex === event.incidentEdgeIndex &&
                    event.ownerVertexIndices.includes(f.incidentVertexIndex))
                : (f.ownerPartId === event.ownerPartId &&
                    f.incidentPartId === event.incidentPartId &&
                    f.ownerEdgeIndex === event.newOwnerEdgeIndex &&
                    f.incidentVertexIndex === event.incidentVertexIndex) ||
                  (f.ownerPartId === event.incidentPartId &&
                    f.incidentPartId === event.ownerPartId &&
                    f.incidentVertexIndex === event.ownerVertexIndex &&
                    event.incidentAdjacentEdgeIndices.includes(f.ownerEdgeIndex)),
            ),
          );
          if (!nextVertex) {
            report.geometryFailure = {
              event,
              pose: clone(proposal.finalPose),
              rows: rows.contacts.map((row) => ({
                id: row.id,
                features: contactWitnesses.get(row)?.witness.features ?? [],
              })),
              allFeatures: captureCamContinuationWitnesses(
                project,
                data.continuation,
                proposal.finalPose.mechanism,
                proposal.finalPose,
              ).map((w) => ({ contact: w.contact, features: w.features })),
            };
            problem(
              'CAM_FACE_EVENT_SOURCE_UNVERIFIED',
              'Located incident vertex is missing from the actual simultaneous contact set.',
            );
            break;
          }
          // An edge endpoint can RELEASE contact with a separating velocity.
          // There is then no impact impulse to solve; static ground rows must
          // not create an artificial tiny impulse just because a feature ended.
          if (rows.contacts.some((contact) => dot(contact.normalJacobian, faceVelocity) < -1e-9)) {
            const impact = solveFloatingContacts(
              systemAt(proposal.finalPose, faceVelocity).matrix,
              faceVelocity,
              rows.contacts,
            );
            if (impact.status !== 'passed') {
              report.operatorFailure = impact;
              problem(
                'CAM_FACE_EVENT_IMPULSE_UNRESOLVED',
                impact.reason ?? 'Actual simultaneous vertex impact is unresolved.',
              );
              break;
            }
            featureWork = impact.kineticEnergyChangeKgMm2PerSec2;
            faceVelocity = [...impact.velocity];
          }
          pendingCamFeatures.push({ ...event, timeSec: nextTime, kineticChange: featureWork });
        }
        const sample = consume({
          candidate: proposal.finalPose,
          finalVelocity: faceVelocity,
          initialStepKineticEnergy: originalSystem.kineticEnergyKgMm2PerSec2,
          nextTime,
          h,
          motorWork: proposal.forceMotorWork,
          gravityWork: proposal.forceGravityWork,
          actualMotor: proposal.actualMotorWork,
          actualGravity: -potentialChange(old, proposal.finalPose),
          contactWork: initialImpactWork + proposal.contactWork + featureWork,
          positionEnergy: 0,
          repair: Math.max(0, initialImpactWork) + proposal.positiveContactWork + Math.max(0, featureWork),
          correction: 0,
          repairs: 0,
          camBranches: 2,
          continuationUsed: false,
          midpointIterations: 0,
          finiteFace: true,
          pendingStops: [],
          pendingCamFeatures,
          camImpulse: true,
          stopImpulse: false,
          initialImpact,
          secondContactCount: proposal.secondContactCount,
        });
        if (report.problem) {
          break;
        }
        if (sample) {
          yield sample;
        }
        continue;
      }
      if (proposal) {
        report.finiteFaceAttempt = {
          status: proposal.status,
          code: proposal.code,
          details: proposal.details,
        };
        if (
          ![
            'CAM_FACE_INITIAL_FEATURE_BOUNDARY',
            'CAM_FACE_INITIAL_NORMAL_VELOCITY',
            'CAM_FACE_INITIAL_GAP',
          ].includes(proposal.code)
        ) {
          problem(
            proposal.code,
            'Actual finite-face contact needs a resolved force or located contact/ground event.',
          );
          break;
        }
      }
    }
    // Resolve the SAME fixed-h first-force equation at the actual drift
    // midpoint. Freezing a rotating finite face at the old pose produces a
    // curved-contact penetration even with an exact linear contact solve.
    // No time/precision retry, pose projection or ideal cam law is used here.
    let firstForcePose = old;
    let midpointIterations = 0;
    const firstResponses = new Map(first.contacts.map((c) => [c.id, c]));
    const firstScale = first.contacts.reduce((m, c) => Math.max(m, Math.abs(c.impulseKgMmPerSec[0])), 0);
    const sustainedCam = firstStep.contacts.filter((c) => {
      const record = contactWitnesses.get(c);
      return (
        record &&
        samePose(record.pose, old) &&
        record.witness.features.length > 0 &&
        Math.abs(dot(c.normalJacobian, v0)) <= 1e-9 &&
        (firstResponses.get(c.id)?.impulseKgMmPerSec[0] ?? 0) > 128 * Number.EPSILON * firstScale
      );
    });
    if (!stopEvent && sustainedCam.length) {
      const originalContacts = firstStep.contacts;
      const sharesFeature = (a: CamContinuationWitness, b: CamContinuationWitness) =>
        a.contact.partA === b.contact.partA &&
        a.contact.partB === b.contact.partB &&
        a.features.some((x) =>
          b.features.some(
            (y) =>
              x.ownerPartId === y.ownerPartId &&
              x.incidentPartId === y.incidentPartId &&
              x.ownerEdgeIndex === y.ownerEdgeIndex &&
              x.incidentVertexIndex === y.incidentVertexIndex,
          ),
        );
      let guess = [...v0];
      let converged = false;
      let reason = 'The fixed-h contact force equation did not converge.';
      for (let iteration = 0; iteration < 32; iteration++) {
        if (options.signal?.aborted) {
          reason = 'Cancelled during the unconsumed force equation.';
          break;
        }
        midpointIterations = iteration + 1;
        const middle = clone(old);
        apply(
          middle,
          guess.map((value) => (value * h) / 2),
        );
        const chosen = contactSet(middle, query(middle), guess, true);
        // New features, new ground impacts and changed guide constraints need
        // their own event treatment; one old cam reaction cannot authorize them.
        const matched =
          chosen.contacts.length === originalContacts.length &&
          chosen.contacts.every((c) => {
            const current = contactWitnesses.get(c);
            if (current) {
              return sustainedCam.some((prior) =>
                sharesFeature(contactWitnesses.get(prior)!.witness, current.witness),
              );
            }
            return originalContacts.some(
              (prior) =>
                prior.id === c.id &&
                prior.kind === c.kind &&
                same(prior.normalJacobian, c.normalJacobian) &&
                Math.abs(dot(c.normalJacobian, v0)) <= 1e-9,
            );
          });
        if (!matched) {
          reason = 'Predicted midpoint changed an actual finite cam feature or another contact branch.';
          break;
        }
        const system = systemAt(middle, guess);
        const f = floatingDriveForce(
          3,
          0,
          torque,
          rotate(middle.rotationWorld, [0, 0, 1]),
          source.driveReaction,
        );
        const result =
          constrainedBoardContactForce(system, v0, f, chosen.contacts, h / 2) ??
          solveFrozenContactForce(system, v0, f, chosen.contacts, h / 2);
        if (result.status !== 'passed') {
          report.operatorFailure = result;
          reason = result.reason ?? 'Midpoint contact forces are unresolved.';
          break;
        }
        // Exact fixed-point equality means this operator's actual mass, bias,
        // cut faces and support rows were evaluated at its own implied pose.
        if (same(result.velocity, guess)) {
          firstStep = { result, contacts: chosen.contacts, camBranches: chosen.camBranches };
          first = result;
          firstForcePose = middle;
          converged = true;
          if (report.steps === 0 && report.materialCertifiedSegments === 0) {
            report.initialForceOperator = structuredClone({
              system,
              velocity: v0,
              force: f,
              contacts: chosen.contacts,
              durationSec: h / 2,
            });
          }
          break;
        }
        guess = [...result.velocity];
      }
      report.midpointAttempt = {
        iterations: midpointIterations,
        converged,
        reason: converged
          ? 'Actual finite-face, full-mass fixed-h force equation converged without a configuration correction.'
          : reason,
      };
      if (!converged) {
        problem(
          options.signal?.aborted ? 'CANCELLED' : 'CAM_MIDPOINT_FORCE_UNRESOLVED',
          reason,
          options.signal?.aborted ? 'cancelled' : 'incomplete',
        );
        break;
      }
    }
    const vd = [...first.velocity];
    let actualMotor = 0;
    let actualGravity = 0;
    let stopWork = 0;
    const pendingStops: CamFloatingReport['acceptedStopEvents'] = [];
    const drift = (start: CamFloatingPose, seconds: number) => {
      const angular = scale(vd.slice(3, 6) as Vec3, seconds);
      if (Math.hypot(...angular) >= Math.PI) {
        throw new Error('Cam base drift exceeds the sub-pi ground path domain.');
      }
      const end = clone(start);
      apply(
        end,
        vd.map((value) => value * seconds),
      );
      const f = floatingDriveForce(
        3,
        0,
        torque,
        rotate(start.rotationWorld, [0, 0, 1]),
        source.driveReaction,
      );
      actualMotor += dot(f, [
        0,
        0,
        0,
        ...angular,
        ...coordinates(end).map((value, i) => value - coordinates(start)[i]),
      ]);
      actualGravity -= potentialChange(start, end);
      return end;
    };
    let candidate = drift(old, h);
    const driftPose = clone(candidate);
    const beforeRepairK = systemAt(driftPose, vd).kineticEnergyKgMm2PerSec2;
    const priorGround = new Map(
      first.contacts.filter((c) => c.kind === 'ground').map((c) => [c.id, c.impulseKgMmPerSec]),
    );
    const priorPoints = new Map(
      firstStep.contacts.filter((c) => c.kind === 'ground').map((c) => [c.id, c.pointWorldMm!]),
    );
    let correction = 0;
    let repairs = 0;
    let accepted = false;
    for (let iteration = 0; iteration <= iterations; iteration++) {
      const checked = query(candidate);
      const selected = materialRows(checked, vd, true);
      const constraints: Constraint[] = selected.rows
        .filter((row) => row.normalJacobian.some((value) => value !== 0))
        .map((row) => ({
          jacobian: row.normalJacobian,
          gapMm: row.gapMm,
          toleranceMm: 1e-10,
          kind: 'internal',
        }));
      const grounds = groundAt(candidate);
      for (const contact of grounds) {
        constraints.push({
          jacobian: contact.normalJacobian,
          gapMm: contact.pointWorldMm![1] - ground,
          toleranceMm: 1e-10,
          kind: 'ground',
        });
      }
      // The planar candidate flag can report a ~1e-12 edge crossing while
      // every signed constraint is inside its unchanged 1e-10 tolerance.
      // It is not the authority for thick, holed material. With no repair to
      // make, pass the candidate to the mandatory full-solid interval proof
      // below; that proof still rejects any actual unacceptable overlap.
      const violated = constraints.some((c) => c.gapMm < -c.toleranceMm);
      if (!violated) {
        accepted = true;
        break;
      }
      if (iteration === iterations || !constraints.length) {
        break;
      }
      const matrix = systemAt(candidate, vd).matrix;
      const support = grounds
        .filter((c) => (priorGround.get(c.id)?.[0] ?? 0) > 0)
        .map((contact) => ({ contact, impulseKgMmPerSec: priorGround.get(contact.id)! }));
      const stationary = support.every(
        (row) =>
          priorPoints.has(row.contact.id) &&
          Math.hypot(...sub(row.contact.pointWorldMm!, priorPoints.get(row.contact.id)!)) <= 1e-10,
      );
      const sticking =
        constraints.filter((c) => c.kind === 'ground').every((c) => c.gapMm >= -c.toleranceMm) && stationary
          ? projectFloatingStaticConfiguration(
              matrix,
              vd,
              support,
              constraints.filter((c) => c.kind === 'internal'),
            )
          : undefined;
      const projected = sticking ?? solveFloatingPositionConstraints(matrix, constraints);
      if ('status' in projected && projected.status !== 'passed') {
        report.operatorFailure = projected;
        problem(
          'POSITION_CONTACT_UNRESOLVED',
          'Actual simultaneous material/ground configuration correction did not converge.',
        );
        break;
      }
      const corrected = clone(candidate);
      apply(corrected, projected.delta);
      const bound = boardGroundMotionBound(data.ground, mixed(candidate), mixed(corrected), {
        baseSweepAngleRad: rotationDistance(candidate.rotationWorld, corrected.rotationWorld),
      });
      correction += bound.maximumPointTravelMm;
      if (tickCorrection + correction > limit) {
        problem(
          'POSITION_CORRECTION_EXCEEDED',
          'True material-point repair exceeds the unchanged 0.01mm budget.',
        );
        break;
      }
      candidate = corrected;
      repairs++;
      if (sticking) {
        const now = new Map(groundAt(candidate).map((c) => [c.id, c.pointWorldMm!]));
        if (
          !support.every(
            (row) =>
              now.has(row.contact.id) &&
              Math.hypot(...sub(now.get(row.contact.id)!, priorPoints.get(row.contact.id)!)) <= 1e-10,
          )
        ) {
          problem(
            'STICKING_GROUND_UNVERIFIED',
            'Corrected actual support points lost their proved positions.',
          );
          break;
        }
      } else {
        priorGround.clear();
      }
    }
    if (report.problem) {
      break;
    }
    if (!accepted) {
      report.geometryFailure = { candidate: clone(candidate), query: query(candidate), repairs, correction };
      problem('POSITION_CONTACT_NOT_CONVERGED', 'Actual material contact configuration did not converge.');
      break;
    }
    try {
      validPose(data, candidate);
    } catch {
      report.geometryFailure = {
        candidate: clone(candidate),
        declaredGuideLimits: [...source.coordinates[1].limits!],
      };
      problem('GUIDE_LIMIT_UNVERIFIED', 'Candidate exceeds strict real guide travel; it is never clamped.');
      break;
    }
    const proof = certify(old, candidate);
    if (!proof.passed) {
      report.geometryFailure = {
        ...proof,
        firstForcePose: clone(firstForcePose),
        driftPose,
        correction,
        repairs,
      };
      problem(
        'ACCEPTED_PATH_UNVERIFIED',
        'Selected contact branch failed complete actual material or ground trajectory proof.',
        proof.material.status === 'failed' || proof.ground.status === 'failed' ? 'failed' : 'incomplete',
      );
      break;
    }
    const system1 = systemAt(candidate, vd);
    const positionEnergy =
      system1.kineticEnergyKgMm2PerSec2 - beforeRepairK + potentialChange(driftPose, candidate);
    const secondForce = floatingDriveForce(
      3,
      0,
      torque,
      rotate(candidate.rotationWorld, [0, 0, 1]),
      source.driveReaction,
    );
    const secondStep = kick(candidate, vd, system1, secondForce, stopEvent?.side);
    let second = secondStep.result;
    let continuationUsed = false;
    if (repairs === 0 && correction === 0 && samePose(candidate, driftPose) && proof.passed) {
      const firstResponses = new Map(first.contacts.map((response) => [response.id, response]));
      const impulseScale = first.contacts.reduce(
        (max, response) => Math.max(max, Math.abs(response.impulseKgMmPerSec[0])),
        0,
      );
      const impulseRoundoff = 128 * Number.EPSILON * impulseScale;
      const freeDelta = solveFloatingMass(
        system1.matrix,
        secondForce.map((value, i) => (h / 2) * (value + system1.gravityForce[i] - system1.biasForce[i])),
      );
      const freeVelocity = vd.map((value, i) => value + freeDelta[i]);
      const selected = new Set<FloatingContactConstraint>();
      const geometryRejections = new Set<string>();
      for (const current of secondStep.contacts) {
        const now = contactWitnesses.get(current);
        if (!now || !samePose(now.pose, candidate)) {
          continue;
        }
        for (const previous of firstStep.contacts) {
          const prior = contactWitnesses.get(previous);
          const response = firstResponses.get(previous.id);
          if (!prior || !response || !samePose(prior.pose, firstForcePose)) {
            continue;
          }
          const evidence = certifyCamContactContinuationGeometry(project, data.continuation, {
            previous: prior.witness,
            current: now.witness,
            previousNormalImpulseKgMmPerSec: response.impulseKgMmPerSec[0],
            impulseRoundoffKgMmPerSec: impulseRoundoff,
            driftVelocity: vd,
            freeSecondVelocity: freeVelocity,
          });
          if (
            evidence.status === 'certified' &&
            evidence.requiresUnrepairedDrift &&
            isCamContinuationGeometryCurrent(project, data.continuation, evidence)
          ) {
            selected.add(current);
            break;
          }
          if (evidence.status === 'rejected') {
            geometryRejections.add(evidence.reason);
          }
        }
      }
      // One certified cam row cannot authorize an unrelated new ground/stop
      // impact. Every row in this exact second operator is classified here.
      const allowed =
        selected.size > 0 &&
        secondStep.contacts.every(
          (contact) => Math.abs(dot(contact.normalJacobian, vd)) <= 1e-9 || selected.has(contact),
        );
      report.continuationAttempt = {
        geometryCertificates: selected.size,
        used: allowed,
        geometryRejections: [...geometryRejections],
        reason: allowed
          ? 'Actual first reaction, unrepaired full path and every second contact row are privately bound.'
          : 'No complete private continuing-contact classification.',
      };
      if (allowed) {
        second = solveFrozenContactForce(system1, vd, secondForce, secondStep.contacts, h / 2);
        continuationUsed = second.status === 'passed';
      }
    } else {
      report.continuationAttempt = {
        geometryCertificates: 0,
        used: false,
        reason: 'A configuration repair or uncertified/unmatched raw drift cannot authorize continuation.',
      };
    }
    if (second.status !== 'passed') {
      report.operatorFailure = second;
      problem(
        'SECOND_CONTACT_UNRESOLVED',
        second.reason ?? 'Second actual force/contact response is unresolved.',
      );
      break;
    }
    let finalVelocity = [...second.velocity];
    if (stopEvent) {
      const checked = query(candidate);
      const stops = checked.contacts.filter(
        (row) =>
          row.kind === 'actual-end-stop' && row.stopSide === stopEvent.side && Math.abs(row.gapMm) <= 1e-8,
      );
      if (!stops.length) {
        problem(
          'STOP_SOURCE_UNVERIFIED',
          'Located event lacks the actual opposed cut edges at this candidate.',
        );
        break;
      }
      const chosen = contactSet(candidate, checked, finalVelocity);
      const impact = solveFloatingContacts(
        systemAt(candidate, finalVelocity).matrix,
        finalVelocity,
        chosen.contacts,
      );
      if (impact.status !== 'passed') {
        report.operatorFailure = impact;
        problem(
          'STOP_IMPULSE_UNRESOLVED',
          impact.reason ?? 'Actual coupled guide-stop impact remains unresolved.',
        );
        break;
      }
      stopWork = impact.kineticEnergyChangeKgMm2PerSec2;
      finalVelocity = [...impact.velocity];
      eventContacts.push(...impact.contacts);
      pendingStops.push({
        timeSec: nextTime,
        side: stopEvent.side,
        followerDisplacementMm: candidate.mechanism.followerDisplacementMm,
        partIds: [...new Set(stops.flatMap((row) => [row.partA, row.partB]))],
        kineticChange: stopWork,
      });
    }
    const contacts = [...first.contacts, ...eventContacts, ...second.contacts];
    const sample = consume({
      candidate,
      finalVelocity,
      initialStepKineticEnergy: originalSystem.kineticEnergyKgMm2PerSec2,
      nextTime,
      h,
      motorWork: first.motorWorkKgMm2PerSec2 + second.motorWorkKgMm2PerSec2,
      gravityWork: first.gravityWorkKgMm2PerSec2 + second.gravityWorkKgMm2PerSec2,
      actualMotor,
      actualGravity,
      contactWork:
        initialImpactWork + stopWork + first.contactWorkKgMm2PerSec2 + second.contactWorkKgMm2PerSec2,
      positionEnergy,
      repair:
        acceptedFloatingProjectionEnergy(positionEnergy, second.contactWorkKgMm2PerSec2) +
        Math.max(0, first.contactWorkKgMm2PerSec2) +
        Math.max(0, initialImpactWork) +
        Math.max(0, stopWork),
      correction,
      repairs,
      camBranches: firstStep.camBranches + secondStep.camBranches,
      continuationUsed,
      midpointIterations,
      finiteFace: false,
      pendingStops,
      pendingCamFeatures: [],
      camImpulse: contacts.some((c) => c.id.startsWith('cam:') && c.impulseKgMmPerSec[0] > 0),
      stopImpulse: contacts.some((c) => c.id.startsWith('stop:') && c.impulseKgMmPerSec[0] > 0),
      initialImpact,
      secondContactCount: secondStep.contacts.length,
    });
    if (report.problem) {
      break;
    }
    if (sample) {
      yield sample;
    }
  }
  if (report.problem) {
    const rejectedTick = {
      fromTimeSec: checkpoint.simulatedSeconds,
      lastVerifiedEventTimeSec: report.simulatedSeconds,
      verifiedSegments: report.materialCertifiedSegments - checkpoint.materialCertifiedSegments,
      verifiedEvents: report.acceptedStopEvents.slice(checkpoint.acceptedStopEvents.length),
      verifiedCamFeatureEvents: report.acceptedCamFeatureEvents.slice(
        checkpoint.acceptedCamFeatureEvents.length,
      ),
      lastVerifiedPose: clone(pose),
      scope:
        'Uncommitted candidate event segments only. The whole original fixed grid tick was rejected and contributes no accepted time or interval counters.',
    };
    const failure = {
      status: report.status,
      problem: report.problem,
      operatorFailure: report.operatorFailure,
      geometryFailure: report.geometryFailure,
      energy: report.energy,
      rejectedStep: report.rejectedStep,
      initialForceOperator: report.initialForceOperator,
      continuationAttempt: report.continuationAttempt,
      midpointAttempt: report.midpointAttempt,
      finiteFaceAttempt: report.finiteFaceAttempt,
      rejectedTick,
    };
    Object.assign(report, checkpoint, failure);
    pose = clone(checkpointPose);
    velocity = [...checkpointVelocity];
    work = checkpoint.trajectoryWork;
  }
  report.finalPose = clone(pose);
  report.velocity = [...velocity];
  report.inputTurns = (pose.mechanism.camAngleDeltaRad - initial.mechanism.camAngleDeltaRad) / (2 * Math.PI);
  report.followerTravelMm = pose.mechanism.followerDisplacementMm - initial.mechanism.followerDisplacementMm;
  report.rollerAngleTravelRad = pose.mechanism.rollerAngleDeltaRad - initial.mechanism.rollerAngleDeltaRad;
  if (!report.problem) {
    if (options.signal?.aborted) {
      problem('CANCELLED', 'Cam interval cancelled before final acceptance.', 'cancelled');
    } else if (!isCamPhysicalPreparationCurrent(project, source)) {
      problem('SOURCE_STALE', 'Actual source changed before final acceptance.');
    } else if (
      required > 0 &&
      (target === 0 ? Math.abs(report.inputTurns) : Math.sign(target) * report.inputTurns) + 1e-12 < required
    ) {
      problem(
        'INPUT_CYCLE_UNFINISHED',
        'Actual cam input did not complete the requested signed turns.',
        'failed',
      );
    } else {
      report.status = 'passed';
    }
  }
  report.elapsedMs = performance.now() - began;
  return report;
}
export function createCamFloatingStepper(
  project: Project,
  prepared: CamFloatingPreparation,
  options: CamFloatingOptions,
) {
  lookup(project, prepared);
  const captured = {
    ...options,
    initialPose: options.initialPose ? clone(options.initialPose) : undefined,
    initialVelocity: options.initialVelocity ? [...options.initialVelocity] : undefined,
  };
  const iterator = dynamics(project, prepared, captured);
  let final: CamFloatingReport | undefined;
  let failure: { value: unknown } | undefined;
  return {
    advance(maximumAcceptedTicks = 1) {
      if (failure) {
        throw failure.value;
      }
      if (!Number.isSafeInteger(maximumAcceptedTicks) || maximumAcceptedTicks < 1) {
        throw new Error('Cam batch size must be positive.');
      }
      if (final) {
        return { done: true, consumedTicks: 0, sample: null, report: final };
      }
      let sample: CamFloatingSample | null = null;
      let consumedTicks = 0;
      for (let i = 0; i < maximumAcceptedTicks; i++) {
        let next: IteratorResult<CamFloatingSample | CamFloatingProgress, CamFloatingReport>;
        try {
          next = iterator.next();
        } catch (value) {
          failure = { value };
          throw value;
        }
        if (next.done) {
          final = next.value;
          return { done: true, consumedTicks, sample, report: final };
        }
        if ('pendingTimeSec' in next.value) {
          return { done: false, consumedTicks, sample, report: undefined, pending: next.value };
        }
        sample = next.value;
        consumedTicks++;
      }
      return { done: false, consumedTicks, sample, report: undefined };
    },
  };
}
