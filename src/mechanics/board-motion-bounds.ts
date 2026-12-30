import { EditorError, type Vec3 } from '../core/types';
import type { BoardCoordinateUnit, BoardMotionBody, BoardMotionOperation } from './board-motion-chain';
import { boundBoardCoordinatePath, type BoardCoordinatePath } from './board-coordinate-path';

export interface BoardMotionPointBounds {
  /** All derivatives are with respect to normalized path time t in [0,1],
   * not per radian, millimetre coordinate, or simulation second. */
  normMm: number;
  firstMm: number;
  secondMm: number;
  /** ||p(t)-((1-t)p(0)+t p(1))|| <= secondMm/8. */
  chordDeviationMm: number;
  /** Separate Z bound for analytic paths; parallel-Z rotations never bend Z. */
  chordDeviationZMm?: number;
  /** Component bounds preserve exact stationary directions in a real guide. */
  chordDeviationAxisMm?: Vec3;
  scope: 'affine-independent-coordinate-path' | 'analytic-coordinate-path';
  physicalPassed: false;
}
const bits = new DataView(new ArrayBuffer(8));
function fail(code: string, message: string): never {
  throw new EditorError('BOARD_MOTION_BOUNDS_' + code, message);
}
/** Positive IEEE operations are rounded outward. Exact zero contributions
 * stay zero; nonzero products that underflow receive the smallest positive
 * bound. Unrepresentable finite bounds are rejected, never returned as Infinity. */
function up(value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    fail('UNREPRESENTABLE', 'The analytic material-path bound overflowed.');
  }
  if (value === 0) {
    return 0;
  }
  bits.setFloat64(0, value, false);
  bits.setBigUint64(0, bits.getBigUint64(0, false) + 1n, false);
  const result = bits.getFloat64(0, false);
  if (!Number.isFinite(result)) {
    fail('UNREPRESENTABLE', 'An outward-rounded material-path bound is not finite.');
  }
  return result;
}
const plus = (a: number, b: number) => (a === 0 ? b : b === 0 ? a : up(a + b));
const times = (a: number, b: number) => (a === 0 || b === 0 ? 0 : up(a * b) || Number.MIN_VALUE);
const quotient = (a: number, b: number) => (a === 0 ? 0 : up(a / b) || Number.MIN_VALUE);
const difference = (a: number, b: number) => (a === b ? 0 : up(Math.abs(a - b)));
function norm(values: readonly number[]): number {
  const magnitude = values.map(Math.abs);
  const maximum = Math.max(...magnitude);
  if (maximum === 0) {
    return 0;
  }
  // Scaling avoids squaring a representable 1e200-mm vector into Infinity.
  let sum = 0;
  for (const value of magnitude) {
    const ratio = quotient(value, maximum);
    sum = plus(sum, times(ratio, ratio));
  }
  return times(maximum, up(Math.sqrt(sum)));
}
function finite(values: readonly number[], length: number, label: string) {
  if (!Array.isArray(values) || values.length !== length || !Array.from(values).every(Number.isFinite)) {
    fail('INVALID', label + ' requires exactly ' + length + ' finite values.');
  }
}

/** Analytic whole-interval bounds for q(t)=from+t*(to-from), t in [0,1].
 *
 * Keep an XY disk (constant center c, radius r) and an absolute Z bound.
 * Translation adds max|q|*||u_xy|| to r and max|q|*|u_z| to Z. A rotation
 * about a replaces the disk with center a and radius r+||c-a||. This contains
 * EVERY angle in the interval, including full turns with equal endpoints.
 *
 * For P=R(theta)(p-a)+a, the XY lever bound L gives
 *   ||P'|| <= B1 + |theta'| L
 *   ||P''|| <= B2 + 2 |theta'| B1 + theta'^2 L.
 * These follow by product differentiation and orthogonality of R; theta''=0.
 * Translation adds ||u||*|delta q| to B1 and zero to B2. Induction proves the
 * result for any listed chain, including repeated/shared coordinates. Integrating
 * the linear-interpolation Green kernel gives chord error <= B2*t*(1-t)/2.
 *
 * No sampling, lift law, gear ratio, angle wrapping or precision retry is used.
 * This pure helper does not prove source ownership, guide limits, free-base
 * trajectories or contact separation; callers must establish those separately. */
