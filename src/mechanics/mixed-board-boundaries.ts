import * as THREE from 'three';
import { localToWorld, normalizeProfile } from '../core/geometry';
import type { Part, Vec3 } from '../core/types';
import { convexPolygons } from '../physics/colliders';
import type { UnitQuaternion } from './floating-base-physics';
import { boardMotionPoint, type BoardCoordinateUnit, type BoardMotionOperation } from './board-motion-chain';
import { boardMotionPointBounds, boardMotionPointAnalyticBounds } from './board-motion-bounds';
import { sampleBoardCoordinatePath, type BoardCoordinatePath } from './board-coordinate-path';

/** Geometry-only reusable contract. These raw helpers confer NO source,
 * dynamics or production capability. Admission remains with an actual-source
 * compiler; coordinates carry explicit units and are never called angles. */
export type BoardBoundaryMotion =
  | { kind: 'fixed' }
  | { kind: 'rotation'; coordinateIndex: number; unit: 'rad'; axisFrameMm: Vec3 }
  | { kind: 'translation'; coordinateIndex: number; unit: 'mm'; axisFrameUnit: Vec3 }
  | {
      kind: 'chain';
      coordinateUnits: readonly BoardCoordinateUnit[];
      operations: readonly BoardMotionOperation[];
    };
export interface MovingBoardBoundary {
  bodyId: string;
  part: Part;
  motion: BoardBoundaryMotion;
  cells: BoardConvexCell[];
  outerEnvelope: { vertices: Vec3[]; radiusMm: number };
}
export interface BoardConvexCell {
  vertices: Vec3[];
  ringSize: number;
  radiusMm: number;
}
export interface MixedBoundaryPose {
  positionWorldMm: Vec3;
  rotationWorld: UnitQuaternion;
  coordinates: readonly number[];
}
export interface BoardMaterialPoint {
  bodyId: string;
  partId: string;
  pointInitialFrameMm: Vec3;
}
const EPS = 1e-10;
const compiledBoundaries = new WeakSet<MovingBoardBoundary>();
const staticPairProofs = new WeakMap<MovingBoardBoundary, WeakSet<MovingBoardBoundary>>();
const sub = (a: Vec3, b: Vec3): Vec3 => a.map((v, i) => v - b[i]) as Vec3;
const add = (a: Vec3, b: Vec3): Vec3 => a.map((v, i) => v + b[i]) as Vec3;
const scale = (a: Vec3, s: number): Vec3 => a.map((v) => v * s) as Vec3;
const dot = (a: Vec3, b: Vec3) => a.reduce((s, v, i) => s + v * b[i], 0);
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
function vector(v: readonly number[], n: number, label: string) {
  if (!Array.isArray(v) || v.length !== n || !Array.from(v).every(Number.isFinite)) {
    throw new Error(label + ' requires finite coordinates.');
  }
}
function frozen<T>(v: T): T {
  if (v && typeof v === 'object') {
    Object.values(v).forEach(frozen);
    Object.freeze(v);
  }
  return v;
}
function qvalue(m: BoardBoundaryMotion, q: readonly number[]) {
  if (!Array.isArray(q) || !Array.from(q).every(Number.isFinite)) {
    throw new Error('Independent coordinates must be finite.');
  }
  if (m.kind === 'fixed') {
    return 0;
  }
  if (m.kind === 'chain') {
    vector(q, m.coordinateUnits.length, 'Serial board coordinates');
    return 0;
  }
  if (!Number.isInteger(m.coordinateIndex) || m.coordinateIndex < 0 || m.coordinateIndex >= q.length) {
    throw new Error('Moving boundary coordinate is absent.');
  }
  return q[m.coordinateIndex];
}
export function boardPointFrame(m: BoardBoundaryMotion, p: Vec3, q: readonly number[]): Vec3 {
  const value = qvalue(m, q);
  if (m.kind === 'fixed') {
    return [...p];
  }
  if (m.kind === 'translation') {
    return add(p, scale(m.axisFrameUnit, value));
  }
  if (m.kind === 'chain') {
    // Position-only evaluation avoids allocating an entire derivative tensor
    // for every convex vertex. The immutable chain is validated at compilation;
    // contact rows below still use the same analytic full Jacobian.
    let point: Vec3 = [...p];
    for (const op of m.operations) {
      if (op.kind === 'translate') {
        point = add(point, scale(op.axisFrameUnit, q[op.coordinate]));
      } else {
        const v = sub(point, op.axisFrameMm);
        const a = op.direction * q[op.coordinate];
        const c = Math.cos(a);
        const s = Math.sin(a);
        point = add(op.axisFrameMm, [c * v[0] - s * v[1], s * v[0] + c * v[1], v[2]]);
      }
    }
    vector(point, 3, 'Serial material point');
    return point;
  }
  const v = sub(p, m.axisFrameMm);
  const c = Math.cos(value);
  const s = Math.sin(value);
  return add(m.axisFrameMm, [c * v[0] - s * v[1], s * v[0] + c * v[1], v[2]]);
}
/** Actual extruded polygon cells, including all true holes and board thickness. */
export function compileMovingBoardBoundary(
  bodyId: string,
  part: Part,
  motion: BoardBoundaryMotion,
): MovingBoardBoundary {
  if (!bodyId || !part.id) {
    throw new Error('Board boundary requires actual body and Part IDs.');
  }
  if (!Number.isFinite(part.thickness) || part.thickness <= 0) {
    throw new Error('Real material requires positive finite thickness.');
  }
  vector(part.position, 3, 'Actual board position');
  vector(part.rotation, 3, 'Actual board rotation');
  if (
    (motion.kind === 'rotation' && motion.unit !== 'rad') ||
    (motion.kind === 'translation' && motion.unit !== 'mm')
  ) {
    throw new Error('Moving boundary coordinates require explicit rad/mm units.');
  }
  if (motion.kind === 'rotation') {
    vector(motion.axisFrameMm, 3, 'Actual rotation axis');
  }
  if (motion.kind === 'translation') {
    vector(motion.axisFrameUnit, 3, 'Actual guide direction');
    if (Math.abs(Math.hypot(...motion.axisFrameUnit) - 1) > 1e-12) {
      throw new Error('Guide direction must be unit length.');
    }
  }
  if (motion.kind === 'chain') {
    const q = Array(motion.coordinateUnits.length).fill(0);
    boardMotionPointBounds(motion.coordinateUnits, motion.operations, [0, 0, 0], q, q);
  }
  if (!['fixed', 'rotation', 'translation', 'chain'].includes(motion.kind)) {
    throw new Error('Unsupported actual boundary motion.');
  }
  const radius = (points: Vec3[]) =>
    motion.kind === 'rotation'
      ? points.reduce(
          (maximum, p) =>
            Math.max(maximum, Math.hypot(p[0] - motion.axisFrameMm[0], p[1] - motion.axisFrameMm[1])),
          0,
        )
      : 0;
  const cells = convexPolygons(part).map((ring) => {
    const vertices = [-part.thickness / 2, part.thickness / 2].flatMap((z) =>
      ring.map(([x, y]) => localToWorld(part, [x, y, z])),
    );
    return { vertices, ringSize: ring.length, radiusMm: radius(vertices) };
  });
  if (!cells.length) {
    throw new Error('Part has no material cells.');
  }
  const outerVertices = normalizeProfile(part).outline.flatMap(([x, y]) =>
    [-part.thickness / 2, part.thickness / 2].map((z) => localToWorld(part, [x, y, z])),
  );
  const outerEnvelope = { vertices: outerVertices, radiusMm: radius(outerVertices) };
  const boundary = frozen({
    bodyId,
    part: structuredClone(part),
    motion: structuredClone(motion),
    cells,
    outerEnvelope,
  });
  compiledBoundaries.add(boundary);
  return boundary;
}

