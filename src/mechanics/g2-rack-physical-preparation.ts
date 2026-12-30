import * as THREE from 'three';
import { EditorError, type Part, type Project, type Vec2, type Vec3 } from '../core/types';
import { partQuaternion } from '../core/geometry';
import { inspectSolidPair, sweepSolidPair } from '../manufacturing/solid-inspection';
import { G2_MEMBER_FIELDS } from './g2-model';
import { actualBoardStockIssue } from './actual-board-stock';
import { inspectG2Construction, isG2ConstructionCurrent, type G2ConstructionReport } from './g2-construction';
import { getShaftWorldFrame } from './inspection';
import { getDriveVelocityGainPerSec } from './model';
import type { MechanismConstructionOptions } from './inspection-types';
import {
  spatialBoardMass,
  assembleFloatingMass,
  type SpatialBoardMass,
  type SpatialTensor,
  type FloatingBodyKinematics,
  type FloatingDriveReaction,
  type UnitQuaternion,
} from './floating-base-physics';

export interface RackPhysicalOptions extends MechanismConstructionOptions {
  driveReaction: FloatingDriveReaction;
  construction?: G2ConstructionReport;
}
export interface RackPhysicalState {
  pinionAngleDeltaRad: number;
  rackDisplacementMm: number;
}
/** Derivatives are per coordinate in its DECLARED unit, never uniformly per radian. */
export interface RackBodyKinematics {
  id: string;
  partIds: string[];
  massKg: number;
  centerFrameMm: Vec3;
  rotationDeltaFrame: UnitQuaternion;
  inertiaAtCenterFrameKgMm2: SpatialTensor;
  linearJacobianFrameMmPerCoordinate: Vec3[];
  linearJacobianDerivativeFrameMmPerCoordinates2: Vec3[][];
  angularJacobianFramePerCoordinate: Vec3[];
  angularJacobianDerivativeFramePerCoordinates2: Vec3[][];
}
export type RackCoordinate =
  | {
      index: 0;
      kind: 'angular';
      unit: 'rad';
      velocityUnit: 'rad/s';
      generalizedForceUnit: 'N mm';
      bodyId: string;
      shaftId: string;
      sourceJointId: string;
    }
  | {
      index: 1;
      kind: 'linear';
      unit: 'mm';
      velocityUnit: 'mm/s';
      generalizedForceUnit: 'N';
      bodyId: string;
      sourceJointId: string;
      limitsMm: [number, number];
    };
export interface RackPhysicalPreparation {
  kind: 'independent-rack-pinion';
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
  frameBodyIds: string[];
  sourcePartIds: string[];
  rigidBodies: {
    id: string;
    role: 'frame' | 'pinion' | 'rack';
    sourceBodyIds: string[];
    parts: Part[];
    mass: SpatialBoardMass;
  }[];
  independentCoordinateCount: 2;
  coordinates: RackCoordinate[];
  motor?: {
    coordinateIndex: 0;
    shaftId: string;
    bodyId: string;
    targetAngularVelocityRadPerSec: number;
    torqueLimitNmm: number;
    velocityGainPerSec: number;
  };
  pinionAxisFrameMm?: Vec3;
  guideAxisFrameUnit?: Vec3;
  contactSource?: {
    meshId: string;
    pinionPartId: string;
    rackPartId: string;
    bearingJointId: string;
    guideJointId: string;
    guidePartIds: string[];
    directlyGuidedPartIds: string[];
  };
  endStops: {
    side: 'lower' | 'upper';
    limitMm: number;
    probeBeyondLimitMm: number;
    actualMaterialPairs: { movingPartId: string; guidePartId: string }[];
  }[];
  evaluateBodies?: (state: RackPhysicalState) => RackBodyKinematics[];
  /** Finite candidate evaluation may cross a stop so real reactions can be
   * solved. It never clamps coordinates or certifies acceptance. */
  evaluateTrialBodies?: (state: RackPhysicalState) => {
    physicalPassed: false;
    withinDeclaredTravel: boolean;
    bodies: RackBodyKinematics[];
  };
  /** Bounds for straight interpolation from/to over normalized time [0,1].
   * firstMm and secondMm are path derivatives, not per-radian derivatives. */
  pointMotionBounds?: (
    bodyId: string,
    pointInitialFrameMm: Vec3,
    from: RackPhysicalState,
    to: RackPhysicalState,
  ) => { normMm: number; firstMm: number; secondMm: number };
  certifyCoordinateRange?: (
    from: RackPhysicalState,
    to: RackPhysicalState,
  ) => { status: 'passed'; scope: 'declared-guide-domain-only'; materialPassed: false };
  materialProofScope: string;
  scope: string;
}
const capabilities = new WeakMap<
  RackPhysicalPreparation,
  { construction: G2ConstructionReport; density: number }