export function boardMotionPointBounds(
  units: readonly BoardCoordinateUnit[],
  operations: readonly BoardMotionOperation[],
  pointFrameMm: Vec3,
  from: readonly number[],
  to: readonly number[],
): BoardMotionPointBounds {
  if (
    !Array.isArray(units) ||
    !units.length ||
    Array.from(units).some((unit) => unit !== 'rad' && unit !== 'mm') ||
    !Array.isArray(operations)
  ) {
    fail('INVALID', 'Coordinate units and an explicit operation chain are required.');
  }
  finite(pointFrameMm, 3, 'Actual source point');
  finite(from, units.length, 'Path start');
  finite(to, units.length, 'Path end');
  let center: [number, number] = [pointFrameMm[0], pointFrameMm[1]];
  let radius = 0;
  let z = Math.abs(pointFrameMm[2]);
  let first = 0;
  let second = 0;
  for (const operation of operations) {
    if (
      !operation ||
      !Number.isSafeInteger(operation.coordinate) ||
      operation.coordinate < 0 ||
      operation.coordinate >= units.length
    ) {
      fail('INVALID', 'A motion operation references an out-of-range coordinate.');
    }
    const k = operation.coordinate;
    const delta = difference(to[k], from[k]);
    if (operation.kind === 'translate') {
      if (units[k] !== 'mm') {
        fail('INVALID', 'Translations must use millimetre coordinates.');
      }
      finite(operation.axisFrameUnit, 3, 'Actual guide direction');
      if (Math.abs(Math.hypot(...operation.axisFrameUnit) - 1) > 1e-12) {
        fail('INVALID', 'Actual guide direction must be unit length.');
      }
      const maximum = Math.max(Math.abs(from[k]), Math.abs(to[k]));
      const axis = operation.axisFrameUnit;
      radius = plus(radius, times(maximum, norm(axis.slice(0, 2))));
      z = plus(z, times(maximum, Math.abs(axis[2])));
      first = plus(first, times(delta, norm(axis)));
    } else if (operation.kind === 'rotate-z') {
      if (units[k] !== 'rad' || (operation.direction !== 1 && operation.direction !== -1)) {
        fail('INVALID', 'A rotation requires radians and a unit signed parallel-Z axis.');
      }
      finite(operation.axisFrameMm, 3, 'Actual pin center');
      // The Z offset of a parallel-Z axis has no effect on its rotational lever.
      const lever = plus(
        radius,
        norm([
          difference(center[0], operation.axisFrameMm[0]),
          difference(center[1], operation.axisFrameMm[1]),
        ]),
      );
      second = plus(second, plus(times(times(2, delta), first), times(times(delta, delta), lever)));
      first = plus(first, times(delta, lever));
      center = [operation.axisFrameMm[0], operation.axisFrameMm[1]];
      radius = lever;
    } else {
      fail(
        'UNSUPPORTED',
        'Only the declared parallel-Z rotations and real guide translations have analytic bounds.',
      );
    }
  }
  const bound = {
    normMm: norm([plus(norm(center), radius), z]),
    firstMm: first,
    secondMm: second,
    chordDeviationMm: times(second, 0.125),
    scope: 'affine-independent-coordinate-path' as const,
    physicalPassed: false as const,
  };
  if (![bound.normMm, bound.firstMm, bound.secondMm, bound.chordDeviationMm].every(Number.isFinite)) {
    fail('UNREPRESENTABLE', 'No finite complete material-path bound can be represented.');
  }
  return Object.freeze(bound);
}

export function boardMotionBodyPointBounds(
  body: Pick<BoardMotionBody, 'coordinateUnits' | 'operations'>,
  pointFrameMm: Vec3,
  from: readonly number[],
  to: readonly number[],
): BoardMotionPointBounds {
  return boardMotionPointBounds(body.coordinateUnits, body.operations, pointFrameMm, from, to);
}

