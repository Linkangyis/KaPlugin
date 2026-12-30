import type { Part, Project, Vec2, Vec3 } from '../core/types';
import * as THREE from 'three';
import { localToWorld, normalizeProfile, partQuaternion } from '../core/geometry';
import { getShaftWorldFrame, inspectMechanismConstruction } from './inspection';
import type { MechanismConstructionReport } from './inspection-types';
import { inspectMechanismMotion, type MechanismMotionInspection } from './motion-inspection';
import { inspectFixedAxisFrameEnvelopes, type FrameEnvelopeReport } from './rotation-envelope';
import {
  planarBoundaryGeometry,
  planarNormalImpulse,
  planarPartMassProperties,
  type PlanarMotorInput,
  type PlanarRotorInput,
  type PlanarWorldShape,
} from './planar-contact';
import { getDriveVelocityGainPerSec } from './model';

export interface PlanarRigidBoardMass {
  partIds: string[];
  massKg: number;
  centerWorldMm: Vec2;
  inertiaAtCenterKgMm2: number;
}
/** Actual polygon area/first and second moments, subtracting every real hole. */
export function planarRigidBoardMass(parts: readonly Part[], densityKgM3 = 700): PlanarRigidBoardMass {
  if (!parts.length) {
    throw new Error('A load body needs all of its real boards.');
  }
  if (new Set(parts.map((part) => part.id)).size !== parts.length) {
    throw new Error('A real board cannot be counted twice in one load body.');
  }
  const members = parts.map((part) => {
    requireVec(part.position, 3, 'Load board position');
    requireVec(part.rotation, 3, 'Load board rotation');
    if (Math.abs(part.rotation[0]) > 1e-8 || Math.abs(part.rotation[1]) > 1e-8) {
      throw new Error('Load boards must be parallel to XY.');
    }
    const profile = normalizeProfile(part);
    let twiceArea = 0;
    let mx = 0;
    let my = 0;
    for (const ring of [profile.outline, ...profile.holes]) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        const s = cross(a, b);
        twiceArea += s;
        mx += (a[0] + b[0]) * s;
        my += (a[1] + b[1]) * s;
      }
    }
    const local: Vec2 = [mx / (3 * twiceArea), my / (3 * twiceArea)];
    const mass = planarPartMassProperties(part, local, densityKgM3);
    const phase = (part.rotation[2] * Math.PI) / 180;
    const c = Math.cos(phase);
    const s = Math.sin(phase);
    const center: Vec2 = [
      part.position[0] + c * local[0] - s * local[1],
      part.position[1] + s * local[0] + c * local[1],
    ];
    [...center, twiceArea].forEach((value) => finite(value, 'Derived load centroid'));
    return { center, mass };
  });
  const total = members.reduce((sum, part) => sum + part.mass.massKg, 0);
  const center: Vec2 = [0, 0];
  for (const part of members) {
    center[0] += (part.mass.massKg * part.center[0]) / total;
    center[1] += (part.mass.massKg * part.center[1]) / total;
  }
  const inertia = members.reduce(
    (sum, part) =>
      sum + part.mass.inertiaKgMm2 + part.mass.massKg * Math.hypot(...sub(part.center, center)) ** 2,
    0,
  );
  [total, ...center, inertia].forEach((value) => finite(value, 'Derived composite load mass'));
  if (total <= 0 || inertia <= 0) {
    throw new Error('Actual load mass and inertia must be positive.');
  }
  return {
    partIds: parts.map((part) => part.id),
    massKg: total,
    centerWorldMm: center,
    inertiaAtCenterKgMm2: inertia,
  };
}
export interface PlanarSliderCrankLoad {
  id: string;
  rotorId: string;
  crankRadiusMm: number;
  rodLengthMm: number;
  offsetMm: number;
  branch: 'positive' | 'negative';
  initialCrankAngleRad: number;
  crankCenterWorldMm: Vec2;
  guideAxisWorldUnit: Vec2;
  initialCrankPinWorldMm: Vec2;
  initialSliderPinWorldMm: Vec2;
  rodParts: readonly Part[];
  sliderParts: readonly Part[];
  densityKgM3?: number;
}
export interface PlanarSliderCrankState {
  crankPinWorldMm: Vec2;
  sliderPinWorldMm: Vec2;
  rodAngleRad: number;
  effectiveInertiaKgMm2: number;
  effectiveInertiaDerivativeKgMm2PerRad: number;
  gravityTorqueKgMm2PerSec2: number;
  potentialEnergyKgMm2PerSec2: number;
  rodMass: PlanarRigidBoardMass;
  sliderMass: PlanarRigidBoardMass;
}
type PreparedLoad = {
  input: PlanarSliderCrankLoad;
  rod: PlanarRigidBoardMass;
  slider: PlanarRigidBoardMass;
  initialRodAngle: number;
  rodLever: Vec2;
  sliderOffset: Vec2;
};
function prepareLoad(input: PlanarSliderCrankLoad): PreparedLoad {
  input = {
    ...input,
    crankCenterWorldMm: [...input.crankCenterWorldMm],
    guideAxisWorldUnit: [...input.guideAxisWorldUnit],
    initialCrankPinWorldMm: [...input.initialCrankPinWorldMm],
    initialSliderPinWorldMm: [...input.initialSliderPinWorldMm],
  };
  for (const value of [
    input.crankCenterWorldMm,
    input.guideAxisWorldUnit,
    input.initialCrankPinWorldMm,
    input.initialSliderPinWorldMm,
  ]) {
    requireVec(value, 2, 'Load linkage planar point/direction');
  }
  [
    input.crankRadiusMm,
    input.rodLengthMm,
    input.offsetMm,
    input.initialCrankAngleRad,
    ...input.crankCenterWorldMm,
    ...input.guideAxisWorldUnit,
    ...input.initialCrankPinWorldMm,
    ...input.initialSliderPinWorldMm,
  ].forEach((value) => finite(value, 'Linkage load geometry'));
  const r = input.crankRadiusMm;
  const l = input.rodLengthMm;
  const e = input.offsetMm;
  if (
    r <= 0 ||
    l <= r + Math.abs(e) ||
    Math.abs(Math.hypot(...input.guideAxisWorldUnit) - 1) > 1e-12 ||
    !['positive', 'negative'].includes(input.branch)
  ) {
    throw new Error('Full-turn load linkage is degenerate or has an invalid guide.');
  }
  const rod = planarRigidBoardMass(input.rodParts, input.densityKgM3);
  const slider = planarRigidBoardMass(input.sliderParts, input.densityKgM3);
  const u = input.guideAxisWorldUnit;
  const v: Vec2 = [-u[1], u[0]];
  const delta = sub(input.initialSliderPinWorldMm, input.initialCrankPinWorldMm);
  const beta = Math.atan2(delta[0] * v[0] + delta[1] * v[1], delta[0] * u[0] + delta[1] * u[1]);
  const load = {
    input,
    rod,
    slider,
    initialRodAngle: beta,
    rodLever: sub(rod.centerWorldMm, input.initialCrankPinWorldMm),
    sliderOffset: sub(slider.centerWorldMm, input.initialSliderPinWorldMm),
  };
  const state = evaluateLoad(load, 0, [0, 0]);
  if (
    Math.hypot(...sub(state.crankPinWorldMm, input.initialCrankPinWorldMm)) > 1e-6 ||
    Math.hypot(...sub(state.sliderPinWorldMm, input.initialSliderPinWorldMm)) > 1e-6 ||
    Math.abs(Math.hypot(...delta) - l) > 1e-6
  ) {
    throw new Error('Real initial pin centres do not close the load linkage; no pose repair is performed.');
  }
  return load;
}
function evaluateLoad(load: PreparedLoad, delta: number, gravity: Vec2): PlanarSliderCrankState {
  const { input, rod, slider } = load;
  const theta = input.initialCrankAngleRad + delta;
  const r = input.crankRadiusMm;
  const l = input.rodLengthMm;
  const e = input.offsetMm;
  const s = Math.sin(theta);
  const c = Math.cos(theta);
  const dy = e - r * s;
  const dx =
    (input.branch === 'positive' ? 1 : -1) * Math.sqrt(l - Math.abs(dy)) * Math.sqrt(l + Math.abs(dy));
  if (!Number.isFinite(dx) || Math.abs(dx) <= 1e-10) {
    throw new Error('The actual load pin constraints lost their reversible nondegenerate closure.');
  }
  const xp = -r * s + (dy * r * c) / dx;
  const xpp = -r * c + (-r * r * c * c - dy * r * s) / dx - (dy * dy * r * r * c * c) / dx ** 3;
  const beta = Math.atan2(dy, dx);
  const bp = (-r * c) / dx;
  const bpp = (r * s) / dx + (dy * r * r * c * c) / dx ** 3;
  const u = input.guideAxisWorldUnit;
  const v: Vec2 = [-u[1], u[0]];
  const origin = input.crankCenterWorldMm;
  const pin: Vec2 = [origin[0] + u[0] * r * c + v[0] * r * s, origin[1] + u[1] * r * c + v[1] * r * s];
  const slide: Vec2 = [
    origin[0] + u[0] * (r * c + dx) + v[0] * e,
    origin[1] + u[1] * (r * c + dx) + v[1] * e,
  ];
  const phase = beta - load.initialRodAngle;
  const cp = Math.cos(phase);
  const sp = Math.sin(phase);
  const lever: Vec2 = [
    load.rodLever[0] * cp - load.rodLever[1] * sp,
    load.rodLever[0] * sp + load.rodLever[1] * cp,
  ];
  const pinV: Vec2 = [-u[0] * r * s + v[0] * r * c, -u[1] * r * s + v[1] * r * c];
  const pinA: Vec2 = [-u[0] * r * c - v[0] * r * s, -u[1] * r * c - v[1] * r * s];
  const rodV: Vec2 = [pinV[0] - bp * lever[1], pinV[1] + bp * lever[0]];
  const rodA: Vec2 = [
    pinA[0] - bpp * lever[1] - bp * bp * lever[0],
    pinA[1] + bpp * lever[0] - bp * bp * lever[1],
  ];
  const inertia =
    rod.massKg * (rodV[0] ** 2 + rodV[1] ** 2) + rod.inertiaAtCenterKgMm2 * bp ** 2 + slider.massKg * xp ** 2;
  const derivative =
    2 * rod.massKg * (rodV[0] * rodA[0] + rodV[1] * rodA[1]) +
    2 * rod.inertiaAtCenterKgMm2 * bp * bpp +
    2 * slider.massKg * xp * xpp;
  const torque =
    rod.massKg * (gravity[0] * rodV[0] + gravity[1] * rodV[1]) +
    slider.massKg * xp * (gravity[0] * u[0] + gravity[1] * u[1]);
  const potential =
    -rod.massKg * (gravity[0] * (pin[0] + lever[0]) + gravity[1] * (pin[1] + lever[1])) -
    slider.massKg *
      (gravity[0] * (slide[0] + load.sliderOffset[0]) + gravity[1] * (slide[1] + load.sliderOffset[1]));
  [...pin, ...slide, inertia, derivative, torque, potential].forEach((value) =>
    finite(value, 'Derived actual linkage load'),
  );
  return {
    crankPinWorldMm: pin,
    sliderPinWorldMm: slide,
    rodAngleRad: beta,
    effectiveInertiaKgMm2: inertia,
    effectiveInertiaDerivativeKgMm2PerRad: derivative,
    gravityTorqueKgMm2PerSec2: torque,
    potentialEnergyKgMm2PerSec2: potential,
    rodMass: rod,
    sliderMass: slider,
  };
}
export function planarSliderCrankLoadState(
  input: PlanarSliderCrankLoad,
  angleDeltaRad: number,
  gravityMmPerSec2: Vec2 = [0, 0],
) {
  return evaluateLoad(prepareLoad(input), angleDeltaRad, gravityMmPerSec2);
}

