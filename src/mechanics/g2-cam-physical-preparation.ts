import * as THREE from 'three';
import { EditorError, type Part, type Project, type Vec3 } from '../core/types';
import { localToWorld, partQuaternion } from '../core/geometry';
import { inspectSolidPair } from '../manufacturing/solid-inspection';
import { G2_MEMBER_FIELDS } from './g2-model';
import { actualBoardStockIssue } from './actual-board-stock';
import { inspectG2Construction, isG2ConstructionCurrent, type G2ConstructionReport } from './g2-construction';
import { getShaftWorldFrame } from './inspection';
import { getDriveVelocityGainPerSec } from './model';
import type { MechanismConstructionOptions } from './inspection-types';
import {
  spatialBoardMass,
  type SpatialBoardMass,
  type FloatingDriveReaction,
  type UnitQuaternion,
} from './floating-base-physics';
import {
  compileBoardMotionBody,
  evaluateBoardMotionBody,
  assembleBoardCoordinateMass,
  type BoardMotionBody,
  type BoardCoordinateKinematics,
  type BoardMotionOperation,
} from './board-motion-chain';

export interface CamPhysicalOptions extends MechanismConstructionOptions {
  driveReaction: FloatingDriveReaction;
  construction?: G2ConstructionReport;
}
/** Values are relative to the actual source pose. No component is derived from another. */
export interface CamPhysicalState {
  camAngleDeltaRad: number;
  followerDisplacementMm: number;
  rollerAngleDeltaRad: number;
}
export type CamBodyRole = 'frame' | 'cam' | 'follower' | 'roller';
export interface CamPhysicalPreparation {
  kind: 'independent-inline-cam-follower';
  projectId: string;
  revision: number;
  mechanismId: string;
  status: 'ready' | 'failed' | 'incomplete';
  code?: string;
  reason?: string;
  physicalPassed: false;
  driveReaction: FloatingDriveReaction;
  declaredDensityKgM3: number;
  construction?: G2ConstructionReport;
  sourceDigest?: string;
  basePositionWorldMm: Vec3;
  baseRotationWorld: UnitQuaternion;
  frameBodyId: string | null;
  sourcePartIds: string[];
  independentCoordinateCount: 3;
  coordinateUnits: readonly ['rad', 'mm', 'rad'];
  rigidBodies: {
    id: string;
    role: CamBodyRole;
    sourceBodyIds: string[];
    parts: Part[];
    mass: SpatialBoardMass;
    motion: BoardMotionBody;
  }[];
  coordinates: {
    index: 0 | 1 | 2;
    unit: 'rad' | 'mm';
    bodyId: string;
    sourceJointId: string;
    shaftId: string | null;
    axisFrameUnit: Vec3;
    limits?: [number, number];
  }[];
  camAxisFrameMm?: Vec3;
  rollerPinFrameMm?: Vec3;
  guideAxisFrameUnit?: Vec3;
  motor?: {
    coordinateIndex: 0;
    shaftId: string;
    bodyId: string;
    targetAngularVelocityRadPerSec: number;
    torqueLimitNmm: number;
    velocityGainPerSec: number;
  };
  contactSource?: {
    camId: string;
    followerId: string;
    camPartId: string;
    rollerPartIds: string[];
    bearingJointId: string;
    guideJointId: string;
    rollerJointId: string;
    guidePartIds: string[];
    directlyGuidedPartIds: string[];
    rollerJournalPartIds: string[];
    previewRollerSpin: 'free' | 'ideal-no-slip';
    physicalRollerCoordinate: 'independent-angle';
    previewRelationUsedForDynamics: false;
    returnSource: 'declared-gravity';
    gravityDirectionWorldUnit: Vec3;
  };
  endStops: {
    side: 'lower' | 'upper';
    sourceGuideJointId: string;
    limitMm: number;
    probeBeyondLimitMm: number;
    actualMaterialPairs: { movingPartId: string; guidePartId: string }[];
  }[];
  evaluateBodies?: (state: CamPhysicalState) => BoardCoordinateKinematics[];
  evaluateTrialBodies?: (state: CamPhysicalState) => {
    physicalPassed: false;
    withinDeclaredTravel: boolean;
    bodies: BoardCoordinateKinematics[];
  };
  certifyCoordinateRange?: (
    from: CamPhysicalState,
    to: CamPhysicalState,
  ) => { status: 'passed'; scope: 'declared-guide-domain-only'; materialPassed: false };
  pointMotionBounds?: (
    bodyId: string,
    pointInitialFrameMm: Vec3,
    from: CamPhysicalState,
    to: CamPhysicalState,
  ) => { normMm: number; firstMm: number; secondMm: number };
  materialProofScope: string;
  scope: string;
}
const capabilities = new WeakMap<
  CamPhysicalPreparation,
  { construction: G2ConstructionReport; density: number }