/** The same serial motion chain along a compiled analytic coordinate path.
 * Differentiating R(q)(p-a) adds |q''| L to the old rotation bound; translating
 * by u*q adds ||u|| |q''|. Derivatives are scaled to this local [from,to]
 * interval before applying B2/8, so subdivision certifies the SAME curve. */
export function boardMotionPointAnalyticBounds(
  units: readonly BoardCoordinateUnit[],
  operations: readonly BoardMotionOperation[],
  pointFrameMm: Vec3,
  path: BoardCoordinatePath,
  from: number,
  to: number,
): BoardMotionPointBounds {
  if (
    units.length !== path.coordinateUnits.length ||
    units.some((unit, i) => unit !== path.coordinateUnits[i])
  ) {
    fail('INVALID', 'Analytic path units disagree with the actual body chain.');
  }
  finite(pointFrameMm, 3, 'Actual source point');
  const values = boundBoardCoordinatePath(path, from, to);
  const duration = difference(to, from);
  let center: [number, number] = [pointFrameMm[0], pointFrameMm[1]];
  let radius = 0;
  let z = Math.abs(pointFrameMm[2]);
  let first = 0;
  let second = 0;
  let secondX = 0;
  let secondY = 0;
  let secondZ = 0;
  for (const operation of operations) {
    const k = operation.coordinate;
    if (!Number.isSafeInteger(k) || k < 0 || k >= units.length) {
      fail('INVALID', 'A motion operation references an out-of-range coordinate.');
    }
    const speed = times(values.firstAbsolute[k], duration);
    const acceleration = times(values.secondAbsolute[k], times(duration, duration));
    if (operation.kind === 'translate') {
      if (units[k] !== 'mm') {
        fail('INVALID', 'Translations must use millimetre coordinates.');
      }
      finite(operation.axisFrameUnit, 3, 'Actual guide direction');
      const axis = operation.axisFrameUnit;
      if (Math.abs(Math.hypot(...axis) - 1) > 1e-12) {
        fail('INVALID', 'Actual guide direction must be unit length.');
      }
      const maximum = Math.max(...values.coordinateBounds[k].map(Math.abs));
      radius = plus(radius, times(maximum, norm(axis.slice(0, 2))));
      z = plus(z, times(maximum, Math.abs(axis[2])));
      first = plus(first, times(speed, norm(axis)));
      second = plus(second, times(acceleration, norm(axis)));
      secondX = plus(secondX, times(acceleration, Math.abs(axis[0])));
      secondY = plus(secondY, times(acceleration, Math.abs(axis[1])));
      secondZ = plus(secondZ, times(acceleration, Math.abs(axis[2])));
    } else if (operation.kind === 'rotate-z') {
      if (units[k] !== 'rad' || (operation.direction !== 1 && operation.direction !== -1)) {
        fail('INVALID', 'A rotation requires radians and a unit signed parallel-Z axis.');
      }
      finite(operation.axisFrameMm, 3, 'Actual pin center');
      const lever = plus(
        radius,
        norm([
          difference(center[0], operation.axisFrameMm[0]),
          difference(center[1], operation.axisFrameMm[1]),
        ]),
      );
      second = plus(
        second,
        plus(times(times(2, speed), first), times(plus(times(speed, speed), acceleration), lever)),
      );
      secondX = secondY = second;
      first = plus(first, times(speed, lever));
      center = [operation.axisFrameMm[0], operation.axisFrameMm[1]];
      radius = lever;
    } else {
      fail('UNSUPPORTED', 'Unsupported analytic board motion operation.');
    }
  }
  return Object.freeze({
    normMm: norm([plus(norm(center), radius), z]),
    firstMm: first,
    secondMm: second,
    chordDeviationMm: times(second, 0.125),
    chordDeviationZMm: times(secondZ, 0.125),
    chordDeviationAxisMm: Object.freeze([
      times(secondX, 0.125),
      times(secondY, 0.125),
      times(secondZ, 0.125),
    ]) as Vec3,
    scope: 'analytic-coordinate-path' as const,
    physicalPassed: false as const,
  });
}
