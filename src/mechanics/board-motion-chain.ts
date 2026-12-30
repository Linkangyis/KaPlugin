import type { Part, Vec3 } from '../core/types';
import {
  spatialBoardMass,
  assembleFloatingMass,
  type SpatialBoardMass,
  type SpatialTensor,
  type UnitQuaternion,
  type FloatingBodyKinematics,
} from './floating-base-physics';

/** Parallel-axis coordinate algebra for real board bodies. This is NOT a
 * construction certificate, collision proof or loaded simulation. Source
 * compilers must bind each operation to its real pin/guide before admission. */
export type BoardCoordinateUnit = 'rad' | 'mm';
export type BoardMotionOperation =
  | { kind: 'rotate-z'; coordinate: number; axisFrameMm: Vec3; direction: 1 | -1 }
  | { kind: 'translate'; coordinate: number; axisFrameUnit: Vec3 };
export interface BoardMotionBody {
  id: string;
  coordinateUnits: readonly BoardCoordinateUnit[];
  operations: readonly BoardMotionOperation[];
  mass: SpatialBoardMass;
  physicalPassed: false;
}
export interface BoardCoordinateKinematics {
  id: string;
  partIds: string[];
  massKg: number;
  centerFrameMm: Vec3;
  rotationDeltaFrame: UnitQuaternion;
  inertiaAtCenterFrameKgMm2: SpatialTensor;
  coordinateUnits: readonly BoardCoordinateUnit[];
  linearJacobianFrameMmPerCoordinate: Vec3[];
  linearJacobianDerivativeFrameMmPerCoordinates2: Vec3[][];
  angularJacobianFramePerCoordinate: Vec3[];
  angularJacobianDerivativeFramePerCoordinates2: Vec3[][];
}
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const spin = (a: Vec3): Vec3 => [-a[1], a[0], 0];
const turn = (p: Vec3, a: number): Vec3 => [
  Math.cos(a) * p[0] - Math.sin(a) * p[1],
  Math.sin(a) * p[0] + Math.cos(a) * p[1],
  p[2],
];
const zero = (): Vec3 => [0, 0, 0];
const matrix = (n: number) => Array.from({ length: n }, () => Array.from({ length: n }, zero));
function finite(v: readonly number[], n: number, label: string) {
  if (v.length !== n || !v.every(Number.isFinite)) {
    throw new Error(label + ' must contain finite values in its declared units.');
  }
}
function freeze<T>(v: T): T {
  if (v && typeof v === 'object') {
    Object.values(v).forEach(freeze);
    Object.freeze(v);
  }
  return v;
}
function checkOperations(units: readonly BoardCoordinateUnit[], operations: readonly BoardMotionOperation[]) {
  if (!units.length || units.some((unit) => unit !== 'rad' && unit !== 'mm')) {
    throw new Error('Every independent coordinate needs an explicit rad or mm unit.');
  }
  for (const op of operations) {
    if (!Number.isSafeInteger(op.coordinate) || op.coordinate < 0 || op.coordinate >= units.length) {
      throw new Error('Motion operation references a missing coordinate.');
    }
    if (op.kind === 'rotate-z') {
      if (units[op.coordinate] !== 'rad' || (op.direction !== 1 && op.direction !== -1)) {
        throw new Error(
          'A rotation needs radians and a declared unit axis direction; no gear ratio belongs here.',
        );
      }
      finite(op.axisFrameMm, 3, 'Real pin axis');
    } else if (op.kind === 'translate') {
      if (units[op.coordinate] !== 'mm') {
        throw new Error('A guide translation needs millimetres.');
      }
      finite(op.axisFrameUnit, 3, 'Real guide direction');
      if (Math.abs(Math.hypot(...op.axisFrameUnit) - 1) > 1e-12) {
        throw new Error('Real guide direction must be unit length.');
      }
    } else {
      throw new Error('Unsupported board motion operation.');
    }
  }
}

/** Operations act in listed order on a source point. A planet may first turn
 * about its own source pin, then orbit with its real carrier. A free cam roller
 * first turns about its pin, then translates with its follower. No contact or
 * ideal transmission relation removes any independent coordinate. */
export function boardMotionPoint(
  units: readonly BoardCoordinateUnit[],
  operations: readonly BoardMotionOperation[],
  pointFrameMm: Vec3,
  coordinates: readonly number[],
) {
  checkOperations(units, operations);
  finite(pointFrameMm, 3, 'Actual material point');
  finite(coordinates, units.length, 'Independent coordinate state');
  const n = units.length;
  let point: Vec3 = [...pointFrameMm];
  let jacobian = Array.from({ length: n }, zero);
  let hessian = matrix(n);
  let angle = 0;
  const angularJacobian = Array.from({ length: n }, zero);
  for (const op of operations) {
    const k = op.coordinate;
    if (op.kind === 'translate') {
      point = add(point, scale(op.axisFrameUnit, coordinates[k]));
      jacobian[k] = add(jacobian[k], op.axisFrameUnit);
      continue;
    }
    const a = op.direction * coordinates[k];
    const lever = turn(sub(point, op.axisFrameMm), a);
    const prior = jacobian.map((j) => turn(j, a));
    hessian = hessian.map((row, i) =>
      row.map((entry, j) => {
        let value = turn(entry, a);
        if (j === k) {
          value = add(value, scale(spin(prior[i]), op.direction));
        }
        if (i === k) {
          value = add(value, scale(spin(prior[j]), op.direction));
        }
        if (i === k && j === k) {
          value = add(value, spin(spin(lever)));
        }
        return value;
      }),
    );
    jacobian = prior;
    jacobian[k] = add(jacobian[k], scale(spin(lever), op.direction));
    point = add(op.axisFrameMm, lever);
    angle += a;
    angularJacobian[k][2] += op.direction;
  }
  finite(
    [...point, ...jacobian.flat(), ...hessian.flat(2), angle],
    3 + 3 * n + 3 * n * n + 1,
    'Derived board point and derivatives',
  );
  return {
    pointFrameMm: point,
    jacobianFrameMmPerCoordinate: jacobian,
    hessianFrameMmPerCoordinates2: hessian,
    rotationDeltaFrame: [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)] as UnitQuaternion,
    angleRad: angle,
    angularJacobianFramePerCoordinate: angularJacobian,
  };
}

