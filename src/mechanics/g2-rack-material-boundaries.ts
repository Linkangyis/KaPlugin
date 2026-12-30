import * as THREE from 'three';
import { partQuaternion } from '../core/geometry';
import type { Part, Project, Vec2, Vec3 } from '../core/types';
import { planarBoundaryGeometry, type PlanarPreparedRotor, type PlanarWorldShape } from './planar-contact';
import {
  isRackPhysicalPreparationCurrent,
  type RackPhysicalPreparation,
  type RackPhysicalState,
} from './g2-rack-physical-preparation';
import {
  boardPointFrame,
  compileMovingBoardBoundary,
  certifyMovingBoardInterval,
  movingBoundaryNormalJacobian,
  type MovingBoardBoundary,
  type BoardMaterialPoint,
  type MixedBoundaryPose,
} from './mixed-board-boundaries';

export interface RackMaterialBoundaryRegistry {
  kind: 'actual-rack-moving-boundary';
  sourceDigest: string;
  sourcePartIds: readonly string[];
  coordinateUnits: readonly ['rad', 'mm'];
  physicalPassed: false;
}
export interface RackBoundaryContact {
  kind: 'material-boundary' | 'actual-end-stop';
  partA: string;
  partB: string;
  bodyA: string;
  bodyB: string;
  gapMm: number;
  normalFrameAtoB: Vec3;
  normalWorldAtoB: Vec3;
  normalJacobian: number[];
  pointA: BoardMaterialPoint;
  pointB: BoardMaterialPoint;
  stopSide?: 'lower' | 'upper';
  limitMm?: number;
  impulseConvention: 'lambda >= 0; generalized impulse = J^T lambda';
}
type Pair = {
  a: MovingBoardBoundary;
  b: MovingBoardBoundary;
  pa: BoardMaterialPoint;
  pb: BoardMaterialPoint;
  normal: Vec3;
  side: 'lower' | 'upper';
  limitMm: number;
};
type Cache = {
  source: RackPhysicalPreparation;
  boundaries: MovingBoardBoundary[];
  planar: Map<string, PlanarPreparedRotor>;
  stops: Pair[];
};
const cache = new WeakMap<RackMaterialBoundaryRegistry, Cache>();
const add = (a: Vec3, b: Vec3): Vec3 => a.map((v, i) => v + b[i]) as Vec3;
const sub = (a: Vec3, b: Vec3): Vec3 => a.map((v, i) => v - b[i]) as Vec3;
const scale = (a: Vec3, s: number): Vec3 => a.map((v) => v * s) as Vec3;
const coords = (s: RackPhysicalState) => [s.pinionAngleDeltaRad, s.rackDisplacementMm];
function lookup(project: Project, registry: RackMaterialBoundaryRegistry): Cache {
  const c = cache.get(registry);
  if (!c || !isRackPhysicalPreparationCurrent(project, c.source)) {
    throw new Error(
      'Rack boundaries require their fresh live original-source capability, not copied geometry or stale source.',
    );
  }
  return c;
}
function canonicalParallel(part: Part): Part | null {
  const q = partQuaternion(part);
  const n = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
  if (Math.hypot(n.x, n.y) > 1e-10) {
    return null;
  }
  if (n.z > 0) {
    return part;
  }
  const x = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  const ring = (r: Vec2[]) => r.map(([a, b]): Vec2 => [a, -b]);
  return {
    ...part,
    outline: ring(part.outline),
    holes: part.holes.map(ring),
    rotation: [0, 0, THREE.MathUtils.radToDeg(Math.atan2(x.y, x.x))],
  };
}
function shapes(c: Cache, b: MovingBoardBoundary, q: readonly number[]): PlanarWorldShape[] {
  const input = c.planar.get(b.part.id);
  if (!input) {
    return [];
  }
  const m = b.motion;
  const raw = planarBoundaryGeometry.worldShapes(input, m.kind === 'rotation' ? q[m.coordinateIndex] : 0);
  if (m.kind !== 'translation') {
    return raw;
  }
  const d = scale(m.axisFrameUnit, q[m.coordinateIndex]);
  return raw.map((s) => {
    const rings = s.rings.map((r) => r.map(([x, y]): Vec2 => [x + d[0], y + d[1]]));
    return {
      ...s,
      rings,
      zmin: s.zmin + d[2],
      zmax: s.zmax + d[2],
      box: {
        xmin: s.box.xmin + d[0],
        xmax: s.box.xmax + d[0],
        ymin: s.box.ymin + d[1],
        ymax: s.box.ymax + d[1],
      },
      edges: rings.flatMap((r, ringIndex) =>
        r.map((a, edgeIndex) => ({
          a,
          b: r[(edgeIndex + 1) % r.length],
          partId: s.partId,
          ringIndex,
          edgeIndex,
        })),
      ),
    };
  });
}
function initialPoint(b: MovingBoardBoundary, posed: Vec3, q: readonly number[]): BoardMaterialPoint {
  const m = b.motion;
  let p: Vec3 = [...posed];
  if (m.kind === 'translation') {
    p = sub(p, scale(m.axisFrameUnit, q[m.coordinateIndex]));
  }
  if (m.kind === 'rotation') {
    const d = sub(p, m.axisFrameMm);
    const a = -q[m.coordinateIndex];
    const cs = Math.cos(a);
    const sn = Math.sin(a);
    p = add(m.axisFrameMm, [cs * d[0] - sn * d[1], sn * d[0] + cs * d[1], d[2]]);
  }
  return { bodyId: b.bodyId, partId: b.part.id, pointInitialFrameMm: p };
}
function contact(
  pair: {
    a: MovingBoardBoundary;
    b: MovingBoardBoundary;
    pa: BoardMaterialPoint;
    pb: BoardMaterialPoint;
    normal: Vec3;
  },
  pose: MixedBoundaryPose,
  kind: RackBoundaryContact['kind'],
  gap?: number,
): RackBoundaryContact {
  const normalWorldAtoB = new THREE.Vector3(...pair.normal)
    .applyQuaternion(new THREE.Quaternion(...pose.rotationWorld))
    .toArray() as Vec3;
  const row = movingBoundaryNormalJacobian(pair.a, pair.pa, pair.b, pair.pb, pose, normalWorldAtoB);
  return {
    kind,
    partA: pair.a.part.id,
    partB: pair.b.part.id,
    bodyA: pair.a.bodyId,
    bodyB: pair.b.bodyId,
    gapMm: gap ?? row.signedPointGapMm,
    normalFrameAtoB: [...pair.normal],
    normalWorldAtoB,
    normalJacobian: row.normalJacobian,
    pointA: pair.pa,
    pointB: pair.pb,
    impulseConvention: 'lambda >= 0; generalized impulse = J^T lambda',
  };
}
/** Source-gated registry: every real Part participates in full-solid interval
 * checks. Planar true outer/hole edges supply in-plane contact candidates;
 * ideal bearing/guide constraints remain those of the source compiler. */
