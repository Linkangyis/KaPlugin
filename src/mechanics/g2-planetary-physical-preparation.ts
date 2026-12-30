import * as THREE from 'three';
import { EditorError, type Part, type Project, type Vec3 } from '../core/types';
import { partQuaternion } from '../core/geometry';
import { G2_MEMBER_FIELDS } from './g2-model';
import { actualBoardStockIssue } from './actual-board-stock';
import { inspectG2Construction, isG2ConstructionCurrent, type G2ConstructionReport } from './g2-construction';
import type { MechanismConstructionOptions } from './inspection-types';
import { getShaftWorldFrame } from './inspection';
import { getDriveVelocityGainPerSec, type RevoluteMotionJoint } from './model';
import {
  compileBoardMotionBody,
  evaluateBoardMotionBody,
  assembleBoardCoordinateMass,
  type BoardMotionBody,
  type BoardMotionOperation,
  type BoardCoordinateKinematics,
} from './board-motion-chain';
import { spatialBoardMass, type UnitQuaternion, type FloatingDriveReaction } from './floating-base-physics';

export interface PlanetaryPhysicalOptions extends MechanismConstructionOptions {
  driveReaction: FloatingDriveReaction;
  construction?: G2ConstructionReport;
}
export interface PlanetaryPhysicalPreparation {
  kind: 'independent-fixed-ring-planetary';
  physicalPassed: false;
  projectId: string;
  revision: number;
  mechanismId: string;
  status: 'ready' | 'failed' | 'incomplete';
  code?: string;
  reason?: string;
  scope: string;
  materialProofScope: string;
  construction?: G2ConstructionReport;
  sourceDigest?: string;
  driveReaction: FloatingDriveReaction;
  declaredDensityKgM3: number;
  sourcePartIds: string[];
  frameBodyId: string | null;
  frameBodyIds: string[];
  basePositionWorldMm: Vec3;
  baseRotationWorld: UnitQuaternion;
  rigidBodies: {
    id: string;
    role: 'frame' | 'sun' | 'carrier' | 'planet';
    parts: Part[];
    motion: BoardMotionBody;
  }[];
  coordinates: {
    index: number;
    kind: 'sun-angle' | 'carrier-angle' | 'planet-relative-angle';
    unit: 'rad';
    bodyId: string;
    sourceJointId: string;
    referenceBodyId: string;
  }[];
  independentCoordinateCount: number;
  motor?: {
    coordinateIndex: number;
    bodyId: string;
    shaftId: string;
    sourceJointId: string;
    targetAngularVelocityRadPerSec: number;
    torqueLimitNmm: number;
    velocityGainPerSec: number;
    speedReference: 'common-frame-input-shaft';
    reaction: FloatingDriveReaction;
  };
  contacts: {
    planetGearId: string;
    planetPartId: string;
    sunPartId: string;
    ringPartId: string;
    carrierSupportPartId: string;
    carrierHoleIndex: number;
  }[];
  evaluateBodies?: (coordinatesRad: readonly number[]) => BoardCoordinateKinematics[];
}
const capabilities = new WeakMap<
  PlanetaryPhysicalPreparation,
  { construction: G2ConstructionReport; density: number }