export interface PlanarTrainSample {
  timeSec: number;
  angleDeltaRad: number[];
  angularVelocityRadPerSec: number[];
  motorTorqueNmm: number;
  correctionMm: number;
  contactCount: number;
}
export interface PlanarTrainOptions {
  rotors: readonly PlanarRotorInput[];
  motor: PlanarMotorInput;
  durationSec: number;
  loads?: readonly PlanarSliderCrankLoad[];
  gravityAccelerationMmPerSec2?: Vec2;
  stepSec?: number;
  contactSkinMm?: number;
  maximumCorrectionMm?: number;
  maximumProjectionIterations?: number;
  maximumRelativeWorkDiscrepancy?: number;
  maximumRelativeProjectionEnergyAdded?: number;
  minimumInputTurns?: number;
  signal?: AbortSignal;
  onStep?: (sample: PlanarTrainSample) => void;
}
export interface PlanarTrainPhysicsReport {
  model: 'fixed-axis-planar-train-boundary-contact';
  status: 'passed' | 'failed' | 'cancelled';
  gravityAccelerationMmPerSec2: Vec2;
  requestedSeconds: number;
  simulatedSeconds: number;
  stepSec: number;
  steps: number;
  elapsedMs: number;
  rotorIds: string[];
  partIds: string[][];
  inertiaKgMm2: number[];
  angleDeltaRad: number[];
  angularVelocityRadPerSec: number[];
  boundaryPartIds: string[][];
  invariantSeparatedPartIds: string[];
  inputTurns: number;
  requiredInputTurns: number;
  contactImpulses: number;
  maximumContactCandidates: number;
  contactPairs: {
    rotorIds: [string, string];
    impulses: number;
    acceptedMaterialChecks: number;
    certifiedTrajectorySegments: number;
  }[];
  projectionIterations: number;
  maximumCorrectionMm: number;
  totalCorrectionMm: number;
  maximumAcceptedOverlapDepthMm: number;
  acceptedMaterialChecks: number;
  certifiedTrajectorySegments: number;
  trajectoryCertification: 'complete' | 'incomplete';
  initialKineticEnergyKgMm2PerSec2: number;
  finalKineticEnergyKgMm2PerSec2: number;
  motorKickEnergyInputKgMm2PerSec2: number;
  motorDisplacementWorkKgMm2PerSec2: number;
  impulseEnergyChangeKgMm2PerSec2: number;
  projectionEnergyAddedKgMm2PerSec2: number;
  projectionEnergyChangeKgMm2PerSec2: number;
  /** Newton iterates are not consumed physical states; retain gross positive changes for audit. */
  projectionIterationEnergyAddedKgMm2PerSec2: number;
  projectionAcceptedEnergyAddedKgMm2PerSec2: number;
  relativeIterationProjectionEnergyAdded: number;
  relativeAcceptedProjectionEnergyAdded: number;
  projectionEnergyGate: 'sum-positive-net-total-energy-per-accepted-tick';
  energyBalanceResidualKgMm2PerSec2: number;
  relativeWorkDiscrepancy: number;
  relativeProjectionEnergyAdded: number;
  energyBudgets: { maximumRelativeWorkDiscrepancy: number; maximumRelativeProjectionEnergyAdded: number };
  loadBodies: {
    id: string;
    rotorId: string;
    rodMass: PlanarRigidBoardMass;
    sliderMass: PlanarRigidBoardMass;
  }[];
  initialEffectiveInertiaKgMm2: number[];
  finalEffectiveInertiaKgMm2: number[];
  initialPotentialEnergyKgMm2PerSec2: number;
  finalPotentialEnergyKgMm2PerSec2: number;
  gravityKickEnergyKgMm2PerSec2: number;
  gravityDisplacementWorkKgMm2PerSec2: number;
  constraintBiasKickEnergyKgMm2PerSec2: number;
  inertiaGeometryEnergyChangeKgMm2PerSec2: number;
  projectionKineticEnergyChangeKgMm2PerSec2: number;
  projectionPotentialEnergyChangeKgMm2PerSec2: number;
  relativeGravityWorkDiscrepancy: number;
  relativeConstraintEnergyResidual: number;
  physicalEnergyResidualKgMm2PerSec2: number;
  relativePhysicalEnergyResidual: number;
  contactVelocityModel: 'normal-impulses-after-position-projection';
  positionProjectionPositiveEnergyKgMm2PerSec2: number;
  postPositionImpulseEnergyChangeKgMm2PerSec2: number;
  numerics: {
    boundaryToleranceMm: number;
    contactSkinMm: number;
    maximumCorrectionMm: number;
    velocityIterations: number;
    projectionIterationLimit: number;
    certificateSubdivisionDepth: number;
  };
  problem: null | { code: string; message: string; timeSec: number };
  scope: string;
}
const EPS = 1e-10;
const TAU = 2 * Math.PI;
const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
const cross = (a: Vec2, b: Vec2) => a[0] * b[1] - a[1] * b[0];
const finite = (value: number, label: string) => {
  if (!Number.isFinite(value)) {
    throw new Error(`${label} must be finite.`);
  }
};
function requireVec(value: readonly number[], size: number, label: string) {
  if (!Array.isArray(value) || value.length !== size || !value.every(Number.isFinite)) {
    throw new Error(`${label} must have exactly ${size} finite coordinates.`);
  }
}
/** A solver's intermediate Newton guesses are not physical states. Only net
 * before/after TOTAL energy for this accepted tick may be added to the gate;
 * positive energy from different accepted ticks is never cancelled later. */
export function acceptedProjectionEnergy(
  beforeKinetic: number,
  beforePotential: number,
  afterKinetic: number,
  afterPotential: number,
  iterationChanges: readonly number[],
) {
  [beforeKinetic, beforePotential, afterKinetic, afterPotential, ...iterationChanges].forEach((value) =>
    finite(value, 'Projection energy account'),
  );
  const signedNet = afterKinetic + afterPotential - beforeKinetic - beforePotential;
  const iterationPositive = iterationChanges.reduce((sum, value) => sum + Math.max(0, value), 0);
  finite(signedNet, 'Derived accepted projection energy');
  finite(iterationPositive, 'Derived internal projection energy');
  return { signedNet, acceptedPositive: Math.max(0, signedNet), iterationPositive };
}

