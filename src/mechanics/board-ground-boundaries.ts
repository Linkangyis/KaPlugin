import * as THREE from 'three';
import type { Part, Vec3 } from '../core/types';
import type { FloatingContactConstraint, UnitQuaternion } from './floating-base-physics';
import type { BoardCoordinateUnit, BoardMotionOperation } from './board-motion-chain';
import { boardMotionPointBounds, boardMotionPointAnalyticBounds } from './board-motion-bounds';
import {
  sampleBoardCoordinatePath,
  boundBoardCoordinatePath,
  type BoardCoordinatePath,
} from './board-coordinate-path';
import {
  boardBoundaryVertices,
  boardPointFrame,
  compileMovingBoardBoundary,
  movingBoundaryPointState,
  type BoardBoundaryMotion,
  type BoardMaterialPoint,
  type MixedBoundaryPose,
  type MovingBoardBoundary,
} from './mixed-board-boundaries';

/** Raw geometry helper only. A family-specific compiler must still admit the
 * actual source, joints, mass and coordinate ranges. This handle confers no
 * dynamics or production capability. It is intentionally not serializable. */
export interface BoardGroundRegistry {
  kind: 'actual-board-ground-geometry';
  sourcePartIds: readonly string[];
  coordinateUnits: readonly BoardCoordinateUnit[];
  pointCount: number;
  physicalPassed: false;
}
export interface BoardGroundPoint extends BoardMaterialPoint {
  id: string;
}
type Surface = {
  boundary: MovingBoardBoundary;
  operations: readonly BoardMotionOperation[];
  points: readonly BoardGroundPoint[];
};
const registries = new WeakMap<BoardGroundRegistry, readonly Surface[]>();
const EPS = 1e-10;
const finite = (values: readonly number[], length: number, label: string) => {
  if (!Array.isArray(values) || values.length !== length || !Array.from(values).every(Number.isFinite)) {
    throw new Error(label + ' needs exactly ' + length + ' finite values.');
  }
};
function quaternion(q: UnitQuaternion) {
  finite(q, 4, 'Actual base quaternion');
  if (Math.abs(Math.hypot(...q) - 1) > 1e-12) {
    throw new Error('Actual base quaternion must have unit length.');
  }
  return new THREE.Quaternion(...q);
}
function lookup(registry: BoardGroundRegistry) {
  const surfaces = registries.get(registry);
  if (!surfaces) {
    throw new Error('Ground geometry requires its live compiled registry.');
  }
  return surfaces;
}
function poseValid(registry: BoardGroundRegistry, pose: MixedBoundaryPose) {
  finite(pose.positionWorldMm, 3, 'Actual base position');
  quaternion(pose.rotationWorld);
  finite(pose.coordinates, registry.coordinateUnits.length, 'Independent coordinates');
}
function rotate(q: UnitQuaternion, p: Vec3): Vec3 {
  return new THREE.Vector3(...p).applyQuaternion(new THREE.Quaternion(...q)).toArray() as Vec3;
}
function deltaRotation(from: UnitQuaternion, to: UnitQuaternion) {
  const delta = new THREE.Quaternion(...to).multiply(new THREE.Quaternion(...from).invert());
  if (delta.w < 0) {
    delta.set(-delta.x, -delta.y, -delta.z, -delta.w);
  }
  return delta;
}
function operations(
  motion: BoardBoundaryMotion,
  units: readonly BoardCoordinateUnit[],
): readonly BoardMotionOperation[] {
  if (motion.kind === 'chain') {
    if (
      motion.coordinateUnits.length !== units.length ||
      motion.coordinateUnits.some((unit, i) => unit !== units[i])
    ) {
      throw new Error('Ground motion coordinate units disagree.');
    }
    return motion.operations;
  }
  if (motion.kind === 'fixed') {
    return [];
  }
  if (units[motion.coordinateIndex] !== motion.unit) {
    throw new Error('Ground motion coordinate units disagree.');
  }
  return motion.kind === 'translation'
    ? [{ kind: 'translate', coordinate: motion.coordinateIndex, axisFrameUnit: motion.axisFrameUnit }]
    : [
        {
          kind: 'rotate-z',
          coordinate: motion.coordinateIndex,
          axisFrameMm: motion.axisFrameMm,
          direction: 1,
        },
      ];
}

