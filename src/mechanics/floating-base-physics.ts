import { compileGroundContactKkt } from './floating-ground-kkt';
import { closeHomogeneousContactRows } from './floating-nullspace';
import { createPreciseSum } from './floating-precise-sums';
import {
  addTrajectoryWork,
  assessFloatingTrajectoryEnergy,
  emptyTrajectoryWork,
  trajectoryWorkSummary,
} from './floating-energy';
import {
  evaluateFloatingContactContinuation,
  floatingContactEdges,
  type FloatingContactWitness,
} from './floating-contact-continuation';
import type { Part, Project, Vec2, Vec3 } from '../core/types';
import * as THREE from 'three';
import { localToWorld, normalizeProfile, partQuaternion } from '../core/geometry';
import { planarBoundaryGeometry, planarPartMassProperties, type PlanarWorldShape } from './planar-contact';
import type { PlanarMotorInput, PlanarRotorInput } from './planar-contact';
import { getShaftWorldFrame } from './inspection';
import {
  prepareMechanismTrainPhysics,
  type MechanismTrainPreparation,
  type PlanarSliderCrankLoad,
} from './planar-train-physics';
import { solveLocalCoulomb } from './floating-friction';
import { isG2PhysicalPreparationCurrent, type G2PhysicalPreparation } from './g2-physical-preparation';
import {
  isFourBarPhysicalPreparationCurrent,
  type FourBarPhysicalPreparation,
} from './g2-fourbar-physical-preparation';
import type {
  PreparedFloatingMechanism,
  PreparedFourBarFloatingMechanism,
  FloatingPinClosureContract,
} from './floating-system-types';
export type { PreparedFloatingMechanism, PreparedFourBarFloatingMechanism } from './floating-system-types';

export type SpatialTensor = number[][];
export type UnitQuaternion = [number, number, number, number];
export type FloatingDriveReaction = 'frame' | 'external-world';
export interface SpatialBoardMass {
  partIds: string[];
  massKg: number;
  centerMm: Vec3;
  inertiaAtCenterKgMm2: SpatialTensor;
}
/** Mass/pose derivative of a real rigid board body in the moving base frame.
 * These data are internal solver inputs, not an independent construction proof.
 * q derivatives never contain ideal gear ratios. */
export interface FloatingBodyKinematics {
  id: string;
  partIds: string[];
  massKg: number;
  centerFrameMm: Vec3;
  /** Required by geometry mapping; optional only for standalone mass helpers. */
  rotationDeltaFrame?: UnitQuaternion;
  inertiaAtCenterFrameKgMm2: SpatialTensor;
  linearJacobianFrameMmPerRad: Vec3[];
  linearJacobianDerivativeFrameMmPerRad2: Vec3[][];
  angularJacobianFramePerRad: Vec3[];
  angularJacobianDerivativeFramePerRad2: Vec3[][];
}
export interface FloatingMassSystem {
  /** First three entries kg mm/s^2; remaining entries kg mm^2/s^2. */
  matrix: number[][];
  biasForce: number[];
  gravityForce: number[];
  kineticEnergyKgMm2PerSec2: number;
  linearMomentumKgMmPerSec: Vec3;
  angularMomentumAboutBaseKgMm2PerSec: Vec3;
  coordinateCount: number;
  bodyPartIds: string[][];
}
const finite = (value: number, label: string) => {
  if (!Number.isFinite(value)) {
    throw new Error(`${label} must be finite.`);
  }
};
function vec(value: readonly number[], n: number, label: string) {
  if (!Array.isArray(value) || value.length !== n || !value.every(Number.isFinite)) {
    throw new Error(`${label} needs ${n} finite coordinates.`);
  }
}
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: readonly number[], b: readonly number[]) =>
  a.reduce((sum, value, i) => sum + value * b[i], 0);
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const zeros = (n: number) => Array.from({ length: n }, () => Array<number>(n).fill(0));
const mv = (a: SpatialTensor, x: Vec3): Vec3 => a.map((row) => dot(row, x)) as Vec3;
function tensor(a: SpatialTensor, label: string) {
  if (
    !Array.isArray(a) ||
    a.length !== 3 ||
    a.some((row) => !Array.isArray(row) || row.length !== 3 || !row.every(Number.isFinite))
  ) {
    throw new Error(`${label} needs a finite 3x3 tensor.`);
  }
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < i; j++) {
      if (Math.abs(a[i][j] - a[j][i]) > 1e-12 * Math.max(1, Math.abs(a[i][j]), Math.abs(a[j][i]))) {
        throw new Error(`${label} must be symmetric.`);
      }
    }
  }
  solveFloatingMass(a, [0, 0, 0]);
}
function rotation(q: UnitQuaternion): SpatialTensor {
  vec(q, 4, 'Base rotation');
  if (Math.abs(Math.hypot(...q) - 1) > 1e-12) {
    throw new Error('Base rotation must be an explicit unit quaternion.');
  }
  const quaternion = new THREE.Quaternion(...q);
  const columns = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ].map((v) => new THREE.Vector3(...v).applyQuaternion(quaternion).toArray());
  return Array.from({ length: 3 }, (_, i) => columns.map((column) => column[i]));
}
function rotateTensor(r: SpatialTensor, inertia: SpatialTensor): SpatialTensor {
  return r.map((row) =>
    r.map((other) =>
      row.reduce(
        (sum, value, i) => sum + value * inertia[i].reduce((inner, entry, j) => inner + entry * other[j], 0),
        0,
      ),
    ),
  );
}

/** Exact extruded profile moments, with every real hole removed and every
 * actual board orientation retained. No round cylinder replaces the BOM. */
export function spatialBoardMass(parts: readonly Part[], densityKgM3 = 700): SpatialBoardMass {
  finite(densityKgM3, 'Board density');
  if (
    densityKgM3 <= 0 ||
    !parts.length ||
    parts.some((part) => typeof part.id !== 'string' || !part.id) ||
    new Set(parts.map((part) => part.id)).size !== parts.length
  ) {
    throw new Error('Spatial mass needs unique actual boards and a positive declared density.');
  }
  const members = parts.map((part) => {
    vec(part.position, 3, 'Board position');
    vec(part.rotation, 3, 'Board rotation');
    const profile = normalizeProfile(part);
    const mass = planarPartMassProperties(part, [0, 0], densityKgM3);
    let twiceArea = 0;
    let firstX = 0;
    let firstY = 0;
    let xx = 0;
    let yy = 0;
    let xy = 0;
    for (const ring of [profile.outline, ...profile.holes]) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        const wedge = a[0] * b[1] - a[1] * b[0];
        twiceArea += wedge;
        firstX += (a[0] + b[0]) * wedge;
        firstY += (a[1] + b[1]) * wedge;
        xx += (wedge * (a[0] ** 2 + a[0] * b[0] + b[0] ** 2)) / 12;
        yy += (wedge * (a[1] ** 2 + a[1] * b[1] + b[1] ** 2)) / 12;
        xy += (wedge * (2 * a[0] * a[1] + a[0] * b[1] + b[0] * a[1] + 2 * b[0] * b[1])) / 24;
      }
    }
    const area = twiceArea / 2;
    const cx = firstX / (3 * twiceArea);
    const cy = firstY / (3 * twiceArea);
    if (Math.abs(area - mass.areaMm2) > mass.areaMm2 * 1e-10) {
      throw new Error('Actual oriented hole moments disagree with material area.');
    }
    const vx = xx / area - cx ** 2;
    const vy = yy / area - cy ** 2;
    const covariance = xy / area - cx * cy;
    const vz = part.thickness ** 2 / 12;
    const local = [
      [mass.massKg * (vy + vz), -mass.massKg * covariance, 0],
      [-mass.massKg * covariance, mass.massKg * (vx + vz), 0],
      [0, 0, mass.massKg * (vx + vy)],
    ];
    tensor(local, 'Actual board inertia');
    const quaternion = partQuaternion(part);
    const r = rotation(quaternion.toArray() as UnitQuaternion);
    const center = add(part.position, mv(r, [cx, cy, 0]));
    vec(center, 3, 'Derived board centroid');
    return { massKg: mass.massKg, center, inertia: rotateTensor(r, local) };
  });
  const massKg = members.reduce((sum, member) => sum + member.massKg, 0);
  const center: Vec3 = [0, 0, 0];
  for (const member of members) {
    for (let i = 0; i < 3; i++) {
      center[i] += (member.massKg * member.center[i]) / massKg;
    }
  }
  const inertia = zeros(3);
  for (const member of members) {
    const delta = sub(member.center, center);
    const length2 = dot(delta, delta);
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        inertia[i][j] +=
          member.inertia[i][j] + member.massKg * ((i === j ? length2 : 0) - delta[i] * delta[j]);
      }
    }
  }
  finite(massKg, 'Total board mass');
  vec(center, 3, 'Composite board centroid');
  tensor(inertia, 'Composite board inertia');
  return { partIds: parts.map((part) => part.id), massKg, centerMm: center, inertiaAtCenterKgMm2: inertia };
}

/** Diagonally scaled Cholesky. Mixed translation/rotation units are retained;
 * ill-conditioned/singular mass matrices are rejected rather than patched. */
export function solveFloatingMass(matrix: readonly number[][], rhs: readonly number[]): number[] {
  const n = matrix.length;
  if (!n || matrix.some((row) => !Array.isArray(row) || row.length !== n || !row.every(Number.isFinite))) {
    throw new Error('Generalized mass matrix must be finite and square.');
  }
  vec(rhs, n, 'Generalized right-hand side');
  const diagonal = matrix.map((row, i) => {
    if (!(row[i] > 0)) {
      throw new Error('Generalized mass must be positive definite.');
    }
    return Math.sqrt(row[i]);
  });
  const l = zeros(n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      if (
        Math.abs(matrix[i][j] - matrix[j][i]) >
        1e-12 * Math.max(Math.abs(matrix[i][j]), Math.abs(matrix[j][i]), diagonal[i] * diagonal[j])
      ) {
        throw new Error('Generalized mass must be symmetric.');
      }
      let value = matrix[i][j] / diagonal[i] / diagonal[j];
      for (let k = 0; k < j; k++) {
        value -= l[i][k] * l[j][k];
      }
      if (i === j) {
        if (!(value > Number.EPSILON * 64 * n)) {
          throw new Error(
            'Generalized mass is singular or outside the declared numerical conditioning range.',
          );
        }
        l[i][j] = Math.sqrt(value);
      } else {
        l[i][j] = value / l[j][j];
      }
    }
  }
  const y = Array<number>(n).fill(0);
  const x = Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let value = rhs[i] / diagonal[i];
    for (let j = 0; j < i; j++) {
      value -= l[i][j] * y[j];
    }
    y[i] = value / l[i][i];
  }
  for (let i = n - 1; i >= 0; i--) {
    let value = y[i];
    for (let j = i + 1; j < n; j++) {
      value -= l[j][i] * x[j];
    }
    x[i] = value / l[i][i];
  }
  x.forEach((_, i) => {
    x[i] /= diagonal[i];
    finite(x[i], 'Solved generalized velocity/acceleration');
  });
  return x;
}

/** Full moving-base mass and bias: [v_world, omega_world, independent q-dot].
 * Length=mm, inertia=kg mm^2, force=kg mm/s^2, torque=kg mm^2/s^2.
 * Gravity is mm/s^2. N or N mm inputs must therefore be multiplied by 1000.
 * This is a dynamics helper, not yet a ground/contact trajectory pass. */
export function assembleFloatingMass(
  bodies: readonly FloatingBodyKinematics[],
  baseRotation: UnitQuaternion,
  velocity: readonly number[],
  gravityWorldMmPerSec2: Vec3 = [0, -9810, 0],
): FloatingMassSystem {
  if (!bodies.length) {
    throw new Error('A floating machine needs every real rigid board body.');
  }
  const coordinateCount = bodies[0].linearJacobianFrameMmPerRad.length;
  const n = 6 + coordinateCount;
  vec(velocity, n, 'Floating generalized velocity');
  vec(gravityWorldMmPerSec2, 3, 'World gravity');
  const r = rotation(baseRotation);
  const matrix = zeros(n);
  const bias = Array<number>(n).fill(0);
  const gravitySums = Array.from({ length: n }, () => createPreciseSum());
  const momentum: Vec3 = [0, 0, 0];
  const angularMomentum: Vec3 = [0, 0, 0];
  const seen = new Set<string>();
  const bodyIds = new Set<string>();
  let kineticEnergy = 0;
  const baseVelocity = velocity.slice(0, 3) as Vec3;
  const baseOmega = velocity.slice(3, 6) as Vec3;
  const qVelocity = velocity.slice(6);
  for (const body of bodies) {
    if (
      !body.id ||
      bodyIds.has(body.id) ||
      !body.partIds.length ||
      new Set(body.partIds).size !== body.partIds.length ||
      body.partIds.some((id) => !id || seen.has(id))
    ) {
      throw new Error('Real floating bodies and board membership must be unique.');
    }
    bodyIds.add(body.id);
    body.partIds.forEach((id) => seen.add(id));
    finite(body.massKg, 'Body mass');
    if (body.massKg <= 0) {
      throw new Error('Real body mass must be positive.');
    }
    vec(body.centerFrameMm, 3, 'Body centroid');
    tensor(body.inertiaAtCenterFrameKgMm2, 'Body centroid inertia');
    for (const jacobian of [body.linearJacobianFrameMmPerRad, body.angularJacobianFramePerRad]) {
      if (jacobian.length !== coordinateCount) {
        throw new Error('Each actual body must use the same independent coordinate set.');
      }
      jacobian.forEach((value) => vec(value, 3, 'Body Jacobian'));
    }
    for (const derivative of [
      body.linearJacobianDerivativeFrameMmPerRad2,
      body.angularJacobianDerivativeFramePerRad2,
    ]) {
      if (derivative.length !== coordinateCount || derivative.some((row) => row.length !== coordinateCount)) {
        throw new Error('Actual body Jacobian derivatives must be complete.');
      }
      derivative.forEach((row) => row.forEach((value) => vec(value, 3, 'Body Jacobian derivative')));
    }
    const lever = mv(r, body.centerFrameMm);
    const inertia = rotateTensor(r, body.inertiaAtCenterFrameKgMm2);
    const linearRelative: Vec3 = [0, 0, 0];
    const angularRelative: Vec3 = [0, 0, 0];
    const linearRelativeBias: Vec3 = [0, 0, 0];
    const angularRelativeBias: Vec3 = [0, 0, 0];
    const jv: Vec3[] = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
      cross([1, 0, 0], lever),
      cross([0, 1, 0], lever),
      cross([0, 0, 1], lever),
    ];
    const jw: Vec3[] = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
    for (let i = 0; i < coordinateCount; i++) {
      jv.push(mv(r, body.linearJacobianFrameMmPerRad[i]));
      jw.push(mv(r, body.angularJacobianFramePerRad[i]));
      for (let k = 0; k < 3; k++) {
        linearRelative[k] += jv[6 + i][k] * qVelocity[i];
        angularRelative[k] += jw[6 + i][k] * qVelocity[i];
      }
      for (let j = 0; j < coordinateCount; j++) {
        const linear = mv(r, body.linearJacobianDerivativeFrameMmPerRad2[i][j]);
        const angular = mv(r, body.angularJacobianDerivativeFramePerRad2[i][j]);
        for (let k = 0; k < 3; k++) {
          linearRelativeBias[k] += linear[k] * qVelocity[i] * qVelocity[j];
          angularRelativeBias[k] += angular[k] * qVelocity[i] * qVelocity[j];
        }
      }
    }
    const bodyVelocity = add(add(baseVelocity, cross(baseOmega, lever)), linearRelative);
    const bodyOmega = add(baseOmega, angularRelative);
    const linearBias = add(
      add(cross(baseOmega, cross(baseOmega, lever)), scale(cross(baseOmega, linearRelative), 2)),
      linearRelativeBias,
    );
    const angularBias = add(cross(baseOmega, angularRelative), angularRelativeBias);
    const angularBiasTorque = add(mv(inertia, angularBias), cross(bodyOmega, mv(inertia, bodyOmega)));
    for (let i = 0; i < n; i++) {
      bias[i] += body.massKg * dot(jv[i], linearBias) + dot(jw[i], angularBiasTorque);
      // Preserve real near-cancelling body moments through BOTH products and
      // the full sum; ordinary += can lose the residual of a symmetric train.
      for (let axis = 0; axis < 3; axis++) {
        gravitySums[i].addProduct(body.massKg, jv[i][axis], gravityWorldMmPerSec2[axis]);
      }
      for (let j = 0; j < n; j++) {
        matrix[i][j] += body.massKg * dot(jv[i], jv[j]) + dot(jw[i], mv(inertia, jw[j]));
      }
    }
    kineticEnergy +=
      0.5 * body.massKg * dot(bodyVelocity, bodyVelocity) + 0.5 * dot(bodyOmega, mv(inertia, bodyOmega));
    const p = scale(bodyVelocity, body.massKg);
    const h = add(cross(lever, p), mv(inertia, bodyOmega));
    for (let k = 0; k < 3; k++) {
      momentum[k] += p[k];
      angularMomentum[k] += h[k];
    }
  }
  const gravity = gravitySums.map((sum) => sum.value());
  [...bias, ...gravity, kineticEnergy, ...momentum, ...angularMomentum].forEach((value) =>
    finite(value, 'Derived floating mass/force/energy'),
  );
  solveFloatingMass(matrix, Array<number>(n).fill(0));
  return {
    matrix,
    biasForce: bias,
    gravityForce: gravity,
    kineticEnergyKgMm2PerSec2: kineticEnergy,
    linearMomentumKgMmPerSec: momentum,
    angularMomentumAboutBaseKgMm2PerSec: angularMomentum,
    coordinateCount,
    bodyPartIds: bodies.map((body) => [...body.partIds]),
  };
}

/** A single real unilateral normal impulse using the COMPLETE coupled mass.
 * It cannot fix the frame or set any output speed. Simultaneous contact solving
 * and continuous ground/material certificates remain a separate required gate. */
export function floatingNormalImpulse(
  matrix: readonly number[][],
  velocity: readonly number[],
  normalJacobian: readonly number[],
) {
  vec(velocity, matrix.length, 'Floating contact velocity');
  vec(normalJacobian, matrix.length, 'Floating normal Jacobian');
  const inverseNormal = solveFloatingMass(matrix, normalJacobian);
  const inverseMass = dot(normalJacobian, inverseNormal);
  const closingVelocity = dot(normalJacobian, velocity);
  finite(inverseMass, 'Actual contact inverse mass');
  finite(closingVelocity, 'Actual contact closing velocity');
  if (inverseMass <= 0) {
    throw new Error('Actual contact has no independent movable degrees of freedom.');
  }
  const impulse = closingVelocity < 0 ? -closingVelocity / inverseMass : 0;
  const result = velocity.map((value, i) => value + inverseNormal[i] * impulse);
  const energyChange = impulse * closingVelocity + 0.5 * impulse ** 2 * inverseMass;
  [...result, impulse, energyChange].forEach((value) => finite(value, 'Derived floating normal impulse'));
  return {
    velocity: result,
    impulseKgMmPerSec: impulse,
    closingVelocityMmPerSec: closingVelocity,
    kineticEnergyChangeKgMm2PerSec2: energyChange,
  };
}

/** Coupled unilateral normal LCP for one INSTANTANEOUS velocity state. Ground
 * and tooth rows use one full M and one velocity vector. Contact position,
 * Coulomb friction and continuous material/ground trajectories are not claimed.
 * Missing convergence returns incomplete; frame coordinates remain movable. */
export function solveFloatingNormalContacts(
  matrix: readonly number[][],
  velocity: readonly number[],
  jacobians: readonly number[][],
  options: { maximumIterations?: number; velocityToleranceMmPerSec?: number } = {},
) {
  const n = matrix.length;
  const iterations = options.maximumIterations ?? 200;
  const tolerance = options.velocityToleranceMmPerSec ?? 1e-9;
  vec(velocity, n, 'Coupled contact velocity');
  if (
    !jacobians.length ||
    !Number.isSafeInteger(iterations) ||
    iterations < 1 ||
    !Number.isFinite(tolerance) ||
    tolerance <= 0
  ) {
    throw new Error('Coupled normal contacts need real rows and finite explicit solver limits.');
  }
  jacobians.forEach((row) => vec(row, n, 'Actual contact Jacobian'));
  const inverse = jacobians.map((row) => solveFloatingMass(matrix, row));
  const w = jacobians.map((row) => inverse.map((column) => dot(row, column)));
  const b = jacobians.map((row) => dot(row, velocity));
  if (w.some((row, i) => !Number.isFinite(row[i]) || row[i] <= 0)) {
    throw new Error('Actual normal contact has no free movable degrees of freedom.');
  }
  const impulses = jacobians.map(() => 0);
  let usedIterations = 0;
  let converged = false;
  const residual = () => b.map((value, i) => value + dot(w[i], impulses));
  for (; usedIterations < iterations; usedIterations++) {
    for (let i = 0; i < impulses.length; i++) {
      impulses[i] = Math.max(0, impulses[i] - (b[i] + dot(w[i], impulses)) / w[i][i]);
    }
    const velocities = residual();
    if (
      velocities.every(
        (value, i) => value >= -tolerance && (impulses[i] === 0 || Math.abs(value) <= tolerance),
      )
    ) {
      converged = true;
      usedIterations++;
      break;
    }
  }
  const result = velocity.map(
    (value, i) => value + inverse.reduce((sum, column, contact) => sum + column[i] * impulses[contact], 0),
  );
  const before =
    0.5 *
    dot(
      velocity,
      matrix.map((row) => dot(row, velocity)),
    );
  const after =
    0.5 *
    dot(
      result,
      matrix.map((row) => dot(row, result)),
    );
  // A common fast base velocity can cancel a tiny impulse in subtraction of
  // total K. Keep both the direct measurement and independent exact quadratic
  // impulse account; test the ACTUAL returned velocities, not only W*lambda.
  const firstOrder = dot(impulses, b);
  const quadratic =
    0.5 *
    dot(
      impulses,
      w.map((row) => dot(row, impulses)),
    );
  const energyChange = firstOrder + quadratic;
  const actualNormalVelocity = jacobians.map((row) => dot(row, result));
  const predictedNormalVelocity = residual();
  const observedEnergyChange = after - before;
  const energyRoundoffBound =
    Number.EPSILON *
    32 *
    matrix.length *
    Math.max(Math.abs(before), Math.abs(after), Math.abs(firstOrder), Math.abs(quadratic), Number.MIN_VALUE);
  [
    ...result,
    ...impulses,
    ...actualNormalVelocity,
    ...predictedNormalVelocity,
    energyChange,
    observedEnergyChange,
    energyRoundoffBound,
  ].forEach((value) => finite(value, 'Derived simultaneous normal contact'));
  if (
    energyChange > Math.max(Math.abs(firstOrder), Math.abs(quadratic), Number.MIN_VALUE) * 1e-10 ||
    Math.abs(observedEnergyChange - energyChange) > energyRoundoffBound ||
    !actualNormalVelocity.every(
      (value, i) => value >= -tolerance && (impulses[i] === 0 || Math.abs(value) <= tolerance),
    )
  ) {
    converged = false;
  }
  return {
    status: converged ? ('passed' as const) : ('incomplete' as const),
    velocity: result,
    impulseKgMmPerSec: impulses,
    normalVelocityMmPerSec: actualNormalVelocity,
    predictedNormalVelocityMmPerSec: predictedNormalVelocity,
    kineticEnergyChangeKgMm2PerSec2: energyChange,
    observedKineticDifferenceKgMm2PerSec2: observedEnergyChange,
    kineticDifferenceRoundoffBoundKgMm2PerSec2: energyRoundoffBound,
    iterations: usedIterations,
    scope:
      'Instantaneous full-mass unilateral normal velocity solve only; no ground trajectory, friction or whole-machine stability pass.',
  };
}

