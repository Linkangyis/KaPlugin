import { normalizeProfile, signedArea } from '../core/geometry';
import type { Part, Vec2 } from '../core/types';

/** G0 fixed, parallel Z-axis prototype. No tooth counts or ideal gear ratios are
 * accepted by this solver. Every collision boundary and mass term comes from a
 * real board Part. Axle/bearing fixation and rigid glue within each rotor are
 * explicit external assumptions, not free-world stability or strength results. */
export interface PlanarRotorInput {
  id: string;
  axisWorldMm: Vec2;
  parts: readonly Part[];
  densityKgM3?: number;
  initialAngularVelocityRadPerSec?: number;
}

export interface PlanarMotorInput {
  rotorId: string;
  targetAngularVelocityRadPerSec: number;
  velocityGainPerSec: number;
  torqueLimitNmm: number;
}

export interface PlanarContactOptions {
  rotors: readonly [PlanarRotorInput, PlanarRotorInput];
  motor: PlanarMotorInput;
  durationSec: number;
  stepSec?: number;
  /** Numerical standoff for hard-contact projection, not material fit/backlash. */
  contactSkinMm?: number;
  maximumCorrectionMm?: number;
  maximumProjectionIterations?: number;
  /** G0 error budgets, dimensionless fractions of actual run energy scale. */
  maximumRelativeWorkDiscrepancy?: number;
  maximumRelativeProjectionEnergyAdded?: number;
  signal?: AbortSignal;
  onStep?: (sample: PlanarContactSample) => void;
}

export interface PlanarMassProperties {
  areaMm2: number;
  volumeMm3: number;
  massKg: number;
  polarAreaMomentMm4: number;
  inertiaKgMm2: number;
}

export interface NormalImpulseResult {
  omegaA: number;
  omegaB: number;
  impulseKgMmPerSec: number;
  closingVelocityMmPerSec: number;
  jacobianAmm: number;
  jacobianBmm: number;
  kineticEnergyChangeKgMm2PerSec2: number;
}

export interface PlanarContactSample {
  timeSec: number;
  angleDeltaRad: [number, number];
  angularVelocityRadPerSec: [number, number];
  motorTorqueNmm: number;
  correctionMm: number;
  contactCount: number;
}

export interface PlanarContactReport {
  model: 'fixed-axis-planar-hard-contact-prototype';
  status: 'passed' | 'failed' | 'cancelled';
  requestedSeconds: number;
  simulatedSeconds: number;
  stepSec: number;
  steps: number;
  elapsedMs: number;
  partIds: string[][];
  inertiaKgMm2: [number, number];
  angleDeltaRad: [number, number];
  angularVelocityRadPerSec: [number, number];
  contactImpulses: number;
  maximumContactCandidates: number;
  projectionIterations: number;
  maximumCorrectionMm: number;
  totalCorrectionMm: number;
  maximumAcceptedOverlapDepthMm: number;
  acceptedMaterialChecks: number;
  certifiedTrajectorySegments: number;
  trajectoryCertification: 'complete' | 'incomplete';
  motorWorkKgMm2PerSec2: number;
  motorKickEnergyInputKgMm2PerSec2: number;
  motorDisplacementWorkKgMm2PerSec2: number;
  relativeWorkDiscrepancy: number;
  relativeProjectionEnergyAdded: number;
  energyBudgets: { maximumRelativeWorkDiscrepancy: number; maximumRelativeProjectionEnergyAdded: number };
  impulseEnergyChangeKgMm2PerSec2: number;
  projectionEnergyAddedKgMm2PerSec2: number;
  projectionEnergyChangeKgMm2PerSec2: number;
  energyBalanceResidualKgMm2PerSec2: number;
  finalKineticEnergyKgMm2PerSec2: number;
  problem: null | { code: string; message: string; timeSec: number };
  scope: string;
}

type Edge = { a: Vec2; b: Vec2; partId: string; ringIndex: number; edgeIndex: number };
type Shape = { partId: string; rings: Vec2[][]; zmin: number; zmax: number; radius: number };
type WorldShape = Shape & { edges: Edge[]; box: Box };
type Box = { xmin: number; ymin: number; xmax: number; ymax: number };
type Contact = { pa: Vec2; pb: Vec2; normal: Vec2; gap: number };
type Query = { contacts: Contact[]; penetrating: Contact[]; overlap: boolean };
type Rotor = { id: string; axis: Vec2; shapes: Shape[]; inertia: number; radius: number };
const EPS = 1e-10;
const dot = (a: Vec2, b: Vec2) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Vec2, b: Vec2) => a[0] * b[1] - a[1] * b[0];
const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
const length = (p: Vec2) => Math.hypot(p[0], p[1]);
const finite = (value: number, label: string) => {
  if (!Number.isFinite(value)) {
    throw new Error(`${label} must be finite.`);
  }
};
function requireVector(value: readonly number[], size: number, label: string): void {
  if (!Array.isArray(value) || value.length !== size) {
    throw new Error(`${label} must have exactly ${size} finite coordinates.`);
  }
  for (let i = 0; i < size; i++) {
    finite(value[i], label);
  }
}

