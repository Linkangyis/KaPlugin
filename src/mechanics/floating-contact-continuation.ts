import type { Vec2 } from '../core/types';
import type { PlanarWorldShape } from './planar-contact';

/** Geometry evidence only. A returned decision is NOT a solver capability: the
 * integrator separately binds internally captured witnesses to one half-kick. */
export interface FloatingContactEdgeWitness {
  key: string;
  a: Vec2;
  b: Vec2;
}
export interface FloatingContactWitness {
  partA: string;
  partB: string;
  a: number;
  b: number;
  gap: number;
  pa: Vec2;
  pb: Vec2;
  normal: Vec2;
  edgesA: FloatingContactEdgeWitness[];
  edgesB: FloatingContactEdgeWitness[];
}
export interface FloatingContactContinuationInput {
  previous: FloatingContactWitness;
  current: FloatingContactWitness;
  axisA: Vec2;
  axisB: Vec2;
  deltaA: number;
  deltaB: number;
  previousImpulse: number;
  impulseRoundoff: number;
  previousNormalVelocity: number;
  currentNormalVelocity: number;
  freeNormalVelocity: number;
}
const velocityTolerance = 1e-9;
const admissionGap = 0.003003;
const distance = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const rotate = (v: Vec2, angle: number): Vec2 => [
  v[0] * Math.cos(angle) - v[1] * Math.sin(angle),
  v[0] * Math.sin(angle) + v[1] * Math.cos(angle),
];
const transport = (p: Vec2, axis: Vec2, angle: number): Vec2 => {
  const v = rotate([p[0] - axis[0], p[1] - axis[1]], angle);
  return [axis[0] + v[0], axis[1] + v[1]];
};

/** Capture the actual polygon edges containing the actual closest point. A
 * query-list index or nominal tooth number is never a persistent feature. */
export function floatingContactEdges(shape: PlanarWorldShape, point: Vec2): FloatingContactEdgeWitness[] {
  return shape.edges
    .filter((edge) => {
      const dx = edge.b[0] - edge.a[0];
      const dy = edge.b[1] - edge.a[1];
      const length2 = dx * dx + dy * dy;
      if (!(length2 > 0)) {
        return false;
      }
      const t = Math.max(
        0,
        Math.min(1, ((point[0] - edge.a[0]) * dx + (point[1] - edge.a[1]) * dy) / length2),
      );
      const scale = Math.max(1, ...point.map(Math.abs), ...edge.a.map(Math.abs), ...edge.b.map(Math.abs));
      return (
        Math.hypot(point[0] - edge.a[0] - t * dx, point[1] - edge.a[1] - t * dy) <=
        256 * Number.EPSILON * scale
      );
    })
    .map((edge) => ({ key: `${edge.ringIndex}:${edge.edgeIndex}`, a: [...edge.a], b: [...edge.b] }));
}

/** Sufficient, deliberately conservative continuing-contact test. It applies
 * only to the independent linear-angle drift already certified material-free
 * by the caller; position repairs and new impacts require the ordinary path.
 * The original 0.003003 mm admission and 1e-9 velocity thresholds stay fixed. */