/** One simultaneous force+unilateral-normal velocity kick at a frozen real
 * mass/geometry state. Work uses the midpoint of the COMPLETE constrained
 * velocities, so static gravity and ground reactions do zero work. This helper
 * still has no friction or consumed position/trajectory interval. */
export function constrainedFloatingNormalKick(
  system: FloatingMassSystem,
  velocity: readonly number[],
  externalForce: readonly number[],
  normalJacobian: readonly number[][],
  durationSec: number,
) {
  vec(velocity, system.matrix.length, 'Constrained kick initial velocity');
  vec(externalForce, system.matrix.length, 'Actual generalized external force');
  finite(durationSec, 'Constrained force duration');
  if (durationSec <= 0) {
    throw new Error('A constrained force kick needs positive duration.');
  }
  const force = externalForce.map((value, i) => value - system.biasForce[i]);
  const acceleration = solveFloatingMass(system.matrix, force);
  const trial = velocity.map((value, i) => value + acceleration[i] * durationSec);
  const contact = solveFloatingNormalContacts(system.matrix, trial, normalJacobian);
  const midpoint = velocity.map((value, i) => (value + contact.velocity[i]) / 2);
  const externalWork = durationSec * dot(externalForce, midpoint);
  const biasWork = -durationSec * dot(system.biasForce, midpoint);
  const normalWork = contact.impulseKgMmPerSec.reduce(
    (sum, impulse, i) => sum + impulse * dot(normalJacobian[i], midpoint),
    0,
  );
  const kinetic = (v: readonly number[]) =>
    0.5 *
    dot(
      v,
      system.matrix.map((row) => dot(row, v)),
    );
  const kineticChange = kinetic(contact.velocity) - kinetic(velocity);
  const residual = kineticChange - externalWork - biasWork - normalWork;
  [externalWork, biasWork, normalWork, kineticChange, residual].forEach((value) =>
    finite(value, 'Simultaneous force/contact work account'),
  );
  const budget = Math.max(
    Math.abs(externalWork),
    Math.abs(biasWork),
    Math.abs(normalWork),
    kinetic(velocity),
    Number.MIN_VALUE,
  );
  return {
    ...contact,
    status:
      contact.status === 'passed' && Math.abs(residual) <= budget * 1e-9
        ? ('passed' as const)
        : ('incomplete' as const),
    externalWorkKgMm2PerSec2: externalWork,
    biasWorkKgMm2PerSec2: biasWork,
    normalWorkKgMm2PerSec2: normalWork,
    kineticEnergyChangeKgMm2PerSec2: kineticChange,
    energyLedgerResidualKgMm2PerSec2: residual,
    scope:
      'Instantaneous combined actual force/normal velocity operator; no consumed pose interval, friction or full free-world support pass.',
  };
}

export interface FloatingContactConstraint {
  id: string;
  sourcePartIds: string[];
  kind: 'ground' | 'internal';
  normalJacobian: number[];
  tangentJacobianPair?: [number[], number[]];
  frictionCoefficient: number;
  /** Present only when mapped from an immutable actual material vertex. */
  pointWorldMm?: Vec3;
}
/** A monotone normal LCP has one unique mass-metric displacement, even when
 * duplicate actual contacts make its multiplier representation nonunique.
 * Small physical blocks use bounded exact active-subset KKT solves: nearly
 * parallel opening rows need not spend a long PGS asymptotic tail releasing
 * an obsolete impulse. Every branch retains the original returned-gap gates.
 * Larger blocks retain bounded PGS; neither path retries physical precision. */
function solvePositionNormalBlock(
  w: number[][],
  constraints: readonly { gapMm: number; toleranceMm: number }[],
  budget: number,
) {
  const count = constraints.length;
  const zero = () => Array<number>(count).fill(0);
  const valid = (lambda: number[]) =>
    lambda.every((value) => Number.isFinite(value) && value >= 0) &&
    constraints.every((constraint, i) => {
      const gap = constraint.gapMm + dot(w[i], lambda);
      return (
        Number.isFinite(gap) &&
        gap >= -constraint.toleranceMm &&
        (lambda[i] === 0 || Math.abs(gap) <= constraint.toleranceMm)
      );
    });
  let used = 0;
  let answer: number[] | undefined;
  if (count <= 12) {
    const order = Array.from({ length: count }, (_, i) => i).sort(
      (a, b) => constraints[a].gapMm / Math.sqrt(w[a][a]) - constraints[b].gapMm / Math.sqrt(w[b][b]),
    );
    const visit = (active: number[]) => {
      if (used >= budget || answer) {
        return;
      }
      used++;
      const lambda = zero();
      try {
        const solved = active.length
          ? solveFloatingMass(
              active.map((a) => active.map((b) => w[a][b])),
              active.map((i) => -constraints[i].gapMm),
            )
          : [];
        active.forEach((index, i) => {
          lambda[index] = solved[i];
        });
        if (valid(lambda)) {
          answer = lambda;
        }
      } catch {
        /* A dependent/singular actual subset cannot supply a certified KKT branch. */
      }
    };
    visit([]);
    const combinations = (size: number, offset: number, active: number[]) => {
      if (used >= budget || answer) {
        return;
      }
      if (!size) {
        visit(active);
        return;
      }
      for (let i = offset; i <= count - size && used < budget && !answer; i++) {
        combinations(size - 1, i + 1, [...active, order[i]]);
      }
    };
    for (let size = 1; size <= count && used < budget && !answer; size++) {
      combinations(size, 0, []);
    }
    return { converged: !!answer, multipliers: answer ?? zero(), iterations: used };
  }
  const lambda = zero();
  for (; used < budget; used++) {
    for (let i = 0; i < count; i++) {
      lambda[i] = Math.max(0, lambda[i] - (constraints[i].gapMm + dot(w[i], lambda)) / w[i][i]);
    }
    if (valid(lambda)) {
      return { converged: true, multipliers: lambda, iterations: used + 1 };
    }
  }
  return { converged: false, multipliers: lambda, iterations: used };
}
/** Frozen-geometry unilateral mass-metric position projection. These virtual
 * corrections are not physical impulses: their actual pose/energy cost still
 * passes through the trajectory and projection-energy gates before commit.
 * Including the true zero/positive ground gaps prevents a tooth correction
 * from silently crossing a simultaneously active material surface. */
export function solveFloatingPositionConstraints(
  matrix: readonly number[][],
  constraints: readonly { jacobian: number[]; gapMm: number; toleranceMm: number }[],
  maximumIterations = 200,
) {
  const n = matrix.length;
  if (!constraints.length || !Number.isSafeInteger(maximumIterations) || maximumIterations < 1) {
    throw new Error('Position projection needs actual rows and a finite iteration budget.');
  }
  for (const constraint of constraints) {
    vec(constraint.jacobian, n, 'Actual position Jacobian');
    finite(constraint.gapMm, 'Actual material gap');
    if (!Number.isFinite(constraint.toleranceMm) || constraint.toleranceMm <= 0) {
      throw new Error('Actual position gap needs positive finite roundoff tolerance.');
    }
  }
  const inverse = constraints.map((constraint) => solveFloatingMass(matrix, constraint.jacobian));
  const w = constraints.map((constraint) => inverse.map((column) => dot(constraint.jacobian, column)));
  if (w.some((row, i) => !(row[i] > 0) || !Number.isFinite(row[i]))) {
    throw new Error('Actual position row has no free degrees of freedom.');
  }
  const solved = solvePositionNormalBlock(w, constraints, maximumIterations);
  const impulse = solved.multipliers;
  const iterations = solved.iterations;
  let converged = solved.converged;
  const delta = Array.from({ length: n }, (_, i) =>
    inverse.reduce((sum, column, j) => sum + column[i] * impulse[j], 0),
  );
  const actualLinearizedGapsMm = constraints.map(
    (constraint) => constraint.gapMm + dot(constraint.jacobian, delta),
  );
  [...delta, ...impulse, ...actualLinearizedGapsMm].forEach((value) =>
    finite(value, 'Actual simultaneous position projection'),
  );
  if (
    !actualLinearizedGapsMm.every(
      (value, i) =>
        value >= -constraints[i].toleranceMm &&
        (impulse[i] === 0 || Math.abs(value) <= constraints[i].toleranceMm),
    )
  ) {
    converged = false;
  }
  return {
    status: converged ? ('passed' as const) : ('incomplete' as const),
    delta,
    actualLinearizedGapsMm,
    nonnegativeMetricMultipliers: impulse,
    iterations,
  };
}
/** Candidate RATTLE correction conditioned only on actual sticking point rows.
 * A signed incremental reaction may use prior compression, but the TOTAL real
 * impulse must remain compressive and inside every original Coulomb disk.
 * Missing feasibility releases this candidate; no base-coordinate mask exists. */
export function projectFloatingStickingPosition(
  matrix: readonly number[][],
  velocity: readonly number[],
  ground: readonly { contact: FloatingContactConstraint; impulseKgMmPerSec: [number, number, number] }[],
  constraints: readonly { jacobian: number[]; gapMm: number; toleranceMm: number }[],
  durationSec: number,
  maximumIterations = 200,
  diagnostic?: { reason?: string; w?: number[][]; multipliers?: number[] },
) {
  const n = matrix.length;
  const tolerance = 1e-9;
  const unavailable = (reason: string) => {
    if (diagnostic) {
      diagnostic.reason = reason;
    }
    return undefined;
  };
  vec(velocity, n, 'Actual pre-correction velocity');
  if (
    !(durationSec > 0) ||
    !Number.isFinite(durationSec) ||
    !Number.isSafeInteger(maximumIterations) ||
    maximumIterations < 1
  ) {
    throw new Error('Consistent RATTLE correction needs explicit finite duration and budget.');
  }
  if (!ground.length || !constraints.length) {
    return unavailable('No actual ground/internal correction rows.');
  }
  if (new Set(ground.map((entry) => entry.contact.id)).size !== ground.length) {
    throw new Error('Sticking ground contacts must have unique actual IDs.');
  }
  for (const entry of ground) {
    const contact = entry.contact;
    if (
      !contact.id ||
      contact.kind !== 'ground' ||
      !contact.sourcePartIds.length ||
      new Set(contact.sourcePartIds).size !== contact.sourcePartIds.length ||
      !Number.isFinite(contact.frictionCoefficient) ||
      contact.frictionCoefficient < 0
    ) {
      throw new Error('Sticking position needs actual ground provenance and finite nonnegative friction.');
    }
    vec(entry.impulseKgMmPerSec, 3, 'Actual prior ground impulse');
  }
  const rows = ground.flatMap(({ contact }) => [
    contact.normalJacobian,
    ...(contact.tangentJacobianPair ?? []),
  ]);
  if (rows.length !== 3 * ground.length) {
    return unavailable('Actual ground tangent rows are missing.');
  }
  rows.forEach((row) => vec(row, n, 'Actual sticking position row'));
  if (!rows.every((row) => Math.abs(dot(row, velocity)) <= tolerance)) {
    return unavailable('Actual current material points are moving rather than sticking.');
  }
  const inverse = rows.map((row) => solveFloatingMass(matrix, row));
  const basis: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    const diagonal = dot(rows[i], inverse[i]);
    if (!(diagonal > 0)) {
      continue;
    }
    const column = basis.map((j) => dot(rows[j], inverse[i]));
    const gram = basis.map((j) => basis.map((k) => dot(rows[j], inverse[k])));
    const residual = diagonal - (basis.length ? dot(column, solveFloatingMass(gram, column)) : 0);
    if (residual > diagonal * Number.EPSILON * 256 * n) {
      basis.push(i);
    }
  }
  if (!basis.length) {
    return unavailable('No actual independent ground rows.');
  }
  const gram = basis.map((j) => basis.map((k) => dot(rows[j], inverse[k])));
  const coefficients = rows.map((_, i) =>
    solveFloatingMass(
      gram,
      basis.map((j) => dot(rows[j], inverse[i])),
    ),
  );
  const distributionGram = basis.map((_, i) =>
    basis.map((__, j) => coefficients.reduce((sum, column) => sum + column[i] * column[j], 0)),
  );
  const directions = constraints.map((constraint) => {
    vec(constraint.jacobian, n, 'Actual internal position row');
    finite(constraint.gapMm, 'Actual internal gap');
    if (!Number.isFinite(constraint.toleranceMm) || constraint.toleranceMm <= 0) {
      throw new Error('Actual internal gap needs finite positive roundoff tolerance.');
    }
    const free = solveFloatingMass(matrix, constraint.jacobian);
    const reaction = solveFloatingMass(
      gram,
      basis.map((j) => -dot(rows[j], free)),
    );
    return {
      reaction,
      free,
      column: free.map(
        (value, i) => value + basis.reduce((sum, j, k) => sum + inverse[j][i] * reaction[k], 0),
      ),
    };
  });
  const w = constraints.map((constraint) =>
    directions.map((direction) => dot(constraint.jacobian, direction.column)),
  );
  if (diagnostic) {
    diagnostic.w = w;
  }
  if (w.some((row, i) => !(row[i] > 0) || !Number.isFinite(row[i]))) {
    return unavailable('Actual ground-conditioned internal row has no positive mobility.');
  }
  const solved = solvePositionNormalBlock(w, constraints, maximumIterations);
  const multipliers = solved.multipliers;
  const converged = solved.converged;
  if (diagnostic) {
    diagnostic.multipliers = multipliers;
  }
  if (!converged) {
    return unavailable(
      'Actual ground-conditioned internal normal conditions exceeded the finite operator budget.',
    );
  }
  const delta = Array.from({ length: n }, (_, i) =>
    directions.reduce((sum, direction, j) => sum + direction.column[i] * multipliers[j], 0),
  );
  const basisReaction = basis.map((_, i) =>
    directions.reduce((sum, direction, j) => sum + direction.reaction[i] * multipliers[j], 0),
  );
  const z = solveFloatingMass(distributionGram, basisReaction);
  const reaction = coefficients.map((column) => dot(column, z));
  const total = ground.map(
    (entry, i) =>
      entry.impulseKgMmPerSec.map((value, j) => value + reaction[3 * i + j] / durationSec) as [
        number,
        number,
        number,
      ],
  );
  for (let i = 0; i < ground.length; i++) {
    const impulse = total[i];
    const cap = ground[i].contact.frictionCoefficient * impulse[0];
    if (
      !impulse.every(Number.isFinite) ||
      impulse[0] < 0 ||
      Math.hypot(impulse[1], impulse[2]) >
        cap + 128 * Number.EPSILON * Math.max(Math.abs(impulse[0]), Math.hypot(...impulse), Number.MIN_VALUE)
    ) {
      return unavailable('Required total actual ground reaction is tensile or outside its Coulomb disk.');
    }
  }
  const nextVelocity = velocity.map((value, i) => value + delta[i] / durationSec);
  if (
    !delta.every(Number.isFinite) ||
    !rows.every(
      (row) => Math.abs(dot(row, delta)) <= 1e-10 && Math.abs(dot(row, nextVelocity)) <= tolerance,
    ) ||
    !constraints.every((constraint, i) => {
      const gap = constraint.gapMm + dot(constraint.jacobian, delta);
      return (
        gap >= -constraint.toleranceMm && (multipliers[i] === 0 || Math.abs(gap) <= constraint.toleranceMm)
      );
    })
  ) {
    return unavailable(
      'Actual returned correction/velocity did not meet original ground/internal row conditions.',
    );
  }
  const generalizedImpulse = Array.from(
    { length: n },
    (_, i) =>
      (constraints.reduce((sum, constraint, j) => sum + constraint.jacobian[i] * multipliers[j], 0) +
        rows.reduce((sum, row, j) => sum + row[i] * reaction[j], 0)) /
      durationSec,
  );
  const recovered = solveFloatingMass(matrix, generalizedImpulse);
  const reconstructionResidual = recovered.map((value, i) => value - delta[i] / durationSec);
  // A true zero component still receives cross-component roundoff from the
  // coupled Gram solves. Use the mass-diagonal scaled arithmetic norm (sqrt K
  // units), not a relative budget against its cancelled near-zero component.
  const reconstructionArithmeticScale = recovered.reduce(
    (sum, value, i) =>
      sum +
      Math.sqrt(matrix[i][i]) *
        (Math.abs(value) +
          Math.abs(delta[i] / durationSec) +
          (directions.reduce(
            (terms, direction, j) => terms + Math.abs(direction.free[i] * multipliers[j]),
            0,
          ) +
            inverse.reduce((terms, column, j) => terms + Math.abs(column[i] * reaction[j]), 0)) /
            durationSec),
    0,
  );
  const reconstructionBound = recovered.map(
    (_, i) =>
      (Number.EPSILON * 128 * n * Math.max(reconstructionArithmeticScale, Number.MIN_VALUE)) /
      Math.sqrt(matrix[i][i]),
  );
  if (reconstructionResidual.some((value, i) => Math.abs(value) > reconstructionBound[i])) {
    return unavailable('Actual RATTLE impulse reconstruction left its mass-scaled arithmetic range.');
  }
  return {
    delta,
    velocity: nextVelocity,
    totalGroundImpulsesKgMmPerSec: total,
    groundIncrementalImpulsesKgMmPerSec: ground.map((_, i) =>
      reaction.slice(3 * i, 3 * i + 3).map((value) => value / durationSec),
    ),
    internalImpulsesKgMmPerSec: multipliers.map((value) => value / durationSec),
    generalizedImpulse,
    velocityReconstructionResidual: reconstructionResidual,
    rank: basis.length,
  };
}
/** Pure configuration stabilization conditioned on proved actual static contacts.
 * Its mass-metric corrections are virtual and never injected into real velocity.
 * Actual forces and reactions are solved again at the resulting pose. */