/** Exact polygon-area integral, including holes and an arbitrary axis point. */
export function planarPartMassProperties(
  part: Part,
  axisLocalMm: Vec2 = [0, 0],
  densityKgM3 = 700,
): PlanarMassProperties {
  finite(densityKgM3, 'Density');
  finite(part.thickness, 'Thickness');
  if (densityKgM3 <= 0 || part.thickness <= 0) {
    throw new Error('Density and thickness must be positive.');
  }
  requireVector(axisLocalMm, 2, 'Local axis');
  const profile = normalizeProfile(part);
  const integral = (raw: Vec2[]) => {
    const ring = raw.map((p) => sub(p, axisLocalMm));
    let moment = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      moment += (cross(a, b) * (dot(a, a) + dot(a, b) + dot(b, b))) / 12;
    }
    return Math.abs(moment);
  };
  const areaMm2 =
    Math.abs(signedArea(profile.outline)) -
    profile.holes.reduce((sum, hole) => sum + Math.abs(signedArea(hole)), 0);
  const polarAreaMomentMm4 =
    integral(profile.outline) - profile.holes.reduce((sum, hole) => sum + integral(hole), 0);
  const volumeMm3 = areaMm2 * part.thickness;
  const massKg = volumeMm3 * densityKgM3 * 1e-9;
  const inertiaKgMm2 = polarAreaMomentMm4 * part.thickness * densityKgM3 * 1e-9;
  if (
    ![areaMm2, volumeMm3, massKg, polarAreaMomentMm4, inertiaKgMm2].every(
      (value) => Number.isFinite(value) && value > 0,
    )
  ) {
    throw new Error('Board mass properties are degenerate or exceed the numerical range.');
  }
  return { areaMm2, volumeMm3, massKg, polarAreaMomentMm4, inertiaKgMm2 };
}

/** Frictionless perfectly inelastic normal impulse. n points from A to B.
 * A separating or stationary contact cannot create torque or kinetic energy. */
export function planarNormalImpulse(
  omegaA: number,
  omegaB: number,
  inertiaA: number,
  inertiaB: number,
  leverAmm: Vec2,
  leverBmm: Vec2,
  normalAtoB: Vec2,
): NormalImpulseResult {
  [omegaA, omegaB, inertiaA, inertiaB, ...leverAmm, ...leverBmm, ...normalAtoB].forEach((value) =>
    finite(value, 'Impulse input'),
  );
  if (inertiaA <= 0 || inertiaB <= 0 || Math.abs(length(normalAtoB) - 1) > 1e-8) {
    throw new Error('Impulse requires positive inertias and an explicit unit boundary normal.');
  }
  const jacobianAmm = -cross(leverAmm, normalAtoB);
  const jacobianBmm = cross(leverBmm, normalAtoB);
  const closingVelocityMmPerSec = jacobianAmm * omegaA + jacobianBmm * omegaB;
  const effectiveInverseMass = jacobianAmm ** 2 / inertiaA + jacobianBmm ** 2 / inertiaB;
  [jacobianAmm, jacobianBmm, closingVelocityMmPerSec, effectiveInverseMass].forEach((value) =>
    finite(value, 'Derived contact Jacobian'),
  );
  let impulseKgMmPerSec = 0;
  if (closingVelocityMmPerSec < 0 && effectiveInverseMass > EPS) {
    impulseKgMmPerSec = -closingVelocityMmPerSec / effectiveInverseMass;
  }
  const result = {
    omegaA: omegaA + (jacobianAmm * impulseKgMmPerSec) / inertiaA,
    omegaB: omegaB + (jacobianBmm * impulseKgMmPerSec) / inertiaB,
    impulseKgMmPerSec,
    closingVelocityMmPerSec,
    jacobianAmm,
    jacobianBmm,
    kineticEnergyChangeKgMm2PerSec2:
      impulseKgMmPerSec * closingVelocityMmPerSec + 0.5 * impulseKgMmPerSec ** 2 * effectiveInverseMass,
  };
  Object.values(result).forEach((value) => finite(value, 'Derived contact impulse'));
  return result;
}