>();
const sub = (a: Vec3, b: Vec3): Vec3 => a.map((v, i) => v - b[i]) as Vec3;
function fail(code: string, message: string): never {
  throw new EditorError(code, message);
}
function unique(ids: readonly string[], label: string) {
  if (ids.some((id) => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length) {
    fail('PLANETARY_PHYSICAL_DUPLICATE', label + ' requires unique real IDs.');
  }
}
function freeze<T>(v: T): T {
  if (v && typeof v === 'object') {
    Object.values(v).forEach(freeze);
    Object.freeze(v);
  }
  return v;
}

/** A moving carrier and each real planet retain independent coordinates. The
 * initial G2 ideal-working-domain certificate admits source/supports only;
 * its Willis relation never enters this mass/pose compiler. */
export async function preparePlanetaryPhysicalMechanism(
  project: Project,
  mechanismId: string,
  options: PlanetaryPhysicalOptions,
): Promise<PlanetaryPhysicalPreparation> {
  const density = project.physics?.densityKgM3 ?? 700;
  const result: PlanetaryPhysicalPreparation = {
    kind: 'independent-fixed-ring-planetary',
    physicalPassed: false,
    projectId: project.id,
    revision: project.revision,
    mechanismId,
    status: 'incomplete',
    driveReaction: options?.driveReaction,
    declaredDensityKgM3: density,
    sourcePartIds: [],
    frameBodyId: null,
    frameBodyIds: [],
    basePositionWorldMm: [0, 0, 0],
    baseRotationWorld: [0, 0, 0, 1],
    rigidBodies: [],
    coordinates: [],
    independentCoordinateCount: 0,
    contacts: [],
    scope:
      'Source and exact board mass only: one genuinely glued ring/frame, independent sun/carrier angles and each independently spinning planet on its actual carrier hole/pin. Six floating-base coordinates remain free. Virtual manual input measures the chosen shaft speed relative to the common frame; its explicitly requested frame/external-world reaction does not manufacture a motor or lock the nested sun bearing to the carrier. Ideal centred rigid bearings, cured glue and declared uniform density are uncalibrated assumptions. Ready is not loaded dynamics or production acceptance.',
    materialProofScope:
      'The original ideal-working-domain report does not certify arbitrary independent sun/carrier/planet trajectories. Actual moving contacts, each accepted whole-material/ground interval, forces, energy and loaded cycle remain to be solved.',
  };
  const cancelled = () => Boolean(options?.signal?.aborted || options?.cancelled?.());
  try {
    if (!options || !['frame', 'external-world'].includes(options.driveReaction)) {
      fail('PLANETARY_PHYSICAL_REACTION_REQUIRED', 'Declare the actual virtual hand-drive reaction.');
    }
    if (cancelled()) {
      fail('PLANETARY_PHYSICAL_CANCELLED', 'Source preparation cancelled.');
    }
    if (!Number.isFinite(density) || density <= 0) {
      fail('PLANETARY_PHYSICAL_DENSITY_INVALID', 'Density must be finite and positive.');
    }
    const data = project.mechanics;
    const m = data?.mechanisms.find((item) => item.id === mechanismId);
    if (!data?.g2 || !m) {
      fail('PLANETARY_PHYSICAL_SOURCE_MISSING', 'Original mechanism is absent.');
    }
    if (
      m.planetaryIds?.length !== 1 ||
      m.internalGearIds?.length !== 1 ||
      m.meshIds.length ||
      m.sliderCrankIds.length ||
      G2_MEMBER_FIELDS.some(
        (field) => !['planetaryIds', 'internalGearIds'].includes(field) && (m[field]?.length ?? 0) > 0,
      )
    ) {
      fail(
        'PLANETARY_PHYSICAL_TOPOLOGY_UNSUPPORTED',
        'This compiler requires one original fixed-ring planetary with all its actual members.',
      );
    }
    const planetary = data.g2.planetaries.find((p) => p.id === m.planetaryIds![0]);
    const ring = data.g2.internalGears.find((g) => g.id === m.internalGearIds![0]);
    if (
      !planetary ||
      !ring ||
      planetary.ringGearId !== ring.id ||
      planetary.fixedMember !== 'ring' ||
      !ring.fixedBodyId ||
      ring.shaftId ||
      !['sun', 'carrier'].includes(planetary.inputMember)
    ) {
      fail(
        'PLANETARY_PHYSICAL_FIXED_MEMBER_UNSUPPORTED',
        'A real glued fixed ring and independently driven sun or carrier are required.',
      );
    }
    if (!planetary.carrierShaftId || !planetary.carrierAxisJointId || !planetary.planets.length) {
      fail(
        'PLANETARY_PHYSICAL_CARRIER_MISSING',
        'Carrier needs its actual supported shaft and real planets.',
      );
    }
    for (const [key, value] of Object.entries(m)) {
      if (key.endsWith('Ids') && Array.isArray(value)) {
        unique(value, key);
      }
    }
    unique(
      project.parts.map((p) => p.id),
      'World boards',
    );
    unique(
      data.bodies.map((b) => b.id),
      'Bodies',
    );
    unique(
      planetary.planets.map((p) => p.gearId),
      'Planets',
    );
    const partById = new Map(project.parts.map((p) => [p.id, p]));
    const bodyById = new Map(data.bodies.map((b) => [b.id, b]));
    const bodies = m.bodyIds.map(
      (id) => bodyById.get(id) ?? fail('PLANETARY_PHYSICAL_BODY_MISSING', 'Body absent: ' + id),
    );
    result.sourcePartIds = bodies.flatMap((b) => b.partIds);
    unique(result.sourcePartIds, 'Actual mass ownership');
    if (
      result.sourcePartIds.length !== project.parts.length ||
      project.parts.some((p) => !result.sourcePartIds.includes(p.id))
    ) {
      fail(
        'PLANETARY_PHYSICAL_WORLD_UNSUPPORTED',
        'Every product board must be represented, including the fixed ring and pins.',
      );
    }
    for (const body of bodies) {
      unique(body.partIds, 'Body boards');
      if (!body.partIds.length || !body.partIds.includes(body.referencePartId)) {
        fail('PLANETARY_PHYSICAL_BODY_INVALID', 'Body reference is not a real member.');
      }
    }
    for (const id of result.sourcePartIds) {
      const p = partById.get(id);
      if (!p) {
        fail('PLANETARY_PHYSICAL_STOCK_MISSING', 'Actual board is missing: ' + id);
      }
      const stockIssue = actualBoardStockIssue(project, p);
      if (stockIssue) {
        fail('PLANETARY_PHYSICAL_STOCK_MISSING', stockIssue);
      }
    }
    const joints = m.motionJointIds.map(
      (id) =>
        data.motionJoints.find((j) => j.id === id) ??
        fail('PLANETARY_PHYSICAL_JOINT_MISSING', 'Missing source joint.'),
    );
    if (m.frameBodyIds.length !== 1 || !m.bodyIds.includes(m.frameBodyIds[0])) {
      fail('PLANETARY_PHYSICAL_FRAME_UNSUPPORTED', 'One actual common frame root is required.');
    }
    const frameIds = new Set(m.frameBodyIds);
    let changed = true;
    while (changed) {
      changed = false;
      for (const j of joints) {
        if (j.type === 'fixed' && frameIds.has(j.bodyAId) !== frameIds.has(j.bodyBId)) {
          if (
            !j.sourceJointIds.length ||
            j.sourceJointIds.some((id) => !project.joints.some((s) => s.id === id && s.type === 'glue'))
          ) {
            fail('PLANETARY_PHYSICAL_GLUE_MISSING', 'Frame coupling lacks actual glue.');
          }
          frameIds.add(frameIds.has(j.bodyAId) ? j.bodyBId : j.bodyAId);
          changed = true;
        }
      }
    }
    if (!frameIds.has(ring.fixedBodyId) || !bodyById.get(ring.fixedBodyId)?.partIds.includes(ring.partId)) {
      fail('PLANETARY_PHYSICAL_RING_NOT_FIXED', 'Named fixed ring lacks a real common-frame material path.');
    }
    const sun = data.gears.find((g) => g.id === planetary.sunGearId);
    const sunShaft = data.shafts.find((s) => s.id === sun?.shaftId);
    const carrier = data.shafts.find((s) => s.id === planetary.carrierShaftId);
    if (
      !sun ||
      !sunShaft ||
      !carrier ||
      carrier.bodyId !== planetary.carrierBodyId ||
      !m.shaftIds.includes(sunShaft.id) ||
      !m.shaftIds.includes(carrier.id)
    ) {
      fail('PLANETARY_PHYSICAL_AXIS_MISSING', 'Sun and carrier require their genuine shaft references.');
    }
    const planets = planetary.planets.map((p) => {
      const gear = data.gears.find((g) => g.id === p.gearId);
      const shaft = data.shafts.find((s) => s.id === p.shaftId);
      const joint = joints.find((j) => j.id === p.carrierJointId);
      if (
        !gear ||
        !shaft ||
        gear.shaftId !== shaft.id ||
        !joint ||
        joint.type !== 'revolute' ||
        joint.bodyAId !== carrier.bodyId ||
        joint.bodyBId !== shaft.bodyId ||
        !m.shaftIds.includes(shaft.id)
      ) {
        fail(
          'PLANETARY_PHYSICAL_PLANET_PIN_MISSING',
          'Each planet needs its original supported carrier pin.',
        );
      }
      if (
        !bodyById.get(carrier.bodyId)?.partIds.includes(p.carrierSupportPartId) ||
        !partById.get(p.carrierSupportPartId)?.holes[p.carrierHoleIndex]?.length ||
        !joint.bearingSeats.some(
          (s) => s.supportPartId === p.carrierSupportPartId && s.holeIndex === p.carrierHoleIndex,
        )
      ) {
        fail('PLANETARY_PHYSICAL_CARRIER_HOLE_MISSING', 'Orbit alone is not a carrier hole or bearing.');
      }
      return { record: p, gear, shaft, joint };
    });
    const moving = [sunShaft.bodyId, carrier.bodyId, ...planets.map((p) => p.shaft.bodyId)];
    unique(moving, 'Independent moving bodies');
    if (
      moving.some((id) => frameIds.has(id) || !m.bodyIds.includes(id)) ||
      bodies.some((b) => !frameIds.has(b.id) && !moving.includes(b.id))
    ) {
      fail(
        'PLANETARY_PHYSICAL_MASS_TOPOLOGY_UNSUPPORTED',
        'Unassigned, fixed-moving or extra bodies cannot be omitted.',
      );
    }
    if (
      m.gearIds.length !== 1 + planets.length ||
      [sun.id, ...planets.map((p) => p.gear.id)].some((id) => !m.gearIds.includes(id)) ||
      m.shaftIds.length !== 2 + planets.length
    ) {
      fail(
        'PLANETARY_PHYSICAL_EXTRA_MEMBERS_UNSUPPORTED',
        'Every selected gear/shaft must have exactly one actual role.',
      );
    }
    const carrierJoint = joints.find((j) => j.id === planetary.carrierAxisJointId);
    const sunJoint = joints.find((j) => j.type === 'revolute' && j.bodyBId === sunShaft.bodyId);
    if (
      !carrierJoint ||
      carrierJoint.type !== 'revolute' ||
      !frameIds.has(carrierJoint.bodyAId) ||
      carrierJoint.bodyBId !== carrier.bodyId ||
      !sunJoint ||
      sunJoint.type !== 'revolute' ||
      ![carrier.bodyId, ...frameIds].includes(sunJoint.bodyAId)
    ) {
      fail('PLANETARY_PHYSICAL_SUPPORT_UNSUPPORTED', 'Actual sun/carrier support chain is not compiled.');
    }
    const bearings: RevoluteMotionJoint[] = [sunJoint, carrierJoint, ...planets.map((p) => p.joint)];
    if (
      joints.filter((j) => j.type !== 'fixed').length !== bearings.length ||
      joints.some((j) => j.type === 'fixed' && (!frameIds.has(j.bodyAId) || !frameIds.has(j.bodyBId)))
    ) {
      fail(
        'PLANETARY_PHYSICAL_CONSTRAINT_UNSUPPORTED',
        'Additional or false rigid constraints are not compiled.',
      );
    }
    for (const j of bearings) {
      if (
        j.limitsRad !== null ||
        !j.bearingSeats.length ||
        !j.axialStops.length ||
        j.bearingSeats.some(
          (s) =>
            !partById.get(s.supportPartId)?.holes[s.holeIndex]?.length ||
            !s.journalPartIds.length ||
            s.journalPartIds.some((id) => !partById.has(id)),
        )
      ) {
        fail(
          'PLANETARY_PHYSICAL_BEARING_MISSING',
          'Actual pin holes, journals and axial stops must exist and allow complete rotation.',
        );
      }
    }
    const input = planetary.inputMember === 'sun' ? sunShaft : carrier;
    const inputJoint = planetary.inputMember === 'sun' ? sunJoint : carrierJoint;
    const drives = m.driveIds.map((id) => data.drives.find((d) => d.id === id));
    if (
      drives.length !== 1 ||
      !drives[0] ||
      drives[0].shaftId !== input.id ||
      drives[0].jointId !== inputJoint.id ||
      !Number.isFinite(drives[0].torqueLimitNmm) ||
      drives[0].torqueLimitNmm <= 0 ||
      !Number.isFinite(drives[0].angularVelocityRadPerSec)
    ) {
      fail('PLANETARY_PHYSICAL_DRIVE_UNSUPPORTED', 'One finite torque-limited actual input is required.');
    }
    const construction = options.construction ?? (await inspectG2Construction(project, mechanismId, options));
    result.construction = construction;
    if (!isG2ConstructionCurrent(project, construction) || construction.mechanismId !== mechanismId) {
      result.status = construction.status === 'failed' ? 'failed' : 'incomplete';
      result.code = 'PLANETARY_PHYSICAL_CONSTRUCTION_UNVERIFIED';
      result.reason =
        'Original full board/stock/glue/hole/guide source certificate is missing, stale or incomplete.';
      return result;
    }
    const evidence = (check: string, id: string) =>
      construction.evidence.some((e) => e.check === check && e.entityId === id && e.status === 'passed');
    if (
      bodies.some((b) => !evidence('body-glue', b.id)) ||
      joints.some((j) => !evidence('motion-joint', j.id)) ||
      !evidence('planetary', planetary.id)
    ) {
      fail(
        'PLANETARY_PHYSICAL_SOURCE_UNVERIFIED',
        'All real material connections and planetary references require source evidence.',
      );
    }
    const frame = getShaftWorldFrame(project, carrier);
    const z = new THREE.Vector3(...frame.axisUnit);
    const x = new THREE.Vector3(...frame.zeroDirectionUnit);
    const y = z.clone().cross(x);
    const rotation = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    const inverse = rotation.clone().invert();
    const point = (p: Vec3) =>
      new THREE.Vector3(...p)
        .sub(new THREE.Vector3(...frame.originMm))
        .applyQuaternion(inverse)
        .toArray() as Vec3;
    const common = (p: Part): Part => {
      const e = new THREE.Euler().setFromQuaternion(inverse.clone().multiply(partQuaternion(p)));
      return {
        ...structuredClone(p),
        position: point(p.position),
        rotation: [e.x, e.y, e.z].map(THREE.MathUtils.radToDeg) as Vec3,
      };
    };
    const fixedParts = bodies
      .filter((b) => frameIds.has(b.id))
      .flatMap((b) => b.partIds.map((id) => common(partById.get(id)!)));
    const origin = spatialBoardMass(fixedParts, density).centerMm;
    const shift = (p: Part): Part => ({ ...p, position: sub(p.position, origin) });
    const axis = (shaft: typeof carrier) => {
      const w = getShaftWorldFrame(project, shaft);
      const n = new THREE.Vector3(...w.axisUnit).applyQuaternion(inverse);
      if (Math.hypot(n.x, n.y) > 1e-10 || n.z < 1 - 1e-10) {
        fail(
          'PLANETARY_PHYSICAL_AXIS_UNSUPPORTED',
          'All selected board axes must align with the explicit carrier plane.',
        );
      }
      return sub(point(w.originMm), origin);
    };
    const carrierAxis = axis(carrier);
    const sunAxis = axis(sunShaft);
    if (Math.hypot(carrierAxis[0] - sunAxis[0], carrierAxis[1] - sunAxis[1]) > 1e-8) {
      fail('PLANETARY_PHYSICAL_CENTRES_INVALID', 'Actual sun and carrier axes are not coaxial.');
    }
    result.frameBodyId = m.frameBodyIds[0];
    result.frameBodyIds = [...frameIds];
    result.baseRotationWorld = rotation.toArray() as UnitQuaternion;
    result.basePositionWorldMm = new THREE.Vector3(...origin)
      .applyQuaternion(rotation)
      .add(new THREE.Vector3(...frame.originMm))
      .toArray() as Vec3;
    const units = Array<'rad'>(2 + planets.length).fill('rad');
    const rot = (coordinate: number, axisFrameMm: Vec3): BoardMotionOperation => ({
      kind: 'rotate-z',
      coordinate,
      axisFrameMm,
      direction: 1,
    });
    result.coordinates = [
      {
        index: 0,
        kind: 'sun-angle',
        unit: 'rad',
        bodyId: sunShaft.bodyId,
        sourceJointId: sunJoint.id,
        referenceBodyId: result.frameBodyId,
      },
      {
        index: 1,
        kind: 'carrier-angle',
        unit: 'rad',
        bodyId: carrier.bodyId,
        sourceJointId: carrierJoint.id,
        referenceBodyId: result.frameBodyId,
      },
      ...planets.map((p, i) => ({
        index: i + 2,
        kind: 'planet-relative-angle' as const,
        unit: 'rad' as const,
        bodyId: p.shaft.bodyId,
        sourceJointId: p.joint.id,
        referenceBodyId: carrier.bodyId,
      })),
    ];
    const group = (
      id: string,
      role: PlanetaryPhysicalPreparation['rigidBodies'][number]['role'],
      parts: Part[],
      operations: BoardMotionOperation[],
    ) => ({ id, role, parts, motion: compileBoardMotionBody(id, parts, units, operations, density) });
    const movingParts = (id: string) =>
      bodyById.get(id)!.partIds.map((id) => shift(common(partById.get(id)!)));
    result.rigidBodies = [
      group(result.frameBodyId, 'frame', fixedParts.map(shift), []),
      group(sunShaft.bodyId, 'sun', movingParts(sunShaft.bodyId), [rot(0, sunAxis)]),
      group(carrier.bodyId, 'carrier', movingParts(carrier.bodyId), [rot(1, carrierAxis)]),
      ...planets.map((p, i) =>
        group(p.shaft.bodyId, 'planet', movingParts(p.shaft.bodyId), [
          rot(i + 2, axis(p.shaft)),
          rot(1, carrierAxis),
        ]),
      ),
    ];
    const massIds = result.rigidBodies.flatMap((b) => b.motion.mass.partIds);
    unique(massIds, 'Compiled board mass');
    if (
      massIds.length !== result.sourcePartIds.length ||
      massIds.some((id) => !result.sourcePartIds.includes(id))
    ) {
      fail('PLANETARY_PHYSICAL_MASS_INCOMPLETE', 'Every board must contribute exactly once.');
    }
    result.independentCoordinateCount = units.length;
    result.motor = {
      coordinateIndex: planetary.inputMember === 'sun' ? 0 : 1,
      bodyId: input.bodyId,
      shaftId: input.id,
      sourceJointId: inputJoint.id,
      targetAngularVelocityRadPerSec: drives[0].angularVelocityRadPerSec,
      torqueLimitNmm: drives[0].torqueLimitNmm,
      velocityGainPerSec: getDriveVelocityGainPerSec(drives[0]),
      speedReference: 'common-frame-input-shaft',
      reaction: options.driveReaction,
    };
    result.contacts = planets.map((p) => ({
      planetGearId: p.gear.id,
      planetPartId: p.gear.partId,
      sunPartId: sun.partId,
      ringPartId: ring.partId,
      carrierSupportPartId: p.record.carrierSupportPartId,
      carrierHoleIndex: p.record.carrierHoleIndex,
    }));
    const actual = result.rigidBodies;
    result.evaluateBodies = (q) => actual.map((body) => evaluateBoardMotionBody(body.motion, q));
    assembleBoardCoordinateMass(
      result.evaluateBodies(Array(units.length).fill(0)),
      result.baseRotationWorld,
      Array(6 + units.length).fill(0),
    );
    if (
      cancelled() ||
      !isG2ConstructionCurrent(project, construction) ||
      (project.physics?.densityKgM3 ?? 700) !== density
    ) {
      fail('PLANETARY_PHYSICAL_SOURCE_STALE', 'Original source changed or preparation was cancelled.');
    }
    result.sourceDigest = construction.sourceDigest;
    result.status = 'ready';
    capabilities.set(result, { construction, density });
    for (const value of [
      result.sourcePartIds,
      result.frameBodyIds,
      result.basePositionWorldMm,
      result.baseRotationWorld,
      result.rigidBodies,
      result.coordinates,
      result.motor,
      result.contacts,
    ]) {
      freeze(value);
    }
    return Object.freeze(result);
  } catch (error) {
    const e = error as { code?: string; message?: string };
    result.code = e.code ?? 'PLANETARY_PHYSICAL_EXCEPTION';
    result.reason = e.message ?? String(error);
    result.status = /UNSUPPORTED|UNVERIFIED|STALE|CANCELLED|EXCEPTION/.test(result.code)
      ? 'incomplete'
      : 'failed';
    result.evaluateBodies = undefined;
    return result;
  }
}
export function isPlanetaryPhysicalPreparationCurrent(
  project: Project,
  prepared: PlanetaryPhysicalPreparation,
) {
  const cap = capabilities.get(prepared);
  return Boolean(
    cap &&
    prepared.status === 'ready' &&
    prepared.physicalPassed === false &&
    prepared.construction === cap.construction &&
    prepared.sourceDigest === cap.construction.sourceDigest &&
    (project.physics?.densityKgM3 ?? 700) === cap.density &&
    isG2ConstructionCurrent(project, cap.construction),
  );
}