/** Put the COMPLETE supplied material set in one actual body's moving frame.
 * If A(q)=O_m ... O_1, append O_m^-1,...,O_1^-1 to EVERY body's listed
 * operation pipeline. Distances/intersections are invariant under this common
 * rigid transform at each time. Original absolute independent coordinates,
 * material vertices/holes/thickness and body/Part identities are retained.
 *
 * Only exact adjacent inverse descriptors cancel; nearby axes are not equal,
 * nor may a rotation cancel across a noncommuting translation. This is a
 * geometry proof coordinate choice, never a constraint fixing a physical body.
 * Ground, inertia and contact impulses must stay in their original frame. */
export function rebaseMovingBoardBoundaries(
  boundaries: readonly MovingBoardBoundary[],
  referenceBodyId: string,
  coordinateUnits: readonly BoardCoordinateUnit[],
): MovingBoardBoundary[] {
  if (
    !boundaries.length ||
    !Array.isArray(coordinateUnits) ||
    !coordinateUnits.length ||
    Array.from(coordinateUnits).some((unit) => unit !== 'rad' && unit !== 'mm')
  ) {
    throw new Error('Relative material proof requires the full compiled boards and declared units.');
  }
  if (boundaries.some((boundary) => !compiledBoundaries.has(boundary))) {
    throw new Error(
      'Relative material proof requires immutable compiled boundaries, not copied geometry handles.',
    );
  }
  const ids = boundaries.map((boundary) => boundary.part.id);
  if (new Set(ids).size !== ids.length) {
    throw new Error('Every source Part must occur exactly once in a relative material proof.');
  }
  const normalize = (motion: BoardBoundaryMotion): BoardMotionOperation[] => {
    if (motion.kind === 'fixed') {
      return [];
    }
    if (motion.kind === 'chain') {
      if (
        motion.coordinateUnits.length !== coordinateUnits.length ||
        motion.coordinateUnits.some((unit, i) => unit !== coordinateUnits[i])
      ) {
        throw new Error('Relative material proof coordinate units disagree.');
      }
      return structuredClone([...motion.operations]);
    }
    if (coordinateUnits[motion.coordinateIndex] !== motion.unit) {
      throw new Error('Relative material proof coordinate units disagree.');
    }
    return motion.kind === 'rotation'
      ? [
          {
            kind: 'rotate-z',
            coordinate: motion.coordinateIndex,
            axisFrameMm: [...motion.axisFrameMm],
            direction: 1,
          },
        ]
      : [{ kind: 'translate', coordinate: motion.coordinateIndex, axisFrameUnit: [...motion.axisFrameUnit] }];
  };
  const sameVector = (a: Vec3, b: Vec3) => a.every((value, i) => value === b[i]);
  const bodyOperations = new Map<string, BoardMotionOperation[]>();
  const zero = Array(coordinateUnits.length).fill(0);
  for (const boundary of boundaries) {
    const ops = normalize(boundary.motion);
    const old = bodyOperations.get(boundary.bodyId);
    boardMotionPointBounds(coordinateUnits, ops, [0, 0, 0], zero, zero);
    if (old && JSON.stringify(old) !== JSON.stringify(ops)) {
      throw new Error('One actual rigid body cannot have inconsistent material motion chains.');
    }
    bodyOperations.set(boundary.bodyId, ops);
  }
  const reference = bodyOperations.get(referenceBodyId);
  if (!reference) {
    throw new Error('The relative material reference body is not an actual supplied body.');
  }
  const inverse = reference
    .slice()
    .reverse()
    .map((op): BoardMotionOperation =>
      op.kind === 'rotate-z'
        ? { ...op, direction: op.direction === 1 ? -1 : 1 }
        : { ...op, axisFrameUnit: op.axisFrameUnit.map((value) => -value) as Vec3 },
    );
  const opposite = (a: BoardMotionOperation, b: BoardMotionOperation) =>
    a.coordinate === b.coordinate &&
    (a.kind === 'rotate-z' && b.kind === 'rotate-z'
      ? a.direction === -b.direction && sameVector(a.axisFrameMm, b.axisFrameMm)
      : a.kind === 'translate' &&
        b.kind === 'translate' &&
        a.axisFrameUnit.every((value, i) => value === -b.axisFrameUnit[i]));
  const motions = new Map<string, BoardBoundaryMotion>();
  for (const [id, ops] of bodyOperations) {
    const reduced: BoardMotionOperation[] = [];
    for (const op of [...ops, ...inverse]) {
      if (reduced.length && opposite(reduced[reduced.length - 1], op)) {
        reduced.pop();
      } else {
        reduced.push(op);
      }
    }
    motions.set(
      id,
      reduced.length
        ? { kind: 'chain', coordinateUnits: [...coordinateUnits], operations: reduced }
        : { kind: 'fixed' },
    );
  }
  return boundaries.map((boundary) => {
    // Reuse exactly the immutable source material decomposition. No new hull,
    // filled aperture, re-triangulation or implicit rigid union is introduced.
    const relative = frozen({ ...boundary, motion: motions.get(boundary.bodyId)! });
    compiledBoundaries.add(relative);
    return relative;
  });
}
/** Unit-aware point Jacobian: columns 0..2 are base mm, 3..5 base rad,
 * remaining columns use their coordinate descriptors (e.g. rad then mm). */