function box(rings: Vec2[][]): Box {
  const result = { xmin: Infinity, ymin: Infinity, xmax: -Infinity, ymax: -Infinity };
  for (const ring of rings) {
    for (const p of ring) {
      result.xmin = Math.min(result.xmin, p[0]);
      result.ymin = Math.min(result.ymin, p[1]);
      result.xmax = Math.max(result.xmax, p[0]);
      result.ymax = Math.max(result.ymax, p[1]);
    }
  }
  return result;
}
function edgeBox(edge: Edge): Box {
  return {
    xmin: Math.min(edge.a[0], edge.b[0]),
    ymin: Math.min(edge.a[1], edge.b[1]),
    xmax: Math.max(edge.a[0], edge.b[0]),
    ymax: Math.max(edge.a[1], edge.b[1]),
  };
}
function boxDistance(a: Box, b: Box): number {
  return Math.hypot(
    Math.max(0, a.xmin - b.xmax, b.xmin - a.xmax),
    Math.max(0, a.ymin - b.ymax, b.ymin - a.ymax),
  );
}
function projectPoint(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const delta = sub(b, a);
  const norm = dot(delta, delta);
  const t = norm > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), delta) / norm)) : 0;
  return [a[0] + delta[0] * t, a[1] + delta[1] * t];
}
function closestEdges(a: Edge, b: Edge): { pa: Vec2; pb: Vec2; distance: number } {
  let pa = a.a;
  let pb = projectPoint(a.a, b.a, b.b);
  let distance = length(sub(pb, pa));
  for (const p of [a.b]) {
    const q = projectPoint(p, b.a, b.b);
    const d = length(sub(q, p));
    if (d < distance) {
      pa = p;
      pb = q;
      distance = d;
    }
  }
  for (const p of [b.a, b.b]) {
    const q = projectPoint(p, a.a, a.b);
    const d = length(sub(q, p));
    if (d < distance) {
      pa = q;
      pb = p;
      distance = d;
    }
  }
  return { pa, pb, distance };
}
function crossingParameter(a: Edge, b: Edge): number | null {
  const da = sub(a.b, a.a);
  const db = sub(b.b, b.a);
  const denominator = cross(da, db);
  if (Math.abs(denominator) < EPS) {
    return null;
  }
  const separation = sub(b.a, a.a);
  const t = cross(separation, db) / denominator;
  const u = cross(separation, da) / denominator;
  return t > EPS && t < 1 - EPS && u > EPS && u < 1 - EPS ? t : null;
}
function pointInRingStrict(p: Vec2, ring: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j];
    const b = ring[i];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) {
      inside = !inside;
    }
  }
  return inside;
}
function inMaterial(p: Vec2, shape: WorldShape): boolean {
  if (p[0] < shape.box.xmin || p[0] > shape.box.xmax || p[1] < shape.box.ymin || p[1] > shape.box.ymax) {
    return false;
  }
  return (
    pointInRingStrict(p, shape.rings[0]) && !shape.rings.slice(1).some((ring) => pointInRingStrict(p, ring))
  );
}
function nearBoundary(p: Vec2, shape: WorldShape): { point: Vec2; distance: number } {
  let point = shape.edges[0].a;
  let distance = Infinity;
  for (const edge of shape.edges) {
    if (boxDistance({ xmin: p[0], xmax: p[0], ymin: p[1], ymax: p[1] }, edgeBox(edge)) > distance) {
      continue;
    }
    const q = projectPoint(p, edge.a, edge.b);
    const d = length(sub(q, p));
    if (d < distance) {
      point = q;
      distance = d;
    }
  }
  return { point, distance };
}
function prepare(input: PlanarRotorInput): Rotor {
  if (typeof input.id !== 'string' || !input.id || input.parts.length === 0) {
    throw new Error('A rotor must have a stable ID and actual board Parts.');
  }
  requireVector(input.axisWorldMm, 2, 'World axis');
  let inertia = 0;
  let radius = 0;
  const shapes = input.parts.map((part) => {
    if (typeof part.id !== 'string' || !part.id) {
      throw new Error('Each manufactured Part requires a stable ID.');
    }
    requireVector(part.position, 3, 'Part position');
    requireVector(part.rotation, 3, 'Part rotation');
    if (Math.abs(part.rotation[0]) > 1e-8 || Math.abs(part.rotation[1]) > 1e-8) {
      throw new Error('The prototype accepts only board planes parallel to XY.');
    }
    const profile = normalizeProfile(part);
    const angle = (part.rotation[2] * Math.PI) / 180;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const rings = [profile.outline, ...profile.holes].map((ring) =>
      ring.map(([x, y]): Vec2 => [
        x * c - y * s + part.position[0] - input.axisWorldMm[0],
        x * s + y * c + part.position[1] - input.axisWorldMm[1],
      ]),
    );
    const dx = input.axisWorldMm[0] - part.position[0];
    const dy = input.axisWorldMm[1] - part.position[1];
    inertia += planarPartMassProperties(
      part,
      [dx * c + dy * s, -dx * s + dy * c],
      input.densityKgM3 ?? 700,
    ).inertiaKgMm2;
    const shapeRadius = rings[0].reduce((max, point) => Math.max(max, length(point)), 0);
    radius = Math.max(radius, shapeRadius);
    return {
      partId: part.id,
      rings,
      zmin: part.position[2] - part.thickness / 2,
      zmax: part.position[2] + part.thickness / 2,
      radius: shapeRadius,
    };
  });
  finite(inertia, 'Summed board inertia');
  finite(radius, 'Rotor radius');
  return { id: input.id, axis: [...input.axisWorldMm], shapes, inertia, radius };
}
function worldShapes(rotor: Rotor, angle: number): WorldShape[] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return rotor.shapes.map((shape) => {
    const rings = shape.rings.map((ring) =>
      ring.map(([x, y]): Vec2 => [rotor.axis[0] + x * c - y * s, rotor.axis[1] + x * s + y * c]),
    );
    const edges = rings.flatMap((ring, ringIndex) =>
      ring.map((a, edgeIndex) => ({
        a,
        b: ring[(edgeIndex + 1) % ring.length],
        partId: shape.partId,
        ringIndex,
        edgeIndex,
      })),
    );
    return { ...shape, rings, edges, box: box(rings) };
  });
}
/** A positive surface distance is a physical gap only if its open connector
 * lies outside the material. After penetration, closestEdges still returns a
 * positive length but with the opposite normal to the signed material contact.
 * Keeping both would require separation in mutually exclusive directions.
 * Check every real outer/hole boundary, not an entire overlapping shape pair:
 * other teeth on that same pair can still have legitimate exterior contacts. */