>();
const units = ['rad', 'mm', 'rad'] as const;
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
function fail(code: string, message: string): never {
  throw new EditorError('CAM_PHYSICAL_' + code, message);
}
function unique(ids: readonly string[], label: string) {
  if (ids.some((id) => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length) {
    fail('DUPLICATE', label + ' must use unique actual IDs.');
  }
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

/** Source/mass preparation only. Bearings and the guide constrain relative
 * placement, while cam contact leaves theta_cam, follower x and theta_roller
 * independent. No ideal lift law, spin relation, contact force or physical pass
 * is inferred from the original preview/construction certificate. */
export async function prepareCamPhysicalMechanism(
  project: Project,
  mechanismId: string,
  options: CamPhysicalOptions,
): Promise<CamPhysicalPreparation> {
  const before = JSON.stringify(project);
  const density = project.physics?.densityKgM3 ?? 700;
  const result: CamPhysicalPreparation = {
    kind: 'independent-inline-cam-follower',
    projectId: project.id,
    revision: project.revision,
    mechanismId,
    status: 'incomplete',
    physicalPassed: false,
    driveReaction: options?.driveReaction,
    declaredDensityKgM3: density,
    basePositionWorldMm: [0, 0, 0],
    baseRotationWorld: [0, 0, 0, 1],
    frameBodyId: null,
    sourcePartIds: [],
    independentCoordinateCount: 3,
    coordinateUnits: units,
    rigidBodies: [],
    coordinates: [],
    endStops: [],
    materialProofScope:
      'The original live G2 certificate proves source boards, stocks, cured glue, bearing holes/collars, guide and its ideal preview working domain. It does not prove arbitrary independent cam/lift/roller states or contact/ground reactions. Accepted coordinate bounds below certify only the real declared guide travel; a loaded boundary-contact backend is still required.',
    scope:
      'Four real board bodies: complete free 6DOF frame, independent cam angle (rad), guided follower displacement (mm), and independent roller angle (rad). The roller rotates about its actual follower-owned pin BEFORE translating with that follower. All original contours, holes, thickness and mass are retained once. Centred rigid bearing/guide placement and cured glue are declared idealizations; contact friction, gravity-return force, material strength and loaded production acceptance are not certified. No spring or extra hardware is created.',
  };
  const cancelled = () => Boolean(options?.signal?.aborted || options?.cancelled?.());
  try {
    if (!options || !['frame', 'external-world'].includes(options.driveReaction)) {
      fail('REACTION_REQUIRED', 'Declare input torque reaction on the frame or external world.');
    }
    if (cancelled()) {
      fail('CANCELLED', 'Cam source compilation cancelled.');
    }
    if (!Number.isFinite(density) || density <= 0) {
      fail('DENSITY_INVALID', 'Board density must be finite and positive.');
    }
    const data = project.mechanics;
    const m = data?.mechanisms.find((item) => item.id === mechanismId);
    if (!data?.g2 || !m) {
      fail('SOURCE_MISSING', 'Original cam mechanism is absent.');
    }
    if (
      m.camIds?.length !== 1 ||
      m.camFollowerIds?.length !== 1 ||
      m.gearIds.length ||
      m.meshIds.length ||
      m.sliderCrankIds.length ||
      G2_MEMBER_FIELDS.some(
        (field) => !['camIds', 'camFollowerIds'].includes(field) && (m[field]?.length ?? 0) > 0,
      )
    ) {
      fail(
        'TOPOLOGY_UNSUPPORTED',
        'Only one verified inline gravity-return cam/follower is supported; other coordinates cannot be omitted.',
      );
    }
    for (const [key, value] of Object.entries(m)) {
      if (key.endsWith('Ids') && Array.isArray(value)) {
        unique(value, key);
      }
    }
    unique(
      project.parts.map((part) => part.id),
      'World Part IDs',
    );
    unique(
      data.bodies.map((body) => body.id),
      'Body IDs',
    );
    unique(
      data.shafts.map((shaft) => shaft.id),
      'Shaft IDs',
    );
    unique(
      data.motionJoints.map((joint) => joint.id),
      'Motion joint IDs',
    );
    const parts = new Map(project.parts.map((part) => [part.id, part]));
    const byBody = new Map(data.bodies.map((body) => [body.id, body]));
    const bodies = m.bodyIds.map((id) => byBody.get(id) ?? fail('BODY_MISSING', 'Missing actual body ' + id));
    for (const body of bodies) {
      unique(body.partIds, 'Body Part ownership');
      unique(body.fixedSourceJointIds, 'Body glue');
      if (!body.partIds.length || !body.partIds.includes(body.referencePartId)) {
        fail('BODY_INVALID', 'Every body needs a real member reference.');
      }
    }
    result.sourcePartIds = bodies.flatMap((body) => body.partIds);
    unique(result.sourcePartIds, 'Whole mass ownership');
    if (
      result.sourcePartIds.length !== project.parts.length ||
      result.sourcePartIds.some((id) => !parts.has(id))
    ) {
      fail('WORLD_UNSUPPORTED', 'Every original world Part must belong to exactly one actual physical body.');
    }
    for (const part of project.parts) {
      const stockIssue = actualBoardStockIssue(project, part, 0);
      if (stockIssue) {
        fail('STOCK_INVALID', stockIssue);
      }
    }
    const cam = data.g2.cams.find((item) => item.id === m.camIds![0]);
    const follower = data.g2.camFollowers?.find((item) => item.id === m.camFollowerIds![0]);
    if (!cam || !follower || follower.camId !== cam.id || !cam.shaftId || cam.fixedBodyId) {
      fail('BINDING_INVALID', 'Cam profile and follower must reference their actual driven board shaft.');
    }
    if (
      follower.closure.type !== 'gravity' ||
      follower.closure.gravityDirectionWorldUnit.some((value, i) => value !== [0, -1, 0][i])
    ) {
      fail(
        'RETURN_UNSUPPORTED',
        'Only explicitly declared actual downward gravity return is supported; no spring or capture track is invented.',
      );
    }
    const shafts = m.shaftIds.map(
      (id) =>
        data.shafts.find((shaft) => shaft.id === id) ?? fail('SHAFT_MISSING', 'Missing actual shaft ' + id),
    );
    const shaft = shafts.find((item) => item.id === cam.shaftId);
    const pinShaft = follower.rollerShaftId
      ? shafts.find((item) => item.id === follower.rollerShaftId)
      : null;
    if (
      !shaft ||
      shafts.length !== (follower.rollerShaftId ? 2 : 1) ||
      (follower.rollerShaftId && (!pinShaft || pinShaft.bodyId !== follower.followerBodyId))
    ) {
      fail(
        'SHAFT_UNSUPPORTED',
        'Retain exactly the driven cam shaft and the optional real follower-owned pin shaft.',
      );
    }
    if (m.frameBodyIds.length !== 1 || bodies.length !== 4) {
      fail(
        'FRAME_UNSUPPORTED',
        'The supported source has one explicitly glued frame and three actual moving bodies.',
      );
    }
    const frameId = m.frameBodyIds[0];
    const ids = [frameId, shaft.bodyId, follower.followerBodyId, follower.rollerBodyId];
    unique(ids, 'Four independent physical bodies');
    if (
      ids.some((id) => !m.bodyIds.includes(id)) ||
      !byBody.get(shaft.bodyId)!.partIds.includes(cam.partId)
    ) {
      fail(
        'BODY_UNSUPPORTED',
        'Frame, cam, follower and roller ownership must match all original source bodies.',
      );
    }
    const roller = byBody.get(follower.rollerBodyId)!;
    const carrier = byBody.get(follower.followerBodyId)!;
    const joints = m.motionJointIds.map(
      (id) =>
        data.motionJoints.find((joint) => joint.id === id) ??
        fail('JOINT_MISSING', 'Missing actual motion joint ' + id),
    );
    unique(follower.rollerPartIds, 'Roller material');
    if (
      follower.rollerPartIds.length !== roller.partIds.length ||
      roller.partIds.some((id) => !follower.rollerPartIds.includes(id))
    ) {
      fail(
        'ROLLER_MATERIAL_INVALID',
        'All real roller boards must be explicitly identified; no extra rotor mass is frozen.',
      );
    }
    const guide = joints.find((joint) => joint.id === follower.guideJointId);
    const pin = joints.find((joint) => joint.id === follower.rollerJointId);
    const bearing = joints.find(
      (joint) =>
        joint.type === 'revolute' &&
        joint.id !== follower.rollerJointId &&
        joint.bodyAId === frameId &&
        joint.bodyBId === shaft.bodyId,
    );
    if (
      joints.length !== 3 ||
      !guide ||
      guide.type !== 'prismatic' ||
      guide.bodyAId !== frameId ||
      guide.bodyBId !== carrier.id ||
      !pin ||
      pin.type !== 'revolute' ||
      !bearing ||
      bearing.type !== 'revolute' ||
      bearing.limitsRad !== null ||
      pin.limitsRad !== null ||
      ![pin.bodyAId, pin.bodyBId].includes(carrier.id) ||
      ![pin.bodyAId, pin.bodyBId].includes(roller.id)
    ) {
      fail(
        'JOINT_UNSUPPORTED',
        'Use one actual frame/cam bearing, one frame/follower guide and one freely rotating follower/roller pin.',
      );
    }
    for (const joint of [bearing, pin]) {
      if (
        !joint.bearingSeats.length ||
        !joint.axialStops.some((stop) => stop.direction === 'positive') ||
        !joint.axialStops.some((stop) => stop.direction === 'negative')
      ) {
        fail('BEARING_MATERIAL_MISSING', 'Real radial holes and both axial captures are required.');
      }
      for (const seat of joint.bearingSeats) {
        if (
          !parts.get(seat.supportPartId)?.holes[seat.holeIndex]?.length ||
          !seat.journalPartIds.length ||
          seat.journalPartIds.some((id) => !parts.has(id))
        ) {
          fail('BEARING_MATERIAL_MISSING', 'An actual bearing hole or journal is absent.');
        }
      }
      if (joint.axialStops.some((stop) => !parts.has(stop.movingPartId) || !parts.has(stop.supportPartId))) {
        fail('COLLAR_MATERIAL_MISSING', 'Actual axial retaining boards are absent.');
      }
    }
    if (
      !shaft.journalPartIds.length ||
      shaft.journalPartIds.some((id) => !byBody.get(shaft.bodyId)!.partIds.includes(id)) ||
      pin.bearingSeats.some(
        (seat) =>
          !roller.partIds.includes(seat.supportPartId) ||
          seat.journalPartIds.some((id) => !carrier.partIds.includes(id)),
      )
    ) {
      fail(
        'PIN_OWNERSHIP_INVALID',
        'Roller holes must surround actual follower-owned journals; cam journals belong to the driven body.',
      );
    }
    if (
      !guide.limitsMm.every(Number.isFinite) ||
      guide.limitsMm[0] > 0 ||
      guide.limitsMm[1] < 0 ||
      guide.limitsMm[0] >= guide.limitsMm[1]
    ) {
      fail('TRAVEL_INVALID', 'Declared finite guide travel must contain the actual design position.');
    }
    unique(guide.guidePartIds, 'Guide material');
    unique(guide.movingPartIds, 'Guided material');
    if (
      !guide.guidePartIds.length ||
      !guide.movingPartIds.length ||
      guide.guidePartIds.some((id) => !byBody.get(frameId)!.partIds.includes(id)) ||
      guide.movingPartIds.some((id) => !carrier.partIds.includes(id))
    ) {
      fail(
        'GUIDE_MATERIAL_MISSING',
        'Actual guide faces and directly guided boards must belong to their real bodies.',
      );
    }
    const drives = m.driveIds.map(
      (id) => data.drives.find((drive) => drive.id === id) ?? fail('DRIVE_MISSING', 'Input drive is absent.'),
    );
    if (
      drives.length !== 1 ||
      drives[0].shaftId !== shaft.id ||
      drives[0].jointId !== bearing.id ||
      !Number.isFinite(drives[0].angularVelocityRadPerSec) ||
      !Number.isFinite(drives[0].torqueLimitNmm) ||
      drives[0].torqueLimitNmm <= 0
    ) {
      fail('DRIVE_UNSUPPORTED', 'Only the actual cam input may have one finite torque-limited drive.');
    }
    const construction = options.construction ?? (await inspectG2Construction(project, mechanismId, options));
    result.construction = construction;
    if (!isG2ConstructionCurrent(project, construction) || construction.mechanismId !== mechanismId) {
      result.status = construction.status === 'failed' ? 'failed' : 'incomplete';
      result.code = 'CAM_PHYSICAL_CONSTRUCTION_UNVERIFIED';
      result.reason =
        'Original board/stock/glue/holes/collars/guide certificate is copied, stale, failed or incomplete.';
      return result;
    }
    const evidence = (check: string, id: string) =>
      construction.evidence.some(
        (row) => row.check === check && row.entityId === id && row.status === 'passed',
      );
    if (
      bodies.some((body) => !evidence('body-glue', body.id)) ||
      joints.some((joint) => !evidence('motion-joint', joint.id)) ||
      !evidence('cam', cam.id) ||
      !evidence('cam-follower', follower.id)
    ) {
      fail(
        'CONSTRAINT_UNVERIFIED',
        'Every source rigid body and actual joint must have live original construction evidence.',
      );
    }
    const basis = getShaftWorldFrame(project, shaft);
    const z = new THREE.Vector3(...basis.axisUnit);
    const reference = parts.get(byBody.get(frameId)!.referencePartId)!;
    const y = new THREE.Vector3(...guide.axisAUnit).applyQuaternion(partQuaternion(reference));
    if (
      Math.abs(y.length() - 1) > 1e-10 ||
      Math.abs(y.dot(z)) > 1e-10 ||
      y.dot(new THREE.Vector3(0, -1, 0)) >= -1e-10
    ) {
      fail(
        'AXIS_UNSUPPORTED',
        'Gravity-return guide must be unit length, in the actual cam plane, and oppose gravity.',
      );
    }
    const pinReference = parts.get(byBody.get(pin.bodyAId)!.referencePartId)!;
    const pinWorld = new THREE.Vector3(...localToWorld(pinReference, pin.anchorAmm));
    const pinDirection = new THREE.Vector3(...pin.axisAUnit).applyQuaternion(partQuaternion(pinReference));
    if (Math.abs(Math.abs(pinDirection.dot(z)) - 1) > 1e-10) {
      fail('PIN_AXIS_UNSUPPORTED', 'The roller pin must be parallel to the actual cam axis.');
    }
    const x = y.clone().cross(z);
    const rotation = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    const inverse = rotation.clone().invert();
    const base = new THREE.Vector3(...basis.originMm);
    const point = (v: Vec3): Vec3 =>
      new THREE.Vector3(...v).sub(base).applyQuaternion(inverse).toArray() as Vec3;
    const commonPart = (part: Part): Part => {
      const e = new THREE.Euler().setFromQuaternion(inverse.clone().multiply(partQuaternion(part)));
      return {
        ...structuredClone(part),
        position: point(part.position),
        rotation: [e.x, e.y, e.z].map(THREE.MathUtils.radToDeg) as Vec3,
      };
    };
    const frameParts = byBody.get(frameId)!.partIds.map((id) => commonPart(parts.get(id)!));
    const origin = spatialBoardMass(frameParts, density).centerMm;
    const shift = (part: Part): Part => ({ ...part, position: sub(part.position, origin) });
    const camAxis = sub(point(basis.originMm), origin);
    const rollerAxis = sub(point(pinWorld.toArray() as Vec3), origin);
    const guideAxis = y.clone().applyQuaternion(inverse).toArray() as Vec3;
    const rollerDirection: 1 | -1 = pinDirection.dot(z) > 0 ? 1 : -1;
    result.basePositionWorldMm = new THREE.Vector3(...origin)
      .applyQuaternion(rotation)
      .add(base)
      .toArray() as Vec3;
    result.baseRotationWorld = rotation.toArray() as UnitQuaternion;
    result.frameBodyId = frameId;
    result.camAxisFrameMm = camAxis;
    result.rollerPinFrameMm = rollerAxis;
    result.guideAxisFrameUnit = guideAxis;
    const operations: BoardMotionOperation[][] = [
      [],
      [{ kind: 'rotate-z', coordinate: 0, axisFrameMm: camAxis, direction: 1 }],
      [{ kind: 'translate', coordinate: 1, axisFrameUnit: guideAxis }],
      [
        { kind: 'rotate-z', coordinate: 2, axisFrameMm: rollerAxis, direction: rollerDirection },
        { kind: 'translate', coordinate: 1, axisFrameUnit: guideAxis },
      ],
    ];
    result.rigidBodies = ids.map((id, index) => {
      const groupParts =
        index === 0
          ? frameParts.map(shift)
          : byBody.get(id)!.partIds.map((id) => shift(commonPart(parts.get(id)!)));
      const motion = compileBoardMotionBody(id, groupParts, units, operations[index], density);
      return {
        id,
        role: (['frame', 'cam', 'follower', 'roller'] as const)[index],
        sourceBodyIds: [id],
        parts: groupParts,
        mass: motion.mass,
        motion,
      };
    });
    const massIds = result.rigidBodies.flatMap((body) => body.mass.partIds);
    unique(massIds, 'Compiled source mass');
    if (
      massIds.length !== result.sourcePartIds.length ||
      massIds.some((id) => !result.sourcePartIds.includes(id))
    ) {
      fail(
        'MASS_INCOMPLETE',
        'Every original board, pin, collar, support and guide must contribute exactly once.',
      );
    }
    const limits: [number, number] = [...guide.limitsMm];
    for (const [limit, sign] of [
      [limits[0], -1],
      [limits[1], 1],
    ]) {
      const pairs: { movingPartId: string; guidePartId: string }[] = [];
      for (const movingPartId of guide.movingPartIds) {
        for (const guidePartId of guide.guidePartIds) {
          if (cancelled()) {
            fail('CANCELLED', 'Stop-source check cancelled.');
          }
          const source = parts.get(movingPartId)!;
          if (
            inspectSolidPair(
              { ...source, position: add(source.position, scale(y.toArray() as Vec3, limit + sign * 0.02)) },
              parts.get(guidePartId)!,
            ).intersects
          ) {
            pairs.push({ movingPartId, guidePartId });
          }
        }
      }
      if (!pairs.length) {
        fail('END_STOP_MISSING', 'A declared guide bound has no actual material stop.');
      }
      result.endStops.push({
        side: sign < 0 ? 'lower' : 'upper',
        sourceGuideJointId: guide.id,
        limitMm: limit,
        probeBeyondLimitMm: 0.02,
        actualMaterialPairs: pairs,
      });
    }
    result.coordinates = [
      {
        index: 0,
        unit: 'rad',
        bodyId: shaft.bodyId,
        sourceJointId: bearing.id,
        shaftId: shaft.id,
        axisFrameUnit: [0, 0, 1],
      },
      {
        index: 1,
        unit: 'mm',
        bodyId: carrier.id,
        sourceJointId: guide.id,
        shaftId: null,
        axisFrameUnit: guideAxis,
        limits,
      },
      {
        index: 2,
        unit: 'rad',
        bodyId: roller.id,
        sourceJointId: pin.id,
        shaftId: follower.rollerShaftId,
        axisFrameUnit: [0, 0, rollerDirection],
      },
    ];
    result.motor = {
      coordinateIndex: 0,
      shaftId: shaft.id,
      bodyId: shaft.bodyId,
      targetAngularVelocityRadPerSec: drives[0].angularVelocityRadPerSec,
      torqueLimitNmm: drives[0].torqueLimitNmm,
      velocityGainPerSec: getDriveVelocityGainPerSec(drives[0]),
    };
    result.contactSource = {
      camId: cam.id,
      followerId: follower.id,
      camPartId: cam.partId,
      rollerPartIds: [...follower.rollerPartIds],
      bearingJointId: bearing.id,
      guideJointId: guide.id,
      rollerJointId: pin.id,
      guidePartIds: [...guide.guidePartIds],
      directlyGuidedPartIds: [...guide.movingPartIds],
      rollerJournalPartIds: [...new Set(pin.bearingSeats.flatMap((seat) => seat.journalPartIds))],
      previewRollerSpin: follower.rollerSpin,
      physicalRollerCoordinate: 'independent-angle',
      previewRelationUsedForDynamics: false,
      returnSource: 'declared-gravity',
      gravityDirectionWorldUnit: [...follower.closure.gravityDirectionWorldUnit],
    };
    const state = (s: CamPhysicalState, accepted = true) => {
      if (
        !s ||
        ![s.camAngleDeltaRad, s.followerDisplacementMm, s.rollerAngleDeltaRad].every(Number.isFinite)
      ) {
        fail('COORDINATE_INVALID', 'Declare three finite independent coordinates in rad/mm/rad.');
      }
      if (accepted && (s.followerDisplacementMm < limits[0] || s.followerDisplacementMm > limits[1])) {
        fail(
          'TRAVEL_EXCEEDED',
          'Actual follower travel lies beyond the real guide domain; coordinates are never clamped.',
        );
      }
      return [s.camAngleDeltaRad, s.followerDisplacementMm, s.rollerAngleDeltaRad];
    };
    const compiled = result.rigidBodies;
    const evaluate = (q: number[]) => compiled.map((body) => evaluateBoardMotionBody(body.motion, q));
    result.evaluateBodies = (s) => evaluate(state(s));
    result.evaluateTrialBodies = (s) => {
      const q = state(s, false);
      return {
        physicalPassed: false,
        withinDeclaredTravel: q[1] >= limits[0] && q[1] <= limits[1],
        bodies: evaluate(q),
      };
    };
    result.certifyCoordinateRange = (from, to) => {
      state(from);
      state(to);
      return { status: 'passed', scope: 'declared-guide-domain-only', materialPassed: false };
    };
    result.pointMotionBounds = (id, p, from, to) => {
      state(from);
      state(to);
      if (p.length !== 3 || !p.every(Number.isFinite)) {
        fail('POINT_INVALID', 'Actual material point needs three finite coordinates.');
      }
      const body = compiled.find((body) => body.id === id);
      if (!body) {
        fail('BODY_MISSING', 'Unknown actual physical body.');
      }
      const travel = body.role === 'follower' || body.role === 'roller';
      const pivot = body.role === 'cam' ? camAxis : rollerAxis;
      const spin =
        body.role === 'cam'
          ? to.camAngleDeltaRad - from.camAngleDeltaRad
          : body.role === 'roller'
            ? to.rollerAngleDeltaRad - from.rollerAngleDeltaRad
            : 0;
      const radius =
        body.role === 'cam' || body.role === 'roller' ? Math.hypot(p[0] - pivot[0], p[1] - pivot[1]) : 0;
      const norm = radius ? Math.hypot(pivot[0], pivot[1], p[2]) + radius : Math.hypot(...p);
      const bound = {
        normMm:
          norm +
          (travel ? Math.max(Math.abs(from.followerDisplacementMm), Math.abs(to.followerDisplacementMm)) : 0),
        firstMm:
          radius * Math.abs(spin) +
          (travel ? Math.abs(to.followerDisplacementMm - from.followerDisplacementMm) : 0),
        secondMm: radius * spin * spin,
      };
      if (!Object.values(bound).every(Number.isFinite)) {
        fail(
          'BOUNDS_UNREPRESENTABLE',
          'Finite coordinates overflow the actual material-path bounds; this interval cannot be certified.',
        );
      }
      return bound;
    };
    assembleBoardCoordinateMass(
      result.evaluateBodies({ camAngleDeltaRad: 0, followerDisplacementMm: 0, rollerAngleDeltaRad: 0 }),
      result.baseRotationWorld,
      Array(9).fill(0),
    );
    if (
      cancelled() ||
      JSON.stringify(project) !== before ||
      (project.physics?.densityKgM3 ?? 700) !== density ||
      !isG2ConstructionCurrent(project, construction)
    ) {
      fail('SOURCE_STALE', 'Original source changed or preparation was cancelled.');
    }
    result.sourceDigest = construction.sourceDigest;
    result.status = 'ready';
    capabilities.set(result, { construction, density });
    for (const value of [
      result.basePositionWorldMm,
      result.baseRotationWorld,
      result.sourcePartIds,
      result.coordinateUnits,
      result.rigidBodies,
      result.coordinates,
      result.camAxisFrameMm,
      result.rollerPinFrameMm,
      result.guideAxisFrameUnit,
      result.motor,
      result.contactSource,
      result.endStops,
    ]) {
      freeze(value);
    }
    return Object.freeze(result);
  } catch (error) {
    const e = error as { code?: string; message?: string };
    result.code = e.code ?? 'CAM_PHYSICAL_EXCEPTION';
    result.reason = e.message ?? String(error);
    result.status = /UNSUPPORTED|UNVERIFIED|STALE|CANCELLED|EXCEPTION/.test(result.code)
      ? 'incomplete'
      : 'failed';
    result.evaluateBodies = undefined;
    result.evaluateTrialBodies = undefined;
    result.certifyCoordinateRange = undefined;
    result.pointMotionBounds = undefined;
    return result;
  }
}
export function isCamPhysicalPreparationCurrent(project: Project, prepared: CamPhysicalPreparation): boolean {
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