>();
const sub = (a: Vec3, b: Vec3): Vec3 => a.map((v, i) => v - b[i]) as Vec3;
const add = (a: Vec3, b: Vec3): Vec3 => a.map((v, i) => v + b[i]) as Vec3;
const scale = (a: Vec3, s: number): Vec3 => a.map((v) => v * s) as Vec3;
const rotate = (v: Vec3, a: number): Vec3 => [
  Math.cos(a) * v[0] - Math.sin(a) * v[1],
  Math.sin(a) * v[0] + Math.cos(a) * v[1],
  v[2],
];
function fail(code: string, message: string): never {
  throw new EditorError(code, message);
}
function unique(ids: readonly string[], label: string) {
  if (ids.some((id) => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length) {
    fail('RACK_PHYSICAL_DUPLICATE', label + ' requires unique actual IDs.');
  }
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
function rotateTensor(t: SpatialTensor, a: number): SpatialTensor {
  const r = [
    [Math.cos(a), -Math.sin(a), 0],
    [Math.sin(a), Math.cos(a), 0],
    [0, 0, 1],
  ];
  return r.map((row) =>
    r.map((other) => row.reduce((s, v, i) => s + v * t[i].reduce((u, w, j) => u + w * other[j], 0), 0)),
  );
}

/** Only the existing dimension-agnostic mass algebra is reused here. Its legacy
 * internal field names end in PerRad; values are not converted or interpreted as
 * angles. This private bridge never enters the angle-only trajectory kernel. */
export function assembleRackFloatingMass(
  bodies: readonly RackBodyKinematics[],
  baseRotation: UnitQuaternion,
  velocity: readonly number[],
  gravityWorldMmPerSec2: Vec3 = [0, -9810, 0],
) {
  const numeric: FloatingBodyKinematics[] = bodies.map((body) => ({
    id: body.id,
    partIds: body.partIds,
    massKg: body.massKg,
    centerFrameMm: body.centerFrameMm,
    rotationDeltaFrame: body.rotationDeltaFrame,
    inertiaAtCenterFrameKgMm2: body.inertiaAtCenterFrameKgMm2,
    linearJacobianFrameMmPerRad: body.linearJacobianFrameMmPerCoordinate,
    linearJacobianDerivativeFrameMmPerRad2: body.linearJacobianDerivativeFrameMmPerCoordinates2,
    angularJacobianFramePerRad: body.angularJacobianFramePerCoordinate,
    angularJacobianDerivativeFramePerRad2: body.angularJacobianDerivativeFramePerCoordinates2,
  }));
  if (bodies.some((body) => body.linearJacobianFrameMmPerCoordinate.length !== 2) || velocity.length !== 8) {
    throw new Error('Rack mass needs six floating-base velocities, one rad/s and one mm/s.');
  }
  return {
    ...assembleFloatingMass(numeric, baseRotation, velocity, gravityWorldMmPerSec2),
    velocityUnits: ['mm/s', 'mm/s', 'mm/s', 'rad/s', 'rad/s', 'rad/s', 'rad/s', 'mm/s'] as const,
    generalizedForceUnits: [
      'kg mm/s²',
      'kg mm/s²',
      'kg mm/s²',
      'kg mm²/s²',
      'kg mm²/s²',
      'kg mm²/s²',
      'kg mm²/s²',
      'kg mm/s²',
    ] as const,
  };
}

/** Source and full mass compilation only. Real bearings/guides remove five
 * relative DOFs each; the gear mesh does NOT eliminate either theta or x. */
export async function prepareRackPhysicalMechanism(
  project: Project,
  mechanismId: string,
  options: RackPhysicalOptions,
): Promise<RackPhysicalPreparation> {
  const density = project.physics?.densityKgM3 ?? 700;
  const result: RackPhysicalPreparation = {
    kind: 'independent-rack-pinion',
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
    frameBodyIds: [],
    sourcePartIds: [],
    rigidBodies: [],
    independentCoordinateCount: 2,
    coordinates: [],
    endStops: [],
    materialProofScope:
      'Original G2 construction proves the actual initial boards, supports and ideal working range only. It does not certify arbitrary independent pinion angle and rack displacement. Every actual loaded material/ground interval, tooth reaction and real end-stop reaction still needs the moving-boundary contact backend.',
    scope:
      'One real glued floating 6DOF frame, one independent pinion rotation (rad) and one independent guided rack displacement (mm). All actual boards, holes, thickness, journals and glued spacers contribute exactly once. Ideal centred bearings/guides, rigid cured glue and declared uniform density are assumptions. Ready is source/mass readiness, not physical or production acceptance.',
  };
  const cancelled = () => Boolean(options?.signal?.aborted || options?.cancelled?.());
  try {
    if (!options || !['frame', 'external-world'].includes(options.driveReaction)) {
      fail('RACK_PHYSICAL_REACTION_REQUIRED', 'Declare the actual drive reaction.');
    }
    if (cancelled()) {
      fail('RACK_PHYSICAL_CANCELLED', 'Rack source compilation cancelled.');
    }
    if (!Number.isFinite(density) || density <= 0) {
      fail('RACK_PHYSICAL_DENSITY_INVALID', 'Board density must be finite and positive.');
    }
    const data = project.mechanics;
    const m = data?.mechanisms.find((item) => item.id === mechanismId);
    if (!data?.g2 || !m) {
      fail('RACK_PHYSICAL_SOURCE_MISSING', 'Original rack mechanism is missing.');
    }
    if (
      m.rackIds?.length !== 1 ||
      m.rackMeshIds?.length !== 1 ||
      m.gearIds.length !== 1 ||
      m.shaftIds.length !== 1 ||
      m.meshIds.length ||
      m.sliderCrankIds.length ||
      G2_MEMBER_FIELDS.some(
        (field) => !['rackIds', 'rackMeshIds'].includes(field) && (m[field]?.length ?? 0) > 0,
      )
    ) {
      fail(
        'RACK_PHYSICAL_TOPOLOGY_UNSUPPORTED',
        'This source compiler requires one actual pinion and one actual rack with independent coordinates.',
      );
    }
    for (const [key, value] of Object.entries(m)) {
      if (key.endsWith('Ids') && Array.isArray(value)) {
        unique(value, key);
      }
    }
    unique(
      project.parts.map((p) => p.id),
      'World Part IDs',
    );
    unique(
      data.bodies.map((b) => b.id),
      'Body IDs',
    );
    const parts = new Map(project.parts.map((p) => [p.id, p]));
    const bodyById = new Map(data.bodies.map((b) => [b.id, b]));
    const bodies = m.bodyIds.map(
      (id) => bodyById.get(id) ?? fail('RACK_PHYSICAL_BODY_MISSING', 'Missing actual body: ' + id),
    );
    for (const body of bodies) {
      unique(body.partIds, 'Body material');
      unique(body.fixedSourceJointIds, 'Body glue');
      if (!body.partIds.length || !body.partIds.includes(body.referencePartId)) {
        fail('RACK_PHYSICAL_BODY_INVALID', 'Body reference must be an actual member.');
      }
    }
    result.sourcePartIds = bodies.flatMap((b) => b.partIds);
    unique(result.sourcePartIds, 'Whole mass ownership');
    for (const id of result.sourcePartIds) {
      const p = parts.get(id);
      if (!p) {
        fail('RACK_PHYSICAL_PART_MISSING', 'Missing real material: ' + id);
      }
      const stockIssue = actualBoardStockIssue(project, p);
      if (stockIssue) {
        fail('RACK_PHYSICAL_STOCK_MISSING', stockIssue);
      }
    }
    if (result.sourcePartIds.length !== project.parts.length) {
      fail('RACK_PHYSICAL_WORLD_UNSUPPORTED', 'No external world board may be omitted.');
    }
    const rack = data.g2.racks.find((r) => r.id === m.rackIds![0]);
    const mesh = data.g2.rackMeshes.find((r) => r.id === m.rackMeshIds![0]);
    const gear = data.gears.find((g) => g.id === m.gearIds[0]);
    const shaft = data.shafts.find((s) => s.id === m.shaftIds[0]);
    if (
      !rack ||
      !mesh ||
      !gear ||
      !shaft ||
      mesh.rackId !== rack.id ||
      mesh.pinionGearId !== gear.id ||
      gear.shaftId !== shaft.id ||
      !rack.bodyId ||
      !rack.prismaticJointId
    ) {
      fail('RACK_PHYSICAL_BINDING_INVALID', 'Real profile, body, shaft and mesh references must agree.');
    }
    const joints = m.motionJointIds.map(
      (id) =>
        data.motionJoints.find((j) => j.id === id) ??
        fail('RACK_PHYSICAL_JOINT_MISSING', 'Missing joint: ' + id),
    );
    if (m.frameBodyIds.length !== 1 || !m.bodyIds.includes(m.frameBodyIds[0])) {
      fail('RACK_PHYSICAL_FRAME_UNSUPPORTED', 'Both supports require one actual glued common frame.');
    }
    const frameIds = new Set(m.frameBodyIds);
    let changed = true;
    while (changed) {
      changed = false;
      for (const joint of joints) {
        if (joint.type === 'fixed' && frameIds.has(joint.bodyAId) !== frameIds.has(joint.bodyBId)) {
          if (
            !joint.sourceJointIds.length ||
            joint.sourceJointIds.some((id) => !project.joints.some((j) => j.id === id && j.type === 'glue'))
          ) {
            fail('RACK_PHYSICAL_FRAME_GLUE_MISSING', 'Common frame connection lacks actual glue.');
          }
          const next = frameIds.has(joint.bodyAId) ? joint.bodyBId : joint.bodyAId;
          if (!m.bodyIds.includes(next)) {
            fail('RACK_PHYSICAL_FRAME_MEMBER_MISSING', 'Frame member outside mechanism.');
          }
          frameIds.add(next);
          changed = true;
        }
      }
    }
    const movingIds = [shaft.bodyId, rack.bodyId];
    unique(movingIds, 'Independent moving bodies');
    if (
      movingIds.some((id) => frameIds.has(id) || !m.bodyIds.includes(id)) ||
      bodies.some((b) => !frameIds.has(b.id) && !movingIds.includes(b.id))
    ) {
      fail(
        'RACK_PHYSICAL_FRAME_DISCONNECTED',
        'Every actual support must join the same frame and both moving bodies remain independent.',
      );
    }
    if (joints.some((j) => j.type === 'fixed' && (!frameIds.has(j.bodyAId) || !frameIds.has(j.bodyBId)))) {
      fail('RACK_PHYSICAL_COUPLING_UNSUPPORTED', 'Additional moving rigid coupling is not compiled.');
    }
    const movingJoints = joints.filter((j) => j.type !== 'fixed');
    const guide = movingJoints.find((j) => j.id === rack.prismaticJointId);
    const bearing = movingJoints.find((j) => j.type === 'revolute' && j.bodyBId === shaft.bodyId);
    if (
      movingJoints.length !== 2 ||
      !guide ||
      guide.type !== 'prismatic' ||
      !bearing ||
      bearing.type !== 'revolute' ||
      !frameIds.has(guide.bodyAId) ||
      guide.bodyBId !== rack.bodyId ||
      !frameIds.has(bearing.bodyAId) ||
      bearing.limitsRad !== null
    ) {
      fail(
        'RACK_PHYSICAL_JOINT_UNSUPPORTED',
        'Both independent bodies need their real frame-supported bearing/guide.',
      );
    }
    if (
      !shaft.journalPartIds.length ||
      shaft.journalPartIds.some((id) => !parts.has(id)) ||
      !bearing.bearingSeats.length ||
      bearing.bearingSeats.some(
        (s) =>
          !parts.get(s.supportPartId)?.holes[s.holeIndex]?.length ||
          !s.journalPartIds.length ||
          s.journalPartIds.some((id) => !parts.has(id)),
      )
    ) {
      fail('RACK_PHYSICAL_BEARING_MATERIAL_MISSING', 'Actual bearing hole or journal is absent.');
    }
    if (
      !guide.limitsMm.every(Number.isFinite) ||
      guide.limitsMm[0] >= guide.limitsMm[1] ||
      guide.limitsMm[0] > 0 ||
      guide.limitsMm[1] < 0
    ) {
      fail(
        'RACK_PHYSICAL_TRAVEL_INVALID',
        'Real guide range must be finite, nonempty and contain the design position.',
      );
    }
    unique(guide.guidePartIds, 'Guide material');
    unique(guide.movingPartIds, 'Guided material');
    if (
      !guide.guidePartIds.length ||
      !guide.movingPartIds.length ||
      guide.guidePartIds.some((id) => !bodyById.get(guide.bodyAId)!.partIds.includes(id)) ||
      guide.movingPartIds.some((id) => !bodyById.get(rack.bodyId!)!.partIds.includes(id))
    ) {
      fail(
        'RACK_PHYSICAL_GUIDE_MATERIAL_MISSING',
        'Direct guide faces must belong to actual guide/rack bodies.',
      );
    }
    const drives = m.driveIds.map(
      (id) =>
        data.drives.find((d) => d.id === id) ?? fail('RACK_PHYSICAL_DRIVE_MISSING', 'Missing input drive.'),
    );
    if (
      drives.length !== 1 ||
      drives[0].shaftId !== shaft.id ||
      drives[0].jointId !== bearing.id ||
      !Number.isFinite(drives[0].angularVelocityRadPerSec) ||
      !Number.isFinite(drives[0].torqueLimitNmm) ||
      drives[0].torqueLimitNmm <= 0
    ) {
      fail('RACK_PHYSICAL_DRIVE_UNSUPPORTED', 'Only the angular input has one finite torque-limited drive.');
    }
    const construction = options.construction ?? (await inspectG2Construction(project, mechanismId, options));
    result.construction = construction;
    if (!isG2ConstructionCurrent(project, construction) || construction.mechanismId !== mechanismId) {
      result.status = construction.status === 'failed' ? 'failed' : 'incomplete';
      result.code = 'RACK_PHYSICAL_CONSTRUCTION_UNVERIFIED';
      result.reason =
        'Original board/stock/glue/bearing/guide/world certificate is stale, copied, failed or incomplete.';
      return result;
    }
    const evidence = (check: string, id: string) =>
      construction.evidence.some(
        (row) => row.check === check && row.entityId === id && row.status === 'passed',
      );
    if (
      bodies.some((b) => !evidence('body-glue', b.id)) ||
      joints.some((j) => !evidence('motion-joint', j.id)) ||
      !evidence('rack', rack.id) ||
      !evidence('rack-mesh', mesh.id)
    ) {
      fail(
        'RACK_PHYSICAL_CONSTRAINT_UNVERIFIED',
        'Every real support and material connection requires original construction evidence.',
      );
    }
    const guideReference = parts.get(bodyById.get(guide.bodyAId)!.referencePartId)!;
    const worldAxis = new THREE.Vector3(...guide.axisAUnit).applyQuaternion(partQuaternion(guideReference));
    if (Math.abs(worldAxis.length() - 1) > 1e-10) {
      fail('RACK_PHYSICAL_GUIDE_AXIS_INVALID', 'Actual guide direction must be a unit vector.');
    }
    const axisWorld = worldAxis.toArray() as Vec3;
    // Record which real boards implement each finite end stop. This is source
    // geometry evidence at a small beyond-limit probe, not a hard-stop force.
    for (const [bound, sign] of [
      [guide.limitsMm[0], -1],
      [guide.limitsMm[1], 1],
    ]) {
      const actualMaterialPairs: { movingPartId: string; guidePartId: string }[] = [];
      for (const moverId of guide.movingPartIds) {
        for (const guideId of guide.guidePartIds) {
          const p = parts.get(moverId)!;
          if (
            inspectSolidPair(
              { ...p, position: add(p.position, scale(axisWorld, bound + sign * 0.02)) },
              parts.get(guideId)!,
            ).intersects
          ) {
            actualMaterialPairs.push({ movingPartId: moverId, guidePartId: guideId });
          }
        }
      }
      if (!actualMaterialPairs.length) {
        fail('RACK_PHYSICAL_END_STOP_MISSING', 'Declared travel boundary lacks an actual material stop.');
      }
      result.endStops.push({
        side: sign < 0 ? 'lower' : 'upper',
        limitMm: bound,
        probeBeyondLimitMm: 0.02,
        actualMaterialPairs,
      });
    }
    // All glued rack members, not only the named slider surface, sweep freely
    // against all actual frame boards throughout the declared linear range.
    for (const id of bodyById.get(rack.bodyId)!.partIds) {
      for (const frame of bodies.filter((b) => frameIds.has(b.id))) {
        for (const frameId of frame.partIds) {
          if (cancelled()) {
            fail('RACK_PHYSICAL_CANCELLED', 'Rack source compilation cancelled.');
          }
          if (
            sweepSolidPair(
              parts.get(id)!,
              parts.get(frameId)!,
              scale(axisWorld, guide.limitsMm[0]),
              scale(axisWorld, guide.limitsMm[1]),
            ).intersects
          ) {
            fail(
              'RACK_PHYSICAL_FRAME_SWEEP_COLLISION',
              'Actual rack member intersects frame across travel: ' + id + ' / ' + frameId,
            );
          }
        }
      }
    }
    const basis = getShaftWorldFrame(project, shaft);
    const z = new THREE.Vector3(...basis.axisUnit);
    const x = worldAxis;
    const y = z.clone().cross(x);
    if (Math.abs(z.dot(x)) > 1e-10) {
      fail('RACK_PHYSICAL_AXIS_UNSUPPORTED', 'Guide must lie in the actual pinion plane.');
    }
    const rotation = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    const inverse = rotation.clone().invert();
    const point = (p: Vec3): Vec3 =>
      new THREE.Vector3(...p)
        .sub(new THREE.Vector3(...basis.originMm))
        .applyQuaternion(inverse)
        .toArray() as Vec3;
    const commonPart = (p: Part): Part => {
      const e = new THREE.Euler().setFromQuaternion(inverse.clone().multiply(partQuaternion(p)));
      return {
        ...structuredClone(p),
        position: point(p.position),
        rotation: [e.x, e.y, e.z].map(THREE.MathUtils.radToDeg) as Vec3,
      };
    };
    const frameBodies = bodies.filter((b) => frameIds.has(b.id));
    const frameParts = frameBodies.flatMap((b) => b.partIds.map((id) => commonPart(parts.get(id)!)));
    const origin = spatialBoardMass(frameParts, density).centerMm;
    const shift = (p: Part): Part => ({ ...p, position: sub(p.position, origin) });
    // Canonicalize a flipped moving board by reflecting local Y and symmetric
    // thickness together. Original project geometry, holes and print side stay intact.
    const parallelPart = (p: Part): Part => {
      const q = partQuaternion(p);
      const n = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
      if (Math.hypot(n.x, n.y) > 1e-10) {
        fail(
          'RACK_PHYSICAL_MATERIAL_PLANE_UNSUPPORTED',
          'Moving boards must be parallel to the true tooth plane.',
        );
      }
      if (n.z >= 0) {
        return p;
      }
      const u = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
      const ring = (r: Vec2[]) => r.map(([a, b]): Vec2 => [a, -b]);
      return {
        ...p,
        outline: ring(p.outline),
        holes: p.holes.map(ring),
        rotation: [0, 0, THREE.MathUtils.radToDeg(Math.atan2(u.y, u.x))],
      };
    };
    result.frameBodyId = m.frameBodyIds[0];
    result.frameBodyIds = frameBodies.map((b) => b.id);
    result.baseRotationWorld = rotation.toArray() as UnitQuaternion;
    result.basePositionWorldMm = new THREE.Vector3(...origin)
      .applyQuaternion(rotation)
      .add(new THREE.Vector3(...basis.originMm))
      .toArray() as Vec3;
    const groups = [
      {
        id: result.frameBodyId,
        role: 'frame' as const,
        sourceBodyIds: result.frameBodyIds,
        parts: frameParts.map(shift),
      },
      ...movingIds.map((id, i) => ({
        id,
        role: i === 0 ? ('pinion' as const) : ('rack' as const),
        sourceBodyIds: [id],
        parts: bodyById.get(id)!.partIds.map((id) => parallelPart(shift(commonPart(parts.get(id)!)))),
      })),
    ];
    result.rigidBodies = groups.map((g) => ({ ...g, mass: spatialBoardMass(g.parts, density) }));
    const massIds = result.rigidBodies.flatMap((b) => b.mass.partIds);
    unique(massIds, 'Compiled actual mass');
    if (
      massIds.length !== result.sourcePartIds.length ||
      massIds.some((id) => !result.sourcePartIds.includes(id))
    ) {
      fail(
        'RACK_PHYSICAL_MASS_INCOMPLETE',
        'All boards including journals and spacers must contribute exactly once.',
      );
    }
    const pinionAxis = sub(point(basis.originMm), origin);
    const guideAxis = worldAxis.clone().applyQuaternion(inverse).toArray() as Vec3;
    const limits: [number, number] = [...guide.limitsMm];
    result.pinionAxisFrameMm = pinionAxis;
    result.guideAxisFrameUnit = guideAxis;
    result.coordinates = [
      {
        index: 0,
        kind: 'angular',
        unit: 'rad',
        velocityUnit: 'rad/s',
        generalizedForceUnit: 'N mm',
        bodyId: shaft.bodyId,
        shaftId: shaft.id,
        sourceJointId: bearing.id,
      },
      {
        index: 1,
        kind: 'linear',
        unit: 'mm',
        velocityUnit: 'mm/s',
        generalizedForceUnit: 'N',
        bodyId: rack.bodyId,
        sourceJointId: guide.id,
        limitsMm: limits,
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
      meshId: mesh.id,
      pinionPartId: gear.partId,
      rackPartId: rack.partId,
      bearingJointId: bearing.id,
      guideJointId: guide.id,
      guidePartIds: [...guide.guidePartIds],
      directlyGuidedPartIds: [...guide.movingPartIds],
    };
    const state = (s: RackPhysicalState, accepted = true) => {
      if (!s || !Number.isFinite(s.pinionAngleDeltaRad) || !Number.isFinite(s.rackDisplacementMm)) {
        fail(
          'RACK_PHYSICAL_COORDINATE_INVALID',
          'Declare a finite angular radian value and independent linear millimetre value.',
        );
      }
      if (accepted && (s.rackDisplacementMm < limits[0] || s.rackDisplacementMm > limits[1])) {
        fail(
          'RACK_PHYSICAL_TRAVEL_EXCEEDED',
          'Actual rack displacement is beyond the declared real end stops; it is never clamped.',
        );
      }
    };
    const physicalBodies = result.rigidBodies;
    const evaluate = (s: RackPhysicalState) =>
      physicalBodies.map((g) => {
        const mass = g.mass;
        const body: RackBodyKinematics = {
          id: g.id,
          partIds: [...mass.partIds],
          massKg: mass.massKg,
          centerFrameMm: [...mass.centerMm],
          rotationDeltaFrame: [0, 0, 0, 1],
          inertiaAtCenterFrameKgMm2: mass.inertiaAtCenterKgMm2.map((r) => [...r]),
          linearJacobianFrameMmPerCoordinate: [
            [0, 0, 0],
            [0, 0, 0],
          ],
          linearJacobianDerivativeFrameMmPerCoordinates2: [
            [
              [0, 0, 0],
              [0, 0, 0],
            ],
            [
              [0, 0, 0],
              [0, 0, 0],
            ],
          ],
          angularJacobianFramePerCoordinate: [
            [0, 0, 0],
            [0, 0, 0],
          ],
          angularJacobianDerivativeFramePerCoordinates2: [
            [
              [0, 0, 0],
              [0, 0, 0],
            ],
            [
              [0, 0, 0],
              [0, 0, 0],
            ],
          ],
        };
        if (g.role === 'pinion') {
          const a = s.pinionAngleDeltaRad;
          const r = rotate(sub(mass.centerMm, pinionAxis), a);
          body.centerFrameMm = add(pinionAxis, r);
          body.rotationDeltaFrame = [0, 0, Math.sin(a / 2), Math.cos(a / 2)];
          body.inertiaAtCenterFrameKgMm2 = rotateTensor(mass.inertiaAtCenterKgMm2, a);
          body.linearJacobianFrameMmPerCoordinate[0] = [-r[1], r[0], 0];
          body.linearJacobianDerivativeFrameMmPerCoordinates2[0][0] = [-r[0], -r[1], 0];
          body.angularJacobianFramePerCoordinate[0] = [0, 0, 1];
        }
        if (g.role === 'rack') {
          body.centerFrameMm = add(mass.centerMm, scale(guideAxis, s.rackDisplacementMm));
          body.linearJacobianFrameMmPerCoordinate[1] = [...guideAxis];
        }
        return body;
      });
    result.evaluateBodies = (s) => {
      state(s);
      return evaluate(s);
    };
    result.evaluateTrialBodies = (s) => {
      state(s, false);
      return {
        physicalPassed: false,
        withinDeclaredTravel: s.rackDisplacementMm >= limits[0] && s.rackDisplacementMm <= limits[1],
        bodies: evaluate(s),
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
      if (!p.every(Number.isFinite)) {
        fail('RACK_PHYSICAL_POINT_INVALID', 'Material point must be finite.');
      }
      const g = physicalBodies.find((b) => b.id === id);
      if (!g) {
        fail('RACK_PHYSICAL_BODY_MISSING', 'Material point needs an actual body.');
      }
      if (g.role === 'frame') {
        return { normMm: Math.hypot(...p), firstMm: 0, secondMm: 0 };
      }
      if (g.role === 'rack') {
        return {
          normMm: Math.max(
            Math.hypot(...add(p, scale(guideAxis, from.rackDisplacementMm))),
            Math.hypot(...add(p, scale(guideAxis, to.rackDisplacementMm))),
          ),
          firstMm: Math.abs(to.rackDisplacementMm - from.rackDisplacementMm),
          secondMm: 0,
        };
      }
      const r = Math.hypot(p[0] - pinionAxis[0], p[1] - pinionAxis[1]);
      const d = to.pinionAngleDeltaRad - from.pinionAngleDeltaRad;
      return {
        normMm: Math.hypot(pinionAxis[0], pinionAxis[1], p[2]) + r,
        firstMm: r * Math.abs(d),
        secondMm: r * d * d,
      };
    };
    assembleRackFloatingMass(
      result.evaluateBodies({ pinionAngleDeltaRad: 0, rackDisplacementMm: 0 }),
      result.baseRotationWorld,
      Array(8).fill(0),
    );
    if (
      cancelled() ||
      (project.physics?.densityKgM3 ?? 700) !== density ||
      !isG2ConstructionCurrent(project, construction)
    ) {
      fail('RACK_PHYSICAL_SOURCE_STALE', 'Original source changed or compilation cancelled.');
    }
    result.sourceDigest = construction.sourceDigest;
    result.status = 'ready';
    capabilities.set(result, { construction, density });
    for (const value of [
      result.basePositionWorldMm,
      result.baseRotationWorld,
      result.frameBodyIds,
      result.sourcePartIds,
      result.rigidBodies,
      result.coordinates,
      result.motor,
      result.pinionAxisFrameMm,
      result.guideAxisFrameUnit,
      result.contactSource,
      result.endStops,
    ]) {
      freeze(value);
    }
    return Object.freeze(result);
  } catch (error) {
    const e = error as { code?: string; message?: string };
    result.code = e.code ?? 'RACK_PHYSICAL_EXCEPTION';
    result.reason = e.message ?? String(error);
    result.status = /UNSUPPORTED|UNVERIFIED|STALE|CANCELLED|EXCEPTION/.test(result.code)
      ? 'incomplete'
      : 'failed';
    result.evaluateBodies = undefined;
    result.evaluateTrialBodies = undefined;
    result.pointMotionBounds = undefined;
    result.certifyCoordinateRange = undefined;
    return result;
  }
}
export function isRackPhysicalPreparationCurrent(
  project: Project,
  prepared: RackPhysicalPreparation,
): boolean {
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