function openConnectorOutsideMaterial(pa: Vec2, pb: Vec2, shape: WorldShape): boolean {
  const delta = sub(pb, pa);
  const distance = length(delta);
  const norm = dot(delta, delta);
  const parameterTolerance = EPS / distance;
  const middle: Vec2 = [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2];
  if (inMaterial(middle, shape)) {
    return false;
  }
  const connector = {
    xmin: Math.min(pa[0], pb[0]),
    xmax: Math.max(pa[0], pb[0]),
    ymin: Math.min(pa[1], pb[1]),
    ymax: Math.max(pa[1], pb[1]),
  };
  for (const edge of shape.edges) {
    if (boxDistance(connector, edgeBox(edge)) > EPS) {
      continue;
    }
    const direction = sub(edge.b, edge.a);
    const separation = sub(edge.a, pa);
    const denominator = cross(delta, direction);
    if (denominator === 0) {
      if (Math.abs(cross(separation, delta)) > EPS * distance) {
        continue;
      }
      const a = dot(separation, delta) / norm;
      const b = dot(sub(edge.b, pa), delta) / norm;
      if (Math.max(Math.min(a, b), parameterTolerance) < Math.min(Math.max(a, b), 1 - parameterTolerance)) {
        return false;
      }
    } else {
      const t = cross(separation, direction) / denominator;
      const u = cross(separation, delta) / denominator;
      const edgeTolerance = EPS / length(direction);
      if (
        t > parameterTolerance &&
        t < 1 - parameterTolerance &&
        u >= -edgeTolerance &&
        u <= 1 + edgeTolerance
      ) {
        return false;
      }
    }
  }
  return true;
}
function queryPair(a: WorldShape, b: WorldShape, searchDistance: number): Query {
  const contacts: Contact[] = [];
  const penetrating: Contact[] = [];
  let overlap = false;
  if (
    Math.min(a.zmax, b.zmax) <= Math.max(a.zmin, b.zmin) + EPS ||
    boxDistance(a.box, b.box) > searchDistance
  ) {
    return { contacts, penetrating, overlap };
  }
  const candidatesA = a.edges.filter((edge) => boxDistance(edgeBox(edge), b.box) <= searchDistance);
  const candidatesB = b.edges.filter((edge) => boxDistance(edgeBox(edge), a.box) <= searchDistance);
  const addPenetration = (point: Vec2, target: WorldShape, sourceA: boolean) => {
    if (!inMaterial(point, target)) {
      return;
    }
    const closest = nearBoundary(point, target);
    if (closest.distance <= EPS) {
      return;
    }
    overlap = true;
    const pa = sourceA ? point : closest.point;
    const pb = sourceA ? closest.point : point;
    const delta = sub(pa, pb);
    penetrating.push({
      pa,
      pb,
      normal: [delta[0] / closest.distance, delta[1] / closest.distance],
      gap: -closest.distance,
    });
  };
  for (const edge of candidatesA) {
    addPenetration(edge.a, b, true);
  }
  for (const edge of candidatesB) {
    addPenetration(edge.a, a, false);
  }
  for (const ea of candidatesA) {
    const crossings: number[] = [];
    for (const eb of candidatesB) {
      if (boxDistance(edgeBox(ea), edgeBox(eb)) > searchDistance) {
        continue;
      }
      const crossing = crossingParameter(ea, eb);
      if (crossing !== null) {
        overlap = true;
        crossings.push(crossing);
      }
      const closest = closestEdges(ea, eb);
      if (
        closest.distance > EPS &&
        closest.distance <= searchDistance &&
        openConnectorOutsideMaterial(closest.pa, closest.pb, a) &&
        openConnectorOutsideMaterial(closest.pa, closest.pb, b)
      ) {
        const delta = sub(closest.pb, closest.pa);
        contacts.push({
          pa: closest.pa,
          pb: closest.pb,
          normal: [delta[0] / closest.distance, delta[1] / closest.distance],
          gap: closest.distance,
        });
      }
    }
    // Also check an edge interior when there are no strict crossings: aligned
    // rectangular faces can overlap while every endpoint lies on a boundary.
    const cuts = [0, ...crossings.sort((x, y) => x - y), 1];
    for (let i = 1; i < cuts.length; i++) {
      const t = (cuts[i - 1] + cuts[i]) / 2;
      addPenetration([ea.a[0] + (ea.b[0] - ea.a[0]) * t, ea.a[1] + (ea.b[1] - ea.a[1]) * t], b, true);
    }
  }
  return { contacts, penetrating, overlap };
}
function query(a: WorldShape[], b: WorldShape[], searchDistance: number): Query {
  const result: Query = { contacts: [], penetrating: [], overlap: false };
  for (const sa of a) {
    for (const sb of b) {
      const pair = queryPair(sa, sb, searchDistance);
      // Do not expand an arbitrary contact array into call arguments. Besides the
      // argument-limit hazard, G0 native-crash stacks pointed at this hot call site;
      // using explicit append also removes that spread-call optimization path.
      for (const contact of pair.contacts) {
        result.contacts.push(contact);
      }
      for (const contact of pair.penetrating) {
        result.penetrating.push(contact);
      }
      if (pair.overlap) {
        result.overlap = true;
      }
    }
  }
  return result;
}