export function movingBoundaryPointState(
  boundary: MovingBoardBoundary,
  point: BoardMaterialPoint,
  pose: MixedBoundaryPose,
  directionWorldUnit: Vec3,
) {
  if (point.bodyId !== boundary.bodyId || point.partId !== boundary.part.id) {
    throw new Error('Point must refer to the actual board body.');
  }
  vector(point.pointInitialFrameMm, 3, 'Real point');
  vector(pose.positionWorldMm, 3, 'Base position');
  vector(pose.rotationWorld, 4, 'Base quaternion');
  vector(directionWorldUnit, 3, 'Contact normal');
  if (
    Math.abs(Math.hypot(...pose.rotationWorld) - 1) > 1e-12 ||
    Math.abs(Math.hypot(...directionWorldUnit) - 1) > 1e-12
  ) {
    throw new Error('Base quaternion and contact normal must be unit length.');
  }
  const p = boardPointFrame(boundary.motion, point.pointInitialFrameMm, pose.coordinates);
  const rotation = new THREE.Quaternion(...pose.rotationWorld);
  const lever = new THREE.Vector3(...p).applyQuaternion(rotation).toArray() as Vec3;
  const jacobian = [
    ...directionWorldUnit,
    ...cross(lever, directionWorldUnit),
    ...Array(pose.coordinates.length).fill(0),
  ];
  const m = boundary.motion;
  let derivative: Vec3 = [0, 0, 0];
  if (m.kind === 'rotation') {
    const r = sub(p, m.axisFrameMm);
    derivative = [-r[1], r[0], 0];
  } else if (m.kind === 'translation') {
    derivative = [...m.axisFrameUnit];
  }
  if (m.kind === 'chain') {
    const actual = boardMotionPoint(
      m.coordinateUnits,
      m.operations,
      point.pointInitialFrameMm,
      pose.coordinates,
    );
    actual.jacobianFrameMmPerCoordinate.forEach((column, i) => {
      jacobian[6 + i] = dot(
        new THREE.Vector3(...column).applyQuaternion(rotation).toArray() as Vec3,
        directionWorldUnit,
      );
    });
  } else if (m.kind !== 'fixed') {
    jacobian[6 + m.coordinateIndex] = dot(
      new THREE.Vector3(...derivative).applyQuaternion(rotation).toArray() as Vec3,
      directionWorldUnit,
    );
  }
  return { pointFrameMm: p, pointWorldMm: add(pose.positionWorldMm, lever), jacobian };
}
export function movingBoundaryNormalJacobian(
  a: MovingBoardBoundary,
  pa: BoardMaterialPoint,
  b: MovingBoardBoundary,
  pb: BoardMaterialPoint,
  pose: MixedBoundaryPose,
  normalWorldAtoB: Vec3,
) {
  const aa = movingBoundaryPointState(a, pa, pose, normalWorldAtoB);
  const bb = movingBoundaryPointState(b, pb, pose, normalWorldAtoB);
  return {
    a: aa,
    b: bb,
    normalJacobian: bb.jacobian.map((v, i) => v - aa.jacobian[i]),
    signedPointGapMm: dot(sub(bb.pointWorldMm, aa.pointWorldMm), normalWorldAtoB),
  };
}