/** The only driven DOF is the authored input. Output motion emerges from all
 * simultaneous real-boundary constraints; this API deliberately accepts no
 * tooth counts, ideal ratios, mesh-angle target or per-output motor. */
function* planarTrainDynamics(
  options: PlanarTrainOptions,
): Generator<PlanarTrainSample, PlanarTrainPhysicsReport, void> {
  const started = performance.now();
  const dt = options.stepSec ?? 1 / 2000;
  const skin = options.contactSkinMm ?? 0.003;
  const durationSec = options.durationSec;
  const motor = { ...options.motor };
  const correctionLimit = options.maximumCorrectionMm ?? 0.01;
  const iterations = options.maximumProjectionIterations ?? 30;
  const workBudget = options.maximumRelativeWorkDiscrepancy ?? 0.02;
  const projectionBudget = options.maximumRelativeProjectionEnergyAdded ?? 0.0005;
  const requiredTurns = options.minimumInputTurns ?? 0;
  const gravity: Vec2 = options.gravityAccelerationMmPerSec2
    ? [...options.gravityAccelerationMmPerSec2]
    : [0, 0];
  [
    dt,
    skin,
    correctionLimit,
    durationSec,
    workBudget,
    projectionBudget,
    requiredTurns,
    motor.targetAngularVelocityRadPerSec,
    motor.velocityGainPerSec,
    motor.torqueLimitNmm,
    ...gravity,
  ].forEach((value) => finite(value, 'Train setting'));
  if (gravity.length !== 2) {
    throw new Error('Gravity must have exactly two finite plane coordinates.');
  }
  if (
    options.rotors.length < 2 ||
    dt <= 0 ||
    skin <= 0 ||
    correctionLimit < skin ||
    durationSec <= 0 ||
    workBudget < 0 ||
    projectionBudget < 0 ||
    requiredTurns < 0 ||
    !Number.isSafeInteger(iterations) ||
    iterations < 1 ||
    motor.velocityGainPerSec < 0 ||
    motor.torqueLimitNmm <= 0
  ) {
    throw new Error('Invalid planar train settings.');
  }
  const rotors = options.rotors.map((rotor) => planarBoundaryGeometry.prepare(rotor));
  if (new Set(rotors.map((rotor) => rotor.id)).size !== rotors.length) {
    throw new Error('Train rotor IDs must be unique.');
  }
  const partIds = options.rotors.flatMap((rotor) => rotor.parts.map((part) => part.id));
  const loads = (options.loads ?? []).map(prepareLoad);
  const allPartIds = [...partIds, ...loads.flatMap((load) => [...load.rod.partIds, ...load.slider.partIds])];
  if (new Set(allPartIds).size !== allPartIds.length) {
    throw new Error('Each actual board must belong to exactly one rotor or linked load body.');
  }
  if (loads.some((load) => !rotors.some((rotor) => rotor.id === load.input.rotorId))) {
    throw new Error('A linked load refers to a missing actual rotor.');
  }
  const input = rotors.findIndex((rotor) => rotor.id === motor.rotorId);
  if (input < 0) {
    throw new Error('The single input motor refers to a missing actual rotor.');
  }
  const angles = rotors.map(() => 0);
  const velocities = options.rotors.map((rotor) => rotor.initialAngularVelocityRadPerSec ?? 0);
  velocities.forEach((value) => finite(value, 'Initial train angular velocity'));
  const pairs: [number, number][] = [];
  for (let a = 0; a < rotors.length; a++) {
    for (let b = a + 1; b < rotors.length; b++) {
      pairs.push([a, b]);
    }
  }
  // Exact broad phase over COMPLETE rotations: each actual outline is contained
  // in its fixed-axis disk and immutable Z slab. Inactive boundaries cannot meet
  // any other rotor at any phase. Their full real board inertia is still included.
  const activeParts = new Set<string>();
  for (const [a, b] of pairs) {
    const distance = Math.hypot(...sub(rotors[a].axis, rotors[b].axis));
    for (const sa of rotors[a].shapes) {
      for (const sb of rotors[b].shapes) {
        if (
          Math.min(sa.zmax, sb.zmax) <= Math.max(sa.zmin, sb.zmin) + EPS ||
          distance > sa.radius + sb.radius + skin + EPS
        ) {
          continue;
        }
        activeParts.add(sa.partId);
        activeParts.add(sb.partId);
      }
    }
  }
  const boundaryRotors = rotors.map((rotor) => ({
    ...rotor,
    shapes: rotor.shapes.filter((shape) => activeParts.has(shape.partId)),
  }));
  const rotorMass = options.rotors.map((rotor) => planarRigidBoardMass(rotor.parts, rotor.densityKgM3));
  let cachedQ: number[] | undefined;
  let cachedDofs: { inertia: number; derivative: number; torque: number; potential: number }[] | undefined;
  const dofs = (q: readonly number[]) => {
    if (
      cachedDofs &&
      ((loads.length === 0 && gravity[0] === 0 && gravity[1] === 0) ||
        cachedQ!.every((angle, i) => angle === q[i]))
    ) {
      return cachedDofs;
    }
    const evaluated = rotors.map((rotor, i) => {
      const mass = rotorMass[i];
      const lever = sub(mass.centerWorldMm, rotor.axis);
      const c = Math.cos(q[i]);
      const s = Math.sin(q[i]);
      const r: Vec2 = [lever[0] * c - lever[1] * s, lever[0] * s + lever[1] * c];
      let inertia = rotor.inertia;
      let derivative = 0;
      let torque = mass.massKg * cross(r, gravity);
      let potential =
        -mass.massKg * (gravity[0] * (rotor.axis[0] + r[0]) + gravity[1] * (rotor.axis[1] + r[1]));
      for (const load of loads.filter((load) => load.input.rotorId === rotor.id)) {
        const state = evaluateLoad(load, q[i], gravity);
        inertia += state.effectiveInertiaKgMm2;
        derivative += state.effectiveInertiaDerivativeKgMm2PerRad;
        torque += state.gravityTorqueKgMm2PerSec2;
        potential += state.potentialEnergyKgMm2PerSec2;
      }
      [inertia, derivative, torque, potential].forEach((value) =>
        finite(value, 'Derived train generalized mass/force'),
      );
      if (inertia <= 0) {
        throw new Error('Real rotor and linked-load generalized inertia must stay positive.');
      }
      return { inertia, derivative, torque, potential };
    });
    cachedQ = [...q];
    cachedDofs = evaluated;
    return evaluated;
  };
  const kineticEnergy = (omega: readonly number[], q: readonly number[] = angles) => {
    const value = dofs(q).reduce((sum, dof, i) => sum + 0.5 * dof.inertia * omega[i] ** 2, 0);
    finite(value, 'Derived train kinetic energy');
    return value;
  };
  const potentialEnergy = (q: readonly number[]) => dofs(q).reduce((sum, dof) => sum + dof.potential, 0);
  const initialDofs = dofs(angles);
  const report: PlanarTrainPhysicsReport = {
    model: 'fixed-axis-planar-train-boundary-contact',
    status: 'failed',
    gravityAccelerationMmPerSec2: [...gravity],
    requestedSeconds: durationSec,
    simulatedSeconds: 0,
    stepSec: dt,
    steps: 0,
    elapsedMs: 0,
    rotorIds: rotors.map((rotor) => rotor.id),
    partIds: options.rotors.map((rotor) => rotor.parts.map((part) => part.id)),
    inertiaKgMm2: rotors.map((rotor) => rotor.inertia),
    boundaryPartIds: boundaryRotors.map((rotor) => rotor.shapes.map((shape) => shape.partId)),
    invariantSeparatedPartIds: partIds.filter((id) => !activeParts.has(id)),
    angleDeltaRad: angles,
    angularVelocityRadPerSec: velocities,
    inputTurns: 0,
    requiredInputTurns: requiredTurns,
    contactImpulses: 0,
    maximumContactCandidates: 0,
    contactPairs: pairs.map(([a, b]) => ({
      rotorIds: [rotors[a].id, rotors[b].id],
      impulses: 0,
      acceptedMaterialChecks: 0,
      certifiedTrajectorySegments: 0,
    })),
    projectionIterations: 0,
    maximumCorrectionMm: 0,
    totalCorrectionMm: 0,
    maximumAcceptedOverlapDepthMm: 0,
    acceptedMaterialChecks: 0,
    certifiedTrajectorySegments: 0,
    trajectoryCertification: 'incomplete',
    initialKineticEnergyKgMm2PerSec2: kineticEnergy(velocities),
    finalKineticEnergyKgMm2PerSec2: 0,
    motorKickEnergyInputKgMm2PerSec2: 0,
    motorDisplacementWorkKgMm2PerSec2: 0,
    impulseEnergyChangeKgMm2PerSec2: 0,
    projectionEnergyAddedKgMm2PerSec2: 0,
    projectionEnergyChangeKgMm2PerSec2: 0,
    energyBalanceResidualKgMm2PerSec2: 0,
    projectionIterationEnergyAddedKgMm2PerSec2: 0,
    projectionAcceptedEnergyAddedKgMm2PerSec2: 0,
    relativeIterationProjectionEnergyAdded: 0,
    relativeAcceptedProjectionEnergyAdded: 0,
    projectionEnergyGate: 'sum-positive-net-total-energy-per-accepted-tick',
    relativeWorkDiscrepancy: 0,
    relativeProjectionEnergyAdded: 0,
    energyBudgets: {
      maximumRelativeWorkDiscrepancy: workBudget,
      maximumRelativeProjectionEnergyAdded: projectionBudget,
    },
    problem: null,
    loadBodies: loads.map((load) => ({
      id: load.input.id,
      rotorId: load.input.rotorId,
      rodMass: load.rod,
      sliderMass: load.slider,
    })),
    initialEffectiveInertiaKgMm2: initialDofs.map((dof) => dof.inertia),
    finalEffectiveInertiaKgMm2: [],
    initialPotentialEnergyKgMm2PerSec2: potentialEnergy(angles),
    finalPotentialEnergyKgMm2PerSec2: 0,
    gravityKickEnergyKgMm2PerSec2: 0,
    gravityDisplacementWorkKgMm2PerSec2: 0,
    constraintBiasKickEnergyKgMm2PerSec2: 0,
    inertiaGeometryEnergyChangeKgMm2PerSec2: 0,
    projectionKineticEnergyChangeKgMm2PerSec2: 0,
    projectionPotentialEnergyChangeKgMm2PerSec2: 0,
    relativeGravityWorkDiscrepancy: 0,
    relativeConstraintEnergyResidual: 0,
    physicalEnergyResidualKgMm2PerSec2: 0,
    relativePhysicalEnergyResidual: 0,
    contactVelocityModel: 'normal-impulses-after-position-projection',
    positionProjectionPositiveEnergyKgMm2PerSec2: 0,
    postPositionImpulseEnergyChangeKgMm2PerSec2: 0,
    numerics: {
      boundaryToleranceMm: EPS,
      contactSkinMm: skin,
      maximumCorrectionMm: correctionLimit,
      velocityIterations: 6,
      projectionIterationLimit: iterations,
      certificateSubdivisionDepth: 8,
    },
    scope:
      'Actual board-boundary contact with all rotor board inertia; optional verified slider-crank loads contribute true rod/slider mass, centroid inertia, generalized M(theta), M-prime centrifugal bias and uniform-gravity potential/torque. Friction=0; finite torque only on one independent input, with no tooth-ratio or output velocity constraint. Actual rotor-pair trajectory certificates and externally verified complete linked-load geometry are required separately. Real glue, ideal supported bearings and ideal pin/guide constraints are explicit premises; this does not prove wooden friction/strength, pin clearance force fluctuations or free-world frame stability. Gravity=0 applies only when explicitly selected/defaulted for diagnostic contact probes.',
  };
  const fail = (code: string, message: string) => {
    report.problem ??= { code, message, timeSec: report.simulatedSeconds };
  };
  const cancelled = () => {
    if (!options.signal?.aborted) {
      return false;
    }
    report.status = 'cancelled';
    fail('CANCELLED', 'Train simulation cancelled; unconsumed intervals are not certified.');
    return true;
  };
  let worlds = boundaryRotors.map((rotor) => planarBoundaryGeometry.worldShapes(rotor, 0));
  const certifyPair = (
    a: number,
    b: number,
    q0: readonly number[],
    q1: readonly number[],
    w0: PlanarWorldShape[][],
    w1: PlanarWorldShape[][],
    depth = 0,
  ): boolean => {
    if (planarBoundaryGeometry.certifyInterval(w0[a], w0[b], w1[a], w1[b], q1[a] - q0[a], q1[b] - q0[b])) {
      return true;
    }
    if (depth >= 8) {
      return false;
    }
    const mid = q0.map((q, i) => (q + q1[i]) / 2);
    const wm = [...w0];
    wm[a] = planarBoundaryGeometry.worldShapes(boundaryRotors[a], mid[a]);
    wm[b] = planarBoundaryGeometry.worldShapes(boundaryRotors[b], mid[b]);
    if (planarBoundaryGeometry.query(wm[a], wm[b], skin).overlap) {
      return false;
    }
    return certifyPair(a, b, q0, mid, w0, wm, depth + 1) && certifyPair(a, b, mid, q1, wm, w1, depth + 1);
  };
  for (const [a, b] of pairs) {
    if (planarBoundaryGeometry.query(worlds[a], worlds[b], skin).overlap) {
      fail(
        'INITIAL_MATERIAL_OVERLAP',
        'Actual train boards overlap initially; no rephasing or repair is performed.',
      );
    }
  }
  while (!report.problem && report.simulatedSeconds < durationSec) {
    if (cancelled()) {
      break;
    }
    const nextTime = Math.min((report.steps + 1) * dt, durationSec);
    const h = nextTime - report.simulatedSeconds;
    if (!(h > 0)) {
      fail('NO_TIME_ADVANCE', 'Fixed train tick cannot advance representable physical time.');
      break;
    }
    const q = [...angles];
    const omega = [...velocities];
    const oldAngles = [...angles];
    const mass0 = dofs(q);
    let gravityKickEnergy = 0;
    let biasKickEnergy = 0;
    const nonMotorHalfKick = () => {
      const states = dofs(q);
      for (const [i, state] of states.entries()) {
        const before = omega[i];
        const biasTorque = -0.5 * state.derivative * before * before;
        const acceleration = (state.torque + biasTorque) / state.inertia;
        finite(acceleration, 'Derived gravity/constraint acceleration');
        omega[i] += 0.5 * h * acceleration;
        const midpointOmega = (before + omega[i]) / 2;
        gravityKickEnergy += state.torque * 0.5 * h * midpointOmega;
        biasKickEnergy += biasTorque * 0.5 * h * midpointOmega;
      }
    };
    nonMotorHalfKick();
    const torque = Math.max(
      -motor.torqueLimitNmm * 1000,
      Math.min(
        motor.torqueLimitNmm * 1000,
        mass0[input].inertia *
          motor.velocityGainPerSec *
          (motor.targetAngularVelocityRadPerSec - velocities[input]),
      ),
    );
    const beforeKick = kineticEnergy(omega, q);
    omega[input] += ((0.5 * torque) / mass0[input].inertia) * h;
    let motorKickEnergy = kineticEnergy(omega, q) - beforeKick;
    let impulseEnergy = 0;
    let projectionEnergyAdded = 0;
    let projectionEnergyChange = 0;
    let projectionKinetic = 0;
    let projectionPotential = 0;
    let correction = 0;
    let projectionIterations = 0;
    let maximumCandidates = 0;
    const impulses = pairs.map(() => 0);
    const near = pairs.map(([a, b]) => planarBoundaryGeometry.query(worlds[a], worlds[b], skin * 1.05));
    for (let iteration = 0; iteration < 6; iteration++) {
      for (const [i, [a, b]] of pairs.entries()) {
        maximumCandidates = Math.max(maximumCandidates, near[i].contacts.length);
        for (const contact of near[i].contacts) {
          if (contact.gap <= skin * 1.001) {
            const result = planarNormalImpulse(
              omega[a],
              omega[b],
              mass0[a].inertia,
              mass0[b].inertia,
              sub(contact.pa, rotors[a].axis),
              sub(contact.pb, rotors[b].axis),
              contact.normal,
            );
            if (result.impulseKgMmPerSec > 1e-14) {
              omega[a] = result.omegaA;
              omega[b] = result.omegaB;
              impulses[i]++;
              impulseEnergy += result.kineticEnergyChangeKgMm2PerSec2;
            }
          }
        }
      }
    }
    const beforeDriftKinetic = kineticEnergy(omega, q);
    const beforeDriftPotential = potentialEnergy(q);
    q.forEach((_, i) => (q[i] += omega[i] * h));
    const inertiaGeometryChange = kineticEnergy(omega, q) - beforeDriftKinetic;
    const gravityDriftWork = beforeDriftPotential - potentialEnergy(q);
    const motorDrift = q[input] - oldAngles[input];
    const candidateWorlds = boundaryRotors.map((rotor, i) => planarBoundaryGeometry.worldShapes(rotor, q[i]));
    let accepted = false;
    for (let iteration = 0; iteration <= iterations; iteration++) {
      let deepest:
        | {
            a: number;
            b: number;
            contact: ReturnType<typeof planarBoundaryGeometry.query>['contacts'][number];
          }
        | undefined;
      let overlap = false;
      for (const [a, b] of pairs) {
        const checked = planarBoundaryGeometry.query(candidateWorlds[a], candidateWorlds[b], skin);
        overlap ||= checked.overlap;
        maximumCandidates = Math.max(maximumCandidates, checked.contacts.length + checked.penetrating.length);
        for (const contact of checked.penetrating) {
          if (!deepest || contact.gap < deepest.contact.gap) {
            deepest = { a, b, contact };
          }
        }
        for (const contact of checked.contacts) {
          if (contact.gap < skin - 1e-8 && (!deepest || contact.gap < deepest.contact.gap)) {
            deepest = { a, b, contact };
          }
        }
      }
      if (!deepest) {
        accepted = !overlap;
        break;
      }
      if (iteration === iterations) {
        break;
      }
      const { a, b, contact } = deepest;
      const ja = -cross(sub(contact.pa, rotors[a].axis), contact.normal);
      const jb = cross(sub(contact.pb, rotors[b].axis), contact.normal);
      const mass = dofs(q);
      const inverseMass = ja ** 2 / mass[a].inertia + jb ** 2 / mass[b].inertia;
      finite(inverseMass, 'Derived train inverse mass');
      if (inverseMass <= EPS) {
        fail(
          'CONTACT_HAS_NO_ROTATIONAL_DOF',
          'Actual contact cannot be resolved with the specified fixed rotation axes.',
        );
        break;
      }
      const lambda = (skin - contact.gap) / inverseMass;
      const dqA = (ja * lambda) / mass[a].inertia;
      const dqB = (jb * lambda) / mass[b].inertia;
      finite(dqA, 'Derived train correction');
      finite(dqB, 'Derived train correction');
      correction += rotors[a].radius * Math.abs(dqA) + rotors[b].radius * Math.abs(dqB);
      if (correction > correctionLimit) {
        fail(
          'CONTACT_CORRECTION_EXCEEDED',
          'Actual multi-pair contact correction exceeded its explicit per-step budget.',
        );
        break;
      }
      const beforeEnergy = kineticEnergy(omega, q);
      const beforePotential = potentialEnergy(q);
      q[a] += dqA;
      q[b] += dqB;
      const kineticChange = kineticEnergy(omega, q) - beforeEnergy;
      const potentialChange = potentialEnergy(q) - beforePotential;
      const change = kineticChange + potentialChange;
      projectionKinetic += kineticChange;
      projectionPotential += potentialChange;
      projectionEnergyAdded += Math.max(0, change);
      projectionEnergyChange += change;
      projectionIterations++;
      candidateWorlds[a] = planarBoundaryGeometry.worldShapes(boundaryRotors[a], q[a]);
      candidateWorlds[b] = planarBoundaryGeometry.worldShapes(boundaryRotors[b], q[b]);
    }
    if (report.problem) {
      break;
    }
    if (!accepted) {
      fail(
        'CONTACT_PROJECTION_NOT_CONVERGED',
        'All simultaneous actual-boundary constraints did not converge. The tick was not committed.',
      );
      break;
    }
    if (!pairs.every(([a, b]) => certifyPair(a, b, oldAngles, q, worlds, candidateWorlds))) {
      fail(
        'TRAJECTORY_NOT_CERTIFIED',
        'An entire multi-rotor rotation interval could not be certified; no automatic precision retry.',
      );
      break;
    }
    const beforeSecondKick = kineticEnergy(omega, q);
    omega[input] += ((0.5 * torque) / dofs(q)[input].inertia) * h;
    motorKickEnergy += kineticEnergy(omega, q) - beforeSecondKick;
    nonMotorHalfKick();
    // RATTLE-style velocity constraint at the accepted configuration. Position
    // repair is not a force and never injects dq/dt into rotor velocities.
    // These are actual unilateral normals; only closing velocity gets a
    // nonnegative impulse, whose kinetic-energy change is provably <= 0.
    const finalMass = dofs(q);
    const finalContacts = pairs.map(([a, b]) =>
      planarBoundaryGeometry.query(candidateWorlds[a], candidateWorlds[b], skin * 1.05),
    );
    let postImpulseEnergy = 0;
    for (let iteration = 0; iteration < 6; iteration++) {
      for (const [i, [a, b]] of pairs.entries()) {
        for (const contact of finalContacts[i].contacts) {
          if (contact.gap > skin * 1.001) {
            continue;
          }
          const result = planarNormalImpulse(
            omega[a],
            omega[b],
            finalMass[a].inertia,
            finalMass[b].inertia,
            sub(contact.pa, rotors[a].axis),
            sub(contact.pb, rotors[b].axis),
            contact.normal,
          );
          if (result.impulseKgMmPerSec > 1e-14) {
            omega[a] = result.omegaA;
            omega[b] = result.omegaB;
            impulses[i]++;
            impulseEnergy += result.kineticEnergyChangeKgMm2PerSec2;
            postImpulseEnergy += result.kineticEnergyChangeKgMm2PerSec2;
          }
        }
      }
    }
    [
      ...q,
      ...omega,
      impulseEnergy,
      projectionEnergyAdded,
      projectionEnergyChange,
      motorKickEnergy,
      correction,
      gravityKickEnergy,
      biasKickEnergy,
      inertiaGeometryChange,
      gravityDriftWork,
      projectionKinetic,
      projectionPotential,
    ].forEach((value) => finite(value, 'Train tick result'));
    const ledger = [
      report.motorKickEnergyInputKgMm2PerSec2 + motorKickEnergy,
      report.motorDisplacementWorkKgMm2PerSec2 + torque * motorDrift,
      report.impulseEnergyChangeKgMm2PerSec2 + impulseEnergy,
      report.projectionEnergyAddedKgMm2PerSec2 + Math.max(0, projectionEnergyChange + postImpulseEnergy),
      report.projectionEnergyChangeKgMm2PerSec2 + projectionEnergyChange,
    ];
    const loadLedger = [
      report.gravityKickEnergyKgMm2PerSec2 + gravityKickEnergy,
      report.gravityDisplacementWorkKgMm2PerSec2 + gravityDriftWork,
      report.constraintBiasKickEnergyKgMm2PerSec2 + biasKickEnergy,
      report.inertiaGeometryEnergyChangeKgMm2PerSec2 + inertiaGeometryChange,
      report.projectionKineticEnergyChangeKgMm2PerSec2 + projectionKinetic,
      report.projectionPotentialEnergyChangeKgMm2PerSec2 + projectionPotential,
    ];
    const acceptedProjectionEnergy =
      report.projectionAcceptedEnergyAddedKgMm2PerSec2 +
      Math.max(0, projectionEnergyChange + postImpulseEnergy);
    const iterationProjectionEnergy =
      report.projectionIterationEnergyAddedKgMm2PerSec2 + projectionEnergyAdded;
    const positionPositive =
      report.positionProjectionPositiveEnergyKgMm2PerSec2 + Math.max(0, projectionEnergyChange);
    const postPositionImpulse = report.postPositionImpulseEnergyChangeKgMm2PerSec2 + postImpulseEnergy;
    ledger.forEach((value) => finite(value, 'Accumulated train ledger'));
    loadLedger.forEach((value) => finite(value, 'Accumulated linked-load ledger'));
    finite(acceptedProjectionEnergy, 'Accumulated accepted projection energy');
    finite(iterationProjectionEnergy, 'Accumulated internal Newton projection energy');
    finite(positionPositive, 'Accumulated artificial position energy');
    finite(postPositionImpulse, 'Accumulated post-position normal impulse energy');
    // Transactional commit: rejected constraints/certificates never consume time
    // or update accepted poses, velocities, contacts or energy accounts.
    angles.forEach((_, i) => {
      angles[i] = q[i];
      velocities[i] = omega[i];
    });
    worlds = candidateWorlds;
    [
      report.motorKickEnergyInputKgMm2PerSec2,
      report.motorDisplacementWorkKgMm2PerSec2,
      report.impulseEnergyChangeKgMm2PerSec2,
      report.projectionEnergyAddedKgMm2PerSec2,
      report.projectionEnergyChangeKgMm2PerSec2,
    ] = ledger;
    [
      report.gravityKickEnergyKgMm2PerSec2,
      report.gravityDisplacementWorkKgMm2PerSec2,
      report.constraintBiasKickEnergyKgMm2PerSec2,
      report.inertiaGeometryEnergyChangeKgMm2PerSec2,
      report.projectionKineticEnergyChangeKgMm2PerSec2,
      report.projectionPotentialEnergyChangeKgMm2PerSec2,
    ] = loadLedger;
    report.projectionIterationEnergyAddedKgMm2PerSec2 = iterationProjectionEnergy;
    report.projectionAcceptedEnergyAddedKgMm2PerSec2 = acceptedProjectionEnergy;
    report.positionProjectionPositiveEnergyKgMm2PerSec2 = positionPositive;
    report.postPositionImpulseEnergyChangeKgMm2PerSec2 = postPositionImpulse;
    report.maximumCorrectionMm = Math.max(report.maximumCorrectionMm, correction);
    report.totalCorrectionMm += correction;
    report.projectionIterations += projectionIterations;
    report.maximumContactCandidates = Math.max(report.maximumContactCandidates, maximumCandidates);
    for (const [i, count] of impulses.entries()) {
      report.contactPairs[i].impulses += count;
      report.contactPairs[i].acceptedMaterialChecks++;
      report.contactPairs[i].certifiedTrajectorySegments++;
      report.contactImpulses += count;
    }
    report.acceptedMaterialChecks++;
    report.certifiedTrajectorySegments++;
    report.simulatedSeconds = nextTime;
    report.steps++;
    const sample = {
      timeSec: nextTime,
      angleDeltaRad: [...angles],
      angularVelocityRadPerSec: [...velocities],
      motorTorqueNmm: torque / 1000,
      correctionMm: correction,
      contactCount: near.reduce(
        (sum, query) => sum + query.contacts.filter((contact) => contact.gap <= skin * 1.001).length,
        0,
      ),
    };
    options.onStep?.(sample);
    if (cancelled()) {
      break;
    }
    yield sample;
  }
  cancelled();
  report.inputTurns = angles[input] / TAU;
  report.finalKineticEnergyKgMm2PerSec2 = kineticEnergy(velocities);
  report.finalPotentialEnergyKgMm2PerSec2 = potentialEnergy(angles);
  report.finalEffectiveInertiaKgMm2 = dofs(angles).map((dof) => dof.inertia);
  report.energyBalanceResidualKgMm2PerSec2 =
    report.finalKineticEnergyKgMm2PerSec2 -
    report.initialKineticEnergyKgMm2PerSec2 -
    report.motorKickEnergyInputKgMm2PerSec2 -
    report.impulseEnergyChangeKgMm2PerSec2 -
    report.projectionKineticEnergyChangeKgMm2PerSec2 -
    report.gravityKickEnergyKgMm2PerSec2 -
    report.constraintBiasKickEnergyKgMm2PerSec2 -
    report.inertiaGeometryEnergyChangeKgMm2PerSec2;
  const scale = Math.max(
    report.initialKineticEnergyKgMm2PerSec2,
    Math.abs(report.motorKickEnergyInputKgMm2PerSec2),
    Math.abs(report.motorDisplacementWorkKgMm2PerSec2),
    Math.abs(report.gravityKickEnergyKgMm2PerSec2),
    Math.abs(report.gravityDisplacementWorkKgMm2PerSec2),
    Math.abs(report.finalPotentialEnergyKgMm2PerSec2 - report.initialPotentialEnergyKgMm2PerSec2),
    Number.MIN_VALUE,
  );
  report.relativeWorkDiscrepancy =
    Math.abs(report.motorKickEnergyInputKgMm2PerSec2 - report.motorDisplacementWorkKgMm2PerSec2) / scale;
  report.relativeProjectionEnergyAdded = report.projectionEnergyAddedKgMm2PerSec2 / scale;
  report.relativeIterationProjectionEnergyAdded = report.projectionIterationEnergyAddedKgMm2PerSec2 / scale;
  report.relativeAcceptedProjectionEnergyAdded = report.projectionAcceptedEnergyAddedKgMm2PerSec2 / scale;
  report.relativeGravityWorkDiscrepancy =
    Math.abs(report.gravityKickEnergyKgMm2PerSec2 - report.gravityDisplacementWorkKgMm2PerSec2) / scale;
  report.relativeConstraintEnergyResidual =
    Math.abs(report.constraintBiasKickEnergyKgMm2PerSec2 + report.inertiaGeometryEnergyChangeKgMm2PerSec2) /
    scale;
  report.physicalEnergyResidualKgMm2PerSec2 =
    report.finalKineticEnergyKgMm2PerSec2 +
    report.finalPotentialEnergyKgMm2PerSec2 -
    report.initialKineticEnergyKgMm2PerSec2 -
    report.initialPotentialEnergyKgMm2PerSec2 -
    report.motorDisplacementWorkKgMm2PerSec2 -
    report.impulseEnergyChangeKgMm2PerSec2 -
    report.projectionEnergyChangeKgMm2PerSec2;
  report.relativePhysicalEnergyResidual = Math.abs(report.physicalEnergyResidualKgMm2PerSec2) / scale;
  [
    scale,
    report.energyBalanceResidualKgMm2PerSec2,
    report.relativeWorkDiscrepancy,
    report.relativeProjectionEnergyAdded,
    report.inputTurns,
    report.relativeGravityWorkDiscrepancy,
    report.relativeConstraintEnergyResidual,
    report.physicalEnergyResidualKgMm2PerSec2,
    report.relativePhysicalEnergyResidual,
    report.relativeIterationProjectionEnergyAdded,
    report.relativeAcceptedProjectionEnergyAdded,
  ].forEach((value) => finite(value, 'Train energy audit'));
  if (!report.problem) {
    report.trajectoryCertification = 'complete';
    if (Math.abs(report.energyBalanceResidualKgMm2PerSec2) > scale * 1e-9) {
      fail('ENERGY_LEDGER_INCONSISTENT', 'Multi-rotor discrete energy accounts do not balance.');
    } else if (report.relativeWorkDiscrepancy > workBudget) {
      fail('MOTOR_WORK_DISCREPANCY', 'Train motor force-work discrepancy exceeded its explicit budget.');
    } else if (report.relativeGravityWorkDiscrepancy > workBudget) {
      fail('GRAVITY_WORK_DISCREPANCY', 'Gravity force-work discrepancy exceeded its explicit budget.');
    } else if (report.relativeConstraintEnergyResidual > workBudget) {
      fail(
        'CONSTRAINT_ENERGY_RESIDUAL',
        'Linked-load inertial constraints did not conserve energy within the explicit fixed-step budget.',
      );
    } else if (report.relativePhysicalEnergyResidual > workBudget) {
      fail(
        'PHYSICAL_ENERGY_RESIDUAL',
        'Total kinetic/potential force-work residual exceeded the explicit run budget.',
      );
    } else if (report.relativeProjectionEnergyAdded > projectionBudget) {
      fail('PROJECTION_ENERGY_GAIN', 'Numerical train projection added excessive energy.');
    } else if (report.impulseEnergyChangeKgMm2PerSec2 > scale * 1e-10) {
      fail('NORMAL_IMPULSE_ENERGY_GAIN', 'Train normal impulses unexpectedly created energy.');
    } else if (
      (motor.targetAngularVelocityRadPerSec === 0
        ? Math.abs(report.inputTurns)
        : Math.sign(motor.targetAngularVelocityRadPerSec) * report.inputTurns) +
        1e-12 <
      requiredTurns
    ) {
      fail(
        'INPUT_CYCLE_UNFINISHED',
        'The actual input did not complete the requested rotations in the selected drive direction within the simulated duration.',
      );
    } else {
      report.status = 'passed';
    }
  }
  report.elapsedMs = performance.now() - started;
  return report;
}