/** Exact minimum for one material point fixed within the common frame under
 * linear base translation and a declared shortest, sub-pi base rotation. All
 * stationary points of a+bt+A*cos(beta*t)+B*sin(beta*t) and both endpoints are
 * evaluated. A point starting on ground may therefore separate without the
 * false failure of a symmetric chord bound. */
export function fixedGroundMinimum(
  leverWorld: Vec3,
  translationYmm: number,
  rotationDelta: UnitQuaternion,
  startGapMm: number,
) {
  finite(leverWorld, 3, 'Actual fixed lever');
  finite([translationYmm, startGapMm], 2, 'Fixed ground interval');
  const d = quaternion(rotationDelta);
  if (d.w < 0) {
    d.set(-d.x, -d.y, -d.z, -d.w);
  }
  const sinHalf = Math.hypot(d.x, d.y, d.z);
  const angle = 2 * Math.atan2(sinHalf, d.w);
  if (angle >= Math.PI) {
    throw new Error('Fixed ground trajectory requires a sub-pi rotation.');
  }
  if (!sinHalf) {
    return {
      minimumGapMm: Math.min(startGapMm, startGapMm + translationYmm),
      atFraction: translationYmm < 0 ? 1 : 0,
    };
  }
  const axis = new THREE.Vector3(d.x, d.y, d.z).divideScalar(sinHalf);
  const p = new THREE.Vector3(...leverWorld);
  const A = p.y - axis.y * axis.dot(p);
  const B = axis.clone().cross(p).y;
  const value = (t: number) =>
    startGapMm + translationYmm * t - 2 * A * Math.sin((angle * t) / 2) ** 2 + B * Math.sin(angle * t);
  const candidates = [0, 1];
  const magnitude = angle * Math.hypot(A, B);
  if (magnitude > 0 && Math.abs(translationYmm) <= magnitude) {
    const shift = Math.atan2(-A, B);
    const offset = Math.acos(-translationYmm / magnitude);
    for (const sign of [-1, 1]) {
      for (const turn of [-1, 0, 1]) {
        const phase = shift + sign * offset + turn * 2 * Math.PI;
        if (phase > 0 && phase < angle) {
          candidates.push(phase / angle);
        }
      }
    }
  }
  let minimumGapMm = Infinity;
  let atFraction = 0;
  for (const t of candidates) {
    const gap = value(t);
    if (gap < minimumGapMm) {
      minimumGapMm = gap;
      atFraction = t;
    }
  }
  finite([minimumGapMm, atFraction], 2, 'Fixed ground extremum');
  return { minimumGapMm, atFraction };
}