type Box = { min: Vec3; max: Vec3 };
type CellPose = { vertices: Vec3[]; normals: Vec3[]; edges: Vec3[]; box: Box };
function box(vertices: Vec3[]): Box {
  const result: Box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (const p of vertices) {
    for (let k = 0; k < 3; k++) {
      result.min[k] = Math.min(result.min[k], p[k]);
      result.max[k] = Math.max(result.max[k], p[k]);
    }
  }
  return result;
}
function unit(v: Vec3): Vec3 | null {
  const n = Math.hypot(...v);
  return n > 1e-12 ? scale(v, 1 / n) : null;
}
function distinct(vectors: Vec3[]): Vec3[] {
  const result: Vec3[] = [];
  for (const v of vectors) {
    const n = unit(v);
    if (n && !result.some((r) => Math.hypot(...cross(n, r)) < 1e-12)) {
      result.push(n);
    }
  }
  return result;
}
function cellPose(b: MovingBoardBoundary, c: BoardConvexCell, q: readonly number[]): CellPose {
  const vertices = c.vertices.map((p) => boardPointFrame(b.motion, p, q));
  const n = c.ringSize;
  const normal = unit(sub(vertices[n], vertices[0]))!;
  const edges = distinct(vertices.slice(0, n).map((p, i) => sub(vertices[(i + 1) % n], p)));
  return {
    vertices,
    normals: distinct([normal, ...edges.map((e) => cross(e, normal))]),
    edges: [normal, ...edges],
    box: box(vertices),
  };
}
function* axes(a: CellPose, b: CellPose): Generator<Vec3> {
  yield [1, 0, 0];
  yield [0, 1, 0];
  yield [0, 0, 1];
  yield* a.normals;
  yield* b.normals;
  for (const ea of a.edges) {
    for (const eb of b.edges) {
      const n = unit(cross(ea, eb));
      if (n) {
        yield n;
      }
    }
  }
}
function span(c: CellPose, n: Vec3): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of c.vertices) {
    const d = dot(p, n);
    lo = Math.min(lo, d);
    hi = Math.max(hi, d);
  }
  return [lo, hi];
}
function separation(a: CellPose, b: CellPose, n: Vec3) {
  const [al, ah] = span(a, n);
  const [bl, bh] = span(b, n);
  return { forward: bl - ah, reverse: al - bh };
}
function penetration(a: CellPose, b: CellPose): number {
  let depth = Infinity;
  for (const n of axes(a, b)) {
    const s = separation(a, b, n);
    const gap = Math.max(s.forward, s.reverse);
    if (gap >= -EPS) {
      return 0;
    }
    depth = Math.min(depth, -gap);
  }
  return depth;
}
function curveError(
  b: MovingBoardBoundary,
  c: { radiusMm: number; vertices: Vec3[] },
  from: readonly number[],
  to: readonly number[],
): number {
  if (b.motion.kind === 'chain') {
    const m = b.motion;
    let maximum = 0;
    for (const p of c.vertices) {
      maximum = Math.max(
        maximum,
        boardMotionPointBounds(m.coordinateUnits, m.operations, p, from, to).chordDeviationMm,
      );
    }
    return maximum;
  }
  if (b.motion.kind !== 'rotation') {
    return 0;
  }
  const d = qvalue(b.motion, to) - qvalue(b.motion, from);
  return (c.radiusMm * d * d) / 8;
}
function sweptBox(start: CellPose, end: CellPose, error: Vec3): Box {
  return {
    min: [0, 1, 2].map((k) => Math.min(start.box.min[k], end.box.min[k]) - error[k]) as Vec3,
    max: [0, 1, 2].map((k) => Math.max(start.box.max[k], end.box.max[k]) + error[k]) as Vec3,
  };
}
function separatedBoxes(a: Box, b: Box) {
  return [0, 1, 2].some((k) => Math.min(a.max[k], b.max[k]) - Math.max(a.min[k], b.min[k]) <= EPS);
}
export interface BoardIntervalResult {
  status: 'passed' | 'failed' | 'incomplete';
  physicalPassed: false;
  from: readonly number[];
  to: readonly number[];
  sourcePartIds: string[];
  checkedBoardPairs: number;
  certifiedCellIntervals: number;
  subdivisions: number;
  maximumDepth: number;
  code?: string;
  partA?: string;
  partB?: string;
  atFraction?: number;
  penetrationMm?: number;
  certifiedBoardEnvelopes: number;
  cachedRigidBoardPairs: number;
  cellPoseEvaluations: number;
  cellPoseCacheHits: number;
  hierarchyBoxTests: number;
  hierarchyCertifiedCellPairs: number;
  relativeFrameCellProofs: number;
  relativeFrameCellAttempts: number;
  scope: string;
}
/** Continuous material proof for actual independent straight coordinate paths.
 * Fixed-axis rotation has a certified projected chord error R*delta²/8;
 * translation has zero chord error. A separating SAT axis at BOTH endpoints
 * beyond that bound proves the entire interval. Midpoint subdivision only
 * refines geometry proof: it never changes dynamics dt or coordinate values.
 * Common floating-base pose cancels from mutual material separation. */
