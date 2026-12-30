import * as THREE from 'three';
import { partQuaternion } from '../core/geometry';
import type { Part, Project, Vec2, Vec3 } from '../core/types';
import { planarBoundaryGeometry, type PlanarWorldShape } from './planar-contact';
import {
  isCamPhysicalPreparationCurrent,
  type CamPhysicalPreparation,
  type CamPhysicalState,
} from './g2-cam-physical-preparation';
import {
  boardPointFrame,
  compileMovingBoardBoundary,
  rebaseMovingBoardBoundaries,
  certifyMovingBoardInterval,
  movingBoundaryNormalJacobian,
  type MovingBoardBoundary,
  type BoardMaterialPoint,
  type MixedBoundaryPose,
} from './mixed-board-boundaries';
import { preciseSumProducts } from './floating-precise-sums';

export interface CamMaterialBoundaryRegistry {
  kind: 'actual-cam-moving-boundary';
  projectId: string;
  revision: number;
  mechanismId: string;
  sourceDigest: string;
  sourcePartIds: readonly string[];
  coordinateUnits: readonly ['rad', 'mm', 'rad'];
  materialReferenceBodyId: string;
  physicalPassed: false;
}
export interface CamBoundaryContact {
  kind: 'cam-roller' | 'material-boundary' | 'actual-end-stop';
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
  sourceGuideJointId?: string;
  impulseConvention: 'lambda >= 0; generalized impulse = J^T lambda';
}
type ContactPair = {
  a: MovingBoardBoundary;
  b: MovingBoardBoundary;
  pa: BoardMaterialPoint;
  pb: BoardMaterialPoint;
  normal: Vec3;
};
type Stop = ContactPair & { side: 'lower' | 'upper'; limitMm: number; sourceGuideJointId: string };
type Cache = {
  source: CamPhysicalPreparation;
  boundaries: MovingBoardBoundary[];
  materialOrder: MovingBoardBoundary[];
  initialPlanar: Map<MovingBoardBoundary, PlanarWorldShape[]>;
  stops: Stop[];
};
const capabilities = new WeakMap<CamMaterialBoundaryRegistry, Cache>();
const coords = (s: CamPhysicalState) => [s.camAngleDeltaRad, s.followerDisplacementMm, s.rollerAngleDeltaRad];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
function lookup(project: Project, registry: CamMaterialBoundaryRegistry): Cache {
  const value = capabilities.get(registry);
  if (!value || !isCamPhysicalPreparationCurrent(project, value.source)) {
    throw new Error(
      'Cam material boundaries require their fresh live original-source capability; copied/stale registries are not accepted.',
    );
  }
  return value;
}
function canonicalParallel(part: Part): Part | null {
  const orientation = partQuaternion(part);
  const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(orientation);
  if (Math.hypot(normal.x, normal.y) > 1e-10) {
    return null;
  }
  if (normal.z > 0) {
    return part;
  }
  // Reflect the local ring and the symmetric thickness together, preserving
  // the same real world material when the source board face points toward -Z.
  const x = new THREE.Vector3(1, 0, 0).applyQuaternion(orientation);
  const ring = (points: Vec2[]) => points.map(([a, b]): Vec2 => [a, -b]);
  return {
    ...part,
    outline: ring(part.outline),
    holes: part.holes.map(ring),
    rotation: [0, 0, THREE.MathUtils.radToDeg(Math.atan2(x.y, x.x))],
  };
}
function shapes(cache: Cache, boundary: MovingBoardBoundary, q: readonly number[]): PlanarWorldShape[] {
  return (cache.initialPlanar.get(boundary) ?? []).map((shape) => {
    const rings = shape.rings.map((ring) =>
      ring.map(([x, y]): Vec2 => {
        const p = boardPointFrame(boundary.motion, [x, y, 0], q);
        return [p[0], p[1]];
      }),
    );
    const zmin = boardPointFrame(boundary.motion, [0, 0, shape.zmin], q)[2];
    const zmax = boardPointFrame(boundary.motion, [0, 0, shape.zmax], q)[2];
    const box = { xmin: Infinity, xmax: -Infinity, ymin: Infinity, ymax: -Infinity };
    for (const ring of rings) {
      for (const p of ring) {
        box.xmin = Math.min(box.xmin, p[0]);
        box.xmax = Math.max(box.xmax, p[0]);
        box.ymin = Math.min(box.ymin, p[1]);
        box.ymax = Math.max(box.ymax, p[1]);
      }
    }
    return {
      ...shape,
      rings,
      zmin,
      zmax,
      box,
      edges: rings.flatMap((ring, ringIndex) =>
        ring.map((a, edgeIndex) => ({
          a,
          b: ring[(edgeIndex + 1) % ring.length],
          partId: shape.partId,
          ringIndex,
          edgeIndex,
        })),
      ),
    };
  });
}
function initialPoint(boundary: MovingBoardBoundary, posed: Vec3, q: readonly number[]): BoardMaterialPoint {
  if (boundary.motion.kind !== 'chain') {
    throw new Error('Actual cam registry must retain its original motion chain.');
  }
  let p: Vec3 = [...posed];
  for (let i = boundary.motion.operations.length - 1; i >= 0; i--) {
    const operation = boundary.motion.operations[i];
    const value = q[operation.coordinate];
    if (operation.kind === 'translate') {
      p = sub(p, scale(operation.axisFrameUnit, value));
    } else {
      const v = sub(p, operation.axisFrameMm);
      const angle = -operation.direction * value;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      p = add(operation.axisFrameMm, [c * v[0] - s * v[1], s * v[0] + c * v[1], v[2]]);
    }
  }
  return { bodyId: boundary.bodyId, partId: boundary.part.id, pointInitialFrameMm: p };
}
function contact(
  pair: ContactPair,
  pose: MixedBoundaryPose,
  kind: CamBoundaryContact['kind'],
  gapMm?: number,
): CamBoundaryContact {
  const normalWorldAtoB = new THREE.Vector3(...pair.normal)
    .applyQuaternion(new THREE.Quaternion(...pose.rotationWorld))
    .toArray() as Vec3;
  const row = movingBoundaryNormalJacobian(pair.a, pair.pa, pair.b, pair.pb, pose, normalWorldAtoB);
  if (row.normalJacobian.length !== 9 || !row.normalJacobian.every(Number.isFinite)) {
    throw new Error(
      'Actual cam normal must retain all six free-base and three independent coordinate columns.',
    );
  }
  return {
    kind,
    partA: pair.a.part.id,
    partB: pair.b.part.id,
    bodyA: pair.a.bodyId,
    bodyB: pair.b.bodyId,
    gapMm: gapMm ?? row.signedPointGapMm,
    normalFrameAtoB: [...pair.normal],
    normalWorldAtoB,
    normalJacobian: row.normalJacobian,
    pointA: { ...pair.pa, pointInitialFrameMm: [...pair.pa.pointInitialFrameMm] },
    pointB: { ...pair.pb, pointInitialFrameMm: [...pair.pb.pointInitialFrameMm] },
    impulseConvention: 'lambda >= 0; generalized impulse = J^T lambda',
  };
}
/** At (near) touching, normalizing a difference of almost identical closest
 * points amplifies subtraction error. A genuine finite vertex/face feature
 * has its normal in the actual cut edge itself. Keep the original 1e-8 contact
 * admission, prove both real support planes and the finite edge projection,
 * and never substitute a nominal circle or a smoothed/averaged normal. */