export function compileBoardGroundBoundaries(
  inputs: readonly { bodyId: string; part: Part; motion: BoardBoundaryMotion }[],
  coordinateUnits: readonly BoardCoordinateUnit[],
): BoardGroundRegistry {
  if (
    !inputs.length ||
    !Array.isArray(coordinateUnits) ||
    !coordinateUnits.length ||
    Array.from(coordinateUnits).some((unit) => unit !== 'rad' && unit !== 'mm')
  ) {
    throw new Error('Ground geometry requires all actual boards and explicit coordinate units.');
  }
  const ids = inputs.map((input) => input.part.id);
  if (new Set(ids).size !== ids.length) {
    throw new Error('Every actual Part must appear exactly once in ground geometry.');
  }
  const motions = new Map<string, string>();
  const surfaces: Surface[] = inputs.map((input) => {
    const boundary = compileMovingBoardBoundary(input.bodyId, input.part, input.motion);
    const ops = operations(boundary.motion, coordinateUnits);
    const motion = JSON.stringify(ops);
    const old = motions.get(input.bodyId);
    if (old && old !== motion) {
      throw new Error('One rigid body cannot have different board motion chains.');
    }
    motions.set(input.bodyId, motion);
    // Exterior and hole vertices on BOTH finite-thickness faces. A plane's
    // extremum on a transformed polyhedron occurs on one of these vertices;
    // no bounding box, plate midpoint or fake support point replaces material.
    const points = boardBoundaryVertices(boundary).map((point, index) =>
      Object.freeze({
        ...point,
        pointInitialFrameMm: Object.freeze(point.pointInitialFrameMm) as Vec3,
        id: 'ground:' + JSON.stringify([point.partId, index]),
      }),
    );
    const zero = Array(coordinateUnits.length).fill(0);
    boardMotionPointBounds(coordinateUnits, ops, [0, 0, 0], zero, zero);
    return Object.freeze({ boundary, operations: ops, points: Object.freeze(points) });
  });
  const registry: BoardGroundRegistry = Object.freeze({
    kind: 'actual-board-ground-geometry',
    sourcePartIds: Object.freeze(ids),
    coordinateUnits: Object.freeze([...coordinateUnits]),
    pointCount: surfaces.reduce((sum, surface) => sum + surface.points.length, 0),
    physicalPassed: false,
  });
  registries.set(registry, Object.freeze(surfaces));
  return registry;
}
export function boardGroundSurfaceSummary(registry: BoardGroundRegistry) {
  return lookup(registry).map((surface) => ({
    bodyId: surface.boundary.bodyId,
    partId: surface.boundary.part.id,
    pointCount: surface.points.length,
  }));
}

/** Integral of a whole-path speed bound for every actual material vertex.
 * This controls a configuration correction in millimetres even when its
 * independent coordinates mix radians and millimetres. It never adds a
 * correction divided by dt to physical velocity. */
export function boardGroundMotionBound(
  registry: BoardGroundRegistry,
  from: MixedBoundaryPose,
  to: MixedBoundaryPose,
  options: { baseSweepAngleRad: number },
) {
  const surfaces = lookup(registry);
  poseValid(registry, from);
  poseValid(registry, to);
  finite([options.baseSweepAngleRad], 1, 'Actual base sweep');
  const delta = deltaRotation(from.rotationWorld, to.rotationWorld);
  const angle = 2 * Math.atan2(Math.hypot(delta.x, delta.y, delta.z), delta.w);
  if (
    options.baseSweepAngleRad < 0 ||
    options.baseSweepAngleRad >= Math.PI ||
    Math.abs(angle - options.baseSweepAngleRad) > 1e-10
  ) {
    throw new Error('Correction requires its actual sub-pi base sweep.');
  }
  const translation = Math.hypot(...from.positionWorldMm.map((v, i) => to.positionWorldMm[i] - v));
  let maximumPointTravelMm = 0;
  for (const surface of surfaces) {
    for (const point of surface.points) {
      const bound = boardMotionPointBounds(
        registry.coordinateUnits,
        surface.operations,
        point.pointInitialFrameMm,
        from.coordinates,
        to.coordinates,
      );
      const travel = translation + angle * bound.normMm + bound.firstMm;
      finite([travel], 1, 'Actual material correction bound');
      maximumPointTravelMm = Math.max(maximumPointTravelMm, travel);
    }
  }
  return {
    maximumPointTravelMm,
    sourcePartIds: registry.sourcePartIds,
    checkedPoints: registry.pointCount,
    physicalPassed: false as const,
  };
}

/** Ground normals and two tangent rows use all six free-base columns and all
 * independent coordinates. Only actual near-ground material vertices enter
 * the solver; contact search is not a nonpenetration certificate. */