export function certifyMovingBoardInterval(
  boundaries: readonly MovingBoardBoundary[],
  from: readonly number[],
  to: readonly number[],
  options: { maximumDepth?: number; maximumCellIntervals?: number; cancelled?: () => boolean } = {},
): BoardIntervalResult {
  return certifyInterval(boundaries, from, to, options);
}
/** Whole real solids on one compiled analytic path, including hidden motion
 * between equal endpoints. Bounds come from the expression compiler, never
 * from an arbitrary caller callback, sampled chord or supplied tolerance. */
export function certifyMovingBoardAnalyticPath(
  boundaries: readonly MovingBoardBoundary[],
  path: BoardCoordinatePath,
  options: Parameters<typeof certifyMovingBoardInterval>[3] = {},
): BoardIntervalResult {
  const from = sampleBoardCoordinatePath(path, 0).coordinates;
  const to = sampleBoardCoordinatePath(path, 1).coordinates;
  return certifyInterval(boundaries, from, to, options, path);
}
function certifyInterval(
  boundaries: readonly MovingBoardBoundary[],
  from: readonly number[],
  to: readonly number[],
  options: { maximumDepth?: number; maximumCellIntervals?: number; cancelled?: () => boolean },
  path?: BoardCoordinatePath,
): BoardIntervalResult {
  const maxDepth = options.maximumDepth ?? 10;
  const maxIntervals = options.maximumCellIntervals ?? 250000;
  if (
    !boundaries.length ||
    from.length !== to.length ||
    !from.length ||
    ![...from, ...to].every(Number.isFinite) ||
    !Number.isInteger(maxDepth) ||
    maxDepth < 0 ||
    maxDepth > 24 ||
    !Number.isInteger(maxIntervals) ||
    maxIntervals < 1
  ) {
    throw new Error('Invalid actual material interval or explicit proof budget.');
  }
  const partIds = boundaries.map((b) => b.part.id);
  if (new Set(partIds).size !== partIds.length) {
    throw new Error('Each actual Part must occur exactly once.');
  }
  const bodyMotions = new Map<string, string>();
  const units = new Map<number, string>();
  const unit = (index: number, value: string) => {
    const prior = units.get(index);
    if (prior && prior !== value) {
      throw new Error('One independent coordinate cannot be both rad and mm.');
    }
    units.set(index, value);
  };
  for (const b of boundaries) {
    const motion = JSON.stringify(b.motion);
    const previous = bodyMotions.get(b.bodyId);
    if (previous && previous !== motion) {
      throw new Error('Parts of one rigid body must share the same actual motion.');
    }
    bodyMotions.set(b.bodyId, motion);
    qvalue(b.motion, from);
    qvalue(b.motion, to);
    if (b.motion.kind === 'chain') {
      b.motion.coordinateUnits.forEach((value, index) => unit(index, value));
    } else if (b.motion.kind !== 'fixed') {
      unit(b.motion.coordinateIndex, b.motion.unit);
    }
  }
  const result: BoardIntervalResult = {
    status: 'passed',
    physicalPassed: false,
    from: [...from],
    to: [...to],
    sourcePartIds: partIds,
    checkedBoardPairs: 0,
    certifiedCellIntervals: 0,
    subdivisions: 0,
    maximumDepth: 0,
    certifiedBoardEnvelopes: 0,
    cachedRigidBoardPairs: 0,
    cellPoseEvaluations: 0,
    cellPoseCacheHits: 0,
    hierarchyBoxTests: 0,
    hierarchyCertifiedCellPairs: 0,
    relativeFrameCellProofs: 0,
    relativeFrameCellAttempts: 0,
    scope:
      'Actual convex decompositions of every cut polygon, its holes and finite thickness; entire declared independent rad/mm straight coordinate interpolation only. Separated whole-board and swept-cell hierarchy envelopes are conservative supersets, never filled-hole collision geometry. A common inverse actual-body transform may prove the same full cell interval in relative coordinates, preserving all source material. Same-body immutable pairs retain their previously proved fixed relative geometry. This is not loaded dynamics, ground, energy, friction or production acceptance.',
  };
  let examined = 0;
  if (path) {
    for (const [index, unit] of units) {
      if (path.coordinateUnits[index] !== unit) {
        throw new Error('Analytic material path has incompatible actual coordinate units.');
      }
    }
    result.scope =
      'Every actual holed/thick convex material cell over the entire compiled analytic coordinate curve. Outward expression jets and serial B2 bounds cover between endpoints; the original SAT tolerance, subdivision depth and work budget are unchanged. No force, source, ground or production acceptance.';
  }
  const pathError = (
    b: MovingBoardBoundary,
    c: { radiusMm: number; vertices: Vec3[] },
    q0: readonly number[],
    q1: readonly number[],
    t0: number,
    t1: number,
  ) => {
    if (!path) {
      const xy = curveError(b, c, q0, q1);
      return { xy, axis: [xy, xy, 0] as Vec3 };
    }
    if (b.motion.kind === 'fixed') {
      return { xy: 0, axis: [0, 0, 0] as Vec3 };
    }
    const m = b.motion;
    const operations: readonly BoardMotionOperation[] =
      m.kind === 'chain'
        ? m.operations
        : m.kind === 'rotation'
          ? [{ kind: 'rotate-z', coordinate: m.coordinateIndex, axisFrameMm: m.axisFrameMm, direction: 1 }]
          : [{ kind: 'translate', coordinate: m.coordinateIndex, axisFrameUnit: m.axisFrameUnit }];
    let xy = 0;
    const axis: Vec3 = [0, 0, 0];
    for (const point of c.vertices) {
      const bound = boardMotionPointAnalyticBounds(path.coordinateUnits, operations, point, path, t0, t1);
      xy = Math.max(xy, bound.chordDeviationMm);
      for (let k = 0; k < 3; k++) {
        axis[k] = Math.max(axis[k], bound.chordDeviationAxisMm![k]);
      }
    }
    return { xy, axis };
  };
  // Scoped to THIS proof call and exact coordinate endpoints. No Part ID or
  // mutable Project is a cache key. A bounded set of interval caches avoids
  // retaining a full subdivision tree; eviction only recomputes geometry.
  type PosePair = {
    start: CellPose;
    end: CellPose;
    swept: Box;
    chordErrorMm: number;
    chordErrorAxisMm: Vec3;
  };
  const intervalPoses = new Map<string, WeakMap<MovingBoardBoundary, WeakMap<BoardConvexCell, PosePair>>>();
  const poses = (
    b: MovingBoardBoundary,
    c: BoardConvexCell,
    q0: readonly number[],
    q1: readonly number[],
    t0: number,
    t1: number,
  ): PosePair => {
    const key = t0 + ':' + t1 + ':' + q0.join(',') + '>' + q1.join(',');
    let interval = intervalPoses.get(key);
    if (!interval) {
      if (intervalPoses.size >= 16) {
        intervalPoses.delete(intervalPoses.keys().next().value!);
      }
      interval = new WeakMap();
      intervalPoses.set(key, interval);
    }
    let cells = interval.get(b);
    if (!cells) {
      cells = new WeakMap();
      interval.set(b, cells);
    }
    const old = cells.get(c);
    if (old) {
      result.cellPoseCacheHits++;
      return old;
    }
    const start = cellPose(b, c, q0);
    result.cellPoseEvaluations++;
    const unchanged = b.motion.kind === 'fixed' || t0 === t1 || (!path && q0.every((v, i) => v === q1[i]));
    const end = unchanged ? start : cellPose(b, c, q1);
    if (!unchanged) {
      result.cellPoseEvaluations++;
    }
    const error = pathError(b, c, q0, q1, t0, t1);
    const value = {
      start,
      end,
      swept: sweptBox(start, end, error.axis),
      chordErrorMm: error.xy,
      chordErrorAxisMm: error.axis,
    };
    cells.set(c, value);
    return value;
  };
  const fail = (
    status: 'failed' | 'incomplete',
    code: string,
    a: MovingBoardBoundary,
    b: MovingBoardBoundary,
    t: number,
    depth?: number,
  ) => {
    result.status = status;
    result.code = code;
    result.partA = a.part.id;
    result.partB = b.part.id;
    result.atFraction = t;
    result.penetrationMm = depth;
    return false;
  };
  const relativePairs = new WeakMap<
    MovingBoardBoundary,
    WeakMap<MovingBoardBoundary, MovingBoardBoundary[]>
  >();
  const coordinateUnits = Array.from(
    { length: from.length },
    (_, index) => (units.get(index) ?? 'rad') as BoardCoordinateUnit,
  );
  const relativePair = (a: MovingBoardBoundary, b: MovingBoardBoundary) => {
    let pairs = relativePairs.get(a);
    if (!pairs) {
      pairs = new WeakMap();
      relativePairs.set(a, pairs);
    }
    let pair = pairs.get(b);
    if (!pair) {
      pair = rebaseMovingBoardBoundaries(
        [a, b],
        a.motion.kind !== 'fixed' ? a.bodyId : b.bodyId,
        coordinateUnits,
      );
      pairs.set(b, pair);
    }
    return pair;
  };
  const prove = (
    a: MovingBoardBoundary,
    ca: BoardConvexCell,
    b: MovingBoardBoundary,
    cb: BoardConvexCell,
    q0: readonly number[],
    q1: readonly number[],
    t0: number,
    t1: number,
    depth: number,
    relative = false,
  ): boolean => {
    if (options.cancelled?.()) {
      return fail('incomplete', 'MATERIAL_PROOF_CANCELLED', a, b, t0);
    }
    if (++examined > maxIntervals) {
      return fail('incomplete', 'MATERIAL_PROOF_BUDGET_EXHAUSTED', a, b, t0);
    }
    result.maximumDepth = Math.max(result.maximumDepth, depth);
    const ap = poses(a, ca, q0, q1, t0, t1);
    const bp = poses(b, cb, q0, q1, t0, t1);
    const a0 = ap.start;
    const a1 = ap.end;
    const b0 = bp.start;
    const b1 = bp.end;
    if (separatedBoxes(ap.swept, bp.swept)) {
      result.certifiedCellIntervals++;
      return true;
    }
    for (const [n, t] of [
      [0, t0],
      [1, t1],
    ] as const) {
      const overlap = penetration(n ? a1 : a0, n ? b1 : b0);
      if (overlap > EPS) {
        return fail('failed', 'ACTUAL_MATERIAL_OVERLAP', a, b, t, overlap);
      }
    }
    for (const n of [...axes(a0, b0), ...axes(a1, b1)]) {
      const s = separation(a0, b0, n);
      const e = separation(a1, b1, n);
      const axis = ap.chordErrorAxisMm.map((value, k) => value + bp.chordErrorAxisMm[k]);
      const error =
        Math.min(
          (ap.chordErrorMm + bp.chordErrorMm) * Math.hypot(n[0], n[1]),
          axis[0] * Math.abs(n[0]) + axis[1] * Math.abs(n[1]),
        ) +
        axis[2] * Math.abs(n[2]);
      if (Math.max(Math.min(s.forward, e.forward), Math.min(s.reverse, e.reverse)) >= error - EPS) {
        result.certifiedCellIntervals++;
        return true;
      }
    }
    // A touching finite face may rotate together with its opposing material.
    // A fixed world SAT axis then cannot separate BOTH endpoints, however
    // short the interval. Apply the same exact inverse motion to this pair and
    // prove the same cells with the original budget/depth/curvature rules.
    if (
      !relative &&
      a.motion.kind !== 'fixed' &&
      b.motion.kind !== 'fixed' &&
      compiledBoundaries.has(a) &&
      compiledBoundaries.has(b)
    ) {
      const pair = relativePair(a, b);
      result.relativeFrameCellAttempts++;
      if (prove(pair[0], ca, pair[1], cb, q0, q1, t0, t1, depth, true)) {
        result.relativeFrameCellProofs++;
        return true;
      }
      if (result.code !== 'MATERIAL_INTERVAL_UNPROVED') {
        return false;
      }
      // Relative coordinates are another sufficient certificate, not a
      // replacement for a potentially better original frame. A proved real
      // collision, cancellation or budget exhaustion still stops immediately.
      // Both attempts consume the same explicit work budget and depth limit.
      result.status = 'passed';
      delete result.code;
      delete result.partA;
      delete result.partB;
      delete result.atFraction;
      delete result.penetrationMm;
    }
    if (depth >= maxDepth) {
      return fail('incomplete', 'MATERIAL_INTERVAL_UNPROVED', a, b, t0);
    }
    const tm = t0 + (t1 - t0) / 2;
    const mid = path
      ? sampleBoardCoordinatePath(path, tm).coordinates
      : q0.map((v, i) => v + (q1[i] - v) / 2);
    result.subdivisions++;
    return (
      prove(a, ca, b, cb, q0, mid, t0, tm, depth + 1, relative) &&
      prove(a, ca, b, cb, mid, q1, tm, t1, depth + 1, relative)
    );
  };
  const wholeBoxes = [new WeakMap<MovingBoardBoundary, Box>(), new WeakMap<MovingBoardBoundary, Box>()];
  const wholeBox = (boundary: MovingBoardBoundary, sameBody: boolean) => {
    const cache = wholeBoxes[sameBody ? 0 : 1];
    const cached = cache.get(boundary);
    if (cached) {
      return cached;
    }
    const end = sameBody ? from : to;
    const points = [
      ...boundary.outerEnvelope.vertices.map((p) => boardPointFrame(boundary.motion, p, from)),
      ...boundary.outerEnvelope.vertices.map((p) => boardPointFrame(boundary.motion, p, end)),
    ];
    const bound = box(points);
    const error = pathError(boundary, boundary.outerEnvelope, from, end, 0, sameBody ? 0 : 1);
    for (let k = 0; k < 3; k++) {
      bound.min[k] -= error.axis[k];
      bound.max[k] += error.axis[k];
    }
    cache.set(boundary, bound);
    return bound;
  };
  type CellTree = { box: Box; count: number; cell?: BoardConvexCell; left?: CellTree; right?: CellTree };
  // A node encloses every material cell for the ENTIRE requested interval.
  // Disjoint nodes therefore certify their complete Cartesian product at once;
  // overlapping nodes still reach the original cell/SAT/curvature proof.
  const trees = [new WeakMap<MovingBoardBoundary, CellTree>(), new WeakMap<MovingBoardBoundary, CellTree>()];
  const treeFor = (boundary: MovingBoardBoundary, sameBody: boolean): CellTree => {
    const cache = trees[sameBody ? 0 : 1];
    const old = cache.get(boundary);
    if (old) {
      return old;
    }
    const end = sameBody ? from : to;
    const leaves = boundary.cells.map((cell) => ({
      cell,
      box: poses(boundary, cell, from, end, 0, sameBody ? 0 : 1).swept,
    }));
    const build = (items: typeof leaves): CellTree => {
      const bounds: Box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
      for (const item of items) {
        for (let k = 0; k < 3; k++) {
          bounds.min[k] = Math.min(bounds.min[k], item.box.min[k]);
          bounds.max[k] = Math.max(bounds.max[k], item.box.max[k]);
        }
      }
      if (items.length === 1) {
        return { box: bounds, count: 1, cell: items[0].cell };
      }
      const axis = [0, 1, 2].reduce(
        (best, k) => (bounds.max[k] - bounds.min[k] > bounds.max[best] - bounds.min[best] ? k : best),
        0,
      );
      items.sort((a, b) => a.box.min[axis] + a.box.max[axis] - (b.box.min[axis] + b.box.max[axis]));
      const mid = Math.floor(items.length / 2);
      return {
        box: bounds,
        count: items.length,
        left: build(items.slice(0, mid)),
        right: build(items.slice(mid)),
      };
    };
    const tree = build(leaves);
    cache.set(boundary, tree);
    return tree;
  };
  const proveTrees = (
    a: MovingBoardBoundary,
    ta: CellTree,
    b: MovingBoardBoundary,
    tb: CellTree,
    end: readonly number[],
  ): boolean => {
    if (options.cancelled?.()) {
      return fail('incomplete', 'MATERIAL_PROOF_CANCELLED', a, b, 0);
    }
    if (++examined > maxIntervals) {
      return fail('incomplete', 'MATERIAL_PROOF_BUDGET_EXHAUSTED', a, b, 0);
    }
    result.hierarchyBoxTests++;
    if (separatedBoxes(ta.box, tb.box)) {
      const pairs = ta.count * tb.count;
      result.hierarchyCertifiedCellPairs += pairs;
      result.certifiedCellIntervals += pairs;
      return true;
    }
    if (ta.cell && tb.cell) {
      return prove(a, ta.cell, b, tb.cell, from, end, 0, a.bodyId === b.bodyId ? 0 : 1, 0);
    }
    if (!ta.cell && (tb.cell || ta.count >= tb.count)) {
      return proveTrees(a, ta.left!, b, tb, end) && proveTrees(a, ta.right!, b, tb, end);
    }
    return proveTrees(a, ta, b, tb.left!, end) && proveTrees(a, ta, b, tb.right!, end);
  };
  for (let i = 0; i < boundaries.length; i++) {
    for (let j = i + 1; j < boundaries.length; j++) {
      const a = boundaries[i];
      const b = boundaries[j];
      result.checkedBoardPairs++;
      if (options.cancelled?.()) {
        fail('incomplete', 'MATERIAL_PROOF_CANCELLED', a, b, 0);
        return result;
      }
      const sameBody = a.bodyId === b.bodyId;
      const cacheable = sameBody && compiledBoundaries.has(a) && compiledBoundaries.has(b);
      if (cacheable && staticPairProofs.get(a)?.has(b)) {
        result.cachedRigidBoardPairs++;
        continue;
      }
      if (separatedBoxes(wholeBox(a, sameBody), wholeBox(b, sameBody))) {
        result.certifiedBoardEnvelopes++;
        if (cacheable) {
          const proofs = staticPairProofs.get(a) ?? new WeakSet();
          proofs.add(b);
          staticPairProofs.set(a, proofs);
        }
        continue;
      }
      // Same-body geometry is rigid, but never exempt its initial real material.
      const end = sameBody ? from : to;
      if (!proveTrees(a, treeFor(a, sameBody), b, treeFor(b, sameBody), end)) {
        return result;
      }
      if (cacheable) {
        const proofs = staticPairProofs.get(a) ?? new WeakSet();
        proofs.add(b);
        staticPairProofs.set(a, proofs);
      }
    }
  }
  return result;
}

/** True exterior/hole vertices for mapping source material into another
 * common-base pose. This never replaces the full solid interval geometry. */
export function boardBoundaryVertices(boundary: MovingBoardBoundary): BoardMaterialPoint[] {
  const p = normalizeProfile(boundary.part);
  return [p.outline, ...p.holes].flatMap((r) =>
    r.flatMap(([x, y]) =>
      [-boundary.part.thickness / 2, boundary.part.thickness / 2].map((z) => ({
        bodyId: boundary.bodyId,
        partId: boundary.part.id,
        pointInitialFrameMm: localToWorld(boundary.part, [x, y, z]),
      })),
    ),
  );
}