export function projectFloatingStaticConfiguration(
  matrix: readonly number[][],
  velocity: readonly number[],
  ground: readonly { contact: FloatingContactConstraint; impulseKgMmPerSec: [number, number, number] }[],
  constraints: readonly { jacobian: number[]; gapMm: number; toleranceMm: number }[],
  maximumIterations = 200,
  diagnostic?: { reason?: string; w?: number[][]; multipliers?: number[] },
) {
  const n = matrix.length;
  const tolerance = 1e-9;
  const unavailable = (reason: string) => {
    if (diagnostic) {
      diagnostic.reason = reason;
    }
    return undefined;
  };
  vec(velocity, n, 'Actual pre-correction velocity');
  if (!Number.isSafeInteger(maximumIterations) || maximumIterations < 1) {
    throw new Error('Configuration stabilization needs an explicit finite operator budget.');
  }
  if (!ground.length || !constraints.length) {
    return unavailable('No actual ground/internal correction rows.');
  }
  if (new Set(ground.map((entry) => entry.contact.id)).size !== ground.length) {
    throw new Error('Sticking ground contacts must have unique actual IDs.');
  }
  for (const entry of ground) {
    const contact = entry.contact;
    if (
      !contact.id ||
      contact.kind !== 'ground' ||
      !contact.sourcePartIds.length ||
      new Set(contact.sourcePartIds).size !== contact.sourcePartIds.length ||
      !Number.isFinite(contact.frictionCoefficient) ||
      contact.frictionCoefficient < 0
    ) {
      throw new Error('Sticking position needs actual ground provenance and finite nonnegative friction.');
    }
    vec(entry.impulseKgMmPerSec, 3, 'Actual prior ground impulse');
  }
  const rows = ground.flatMap(({ contact }) => [
    contact.normalJacobian,
    ...(contact.tangentJacobianPair ?? []),
  ]);
  if (rows.length !== 3 * ground.length) {
    return unavailable('Actual ground tangent rows are missing.');
  }
  rows.forEach((row) => vec(row, n, 'Actual sticking position row'));
  if (!rows.every((row) => Math.abs(dot(row, velocity)) <= tolerance)) {
    return unavailable('Actual current material points are moving rather than sticking.');
  }
  const inverse = rows.map((row) => solveFloatingMass(matrix, row));
  const basis: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    const diagonal = dot(rows[i], inverse[i]);
    if (!(diagonal > 0)) {
      continue;
    }
    const column = basis.map((j) => dot(rows[j], inverse[i]));
    const gram = basis.map((j) => basis.map((k) => dot(rows[j], inverse[k])));
    const residual = diagonal - (basis.length ? dot(column, solveFloatingMass(gram, column)) : 0);
    if (residual > diagonal * Number.EPSILON * 256 * n) {
      basis.push(i);
    }
  }
  if (!basis.length) {
    return unavailable('No actual independent ground rows.');
  }
  const gram = basis.map((j) => basis.map((k) => dot(rows[j], inverse[k])));
  const coefficients = rows.map((_, i) =>
    solveFloatingMass(
      gram,
      basis.map((j) => dot(rows[j], inverse[i])),
    ),
  );
  const distributionGram = basis.map((_, i) =>
    basis.map((__, j) => coefficients.reduce((sum, column) => sum + column[i] * column[j], 0)),
  );
  const directions = constraints.map((constraint) => {
    vec(constraint.jacobian, n, 'Actual internal position row');
    finite(constraint.gapMm, 'Actual internal gap');
    if (!Number.isFinite(constraint.toleranceMm) || constraint.toleranceMm <= 0) {
      throw new Error('Actual internal gap needs finite positive roundoff tolerance.');
    }
    const free = solveFloatingMass(matrix, constraint.jacobian);
    const reaction = solveFloatingMass(
      gram,
      basis.map((j) => -dot(rows[j], free)),
    );
    return {
      reaction,
      free,
      column: free.map(
        (value, i) => value + basis.reduce((sum, j, k) => sum + inverse[j][i] * reaction[k], 0),
      ),
    };
  });
  const w = constraints.map((constraint) =>
    directions.map((direction) => dot(constraint.jacobian, direction.column)),
  );
  if (diagnostic) {
    diagnostic.w = w;
  }
  if (w.some((row, i) => !(row[i] > 0) || !Number.isFinite(row[i]))) {
    return unavailable('Actual ground-conditioned internal row has no positive mobility.');
  }
  const solved = solvePositionNormalBlock(w, constraints, maximumIterations);
  const multipliers = solved.multipliers;
  const converged = solved.converged;
  if (diagnostic) {
    diagnostic.multipliers = multipliers;
  }
  if (!converged) {
    return unavailable(
      'Actual ground-conditioned internal normal conditions exceeded the finite operator budget.',
    );
  }
  const metricDelta = Array.from({ length: n }, (_, i) =>
    directions.reduce((sum, direction, j) => sum + direction.column[i] * multipliers[j], 0),
  );
  const delta = closeHomogeneousContactRows(rows, metricDelta).value;
  // The existing mass-scaled impulse reconstruction bound below also proves
  // that this row closure removed only floating-point cancellation error.

  const basisReaction = basis.map((_, i) =>
    directions.reduce((sum, direction, j) => sum + direction.reaction[i] * multipliers[j], 0),
  );
  const z = solveFloatingMass(distributionGram, basisReaction);
  const reaction = coefficients.map((column) => dot(column, z));
  // a virtual configuration correction does not apply delta/h as a physical impulse.
  // Its actual support premise is the already solved compressive static reaction;
  // the new pose must independently solve its actual support force again.
  const total = ground.map((entry) => [...entry.impulseKgMmPerSec] as [number, number, number]);
  if (
    total.some(
      (impulse, i) =>
        impulse[0] <= 0 ||
        Math.hypot(impulse[1], impulse[2]) >
          ground[i].contact.frictionCoefficient * impulse[0] +
            128 * Number.EPSILON * Math.max(Math.hypot(...impulse), Number.MIN_VALUE),
    )
  ) {
    return unavailable('Actual existing contact has no feasible compressive static support.');
  }
  const nextVelocity = [...velocity];
  if (
    !delta.every(Number.isFinite) ||
    !rows.every(
      (row) => Math.abs(dot(row, delta)) <= 1e-10 && Math.abs(dot(row, nextVelocity)) <= tolerance,
    ) ||
    !constraints.every((constraint, i) => {
      const gap = constraint.gapMm + dot(constraint.jacobian, delta);
      return (
        gap >= -constraint.toleranceMm && (multipliers[i] === 0 || Math.abs(gap) <= constraint.toleranceMm)
      );
    })
  ) {
    return unavailable(
      'Actual returned correction/velocity did not meet original ground/internal row conditions.',
    );
  }
  const generalizedImpulse = Array.from(
    { length: n },
    (_, i) =>
      constraints.reduce((sum, constraint, j) => sum + constraint.jacobian[i] * multipliers[j], 0) +
      rows.reduce((sum, row, j) => sum + row[i] * reaction[j], 0),
  );
  const recovered = solveFloatingMass(matrix, generalizedImpulse);
  const reconstructionResidual = recovered.map((value, i) => value - delta[i]);
  // A true zero component still receives cross-component roundoff from the
  // coupled Gram solves. Use the mass-diagonal scaled arithmetic norm (sqrt K
  // units), not a relative budget against its cancelled near-zero component.
  const reconstructionArithmeticScale = recovered.reduce(
    (sum, value, i) =>
      sum +
      Math.sqrt(matrix[i][i]) *
        (Math.abs(value) +
          Math.abs(delta[i]) +
          (directions.reduce(
            (terms, direction, j) => terms + Math.abs(direction.free[i] * multipliers[j]),
            0,
          ) +
            inverse.reduce((terms, column, j) => terms + Math.abs(column[i] * reaction[j]), 0))),
    0,
  );
  const reconstructionBound = recovered.map(
    (_, i) =>
      (Number.EPSILON * 128 * n * Math.max(reconstructionArithmeticScale, Number.MIN_VALUE)) /
      Math.sqrt(matrix[i][i]),
  );
  if (reconstructionResidual.some((value, i) => Math.abs(value) > reconstructionBound[i])) {
    return unavailable('Virtual mass-metric reconstruction left its mass-scaled arithmetic range.');
  }
  return {
    delta,
    retainedVelocity: nextVelocity,
    actualPriorGroundImpulsesKgMmPerSec: total,
    virtualGroundMetricReactions: ground.map((_, i) =>
      reaction.slice(3 * i, 3 * i + 3).map((value) => value),
    ),
    virtualInternalMetricMultipliers: multipliers,
    virtualGeneralizedMetric: generalizedImpulse,
    metricReconstructionResidual: reconstructionResidual,
    rank: basis.length,
  };
}
/** Simultaneous local-PGS over one COMPLETE coupled mass/velocity. Each local
 * solve sees its own prior impulse removed from the rhs, then replaces the
 * TOTAL normal/tangent impulse. Genuine closing/open/stick/slip conditions are
 * checked against final returned velocities after ALL contacts. There is no
 * tooth angle/velocity coupling or fixed-base coordinate constraint. */
export function solveFloatingContacts(
  matrix: readonly number[][],
  velocity: readonly number[],
  contacts: readonly FloatingContactConstraint[],
  options: { maximumIterations?: number; velocityToleranceMmPerSec?: number } = {},
) {
  const iterations = options.maximumIterations ?? 200;
  const tolerance = options.velocityToleranceMmPerSec ?? 1e-9;
  const n = matrix.length;
  vec(velocity, n, 'Simultaneous full-mass contact velocity');
  if (
    !contacts.length ||
    new Set(contacts.map((contact) => contact.id)).size !== contacts.length ||
    !Number.isSafeInteger(iterations) ||
    iterations < 1 ||
    !Number.isFinite(tolerance) ||
    tolerance <= 0
  ) {
    throw new Error('Actual contacts need unique IDs and explicit finite velocity solver limits.');
  }
  const zero = () => Array<number>(n).fill(0);
  const definitions = contacts.map((contact) => {
    if (
      !contact.id ||
      !contact.sourcePartIds.length ||
      new Set(contact.sourcePartIds).size !== contact.sourcePartIds.length ||
      !Number.isFinite(contact.frictionCoefficient) ||
      contact.frictionCoefficient < 0 ||
      !['ground', 'internal'].includes(contact.kind) ||
      (contact.frictionCoefficient > 0 && !contact.tangentJacobianPair)
    ) {
      throw new Error('Contact needs actual board IDs, an explicit kind and declared friction directions.');
    }
    const rows = [contact.normalJacobian, ...(contact.tangentJacobianPair ?? [zero(), zero()])];
    rows.forEach((row) => vec(row, n, 'Actual contact Jacobian'));
    const inverseRows = rows.map((row) => solveFloatingMass(matrix, row));
    const w = rows.map((row) => inverseRows.map((column) => dot(row, column)));
    return { contact, rows, inverseRows, w, impulse: [0, 0, 0] as [number, number, number] };
  });
  const groundDefinitions = definitions.filter(
    (definition) => definition.contact.kind === 'ground' && definition.contact.tangentJacobianPair,
  );
  // A genuine sticking manifold is an alternative EXACT contact block, not a
  // fixed-frame flag. Its actual rows determine rank and required reaction;
  // every physical vertex must support compression and its own Coulomb disk.
  const groundRows = groundDefinitions.flatMap((definition) => definition.rows);
  // The actual-row KKT already computes its rank without forming a Gram
  // matrix. A second subtraction-based Gram rank test can invent more than
  // n independent rows and reject a valid sticking manifold. Its candidate
  // still has to satisfy EVERY original row, reaction cone and full M ledger.
  const groundKkt = groundRows.length
    ? compileGroundContactKkt(matrix, groundRows, solveFloatingMass)
    : undefined;
  const result = [...velocity];
  let converged = false;
  let usedIterations = 0;
  let reason: string | undefined;
  let unresolvedLocalGuesses = 0;
  let groundStickingBlocks = 0;
  const stickingGround = () => {
    if (!groundKkt?.rank) {
      return false;
    }
    const removed = [...result];
    groundDefinitions.forEach((definition) =>
      removed.forEach((_, i) => {
        removed[i] -= definition.inverseRows.reduce(
          (sum, column, j) => sum + column[i] * definition.impulse[j],
          0,
        );
      }),
    );
    const { velocity: candidate, multipliers: total } = groundKkt.project(removed);
    if (
      !candidate.every(Number.isFinite) ||
      !groundRows.every((row) => Math.abs(dot(row, candidate)) <= tolerance)
    ) {
      return false;
    }
    for (let i = 0; i < groundDefinitions.length; i++) {
      const impulse = total.slice(3 * i, 3 * i + 3);
      const normal = impulse[0];
      const tangent = Math.hypot(impulse[1], impulse[2]);
      const cap = groundDefinitions[i].contact.frictionCoefficient * normal;
      if (
        normal < 0 ||
        tangent > cap + 128 * Number.EPSILON * Math.max(normal, Math.hypot(...impulse), Number.MIN_VALUE)
      ) {
        return false;
      }
    }
    groundDefinitions.forEach((definition, i) => {
      definition.impulse = total.slice(3 * i, 3 * i + 3) as [number, number, number];
    });
    result.forEach((_, i) => {
      result[i] = candidate[i];
    });
    groundStickingBlocks++;
    return true;
  };
  let diagnosticContact:
    | {
        id: string;
        sourcePartIds: string[];
        w: number[][];
        rhs: [number, number, number];
        previousImpulse: [number, number, number];
        localResult: ReturnType<typeof solveLocalCoulomb>;
      }
    | undefined;
  const actualStates = () =>
    definitions.map((definition) => {
      const v = definition.rows.map((row) => dot(row, result));
      const impulse = definition.impulse;
      const tangentImpulse = Math.hypot(impulse[1], impulse[2]);
      const tangentVelocity = Math.hypot(v[1], v[2]);
      const cap = definition.contact.frictionCoefficient * impulse[0];
      const coneTolerance =
        128 * Number.EPSILON * Math.max(Math.abs(impulse[0]), Math.hypot(...impulse), Number.MIN_VALUE);
      const directionTolerance = 2048 * Number.EPSILON * Math.max(1, Math.abs(cap));
      let valid =
        impulse[0] >= 0 &&
        v[0] >= -tolerance &&
        (impulse[0] === 0 || Math.abs(v[0]) <= tolerance) &&
        tangentImpulse <= cap + coneTolerance;
      if (definition.contact.frictionCoefficient > 0 && tangentVelocity > tolerance && impulse[0] > 0) {
        valid &&=
          Math.abs(tangentImpulse - cap) <= coneTolerance &&
          Math.hypot(
            impulse[1] + (cap * v[1]) / tangentVelocity,
            impulse[2] + (cap * v[2]) / tangentVelocity,
          ) <= directionTolerance;
      }
      return {
        id: definition.contact.id,
        kind: definition.contact.kind,
        sourcePartIds: [...definition.contact.sourcePartIds],
        impulseKgMmPerSec: [...impulse] as [number, number, number],
        actualContactVelocityMmPerSec: v as [number, number, number],
        frictionCoefficient: definition.contact.frictionCoefficient,
        valid,
      };
    });
  for (; usedIterations < iterations; usedIterations++) {
    const manifoldSticking = stickingGround();
    for (const definition of definitions) {
      if (manifoldSticking && groundDefinitions.includes(definition)) {
        continue;
      }
      const current = definition.rows.map((row) => dot(row, result));
      const rhs = current.map((value, i) => value - dot(definition.w[i], definition.impulse)) as [
        number,
        number,
        number,
      ];
      const local = solveLocalCoulomb(definition.w, rhs, definition.contact.frictionCoefficient, {
        maximumIterations: iterations,
        velocityToleranceMmPerSec: tolerance,
      });
      if (local.status !== 'passed') {
        // A unique isolated finite candidate may seed an UNCONSUMED global
        // iterate at a slip/stick transition. It is never labelled local-pass.
        // Final actual all-contact laws below retain the original strict gates.
        const candidate = local.impulseKgMmPerSec;
        const cap = definition.contact.frictionCoefficient * candidate[0];
        const coneTolerance =
          128 * Number.EPSILON * Math.max(candidate[0], Math.hypot(...candidate), Number.MIN_VALUE);
        const transitionGuess =
          (local.reason === 'Friction does not oppose the ACTUAL post-impulse tangent velocity.' ||
            local.reason === 'Sliding direction is unresolved at a zero-speed transition.') &&
          candidate.every(Number.isFinite) &&
          candidate[0] >= 0 &&
          Math.abs(local.normalVelocityMmPerSec) <= tolerance &&
          Math.hypot(candidate[1], candidate[2]) <= cap + coneTolerance &&
          local.kineticEnergyChangeKgMm2PerSec2 <= local.energyRoundoffBoundKgMm2PerSec2;
        diagnosticContact = {
          id: definition.contact.id,
          sourcePartIds: [...definition.contact.sourcePartIds],
          w: definition.w.map((row) => [...row]),
          rhs,
          previousImpulse: [...definition.impulse],
          localResult: local,
        };
        if (!transitionGuess) {
          reason = `${definition.contact.id}: ${local.reason ?? 'Actual local Coulomb constraints remain unresolved.'}`;
          break;
        }
        unresolvedLocalGuesses++;
      }
      const delta = local.impulseKgMmPerSec.map((value, i) => value - definition.impulse[i]);
      result.forEach((_, i) => {
        result[i] += definition.inverseRows.reduce((sum, column, j) => sum + column[i] * delta[j], 0);
      });
      definition.impulse = [...local.impulseKgMmPerSec];
    }
    if (reason) {
      break;
    }
    stickingGround();
    if (actualStates().every((contact) => contact.valid)) {
      converged = true;
      usedIterations++;
      break;
    }
  }
  const generalizedImpulse = zero();
  for (const definition of definitions) {
    for (let i = 0; i < n; i++) {
      generalizedImpulse[i] += definition.rows.reduce(
        (sum, row, j) => sum + row[i] * definition.impulse[j],
        0,
      );
    }
  }
  const expectedDelta = solveFloatingMass(matrix, generalizedImpulse);
  const linear = dot(generalizedImpulse, velocity);
  const quadratic = 0.5 * dot(generalizedImpulse, expectedDelta);
  const stableEnergy = linear + quadratic;
  const reconstructionResidual = result.map((value, i) => value - velocity[i] - expectedDelta[i]);
  const reconstructionRoundoff = result.map(
    (_, i) =>
      Number.EPSILON *
      128 *
      n *
      Math.max(
        Math.abs(velocity[i]) +
          Math.abs(expectedDelta[i]) +
          definitions.reduce(
            (sum, definition) =>
              sum +
              definition.inverseRows.reduce(
                (terms, column, j) => terms + Math.abs(column[i] * definition.impulse[j]),
                0,
              ),
            0,
          ),
        Number.MIN_VALUE,
      ),
  );
  const kinetic = (v: readonly number[]) =>
    0.5 *
    dot(
      v,
      matrix.map((row) => dot(row, v)),
    );
  const before = kinetic(velocity);
  const observedEnergy = kinetic(result) - before;
  const roundoff =
    Number.EPSILON *
    64 *
    n *
    Math.max(
      Math.abs(before),
      Math.abs(kinetic(result)),
      Math.abs(linear),
      Math.abs(quadratic),
      Number.MIN_VALUE,
    );
  [...result, ...generalizedImpulse, stableEnergy, observedEnergy, roundoff].forEach((value) =>
    finite(value, 'Actual simultaneous Coulomb/contact result'),
  );
  if (
    stableEnergy > 128 * Number.EPSILON * (Math.abs(linear) + Math.abs(quadratic)) ||
    Math.abs(observedEnergy - stableEnergy) > roundoff
  ) {
    converged = false;
    reason = 'Actual simultaneous contact added energy or left its declared numeric accounting range.';
  }
  if (reconstructionResidual.some((value, i) => Math.abs(value) > reconstructionRoundoff[i])) {
    converged = false;
    reason =
      'Actual returned full velocity did not reconstruct from the original mass and total physical impulse within component roundoff.';
  }
  if (!converged) {
    reason ??=
      'All actual normal and Coulomb conditions did not converge within the explicit global velocity iteration budget.';
  }
  return {
    status: converged ? ('passed' as const) : ('incomplete' as const),
    velocity: result,
    contacts: actualStates(),
    generalizedImpulseKgMm: generalizedImpulse,
    kineticEnergyChangeKgMm2PerSec2: stableEnergy,
    observedKineticDifferenceKgMm2PerSec2: observedEnergy,
    observedEnergyRoundoffBoundKgMm2PerSec2: roundoff,
    velocityReconstructionResidual: reconstructionResidual,
    velocityReconstructionRoundoffBound: reconstructionRoundoff,
    iterations: usedIterations,
    reason,
    diagnosticContact,
    unresolvedLocalGuesses,
    groundStickingBlocks,
    scope:
      'One simultaneous full-mass actual normal/declared-Coulomb velocity operator only. No consumed pose/ground interval, force/strength calibration or whole-machine pass.',
  };
}

/** One combined frozen-mass force/Coulomb half-kick. Component work and the
 * contact reaction work share the complete actual midpoint velocity. */
function frozenConstrainedFloatingKick(
  system: FloatingMassSystem,
  velocity: readonly number[],
  motorForce: readonly number[],
  contacts: readonly FloatingContactConstraint[],
  durationSec: number,
) {
  const n = system.matrix.length;
  vec(velocity, n, 'Floating kick velocity');
  vec(motorForce, n, 'Finite floating input force');
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error('Actual constrained force duration must be positive and finite.');
  }
  const impulseExternal = motorForce.map(
    (value, i) => durationSec * (value + system.gravityForce[i] - system.biasForce[i]),
  );
  const accelerationImpulse = solveFloatingMass(system.matrix, impulseExternal);
  const trial = velocity.map((value, i) => value + accelerationImpulse[i]);
  const contact = solveFloatingContacts(system.matrix, trial, contacts);
  const midpoint = velocity.map((value, i) => (value + contact.velocity[i]) / 2);
  const gravityWork = durationSec * dot(system.gravityForce, midpoint);
  const motorWork = durationSec * dot(motorForce, midpoint);
  const biasWork = -durationSec * dot(system.biasForce, midpoint);
  const contactWork = dot(contact.generalizedImpulseKgMm, midpoint);
  const completeImpulse = impulseExternal.map((value, i) => value + contact.generalizedImpulseKgMm[i]);
  const completeDelta = solveFloatingMass(system.matrix, completeImpulse);
  const actualVelocityChange = contact.velocity.map((value, i) => value - velocity[i]);
  const kineticChange = dot(
    actualVelocityChange,
    system.matrix.map((row) => dot(row, midpoint)),
  );
  const residual = kineticChange - gravityWork - motorWork - biasWork - contactWork;
  const impulseDerivedKineticChange =
    dot(completeImpulse, velocity) + 0.5 * dot(completeImpulse, completeDelta);
  const scale = Math.max(
    Math.abs(gravityWork),
    Math.abs(motorWork),
    Math.abs(biasWork),
    Math.abs(contactWork),
    Math.abs(kineticChange),
    Number.MIN_VALUE,
  );
  [gravityWork, motorWork, biasWork, contactWork, kineticChange, residual].forEach((value) =>
    finite(value, 'Complete actual constrained force work'),
  );
  return {
    ...contact,
    status:
      contact.status === 'passed' && Math.abs(residual) <= scale * 1e-9
        ? ('passed' as const)
        : ('incomplete' as const),
    gravityWorkKgMm2PerSec2: gravityWork,
    motorWorkKgMm2PerSec2: motorWork,
    biasWorkKgMm2PerSec2: biasWork,
    contactWorkKgMm2PerSec2: contactWork,
    completeKineticEnergyChangeKgMm2PerSec2: kineticChange,
    completeEnergyLedgerResidualKgMm2PerSec2: residual,
    impulseDerivedCompleteKineticEnergyChangeKgMm2PerSec2: impulseDerivedKineticChange,
    scope:
      'Instantaneous complete floating force/normal/declared-Coulomb velocity operator only; no consumed pose interval or whole-machine pass.',
  };
}

