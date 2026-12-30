import * as THREE from 'three';
import { partQuaternion } from '../core/geometry';
import type { Part, Project, Vec2, Vec3 } from '../core/types';
import { boardMotionPoint, type BoardMotionBody } from './board-motion-chain';
import {
  isPlanetaryPhysicalPreparationCurrent,
  type PlanetaryPhysicalPreparation,
} from './g2-planetary-physical-preparation';
import { planarBoundaryGeometry, type PlanarWorldShape } from './planar-contact';
import {
  compileMovingBoardBoundary,
  certifyMovingBoardInterval,
  movingBoundaryNormalJacobian,
  type MovingBoardBoundary,
  type BoardMaterialPoint,
  type MixedBoundaryPose,
} from './mixed-board-boundaries';

export interface PlanetaryMaterialBoundaryRegistry {
  kind: 'actual-independent-planetary-material';
  sourceDigest: string;
  sourcePartIds: readonly string[];
  coordinateUnits: readonly 'rad'[];
  independentCoordinateCount: number;
  physicalPassed: false;
}
export interface PlanetaryMaterialContact {
  kind: 'actual-sun-planet' | 'actual-ring-planet';
  planetGearId: string;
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
  impulseConvention: 'lambda >= 0; generalized impulse = J^T lambda';
}
type Pair = {
  a: MovingBoardBoundary;
  b: MovingBoardBoundary;
  kind: PlanetaryMaterialContact['kind'];
  planetGearId: string;
};
type Transform = { translation: Vec3; angleRad: number; rotation: THREE.Quaternion };
type Cache = {
  source: PlanetaryPhysicalPreparation;
  boundaries: MovingBoardBoundary[];
  motions: Map<string, BoardMotionBody>;
  planar: Map<string, PlanarWorldShape[]>;
  pairs: Pair[];
};
const cache = new WeakMap<PlanetaryMaterialBoundaryRegistry, Cache>();