export function compileBoardMotionBody(
  id: string,
  parts: readonly Part[],
  coordinateUnits: readonly BoardCoordinateUnit[],
  operations: readonly BoardMotionOperation[],
  densityKgM3 = 700,
): BoardMotionBody {
  if (!id) {
    throw new Error('Motion body needs an actual body ID.');
  }
  checkOperations(coordinateUnits, operations);
  return freeze({
    id,
    coordinateUnits: [...coordinateUnits],
    operations: structuredClone([...operations]),
    mass: spatialBoardMass(parts, densityKgM3),
    physicalPassed: false as const,
  });
}
export function evaluateBoardMotionBody(
  body: BoardMotionBody,
  coordinates: readonly number[],
): BoardCoordinateKinematics {
  const p = boardMotionPoint(body.coordinateUnits, body.operations, body.mass.centerMm, coordinates);
  const c = Math.cos(p.angleRad);
  const s = Math.sin(p.angleRad);
  const r = [
    [c, -s, 0],
    [s, c, 0],
    [0, 0, 1],
  ];
  const t = body.mass.inertiaAtCenterKgMm2;
  const inertia = r.map((row) =>
    r.map((other) =>
      row.reduce(
        (sum, value, i) => sum + value * t[i].reduce((inner, entry, j) => inner + entry * other[j], 0),
        0,
      ),
    ),
  );
  return {
    id: body.id,
    partIds: [...body.mass.partIds],
    massKg: body.mass.massKg,
    coordinateUnits: [...body.coordinateUnits],
    centerFrameMm: p.pointFrameMm,
    rotationDeltaFrame: p.rotationDeltaFrame,
    inertiaAtCenterFrameKgMm2: inertia,
    linearJacobianFrameMmPerCoordinate: p.jacobianFrameMmPerCoordinate,
    linearJacobianDerivativeFrameMmPerCoordinates2: p.hessianFrameMmPerCoordinates2,
    angularJacobianFramePerCoordinate: p.angularJacobianFramePerCoordinate,
    angularJacobianDerivativeFramePerCoordinates2: matrix(body.coordinateUnits.length),
  };
}

/** Reuse only the dimension-agnostic complete mass algebra. Its old internal
 * field names say PerRad; mixed values are explicitly mapped and never sent
 * to the angle-only trajectory kernel or reported as angleDeltaRad. */
export function assembleBoardCoordinateMass(
  bodies: readonly BoardCoordinateKinematics[],
  baseRotation: UnitQuaternion,
  velocity: readonly number[],
  gravityWorldMmPerSec2: Vec3 = [0, -9810, 0],
) {
  const units = bodies[0]?.coordinateUnits;
  if (
    !units?.length ||
    bodies.some(
      (body) =>
        body.coordinateUnits.length !== units.length ||
        body.coordinateUnits.some((unit, i) => unit !== units[i]),
    )
  ) {
    throw new Error('All actual bodies must share the same explicit coordinate units.');
  }
  const numeric: FloatingBodyKinematics[] = bodies.map((body) => ({
    id: body.id,
    partIds: body.partIds,
    massKg: body.massKg,
    centerFrameMm: body.centerFrameMm,
    rotationDeltaFrame: body.rotationDeltaFrame,
    inertiaAtCenterFrameKgMm2: body.inertiaAtCenterFrameKgMm2,
    linearJacobianFrameMmPerRad: body.linearJacobianFrameMmPerCoordinate,
    linearJacobianDerivativeFrameMmPerRad2: body.linearJacobianDerivativeFrameMmPerCoordinates2,
    angularJacobianFramePerRad: body.angularJacobianFramePerCoordinate,
    angularJacobianDerivativeFramePerRad2: body.angularJacobianDerivativeFramePerCoordinates2,
  }));
  return {
    ...assembleFloatingMass(numeric, baseRotation, velocity, gravityWorldMmPerSec2),
    coordinateUnits: [...units],
    velocityUnits: ['mm/s', 'mm/s', 'mm/s', 'rad/s', 'rad/s', 'rad/s', ...units.map((unit) => unit + '/s')],
    generalizedForceUnits: [
      'kg mm/s²',
      'kg mm/s²',
      'kg mm/s²',
      'kg mm²/s²',
      'kg mm²/s²',
      'kg mm²/s²',
      ...units.map((unit) => (unit === 'mm' ? 'kg mm/s²' : 'kg mm²/s²')),
    ],
    physicalPassed: false as const,
  };
}