/** Pure instantaneous force algebra, with the original full contact/energy
 * gates. It does not classify a contact as continuing and grants NO source,
 * geometry, time-interval or production capability. Source-bound integrators
 * must privately prove that classification before calling this primitive. */
export { frozenConstrainedFloatingKick as solveFrozenContactForce };

// Only the source-registered integrator can issue this single-use capability,
// after its unchanged whole-material/ground interval certificates have passed.
// Pure geometry decisions, query indices and caller-supplied objects grant no
// authority to classify a new impact as a continuing force constraint.
const continuationCapabilities = new WeakMap<
  object,
  {
    system: FloatingMassSystem;
    velocity: readonly number[];
    motor: readonly number[];
    contacts: readonly FloatingContactConstraint[];
    duration: number;
    selected: Set<FloatingContactConstraint>;
  }
>();
export function constrainedFloatingKick(
  system: FloatingMassSystem,
  velocity: readonly number[],
  motorForce: readonly number[],
  contacts: readonly FloatingContactConstraint[],
  durationSec: number,
  continuationCapability?: object,
) {
  // Separate continuous force work from the finite-step coupled contact response.
  // The difference of provisional and final reactions is an accounting split,
  // not a claimed chronological impact or a separately admissible impulse.
  const n = system.matrix.length;
  const zeros = Array<number>(n).fill(0);
  vec(velocity, n, 'Floating kick velocity');
  vec(motorForce, n, 'Finite floating input force');
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error('Actual constrained force duration must be positive and finite.');
  }
  const proof = continuationCapability ? continuationCapabilities.get(continuationCapability) : undefined;
  if (continuationCapability) {
    continuationCapabilities.delete(continuationCapability);
  }
  if (
    continuationCapability &&
    (!proof ||
      proof.system !== system ||
      proof.velocity !== velocity ||
      proof.motor !== motorForce ||
      proof.contacts !== contacts ||
      proof.duration !== durationSec)
  ) {
    throw new Error(
      'Contact continuation requires the internally certified same-half-kick geometry capability.',
    );
  }
  const sustained = contacts.filter(
    (contact) => Math.abs(dot(contact.normalJacobian, velocity)) <= 1e-9 || proof?.selected.has(contact),
  );
  const freeImpulse = motorForce.map(
    (value, i) => durationSec * (value + system.gravityForce[i] - system.biasForce[i]),
  );
  const freeDelta = solveFloatingMass(system.matrix, freeImpulse);
  const freeVelocity = velocity.map((value, i) => value + freeDelta[i]);
  const freeMidpoint = velocity.map((value, i) => 0.5 * (value + freeVelocity[i]));
  const force = sustained.length
    ? frozenConstrainedFloatingKick(system, velocity, motorForce, sustained, durationSec)
    : {
        status: 'passed' as const,
        velocity: freeVelocity,
        contacts: [],
        generalizedImpulseKgMm: zeros,
        groundStickingBlocks: 0,
        gravityWorkKgMm2PerSec2: durationSec * dot(system.gravityForce, freeMidpoint),
        motorWorkKgMm2PerSec2: durationSec * dot(motorForce, freeMidpoint),
        biasWorkKgMm2PerSec2: -durationSec * dot(system.biasForce, freeMidpoint),
        contactWorkKgMm2PerSec2: 0,
        completeKineticEnergyChangeKgMm2PerSec2: dot(freeImpulse, freeMidpoint),
        completeEnergyLedgerResidualKgMm2PerSec2: 0,
        kineticEnergyChangeKgMm2PerSec2: 0,
        reason: undefined,
        scope: 'Frozen-mass unconstrained finite force operator before the same-step coupled contacts.',
      };
  if (force.status !== 'passed') {
    return force;
  }
  if (contacts.every((contact) => dot(contact.normalJacobian, force.velocity) >= -1e-9)) {
    return force;
  }
  const impact = solveFloatingContacts(system.matrix, freeVelocity, contacts);
  const coupledVelocityChange = impact.velocity.map((value, i) => value - force.velocity[i]);
  const coupledMidpoint = impact.velocity.map((value, i) => 0.5 * (value + force.velocity[i]));
  const impactEnergy = dot(
    coupledVelocityChange,
    system.matrix.map((row) => dot(row, coupledMidpoint)),
  );
  const totalContactImpulse = impact.generalizedImpulseKgMm;
  const totalImpulse = totalContactImpulse.map((value, i) => value + freeImpulse[i]);
  const actualDelta = solveFloatingMass(system.matrix, totalImpulse);
  const actualVelocityChange = impact.velocity.map((value, i) => value - velocity[i]);
  const actualMidpoint = impact.velocity.map((value, i) => 0.5 * (value + velocity[i]));
  const kineticChange = dot(
    actualVelocityChange,
    system.matrix.map((row) => dot(row, actualMidpoint)),
  );
  const work = force.contactWorkKgMm2PerSec2 + impactEnergy;
  const residual =
    kineticChange -
    force.gravityWorkKgMm2PerSec2 -
    force.motorWorkKgMm2PerSec2 -
    force.biasWorkKgMm2PerSec2 -
    work;
  const scale = Math.max(
    Math.abs(kineticChange),
    Math.abs(force.gravityWorkKgMm2PerSec2),
    Math.abs(force.motorWorkKgMm2PerSec2),
    Math.abs(force.biasWorkKgMm2PerSec2),
    Math.abs(work),
    Number.MIN_VALUE,
  );
  const actualContacts = impact.contacts;
  return {
    ...impact,
    status:
      impact.status === 'passed' &&
      impactEnergy <= 128 * Number.EPSILON * scale &&
      Math.abs(residual) <= scale * 1e-9
        ? ('passed' as const)
        : ('incomplete' as const),
    contacts: actualContacts,
    generalizedImpulseKgMm: totalContactImpulse,
    kineticEnergyChangeKgMm2PerSec2: force.kineticEnergyChangeKgMm2PerSec2 + impactEnergy,
    gravityWorkKgMm2PerSec2: force.gravityWorkKgMm2PerSec2,
    motorWorkKgMm2PerSec2: force.motorWorkKgMm2PerSec2,
    biasWorkKgMm2PerSec2: force.biasWorkKgMm2PerSec2,
    contactWorkKgMm2PerSec2: work,
    completeKineticEnergyChangeKgMm2PerSec2: kineticChange,
    completeEnergyLedgerResidualKgMm2PerSec2: residual,
    impulseDerivedCompleteKineticEnergyChangeKgMm2PerSec2:
      dot(totalImpulse, velocity) + 0.5 * dot(totalImpulse, actualDelta),
    supportWorkKgMm2PerSec2: force.contactWorkKgMm2PerSec2,
    coupledResponseWorkKgMm2PerSec2: impactEnergy,
    groundStickingBlocks: force.groundStickingBlocks + impact.groundStickingBlocks,
    scope:
      'Fixed-step actual coupled unilateral/Coulomb force operator with separate sustained-force and coupled-response work; no exact impact event time or whole-trajectory claim.',
  };
}

/** Internal virtual input acts equally/oppositely on the REAL frame; external
 * hand torque also changes whole-machine angular momentum. This force source
 * does not create a purchased motor or any unmanufacturable extra Part. */
export function floatingDriveForce(
  coordinateCount: number,
  inputCoordinate: number,
  torqueNmm: number,
  axisWorldUnit: Vec3,
  reaction: FloatingDriveReaction,
) {
  if (
    !Number.isSafeInteger(coordinateCount) ||
    coordinateCount < 1 ||
    !Number.isSafeInteger(inputCoordinate) ||
    inputCoordinate < 0 ||
    inputCoordinate >= coordinateCount
  ) {
    throw new Error('The drive needs one actual independent shaft coordinate.');
  }
  vec(axisWorldUnit, 3, 'Input shaft axis');
  finite(torqueNmm, 'Finite input torque');
  if (Math.abs(Math.hypot(...axisWorldUnit) - 1) > 1e-12 || !['frame', 'external-world'].includes(reaction)) {
    throw new Error('Drive reaction and unit world shaft axis must be explicit.');
  }
  const force = Array<number>(6 + coordinateCount).fill(0);
  const torque = torqueNmm * 1000;
  finite(torque, 'Converted input torque');
  force[6 + inputCoordinate] = torque;
  if (reaction === 'external-world') {
    for (let i = 0; i < 3; i++) {
      force[3 + i] = torque * axisWorldUnit[i];
    }
  }
  return force;
}

interface PreparedRotorFloatingMechanism extends PreparedFloatingMechanism {
  rotors: PlanarRotorInput[];
  loads: PlanarSliderCrankLoad[];
  motor: PlanarMotorInput | null;
}
export interface PreparedFloatingBoardMechanism extends PreparedRotorFloatingMechanism {
  preparation: MechanismTrainPreparation;
}
export interface PreparedG2FloatingMechanism extends PreparedRotorFloatingMechanism {
  g2Preparation: G2PhysicalPreparation;
}
type CompiledGroundGeometry = {
  frameBodyId: string;
  parts: Part[];
  rotorDefinitions?: { id: string; axisWorldMm: Vec2 }[];
  loads?: PlanarSliderCrankLoad[];
  evaluateBodies: (angleDeltaRad: readonly number[]) => FloatingBodyKinematics[];
  motor: Pick<
    PlanarMotorInput,
    'targetAngularVelocityRadPerSec' | 'velocityGainPerSec' | 'torqueLimitNmm'
  > & { rotorId?: string };
  densityKgM3: number;
  driveReaction: FloatingDriveReaction;
  pinClosure?: FloatingPinClosureContract;
  surfaces?: FloatingBodySurface[];
};
const independentCoordinates = (geometry: CompiledGroundGeometry) =>
  geometry.pinClosure?.coordinateCount ?? geometry.rotorDefinitions!.length;
const compiledGroundGeometry = new WeakMap<PreparedFloatingMechanism, CompiledGroundGeometry>();
const actualSurfacePoints = new WeakMap<FloatingSurfacePoint, FloatingBodySurface>();
const zRotation = (angle: number): SpatialTensor => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [
    [c, -s, 0],
    [s, c, 0],
    [0, 0, 1],
  ];
};

/** Register only the compiler's live original-source capability. No arbitrary
 * geometry/evaluator callback or copied JSON can enter the dynamics cache.
 * G2 has its own construction report; an absent G1 load report is not invented. */