export interface PlanarTrainBatch {
  done: boolean;
  consumedTicks: number;
  sample: PlanarTrainSample | null;
  report?: PlanarTrainPhysicsReport;
}
export interface PlanarTrainStepper {
  advance(maximumAcceptedTicks?: number): PlanarTrainBatch;
}
/** Pausing between batches preserves the exact tick state/integrator. It never
 * rephases geometry, resets velocities or retries with a different precision. */
export function createPlanarTrainStepper(options: PlanarTrainOptions): PlanarTrainStepper {
  const engine = planarTrainDynamics(options);
  let final: PlanarTrainPhysicsReport | undefined;
  let runtimeFailure: unknown;
  return {
    advance(maximumAcceptedTicks = 200) {
      if (runtimeFailure) {
        throw runtimeFailure;
      }
      if (!Number.isSafeInteger(maximumAcceptedTicks) || maximumAcceptedTicks < 1) {
        throw new Error('A physics batch needs a positive integer tick budget.');
      }
      if (final) {
        return { done: true, consumedTicks: 0, sample: null, report: final };
      }
      let sample: PlanarTrainSample | null = null;
      let consumedTicks = 0;
      for (let i = 0; i < maximumAcceptedTicks; i++) {
        let next: IteratorResult<PlanarTrainSample, PlanarTrainPhysicsReport>;
        try {
          next = engine.next();
        } catch (error) {
          runtimeFailure = error;
          throw error;
        }
        if (next.done) {
          final = next.value;
          return { done: true, consumedTicks, sample, report: final };
        }
        sample = next.value;
        consumedTicks++;
      }
      return { done: false, consumedTicks, sample };
    },
  };
}
export function runPlanarTrainPhysics(options: PlanarTrainOptions): PlanarTrainPhysicsReport {
  const engine = createPlanarTrainStepper(options);
  for (;;) {
    const batch = engine.advance(200);
    if (batch.done) {
      return batch.report!;
    }
  }
}
export async function runPlanarTrainPhysicsAsync(
  options: PlanarTrainOptions,
): Promise<PlanarTrainPhysicsReport> {
  const engine = createPlanarTrainStepper(options);
  for (;;) {
    const batch = engine.advance(200);
    if (batch.done) {
      return batch.report!;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

export interface MechanismTrainPreparation {
  status: 'ready' | 'failed' | 'incomplete';
  construction: MechanismConstructionReport;
  rotors: PlanarRotorInput[];
  motor: PlanarMotorInput | null;
  unsupportedBodyIds: string[];
  scope: string;
  reason?: string;
  loads: PlanarSliderCrankLoad[];
  gravityAccelerationMmPerSec2: Vec2;
  loadGeometryEvidence?: MechanismMotionInspection;
  frameEnvelopeEvidence?: FrameEnvelopeReport;
}
/** Actual project adapter. Ready means this restricted train backend can cover
 * every moving body, not that gravity, loaded contact or free support passed. */
export async function prepareMechanismTrainPhysics(
  project: Project,
  mechanismId: string,
  options: { includeSliderCrankLoads?: boolean } = {},
): Promise<MechanismTrainPreparation> {
  const construction = await inspectMechanismConstruction(project, mechanismId);
  const result: MechanismTrainPreparation = {
    status: construction.status === 'failed' ? 'failed' : 'incomplete',
    construction,
    rotors: [],
    motor: null,
    unsupportedBodyIds: [],
    loads: [],
    gravityAccelerationMmPerSec2: [0, 0],
    scope:
      'Only fixed-axis glued rotor trains. Every moving body must be represented. Rod/slider mass and pin-joint force coupling cannot be omitted and called full-mechanism physics. Bearing fixation assumes an externally supported frame; a separate free-world frame-stability proof is required.',
  };
  if (construction.status !== 'passed') {
    result.reason = 'Actual construction geometry has not passed.';
    return result;
  }
  const data = project.mechanics!;
  const mechanism = data.mechanisms.find((item) => item.id === mechanismId)!;
  const shafts = data.shafts.filter((shaft) => mechanism.shaftIds.includes(shaft.id));
  const drive = data.drives.filter((drive) => mechanism.driveIds.includes(drive.id));
  if (drive.length !== 1) {
    result.reason = 'The train backend requires one explicitly bounded input drive.';
    return result;
  }
  if (
    data.motionJoints.some(
      (joint) =>
        mechanism.motionJointIds.includes(joint.id) && joint.type === 'revolute' && joint.limitsRad !== null,
    )
  ) {
    result.reason = 'Loaded angular-stop reaction forces for finite revolute limits are not yet represented.';
    return result;
  }
  const frame = getShaftWorldFrame(project, drive[0].shaftId);
  const z = new THREE.Vector3(...frame.axisUnit);
  const x = new THREE.Vector3(...frame.zeroDirectionUnit);
  const y = z.clone().cross(x);
  const coordinates = (p: Vec3): Vec3 => {
    const q = new THREE.Vector3(...p).sub(new THREE.Vector3(...frame.originMm));
    return [q.dot(x), q.dot(y), q.dot(z)];
  };
  result.gravityAccelerationMmPerSec2 = [
    new THREE.Vector3(0, -9810, 0).dot(x),
    new THREE.Vector3(0, -9810, 0).dot(y),
  ];
  const planePart = (part: Part): Part => {
    const q = partQuaternion(part);
    const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    if (normal.clone().cross(z).length() > 1e-12) {
      throw new Error('A linked-load board is outside the supported common bearing plane.');
    }
    const u = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const sign = normal.dot(z) < 0 ? -1 : 1;
    const ring = (points: Vec2[]) => points.map(([a, b]): Vec2 => [a, b * sign]);
    return {
      ...part,
      outline: ring(part.outline),
      holes: part.holes.map(ring),
      position: coordinates(part.position),
      rotation: [0, 0, (Math.atan2(u.dot(y), u.dot(x)) * 180) / Math.PI],
    };
  };
  const represented = new Set<string>();
  for (const shaft of shafts) {
    const world = getShaftWorldFrame(project, shaft);
    const axis = new THREE.Vector3(...world.axisUnit);
    if (axis.clone().cross(z).length() > 1e-12) {
      result.reason = 'Nonparallel bearing axes are outside the planar train backend.';
      return result;
    }
    if (represented.has(shaft.bodyId)) {
      const first = result.rotors.find((rotor) => rotor.id === shaft.bodyId)!;
      const origin = coordinates(world.originMm);
      if (Math.hypot(origin[0] - first.axisWorldMm[0], origin[1] - first.axisWorldMm[1]) > 1e-8) {
        result.reason = 'One actual rigid body declares conflicting noncoaxial bearing axes.';
        return result;
      }
      continue;
    }
    const body = data.bodies.find((body) => body.id === shaft.bodyId)!;
    if (
      body.partIds.some((id) => {
        const part = project.parts.find((part) => part.id === id)!;
        return new THREE.Vector3(0, 0, 1).applyQuaternion(partQuaternion(part)).cross(z).length() > 1e-12;
      })
    ) {
      result.reason = 'A rotor member board is outside the parallel bearing-plane backend.';
      return result;
    }
    const parts = body.partIds.map((id) => planePart(project.parts.find((part) => part.id === id)!));
    const origin = coordinates(world.originMm);
    result.rotors.push({
      id: body.id,
      parts,
      axisWorldMm: [origin[0], origin[1]],
      densityKgM3: project.physics?.densityKgM3 ?? 700,
    });
    represented.add(body.id);
  }
  result.unsupportedBodyIds = mechanism.bodyIds.filter(
    (id) => !mechanism.frameBodyIds.includes(id) && !represented.has(id),
  );
  const inputShaft = shafts.find((shaft) => shaft.id === drive[0].shaftId)!;
  result.motor = {
    rotorId: inputShaft.bodyId,
    targetAngularVelocityRadPerSec: drive[0].angularVelocityRadPerSec,
    velocityGainPerSec: getDriveVelocityGainPerSec(drive[0]),
    torqueLimitNmm: drive[0].torqueLimitNmm,
  };
  const basisQuaternion = new THREE.Quaternion()
    .setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z))
    .invert();
  const frameIds = data.bodies
    .filter((body) => mechanism.frameBodyIds.includes(body.id))
    .flatMap((body) => body.partIds);
  const frameParts = frameIds.map((id) => {
    const part = project.parts.find((part) => part.id === id)!;
    const q = basisQuaternion.clone().multiply(partQuaternion(part));
    const euler = new THREE.Euler().setFromQuaternion(q);
    return {
      ...part,
      position: coordinates(part.position),
      rotation: [euler.x, euler.y, euler.z].map(THREE.MathUtils.radToDeg) as Vec3,
    };
  });
  result.frameEnvelopeEvidence = inspectFixedAxisFrameEnvelopes(result.rotors, frameParts);
  if (result.frameEnvelopeEvidence.status !== 'passed') {
    result.reason =
      'Independent full-angle real rotor/frame geometry envelope is unresolved; correlated ideal tooth motion is not a substitute.';
    return result;
  }
  if (options.includeSliderCrankLoads) {
    const links = data.sliderCranks.filter((link) => mechanism.sliderCrankIds.includes(link.id));
    const body = (id: string) => data.bodies.find((body) => body.id === id)!;
    const ref = (id: string) => project.parts.find((part) => part.id === body(id).referencePartId)!;
    const anchor = (jointId: string, bodyId: string) => {
      const joint = data.motionJoints.find((joint) => joint.id === jointId)!;
      const p = coordinates(
        localToWorld(ref(bodyId), joint.bodyAId === bodyId ? joint.anchorAmm : joint.anchorBmm),
      );
      return [p[0], p[1]] as Vec2;
    };
    try {
      for (const link of links) {
        const shaft = shafts.find((shaft) => shaft.id === link.crankShaftId)!;
        const origin = coordinates(getShaftWorldFrame(project, shaft).originMm);
        const center: Vec2 = [origin[0], origin[1]];
        if (represented.has(link.rodBodyId) || represented.has(link.sliderBodyId)) {
          throw new Error('A load body was already assigned another actual motion/mass term.');
        }
        const guide = data.motionJoints.find((joint) => joint.id === link.sliderGuideJointId)!;
        if (guide.type !== 'prismatic') {
          throw new Error('The real linked slider has no prismatic guide.');
        }
        const worldU = new THREE.Vector3(...guide.axisAUnit).applyQuaternion(
          partQuaternion(ref(guide.bodyAId)),
        );
        const u: Vec2 = [worldU.dot(x), worldU.dot(y)];
        const v: Vec2 = [-u[1], u[0]];
        const crankPin = anchor(link.crankPinJointId, shaft.bodyId);
        const sliderPin = anchor(link.sliderPinJointId, link.sliderBodyId);
        const offset = sub(crankPin, center);
        const load: PlanarSliderCrankLoad = {
          id: link.id,
          rotorId: shaft.bodyId,
          crankRadiusMm: link.crankRadiusMm,
          rodLengthMm: link.rodLengthMm,
          offsetMm: link.offsetMm,
          branch: link.branch,
          initialCrankAngleRad: Math.atan2(
            offset[0] * v[0] + offset[1] * v[1],
            offset[0] * u[0] + offset[1] * u[1],
          ),
          crankCenterWorldMm: center,
          guideAxisWorldUnit: u,
          initialCrankPinWorldMm: crankPin,
          initialSliderPinWorldMm: sliderPin,
          rodParts: body(link.rodBodyId).partIds.map((id) =>
            planePart(project.parts.find((part) => part.id === id)!),
          ),
          sliderParts: body(link.sliderBodyId).partIds.map((id) =>
            planePart(project.parts.find((part) => part.id === id)!),
          ),
          densityKgM3: project.physics?.densityKgM3 ?? 700,
        };
        prepareLoad(load);
        // Until spatial load-boundary sweeps exist, independent train rotors must
        // have provably disjoint invariant layers from these translating boards.
        for (const rotor of result.rotors.filter((rotor) => rotor.id !== load.rotorId)) {
          for (const plate of rotor.parts) {
            for (const linked of [...load.rodParts, ...load.sliderParts]) {
              if (
                Math.min(plate.position[2] + plate.thickness / 2, linked.position[2] + linked.thickness / 2) >
                Math.max(plate.position[2] - plate.thickness / 2, linked.position[2] - linked.thickness / 2) +
                  EPS
              ) {
                throw new Error(
                  'A linked-load body shares material layers with an independently rotating train body; its arbitrary relative trajectory is not yet certified.',
                );
              }
            }
          }
        }
        result.loads.push(load);
        represented.add(link.rodBodyId);
        represented.add(link.sliderBodyId);
      }
      result.loadGeometryEvidence = await inspectMechanismMotion(project, mechanismId);
      if (result.loadGeometryEvidence.status !== 'passed') {
        result.reason = 'Complete real linked-load material trajectory was not certified.';
        result.status = result.loadGeometryEvidence.status === 'failed' ? 'failed' : 'incomplete';
        return result;
      }
    } catch (error) {
      result.reason = (error as Error).message;
      return result;
    }
    result.unsupportedBodyIds = mechanism.bodyIds.filter(
      (id) => !mechanism.frameBodyIds.includes(id) && !represented.has(id),
    );
    result.scope =
      'All real moving boards represented in independent fixed-axis rotor contact plus exact ideal real-pin slider/rod constrained mass and gravity. Complete actual loaded-body geometry is separately certified; independent other rotors have invariant separated layers. Fixed ideal bearing/guide/pin constraints and supported frame are explicit; no free-world support, wood/glue strength or friction calibration claim.';
  }
  if (
    !result.unsupportedBodyIds.length &&
    (!mechanism.sliderCrankIds.length || options.includeSliderCrankLoads) &&
    result.rotors.length >= 2
  ) {
    result.status = 'ready';
  } else {
    result.reason =
      'Full mechanism loaded dynamics are incomplete: translating rod/slider or other moving bodies and their pin-joint forces are not represented.';
  }
  return result;
}

export interface MechanismLoadedDynamicsOptions {
  direction?: 'forward' | 'reverse' | 'both';
  durationSec?: number;
  minimumInputTurns?: number;
  stepSec?: number;
  signal?: AbortSignal;
  onProgress?: (ratio: number, message: string) => void;
}
export interface MechanismLoadedDynamicsReport {
  projectId: string;
  revision: number;
  mechanismId: string;
  status: 'passed' | 'failed' | 'incomplete' | 'cancelled';
  model: 'ideal-supported-board-mechanism-boundary-contact';
  sourcePartIds: string[];
  supportedFramePartIds: string[];
  unsupportedBodyIds: string[];
  directions: { direction: 'forward' | 'reverse'; physical: PlanarTrainPhysicsReport }[];
  preparation: MechanismTrainPreparation | null;
  elapsedMs: number;
  reason?: string;
  freeWorldFrameSupport: 'not-validated';
  materialStrength: 'not-validated';
  scope: string;
}
/** High-level gate for an actual immutable project snapshot. A passed result is
 * supported-frame IDEAL pin/bearing load dynamics, never a production/free-world
 * or material-strength certificate. There is no automatic precision retry. */
export async function inspectMechanismLoadedDynamics(
  project: Project,
  mechanismId: string,
  options: MechanismLoadedDynamicsOptions = {},
): Promise<MechanismLoadedDynamicsReport> {
  const started = performance.now();
  const report: MechanismLoadedDynamicsReport = {
    projectId: project.id,
    revision: project.revision,
    mechanismId,
    status: 'incomplete',
    model: 'ideal-supported-board-mechanism-boundary-contact',
    sourcePartIds: [],
    supportedFramePartIds: [],
    unsupportedBodyIds: [],
    directions: [],
    preparation: null,
    elapsedMs: 0,
    freeWorldFrameSupport: 'not-validated',
    materialStrength: 'not-validated',
    scope:
      'Selected real board mechanism with true profile mass/centroids, uniform gravity, coupled rod/slider inertia and independently rotating true-boundary tooth contact. Ideal supported frame, centred ideal real-pin/bearing/guide constraints and zero friction are explicit assumptions; physical bearing clearances, strength and free-world frame stability need separate checks. Construction, independent full rotor/frame envelopes and complete linked-load geometry must pass first. No tooth ratio drives output motion.',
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
    report.reason = 'Loaded mechanism inspection was cancelled; missing coverage cannot pass.';
    return true;
  };
  try {
    const mechanism = project.mechanics?.mechanisms.find((mechanism) => mechanism.id === mechanismId);
    if (mechanism) {
      report.sourcePartIds = project
        .mechanics!.bodies.filter((body) => mechanism.bodyIds.includes(body.id))
        .flatMap((body) => body.partIds);
      report.supportedFramePartIds = project
        .mechanics!.bodies.filter((body) => mechanism.frameBodyIds.includes(body.id))
        .flatMap((body) => body.partIds);
    }
    if (cancelled()) {
      return finish();
    }
    if (!['forward', 'reverse', 'both'].includes(options.direction ?? 'both')) {
      throw new Error('Loaded inspection direction is invalid.');
    }
    options.onProgress?.(0, '验证实际胶接、轴孔、止推与滑轨');
    const preparation = await prepareMechanismTrainPhysics(project, mechanismId, {
      includeSliderCrankLoads: true,
    });
    report.preparation = preparation;
    report.unsupportedBodyIds = [...preparation.unsupportedBodyIds];
    if (cancelled()) {
      return finish();
    }
    if (project.id !== report.projectId || project.revision !== report.revision) {
      report.reason = 'Project snapshot changed during preparation.';
      return finish();
    }
    if (preparation.status !== 'ready') {
      report.status = preparation.status === 'failed' ? 'failed' : 'incomplete';
      report.reason = preparation.reason;
      return finish();
    }
    const turns =
      options.minimumInputTurns ??
      (options.durationSec !== undefined
        ? 0
        : Number(preparation.loadGeometryEvidence?.inputTurnsPerCycle ?? 1));
    const speed = Math.abs(preparation.motor!.targetAngularVelocityRadPerSec);
    const duration = options.durationSec ?? (speed > 0 ? (turns * TAU) / speed + 0.5 : NaN);
    if (!Number.isFinite(turns) || turns < 0 || !Number.isFinite(duration) || duration <= 0) {
      report.reason = 'An explicit finite duration and coverage are required for the selected input.';
      return finish();
    }
    const directions: ('forward' | 'reverse')[] =
      options.direction === 'forward'
        ? ['forward']
        : options.direction === 'reverse'
          ? ['reverse']
          : ['forward', 'reverse'];
    for (const [index, direction] of directions.entries()) {
      let lastProgressAt = -Infinity;
      const physical = await runPlanarTrainPhysicsAsync({
        rotors: preparation.rotors,
        loads: preparation.loads,
        gravityAccelerationMmPerSec2: preparation.gravityAccelerationMmPerSec2,
        motor: {
          ...preparation.motor!,
          targetAngularVelocityRadPerSec: (direction === 'forward' ? 1 : -1) * speed,
        },
        durationSec: duration,
        minimumInputTurns: turns,
        stepSec: options.stepSec,
        signal: options.signal,
        onStep: (sample) => {
          const now = performance.now();
          if (sample.timeSec !== duration && now - lastProgressAt < 50) {
            return;
          }
          lastProgressAt = now;
          options.onProgress?.(
            0.2 + (0.8 * (index + sample.timeSec / duration)) / directions.length,
            `${direction} 受载 ${sample.timeSec.toFixed(2)}/${duration.toFixed(2)} s`,
          );
        },
      });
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
    if (project.id !== report.projectId || project.revision !== report.revision) {
      report.reason = 'Project snapshot changed during loaded dynamics.';
      return finish();
    }
    report.status = 'passed';
    options.onProgress?.(1, '理想固定机架受载动力学区间已验证');
    if (cancelled()) {
      return finish();
    }
    return finish();
  } catch (error) {
    report.status = options.signal?.aborted ? 'cancelled' : 'incomplete';
    report.reason = (error as Error).message;
    return finish();
  }
}
