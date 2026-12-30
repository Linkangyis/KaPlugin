import * as THREE from 'three';
import { EditorError, type Part, type Project, type Vec2, type Vec3 } from '../core/types';
import { partQuaternion } from '../core/geometry';
import { inspectG2Construction, isG2ConstructionCurrent, type G2ConstructionReport } from './g2-construction';
import { getShaftWorldFrame } from './inspection';
import type { MechanismConstructionOptions } from './inspection-types';
import type { BoardBody, RevoluteMotionJoint } from './model';
import { getDriveVelocityGainPerSec } from './model';
import { actualBoardStockIssue } from './actual-board-stock';
import type { PlanarMotorInput, PlanarRotorInput } from './planar-contact';
import { inspectFixedAxisFrameEnvelopes, type FrameEnvelopeReport } from './rotation-envelope';
import {
  assembleFloatingMass,
  spatialBoardMass,
  type FloatingBodyKinematics,
  type FloatingDriveReaction,
  type SpatialBoardMass,
  type SpatialTensor,
  type UnitQuaternion,
} from './floating-base-physics';

export interface G2PhysicalPreparationOptions extends MechanismConstructionOptions {
  driveReaction: FloatingDriveReaction;
  /** Only an internally issued, fresh original-project certificate is trusted. */
  construction?: G2ConstructionReport;
}
export interface G2PhysicalPreparation {
  projectId: string;
  revision: number;
  mechanismId: string;
  status: 'ready' | 'failed' | 'incomplete';
  reason?: string;
  code?: string;
  construction?: G2ConstructionReport;
  sourceDigest?: string;
  kind: 'parallel-axis-internal-gear';
  physicalPassed: false;
  driveReaction: FloatingDriveReaction;
  declaredDensityKgM3: number;
  basePositionWorldMm: Vec3;
  baseRotationWorld: UnitQuaternion;
  /** The named frame root plus only bodies reached through proved real glue. */
  frameBodyId: string | null;
  frameBodyIds: string[];
  frameParts: Part[];
  rotors: PlanarRotorInput[];
  motor: PlanarMotorInput | null;
  coordinates: { index: number; bodyId: string; shaftIds: string[]; bearingJointIds: string[] }[];
  sourcePartIds: string[];
  unsupportedBodyIds: string[];
  internalContacts: {
    meshId: string;
    pinionPartId: string;
    internalPartId: string;
    pinionRotorId: string;
    internalRotorId: string;
  }[];
  frameEnvelopeEvidence?: FrameEnvelopeReport;
  evaluateBodies?: (angleDeltaRad: readonly number[]) => FloatingBodyKinematics[];
  scope: string;
}

const capabilities = new WeakMap<
  G2PhysicalPreparation,
  { construction: G2ConstructionReport; density: number }