function lookup(project: Project, registry: PlanetaryMaterialBoundaryRegistry): Cache {
  const result = cache.get(registry);
  if (!result || !isPlanetaryPhysicalPreparationCurrent(project, result.source)) {
    throw new Error(
      'Planetary material requires the fresh original-board source capability; copied or stale registries are not certificates.',
    );
  }
  return result;
}
function parallelPart(part: Part): Part {
  const rotation = partQuaternion(part);
  const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(rotation);
  if (Math.hypot(normal.x, normal.y) > 1e-10) {
    throw new Error('Actual planetary tooth contact requires the source-proved common parallel board plane.');
  }
  const x = new THREE.Vector3(1, 0, 0).applyQuaternion(rotation);
  const ring = (points: Vec2[]) => points.map(([a, b]): Vec2 => [a, normal.z < 0 ? -b : b]);
  return {
    ...part,
    outline: ring(part.outline),
    holes: part.holes.map(ring),
    rotation: [0, 0, THREE.MathUtils.radToDeg(Math.atan2(x.y, x.x))],
  };
}
function transforms(c: Cache, coordinates: readonly number[]): Map<string, Transform> {
  const result = new Map<string, Transform>();
  for (const [id, motion] of c.motions) {
    // Each source chain is a rigid affine transform. Evaluating its origin
    // once avoids recomputing Hessians for every polygon vertex; the angles
    // still come only from independent actual pin operations, never a ratio.
    const state = boardMotionPoint(motion.coordinateUnits, motion.operations, [0, 0, 0], coordinates);
    result.set(id, {
      translation: state.pointFrameMm,
      angleRad: state.angleRad,
      rotation: new THREE.Quaternion(...state.rotationDeltaFrame),
    });
  }
  return result;
}
function posedPoint(point: Vec3, transform: Transform): Vec3 {
  return new THREE.Vector3(...point)
    .applyQuaternion(transform.rotation)
    .add(new THREE.Vector3(...transform.translation))
    .toArray() as Vec3;
}
function materialPoint(boundary: MovingBoardBoundary, point: Vec3, transform: Transform): BoardMaterialPoint {
  return {
    bodyId: boundary.bodyId,
    partId: boundary.part.id,
    pointInitialFrameMm: new THREE.Vector3(...point)
      .sub(new THREE.Vector3(...transform.translation))
      .applyQuaternion(transform.rotation.clone().invert())
      .toArray() as Vec3,
  };
}
function posedShapes(shapes: readonly PlanarWorldShape[], transform: Transform): PlanarWorldShape[] {
  return shapes.map((shape) => {
    const rings = shape.rings.map((ring) =>
      ring.map(([x, y]): Vec2 => {
        const p = posedPoint([x, y, 0], transform);
        return [p[0], p[1]];
      }),
    );
    let xmin = Infinity;
    let xmax = -Infinity;
    let ymin = Infinity;
    let ymax = -Infinity;
    for (const ring of rings) {
      for (const [x, y] of ring) {
        xmin = Math.min(xmin, x);
        xmax = Math.max(xmax, x);
        ymin = Math.min(ymin, y);
        ymax = Math.max(ymax, y);
      }
    }
    return {
      ...shape,
      rings,
      zmin: shape.zmin + transform.translation[2],
      zmax: shape.zmax + transform.translation[2],
      box: { xmin, xmax, ymin, ymax },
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

/** Only the original, complete source compiler can admit this registry. All
 * real boards remain in full 3D material checks, including stationary parts
 * and same-body material; gear contact candidates are a separate narrow layer. */
export function createPlanetaryMaterialBoundaries(
  project: Project,
  source: PlanetaryPhysicalPreparation,
): PlanetaryMaterialBoundaryRegistry {
  if (
    !isPlanetaryPhysicalPreparationCurrent(project, source) ||
    !source.sourceDigest ||
    !source.evaluateBodies ||
    source.independentCoordinateCount !== source.coordinates.length ||
    !source.contacts.length
  ) {
    throw new Error('Planetary material source is not a current complete original-board preparation.');
  }
  const coordinateUnits = source.coordinates.map((coordinate) => coordinate.unit);
  const motions = new Map<string, BoardMotionBody>();
  const boundaries = source.rigidBodies.flatMap((body) => {
    motions.set(body.id, body.motion);
    return body.parts.map((part) =>
      compileMovingBoardBoundary(body.id, part, {
        kind: 'chain',
        coordinateUnits: body.motion.coordinateUnits,
        operations: body.motion.operations,
      }),
    );
  });
  const actualIds = boundaries.map((boundary) => boundary.part.id);
  const expectedIds = [...source.sourcePartIds].sort();
  if (
    new Set(actualIds).size !== actualIds.length ||
    JSON.stringify([...actualIds].sort()) !== JSON.stringify(expectedIds) ||
    JSON.stringify(source.rigidBodies.flatMap((body) => body.motion.mass.partIds).sort()) !==
      JSON.stringify(expectedIds)
  ) {
    throw new Error(
      'Every original planetary board must participate exactly once in both mass and material boundaries.',
    );
  }
  const byPart = new Map(boundaries.map((boundary) => [boundary.part.id, boundary]));
  const planar = new Map<string, PlanarWorldShape[]>();
  const pairs: Pair[] = [];
  for (const contact of source.contacts) {
    const planet = byPart.get(contact.planetPartId);
    const sun = byPart.get(contact.sunPartId);
    const ring = byPart.get(contact.ringPartId);
    if (!planet || !sun || !ring || planet.bodyId === sun.bodyId || planet.bodyId === ring.bodyId) {
      throw new Error('Actual planetary tooth pair is missing independent original material.');
    }
    for (const boundary of [sun, ring, planet]) {
      if (!planar.has(boundary.part.id)) {
        const rotor = planarBoundaryGeometry.prepare({
          id: boundary.bodyId,
          axisWorldMm: [0, 0],
          densityKgM3: source.declaredDensityKgM3,
          parts: [parallelPart(boundary.part)],
        });
        planar.set(boundary.part.id, planarBoundaryGeometry.worldShapes(rotor, 0));
      }
    }
    pairs.push(
      { a: sun, b: planet, kind: 'actual-sun-planet', planetGearId: contact.planetGearId },
      { a: ring, b: planet, kind: 'actual-ring-planet', planetGearId: contact.planetGearId },
    );
  }
  const registry: PlanetaryMaterialBoundaryRegistry = Object.freeze({
    kind: 'actual-independent-planetary-material',
    sourceDigest: source.sourceDigest,
    sourcePartIds: Object.freeze([...source.sourcePartIds]),
    coordinateUnits: Object.freeze(coordinateUnits),
    independentCoordinateCount: source.independentCoordinateCount,
    physicalPassed: false,
  });
  cache.set(registry, { source, boundaries, motions, planar, pairs });
  return registry;
}

/** Actual candidates at arbitrary finite independent coordinates. A query may
 * return penetration; it neither clamps motion nor certifies that state. */
export function queryPlanetaryMaterialContacts(
  project: Project,
  registry: PlanetaryMaterialBoundaryRegistry,
  coordinates: readonly number[],
  searchDistanceMm: number,
  base?: Pick<MixedBoundaryPose, 'positionWorldMm' | 'rotationWorld'>,
) {
  const c = lookup(project, registry);
  if (!Number.isFinite(searchDistanceMm) || searchDistanceMm < 0) {
    throw new Error('Actual contact search distance must be finite and nonnegative.');
  }
  const pose: MixedBoundaryPose = {
    positionWorldMm: base?.positionWorldMm ?? c.source.basePositionWorldMm,
    rotationWorld: base?.rotationWorld ?? c.source.baseRotationWorld,
    coordinates,
  };
  if (
    !Array.isArray(pose.positionWorldMm) ||
    pose.positionWorldMm.length !== 3 ||
    !Array.from(pose.positionWorldMm).every(Number.isFinite) ||
    !Array.isArray(pose.rotationWorld) ||
    pose.rotationWorld.length !== 4 ||
    !Array.from(pose.rotationWorld).every(Number.isFinite) ||
    Math.abs(Math.hypot(...pose.rotationWorld) - 1) > 1e-12
  ) {
    throw new Error('A real finite base position and unit orientation are required.');
  }
  const transform = transforms(c, coordinates);
  const world = new Map<string, PlanarWorldShape[]>();
  const baseRotation = new THREE.Quaternion(...pose.rotationWorld);
  for (const [partId, shapes] of c.planar) {
    const boundary = c.boundaries.find((boundary) => boundary.part.id === partId)!;
    world.set(partId, posedShapes(shapes, transform.get(boundary.bodyId)!));
  }
  const contacts: PlanetaryMaterialContact[] = [];
  const penetrating: PlanetaryMaterialContact[] = [];
  let overlap = false;
  for (const pair of c.pairs) {
    const aa = world.get(pair.a.part.id)!;
    const bb = world.get(pair.b.part.id)!;
    const query = planarBoundaryGeometry.query(aa, bb, searchDistanceMm);
    overlap ||= query.overlap;
    const z = (Math.max(aa[0].zmin, bb[0].zmin) + Math.min(aa[0].zmax, bb[0].zmax)) / 2;
    for (const [target, rows] of [
      [contacts, query.contacts],
      [penetrating, query.penetrating],
    ] as const) {
      for (const row of rows) {
        const pointA = materialPoint(pair.a, [...row.pa, z], transform.get(pair.a.bodyId)!);
        const pointB = materialPoint(pair.b, [...row.pb, z], transform.get(pair.b.bodyId)!);
        const normalFrameAtoB: Vec3 = [...row.normal, 0];
        const normalWorldAtoB = new THREE.Vector3(...normalFrameAtoB)
          .applyQuaternion(baseRotation)
          .toArray() as Vec3;
        const derived = movingBoundaryNormalJacobian(pair.a, pointA, pair.b, pointB, pose, normalWorldAtoB);
        target.push({
          kind: pair.kind,
          planetGearId: pair.planetGearId,
          partA: pair.a.part.id,
          partB: pair.b.part.id,
          bodyA: pair.a.bodyId,
          bodyB: pair.b.bodyId,
          gapMm: row.gap,
          normalFrameAtoB,
          normalWorldAtoB,
          normalJacobian: derived.normalJacobian,
          pointA,
          pointB,
          impulseConvention: 'lambda >= 0; generalized impulse = J^T lambda',
        });
      }
    }
  }
  return {
    physicalPassed: false as const,
    contacts,
    penetrating,
    overlap,
    actualGearPairs: c.pairs.length,
    sourcePartIds: registry.sourcePartIds,
    scope:
      'True original sun/ring/planet polygon and hole boundaries at independent sun, carrier and planet coordinates, with complete floating-base contact Jacobians. All other material remains in the separate 3D interval certificate. No Willis constraint, contact force, loaded dynamics or production pass.',
  };
}

export function certifyPlanetaryMaterialInterval(
  project: Project,
  registry: PlanetaryMaterialBoundaryRegistry,
  from: readonly number[],
  to: readonly number[],
  options: Parameters<typeof certifyMovingBoardInterval>[3] = {},
) {
  const c = lookup(project, registry);
  c.source.evaluateBodies!(from);
  c.source.evaluateBodies!(to);
  return certifyMovingBoardInterval(c.boundaries, from, to, options);
}

/** Detached actual Part copies in the source common frame for preview/debug.
 * Independently spinning planets are transformed before their real orbit. */
export function samplePlanetaryMaterialParts(
  project: Project,
  registry: PlanetaryMaterialBoundaryRegistry,
  coordinates: readonly number[],
): Part[] {
  const c = lookup(project, registry);
  const transform = transforms(c, coordinates);
  return c.boundaries.map((boundary) => {
    const part = structuredClone(boundary.part);
    const motion = transform.get(boundary.bodyId)!;
    part.position = posedPoint(part.position, motion);
    const euler = new THREE.Euler().setFromQuaternion(motion.rotation.clone().multiply(partQuaternion(part)));
    part.rotation = [euler.x, euler.y, euler.z].map(THREE.MathUtils.radToDeg) as Vec3;
    return part;
  });
}