export function createRackMaterialBoundaries(
  project: Project,
  source: RackPhysicalPreparation,
): RackMaterialBoundaryRegistry {
  if (
    !isRackPhysicalPreparationCurrent(project, source) ||
    !source.pinionAxisFrameMm ||
    !source.guideAxisFrameUnit ||
    !source.contactSource
  ) {
    throw new Error('Rack source has no current complete board/mass capability.');
  }
  const boundaries = source.rigidBodies.flatMap((body) =>
    body.parts.map((part) =>
      compileMovingBoardBoundary(
        body.id,
        part,
        body.role === 'frame'
          ? { kind: 'fixed' }
          : body.role === 'pinion'
            ? { kind: 'rotation', unit: 'rad', coordinateIndex: 0, axisFrameMm: source.pinionAxisFrameMm! }
            : {
                kind: 'translation',
                unit: 'mm',
                coordinateIndex: 1,
                axisFrameUnit: source.guideAxisFrameUnit!,
              },
      ),
    ),
  );
  const c: Cache = { source, boundaries, planar: new Map(), stops: [] };
  for (const boundary of boundaries) {
    const part = canonicalParallel(boundary.part);
    if (part) {
      c.planar.set(
        part.id,
        planarBoundaryGeometry.prepare({
          id: boundary.bodyId,
          parts: [part],
          axisWorldMm:
            boundary.motion.kind === 'rotation' ? (boundary.motion.axisFrameMm.slice(0, 2) as Vec2) : [0, 0],
        }),
      );
    }
  }
  // Recover an actual opposed edge pair at each certified guide limit. The
  // normal comes from real cut edges; limits are NOT synthetic wall geometry.
  for (const stop of source.endStops) {
    const normal = scale(source.guideAxisFrameUnit, stop.side === 'upper' ? 1 : -1);
    const q = [0, stop.limitMm];
    const before = c.stops.length;
    for (const ids of stop.actualMaterialPairs) {
      const a = boundaries.find((b) => b.part.id === ids.movingPartId)!;
      const b = boundaries.find((b) => b.part.id === ids.guidePartId)!;
      for (const sa of shapes(c, a, q)) {
        for (const sb of shapes(c, b, q)) {
          const zlo = Math.max(sa.zmin, sb.zmin);
          const zhi = Math.min(sa.zmax, sb.zmax);
          if (zhi - zlo <= 1e-10) {
            continue;
          }
          for (const ea of sa.edges) {
            for (const eb of sb.edges) {
              const da = [ea.b[0] - ea.a[0], ea.b[1] - ea.a[1]];
              const db = [eb.b[0] - eb.a[0], eb.b[1] - eb.a[1]];
              const la = Math.hypot(...da);
              const lb = Math.hypot(...db);
              const na = [da[1] / la, -da[0] / la];
              const nb = [db[1] / lb, -db[0] / lb];
              if (
                na[0] * normal[0] + na[1] * normal[1] < 1 - 1e-10 ||
                nb[0] * normal[0] + nb[1] * normal[1] > -1 + 1e-10
              ) {
                continue;
              }
              const tangent = [da[0] / la, da[1] / la];
              const project = (v: Vec2) => v[0] * tangent[0] + v[1] * tangent[1];
              const alo = Math.min(project(ea.a), project(ea.b));
              const ahi = Math.max(project(ea.a), project(ea.b));
              const blo = Math.min(project(eb.a), project(eb.b));
              const bhi = Math.max(project(eb.a), project(eb.b));
              const lo = Math.max(alo, blo);
              const hi = Math.min(ahi, bhi);
              const gap = (eb.a[0] - ea.a[0]) * normal[0] + (eb.a[1] - ea.a[1]) * normal[1];
              if (hi - lo <= 1e-10 || Math.abs(gap) > 1e-8) {
                continue;
              }
              const along = (lo + hi) / 2;
              const offset = along - project(ea.a);
              const p: Vec3 = [ea.a[0] + tangent[0] * offset, ea.a[1] + tangent[1] * offset, (zlo + zhi) / 2];
              const pb = add(p, scale(normal, gap));
              c.stops.push({
                a,
                b,
                pa: initialPoint(a, p, q),
                pb: initialPoint(b, pb, q),
                normal,
                side: stop.side,
                limitMm: stop.limitMm,
              });
            }
          }
        }
      }
    }
    if (c.stops.length === before) {
      throw new Error('Actual end stop lacks a proved opposed material-edge contact at its declared limit.');
    }
  }
  const registry: RackMaterialBoundaryRegistry = Object.freeze({
    kind: 'actual-rack-moving-boundary',
    sourceDigest: source.sourceDigest!,
    sourcePartIds: Object.freeze([...source.sourcePartIds]),
    coordinateUnits: Object.freeze(['rad', 'mm'] as const),
    physicalPassed: false,
  });
  cache.set(registry, c);
  return registry;
}
function queryContacts(
  project: Project,
  registry: RackMaterialBoundaryRegistry,
  state: RackPhysicalState,
  searchDistanceMm: number,
  trial: boolean,
  base?: Pick<MixedBoundaryPose, 'positionWorldMm' | 'rotationWorld'>,
) {
  const c = lookup(project, registry);
  if (trial) {
    c.source.evaluateTrialBodies!(state);
  } else {
    c.source.evaluateBodies!(state);
  }
  if (!Number.isFinite(searchDistanceMm) || searchDistanceMm < 0) {
    throw new Error('Contact search distance must be finite and nonnegative.');
  }
  const q = coords(state);
  const pose: MixedBoundaryPose = {
    positionWorldMm: base?.positionWorldMm ?? c.source.basePositionWorldMm,
    rotationWorld: base?.rotationWorld ?? c.source.baseRotationWorld,
    coordinates: q,
  };
  const contacts: RackBoundaryContact[] = [];
  const penetrating: RackBoundaryContact[] = [];
  let overlap = false;
  let parallelBoardPairs = 0;
  for (let i = 0; i < c.boundaries.length; i++) {
    for (let j = i + 1; j < c.boundaries.length; j++) {
      const a = c.boundaries[i];
      const b = c.boundaries[j];
      if (a.bodyId === b.bodyId || !c.planar.has(a.part.id) || !c.planar.has(b.part.id)) {
        continue;
      }
      const aa = shapes(c, a, q);
      const bb = shapes(c, b, q);
      parallelBoardPairs++;
      const query = planarBoundaryGeometry.query(aa, bb, searchDistanceMm);
      overlap ||= query.overlap;
      const z = (Math.max(aa[0].zmin, bb[0].zmin) + Math.min(aa[0].zmax, bb[0].zmax)) / 2;
      for (const [target, rows] of [
        [contacts, query.contacts],
        [penetrating, query.penetrating],
      ] as const) {
        for (const row of rows) {
          target.push(
            contact(
              {
                a,
                b,
                pa: initialPoint(a, [...row.pa, z], q),
                pb: initialPoint(b, [...row.pb, z], q),
                normal: [...row.normal, 0],
              },
              pose,
              'material-boundary',
              row.gap,
            ),
          );
        }
      }
    }
  }
  for (const p of c.stops) {
    const row = contact(p, pose, 'actual-end-stop');
    if (row.gapMm <= searchDistanceMm + 1e-10) {
      contacts.push({ ...row, stopSide: p.side, limitMm: p.limitMm });
    }
  }
  return {
    physicalPassed: false as const,
    trialCandidate: trial,
    contacts,
    penetrating,
    overlap,
    parallelBoardPairs,
    sourcePartIds: registry.sourcePartIds,
    scope:
      'Actual parallel-plane material normals and true opposed end-stop edges only. Complete 3D material intervals are separately certified; no dynamics, impulse magnitude, guide friction or ground pass is claimed.',
  };
}
export function queryRackMaterialContacts(
  project: Project,
  registry: RackMaterialBoundaryRegistry,
  state: RackPhysicalState,
  searchDistanceMm: number,
  base?: Pick<MixedBoundaryPose, 'positionWorldMm' | 'rotationWorld'>,
) {
  return queryContacts(project, registry, state, searchDistanceMm, false, base);
}
/** Finite candidate may penetrate/cross a stop. Its actual negative gap and
 * normal are evaluated without clamping. Final accepted interval still has
 * to pass strict travel, real material and the unchanged correction gates. */