>();
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const frozen = <T>(value: T): T => {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) {
      frozen(child);
    }
    Object.freeze(value);
  }
  return value;
};
const unique = (ids: readonly string[], label: string) => {
  if (ids.some((id) => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length) {
    throw new EditorError('G2_PHYSICAL_DUPLICATE_MEMBERS', label + ' must contain unique actual IDs.');
  }
};
function fail(code: string, message: string): never {
  throw new EditorError(code, message);
}
function rotateTensor(r: SpatialTensor, a: SpatialTensor): SpatialTensor {
  return r.map((row) =>
    r.map((other) =>
      row.reduce(
        (sum, value, i) => sum + value * a[i].reduce((inner, entry, j) => inner + entry * other[j], 0),
        0,
      ),
    ),
  );
}

/** Source compiler only. Two independently movable rotors are derived from real
 * board bearings; neither teeth counts nor ideal runtime ratios enter their q,
 * mass, Jacobians or velocities. The six frame DOFs are never grounded here.
 * Other G2 topologies must gain their real constraint/contact implementation
 * before becoming ready. No kinematic certificate is a physical pass. */
export async function prepareG2PhysicalMechanism(
  project: Project,
  mechanismId: string,
  options: G2PhysicalPreparationOptions,
): Promise<G2PhysicalPreparation> {
  const density = project.physics?.densityKgM3 ?? 700;
  const result: G2PhysicalPreparation = {
    projectId: project.id,
    revision: project.revision,
    mechanismId,
    status: 'incomplete',
    kind: 'parallel-axis-internal-gear',
    physicalPassed: false,
    driveReaction: options?.driveReaction,
    declaredDensityKgM3: density,
    basePositionWorldMm: [0, 0, 0],
    baseRotationWorld: [0, 0, 0, 1],
    frameBodyId: null,
    frameBodyIds: [],
    frameParts: [],
    rotors: [],
    motor: null,
    coordinates: [],
    sourcePartIds: [],
    unsupportedBodyIds: [],
    internalContacts: [],
    scope:
      'Source-certified real board mass and bearings for two independent parallel-axis internal-gear rotors on one actually glued, free 6DOF frame. Uniform declared density and ideal rigid cured glue/bearings are assumptions. Ready proves compilation only; it does not prove contact dynamics, ground stability, friction, load capacity or production/physical success.',
  };
  const cancelled = () => Boolean(options?.signal?.aborted || options?.cancelled?.());
  try {
    if (!options || !['frame', 'external-world'].includes(options.driveReaction)) {
      fail(
        'G2_PHYSICAL_DRIVE_REACTION_REQUIRED',
        'Declare whether the actual input torque reacts on the frame or on the external world.',
      );
    }
    if (cancelled()) {
      fail('G2_PHYSICAL_CANCELLED', 'Source compilation was cancelled.');
    }
    if (!Number.isFinite(density) || density <= 0) {
      fail(
        'G2_PHYSICAL_DENSITY_INVALID',
        'Actual board mass needs an explicit positive finite uniform density.',
      );
    }
    const data = project.mechanics;
    const mechanism = data?.mechanisms.find((item) => item.id === mechanismId);
    if (!data?.g2 || !mechanism) {
      fail('G2_PHYSICAL_SOURCE_MISSING', 'The requested original G2 mechanism does not exist.');
    }
    unique(
      project.parts.map((part) => part.id),
      'World boards',
    );
    unique(
      data.bodies.map((body) => body.id),
      'Bodies',
    );
    for (const [name, values] of Object.entries(mechanism)) {
      if (name.endsWith('Ids') && Array.isArray(values)) {
        unique(values, name);
      }
    }
    const bodyById = new Map(data.bodies.map((body) => [body.id, body]));
    const partById = new Map(project.parts.map((part) => [part.id, part]));
    const bodies = mechanism.bodyIds.map(
      (id) => bodyById.get(id) ?? fail('G2_PHYSICAL_BODY_MISSING', 'Selected body is absent: ' + id),
    );
    for (const body of bodies) {
      unique(body.partIds, 'Body boards');
      unique(body.fixedSourceJointIds, 'Body glue');
      if (!body.partIds.length || !body.partIds.includes(body.referencePartId)) {
        fail('G2_PHYSICAL_BODY_INVALID', 'An actual rigid body needs its real reference board and members.');
      }
    }
    const partIds = bodies.flatMap((body) => body.partIds);
    unique(partIds, 'All moving/frame board ownership');
    result.sourcePartIds = [...partIds];
    for (const id of partIds) {
      const part = partById.get(id);
      if (!part) {
        fail('G2_PHYSICAL_PART_MISSING', 'Actual board omitted from the source: ' + id);
      }
      const stockIssue = actualBoardStockIssue(project, part);
      if (stockIssue) {
        fail('G2_PHYSICAL_STOCK_MISSING', stockIssue);
      }
    }
    if (partIds.length !== project.parts.length) {
      fail(
        'G2_PHYSICAL_WORLD_UNSUPPORTED',
        'The physical compiler cannot silently omit unselected world boards; place every physical board in the supported mechanism.',
      );
    }
    const m = mechanism;
    if (
      (m.internalMeshIds?.length ?? 0) !== 1 ||
      (m.internalGearIds?.length ?? 0) !== 1 ||
      m.gearIds.length !== 1 ||
      m.meshIds.length ||
      m.sliderCrankIds.length ||
      [
        'rackIds',
        'rackMeshIds',
        'planetaryIds',
        'camIds',
        'camFollowerIds',
        'fourBarIds',
        'fixedGearBindingIds',
      ].some((field) => ((m as unknown as Record<string, unknown[]>)[field] ?? []).length)
    ) {
      fail(
        'G2_PHYSICAL_TOPOLOGY_UNSUPPORTED',
        'This compiler requires one actual rotating internal ring and one pinion; other topology needs its own physical coordinates and contacts.',
      );
    }
    const internal = data.g2.internalGears.find((gear) => gear.id === m.internalGearIds![0]);
    const pinion = data.gears.find((gear) => gear.id === m.gearIds[0]);
    const mesh = data.g2.internalMeshes.find((mesh) => mesh.id === m.internalMeshIds![0]);
    if (
      !internal?.shaftId ||
      internal.fixedBodyId ||
      !pinion?.shaftId ||
      !mesh ||
      mesh.internalGearId !== internal.id ||
      mesh.pinionGearId !== pinion.id
    ) {
      fail(
        'G2_PHYSICAL_TOPOLOGY_UNSUPPORTED',
        'Both actual gears must belong to their independently supported rotating shafts. A fixed ring cannot be given a phantom rotor coordinate.',
      );
    }
    if (m.frameBodyIds.length !== 1 || !m.bodyIds.includes(m.frameBodyIds[0])) {
      fail(
        'G2_PHYSICAL_FRAME_UNSUPPORTED',
        'One explicit frame root and actual glue paths to all support bodies are required.',
      );
    }
    const joints = m.motionJointIds.map(
      (id) =>
        data.motionJoints.find((joint) => joint.id === id) ??
        fail('G2_PHYSICAL_JOINT_MISSING', 'Actual motion joint is absent: ' + id),
    );
    const frameIds = new Set([m.frameBodyIds[0]]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const joint of joints) {
        if (joint.type === 'fixed' && frameIds.has(joint.bodyAId) !== frameIds.has(joint.bodyBId)) {
          if (
            !joint.sourceJointIds.length ||
            joint.sourceJointIds.some(
              (id) => !project.joints.some((source) => source.id === id && source.type === 'glue'),
            )
          ) {
            fail(
              'G2_PHYSICAL_FRAME_GLUE_MISSING',
              'A fixed frame connection needs its actual board glue sources.',
            );
          }
          const next = frameIds.has(joint.bodyAId) ? joint.bodyBId : joint.bodyAId;
          if (!m.bodyIds.includes(next)) {
            fail(
              'G2_PHYSICAL_FRAME_MEMBER_MISSING',
              'The actual glued support is outside selected body membership.',
            );
          }
          frameIds.add(next);
          changed = true;
        }
      }
    }
    const shafts = m.shaftIds.map(
      (id) =>
        data.shafts.find((shaft) => shaft.id === id) ??
        fail('G2_PHYSICAL_SHAFT_MISSING', 'Actual shaft is absent: ' + id),
    );
    if (
      shafts.length !== 2 ||
      ![internal.shaftId, pinion.shaftId].every((id) => shafts.some((shaft) => shaft.id === id))
    ) {
      fail('G2_PHYSICAL_SHAFT_UNSUPPORTED', 'The internal pair needs exactly its two real bearing axes.');
    }
    unique(
      shafts.map((shaft) => shaft.bodyId),
      'Independent rotor body IDs',
    );
    const rotorIds = new Set(shafts.map((shaft) => shaft.bodyId));
    if ([...rotorIds].some((id) => frameIds.has(id))) {
      fail(
        'G2_PHYSICAL_ROTOR_FIXED',
        'A driven rotor has an actual fixed path to the frame and cannot remain an independent coordinate.',
      );
    }
    result.unsupportedBodyIds = bodies
      .filter((body) => !frameIds.has(body.id) && !rotorIds.has(body.id))
      .map((body) => body.id);
    if (result.unsupportedBodyIds.length) {
      fail(
        'G2_PHYSICAL_FRAME_DISCONNECTED',
        'Real bodies have no supported independent coordinate or actual glue path to the frame: ' +
          result.unsupportedBodyIds.join(', '),
      );
    }
    for (const joint of joints) {
      if (joint.type === 'fixed' && (!frameIds.has(joint.bodyAId) || !frameIds.has(joint.bodyBId))) {
        fail(
          'G2_PHYSICAL_FIXED_COUPLING_UNSUPPORTED',
          'A non-frame rigid coupling requires an explicitly compiled shared rotor coordinate.',
        );
      }
    }
    const bearingByBody = new Map<string, RevoluteMotionJoint[]>();
    for (const joint of joints) {
      if (joint.type !== 'fixed') {
        if (
          joint.type !== 'revolute' ||
          !frameIds.has(joint.bodyAId) ||
          !rotorIds.has(joint.bodyBId) ||
          joint.limitsRad !== null
        ) {
          fail(
            'G2_PHYSICAL_BEARING_UNSUPPORTED',
            'Every moving body must use a true unrestricted shaft bearing on the proved frame; nested, sliding or stopped joints need additional physical constraints.',
          );
        }
        if (
          !joint.bearingSeats.length ||
          joint.bearingSeats.some(
            (seat) =>
              !partById.get(seat.supportPartId)?.holes[seat.holeIndex]?.length ||
              !seat.journalPartIds.length ||
              seat.journalPartIds.some((id) => !partById.has(id)),
          )
        ) {
          fail(
            'G2_PHYSICAL_BEARING_MATERIAL_MISSING',
            'An actual bearing support hole or board journal is missing.',
          );
        }
        bearingByBody.set(joint.bodyBId, [...(bearingByBody.get(joint.bodyBId) ?? []), joint]);
      }
    }
    if (
      shafts.some(
        (shaft) =>
          !bearingByBody.has(shaft.bodyId) ||
          !shaft.journalPartIds.length ||
          shaft.journalPartIds.some((id) => !partById.has(id)),
      )
    ) {
      fail(
        'G2_PHYSICAL_BEARING_MISSING',
        'Every real shaft requires its actual material journals and verified bearing seats.',
      );
    }
    const drives = m.driveIds.map(
      (id) =>
        data.drives.find((drive) => drive.id === id) ??
        fail('G2_PHYSICAL_DRIVE_MISSING', 'Actual drive is absent.'),
    );
    if (
      drives.length !== 1 ||
      !shafts.some((shaft) => shaft.id === drives[0].shaftId) ||
      !Number.isFinite(drives[0].torqueLimitNmm) ||
      drives[0].torqueLimitNmm <= 0 ||
      !Number.isFinite(drives[0].angularVelocityRadPerSec)
    ) {
      fail('G2_PHYSICAL_DRIVE_UNSUPPORTED', 'One finite torque-limited actual input is required.');
    }
    const construction = options.construction ?? (await inspectG2Construction(project, mechanismId, options));
    result.construction = construction;
    if (!isG2ConstructionCurrent(project, construction) || construction.mechanismId !== mechanismId) {
      result.status = construction.status === 'failed' ? 'failed' : 'incomplete';
      result.code = 'G2_PHYSICAL_CONSTRUCTION_UNVERIFIED';
      result.reason =
        'The exact original board/stock/bearing/glue/full-world construction certificate is missing, stale, copied or failed.';
      return result;
    }
    if (cancelled()) {
      fail('G2_PHYSICAL_CANCELLED', 'Source compilation was cancelled.');
    }
    if ((project.physics?.densityKgM3 ?? 700) !== density) {
      fail('G2_PHYSICAL_SOURCE_STALE', 'Declared mass density changed during source certification.');
    }
    const evidence = (check: string, id: string) =>
      construction.evidence.find(
        (row) => row.check === check && row.entityId === id && row.status === 'passed',
      );
    for (const body of bodies) {
      if (!evidence('body-glue', body.id)) {
        fail(
          'G2_PHYSICAL_RIGIDITY_UNVERIFIED',
          'Actual board glue for body has no original construction proof: ' + body.id,
        );
      }
    }
    for (const joint of joints) {
      if (!evidence('motion-joint', joint.id)) {
        fail(
          'G2_PHYSICAL_CONSTRAINT_UNVERIFIED',
          'An actual frame/bearing constraint has no original source proof: ' + joint.id,
        );
      }
    }
    const basis = getShaftWorldFrame(project, drives[0].shaftId);
    const z = new THREE.Vector3(...basis.axisUnit);
    const x = new THREE.Vector3(...basis.zeroDirectionUnit);
    const y = z.clone().cross(x);
    const rotation = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    const inverse = rotation.clone().invert();
    const worldPoint = (point: Vec3): Vec3 =>
      new THREE.Vector3(...point)
        .sub(new THREE.Vector3(...basis.originMm))
        .applyQuaternion(inverse)
        .toArray() as Vec3;
    const commonPart = (part: Part): Part => {
      const e = new THREE.Euler().setFromQuaternion(inverse.clone().multiply(partQuaternion(part)));
      return {
        ...structuredClone(part),
        position: worldPoint(part.position),
        rotation: [e.x, e.y, e.z].map(THREE.MathUtils.radToDeg) as Vec3,
      };
    };
    const frameBodies = bodies.filter((body) => frameIds.has(body.id));
    const frameParts = frameBodies.flatMap((body) => body.partIds.map((id) => commonPart(partById.get(id)!)));
    const origin = spatialBoardMass(frameParts, density).centerMm;
    const shift = (part: Part): Part => ({ ...part, position: sub(part.position, origin) });
    result.frameBodyId = m.frameBodyIds[0];
    result.frameBodyIds = frameBodies.map((body) => body.id);
    result.frameParts = frameParts.map(shift);
    result.baseRotationWorld = rotation.toArray() as UnitQuaternion;
    result.basePositionWorldMm = new THREE.Vector3(...origin)
      .applyQuaternion(rotation)
      .add(new THREE.Vector3(...basis.originMm))
      .toArray() as Vec3;
    result.rotors = shafts.map((shaft, index) => {
      const axis = getShaftWorldFrame(project, shaft);
      const unit = new THREE.Vector3(...axis.axisUnit);
      if (unit.cross(z).length() > 1e-12 || new THREE.Vector3(...axis.axisUnit).dot(z) < 1 - 1e-12) {
        fail(
          'G2_PHYSICAL_AXIS_UNSUPPORTED',
          'Actual shaft axes must be parallel and same-directed in the supported contact frame.',
        );
      }
      const body = bodyById.get(shaft.bodyId) as BoardBody;
      const parts = body.partIds
        .map((id) => shift(commonPart(partById.get(id)!)))
        .map((part) => {
          const quaternion = partQuaternion(part);
          const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(quaternion);
          if (Math.hypot(normal.x, normal.y) > 1e-12) {
            fail(
              'G2_PHYSICAL_ROTOR_PLANE_UNSUPPORTED',
              'A rotor board is not parallel to the supported true material contact plane.',
            );
          }
          if (normal.z >= 0) {
            return part;
          }
          // A flipped sheet has the SAME actual extruded prism after reflecting
          // local Y and the (symmetric) thickness coordinate. Express only this
          // physics copy in the positive-Z contact plane; preserve the original
          // cut profile, print face, pose and generation stamp in the project.
          const x = new THREE.Vector3(1, 0, 0).applyQuaternion(quaternion);
          const ring = (points: Vec2[]) => points.map(([a, b]): Vec2 => [a, -b]);
          return {
            ...part,
            outline: ring(part.outline),
            holes: part.holes.map(ring),
            rotation: [0, 0, (Math.atan2(x.y, x.x) * 180) / Math.PI] as Vec3,
          };
        });
      const centre = sub(worldPoint(axis.originMm), origin);
      result.coordinates.push({
        index,
        bodyId: body.id,
        shaftIds: [shaft.id],
        bearingJointIds: bearingByBody.get(body.id)!.map((joint) => joint.id),
      });
      return { id: body.id, parts, axisWorldMm: centre.slice(0, 2) as Vec2, densityKgM3: density };
    });
    result.frameEnvelopeEvidence = inspectFixedAxisFrameEnvelopes(result.rotors, result.frameParts);
    if (result.frameEnvelopeEvidence.status !== 'passed') {
      fail(
        'G2_PHYSICAL_FRAME_ENVELOPE_UNVERIFIED',
        'Independent actual rotor-to-frame full-angle material envelopes were not certified.',
      );
    }
    result.motor = {
      rotorId: shafts.find((shaft) => shaft.id === drives[0].shaftId)!.bodyId,
      targetAngularVelocityRadPerSec: drives[0].angularVelocityRadPerSec,
      torqueLimitNmm: drives[0].torqueLimitNmm,
      velocityGainPerSec: getDriveVelocityGainPerSec(drives[0]),
    };
    result.internalContacts = [
      {
        meshId: mesh.id,
        pinionPartId: pinion.partId,
        internalPartId: internal.partId,
        pinionRotorId: shafts.find((shaft) => shaft.id === pinion.shaftId)!.bodyId,
        internalRotorId: shafts.find((shaft) => shaft.id === internal.shaftId)!.bodyId,
      },
    ];
    const frameMass = spatialBoardMass(result.frameParts, density);
    const rotorMass = result.rotors.map((rotor) => spatialBoardMass(rotor.parts, density));
    const count = result.rotors.length;
    const represented = [...frameMass.partIds, ...rotorMass.flatMap((mass) => mass.partIds)];
    unique(represented, 'Physical material mass coverage');
    if (represented.length !== partIds.length || represented.some((id) => !partIds.includes(id))) {
      fail(
        'G2_PHYSICAL_MASS_INCOMPLETE',
        'Every original board must contribute exactly once to the full floating mass.',
      );
    }
    const body = (id: string, mass: SpatialBoardMass): FloatingBodyKinematics => ({
      id,
      partIds: [...mass.partIds],
      massKg: mass.massKg,
      centerFrameMm: [...mass.centerMm],
      rotationDeltaFrame: [0, 0, 0, 1],
      inertiaAtCenterFrameKgMm2: mass.inertiaAtCenterKgMm2.map((row) => [...row]),
      linearJacobianFrameMmPerRad: Array.from({ length: count }, () => [0, 0, 0]),
      angularJacobianFramePerRad: Array.from({ length: count }, () => [0, 0, 0]),
      linearJacobianDerivativeFrameMmPerRad2: Array.from({ length: count }, () =>
        Array.from({ length: count }, () => [0, 0, 0]),
      ),
      angularJacobianDerivativeFramePerRad2: Array.from({ length: count }, () =>
        Array.from({ length: count }, () => [0, 0, 0]),
      ),
    });
    const definitions = result.rotors.map((rotor) => ({
      id: rotor.id,
      axis: [...rotor.axisWorldMm] as Vec2,
    }));
    const frameId = result.frameBodyId;
    result.evaluateBodies = (angles) => {
      if (!Array.isArray(angles) || angles.length !== count || !angles.every(Number.isFinite)) {
        throw new Error('Supply one finite independent angle per actual rotor.');
      }
      const poses = [body(frameId, frameMass)];
      definitions.forEach((rotor, index) => {
        const mass = rotorMass[index];
        const pose = body(rotor.id, mass);
        const c = Math.cos(angles[index]);
        const s = Math.sin(angles[index]);
        const r = [
          [c, -s, 0],
          [s, c, 0],
          [0, 0, 1],
        ];
        const dx = mass.centerMm[0] - rotor.axis[0];
        const dy = mass.centerMm[1] - rotor.axis[1];
        const lever: Vec2 = [c * dx - s * dy, s * dx + c * dy];
        pose.centerFrameMm = [rotor.axis[0] + lever[0], rotor.axis[1] + lever[1], mass.centerMm[2]];
        pose.inertiaAtCenterFrameKgMm2 = rotateTensor(r, mass.inertiaAtCenterKgMm2);
        pose.rotationDeltaFrame = new THREE.Quaternion()
          .setFromAxisAngle(new THREE.Vector3(0, 0, 1), angles[index])
          .toArray() as UnitQuaternion;
        pose.linearJacobianFrameMmPerRad[index] = [-lever[1], lever[0], 0];
        pose.linearJacobianDerivativeFrameMmPerRad2[index][index] = [-lever[0], -lever[1], 0];
        pose.angularJacobianFramePerRad[index] = [0, 0, 1];
        poses.push(pose);
      });
      return poses;
    };
    assembleFloatingMass(result.evaluateBodies([0, 0]), result.baseRotationWorld, Array(8).fill(0));
    if (!isG2ConstructionCurrent(project, construction) || cancelled()) {
      fail(
        'G2_PHYSICAL_SOURCE_STALE',
        'Source changed or compilation was cancelled before final registration.',
      );
    }
    result.sourceDigest = construction.sourceDigest;
    result.status = 'ready';
    capabilities.set(result, { construction, density });
    // Freeze compiler data without mutating the caller's live construction report.
    for (const key of [
      'basePositionWorldMm',
      'baseRotationWorld',
      'frameBodyIds',
      'frameParts',
      'rotors',
      'coordinates',
      'sourcePartIds',
      'unsupportedBodyIds',
      'internalContacts',
      'frameEnvelopeEvidence',
      'motor',
    ] as const) {
      frozen(result[key]);
    }
    return Object.freeze(result);
  } catch (error) {
    const e = error as { code?: string; message?: string };
    result.code = e.code ?? 'G2_PHYSICAL_COMPILE_EXCEPTION';
    result.reason = e.message ?? String(error);
    result.status = /UNSUPPORTED|UNVERIFIED|STALE|CANCELLED|EXCEPTION/.test(result.code)
      ? 'incomplete'
      : 'failed';
    result.evaluateBodies = undefined;
    return result;
  }
}

/** A JSON/caller-fabricated preparation never registers a physical source. */
export function isG2PhysicalPreparationCurrent(
  project: Project,
  preparation: G2PhysicalPreparation,
): boolean {
  const capability = capabilities.get(preparation);
  return Boolean(
    capability &&
    preparation.status === 'ready' &&
    preparation.physicalPassed === false &&
    preparation.construction === capability.construction &&
    preparation.sourceDigest === capability.construction.sourceDigest &&
    (project.physics?.densityKgM3 ?? 700) === capability.density &&
    isG2ConstructionCurrent(project, capability.construction),
  );
}