/** Certify the WHOLE rotation interval, not only endpoint separation.
 * Each segment's rotating endpoints lie within R*delta²/8 of its linear chord.
 * A fixed separating axis positive at both endpoints, beyond that bound, proves
 * the two entire moving segments cannot intersect anywhere in the interval.
 * Initial non-overlap plus no boundary crossings prevents material containment.
 */
function certifyInterval(
  a0: WorldShape[],
  b0: WorldShape[],
  a1: WorldShape[],
  b1: WorldShape[],
  deltaA: number,
  deltaB: number,
): boolean {
  for (let si = 0; si < a0.length; si++) {
    for (let sj = 0; sj < b0.length; sj++) {
      const sa = a0[si];
      const sb = b0[sj];
      if (Math.min(sa.zmax, sb.zmax) <= Math.max(sa.zmin, sb.zmin) + EPS) {
        continue;
      }
      const motionBound = sa.radius * Math.abs(deltaA) + sb.radius * Math.abs(deltaB);
      if (boxDistance(sa.box, sb.box) > motionBound + EPS) {
        continue;
      }
      const curveBound = (sa.radius * deltaA ** 2 + sb.radius * deltaB ** 2) / 8;
      const bEdges = sb.edges.filter((edge) => boxDistance(edgeBox(edge), sa.box) <= motionBound + EPS);
      for (let ei = 0; ei < sa.edges.length; ei++) {
        const ea = sa.edges[ei];
        if (boxDistance(edgeBox(ea), sb.box) > motionBound + EPS) {
          continue;
        }
        for (const eb of bEdges) {
          if (boxDistance(edgeBox(ea), edgeBox(eb)) > motionBound + EPS) {
            continue;
          }
          const closest = closestEdges(ea, eb);
          if (closest.distance > motionBound + EPS) {
            continue;
          }
          if (closest.distance <= EPS) {
            return false;
          }
          const endA = a1[si].edges[ei];
          const endB =
            b1[sj].edges[
              eb.edgeIndex + sb.rings.slice(0, eb.ringIndex).reduce((sum, ring) => sum + ring.length, 0)
            ];
          const endClosest = closestEdges(endA, endB);
          const axes: Vec2[] = [sub(closest.pb, closest.pa), sub(endClosest.pb, endClosest.pa)];
          const separated = axes.some((axis) => {
            const norm = length(axis);
            if (norm <= EPS) {
              return false;
            }
            const n: Vec2 = [axis[0] / norm, axis[1] / norm];
            const gap = (x: Edge, y: Edge) =>
              Math.min(dot(y.a, n), dot(y.b, n)) - Math.max(dot(x.a, n), dot(x.b, n));
            return Math.min(gap(ea, eb), gap(endA, endB)) > curveBound + EPS;
          });
          if (!separated) {
            return false;
          }
        }
      }
    }
  }
  return true;
}