export function queryRackTrialMaterialContacts(
  project: Project,
  registry: RackMaterialBoundaryRegistry,
  state: RackPhysicalState,
  searchDistanceMm: number,
  base?: Pick<MixedBoundaryPose, 'positionWorldMm' | 'rotationWorld'>,
) {
  return queryContacts(project, registry, state, searchDistanceMm, true, base);
}
export function certifyRackMaterialInterval(
  project: Project,
  registry: RackMaterialBoundaryRegistry,
  from: RackPhysicalState,
  to: RackPhysicalState,
  options: Parameters<typeof certifyMovingBoardInterval>[3] = {},
) {
  const c = lookup(project, registry);
  try {
    c.source.certifyCoordinateRange!(from, to);
  } catch (error) {
    return {
      status: 'failed' as const,
      physicalPassed: false as const,
      code: 'ACTUAL_GUIDE_TRAVEL_EXCEEDED',
      reason: (error as Error).message,
      sourcePartIds: registry.sourcePartIds,
    };
  }
  return certifyMovingBoardInterval(c.boundaries, coords(from), coords(to), options);
}
/** Actual Part poses for previews/debugging: independent x is a translation,
 * never a rotation or ideal x=r*theta. Returned copies cannot alter registry. */
export function sampleRackMaterialParts(
  project: Project,
  registry: RackMaterialBoundaryRegistry,
  state: RackPhysicalState,
): Part[] {
  const c = lookup(project, registry);
  c.source.evaluateBodies!(state);
  return c.boundaries.map((b) => {
    const p = structuredClone(b.part);
    const q = coords(state);
    p.position = boardPointFrame(b.motion, p.position, q);
    if (b.motion.kind === 'rotation') {
      const rotation = new THREE.Quaternion()
        .setFromAxisAngle(new THREE.Vector3(0, 0, 1), state.pinionAngleDeltaRad)
        .multiply(partQuaternion(p));
      const e = new THREE.Euler().setFromQuaternion(rotation);
      p.rotation = [e.x, e.y, e.z].map(THREE.MathUtils.radToDeg) as Vec3;
    }
    return p;
  });
}