export function boardGroundContacts(
  registry: BoardGroundRegistry,
  pose: MixedBoundaryPose,
  groundYmm: number,
  frictionCoefficient: number,
): FloatingContactConstraint[] {
  const surfaces = lookup(registry);
  poseValid(registry, pose);
  finite([groundYmm, frictionCoefficient], 2, 'Ground contact parameters');
  if (frictionCoefficient < 0) {
    throw new Error('Ground friction must be nonnegative.');
  }
  const result: FloatingContactConstraint[] = [];
  const rotation = new THREE.Quaternion(...pose.rotationWorld);
  for (const surface of surfaces) {
    for (const point of surface.points) {
      const p = boardPointFrame(surface.boundary.motion, point.pointInitialFrameMm, pose.coordinates);
      const world = new THREE.Vector3(...p).applyQuaternion(rotation);
      if (world.y + pose.positionWorldMm[1] - groundYmm > 1e-8) {
        continue;
      }
      const normal = movingBoundaryPointState(surface.boundary, point, pose, [0, 1, 0]);
      result.push({
        id: point.id,
        sourcePartIds: [point.partId],
        kind: 'ground',
        frictionCoefficient,
        normalJacobian: normal.jacobian,
        tangentJacobianPair: [
          movingBoundaryPointState(surface.boundary, point, pose, [1, 0, 0]).jacobian,
          movingBoundaryPointState(surface.boundary, point, pose, [0, 0, 1]).jacobian,
        ],
        pointWorldMm: normal.pointWorldMm,
      });
    }
  }
  return result;
}

export interface BoardGroundIntervalResult {
  status: 'passed' | 'failed' | 'incomplete';
  physicalPassed: false;
  sourcePartIds: readonly string[];
  certifiedPoints: number;
  certifiedPointIntervals: number;
  examinedPointIntervals: number;
  subdivisions: number;
  maximumDepth: number;
  minimumProvenGapMm: number;
  maximumChordErrorMm: number;
  code?: string;
  partId?: string;
  pointId?: string;
  atFraction?: number;
  gapMm?: number;
  scope: string;
}
/** The accepted path is affine in every independent coordinate and base
 * position, and the declared sub-pi shortest arc for base orientation. If
 * p(t) has bounds L/B1/B2, the world point's second derivative is bounded by
 * beta² L+2 beta B1+B2. This covers every intermediate time. Subdivision only
 * proves this SAME path, never retries the integrator at a higher precision. */
export function certifyBoardGroundInterval(
  registry: BoardGroundRegistry,
  from: MixedBoundaryPose,
  to: MixedBoundaryPose,
  groundYmm: number,
  options: {
    baseSweepAngleRad: number;
    maximumDepth?: number;
    maximumPointIntervals?: number;
    cancelled?: () => boolean;
  },
): BoardGroundIntervalResult {
  return certifyInterval(registry, from, to, groundYmm, options);
}
/** The same full world support proof for a compiled curved internal path.
 * The free base still uses its declared linear/sub-pi trajectory. */