export function evaluateFloatingContactContinuation(input: FloatingContactContinuationInput) {
  const a = input.previous;
  const b = input.current;
  const reject = (reason: string) => ({ status: 'rejected' as const, reason });
  const numbers = [
    a.gap,
    b.gap,
    ...a.pa,
    ...a.pb,
    ...b.pa,
    ...b.pb,
    ...a.normal,
    ...b.normal,
    ...input.axisA,
    ...input.axisB,
    input.deltaA,
    input.deltaB,
    input.previousImpulse,
    input.impulseRoundoff,
    input.previousNormalVelocity,
    input.currentNormalVelocity,
    input.freeNormalVelocity,
    ...[...a.edgesA, ...a.edgesB, ...b.edgesA, ...b.edgesB].flatMap((edge) => [...edge.a, ...edge.b]),
  ];
  if (!numbers.every(Number.isFinite)) {
    return reject('Nonfinite real contact data.');
  }
  if (a.partA !== b.partA || a.partB !== b.partB || a.a !== b.a || a.b !== b.b) {
    return reject('Different actual material pair.');
  }
  if (!(input.previousImpulse > input.impulseRoundoff && input.impulseRoundoff >= 0)) {
    return reject('No resolved prior compressive reaction.');
  }
  if (Math.abs(input.previousNormalVelocity) > velocityTolerance) {
    return reject('Incoming motion was not tangent to the previous real contact.');
  }
  if (!(input.freeNormalVelocity < -velocityTolerance)) {
    return reject('Actual force permits separation; no continuing compressive constraint.');
  }
  if (a.gap < 0 || b.gap < 0 || a.gap > admissionGap || b.gap > admissionGap) {
    return reject('Outside the unchanged actual contact skin admission.');
  }
  if (Math.abs(input.deltaA) >= Math.PI || Math.abs(input.deltaB) >= Math.PI) {
    return reject('Cannot certify the actual contact sweep.');
  }
  if (
    Math.abs(Math.hypot(...a.normal) - 1) > 256 * Number.EPSILON ||
    Math.abs(Math.hypot(...b.normal) - 1) > 256 * Number.EPSILON
  ) {
    return reject('Unresolved unit contact normal.');
  }
  const sharedA = a.edgesA.flatMap((old) =>
    b.edgesA.filter((now) => now.key === old.key).map((now) => ({ old, now })),
  );
  const sharedB = a.edgesB.flatMap((old) =>
    b.edgesB.filter((now) => now.key === old.key).map((now) => ({ old, now })),
  );
  if (!sharedA.length || !sharedB.length) {
    return reject('Physical polygon feature changed; no index-based contact binding.');
  }
  const coordinateScale = Math.max(
    1,
    ...[
      ...a.pa,
      ...a.pb,
      ...b.pa,
      ...b.pb,
      ...input.axisA,
      ...input.axisB,
      ...[...a.edgesA, ...a.edgesB, ...b.edgesA, ...b.edgesB].flatMap((edge) => [...edge.a, ...edge.b]),
    ].map(Math.abs),
  );
  const positionRoundoff = 256 * Number.EPSILON * coordinateScale;
  // Edge IDs are insufficient: the endpoints must be the same material
  // particles transported by that body's independently integrated rotation.
  const transported = (pairs: typeof sharedA, axis: Vec2, delta: number) =>
    pairs.filter(
      (pair) =>
        distance(transport(pair.old.a, axis, delta), pair.now.a) <= positionRoundoff &&
        distance(transport(pair.old.b, axis, delta), pair.now.b) <= positionRoundoff,
    );
  const facesA = transported(sharedA, input.axisA, input.deltaA);
  const facesB = transported(sharedB, input.axisB, input.deltaB);
  if (!facesA.length || !facesB.length) {
    return reject('Shared edge is not the same transported material.');
  }
  const radiusA = distance(a.pa, input.axisA);
  const radiusB = distance(a.pb, input.axisB);
  const paEnd = transport(a.pa, input.axisA, input.deltaA);
  const pbEnd = transport(a.pb, input.axisB, input.deltaB);
  const chordError = (radiusA * input.deltaA ** 2 + radiusB * input.deltaB ** 2) / 8;
  // The SAME actual material-particle pair bounds the closest separation for
  // the entire linear-angle interval, not just its two endpoints.
  const particleGapUpperBound =
    Math.max(distance(a.pa, a.pb), distance(paEnd, pbEnd)) + chordError + positionRoundoff;
  const motionBound = radiusA * Math.abs(input.deltaA) + radiusB * Math.abs(input.deltaB) + positionRoundoff;
  const pointAResidual = distance(paEnd, b.pa);
  const pointBResidual = distance(pbEnd, b.pb);
  if (pointAResidual > motionBound || pointBResidual > motionBound) {
    return reject('Closest point jumped beyond the actual material motion bound.');
  }
  const normalRoundoff =
    positionRoundoff / Math.max(Math.min(a.gap, b.gap), Number.MIN_VALUE) + 256 * Number.EPSILON;
  if (normalRoundoff >= 1e-6) {
    return reject('Contact normal is not resolved from the real gap at component roundoff.');
  }
  const face = (pairs: typeof sharedA, delta: number) =>
    pairs
      .map((pair) => {
        const oldLength = distance(pair.old.a, pair.old.b);
        const newLength = distance(pair.now.a, pair.now.b);
        if (!(oldLength > 0 && newLength > 0)) {
          return null;
        }
        const oldTangent: Vec2 = [
          (pair.old.b[0] - pair.old.a[0]) / oldLength,
          (pair.old.b[1] - pair.old.a[1]) / oldLength,
        ];
        const newTangent: Vec2 = [
          (pair.now.b[0] - pair.now.a[0]) / newLength,
          (pair.now.b[1] - pair.now.a[1]) / newLength,
        ];
        const normalResidual = distance(rotate(a.normal, delta), b.normal);
        const oldPerpendicular = Math.abs(a.normal[0] * oldTangent[0] + a.normal[1] * oldTangent[1]);
        const newPerpendicular = Math.abs(b.normal[0] * newTangent[0] + b.normal[1] * newTangent[1]);
        return Math.max(normalResidual, oldPerpendicular, newPerpendicular) <= normalRoundoff
          ? { key: pair.old.key, normalResidual, oldPerpendicular, newPerpendicular }
          : null;
      })
      .find(Boolean);
  const faceA = face(facesA, input.deltaA);
  const faceB = face(facesB, input.deltaB);
  if (!faceA && !faceB) {
    return reject('Real face normal continuity is not certified.');
  }
  // Real contact may slide along a finite face. Two fixed material particles
  // then separate tangentially even though a genuine vertex/face gap remains
  // inside the original skin. Prove that gap in the face's rotating frame;
  // NEVER extend the edge or attach the old point to its current projection.
  const faceInterval = (
    pairs: typeof sharedA,
    provedFace: typeof faceA,
    ownerAxis: Vec2,
    otherAxis: Vec2,
    ownerDelta: number,
    otherDelta: number,
    otherPoint: Vec2,
    normalSign: number,
  ) => {
    const edge = pairs.find((pair) => pair.old.key === provedFace?.key)?.old;
    if (!edge) {
      return null;
    }
    const length = distance(edge.a, edge.b);
    const tangent: Vec2 = [(edge.b[0] - edge.a[0]) / length, (edge.b[1] - edge.a[1]) / length];
    const normal: Vec2 = [a.normal[0] * normalSign, a.normal[1] * normalSign];
    const axes: Vec2 = [otherAxis[0] - ownerAxis[0], otherAxis[1] - ownerAxis[1]];
    const particle: Vec2 = [otherPoint[0] - otherAxis[0], otherPoint[1] - otherAxis[1]];
    const anchor: Vec2 = [edge.a[0] - ownerAxis[0], edge.a[1] - ownerAxis[1]];
    const axisEnd = rotate(axes, -ownerDelta);
    const particleEnd = rotate(particle, otherDelta - ownerDelta);
    const start: Vec2 = [otherPoint[0] - edge.a[0], otherPoint[1] - edge.a[1]];
    const end: Vec2 = [axisEnd[0] + particleEnd[0] - anchor[0], axisEnd[1] + particleEnd[1] - anchor[1]];
    const project = (point: Vec2, direction: Vec2) => point[0] * direction[0] + point[1] * direction[1];
    const n0 = project(start, normal);
    const n1 = project(end, normal);
    const t0 = project(start, tangent);
    const t1 = project(end, tangent);
    const curveBound =
      (Math.hypot(...axes) * ownerDelta ** 2 + Math.hypot(...particle) * (otherDelta - ownerDelta) ** 2) / 8;
    const bound = curveBound + positionRoundoff;
    const normalLowerBound = Math.min(n0, n1) - bound;
    const normalUpperBound = Math.max(n0, n1) + bound;
    const tangentLowerBound = Math.min(t0, t1) - bound;
    const tangentUpperBound = Math.max(t0, t1) + bound;
    if (
      Math.abs(n0 - a.gap) > positionRoundoff ||
      normalLowerBound < 0 ||
      normalUpperBound > admissionGap ||
      tangentLowerBound < 0 ||
      tangentUpperBound > length
    ) {
      return null;
    }
    return {
      key: edge.key,
      curveBound,
      normalLowerBound,
      normalUpperBound,
      tangentLowerBound,
      tangentUpperBound,
      length,
    };
  };
  const intervalA = faceInterval(
    facesA,
    faceA,
    input.axisA,
    input.axisB,
    input.deltaA,
    input.deltaB,
    a.pb,
    1,
  );
  const intervalB = faceInterval(
    facesB,
    faceB,
    input.axisB,
    input.axisA,
    input.deltaB,
    input.deltaA,
    a.pa,
    -1,
  );
  const faceGapUpperBound = Math.min(
    intervalA?.normalUpperBound ?? Infinity,
    intervalB?.normalUpperBound ?? Infinity,
  );
  if (particleGapUpperBound > admissionGap && faceGapUpperBound > admissionGap) {
    return reject(
      'Neither a real particle pair nor a real finite-face interval remains in the contact band.',
    );
  }
  const gapUpperBound = Math.min(particleGapUpperBound, faceGapUpperBound);
  return {
    status: 'continued' as const,
    gapUpperBound,
    particleGapUpperBound,
    chordError,
    pointAResidual,
    pointBResidual,
    motionBound,
    normalRoundoff,
    faceA,
    faceB,
    intervalA,
    intervalB,
    previousImpulse: input.previousImpulse,
    previousNormalVelocity: input.previousNormalVelocity,
    currentNormalVelocity: input.currentNormalVelocity,
    freeNormalVelocity: input.freeNormalVelocity,
  };
}