export function runPlanarContactProbe(options: PlanarContactOptions): PlanarContactReport {
  const started = performance.now();
  const stepSec = options.stepSec ?? 1 / 2000;
  const skin = options.contactSkinMm ?? 0.003;
  const correctionLimit = options.maximumCorrectionMm ?? 0.01;
  const iterationLimit = options.maximumProjectionIterations ?? 30;
  const workBudget = options.maximumRelativeWorkDiscrepancy ?? 0.02;
  const projectionEnergyBudget = options.maximumRelativeProjectionEnergyAdded ?? 0.0005;
  [
    stepSec,
    skin,
    correctionLimit,
    options.durationSec,
    options.motor.targetAngularVelocityRadPerSec,
    options.motor.velocityGainPerSec,
    options.motor.torqueLimitNmm,
  ].forEach((value) => finite(value, 'Simulation setting'));
  if (
    stepSec <= 0 ||
    skin <= 0 ||
    correctionLimit < skin ||
    options.durationSec <= 0 ||
    options.motor.velocityGainPerSec < 0 ||
    options.motor.torqueLimitNmm <= 0 ||
    !Number.isInteger(iterationLimit) ||
    iterationLimit < 1
  ) {
    throw new Error('Invalid planar contact settings.');
  }
  [workBudget, projectionEnergyBudget].forEach((value) => {
    finite(value, 'Energy budget');
    if (value < 0) {
      throw new Error('Energy budgets must be nonnegative.');
    }
  });
  if (options.rotors.length !== 2) {
    throw new Error(
      'This G0 paired-contact prototype requires exactly two rotors; extra boards belong to their actual rotor parts arrays.',
    );
  }
  const rotors: [Rotor, Rotor] = [prepare(options.rotors[0]), prepare(options.rotors[1])];
  if (rotors[0].id === rotors[1].id) {
    throw new Error('Rotor IDs must be different.');
  }
  const allPartIds = options.rotors.flatMap((rotor) => rotor.parts.map((part) => part.id));
  if (new Set(allPartIds).size !== allPartIds.length) {
    throw new Error('Each actual Part must belong to exactly one rotor.');
  }
  const motorIndex = rotors.findIndex((rotor) => rotor.id === options.motor.rotorId);
  if (motorIndex < 0) {
    throw new Error('The single input motor refers to a missing rotor.');
  }
  const angles: [number, number] = [0, 0];
  const omegas: [number, number] = options.rotors.map(
    (rotor) => rotor.initialAngularVelocityRadPerSec ?? 0,
  ) as [number, number];
  omegas.forEach((value) => finite(value, 'Initial angular velocity'));
  const report: PlanarContactReport = {
    model: 'fixed-axis-planar-hard-contact-prototype',
    status: 'failed',
    requestedSeconds: options.durationSec,
    simulatedSeconds: 0,
    stepSec,
    steps: 0,
    elapsedMs: 0,
    partIds: options.rotors.map((rotor) => rotor.parts.map((part) => part.id)),
    inertiaKgMm2: [rotors[0].inertia, rotors[1].inertia],
    angleDeltaRad: angles,
    angularVelocityRadPerSec: omegas,
    contactImpulses: 0,
    maximumContactCandidates: 0,
    projectionIterations: 0,
    maximumCorrectionMm: 0,
    totalCorrectionMm: 0,
    maximumAcceptedOverlapDepthMm: 0,
    acceptedMaterialChecks: 0,
    certifiedTrajectorySegments: 0,
    trajectoryCertification: 'incomplete',
    motorWorkKgMm2PerSec2: 0,
    impulseEnergyChangeKgMm2PerSec2: 0,
    projectionEnergyAddedKgMm2PerSec2: 0,
    motorKickEnergyInputKgMm2PerSec2: 0,
    motorDisplacementWorkKgMm2PerSec2: 0,
    relativeWorkDiscrepancy: 0,
    relativeProjectionEnergyAdded: 0,
    energyBudgets: {
      maximumRelativeWorkDiscrepancy: workBudget,
      maximumRelativeProjectionEnergyAdded: projectionEnergyBudget,
    },
    projectionEnergyChangeKgMm2PerSec2: 0,
    energyBalanceResidualKgMm2PerSec2: 0,
    finalKineticEnergyKgMm2PerSec2: 0,
    problem: null,
    scope:
      'G0 only: actual parallel XY board boundaries and summed board inertias; ideal fixed Z bearings and prevalidated rigid glue assumed. Friction=0; finite torque PD only on one input. Boundary Jacobian normal impulses and explicitly measured small nonlinear contact projection; no tooth counts, ideal ratios, strength, wooden friction, free-world support or efficiency claims. Every accepted rotation interval is independently certified against boundary crossing; geometric interval subdivision never reruns dynamics or changes the fixed integration step. Discrete motor-kick energy is audited separately from torque-times-drift work, excluding correction motion; their finite-step discrepancy and projection energy must meet explicit run-scale budgets. A failed/uncertified interval stops without advancing reported physical time.',
  };
  const failure = (code: string, message: string) => {
    report.problem = { code, message, timeSec: report.simulatedSeconds };
  };
  const kineticEnergy = (velocities: [number, number]) => {
    const value = 0.5 * rotors[0].inertia * velocities[0] ** 2 + 0.5 * rotors[1].inertia * velocities[1] ** 2;
    finite(value, 'Derived rotational kinetic energy');
    return value;
  };
  const initialKineticEnergy = kineticEnergy(omegas);
  const certify = (
    startAngles: [number, number],
    endAngles: [number, number],
    from: WorldShape[][],
    to: WorldShape[][],
    depth = 0,
  ): boolean => {
    if (
      certifyInterval(
        from[0],
        from[1],
        to[0],
        to[1],
        endAngles[0] - startAngles[0],
        endAngles[1] - startAngles[1],
      )
    ) {
      return true;
    }
    if (depth >= 8) {
      return false;
    }
    const midAngles: [number, number] = [
      (startAngles[0] + endAngles[0]) / 2,
      (startAngles[1] + endAngles[1]) / 2,
    ];
    const mid = [worldShapes(rotors[0], midAngles[0]), worldShapes(rotors[1], midAngles[1])];
    if (query(mid[0], mid[1], skin).overlap) {
      return false;
    }
    return (
      certify(startAngles, midAngles, from, mid, depth + 1) &&
      certify(midAngles, endAngles, mid, to, depth + 1)
    );
  };
  let worlds = [worldShapes(rotors[0], 0), worldShapes(rotors[1], 0)];
  if (query(worlds[0], worlds[1], skin).overlap) {
    failure(
      'INITIAL_MATERIAL_OVERLAP',
      'Actual board material overlaps before simulation; the solver does not rephase or repair the model.',
    );
  }
  while (!report.problem && report.simulatedSeconds < options.durationSec) {
    if (options.signal?.aborted) {
      report.status = 'cancelled';
      failure('CANCELLED', 'Simulation cancelled.');
      break;
    }
    const nextTime = Math.min((report.steps + 1) * stepSec, options.durationSec);
    const h = nextTime - report.simulatedSeconds;
    const previousAngles: [number, number] = [...angles];
    if (!(h > 0)) {
      failure('NO_TIME_ADVANCE', 'The requested fixed tick cannot advance representable physical time.');
      break;
    }
    let stepImpulses = 0;
    let stepImpulseEnergy = 0;
    let stepProjectionIterations = 0;
    const torqueInternal = Math.max(
      -options.motor.torqueLimitNmm * 1000,
      Math.min(
        options.motor.torqueLimitNmm * 1000,
        rotors[motorIndex].inertia *
          options.motor.velocityGainPerSec *
          (options.motor.targetAngularVelocityRadPerSec - omegas[motorIndex]),
      ),
    );
    const acceleration = torqueInternal / rotors[motorIndex].inertia;
    finite(torqueInternal, 'Derived motor torque');
    finite(acceleration, 'Derived motor acceleration');
    const candidateVelocities: [number, number] = [...omegas];
    const beforeFirstKick = kineticEnergy(candidateVelocities);
    candidateVelocities[motorIndex] += 0.5 * acceleration * h;
    let stepMotorKickEnergy = kineticEnergy(candidateVelocities) - beforeFirstKick;
    const near = query(worlds[0], worlds[1], skin * 1.05);
    let stepMaximumContactCandidates = near.contacts.length;
    for (let iteration = 0; iteration < 6; iteration++) {
      for (const contact of near.contacts) {
        if (contact.gap > skin * 1.001) {
          continue;
        }
        const impulse = planarNormalImpulse(
          candidateVelocities[0],
          candidateVelocities[1],
          rotors[0].inertia,
          rotors[1].inertia,
          sub(contact.pa, rotors[0].axis),
          sub(contact.pb, rotors[1].axis),
          contact.normal,
        );
        if (impulse.impulseKgMmPerSec > 1e-14) {
          candidateVelocities[0] = impulse.omegaA;
          candidateVelocities[1] = impulse.omegaB;
          stepImpulses++;
          stepImpulseEnergy += impulse.kineticEnergyChangeKgMm2PerSec2;
        }
      }
    }
    const candidateAngles: [number, number] = [
      angles[0] + candidateVelocities[0] * h,
      angles[1] + candidateVelocities[1] * h,
    ];
    const motorDriftDelta = candidateAngles[motorIndex] - previousAngles[motorIndex];
    let candidates = [worldShapes(rotors[0], candidateAngles[0]), worldShapes(rotors[1], candidateAngles[1])];
    let accepted = false;
    let acceptedOverlapDepth = 0;
    let stepCorrection = 0;
    let projectionEnergyAdded = 0;
    let projectionEnergyChange = 0;
    for (let iteration = 0; iteration <= iterationLimit; iteration++) {
      const check = query(candidates[0], candidates[1], skin);
      stepMaximumContactCandidates = Math.max(
        stepMaximumContactCandidates,
        check.contacts.length + check.penetrating.length,
      );
      const constraints = [
        ...check.penetrating,
        ...check.contacts.filter((contact) => contact.gap < skin - 1e-8),
      ];
      if (!constraints.length) {
        accepted = !check.overlap;
        acceptedOverlapDepth = check.penetrating.reduce((max, contact) => Math.max(max, -contact.gap), 0);
        break;
      }
      if (iteration === iterationLimit) {
        break;
      }
      // Deepest true material deficit first. Each correction is recomputed from
      // actual board boundary features; no expected gear angle enters this step.
      const contact = constraints.reduce((deepest, item) => (item.gap < deepest.gap ? item : deepest));
      const ra = sub(contact.pa, rotors[0].axis);
      const rb = sub(contact.pb, rotors[1].axis);
      const ja = -cross(ra, contact.normal);
      const jb = cross(rb, contact.normal);
      const inverseMass = ja ** 2 / rotors[0].inertia + jb ** 2 / rotors[1].inertia;
      if (inverseMass <= EPS) {
        failure(
          'CONTACT_HAS_NO_ROTATIONAL_DOF',
          'Actual boundary normal cannot be resolved by the declared fixed-axis rotations.',
        );
        break;
      }
      const lambda = (skin - contact.gap) / inverseMass;
      const correctionA = (ja * lambda) / rotors[0].inertia;
      const correctionB = (jb * lambda) / rotors[1].inertia;
      const linearCorrection =
        rotors[0].radius * Math.abs(correctionA) + rotors[1].radius * Math.abs(correctionB);
      stepCorrection += linearCorrection;
      if (stepCorrection > correctionLimit) {
        failure(
          'CONTACT_CORRECTION_EXCEEDED',
          'True-boundary projection exceeded the explicit correction budget; the step was rejected.',
        );
        break;
      }
      const beforeEnergy = kineticEnergy(candidateVelocities);
      candidateAngles[0] += correctionA;
      candidateAngles[1] += correctionB;
      candidateVelocities[0] += correctionA / h;
      candidateVelocities[1] += correctionB / h;
      const energyChange = kineticEnergy(candidateVelocities) - beforeEnergy;
      projectionEnergyAdded += Math.max(0, energyChange);
      projectionEnergyChange += energyChange;
      stepProjectionIterations++;
      candidates = [worldShapes(rotors[0], candidateAngles[0]), worldShapes(rotors[1], candidateAngles[1])];
    }
    if (report.problem) {
      break;
    }
    if (!accepted) {
      failure(
        'CONTACT_PROJECTION_NOT_CONVERGED',
        'Actual boundary contact did not converge within the explicit iteration budget; no physical time was consumed.',
      );
      break;
    }
    if (!certify(angles, candidateAngles, worlds, candidates)) {
      failure(
        'TRAJECTORY_NOT_CERTIFIED',
        'Endpoint non-overlap was insufficient to certify the entire simultaneous rotation interval. No automatic precision retry was applied.',
      );
      break;
    }
    const beforeSecondKick = kineticEnergy(candidateVelocities);
    candidateVelocities[motorIndex] += 0.5 * acceleration * h;
    stepMotorKickEnergy += kineticEnergy(candidateVelocities) - beforeSecondKick;
    if (![...candidateAngles, ...candidateVelocities].every(Number.isFinite)) {
      failure('NONFINITE_DYNAMICS', 'The contact dynamics exceeded the numerical range.');
      break;
    }
    angles[0] = candidateAngles[0];
    angles[1] = candidateAngles[1];
    omegas[0] = candidateVelocities[0];
    omegas[1] = candidateVelocities[1];
    worlds = candidates;
    report.maximumCorrectionMm = Math.max(report.maximumCorrectionMm, stepCorrection);
    report.totalCorrectionMm += stepCorrection;
    report.projectionEnergyAddedKgMm2PerSec2 += projectionEnergyAdded;
    report.projectionEnergyChangeKgMm2PerSec2 += projectionEnergyChange;
    report.contactImpulses += stepImpulses;
    report.impulseEnergyChangeKgMm2PerSec2 += stepImpulseEnergy;
    report.projectionIterations += stepProjectionIterations;
    report.maximumContactCandidates = Math.max(report.maximumContactCandidates, stepMaximumContactCandidates);
    report.motorKickEnergyInputKgMm2PerSec2 += stepMotorKickEnergy;
    report.motorDisplacementWorkKgMm2PerSec2 += torqueInternal * motorDriftDelta;
    report.motorWorkKgMm2PerSec2 = report.motorDisplacementWorkKgMm2PerSec2;
    [
      report.motorKickEnergyInputKgMm2PerSec2,
      report.motorDisplacementWorkKgMm2PerSec2,
      report.impulseEnergyChangeKgMm2PerSec2,
      report.projectionEnergyAddedKgMm2PerSec2,
      report.projectionEnergyChangeKgMm2PerSec2,
    ].forEach((value) => finite(value, 'Accumulated dynamics ledger'));
    report.acceptedMaterialChecks++;
    report.maximumAcceptedOverlapDepthMm = Math.max(
      report.maximumAcceptedOverlapDepthMm,
      acceptedOverlapDepth,
    );
    report.simulatedSeconds = nextTime;
    report.steps++;
    report.certifiedTrajectorySegments++;
    options.onStep?.({
      timeSec: report.simulatedSeconds,
      angleDeltaRad: [...angles],
      angularVelocityRadPerSec: [...omegas],
      motorTorqueNmm: torqueInternal / 1000,
      correctionMm: stepCorrection,
      contactCount: near.contacts.filter((contact) => contact.gap <= skin * 1.001).length,
    });
    if (options.signal?.aborted) {
      report.status = 'cancelled';
      failure('CANCELLED', 'Simulation cancelled after its last accepted interval.');
      break;
    }
  }
  report.finalKineticEnergyKgMm2PerSec2 = kineticEnergy(omegas);
  report.energyBalanceResidualKgMm2PerSec2 =
    report.finalKineticEnergyKgMm2PerSec2 -
    initialKineticEnergy -
    report.motorKickEnergyInputKgMm2PerSec2 -
    report.impulseEnergyChangeKgMm2PerSec2 -
    report.projectionEnergyChangeKgMm2PerSec2;
  const energyScale = Math.max(
    initialKineticEnergy,
    Math.abs(report.motorKickEnergyInputKgMm2PerSec2),
    Math.abs(report.motorDisplacementWorkKgMm2PerSec2),
    Number.MIN_VALUE,
  );
  report.relativeWorkDiscrepancy =
    Math.abs(report.motorKickEnergyInputKgMm2PerSec2 - report.motorDisplacementWorkKgMm2PerSec2) /
    energyScale;
  report.relativeProjectionEnergyAdded = report.projectionEnergyAddedKgMm2PerSec2 / energyScale;
  [
    report.energyBalanceResidualKgMm2PerSec2,
    energyScale,
    report.relativeWorkDiscrepancy,
    report.relativeProjectionEnergyAdded,
  ].forEach((value) => finite(value, 'Derived energy audit'));
  if (!report.problem) {
    report.trajectoryCertification = 'complete';
    if (Math.abs(report.energyBalanceResidualKgMm2PerSec2) > energyScale * 1e-9) {
      failure(
        'ENERGY_LEDGER_INCONSISTENT',
        'Accepted discrete energy exchanges do not balance; dynamics not certified.',
      );
    } else if (report.relativeWorkDiscrepancy > workBudget) {
      failure(
        'MOTOR_WORK_DISCREPANCY',
        'Discrete motor kicks exceeded the explicit force-work discrepancy budget.',
      );
    } else if (report.relativeProjectionEnergyAdded > projectionEnergyBudget) {
      failure('PROJECTION_ENERGY_GAIN', 'Numerical contact projection added excessive run-scale energy.');
    } else if (report.impulseEnergyChangeKgMm2PerSec2 > energyScale * 1e-10) {
      failure('NORMAL_IMPULSE_ENERGY_GAIN', 'Normal contact impulses unexpectedly added energy.');
    } else {
      report.status = 'passed';
    }
  }
  report.elapsedMs = performance.now() - started;
  return report;
}

/** Shared pure actual-boundary geometry for the separate G1 train solver.
 * These exports do not change the G0 paired integrator or its defaults. */
export type PlanarPreparedRotor = Rotor;
export type PlanarWorldShape = WorldShape;
export type PlanarBoundaryQuery = Query;
export const planarBoundaryGeometry = Object.freeze({ prepare, worldShapes, query, certifyInterval });