export function certifyBoardGroundAnalyticPath(
  registry: BoardGroundRegistry,
  from: Pick<MixedBoundaryPose, 'positionWorldMm' | 'rotationWorld'>,
  to: Pick<MixedBoundaryPose, 'positionWorldMm' | 'rotationWorld'>,
  path: BoardCoordinatePath,
  groundYmm: number,
  options: Parameters<typeof certifyBoardGroundInterval>[4],
): BoardGroundIntervalResult {
  if (
    path.coordinateUnits.length !== registry.coordinateUnits.length ||
    path.coordinateUnits.some((unit, i) => unit !== registry.coordinateUnits[i])
  ) {
    throw new Error('Analytic ground path has incompatible actual coordinate units.');
  }
  return certifyInterval(
    registry,
    { ...from, coordinates: sampleBoardCoordinatePath(path, 0).coordinates },
    { ...to, coordinates: sampleBoardCoordinatePath(path, 1).coordinates },
    groundYmm,
    options,
    path,
  );
}
function certifyInterval(
  registry: BoardGroundRegistry,
  from: MixedBoundaryPose,
  to: MixedBoundaryPose,
  groundYmm: number,
  options: {
    baseSweepAngleRad: number;
    maximumDepth?: number;
    maximumPointIntervals?: number;
    cancelled?: () => boolean;
  },
  path?: BoardCoordinatePath,
): BoardGroundIntervalResult {
  const surfaces = lookup(registry);
  poseValid(registry, from);
  poseValid(registry, to);
  finite([groundYmm, options.baseSweepAngleRad], 2, 'Ground interval parameters');
  const maximumDepth = options.maximumDepth ?? 10;
  const budget = options.maximumPointIntervals ?? 250000;
  if (
    !Number.isSafeInteger(maximumDepth) ||
    maximumDepth < 0 ||
    maximumDepth > 24 ||
    !Number.isSafeInteger(budget) ||
    budget < 1
  ) {
    throw new Error('Invalid explicit ground proof budget.');
  }
  const delta = deltaRotation(from.rotationWorld, to.rotationWorld);
  const angle = 2 * Math.atan2(Math.hypot(delta.x, delta.y, delta.z), delta.w);
  if (
    options.baseSweepAngleRad < 0 ||
    options.baseSweepAngleRad >= Math.PI ||
    Math.abs(options.baseSweepAngleRad - angle) > 1e-10
  ) {
    throw new Error(
      'The actual base sweep must match the declared sub-pi shortest trajectory; wrapped full turns are not accepted.',
    );
  }
  const result: BoardGroundIntervalResult = {
    status: 'passed',
    physicalPassed: false,
    sourcePartIds: registry.sourcePartIds,
    certifiedPoints: 0,
    certifiedPointIntervals: 0,
    examinedPointIntervals: 0,
    subdivisions: 0,
    maximumDepth: 0,
    minimumProvenGapMm: Infinity,
    maximumChordErrorMm: 0,
    scope:
      'Every true finite-thickness exterior/hole vertex against a horizontal plane, over the entire affine independent-coordinate and declared shortest-base-rotation path. Ground geometry only; no contact force, joint, material-pair, energy or production pass.',
  };
  if (path) {
    result.scope =
      'Every true finite-thickness exterior/hole vertex over the entire compiled analytic internal-coordinate path, with declared linear base translation and sub-pi base rotation. Analytic expression derivatives and whole-point curvature bounds retain the original ground tolerance and proof budgets. No force, material or production pass.';
  }
  const interpolate = (fraction: number): MixedBoundaryPose => ({
    positionWorldMm: from.positionWorldMm.map((v, i) => v + fraction * (to.positionWorldMm[i] - v)) as Vec3,
    rotationWorld: new THREE.Quaternion(...from.rotationWorld)
      .slerp(new THREE.Quaternion(...to.rotationWorld), fraction)
      .toArray(),
    coordinates: path
      ? sampleBoardCoordinatePath(path, fraction).coordinates
      : from.coordinates.map((v, i) => v + fraction * (to.coordinates[i] - v)),
  });
  const fail = (
    surface: Surface,
    point: BoardGroundPoint,
    status: 'failed' | 'incomplete',
    code: string,
    t: number,
    gap?: number,
  ) => {
    Object.assign(result, {
      status,
      code,
      partId: surface.boundary.part.id,
      pointId: point.id,
      atFraction: t,
      gapMm: gap,
    });
    return false;
  };
  const height = (surface: Surface, point: BoardGroundPoint, pose: MixedBoundaryPose) =>
    rotate(
      pose.rotationWorld,
      boardPointFrame(surface.boundary.motion, point.pointInitialFrameMm, pose.coordinates),
    )[1] +
    pose.positionWorldMm[1] -
    groundYmm;
  const prove = (
    surface: Surface,
    point: BoardGroundPoint,
    a: MixedBoundaryPose,
    b: MixedBoundaryPose,
    t0: number,
    t1: number,
    depth: number,
  ): boolean => {
    if (options.cancelled?.()) {
      return fail(surface, point, 'incomplete', 'GROUND_PROOF_CANCELLED', t0);
    }
    if (++result.examinedPointIntervals > budget) {
      return fail(surface, point, 'incomplete', 'GROUND_PROOF_BUDGET_EXHAUSTED', t0);
    }
    result.maximumDepth = Math.max(result.maximumDepth, depth);
    const ga = height(surface, point, a);
    const gb = height(surface, point, b);
    finite([ga, gb], 2, 'Actual ground gap');
    if (ga < -EPS) {
      return fail(surface, point, 'failed', 'ACTUAL_GROUND_OVERLAP', t0, ga);
    }
    if (gb < -EPS) {
      return fail(surface, point, 'failed', 'ACTUAL_GROUND_OVERLAP', t1, gb);
    }
    const stationary = path
      ? surface.operations.every(
          (op) => boundBoardCoordinatePath(path, t0, t1).firstAbsolute[op.coordinate] === 0,
        )
      : surface.operations.every((op) => a.coordinates[op.coordinate] === b.coordinates[op.coordinate]);
    if (stationary) {
      const minimum = fixedGroundMinimum(
        rotate(
          a.rotationWorld,
          boardPointFrame(surface.boundary.motion, point.pointInitialFrameMm, a.coordinates),
        ),
        b.positionWorldMm[1] - a.positionWorldMm[1],
        deltaRotation(a.rotationWorld, b.rotationWorld).toArray(),
        ga,
      );
      if (minimum.minimumGapMm < -EPS) {
        return fail(
          surface,
          point,
          'failed',
          'ACTUAL_GROUND_OVERLAP',
          t0 + (t1 - t0) * minimum.atFraction,
          minimum.minimumGapMm,
        );
      }
      result.minimumProvenGapMm = Math.min(result.minimumProvenGapMm, minimum.minimumGapMm);
      result.certifiedPointIntervals++;
      return true;
    }
    const bound = path
      ? boardMotionPointAnalyticBounds(
          registry.coordinateUnits,
          surface.operations,
          point.pointInitialFrameMm,
          path,
          t0,
          t1,
        )
      : boardMotionPointBounds(
          registry.coordinateUnits,
          surface.operations,
          point.pointInitialFrameMm,
          a.coordinates,
          b.coordinates,
        );
    const beta = angle * (t1 - t0);
    const error = (beta * beta * bound.normMm + 2 * beta * bound.firstMm + bound.secondMm) / 8;
    const gap = Math.min(ga, gb) - error;
    finite([error, gap], 2, 'Whole ground curvature bound');
    result.maximumChordErrorMm = Math.max(result.maximumChordErrorMm, error);
    if (gap >= -EPS) {
      result.minimumProvenGapMm = Math.min(result.minimumProvenGapMm, gap);
      result.certifiedPointIntervals++;
      return true;
    }
    const mid = t0 + (t1 - t0) / 2;
    const m = interpolate(mid);
    const gm = height(surface, point, m);
    if (gm < -EPS) {
      return fail(surface, point, 'failed', 'ACTUAL_GROUND_OVERLAP', mid, gm);
    }
    if (depth >= maximumDepth) {
      return fail(surface, point, 'incomplete', 'GROUND_INTERVAL_UNPROVED', t0, gap);
    }
    result.subdivisions++;
    return prove(surface, point, a, m, t0, mid, depth + 1) && prove(surface, point, m, b, mid, t1, depth + 1);
  };
  for (const surface of surfaces) {
    for (const point of surface.points) {
      if (!prove(surface, point, from, to, 0, 1, 0)) {
        return result;
      }
      result.certifiedPoints++;
    }
  }
  return result;
}