export function registerG2FloatingMechanism(
  project: Project,
  source: G2PhysicalPreparation,
): PreparedG2FloatingMechanism {
  if (
    !isG2PhysicalPreparationCurrent(project, source) ||
    source.status !== 'ready' ||
    !source.evaluateBodies ||
    !source.frameBodyId ||
    !source.motor
  ) {
    throw new Error(
      'G2 floating physics requires a fresh internally compiled original-board source capability.',
    );
  }
  const result: PreparedG2FloatingMechanism = {
    projectId: source.projectId,
    revision: source.revision,
    mechanismId: source.mechanismId,
    status: 'ready',
    driveReaction: source.driveReaction,
    g2Preparation: source,
    declaredDensityKgM3: source.declaredDensityKgM3,
    basePositionWorldMm: [...source.basePositionWorldMm],
    baseRotationWorld: [...source.baseRotationWorld],
    frameBodyId: source.frameBodyId,
    frameParts: structuredClone(source.frameParts),
    rotors: structuredClone(source.rotors),
    loads: [],
    motor: { ...source.motor },
    sourcePartIds: [...source.sourcePartIds],
    evaluateBodies: source.evaluateBodies,
    scope: source.scope,
  };
  compiledGroundGeometry.set(result, {
    frameBodyId: source.frameBodyId,
    parts: structuredClone([...source.frameParts, ...source.rotors.flatMap((rotor) => rotor.parts)]),
    rotorDefinitions: source.rotors.map((rotor) => ({ id: rotor.id, axisWorldMm: [...rotor.axisWorldMm] })),
    loads: [],
    evaluateBodies: source.evaluateBodies,
    motor: { ...source.motor },
    densityKgM3: source.declaredDensityKgM3,
    driveReaction: source.driveReaction,
  });
  const freeze = (value: unknown) => {
    if (value && typeof value === 'object') {
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
  };
  for (const value of [
    result.basePositionWorldMm,
    result.baseRotationWorld,
    result.frameParts,
    result.rotors,
    result.loads,
    result.motor,
    result.sourcePartIds,
  ]) {
    freeze(value);
  }
  return Object.freeze(result);
}

/** Four actual ideal pin constraints permit coordinate elimination. This
 * admission does not create a rotor for the dependent coupler/output and does
 * not relabel a G2 geometry certificate as a loaded physical result. */
export function registerFourBarFloatingMechanism(
  project: Project,
  source: FourBarPhysicalPreparation,
): PreparedFourBarFloatingMechanism {
  if (
    !isFourBarPhysicalPreparationCurrent(project, source) ||
    !source.evaluateBodies ||
    !source.pointMotionBounds ||
    !source.certifyInputRange ||
    !source.frameBodyId ||
    !source.motor ||
    !source.coordinate ||
    !source.sourceDigest ||
    source.independentCoordinateCount !== 1 ||
    source.rigidBodies.length !== 4 ||
    source.construction?.g2?.completeWorkingRangeCertified !== true
  ) {
    throw new Error(
      'Four-bar floating physics requires a fresh complete original-board pin-closure capability.',
    );
  }
  const frame = source.rigidBodies.find((body) => body.role === 'frame');
  if (!frame) {
    throw new Error('Actual four-bar frame material is absent.');
  }
  const result: PreparedFourBarFloatingMechanism = {
    projectId: source.projectId,
    revision: source.revision,
    mechanismId: source.mechanismId,
    status: 'ready',
    driveReaction: source.driveReaction,
    declaredDensityKgM3: source.declaredDensityKgM3,
    basePositionWorldMm: [...source.basePositionWorldMm],
    baseRotationWorld: [...source.baseRotationWorld],
    frameBodyId: source.frameBodyId,
    frameParts: structuredClone(frame.parts),
    sourcePartIds: [...source.sourcePartIds],
    evaluateBodies: source.evaluateBodies,
    scope: source.scope,
    fourBarPreparation: source,
    rigidBodies: structuredClone(source.rigidBodies),
    motor: { ...source.motor },
  };
  const certify = source.certifyInputRange;
  const bounds = source.pointMotionBounds;
  compiledGroundGeometry.set(result, {
    frameBodyId: source.frameBodyId,
    parts: structuredClone(source.rigidBodies.flatMap((body) => body.parts)),
    evaluateBodies: source.evaluateBodies,
    motor: { ...source.motor },
    densityKgM3: source.declaredDensityKgM3,
    driveReaction: source.driveReaction,
    pinClosure: {
      kind: 'four-real-pin-linkage',
      coordinateCount: 1,
      inputCoordinate: 0,
      pointMotionBounds: bounds,
      constraintSourceJointIds: [...source.coordinate.closureJointIds],
      sourceDigest: source.sourceDigest,
      certifyMaterialInterval: (from, to) => {
        vec(from, 1, 'Actual four-bar interval start');
        vec(to, 1, 'Actual four-bar interval end');
        return certify(from[0], to[0]);
      },
    },
  });
  const freeze = (value: unknown) => {
    if (value && typeof value === 'object') {
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
  };
  for (const value of [
    result.basePositionWorldMm,
    result.baseRotationWorld,
    result.frameParts,
    result.sourcePartIds,
    result.rigidBodies,
    result.motor,
  ]) {
    freeze(value);
  }
  return Object.freeze(result);
}

/** Compiles the actual verified G1 assembly into a FULL moving-base mass
 * system. Ready means mass/constraint mapping is complete, never that ground,
 * friction, dynamics or material strength passed. Multiple unglued frames are
 * not merged; a future spatial backend must handle them independently. */
export async function prepareFloatingBoardMechanism(
  project: Project,
  mechanismId: string,
  options: { driveReaction: FloatingDriveReaction },
): Promise<PreparedFloatingBoardMechanism> {
  if (!options || !['frame', 'external-world'].includes(options.driveReaction)) {
    throw new Error('Floating input reaction must be explicitly frame or external-world.');
  }
  const preparation = await prepareMechanismTrainPhysics(project, mechanismId, {
    includeSliderCrankLoads: true,
  });
  const result: PreparedFloatingBoardMechanism = {
    projectId: project.id,
    revision: project.revision,
    mechanismId,
    status: preparation.status === 'failed' ? 'failed' : 'incomplete',
    driveReaction: options.driveReaction,
    preparation,
    declaredDensityKgM3: project.physics?.densityKgM3 ?? 700,
    basePositionWorldMm: [0, 0, 0],
    baseRotationWorld: [0, 0, 0, 1],
    frameBodyId: null,
    frameParts: [],
    rotors: [],
    loads: [],
    motor: preparation.motor,
    sourcePartIds: [],
    scope:
      'Full actual board profile mass, holes, thickness, centre and 3D inertia; free 6DOF base with independent actual shaft coordinates and exact ideal rod/pin/guide constraints. Declared uniform density, ideal glue and pin/bearing rigidity remain assumptions. This preparation is not a ground, loaded dynamics, wood strength or friction pass.',
  };
  if (preparation.status !== 'ready') {
    result.reason = preparation.reason;
    return result;
  }
  try {
    const data = project.mechanics!;
    const mechanism = data.mechanisms.find((item) => item.id === mechanismId)!;
    if (mechanism.frameBodyIds.length !== 1) {
      throw new Error(
        'Floating prototype needs one actually glued frame body; multiple frame names/members cannot be welded implicitly.',
      );
    }
    const frameBody = data.bodies.find((body) => body.id === mechanism.frameBodyIds[0])!;
    const drive = data.drives.find((drive) => mechanism.driveIds.includes(drive.id))!;
    const basis = getShaftWorldFrame(project, drive.shaftId);
    const z = new THREE.Vector3(...basis.axisUnit);
    const x = new THREE.Vector3(...basis.zeroDirectionUnit);
    const y = z.clone().cross(x);
    const worldRotation = new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(x, y, z),
    );
    const inverseRotation = worldRotation.clone().invert();
    const copyPart = (part: Part, position: Vec3, orientation: Vec3): Part => ({
      ...part,
      outline: part.outline.map((point) => [...point]),
      holes: part.holes.map((ring) => ring.map((point) => [...point])),
      position,
      rotation: orientation,
    });
    const inCommonFrame = (part: Part): Part => {
      const position = new THREE.Vector3(...part.position)
        .sub(new THREE.Vector3(...basis.originMm))
        .applyQuaternion(inverseRotation)
        .toArray() as Vec3;
      const euler = new THREE.Euler().setFromQuaternion(
        inverseRotation.clone().multiply(partQuaternion(part)),
      );
      return copyPart(part, position, [euler.x, euler.y, euler.z].map(THREE.MathUtils.radToDeg) as Vec3);
    };
    const density = project.physics?.densityKgM3 ?? 700;
    const frameParts = frameBody.partIds.map((id) =>
      inCommonFrame(project.parts.find((part) => part.id === id)!),
    );
    const origin = spatialBoardMass(frameParts, density).centerMm;
    const shiftedPart = (part: Part): Part => copyPart(part, sub(part.position, origin), [...part.rotation]);
    const shiftedPoint = (point: Vec2): Vec2 => [point[0] - origin[0], point[1] - origin[1]];
    result.frameBodyId = frameBody.id;
    result.frameParts = frameParts.map(shiftedPart);
    result.baseRotationWorld = worldRotation.toArray() as UnitQuaternion;
    result.basePositionWorldMm = new THREE.Vector3(...origin)
      .applyQuaternion(worldRotation)
      .add(new THREE.Vector3(...basis.originMm))
      .toArray() as Vec3;
    result.rotors = preparation.rotors.map((rotor) => ({
      ...rotor,
      axisWorldMm: shiftedPoint(rotor.axisWorldMm),
      parts: rotor.parts.map(shiftedPart),
    }));
    result.loads = preparation.loads.map((load) => ({
      ...load,
      crankCenterWorldMm: shiftedPoint(load.crankCenterWorldMm),
      initialCrankPinWorldMm: shiftedPoint(load.initialCrankPinWorldMm),
      initialSliderPinWorldMm: shiftedPoint(load.initialSliderPinWorldMm),
      guideAxisWorldUnit: [...load.guideAxisWorldUnit],
      rodParts: load.rodParts.map(shiftedPart),
      sliderParts: load.sliderParts.map(shiftedPart),
    }));
    const count = result.rotors.length;
    const frameMass = spatialBoardMass(result.frameParts, density);
    const rotorMass = result.rotors.map((rotor) => spatialBoardMass(rotor.parts, rotor.densityKgM3));
    const loadMass = result.loads.map((load) => ({
      rod: spatialBoardMass(load.rodParts, load.densityKgM3),
      slider: spatialBoardMass(load.sliderParts, load.densityKgM3),
    }));
    const body = (id: string, mass: SpatialBoardMass): FloatingBodyKinematics => ({
      id,
      partIds: [...mass.partIds],
      massKg: mass.massKg,
      centerFrameMm: [...mass.centerMm],
      rotationDeltaFrame: [0, 0, 0, 1],
      inertiaAtCenterFrameKgMm2: mass.inertiaAtCenterKgMm2.map((row) => [...row]),
      linearJacobianFrameMmPerRad: Array.from({ length: count }, () => [0, 0, 0]),
      angularJacobianFramePerRad: Array.from({ length: count }, () => [0, 0, 0]),
      linearJacobianDerivativeFrameMmPerRad2: Array.from({ length: count }, () =>
        Array.from({ length: count }, () => [0, 0, 0]),
      ),
      angularJacobianDerivativeFramePerRad2: Array.from({ length: count }, () =>
        Array.from({ length: count }, () => [0, 0, 0]),
      ),
    });
    const rotorDefinitions = result.rotors.map((rotor) => ({
      id: rotor.id,
      axis: [...rotor.axisWorldMm] as Vec2,
    }));
    const frameBodyId = frameBody.id;
    const loadDefinitions = result.loads.map((load) => ({
      ...load,
      rodBodyId: data.sliderCranks.find((link) => link.id === load.id)!.rodBodyId,
      sliderBodyId: data.sliderCranks.find((link) => link.id === load.id)!.sliderBodyId,
      crankCenterWorldMm: [...load.crankCenterWorldMm] as Vec2,
      guideAxisWorldUnit: [...load.guideAxisWorldUnit] as Vec2,
      initialCrankPinWorldMm: [...load.initialCrankPinWorldMm] as Vec2,
      initialSliderPinWorldMm: [...load.initialSliderPinWorldMm] as Vec2,
    }));
    result.sourcePartIds = [
      ...frameMass.partIds,
      ...rotorMass.flatMap((mass) => mass.partIds),
      ...loadMass.flatMap((mass) => [...mass.rod.partIds, ...mass.slider.partIds]),
    ];
    if (
      new Set(result.sourcePartIds).size !== result.sourcePartIds.length ||
      result.sourcePartIds.length !==
        mechanism.bodyIds.reduce(
          (sum, id) => sum + data.bodies.find((body) => body.id === id)!.partIds.length,
          0,
        )
    ) {
      throw new Error('Floating board mass membership is duplicated or incomplete.');
    }
    result.evaluateBodies = (angles) => {
      vec(angles, count, 'Actual independent shaft angles');
      const bodies = [body(frameBodyId, frameMass)];
      rotorDefinitions.forEach((rotor, i) => {
        const mass = rotorMass[i];
        const pose = body(rotor.id, mass);
        const r = zRotation(angles[i]);
        const lever = mv(r, [mass.centerMm[0] - rotor.axis[0], mass.centerMm[1] - rotor.axis[1], 0]);
        pose.centerFrameMm = [rotor.axis[0] + lever[0], rotor.axis[1] + lever[1], mass.centerMm[2]];
        pose.inertiaAtCenterFrameKgMm2 = rotateTensor(r, mass.inertiaAtCenterKgMm2);
        pose.rotationDeltaFrame = new THREE.Quaternion()
          .setFromAxisAngle(new THREE.Vector3(0, 0, 1), angles[i])
          .toArray() as UnitQuaternion;
        pose.linearJacobianFrameMmPerRad[i] = [-lever[1], lever[0], 0];
        pose.linearJacobianDerivativeFrameMmPerRad2[i][i] = [-lever[0], -lever[1], 0];
        pose.angularJacobianFramePerRad[i] = [0, 0, 1];
        bodies.push(pose);
      });
      loadDefinitions.forEach((load, index) => {
        const i = rotorDefinitions.findIndex((rotor) => rotor.id === load.rotorId);
        const theta = load.initialCrankAngleRad + angles[i];
        const radius = load.crankRadiusMm;
        const length = load.rodLengthMm;
        const s = Math.sin(theta);
        const c = Math.cos(theta);
        const d = load.offsetMm - radius * s;
        const h =
          (load.branch === 'positive' ? 1 : -1) *
          Math.sqrt(length - Math.abs(d)) *
          Math.sqrt(length + Math.abs(d));
        if (!Number.isFinite(h) || Math.abs(h) <= 1e-10) {
          throw new Error('Real floating linkage lost reversible pin closure.');
        }
        const beta = Math.atan2(d, h);
        const xp = -radius * s + (d * radius * c) / h;
        const xpp =
          -radius * c +
          (-(radius ** 2) * c ** 2 - d * radius * s) / h -
          (d ** 2 * radius ** 2 * c ** 2) / h ** 3;
        const bp = (-radius * c) / h;
        const bpp = (radius * s) / h + (d * radius ** 2 * c ** 2) / h ** 3;
        const u = load.guideAxisWorldUnit;
        const v: Vec2 = [-u[1], u[0]];
        const mass = loadMass[index];
        const initialDelta: Vec2 = [
          load.initialSliderPinWorldMm[0] - load.initialCrankPinWorldMm[0],
          load.initialSliderPinWorldMm[1] - load.initialCrankPinWorldMm[1],
        ];
        const beta0 = Math.atan2(dot(initialDelta, v), dot(initialDelta, u));
        const rodRotation = zRotation(beta - beta0);
        const lever = mv(rodRotation, [
          mass.rod.centerMm[0] - load.initialCrankPinWorldMm[0],
          mass.rod.centerMm[1] - load.initialCrankPinWorldMm[1],
          0,
        ]);
        const pin: Vec3 = [
          load.crankCenterWorldMm[0] + radius * (u[0] * c + v[0] * s),
          load.crankCenterWorldMm[1] + radius * (u[1] * c + v[1] * s),
          mass.rod.centerMm[2],
        ];
        const pinV: Vec3 = [radius * (-u[0] * s + v[0] * c), radius * (-u[1] * s + v[1] * c), 0];
        const pinA: Vec3 = [-radius * (u[0] * c + v[0] * s), -radius * (u[1] * c + v[1] * s), 0];
        const rod = body(load.rodBodyId, mass.rod);
        const slider = body(load.sliderBodyId, mass.slider);
        rod.centerFrameMm = add(pin, lever);
        rod.inertiaAtCenterFrameKgMm2 = rotateTensor(rodRotation, mass.rod.inertiaAtCenterKgMm2);
        rod.rotationDeltaFrame = new THREE.Quaternion()
          .setFromAxisAngle(new THREE.Vector3(0, 0, 1), beta - beta0)
          .toArray() as UnitQuaternion;
        rod.linearJacobianFrameMmPerRad[i] = add(pinV, scale(cross([0, 0, 1], lever), bp));
        rod.linearJacobianDerivativeFrameMmPerRad2[i][i] = add(
          add(pinA, scale(cross([0, 0, 1], lever), bpp)),
          scale(cross([0, 0, 1], cross([0, 0, 1], lever)), bp ** 2),
        );
        rod.angularJacobianFramePerRad[i] = [0, 0, bp];
        rod.angularJacobianDerivativeFramePerRad2[i][i] = [0, 0, bpp];
        const initialX =
          (load.initialSliderPinWorldMm[0] - load.crankCenterWorldMm[0]) * u[0] +
          (load.initialSliderPinWorldMm[1] - load.crankCenterWorldMm[1]) * u[1];
        const deltaX = radius * c + h - initialX;
        slider.centerFrameMm = add(mass.slider.centerMm, [u[0] * deltaX, u[1] * deltaX, 0]);
        slider.linearJacobianFrameMmPerRad[i] = [u[0] * xp, u[1] * xp, 0];
        slider.linearJacobianDerivativeFrameMmPerRad2[i][i] = [u[0] * xpp, u[1] * xpp, 0];
        bodies.push(rod, slider);
      });
      return bodies;
    };
    assembleFloatingMass(
      result.evaluateBodies(Array<number>(count).fill(0)),
      result.baseRotationWorld,
      Array<number>(6 + count).fill(0),
    );
    compiledGroundGeometry.set(result, {
      frameBodyId,
      parts: [
        ...result.frameParts,
        ...result.rotors.flatMap((rotor) => rotor.parts),
        ...result.loads.flatMap((load) => [...load.rodParts, ...load.sliderParts]),
      ].map((part) => copyPart(part, [...part.position], [...part.rotation])),
      rotorDefinitions: rotorDefinitions.map((rotor) => ({ id: rotor.id, axisWorldMm: [...rotor.axis] })),
      loads: loadDefinitions.map((load) => ({
        ...load,
        rodParts: load.rodParts.map((part) => copyPart(part, [...part.position], [...part.rotation])),
        sliderParts: load.sliderParts.map((part) => copyPart(part, [...part.position], [...part.rotation])),
      })),
      evaluateBodies: result.evaluateBodies,
      motor: { ...result.motor! },
      densityKgM3: density,
      driveReaction: options.driveReaction,
    });
    result.status = 'ready';
    return result;
  } catch (error) {
    result.reason = (error as Error).message;
    result.evaluateBodies = undefined;
    return result;
  }
}

export interface FloatingSurfacePoint {
  partId: string;
  pointInitialFrameMm: Vec3;
}
export interface FloatingBodySurface {
  bodyId: string;
  partIds: string[];
  centerInitialFrameMm: Vec3;
  radiusFromCenterMm: number;
  points: FloatingSurfacePoint[];
}

/** The lowest point of an extruded cut polygon against a plane occurs on its
 * actual exterior vertices. Interior holes do not create material below that
 * exterior support. This sampling is exact for a flat ground plane, not a
 * replacement solid hull for gear/shaft collision or mass. */
export function floatingMechanismSurfaces(preparation: PreparedFloatingMechanism): FloatingBodySurface[] {
  const geometry = compiledGroundGeometry.get(preparation);
  if (preparation.status !== 'ready' || !geometry) {
    throw new Error('Actual floating mass/constraint preparation has not completed.');
  }
  if (geometry.surfaces) {
    return geometry.surfaces;
  }
  const bodies = geometry.evaluateBodies(Array<number>(independentCoordinates(geometry)).fill(0));
  const parts = geometry.parts;
  const surfaces = bodies.map((body) => {
    const points: FloatingSurfacePoint[] = [];
    for (const part of parts.filter((part) => body.partIds.includes(part.id))) {
      for (const point of normalizeProfile(part).outline) {
        for (const side of [-1, 1]) {
          points.push({
            partId: part.id,
            pointInitialFrameMm: localToWorld(part, [point[0], point[1], (side * part.thickness) / 2]),
          });
        }
      }
    }
    if (!points.length) {
      throw new Error('A real floating body has no actual exterior support geometry.');
    }
    const radius = points.reduce(
      (maximum, point) =>
        Math.max(maximum, Math.hypot(...sub(point.pointInitialFrameMm, body.centerFrameMm))),
      0,
    );
    finite(radius, 'Actual board body radius');
    return {
      bodyId: body.id,
      partIds: [...body.partIds],
      centerInitialFrameMm: [...body.centerFrameMm] as Vec3,
      radiusFromCenterMm: radius,
      points,
    };
  });
  for (const surface of surfaces) {
    for (const point of surface.points) {
      Object.freeze(point.pointInitialFrameMm);
      Object.freeze(point);
      actualSurfacePoints.set(point, surface);
    }
    Object.freeze(surface.points);
    Object.freeze(surface.partIds);
    Object.freeze(surface.centerInitialFrameMm);
    Object.freeze(surface);
  }
  Object.freeze(surfaces);
  geometry.surfaces = surfaces;
  return surfaces;
}

/** Actual rigid-body surface point and complete generalized contact Jacobian.
 * The real body c(q), c-prime and angular derivatives come from the compiler;
 * base translation and all three base rotations remain independent. */
export function floatingSurfacePointState(
  body: FloatingBodyKinematics,
  surface: FloatingBodySurface,
  point: FloatingSurfacePoint,
  basePositionWorldMm: Vec3,
  baseRotationWorld: UnitQuaternion,
  directionWorldUnit: Vec3,
) {
  if (
    actualSurfacePoints.get(point) !== surface ||
    body.id !== surface.bodyId ||
    !body.partIds.includes(point.partId) ||
    !surface.partIds.includes(point.partId) ||
    !body.rotationDeltaFrame
  ) {
    throw new Error('Surface point/body mapping lacks actual board provenance or rigid pose.');
  }
  vec(basePositionWorldMm, 3, 'Base world position');
  vec(point.pointInitialFrameMm, 3, 'Actual cut surface point');
  vec(directionWorldUnit, 3, 'World contact direction');
  if (Math.abs(Math.hypot(...directionWorldUnit) - 1) > 1e-12) {
    throw new Error('Actual contact direction must be unit length.');
  }
  const bodyRotation = rotation(body.rotationDeltaFrame);
  const baseRotation = rotation(baseRotationWorld);
  const leverFrame = mv(bodyRotation, sub(point.pointInitialFrameMm, surface.centerInitialFrameMm));
  const pointFrame = add(body.centerFrameMm, leverFrame);
  const leverWorld = mv(baseRotation, pointFrame);
  const pointWorld = add(basePositionWorldMm, leverWorld);
  const angularBase = cross(leverWorld, directionWorldUnit);
  const jacobian = [...directionWorldUnit, ...angularBase];
  const pointDerivatives = body.linearJacobianFrameMmPerRad.map((linear, i) =>
    add(linear, cross(body.angularJacobianFramePerRad[i], leverFrame)),
  );
  for (const derivative of pointDerivatives) {
    jacobian.push(dot(directionWorldUnit, mv(baseRotation, derivative)));
  }
  [...pointWorld, ...jacobian].forEach((value) => finite(value, 'Actual cut point contact mapping'));
  return {
    partId: point.partId,
    bodyId: body.id,
    pointFrameMm: pointFrame,
    pointWorldMm: pointWorld,
    jacobian,
    pointDerivativesFrameMmPerRad: pointDerivatives,
  };
}

export interface FloatingPoseState {
  positionWorldMm: Vec3;
  rotationWorld: UnitQuaternion;
  angleDeltaRad: number[];
}
/** Analytic whole-range derivative bounds for each actual G1 point. The bound
 * never borrows an ideal tooth ratio and never samples endpoints to guess a
 * derivative maximum. */
function groundPointBounds(
  preparation: PreparedFloatingMechanism,
  surface: FloatingBodySurface,
  point: FloatingSurfacePoint,
  delta: readonly number[],
) {
  const geometry = compiledGroundGeometry.get(preparation);
  if (!geometry) {
    throw new Error('Missing actual compiled ground geometry.');
  }
  const p = point.pointInitialFrameMm;
  if (geometry.pinClosure) {
    vec(delta, 1, 'Actual four-bar point interval');
    return geometry.pinClosure.pointMotionBounds(surface.bodyId, p, delta[0]);
  }
  if (surface.bodyId === geometry.frameBodyId) {
    return { norm: Math.hypot(...p), first: 0, second: 0 };
  }
  const rotorIndex = geometry.rotorDefinitions!.findIndex((rotor) => rotor.id === surface.bodyId);
  if (rotorIndex >= 0) {
    const axis = geometry.rotorDefinitions![rotorIndex].axisWorldMm;
    const radius = Math.hypot(p[0] - axis[0], p[1] - axis[1]);
    return {
      norm: Math.hypot(axis[0], axis[1], p[2]) + radius,
      first: radius * Math.abs(delta[rotorIndex]),
      second: radius * delta[rotorIndex] ** 2,
    };
  }
  for (const load of geometry.loads!) {
    const rod =
      surface.partIds.length === load.rodParts.length &&
      surface.partIds.every((id) => load.rodParts.some((part) => part.id === id));
    const slider =
      surface.partIds.length === load.sliderParts.length &&
      surface.partIds.every((id) => load.sliderParts.some((part) => part.id === id));
    if (!rod && !slider) {
      continue;
    }
    const i = geometry.rotorDefinitions!.findIndex((rotor) => rotor.id === load.rotorId);
    const radius = load.crankRadiusMm;
    const length = load.rodLengthMm;
    const dmax = Math.abs(load.offsetMm) + radius;
    const hmin = Math.sqrt(length - dmax) * Math.sqrt(length + dmax);
    if (i < 0 || !Number.isFinite(hmin) || hmin <= 1e-10) {
      throw new Error('Actual linked ground-point trajectory has no proven reversible closure.');
    }
    if (rod) {
      const lever = Math.hypot(p[0] - load.initialCrankPinWorldMm[0], p[1] - load.initialCrankPinWorldMm[1]);
      const bp = radius / hmin;
      const bpp = radius / hmin + (dmax * radius ** 2) / hmin ** 3;
      return {
        norm: Math.hypot(load.crankCenterWorldMm[0], load.crankCenterWorldMm[1], p[2]) + radius + lever,
        first: (radius + lever * bp) * Math.abs(delta[i]),
        second: (radius + lever * (bpp + bp ** 2)) * delta[i] ** 2,
      };
    }
    const initialX =
      (load.initialSliderPinWorldMm[0] - load.crankCenterWorldMm[0]) * load.guideAxisWorldUnit[0] +
      (load.initialSliderPinWorldMm[1] - load.crankCenterWorldMm[1]) * load.guideAxisWorldUnit[1];
    const xp = radius + (dmax * radius) / hmin;
    const xpp = radius + (radius ** 2 + dmax * radius) / hmin + (dmax ** 2 * radius ** 2) / hmin ** 3;
    return {
      norm: Math.hypot(...p) + radius + length + Math.abs(initialX),
      first: xp * Math.abs(delta[i]),
      second: xpp * delta[i] ** 2,
    };
  }
  throw new Error('The actual body has no supported analytic ground trajectory.');
}

/** Entire flat-ground interval proof for the DECLARED accepted interpolation:
 * linear base translation, shortest-arc base rotation, independent linear q.
 * A caller must reject base drifts >= pi before using this certificate.
 * |p''| <= theta^2|c| + 2 theta|c'| + |c''| gives the endpoint chord error /8.
 * A failing bound is incomplete, never interpreted as absence of penetration. */
export function certifyFloatingGroundInterval(
  preparation: PreparedFloatingMechanism,
  surfaces: readonly FloatingBodySurface[],
  from: FloatingPoseState,
  to: FloatingPoseState,
  groundYmm: number,
  options: { baseSweepAngleRad: number; roundoffToleranceMm?: number; maximumPointGapErrorMm?: number },
) {
  finite(groundYmm, 'Actual ground plane');
  const tolerance = options.roundoffToleranceMm ?? 1e-10;
  if (
    !Number.isFinite(tolerance) ||
    tolerance < 0 ||
    tolerance > 1e-8 ||
    !Number.isFinite(options.baseSweepAngleRad) ||
    options.baseSweepAngleRad < 0 ||
    options.baseSweepAngleRad >= Math.PI ||
    (options.maximumPointGapErrorMm !== undefined &&
      (!Number.isFinite(options.maximumPointGapErrorMm) || options.maximumPointGapErrorMm < 0))
  ) {
    throw new Error(
      'Ground geometry bounds need a declared sub-pi base sweep and microscopic finite roundoff only.',
    );
  }
  const geometry = compiledGroundGeometry.get(preparation);
  if (preparation.status !== 'ready' || !geometry || surfaces !== floatingMechanismSurfaces(preparation)) {
    throw new Error('Ground trajectory needs the complete immutable actual board surface set.');
  }
  vec(from.positionWorldMm, 3, 'Ground interval start position');
  vec(to.positionWorldMm, 3, 'Ground interval end position');
  rotation(from.rotationWorld);
  rotation(to.rotationWorld);
  vec(from.angleDeltaRad, independentCoordinates(geometry), 'Ground interval start actual angles');
  vec(to.angleDeltaRad, independentCoordinates(geometry), 'Ground interval end actual angles');
  const qa = new THREE.Quaternion(...from.rotationWorld);
  const qb = new THREE.Quaternion(...to.rotationWorld);
  const deltaRotation = qb.multiply(qa.invert());
  const angle =
    2 * Math.atan2(Math.hypot(deltaRotation.x, deltaRotation.y, deltaRotation.z), Math.abs(deltaRotation.w));
  if (Math.abs(angle - options.baseSweepAngleRad) > 1e-12) {
    throw new Error(
      'Declared base sweep disagrees with the accepted shortest-rotation path; no hidden full-turn interpolation is allowed.',
    );
  }
  const delta = to.angleDeltaRad.map((value, i) => value - from.angleDeltaRad[i]);
  const startBodies = geometry.evaluateBodies(from.angleDeltaRad);
  const endBodies = geometry.evaluateBodies(to.angleDeltaRad);
  let certifiedPoints = 0;
  let minimumProvenGapMm = Infinity;
  let maximumChordErrorMm = 0;
  for (const surface of surfaces) {
    const a = startBodies.find((body) => body.id === surface.bodyId);
    const b = endBodies.find((body) => body.id === surface.bodyId);
    if (!a || !b) {
      throw new Error('Ground certificate has stale actual body/board provenance.');
    }
    // Exact rigid-body sphere superset around the real profile-derived CM.
    // Clear bodies certify all actual surface points without allocating a
    // transformed polygon for every frame. Nothing is removed from the BOM.
    const centrePoint: FloatingSurfacePoint = {
      partId: surface.partIds[0],
      pointInitialFrameMm: surface.centerInitialFrameMm,
    };
    const centreBound = groundPointBounds(preparation, surface, centrePoint, delta);
    const centreError =
      (angle ** 2 * centreBound.norm + 2 * angle * centreBound.first + centreBound.second) / 8 +
      (options.maximumPointGapErrorMm ?? 0);
    const worldA = add(from.positionWorldMm, mv(rotation(from.rotationWorld), a.centerFrameMm));
    const worldB = add(to.positionWorldMm, mv(rotation(to.rotationWorld), b.centerFrameMm));
    const sphereGap = Math.min(worldA[1], worldB[1]) - groundYmm - surface.radiusFromCenterMm - centreError;
    finite(sphereGap, 'Proven rigid-body ground envelope');
    if (sphereGap >= -tolerance) {
      certifiedPoints += surface.points.length;
      minimumProvenGapMm = Math.min(minimumProvenGapMm, sphereGap);
      maximumChordErrorMm = Math.max(maximumChordErrorMm, centreError);
      continue;
    }
    for (const point of surface.points) {
      const start = floatingSurfacePointState(
        a,
        surface,
        point,
        from.positionWorldMm,
        from.rotationWorld,
        [0, 1, 0],
      );
      const end = floatingSurfacePointState(
        b,
        surface,
        point,
        to.positionWorldMm,
        to.rotationWorld,
        [0, 1, 0],
      );
      const bound = groundPointBounds(preparation, surface, point, delta);
      const chordError =
        (angle ** 2 * bound.norm + 2 * angle * bound.first + bound.second) / 8 +
        (options.maximumPointGapErrorMm ?? 0);
      const gap = Math.min(start.pointWorldMm[1], end.pointWorldMm[1]) - groundYmm - chordError;
      finite(chordError, 'Proven ground chord error');
      finite(gap, 'Proven ground gap');
      maximumChordErrorMm = Math.max(maximumChordErrorMm, chordError);
      minimumProvenGapMm = Math.min(minimumProvenGapMm, gap);
      if (gap < -tolerance) {
        return {
          status: 'incomplete' as const,
          reason: 'An entire actual board/ground interval is not certified.',
          partId: point.partId,
          bodyId: surface.bodyId,
          certifiedPoints,
          minimumProvenGapMm,
          maximumChordErrorMm,
          scope:
            'Continuous flat-ground material separation for declared linear-base/shortest-rotation/independent-linear-angle interpolation only.',
        };
      }
      certifiedPoints++;
    }
  }
  if (!certifiedPoints) {
    throw new Error('Ground trajectory has no actual material surface points.');
  }
  return {
    status: 'passed' as const,
    certifiedPoints,
    minimumProvenGapMm,
    maximumChordErrorMm,
    scope:
      'Continuous flat-ground material separation for declared linear-base/shortest-rotation/independent-linear-angle interpolation only; not an energy, friction or free-world stability pass.',
  };
}

export interface FloatingPhysicsOptions {
  durationSec: number;
  groundYmm: number;
  groundFrictionCoefficient: number;
  /** Diagnostic energy gauge only; it never moves material or the ground. */
  potentialEnergyReferenceHeightMm?: number;
  targetAngularVelocityRadPerSec?: number;
  stepSec?: number;
  minimumInputTurns?: number;
  maximumCorrectionMm?: number;
  maximumProjectionIterations?: number;
  maximumRelativeEnergyResidual?: number;
  maximumRelativeProjectionEnergyAdded?: number;
  signal?: AbortSignal;
  onStep?: (sample: FloatingPhysicsSample) => void;
}
/** Reference-independent work/gain gate. Absolute potential-energy constants
 * never enter it; height differences come from the actual body trajectories. */
export function floatingEnergyAcceptance(
  account: {
    initialKineticEnergy: number;
    finalKineticEnergy: number;
    potentialChange: number;
    motorWork: number;
    gravityWork: number;
    contactWork: number;
    positionEnergyChange: number;
    acceptedProjectionPositiveEnergy: number;
  },
  budgets: { work: number; projectionGain: number },
) {
  [...Object.values(account), ...Object.values(budgets)].forEach((value) =>
    finite(value, 'Floating physical energy acceptance'),
  );
  if (
    account.initialKineticEnergy < 0 ||
    account.finalKineticEnergy < 0 ||
    account.acceptedProjectionPositiveEnergy < 0 ||
    budgets.work < 0 ||
    budgets.projectionGain < 0
  ) {
    throw new Error('Floating energy budgets and kinetic/gain values must be nonnegative.');
  }
  const scale = Math.max(
    account.initialKineticEnergy,
    Math.abs(account.motorWork),
    Math.abs(account.gravityWork),
    Math.abs(account.contactWork),
    Math.abs(account.potentialChange),
    Number.MIN_VALUE,
  );
  const residual =
    account.finalKineticEnergy -
    account.initialKineticEnergy +
    account.potentialChange -
    account.motorWork -
    account.contactWork -
    account.positionEnergyChange;
  return {
    scale,
    physicalEnergyResidual: residual,
    relativePhysicalEnergyResidual: Math.abs(residual) / scale,
    relativeProjectionPositiveEnergy: account.acceptedProjectionPositiveEnergy / scale,
    status:
      Math.abs(residual) > scale * budgets.work
        ? ('work-failed' as const)
        : account.acceptedProjectionPositiveEnergy > scale * budgets.projectionGain
          ? ('projection-failed' as const)
          : ('passed' as const),
  };
}
/** Repair acceptance uses the actual complete constrained contact work. A
 * ground impulse cancelling an unconstrained gravity trial has negative trial
 * Delta K but does zero complete-operator work at rest; that trial loss cannot
 * erase energy added by an unrelated material position correction. */
export function acceptedFloatingProjectionEnergy(positionEnergyChange: number, completeContactWork: number) {
  finite(positionEnergyChange, 'Actual position energy change');
  finite(completeContactWork, 'Complete constrained contact work');
  const net = positionEnergyChange + completeContactWork;
  finite(net, 'Accepted position/contact energy change');
  return Math.max(0, net);
}
export interface FloatingPhysicsSample {
  timeSec: number;
  basePositionWorldMm: Vec3;
  baseRotationWorld: UnitQuaternion;
  angleDeltaRad: number[];
  velocity: number[];
  contactCount: number;
  correctionMm: number;
  /** Deprecated: no RATTLE velocity impulses are applied by split stabilization. */
  rattleGeneralizedImpulseKgMm: number[];
  /** Pure mass-metric configuration corrections; these are NOT applied impulses. */
  virtualPositionMetricCorrection: number[];
  virtualGroundMetricReactions: {
    id: string;
    sourcePartIds: string[];
    actualPriorImpulseKgMmPerSec: number[];
    virtualMetricReaction: number[];
  }[];
  rattleGroundReactions: {
    id: string;
    sourcePartIds: string[];
    totalImpulseKgMmPerSec: number[];
    incrementalImpulseKgMmPerSec: number[];
  }[];
}
export interface FloatingPhysicsReport {
  model: 'ideal-pin-floating-board-mechanism-ground-contact';
  status: 'passed' | 'failed' | 'incomplete' | 'cancelled';
  projectId: string;
  revision: number;
  mechanismId: string;
  sourcePartIds: string[];
  conditions: {
    driveReaction: FloatingDriveReaction;
    densityKgM3: number;
    groundYmm: number;
    groundFrictionCoefficient: number;
    toothFrictionCoefficient: 0;
    stepSec: number;
    targetAngularVelocityRadPerSec: number;
    potentialEnergyReferenceHeightMm: number;
    controller: 'bounded-proportional-velocity';
    velocityGainPerSec: number;
    positionStabilization: 'split-mass-metric-configuration';
    energyNormalization: 'absolute-actual-trajectory-work-throughput';
    contactIntegration: 'fixed-step-coupled-unilateral';
    maximumCorrectionMm: number;
    maximumRelativeEnergyResidual: number;
    maximumRelativeProjectionEnergyAdded: number;
  };
  steps: number;
  simulatedSeconds: number;
  requestedSeconds: number;
  inputTurns: number;
  requiredInputTurns: number;
  finalPose: FloatingPoseState;
  velocity: number[];
  maximumBaseDisplacementMm: number;
  maximumBaseDropMm: number;
  maximumBaseRotationRad: number;
  maximumCorrectionMm: number;
  groundCertifiedIntervals: number;
  materialCertifiedIntervals: number;
  maximumAcceptedMaterialOverlapMm: number;
  /** Counts only impulses/ticks committed after complete interval proof. */
  acceptedToothImpulseTicks: number;
  maximumAcceptedToothNormalImpulseKgMmPerSec: number;
  maximumAcceptedGroundNormalImpulseKgMmPerSec: number;
  /** Accepted-step geometric certificates offered to the unilateral solver,
   * not permanent bonds, guaranteed positive reactions or an acceptance gate. */
  acceptedContactContinuationCertificates: number;
  acceptedContactContinuationIntervals: number;
  /** Deprecated, zero for split configuration stabilization. */
  acceptedRattleProjectionCount: number;
  acceptedPositionStabilizationCount: number;
  initialTotalEnergyKgMm2PerSec2: number;
  finalTotalEnergyKgMm2PerSec2: number;
  initialKineticEnergyKgMm2PerSec2: number;
  finalKineticEnergyKgMm2PerSec2: number;
  potentialEnergyChangeKgMm2PerSec2: number;
  motorWorkKgMm2PerSec2: number;
  gravityWorkKgMm2PerSec2: number;
  biasWorkKgMm2PerSec2: number;
  contactWorkKgMm2PerSec2: number;
  inertiaGeometryEnergyChangeKgMm2PerSec2: number;
  positionEnergyChangeKgMm2PerSec2: number;
  positionPositiveEnergyKgMm2PerSec2: number;
  potentialDriftChangeKgMm2PerSec2: number;
  postPositionContactKineticEnergyChangeKgMm2PerSec2: number;
  acceptedProjectionPositiveEnergyKgMm2PerSec2: number;
  discreteEnergyResidualKgMm2PerSec2: number;
  physicalEnergyResidualKgMm2PerSec2: number;
  relativePhysicalEnergyResidual: number;
  relativeProjectionPositiveEnergy: number;
  /** Independently measured torque/displacement and material-height work; repairs are excluded. */
  trajectoryMotorWorkKgMm2PerSec2: number;
  trajectoryMotorPositiveWorkKgMm2PerSec2: number;
  trajectoryMotorNegativeWorkKgMm2PerSec2: number;
  trajectoryMotorAbsoluteWorkKgMm2PerSec2: number;
  trajectoryGravityWorkKgMm2PerSec2: number;
  trajectoryGravityPositiveWorkKgMm2PerSec2: number;
  trajectoryGravityNegativeWorkKgMm2PerSec2: number;
  trajectoryGravityAbsoluteWorkKgMm2PerSec2: number;
  energyReferenceKgMm2PerSec2: number;
  independentTrajectoryEnergyResidualKgMm2PerSec2: number;
  relativeTrajectoryEnergyResidual: number;
  relativeMotorTrajectoryWorkDiscrepancy: number;
  relativeGravityTrajectoryWorkDiscrepancy: number;
  maximumSingleStepWorkResidualRatio: number;
  maximumSingleStepRepairGainRatio: number;
  singleStepEnergyCertifiedIntervals: number;
  trajectoryWorkCertifiedIntervals: number;
  positiveContactWorkKgMm2PerSec2: number;
  energyFailure?: {
    scope: 'single-step' | 'cumulative';
    proposedTimeSec: number;
    assessment: ReturnType<typeof assessFloatingTrajectoryEnergy>;
  };
  elapsedMs: number;
  problem?: { code: string; message: string; partId?: string; timeSec: number };
  scope: string;
  diagnosticContact?: ReturnType<typeof solveFloatingContacts>['diagnosticContact'];
  positionDiagnostic?: {
    stickingReason?: string;
    matrix: number[][];
    constraints: { jacobian: number[]; gapMm: number; toleranceMm: number; kind: string }[];
    ground: { contact: FloatingContactConstraint; impulseKgMmPerSec: [number, number, number] }[];
    velocity: number[];
    stickingW?: number[][];
    stickingMultipliers?: number[];
  };
  pinClosure?: {
    kind: 'four-real-pin-linkage';
    independentCoordinateCount: 1;
    rigidBodyCount: 4;
    materialProof: 'original-full-world-domain-and-actual-input-interval';
    toothContactsRequired: false;
    constraintSourceJointIds: [string, string, string, string];
    sourceDigest: string;
    certifiedIntervals: number;
  };
}
const quaternionAngle = (from: UnitQuaternion, to: UnitQuaternion) => {
  const delta = new THREE.Quaternion(...to).multiply(new THREE.Quaternion(...from).invert());
  return 2 * Math.atan2(Math.hypot(delta.x, delta.y, delta.z), Math.abs(delta.w));
};
function rotateBase(base: UnitQuaternion, incrementWorldRad: Vec3): UnitQuaternion {
  const magnitude = Math.hypot(...incrementWorldRad);
  if (!magnitude) {
    return [...base];
  }
  return new THREE.Quaternion()
    .setFromAxisAngle(new THREE.Vector3(...incrementWorldRad).divideScalar(magnitude), magnitude)
    .multiply(new THREE.Quaternion(...base))
    .normalize()
    .toArray() as UnitQuaternion;
}

/** Experimental full-base G1 integrator. Its successful gate must consume the
 * entire requested interval and both ground and material certificates; no
 * incomplete operator/trajectory can be committed as physical time. */
function* floatingDynamics(
  preparation: PreparedFloatingMechanism,
  options: FloatingPhysicsOptions,
): Generator<FloatingPhysicsSample, FloatingPhysicsReport, void> {
  const started = performance.now();
  const geometry = compiledGroundGeometry.get(preparation);
  if (preparation.status !== 'ready' || !geometry) {
    throw new Error('Floating physics requires complete actual assembly and mass preparation.');
  }
  const dt = options.stepSec ?? 1 / 2000;
  const duration = options.durationSec;
  const required = options.minimumInputTurns ?? 0;
  const correctionLimit = options.maximumCorrectionMm ?? 0.01;
  const projectionLimit = options.maximumProjectionIterations ?? 30;
  const workBudget = options.maximumRelativeEnergyResidual ?? 0.02;
  const projectionBudget = options.maximumRelativeProjectionEnergyAdded ?? 0.0005;
  const target = options.targetAngularVelocityRadPerSec ?? geometry.motor.targetAngularVelocityRadPerSec;
  const groundY = options.groundYmm;
  const mu = options.groundFrictionCoefficient;
  const energyReference = options.potentialEnergyReferenceHeightMm ?? groundY;
  [
    dt,
    duration,
    required,
    correctionLimit,
    workBudget,
    projectionBudget,
    target,
    groundY,
    mu,
    energyReference,
  ].forEach((value) => finite(value, 'Floating simulation condition'));
  if (
    dt <= 0 ||
    duration <= 0 ||
    required < 0 ||
    correctionLimit <= 0 ||
    workBudget < 0 ||
    projectionBudget < 0 ||
    mu < 0 ||
    !Number.isSafeInteger(projectionLimit) ||
    projectionLimit < 1
  ) {
    throw new Error('Floating simulation has invalid explicit numeric conditions.');
  }
  const surfaces = floatingMechanismSurfaces(preparation);
  const count = independentCoordinates(geometry);
  const initialBodies = geometry.evaluateBodies(Array<number>(count).fill(0));
  const n = 6 + count;
  const input =
    geometry.pinClosure?.inputCoordinate ??
    geometry.rotorDefinitions!.findIndex((rotor) => rotor.id === geometry.motor.rotorId);
  if (input < 0) {
    throw new Error('Actual floating input shaft is absent.');
  }
  const allRotors = geometry.pinClosure
    ? []
    : geometry.rotorDefinitions!.map((definition) =>
        planarBoundaryGeometry.prepare({
          id: definition.id,
          axisWorldMm: definition.axisWorldMm,
          densityKgM3: geometry.densityKgM3,
          parts: geometry.parts.filter((part) =>
            initialBodies.find((body) => body.id === definition.id)!.partIds.includes(part.id),
          ),
        }),
      );
  const pairs: [number, number][] = [];
  for (let a = 0; a < allRotors.length; a++) {
    for (let b = a + 1; b < allRotors.length; b++) {
      pairs.push([a, b]);
    }
  }
  const active = new Set<string>();
  for (const [a, b] of pairs) {
    for (const sa of allRotors[a].shapes) {
      for (const sb of allRotors[b].shapes) {
        if (
          Math.min(sa.zmax, sb.zmax) <= Math.max(sa.zmin, sb.zmin) + 1e-10 ||
          Math.hypot(
            allRotors[a].axis[0] - allRotors[b].axis[0],
            allRotors[a].axis[1] - allRotors[b].axis[1],
          ) >
            sa.radius + sb.radius + 0.0030000001
        ) {
          continue;
        }
        active.add(sa.partId);
        active.add(sb.partId);
      }
    }
  }
  const rotors = allRotors.map((rotor) => ({
    ...rotor,
    shapes: rotor.shapes.filter((shape) => active.has(shape.partId)),
  }));
  let pose: FloatingPoseState = {
    positionWorldMm: [...preparation.basePositionWorldMm],
    rotationWorld: [...preparation.baseRotationWorld],
    angleDeltaRad: Array<number>(count).fill(0),
  };
  let velocity = Array<number>(n).fill(0);
  const bodiesAt = (state: FloatingPoseState) => geometry.evaluateBodies(state.angleDeltaRad);
  const systemAt = (state: FloatingPoseState, v: readonly number[]) =>
    assembleFloatingMass(bodiesAt(state), state.rotationWorld, v);
  const bodyHeight = (state: FloatingPoseState, body: FloatingBodyKinematics) =>
    add(state.positionWorldMm, mv(rotation(state.rotationWorld), body.centerFrameMm))[1];
  const potential = (state: FloatingPoseState) =>
    bodiesAt(state).reduce(
      (sum, body) => sum + body.massKg * 9810 * (bodyHeight(state, body) - energyReference),
      0,
    );
  const potentialChange = (from: FloatingPoseState, to: FloatingPoseState) => {
    const oldBodies = bodiesAt(from);
    const newBodies = bodiesAt(to);
    return newBodies.reduce(
      (sum, body, i) => sum + body.massKg * 9810 * (bodyHeight(to, body) - bodyHeight(from, oldBodies[i])),
      0,
    );
  };
  const totalEnergy = (state: FloatingPoseState, v: readonly number[]) =>
    systemAt(state, v).kineticEnergyKgMm2PerSec2 + potential(state);
  const initialPose: FloatingPoseState = {
    positionWorldMm: [...pose.positionWorldMm],
    rotationWorld: [...pose.rotationWorld],
    angleDeltaRad: [...pose.angleDeltaRad],
  };
  const initialKineticEnergy = systemAt(pose, velocity).kineticEnergyKgMm2PerSec2;
  // Cumulative error and actual work throughput share the same time window.
  // Braking cannot erase already traversed work, and an arbitrary PE gauge
  // cannot pay for numerical repair. Every individual step is checked too.
  let trajectoryWork = emptyTrajectoryWork();
  const totalEnergyChange = (state: FloatingPoseState, v: readonly number[]) =>
    systemAt(state, v).kineticEnergyKgMm2PerSec2 - initialKineticEnergy + potentialChange(initialPose, state);
  const report: FloatingPhysicsReport = {
    model: 'ideal-pin-floating-board-mechanism-ground-contact',
    status: 'incomplete',
    projectId: preparation.projectId,
    revision: preparation.revision,
    mechanismId: preparation.mechanismId,
    sourcePartIds: [...preparation.sourcePartIds],
    conditions: {
      driveReaction: geometry.driveReaction,
      densityKgM3: geometry.densityKgM3,
      groundYmm: groundY,
      groundFrictionCoefficient: mu,
      toothFrictionCoefficient: 0,
      stepSec: dt,
      targetAngularVelocityRadPerSec: target,
      potentialEnergyReferenceHeightMm: energyReference,
      controller: 'bounded-proportional-velocity',
      velocityGainPerSec: geometry.motor.velocityGainPerSec,
      positionStabilization: 'split-mass-metric-configuration',
      energyNormalization: 'absolute-actual-trajectory-work-throughput',
      contactIntegration: 'fixed-step-coupled-unilateral',
      maximumCorrectionMm: correctionLimit,
      maximumRelativeEnergyResidual: workBudget,
      maximumRelativeProjectionEnergyAdded: projectionBudget,
    },
    steps: 0,
    simulatedSeconds: 0,
    requestedSeconds: duration,
    inputTurns: 0,
    requiredInputTurns: required,
    finalPose: pose,
    velocity,
    maximumBaseDisplacementMm: 0,
    maximumBaseDropMm: 0,
    maximumBaseRotationRad: 0,
    maximumCorrectionMm: 0,
    groundCertifiedIntervals: 0,
    materialCertifiedIntervals: 0,
    maximumAcceptedMaterialOverlapMm: 0,
    acceptedToothImpulseTicks: 0,
    maximumAcceptedToothNormalImpulseKgMmPerSec: 0,
    maximumAcceptedGroundNormalImpulseKgMmPerSec: 0,
    acceptedRattleProjectionCount: 0,
    acceptedPositionStabilizationCount: 0,
    initialTotalEnergyKgMm2PerSec2: totalEnergy(pose, velocity),
    finalTotalEnergyKgMm2PerSec2: 0,
    motorWorkKgMm2PerSec2: 0,
    gravityWorkKgMm2PerSec2: 0,
    biasWorkKgMm2PerSec2: 0,
    contactWorkKgMm2PerSec2: 0,
    initialKineticEnergyKgMm2PerSec2: initialKineticEnergy,
    finalKineticEnergyKgMm2PerSec2: initialKineticEnergy,
    potentialEnergyChangeKgMm2PerSec2: 0,
    inertiaGeometryEnergyChangeKgMm2PerSec2: 0,
    positionEnergyChangeKgMm2PerSec2: 0,
    positionPositiveEnergyKgMm2PerSec2: 0,
    potentialDriftChangeKgMm2PerSec2: 0,
    postPositionContactKineticEnergyChangeKgMm2PerSec2: 0,
    acceptedProjectionPositiveEnergyKgMm2PerSec2: 0,
    discreteEnergyResidualKgMm2PerSec2: 0,
    physicalEnergyResidualKgMm2PerSec2: 0,
    relativePhysicalEnergyResidual: 0,
    relativeProjectionPositiveEnergy: 0,
    elapsedMs: 0,
    trajectoryMotorWorkKgMm2PerSec2: 0,
    trajectoryMotorPositiveWorkKgMm2PerSec2: 0,
    trajectoryMotorNegativeWorkKgMm2PerSec2: 0,
    trajectoryMotorAbsoluteWorkKgMm2PerSec2: 0,
    trajectoryGravityWorkKgMm2PerSec2: 0,
    trajectoryGravityPositiveWorkKgMm2PerSec2: 0,
    trajectoryGravityNegativeWorkKgMm2PerSec2: 0,
    trajectoryGravityAbsoluteWorkKgMm2PerSec2: 0,
    energyReferenceKgMm2PerSec2: 0,
    independentTrajectoryEnergyResidualKgMm2PerSec2: 0,
    relativeTrajectoryEnergyResidual: 0,
    relativeMotorTrajectoryWorkDiscrepancy: 0,
    relativeGravityTrajectoryWorkDiscrepancy: 0,
    maximumSingleStepWorkResidualRatio: 0,
    maximumSingleStepRepairGainRatio: 0,
    singleStepEnergyCertifiedIntervals: 0,
    trajectoryWorkCertifiedIntervals: 0,
    positiveContactWorkKgMm2PerSec2: 0,
    acceptedContactContinuationCertificates: 0,
    acceptedContactContinuationIntervals: 0,
    scope:
      'Full six free base coordinates, every actual board mass/hole/3D inertia, independent shaft DOFs and exact ideal actual-pin/guide linkage mass. Flat rigid ground has declared unmeasured Coulomb friction; teeth use true frictionless normal geometry. No fixed frame or ideal tooth-ratio/output velocity constraint. Ideal centred pin/bearing/guide rigidity, uniform density and glue strength are explicit uncalibrated assumptions. This restricted numerical model is not a wood/glue-strength or machining-error certificate.',
  };
  if (geometry.pinClosure) {
    report.pinClosure = {
      kind: 'four-real-pin-linkage',
      independentCoordinateCount: 1,
      rigidBodyCount: 4,
      materialProof: 'original-full-world-domain-and-actual-input-interval',
      toothContactsRequired: false,
      constraintSourceJointIds: [...geometry.pinClosure.constraintSourceJointIds],
      sourceDigest: geometry.pinClosure.sourceDigest,
      certifiedIntervals: 0,
    };
    report.scope =
      'Free 6DOF frame plus one independent input coordinate after four source-proved ideal pin closures, with all four real board bodies and their holes/3D mass retained. Dependent link motion follows those actual joints; there is no gear ratio or tooth-contact claim. Every accepted input interval stays inside the original whole-world material certificate and every real material/ground interval is checked. Uniform density, rigid glue/centred frictionless pins and unmeasured Coulomb ground are explicit assumptions; this is not a wood/glue-strength or machining-error certificate.';
  }
  report.scope +=
    ' Contacts use a fixed-step coupled unilateral approximation with a 0.003mm tooth contact skin; no exact impact event timing is claimed. Split mass-metric configuration repairs never inject velocity impulses. Every accepted step independently checks actual torque/displacement and material-height work, single-step and cumulative energy budgets, and real ground/material intervals.';
  report.scope +=
    ' Continuing tooth-force constraints require a prior resolved compressive reaction and the same actual material edge/normal transport over the certified unrepaired drift: either one real particle pair remains close or a real particle stays inside a finite rotating face and the unchanged contact band for the entire interval. No edge extension, tooth-index binding or ideal ratio is used. Unloading, new features and initial impacts retain ordinary unilateral handling; continuation counts are audit evidence, never a pass criterion.';
  const problem = (
    code: string,
    message: string,
    status: FloatingPhysicsReport['status'] = 'incomplete',
    partId?: string,
  ) => {
    report.status = status;
    report.problem ??= { code, message, partId, timeSec: report.simulatedSeconds };
  };
  const worldShapes = (state: FloatingPoseState) =>
    rotors.map((rotor, i) => planarBoundaryGeometry.worldShapes(rotor, state.angleDeltaRad[i]));
  const continuationWitnesses = new WeakMap<FloatingContactConstraint, FloatingContactWitness>();
  const contactsAt = (
    state: FloatingPoseState,
    world: PlanarWorldShape[][],
    projectedBodies = bodiesAt(state),
  ) => {
    const contacts: FloatingContactConstraint[] = [];
    for (const surface of surfaces) {
      const body = projectedBodies.find((body) => body.id === surface.bodyId)!;
      const centre = add(state.positionWorldMm, mv(rotation(state.rotationWorld), body.centerFrameMm));
      if (centre[1] - surface.radiusFromCenterMm > groundY + 1e-8) {
        continue;
      }
      surface.points.forEach((point, index) => {
        const normal = floatingSurfacePointState(
          body,
          surface,
          point,
          state.positionWorldMm,
          state.rotationWorld,
          [0, 1, 0],
        );
        if (normal.pointWorldMm[1] - groundY > 1e-8) {
          return;
        }
        const tx = floatingSurfacePointState(
          body,
          surface,
          point,
          state.positionWorldMm,
          state.rotationWorld,
          [1, 0, 0],
        );
        const tz = floatingSurfacePointState(
          body,
          surface,
          point,
          state.positionWorldMm,
          state.rotationWorld,
          [0, 0, 1],
        );
        contacts.push({
          id: `ground:${point.partId}:${index}`,
          sourcePartIds: [point.partId],
          kind: 'ground',
          frictionCoefficient: mu,
          normalJacobian: normal.jacobian,
          tangentJacobianPair: [tx.jacobian, tz.jacobian],
          pointWorldMm: normal.pointWorldMm,
        });
      });
    }
    for (const [a, b] of pairs) {
      for (const shapeA of world[a]) {
        for (const shapeB of world[b]) {
          const query = planarBoundaryGeometry.query([shapeA], [shapeB], 0.00315);
          query.contacts.forEach((contact, index) => {
            if (contact.gap > 0.003003) {
              return;
            }
            const row = Array<number>(n).fill(0);
            row[6 + a] = -(
              (contact.pa[0] - rotors[a].axis[0]) * contact.normal[1] -
              (contact.pa[1] - rotors[a].axis[1]) * contact.normal[0]
            );
            row[6 + b] =
              (contact.pb[0] - rotors[b].axis[0]) * contact.normal[1] -
              (contact.pb[1] - rotors[b].axis[1]) * contact.normal[0];
            const constraint: FloatingContactConstraint = {
              id: `tooth:${shapeA.partId}:${shapeB.partId}:${index}`,
              sourcePartIds: [shapeA.partId, shapeB.partId],
              kind: 'internal',
              frictionCoefficient: 0,
              normalJacobian: row,
            };
            contacts.push(constraint);
            continuationWitnesses.set(constraint, {
              partA: shapeA.partId,
              partB: shapeB.partId,
              a,
              b,
              gap: contact.gap,
              pa: [...contact.pa],
              pb: [...contact.pb],
              normal: [...contact.normal],
              edgesA: floatingContactEdges(shapeA, contact.pa),
              edgesB: floatingContactEdges(shapeB, contact.pb),
            });
          });
        }
      }
    }
    return contacts;
  };
  const clonePose = (state: FloatingPoseState): FloatingPoseState => ({
    positionWorldMm: [...state.positionWorldMm],
    rotationWorld: [...state.rotationWorld],
    angleDeltaRad: [...state.angleDeltaRad],
  });
  const normalRow = (a: number, b: number, contact: { pa: Vec2; pb: Vec2; normal: Vec2 }) => {
    const row = Array<number>(n).fill(0);
    row[6 + a] = -(
      (contact.pa[0] - rotors[a].axis[0]) * contact.normal[1] -
      (contact.pa[1] - rotors[a].axis[1]) * contact.normal[0]
    );
    row[6 + b] =
      (contact.pb[0] - rotors[b].axis[0]) * contact.normal[1] -
      (contact.pb[1] - rotors[b].axis[1]) * contact.normal[0];
    return row;
  };
  const motionBounds = surfaces.map((surface) => {
    const speed = Array<number>(count).fill(0);
    let radius = 0;
    for (const point of surface.points) {
      for (let i = 0; i < count; i++) {
        const delta = Array<number>(count).fill(0);
        delta[i] = 1;
        const bound = groundPointBounds(preparation, surface, point, delta);
        radius = Math.max(radius, bound.norm);
        speed[i] = Math.max(speed[i], bound.first);
      }
    }
    return { radius, speed };
  });
  const maximumRadius = motionBounds.reduce((maximum, bound) => Math.max(maximum, bound.radius), 0);
  const speedBounds = Array.from({ length: count }, (_, i) =>
    motionBounds.reduce((maximum, bound) => Math.max(maximum, bound.speed[i]), 0),
  );
  const applyPosition = (state: FloatingPoseState, delta: readonly number[]) => {
    state.positionWorldMm = add(state.positionWorldMm, delta.slice(0, 3) as Vec3);
    state.rotationWorld = rotateBase(state.rotationWorld, delta.slice(3, 6) as Vec3);
    state.angleDeltaRad.forEach((_, i) => {
      state.angleDeltaRad[i] += delta[6 + i];
    });
  };
  const certificatePair = (
    a: number,
    b: number,
    from: FloatingPoseState,
    to: FloatingPoseState,
    oldWorld: PlanarWorldShape[][],
    newWorld: PlanarWorldShape[][],
    depth = 0,
  ): boolean => {
    if (
      planarBoundaryGeometry.certifyInterval(
        oldWorld[a],
        oldWorld[b],
        newWorld[a],
        newWorld[b],
        to.angleDeltaRad[a] - from.angleDeltaRad[a],
        to.angleDeltaRad[b] - from.angleDeltaRad[b],
      )
    ) {
      return true;
    }
    if (depth >= 8) {
      return false;
    }
    const mid = clonePose(from);
    mid.angleDeltaRad = from.angleDeltaRad.map((value, i) => (value + to.angleDeltaRad[i]) / 2);
    const midWorld = worldShapes(mid);
    if (planarBoundaryGeometry.query(midWorld[a], midWorld[b], 0.003).overlap) {
      return false;
    }
    return (
      certificatePair(a, b, from, mid, oldWorld, midWorld, depth + 1) &&
      certificatePair(a, b, mid, to, midWorld, newWorld, depth + 1)
    );
  };
  let world = worldShapes(pose);
  if (
    geometry.pinClosure &&
    geometry.pinClosure.certifyMaterialInterval(pose.angleDeltaRad, pose.angleDeltaRad).status !== 'passed'
  ) {
    problem(
      'INITIAL_PIN_CLOSURE_UNCERTIFIED',
      'Actual initial pin-closure material interval is not source-certified.',
    );
  }
  for (const [a, b] of pairs) {
    if (planarBoundaryGeometry.query(world[a], world[b], 0.003).overlap) {
      problem(
        'INITIAL_MATERIAL_OVERLAP',
        'Actual cut board solids overlap initially; no pose repair or rephasing is performed.',
        'failed',
      );
    }
  }
  const initialGround = certifyFloatingGroundInterval(preparation, surfaces, pose, pose, groundY, {
    baseSweepAngleRad: 0,
  });
  if (initialGround.status !== 'passed') {
    problem(
      'INITIAL_GROUND_OVERLAP',
      'Actual cut board material is initially below the selected real ground plane.',
      'failed',
      initialGround.partId,
    );
  }
  while (!report.problem && report.simulatedSeconds < duration) {
    if (options.signal?.aborted) {
      problem('CANCELLED', 'Floating job cancelled; unfinished interval cannot pass.', 'cancelled');
      break;
    }
    const nextTime = Math.min((report.steps + 1) * dt, duration);
    const h = nextTime - report.simulatedSeconds;
    if (!(h > 0)) {
      problem('NO_TIME_ADVANCE', 'The fixed tick cannot advance representable physical time.');
      break;
    }
    const oldPose = pose;
    const candidate = clonePose(pose);
    const oldVelocity = [...velocity];
    const system0 = systemAt(oldPose, oldVelocity);
    const oldContacts = contactsAt(oldPose, world);
    const inputInertia = system0.matrix[6 + input][6 + input];
    const torqueNmm = Math.max(
      -geometry.motor.torqueLimitNmm,
      Math.min(
        geometry.motor.torqueLimitNmm,
        (inputInertia * geometry.motor.velocityGainPerSec * (target - velocity[6 + input])) / 1000,
      ),
    );
    const axis0 = mv(rotation(oldPose.rotationWorld), [0, 0, 1]);
    const force0 = floatingDriveForce(count, input, torqueNmm, axis0, geometry.driveReaction);
    // No ground/tooth contact means an unconstrained complete force kick.
    const kick = (
      system: FloatingMassSystem,
      v: number[],
      motor: number[],
      contacts: FloatingContactConstraint[],
      continuationCapability?: object,
    ) => {
      if (contacts.length) {
        return constrainedFloatingKick(system, v, motor, contacts, h / 2, continuationCapability);
      }
      const impulse = motor.map(
        (value, i) => (h / 2) * (value + system.gravityForce[i] - system.biasForce[i]),
      );
      const delta = solveFloatingMass(system.matrix, impulse);
      const result = v.map((value, i) => value + delta[i]);
      const midpoint = v.map((value, i) => (value + result[i]) / 2);
      return {
        status: 'passed' as const,
        velocity: result,
        contacts: [],
        reason: undefined,
        gravityWorkKgMm2PerSec2: (h / 2) * dot(system.gravityForce, midpoint),
        motorWorkKgMm2PerSec2: (h / 2) * dot(motor, midpoint),
        biasWorkKgMm2PerSec2: (-h / 2) * dot(system.biasForce, midpoint),
        contactWorkKgMm2PerSec2: 0,
        kineticEnergyChangeKgMm2PerSec2: 0,
        completeKineticEnergyChangeKgMm2PerSec2: dot(impulse, midpoint),
        completeEnergyLedgerResidualKgMm2PerSec2: 0,
      };
    };
    const first = kick(system0, oldVelocity, force0, oldContacts);
    if (first.status !== 'passed') {
      if ('diagnosticContact' in first) {
        report.diagnosticContact = first.diagnosticContact;
      }
      problem(
        'FIRST_CONTACT_UNRESOLVED',
        first.reason ?? 'The actual first complete force/contact operator is incomplete.',
      );
      break;
    }
    const driftVelocity = [...first.velocity];
    const angularDrift = driftVelocity.slice(3, 6).map((value) => value * h) as Vec3;
    if (Math.hypot(...angularDrift) >= Math.PI) {
      problem(
        'BASE_SWEEP_UNREPRESENTABLE',
        'Base rotation during one fixed tick cannot be certified as a shortest-rotation interval.',
      );
      break;
    }
    candidate.positionWorldMm = add(
      candidate.positionWorldMm,
      driftVelocity.slice(0, 3).map((value) => value * h) as Vec3,
    );
    candidate.rotationWorld = rotateBase(candidate.rotationWorld, angularDrift);
    candidate.angleDeltaRad.forEach((_, i) => {
      candidate.angleDeltaRad[i] += driftVelocity[6 + i] * h;
    });
    const driftPose = clonePose(candidate);
    const beforeProjectionKineticEnergy = systemAt(candidate, driftVelocity).kineticEnergyKgMm2PerSec2;
    const inertiaChange =
      beforeProjectionKineticEnergy - systemAt(oldPose, driftVelocity).kineticEnergyKgMm2PerSec2;
    const potentialDriftChange = potentialChange(oldPose, candidate);
    const priorGroundImpulse = new Map(
      first.contacts
        .filter((contact) => contact.kind === 'ground')
        .map((contact) => [contact.id, [...contact.impulseKgMmPerSec] as [number, number, number]]),
    );
    const priorGroundPoints = new Map(
      oldContacts
        .filter((contact) => contact.kind === 'ground')
        .map((contact) => [contact.id, contact.pointWorldMm!]),
    );
    const virtualPositionMetricCorrection = Array<number>(n).fill(0);
    const virtualGroundMetricReactions: FloatingPhysicsSample['virtualGroundMetricReactions'] = [];
    let positionStabilizationCount = 0;
    let candidateWorld = worldShapes(candidate);
    let correction = 0;
    let accepted = false;
    for (let iteration = 0; iteration <= projectionLimit; iteration++) {
      let violation: { deficit: number; partId: string } | undefined;
      let overlaps = false;
      const constraints: {
        jacobian: number[];
        gapMm: number;
        toleranceMm: number;
        kind: 'internal' | 'ground';
      }[] = [];
      for (const [a, b] of pairs) {
        for (const sa of candidateWorld[a]) {
          for (const sb of candidateWorld[b]) {
            const checked = planarBoundaryGeometry.query([sa], [sb], 0.003);
            overlaps ||= checked.overlap;
            for (const contact of [...checked.penetrating, ...checked.contacts]) {
              const deficit = 0.003 - contact.gap;
              constraints.push({
                jacobian: normalRow(a, b, contact),
                gapMm: -deficit,
                toleranceMm: 1e-8,
                kind: 'internal',
              });
              if (deficit > 1e-8 && (!violation || deficit > violation.deficit)) {
                violation = { deficit, partId: sa.partId };
              }
            }
          }
        }
      }
      const candidateBodies = bodiesAt(candidate);
      for (const surface of surfaces) {
        const body = candidateBodies.find((body) => body.id === surface.bodyId)!;
        const centre = add(
          candidate.positionWorldMm,
          mv(rotation(candidate.rotationWorld), body.centerFrameMm),
        );
        if (centre[1] - surface.radiusFromCenterMm > groundY + correctionLimit) {
          continue;
        }
        for (const point of surface.points) {
          const actual = floatingSurfacePointState(
            body,
            surface,
            point,
            candidate.positionWorldMm,
            candidate.rotationWorld,
            [0, 1, 0],
          );
          const deficit = groundY - actual.pointWorldMm[1];
          if (deficit < -correctionLimit) {
            continue;
          }
          constraints.push({
            jacobian: actual.jacobian,
            gapMm: -deficit,
            toleranceMm: 1e-10,
            kind: 'ground',
          });
          if (deficit > 1e-10 && (!violation || deficit > violation.deficit)) {
            violation = { deficit, partId: point.partId };
          }
        }
      }
      if (!violation) {
        accepted = !overlaps;
        break;
      }
      if (iteration === projectionLimit) {
        break;
      }
      const matrix = systemAt(candidate, driftVelocity).matrix;
      const actualGround = contactsAt(candidate, candidateWorld, candidateBodies)
        .filter((contact) => contact.kind === 'ground' && (priorGroundImpulse.get(contact.id)?.[0] ?? 0) > 0)
        .map((contact) => ({ contact, impulseKgMmPerSec: priorGroundImpulse.get(contact.id)! }));
      const stickingDiagnostic: { reason?: string; w?: number[][]; multipliers?: number[] } = {};
      const sticking =
        constraints
          .filter((constraint) => constraint.kind === 'ground')
          .every((constraint) => constraint.gapMm >= -constraint.toleranceMm) &&
        actualGround.every(
          (entry) =>
            priorGroundPoints.has(entry.contact.id) &&
            Math.hypot(...sub(entry.contact.pointWorldMm!, priorGroundPoints.get(entry.contact.id)!)) <=
              1e-10,
        )
          ? projectFloatingStaticConfiguration(
              matrix,
              driftVelocity,
              actualGround,
              constraints.filter((constraint) => constraint.kind === 'internal'),
              200,
              stickingDiagnostic,
            )
          : undefined;
      const projected = sticking ?? solveFloatingPositionConstraints(matrix, constraints);
      if ('status' in projected && projected.status !== 'passed') {
        report.positionDiagnostic = {
          stickingReason:
            stickingDiagnostic.reason ?? 'Actual world sticking point/gap premises were not proved.',
          matrix,
          constraints,
          ground: actualGround,
          velocity: [...driftVelocity],
          stickingW: stickingDiagnostic.w,
          stickingMultipliers: stickingDiagnostic.multipliers,
        };
        problem(
          'POSITION_NORMAL_BLOCK_UNRESOLVED',
          'Simultaneous actual ground/tooth position conditions did not converge within the original finite operator budget.',
          'incomplete',
          violation.partId,
        );
        break;
      }
      const delta = projected.delta;
      const movement =
        Math.hypot(...delta.slice(0, 3)) +
        maximumRadius * Math.hypot(...delta.slice(3, 6)) +
        speedBounds.reduce((sum, value, i) => sum + value * Math.abs(delta[6 + i]), 0);
      correction += movement;
      if (correction > correctionLimit) {
        problem(
          'POSITION_CORRECTION_EXCEEDED',
          'Actual accepted-pose correction exceeded its fixed per-tick surface-motion budget.',
          'incomplete',
          violation.partId,
        );
        break;
      }
      const generalizedCorrection = matrix.map((row) => dot(row, delta));
      generalizedCorrection.forEach((value, i) => {
        virtualPositionMetricCorrection[i] += value;
      });
      positionStabilizationCount++;
      if (sticking) {
        actualGround.forEach((entry, i) => {
          virtualGroundMetricReactions.push({
            id: entry.contact.id,
            sourcePartIds: [...entry.contact.sourcePartIds],
            actualPriorImpulseKgMmPerSec: [...entry.impulseKgMmPerSec],
            virtualMetricReaction: [...sticking.virtualGroundMetricReactions[i]],
          });
        });
      } else {
        priorGroundImpulse.clear();
      }
      // Configuration repair never applies a fictitious delta/h velocity impulse.
      applyPosition(candidate, delta);
      candidateWorld = worldShapes(candidate);
      if (sticking) {
        const correctedPoints = new Map(
          contactsAt(candidate, candidateWorld)
            .filter((contact) => contact.kind === 'ground')
            .map((contact) => [contact.id, contact.pointWorldMm!]),
        );
        if (
          !actualGround.every(
            (entry) =>
              correctedPoints.has(entry.contact.id) &&
              Math.hypot(
                ...sub(correctedPoints.get(entry.contact.id)!, priorGroundPoints.get(entry.contact.id)!),
              ) <= 1e-10,
          )
        ) {
          problem(
            'STICKING_POINT_DISPLACEMENT_UNCERTIFIED',
            'An actual material point could not retain its proved static ground position after nonlinear correction; no tick was committed.',
          );
          break;
        }
      }
    }
    if (report.problem) {
      break;
    }
    if (!accepted) {
      problem(
        'POSITION_CONTACT_NOT_CONVERGED',
        'Actual simultaneous ground/tooth material position conditions did not converge; no tick was committed.',
      );
      break;
    }
    const groundCertificate = certifyFloatingGroundInterval(
      preparation,
      surfaces,
      oldPose,
      candidate,
      groundY,
      { baseSweepAngleRad: quaternionAngle(oldPose.rotationWorld, candidate.rotationWorld) },
    );
    if (groundCertificate.status !== 'passed') {
      problem(
        'GROUND_TRAJECTORY_UNCERTIFIED',
        'The entire actual board/ground interval was not certified.',
        'incomplete',
        groundCertificate.partId,
      );
      break;
    }
    if (geometry.pinClosure) {
      const material = geometry.pinClosure.certifyMaterialInterval(
        oldPose.angleDeltaRad,
        candidate.angleDeltaRad,
      );
      if (material.status !== 'passed') {
        problem(
          'PIN_CLOSURE_MATERIAL_UNCERTIFIED',
          material.reason ??
            'Actual reduced pin-closure input interval is outside its complete original material proof.',
        );
        break;
      }
    } else if (!pairs.every(([a, b]) => certificatePair(a, b, oldPose, candidate, world, candidateWorld))) {
      problem(
        'MATERIAL_TRAJECTORY_UNCERTIFIED',
        'An entire independent actual tooth-material interval was not certified; precision is not automatically upgraded.',
      );
      break;
    }
    const positionEnergyChange =
      systemAt(candidate, driftVelocity).kineticEnergyKgMm2PerSec2 -
      beforeProjectionKineticEnergy +
      potentialChange(driftPose, candidate);
    const system1 = systemAt(candidate, driftVelocity);
    const axis1 = mv(rotation(candidate.rotationWorld), [0, 0, 1]);
    const secondContacts = contactsAt(candidate, candidateWorld);
    const secondForce = floatingDriveForce(count, input, torqueNmm, axis1, geometry.driveReaction);
    const selectedContinuations = new Set<FloatingContactConstraint>();
    // The drift above is already certified. A configuration repair is not that
    // linear-angle path, so it cannot borrow this continuing-contact proof.
    if (
      positionStabilizationCount === 0 &&
      oldContacts.some((contact) => continuationWitnesses.has(contact)) &&
      secondContacts.some((contact) => continuationWitnesses.has(contact))
    ) {
      const closingDelta = solveFloatingMass(
        system1.matrix,
        secondForce.map((value, i) => (h / 2) * (value + system1.gravityForce[i] - system1.biasForce[i])),
      );
      const closingTrial = driftVelocity.map((value, i) => value + closingDelta[i]);
      const impulseRoundoff =
        128 *
        Number.EPSILON *
        Math.max(
          ...first.contacts.map((contact) => Math.abs(contact.impulseKgMmPerSec[0])),
          Number.MIN_VALUE,
        );
      const reactions = new Map(first.contacts.map((contact) => [contact.id, contact]));
      for (const current of secondContacts) {
        const now = continuationWitnesses.get(current);
        if (!now) {
          continue;
        }
        for (const previous of oldContacts) {
          // ID is used only to retrieve the very same first-kick reaction. No
          // ID is matched across time; continuity uses actual material edges.
          const prior = continuationWitnesses.get(previous);
          const reaction = reactions.get(previous.id);
          if (!prior || !reaction) {
            continue;
          }
          const decision = evaluateFloatingContactContinuation({
            previous: prior,
            current: now,
            axisA: rotors[now.a].axis,
            axisB: rotors[now.b].axis,
            deltaA: candidate.angleDeltaRad[now.a] - oldPose.angleDeltaRad[now.a],
            deltaB: candidate.angleDeltaRad[now.b] - oldPose.angleDeltaRad[now.b],
            previousImpulse: reaction.impulseKgMmPerSec[0],
            impulseRoundoff,
            previousNormalVelocity: dot(previous.normalJacobian, driftVelocity),
            currentNormalVelocity: dot(current.normalJacobian, driftVelocity),
            freeNormalVelocity: dot(current.normalJacobian, closingTrial),
          });
          if (decision.status === 'continued') {
            selectedContinuations.add(current);
            break;
          }
        }
      }
    }
    let continuationCapability: object | undefined;
    if (selectedContinuations.size) {
      continuationCapability = {};
      continuationCapabilities.set(continuationCapability, {
        system: system1,
        velocity: driftVelocity,
        motor: secondForce,
        contacts: secondContacts,
        duration: h / 2,
        selected: selectedContinuations,
      });
    }
    const second = kick(system1, driftVelocity, secondForce, secondContacts, continuationCapability);
    if (second.status !== 'passed') {
      if ('diagnosticContact' in second) {
        report.diagnosticContact = second.diagnosticContact;
      }
      problem(
        'SECOND_CONTACT_UNRESOLVED',
        second.reason ?? 'The actual final complete force/contact operator is incomplete.',
      );
      break;
    }
    // The accepted projection operator also includes its actual normal/Coulomb
    // velocity response; retain position-only positive change independently.
    const response = second.kineticEnergyChangeKgMm2PerSec2;
    const acceptedPositive =
      acceptedFloatingProjectionEnergy(positionEnergyChange, second.contactWorkKgMm2PerSec2) +
      Math.max(0, first.contactWorkKgMm2PerSec2);
    const finalEnergy = totalEnergy(candidate, second.velocity);
    const motorWork = first.motorWorkKgMm2PerSec2 + second.motorWorkKgMm2PerSec2;
    const gravityWork = first.gravityWorkKgMm2PerSec2 + second.gravityWorkKgMm2PerSec2;
    const biasWork = first.biasWorkKgMm2PerSec2 + second.biasWorkKgMm2PerSec2;
    const contactWork = first.contactWorkKgMm2PerSec2 + second.contactWorkKgMm2PerSec2;
    [
      positionEnergyChange,
      acceptedPositive,
      finalEnergy,
      motorWork,
      gravityWork,
      biasWork,
      contactWork,
      correction,
    ].forEach((value) => finite(value, 'Accepted actual floating tick ledger'));
    const nextMotorWork = report.motorWorkKgMm2PerSec2 + motorWork;
    const nextGravityWork = report.gravityWorkKgMm2PerSec2 + gravityWork;
    const nextContactWork = report.contactWorkKgMm2PerSec2 + contactWork;
    const actualMotorIncrement = dot(force0, [
      0,
      0,
      0,
      ...angularDrift,
      ...driftPose.angleDeltaRad.map((value, i) => value - oldPose.angleDeltaRad[i]),
    ]);
    const actualGravityIncrement = -potentialDriftChange;
    const proposedWork = addTrajectoryWork(trajectoryWork, actualMotorIncrement, actualGravityIncrement);
    const actualFinalKinetic = systemAt(candidate, second.velocity).kineticEnergyKgMm2PerSec2;
    const singleStepEnergy = assessFloatingTrajectoryEnergy(
      {
        initialKineticEnergy: system0.kineticEnergyKgMm2PerSec2,
        finalKineticEnergy: actualFinalKinetic,
        potentialChange: potentialChange(oldPose, candidate),
        contactWork,
        positionEnergyChange,
        acceptedPositiveRepairEnergy: acceptedPositive,
        work: addTrajectoryWork(emptyTrajectoryWork(), actualMotorIncrement, actualGravityIncrement),
      },
      { work: workBudget, repairGain: projectionBudget },
    );
    const energyDecision = assessFloatingTrajectoryEnergy(
      {
        initialKineticEnergy,
        finalKineticEnergy: actualFinalKinetic,
        potentialChange: potentialChange(initialPose, candidate),
        contactWork: nextContactWork,
        positionEnergyChange: report.positionEnergyChangeKgMm2PerSec2 + positionEnergyChange,
        acceptedPositiveRepairEnergy: report.acceptedProjectionPositiveEnergyKgMm2PerSec2 + acceptedPositive,
        work: proposedWork,
      },
      { work: workBudget, repairGain: projectionBudget },
    );
    if (singleStepEnergy.status !== 'passed') {
      report.energyFailure = {
        scope: 'single-step',
        proposedTimeSec: nextTime,
        assessment: singleStepEnergy,
      };
      problem(
        'SINGLE_STEP_ENERGY_BUDGET',
        'One proposed physical step exceeded its unchanged true-work or repair-gain budget; previous work cannot pay for a later energy pump.',
        'failed',
      );
      break;
    }
    if (energyDecision.status !== 'passed') {
      report.energyFailure = { scope: 'cumulative', proposedTimeSec: nextTime, assessment: energyDecision };
      problem(
        energyDecision.status === 'work-failed' ? 'TRAJECTORY_FORCE_WORK_RESIDUAL' : 'PROJECTION_ENERGY_GAIN',
        'The cumulative actual trajectory work or accepted repair gain exceeded its unchanged budget; no tick was committed.',
        'failed',
      );
      break;
    }
    const relative = (error: number, scale: number) =>
      scale > 0 ? Math.abs(error) / scale : error === 0 ? 0 : Infinity;
    const motorDiscrepancy = relative(nextMotorWork - energyDecision.motor.signed, energyDecision.scale);
    const gravityDiscrepancy = relative(
      nextGravityWork - energyDecision.gravity.signed,
      energyDecision.scale,
    );
    if (motorDiscrepancy > workBudget || gravityDiscrepancy > workBudget) {
      problem(
        'TRAJECTORY_WORK_DISCREPANCY',
        'Force-operator work and independently measured actual torque/displacement or material-height work disagree beyond the unchanged budget.',
        'failed',
      );
      break;
    }
    // Transactional commit only after every position/contact and interval proof.
    pose = candidate;
    velocity = [...second.velocity];
    world = candidateWorld;
    report.simulatedSeconds = nextTime;
    report.steps++;
    report.acceptedContactContinuationCertificates += selectedContinuations.size;
    if (selectedContinuations.size) {
      report.acceptedContactContinuationIntervals++;
    }
    trajectoryWork = proposedWork;
    report.maximumSingleStepWorkResidualRatio = Math.max(
      report.maximumSingleStepWorkResidualRatio,
      singleStepEnergy.relativePhysicalEnergyResidual!,
    );
    report.maximumSingleStepRepairGainRatio = Math.max(
      report.maximumSingleStepRepairGainRatio,
      singleStepEnergy.relativePositiveRepairEnergy!,
    );
    report.singleStepEnergyCertifiedIntervals++;
    report.trajectoryWorkCertifiedIntervals++;
    report.positiveContactWorkKgMm2PerSec2 +=
      Math.max(0, first.contactWorkKgMm2PerSec2) + Math.max(0, second.contactWorkKgMm2PerSec2);
    report.motorWorkKgMm2PerSec2 += motorWork;
    report.gravityWorkKgMm2PerSec2 += gravityWork;
    report.biasWorkKgMm2PerSec2 += biasWork;
    report.contactWorkKgMm2PerSec2 += contactWork;
    report.inertiaGeometryEnergyChangeKgMm2PerSec2 += inertiaChange;
    report.positionEnergyChangeKgMm2PerSec2 += positionEnergyChange;
    report.positionPositiveEnergyKgMm2PerSec2 += Math.max(0, positionEnergyChange);
    report.acceptedProjectionPositiveEnergyKgMm2PerSec2 += acceptedPositive;
    report.potentialDriftChangeKgMm2PerSec2 += potentialDriftChange;
    report.postPositionContactKineticEnergyChangeKgMm2PerSec2 += response;
    report.groundCertifiedIntervals++;
    report.materialCertifiedIntervals++;
    report.maximumCorrectionMm = Math.max(report.maximumCorrectionMm, correction);
    if (report.pinClosure) {
      report.pinClosure.certifiedIntervals++;
    }
    report.acceptedPositionStabilizationCount += positionStabilizationCount;
    const committedContacts = [...first.contacts, ...second.contacts];
    const toothImpulse = committedContacts.reduce(
      (maximum, contact) =>
        contact.kind === 'internal' ? Math.max(maximum, contact.impulseKgMmPerSec[0]) : maximum,
      0,
    );
    if (toothImpulse > 0) {
      report.acceptedToothImpulseTicks++;
    }
    report.maximumAcceptedToothNormalImpulseKgMmPerSec = Math.max(
      report.maximumAcceptedToothNormalImpulseKgMmPerSec,
      toothImpulse,
    );
    report.maximumAcceptedGroundNormalImpulseKgMmPerSec = Math.max(
      report.maximumAcceptedGroundNormalImpulseKgMmPerSec,
      committedContacts.reduce(
        (maximum, contact) =>
          contact.kind === 'ground' ? Math.max(maximum, contact.impulseKgMmPerSec[0]) : maximum,
        0,
      ),
    );
    report.maximumBaseDisplacementMm = Math.max(
      report.maximumBaseDisplacementMm,
      Math.hypot(...sub(pose.positionWorldMm, preparation.basePositionWorldMm)),
    );
    report.maximumBaseDropMm = Math.max(
      report.maximumBaseDropMm,
      preparation.basePositionWorldMm[1] - pose.positionWorldMm[1],
    );
    report.maximumBaseRotationRad = Math.max(
      report.maximumBaseRotationRad,
      quaternionAngle(preparation.baseRotationWorld, pose.rotationWorld),
    );
    const sample: FloatingPhysicsSample = {
      timeSec: nextTime,
      basePositionWorldMm: [...pose.positionWorldMm],
      baseRotationWorld: [...pose.rotationWorld],
      angleDeltaRad: [...pose.angleDeltaRad],
      velocity: [...velocity],
      contactCount: secondContacts.length,
      correctionMm: correction,
      rattleGeneralizedImpulseKgMm: Array<number>(n).fill(0),
      rattleGroundReactions: [],
      virtualPositionMetricCorrection,
      virtualGroundMetricReactions,
    };
    options.onStep?.(sample);
    if (options.signal?.aborted) {
      problem('CANCELLED', 'Floating job cancelled; last-tick cancellation does not pass.', 'cancelled');
      break;
    }
    yield sample;
  }
  if (options.signal?.aborted && !report.problem) {
    problem('CANCELLED', 'Floating job cancelled before completed acceptance.', 'cancelled');
  }
  report.finalPose = clonePose(pose);
  report.velocity = [...velocity];
  report.inputTurns = pose.angleDeltaRad[input] / (2 * Math.PI);
  report.finalTotalEnergyKgMm2PerSec2 = totalEnergy(pose, velocity);
  report.discreteEnergyResidualKgMm2PerSec2 =
    totalEnergyChange(pose, velocity) -
    report.motorWorkKgMm2PerSec2 -
    report.gravityWorkKgMm2PerSec2 -
    report.biasWorkKgMm2PerSec2 -
    report.contactWorkKgMm2PerSec2 -
    report.inertiaGeometryEnergyChangeKgMm2PerSec2 -
    report.positionEnergyChangeKgMm2PerSec2 -
    report.potentialDriftChangeKgMm2PerSec2;
  // Physical force-work includes gravity through potential; inertial bias/drift
  // and position repair stay separately visible as numerical residuals.
  report.physicalEnergyResidualKgMm2PerSec2 =
    totalEnergyChange(pose, velocity) -
    report.motorWorkKgMm2PerSec2 -
    report.contactWorkKgMm2PerSec2 -
    report.positionEnergyChangeKgMm2PerSec2;
  report.finalKineticEnergyKgMm2PerSec2 = systemAt(pose, velocity).kineticEnergyKgMm2PerSec2;
  report.potentialEnergyChangeKgMm2PerSec2 = potentialChange(initialPose, pose);
  const trajectoryEnergy = assessFloatingTrajectoryEnergy(
    {
      initialKineticEnergy,
      finalKineticEnergy: report.finalKineticEnergyKgMm2PerSec2,
      potentialChange: report.potentialEnergyChangeKgMm2PerSec2,
      contactWork: report.contactWorkKgMm2PerSec2,
      positionEnergyChange: report.positionEnergyChangeKgMm2PerSec2,
      acceptedPositiveRepairEnergy: report.acceptedProjectionPositiveEnergyKgMm2PerSec2,
      work: trajectoryWork,
    },
    { work: workBudget, repairGain: projectionBudget },
  );
  const energyScale = trajectoryEnergy.scale;
  const motorTrajectory = trajectoryWorkSummary(trajectoryWork.motor);
  const gravityTrajectory = trajectoryWorkSummary(trajectoryWork.gravity);
  // Legacy numeric transport uses a guaranteed-reject sentinel if a nonzero
  // error has no reference energy. The actual reference stays zero; no floor
  // or energy allowance is invented. energyFailure retains the nullable ratio.
  const normalizedAcceptedError = (value: number) =>
    energyScale > 0 ? Math.abs(value) / energyScale : value === 0 ? 0 : Number.MAX_VALUE;
  report.trajectoryMotorWorkKgMm2PerSec2 = motorTrajectory.signed;
  report.trajectoryMotorPositiveWorkKgMm2PerSec2 = motorTrajectory.positive;
  report.trajectoryMotorNegativeWorkKgMm2PerSec2 = motorTrajectory.negative;
  report.trajectoryMotorAbsoluteWorkKgMm2PerSec2 = motorTrajectory.absolute;
  report.trajectoryGravityWorkKgMm2PerSec2 = gravityTrajectory.signed;
  report.trajectoryGravityPositiveWorkKgMm2PerSec2 = gravityTrajectory.positive;
  report.trajectoryGravityNegativeWorkKgMm2PerSec2 = gravityTrajectory.negative;
  report.trajectoryGravityAbsoluteWorkKgMm2PerSec2 = gravityTrajectory.absolute;
  report.energyReferenceKgMm2PerSec2 = energyScale;
  report.independentTrajectoryEnergyResidualKgMm2PerSec2 = trajectoryEnergy.physicalEnergyResidual;
  report.relativeTrajectoryEnergyResidual =
    trajectoryEnergy.relativePhysicalEnergyResidual ?? Number.MAX_VALUE;
  report.relativePhysicalEnergyResidual = normalizedAcceptedError(report.physicalEnergyResidualKgMm2PerSec2);
  report.relativeProjectionPositiveEnergy = trajectoryEnergy.relativePositiveRepairEnergy ?? Number.MAX_VALUE;
  report.relativeMotorTrajectoryWorkDiscrepancy = normalizedAcceptedError(
    report.motorWorkKgMm2PerSec2 - motorTrajectory.signed,
  );
  report.relativeGravityTrajectoryWorkDiscrepancy = normalizedAcceptedError(
    report.gravityWorkKgMm2PerSec2 - gravityTrajectory.signed,
  );
  [
    report.discreteEnergyResidualKgMm2PerSec2,
    report.physicalEnergyResidualKgMm2PerSec2,
    report.relativePhysicalEnergyResidual,
    report.relativeProjectionPositiveEnergy,
  ].forEach((value) => finite(value, 'Complete floating energy audit'));
  if (!report.problem) {
    if (Math.abs(report.discreteEnergyResidualKgMm2PerSec2) > energyScale * 1e-9) {
      problem(
        'DISCRETE_ENERGY_LEDGER_INCONSISTENT',
        'The complete actual moving-base discrete energy accounts do not balance.',
      );
    } else if (trajectoryEnergy.status !== 'passed') {
      problem(
        'TRAJECTORY_ENERGY_BUDGET',
        'Independent actual trajectory energy and repair gain did not meet the unchanged cumulative budget.',
        'failed',
      );
    } else if (
      report.relativeMotorTrajectoryWorkDiscrepancy > workBudget ||
      report.relativeGravityTrajectoryWorkDiscrepancy > workBudget
    ) {
      problem(
        'TRAJECTORY_WORK_DISCREPANCY',
        'Final force-operator and independent actual displacement work disagree beyond the unchanged budget.',
        'failed',
      );
    } else if (report.relativePhysicalEnergyResidual > workBudget) {
      problem(
        'PHYSICAL_ENERGY_RESIDUAL',
        'Moving-base force/kinetic/potential work discrepancy exceeded its unchanged fixed-step budget.',
        'failed',
      );
    } else if (report.relativeProjectionPositiveEnergy > projectionBudget) {
      problem(
        'PROJECTION_ENERGY_GAIN',
        'Accepted actual position/contact repair added excessive energy across ticks.',
        'failed',
      );
    } else if (
      (target === 0 ? Math.abs(report.inputTurns) : Math.sign(target) * report.inputTurns) + 1e-12 <
      required
    ) {
      problem(
        'INPUT_CYCLE_UNFINISHED',
        'The actual input did not complete requested rotations in its declared direction.',
        'failed',
      );
    } else {
      report.status = 'passed';
    }
  }
  report.elapsedMs = performance.now() - started;
  return report;
}

export function createFloatingBoardStepper(
  preparation: PreparedFloatingMechanism,
  options: FloatingPhysicsOptions,
) {
  const engine = floatingDynamics(preparation, options);
  let final: FloatingPhysicsReport | undefined;
  let error: unknown;
  return {
    advance(maximumAcceptedTicks = 100) {
      if (error) {
        throw error;
      }
      if (!Number.isSafeInteger(maximumAcceptedTicks) || maximumAcceptedTicks < 1) {
        throw new Error('Floating batch budget must be a positive integer.');
      }
      if (final) {
        return { done: true, consumedTicks: 0, sample: null as FloatingPhysicsSample | null, report: final };
      }
      let sample: FloatingPhysicsSample | null = null;
      let consumedTicks = 0;
      for (let i = 0; i < maximumAcceptedTicks; i++) {
        let next: IteratorResult<FloatingPhysicsSample, FloatingPhysicsReport>;
        try {
          next = engine.next();
        } catch (cause) {
          error = cause;
          throw cause;
        }
        if (next.done) {
          final = next.value;
          return { done: true, consumedTicks, sample, report: final };
        }
        sample = next.value;
        consumedTicks++;
      }
      return { done: false, consumedTicks, sample, report: undefined };
    },
  };
}