function finiteCamFaceRows(a: PlanarWorldShape, b: PlanarWorldShape, searchDistanceMm: number) {
  const result: { pa: Vec2; pb: Vec2; normal: Vec2; gap: number; roundoff: number }[] = [];
  const range = Math.min(searchDistanceMm, 1e-8);
  if (Math.min(a.zmax, b.zmax) - Math.max(a.zmin, b.zmin) <= 1e-10) {
    return result;
  }
  const append = (owner: PlanarWorldShape, other: PlanarWorldShape, reverse: boolean) => {
    let scale = 1;
    for (const shape of [owner, other]) {
      for (const p of shape.rings[0]) {
        for (const value of p) {
          scale = Math.max(scale, Math.abs(value));
        }
      }
    }
    const roundoff = 512 * Number.EPSILON * scale;
    const origin = owner.rings[0][0];
    const ring = owner.rings[0];
    const orientation = Math.sign(
      preciseSumProducts(
        ring.flatMap((p, i) => {
          const next = ring[(i + 1) % ring.length];
          return [
            [p[0] - origin[0], next[1] - origin[1]],
            [-(p[1] - origin[1]), next[0] - origin[0]],
          ];
        }),
      ),
    );
    if (!orientation) {
      return;
    }
    for (const edge of owner.edges) {
      if (edge.ringIndex !== 0) {
        continue;
      }
      const dx = edge.b[0] - edge.a[0];
      const dy = edge.b[1] - edge.a[1];
      const length = Math.hypot(dx, dy);
      if (!length) {
        continue;
      }
      const n: Vec2 = [(orientation * dy) / length, (-orientation * dx) / length];
      const tangent: Vec2 = [dx / length, dy / length];
      const distance = (p: Vec2) =>
        preciseSumProducts([
          [p[0] - edge.a[0], n[0]],
          [p[1] - edge.a[1], n[1]],
        ]);
      for (const p of other.rings[0]) {
        if (
          p[0] < Math.min(edge.a[0], edge.b[0]) - range - roundoff ||
          p[0] > Math.max(edge.a[0], edge.b[0]) + range + roundoff ||
          p[1] < Math.min(edge.a[1], edge.b[1]) - range - roundoff ||
          p[1] > Math.max(edge.a[1], edge.b[1]) + range + roundoff
        ) {
          continue;
        }
        const along = preciseSumProducts([
          [p[0] - edge.a[0], tangent[0]],
          [p[1] - edge.a[1], tangent[1]],
        ]);
        const gap = distance(p);
        if (
          along < -roundoff ||
          along > length + roundoff ||
          Math.abs(gap) > range + roundoff ||
          ring.some((v) => distance(v) > roundoff) ||
          other.rings[0].some((v) => distance(v) < gap - roundoff)
        ) {
          continue;
        }
        const t = Math.max(0, Math.min(length, along));
        const projected: Vec2 = [edge.a[0] + t * tangent[0], edge.a[1] + t * tangent[1]];
        const normal: Vec2 = reverse ? [-n[0], -n[1]] : n;
        const pa = reverse ? p : projected;
        const pb = reverse ? projected : p;
        if (
          !result.some(
            (row) =>
              Math.hypot(
                row.pa[0] - pa[0],
                row.pa[1] - pa[1],
                row.normal[0] - normal[0],
                row.normal[1] - normal[1],
              ) < roundoff,
          )
        ) {
          result.push({ pa: [...pa], pb: [...pb], normal, gap, roundoff });
        }
      }
    }
  };
  append(a, b, false);
  append(b, a, true);
  return result;
}

/** Every original board supplies its full extruded, holed 3D cells. Planar
 * profile/hole edges add real in-plane contact candidates only; ideal lift or
 * roller-spin relations never pose a board or replace the full-solid proof. */
export function createCamMaterialBoundaries(
  project: Project,
  source: CamPhysicalPreparation,
): CamMaterialBoundaryRegistry {
  if (
    !isCamPhysicalPreparationCurrent(project, source) ||
    !source.contactSource ||
    !source.guideAxisFrameUnit
  ) {
    throw new Error('Cam material registry needs the actual current source/mass preparation.');
  }
  const boundaries = source.rigidBodies.flatMap((body) =>
    body.parts.map((part) =>
      compileMovingBoardBoundary(body.id, part, {
        kind: 'chain',
        coordinateUnits: body.motion.coordinateUnits,
        operations: body.motion.operations,
      }),
    ),
  );
  const cache: Cache = { source, boundaries, materialOrder: [], initialPlanar: new Map(), stops: [] };
  const ids = boundaries.map((boundary) => boundary.part.id);
  if (
    ids.length !== source.sourcePartIds.length ||
    new Set(ids).size !== ids.length ||
    source.sourcePartIds.some((id) => !ids.includes(id))
  ) {
    throw new Error('All actual cam product boards must occur exactly once in the material registry.');
  }
  for (const boundary of boundaries) {
    const part = canonicalParallel(boundary.part);
    if (part) {
      cache.initialPlanar.set(
        boundary,
        planarBoundaryGeometry.worldShapes(
          planarBoundaryGeometry.prepare({ id: boundary.bodyId, parts: [part], axisWorldMm: [0, 0] }),
          0,
        ),
      );
    }
  }
  const contactIds = [source.contactSource.camPartId, ...source.contactSource.rollerPartIds];
  if (
    contactIds.some(
      (id) => !boundaries.some((boundary) => boundary.part.id === id && cache.initialPlanar.has(boundary)),
    )
  ) {
    throw new Error('Actual cam and roller material faces must be parallel to the declared source plane.');
  }
  // Likely active contact first gives prompt rejection of an invalid candidate;
  // every one of the same source boards is still checked before a pass.
  const materialReferenceBodyId = boundaries.find(
    (boundary) => boundary.part.id === source.contactSource!.camPartId,
  )!.bodyId;
  cache.materialOrder = rebaseMovingBoardBoundaries(
    [
      ...contactIds.map((id) => boundaries.find((boundary) => boundary.part.id === id)!),
      ...boundaries.filter((boundary) => !contactIds.includes(boundary.part.id)),
    ],
    materialReferenceBodyId,
    source.coordinateUnits,
  );
  // At each source-proved limit recover opposed actual cut edges. The guide
  // limit number alone does not create a synthetic wall or contact surface.
  for (const stop of source.endStops) {
    const normal = scale(source.guideAxisFrameUnit, stop.side === 'upper' ? 1 : -1);
    const q = [0, stop.limitMm, 0];
    const before = cache.stops.length;
    for (const pair of stop.actualMaterialPairs) {
      const a = boundaries.find((boundary) => boundary.part.id === pair.movingPartId);
      const b = boundaries.find((boundary) => boundary.part.id === pair.guidePartId);
      if (!a || !b) {
        throw new Error('Source stop material disappeared from the actual registry.');
      }
      for (const aa of shapes(cache, a, q)) {
        for (const bb of shapes(cache, b, q)) {
          const zlo = Math.max(aa.zmin, bb.zmin);
          const zhi = Math.min(aa.zmax, bb.zmax);
          if (zhi - zlo <= 1e-10) {
            continue;
          }
          for (const ea of aa.edges) {
            for (const eb of bb.edges) {
              const da = [ea.b[0] - ea.a[0], ea.b[1] - ea.a[1]];
              const db = [eb.b[0] - eb.a[0], eb.b[1] - eb.a[1]];
              const la = Math.hypot(...da);
              const lb = Math.hypot(...db);
              if (!la || !lb) {
                continue;
              }
              const na = [da[1] / la, -da[0] / la];
              const nb = [db[1] / lb, -db[0] / lb];
              if (
                na[0] * normal[0] + na[1] * normal[1] < 1 - 1e-10 ||
                nb[0] * normal[0] + nb[1] * normal[1] > -1 + 1e-10
              ) {
                continue;
              }
              const tangent = [da[0] / la, da[1] / la];
              const project = (p: Vec2) => p[0] * tangent[0] + p[1] * tangent[1];
              const lo = Math.max(
                Math.min(project(ea.a), project(ea.b)),
                Math.min(project(eb.a), project(eb.b)),
              );
              const hi = Math.min(
                Math.max(project(ea.a), project(ea.b)),
                Math.max(project(eb.a), project(eb.b)),
              );
              const gap = (eb.a[0] - ea.a[0]) * normal[0] + (eb.a[1] - ea.a[1]) * normal[1];
              if (hi - lo <= 1e-10 || Math.abs(gap) > 1e-8) {
                continue;
              }
              const offset = (lo + hi) / 2 - project(ea.a);
              const p: Vec3 = [ea.a[0] + tangent[0] * offset, ea.a[1] + tangent[1] * offset, (zlo + zhi) / 2];
              cache.stops.push({
                a,
                b,
                pa: initialPoint(a, p, q),
                pb: initialPoint(b, add(p, scale(normal, gap)), q),
                normal,
                side: stop.side,
                limitMm: stop.limitMm,
                sourceGuideJointId: stop.sourceGuideJointId,
              });
            }
          }
        }
      }
    }
    if (cache.stops.length === before) {
      throw new Error(
        'A declared cam guide limit has no opposed real material edges at its source position.',
      );
    }
  }
  const registry: CamMaterialBoundaryRegistry = Object.freeze({
    kind: 'actual-cam-moving-boundary',
    projectId: source.projectId,
    revision: source.revision,
    mechanismId: source.mechanismId,
    sourceDigest: source.sourceDigest!,
    sourcePartIds: Object.freeze([...source.sourcePartIds]),
    coordinateUnits: Object.freeze(['rad', 'mm', 'rad'] as const),
    materialReferenceBodyId,
    physicalPassed: false,
  });
  capabilities.set(registry, cache);
  return registry;
}
function query(
  project: Project,
  registry: CamMaterialBoundaryRegistry,
  state: CamPhysicalState,
  searchDistanceMm: number,
  trial: boolean,
  base?: Pick<MixedBoundaryPose, 'positionWorldMm' | 'rotationWorld'>,
) {
  const cache = lookup(project, registry);
  const source = cache.source;
  let withinDeclaredTravel = true;
  if (trial) {
    withinDeclaredTravel = source.evaluateTrialBodies!(state).withinDeclaredTravel;
  } else {
    source.evaluateBodies!(state);
  }
  if (!Number.isFinite(searchDistanceMm) || searchDistanceMm < 0) {
    throw new Error('Contact search distance must be finite and nonnegative.');
  }
  const q = coords(state);
  const pose: MixedBoundaryPose = {
    positionWorldMm: base?.positionWorldMm ?? source.basePositionWorldMm,
    rotationWorld: base?.rotationWorld ?? source.baseRotationWorld,
    coordinates: q,
  };
  const contacts: CamBoundaryContact[] = [];
  const penetrating: CamBoundaryContact[] = [];
  const posed = new Map<MovingBoardBoundary, PlanarWorldShape[]>();
  let overlap = false;
  let parallelBoardPairs = 0;
  if (
    !Array.isArray(pose.positionWorldMm) ||
    pose.positionWorldMm.length !== 3 ||
    !Array.from(pose.positionWorldMm).every(Number.isFinite) ||
    !Array.isArray(pose.rotationWorld) ||
    pose.rotationWorld.length !== 4 ||
    !Array.from(pose.rotationWorld).every(Number.isFinite) ||
    Math.abs(Math.hypot(...pose.rotationWorld) - 1) > 1e-12
  ) {
    throw new Error(
      'Cam contact queries require a finite base position and unit quaternion, even when there are no nearby contacts.',
    );
  }
  for (const boundary of cache.boundaries) {
    if (cache.initialPlanar.has(boundary)) {
      posed.set(boundary, shapes(cache, boundary, q));
    }
  }
  for (let i = 0; i < cache.boundaries.length; i++) {
    for (let j = i + 1; j < cache.boundaries.length; j++) {
      const a = cache.boundaries[i];
      const b = cache.boundaries[j];
      const aa = posed.get(a);
      const bb = posed.get(b);
      if (a.bodyId === b.bodyId || !aa || !bb) {
        continue;
      }
      parallelBoardPairs++;
      const candidate = planarBoundaryGeometry.query(aa, bb, searchDistanceMm);
      overlap ||= candidate.overlap;
      const z = (Math.max(aa[0].zmin, bb[0].zmin) + Math.min(aa[0].zmax, bb[0].zmax)) / 2;
      const camRoller =
        (a.part.id === source.contactSource!.camPartId &&
          source.contactSource!.rollerPartIds.includes(b.part.id)) ||
        (b.part.id === source.contactSource!.camPartId &&
          source.contactSource!.rollerPartIds.includes(a.part.id));
      const stable = camRoller
        ? aa
            .flatMap((sa) => bb.flatMap((sb) => finiteCamFaceRows(sa, sb, searchDistanceMm)))
            .filter((row) => row.gap >= -1e-10 || candidate.overlap)
        : [];
      for (const [target, rows] of [
        [contacts, candidate.contacts],
        [penetrating, candidate.penetrating],
      ] as const) {
        for (const row of rows) {
          const replaced = stable.some(
            (face) =>
              Math.hypot(face.pa[0] - row.pa[0], face.pa[1] - row.pa[1]) <= face.roundoff &&
              Math.hypot(face.pb[0] - row.pb[0], face.pb[1] - row.pb[1]) <= face.roundoff,
          );
          if (replaced) {
            continue;
          }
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
              camRoller ? 'cam-roller' : 'material-boundary',
              row.gap,
            ),
          );
        }
      }
      for (const row of stable) {
        (row.gap < -1e-10 ? penetrating : contacts).push(
          contact(
            {
              a,
              b,
              pa: initialPoint(a, [...row.pa, z], q),
              pb: initialPoint(b, [...row.pb, z], q),
              normal: [...row.normal, 0],
            },
            pose,
            'cam-roller',
            row.gap,
          ),
        );
      }
    }
  }
  for (const stop of cache.stops) {
    const row = contact(stop, pose, 'actual-end-stop');
    if (row.gapMm <= searchDistanceMm + 1e-10) {
      contacts.push({
        ...row,
        stopSide: stop.side,
        limitMm: stop.limitMm,
        sourceGuideJointId: stop.sourceGuideJointId,
      });
    }
  }
  return {
    physicalPassed: false as const,
    materialPassed: false as const,
    trialCandidate: trial,
    withinDeclaredTravel,
    sourceDigest: registry.sourceDigest,
    sourcePartIds: registry.sourcePartIds,
    contacts,
    penetrating,
    overlap,
    parallelBoardPairs,
    scope:
      'Actual parallel-plane exterior/hole contacts and actual guide-stop edges at independent cam/lift/roller coordinates. No contact force, friction or gravity-return pass is claimed; complete holed/thick 3D material intervals are separately certified.',
  };
}
export function queryCamMaterialContacts(
  project: Project,
  registry: CamMaterialBoundaryRegistry,
  state: CamPhysicalState,
  searchDistanceMm: number,
  base?: Pick<MixedBoundaryPose, 'positionWorldMm' | 'rotationWorld'>,
) {
  return query(project, registry, state, searchDistanceMm, false, base);
}
export function queryCamTrialMaterialContacts(
  project: Project,
  registry: CamMaterialBoundaryRegistry,
  state: CamPhysicalState,
  searchDistanceMm: number,
  base?: Pick<MixedBoundaryPose, 'positionWorldMm' | 'rotationWorld'>,
) {
  return query(project, registry, state, searchDistanceMm, true, base);
}
export function certifyCamMaterialInterval(
  project: Project,
  registry: CamMaterialBoundaryRegistry,
  from: CamPhysicalState,
  to: CamPhysicalState,
  options: Parameters<typeof certifyMovingBoardInterval>[3] = {},
) {
  const cache = lookup(project, registry);
  try {
    cache.source.certifyCoordinateRange!(from, to);
  } catch (error) {
    const e = error as { code?: string; message?: string };
    return {
      status: 'failed' as const,
      physicalPassed: false as const,
      materialPassed: false as const,
      code:
        e.code === 'CAM_PHYSICAL_TRAVEL_EXCEEDED'
          ? 'ACTUAL_GUIDE_TRAVEL_EXCEEDED'
          : 'INVALID_CAM_COORDINATES',
      reason: e.message ?? String(error),
      sourceDigest: registry.sourceDigest,
      sourcePartIds: registry.sourcePartIds,
    };
  }
  const proof = certifyMovingBoardInterval(cache.materialOrder, coords(from), coords(to), options);
  return {
    ...proof,
    materialPassed: proof.status === 'passed',
    sourceDigest: registry.sourceDigest,
    coordinateUnits: registry.coordinateUnits,
    materialReferenceBodyId: registry.materialReferenceBodyId,
    proofFrame: 'common-inverse-body-transform' as const,
  };
}
/** Detached real Part poses in the prepared common frame, never an ideal cam
 * preview. Original body ownership, cut profiles and source data stay intact. */
export function sampleCamMaterialParts(
  project: Project,
  registry: CamMaterialBoundaryRegistry,
  state: CamPhysicalState,
  trial = false,
): Part[] {
  const cache = lookup(project, registry);
  if (trial) {
    cache.source.evaluateTrialBodies!(state);
  } else {
    cache.source.evaluateBodies!(state);
  }
  const q = coords(state);
  return cache.boundaries.map((boundary) => {
    if (boundary.motion.kind !== 'chain') {
      throw new Error('Cam source motion chain missing.');
    }
    const p = structuredClone(boundary.part);
    p.position = boardPointFrame(boundary.motion, p.position, q);
    const angle = boundary.motion.operations.reduce(
      (sum, operation) =>
        sum + (operation.kind === 'rotate-z' ? operation.direction * q[operation.coordinate] : 0),
      0,
    );
    const rotation = new THREE.Quaternion()
      .setFromAxisAngle(new THREE.Vector3(0, 0, 1), angle)
      .multiply(partQuaternion(p));
    const e = new THREE.Euler().setFromQuaternion(rotation);
    p.rotation = [e.x, e.y, e.z].map(THREE.MathUtils.radToDeg) as Vec3;
    return p;
  });
}
