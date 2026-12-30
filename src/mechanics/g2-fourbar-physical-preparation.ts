import * as THREE from 'three';
import { EditorError, type Part, type Project, type Vec2, type Vec3 } from '../core/types';
import { localToWorld, partQuaternion } from '../core/geometry';
import { G2_MEMBER_FIELDS } from './g2-model';
import { actualBoardStockIssue } from './actual-board-stock';
import { inspectG2Construction, isG2ConstructionCurrent, type G2ConstructionReport } from './g2-construction';
import { getShaftWorldFrame } from './inspection';
import { getDriveVelocityGainPerSec } from './model';
import type { MechanismConstructionOptions } from './inspection-types';
import {
  compileFourBar,
  sampleFourBar,
  certifyFourBarInputRange,
  FourBarError,
  type CompiledFourBar,
  type FourBarSample,
} from './purefourbar';
import {
  spatialBoardMass,
  assembleFloatingMass,
  type SpatialBoardMass,
  type SpatialTensor,
  type FloatingBodyKinematics,
  type FloatingDriveReaction,
  type UnitQuaternion,
} from './floating-base-physics';

export interface FourBarPhysicalOptions extends MechanismConstructionOptions {
  driveReaction: FloatingDriveReaction;
  construction?: G2ConstructionReport;
}
export type FourBarBodyRole = 'frame' | 'input' | 'coupler' | 'output';
export interface FourBarPhysicalDerivatives {
  sample: FourBarSample;
  inputPinSecondDerivativeMmPerRad2: Vec2;
  outputPinSecondDerivativeMmPerRad2: Vec2;
  couplerAngleFirstDerivative: number;
  outputAngleFirstDerivative: number;
  couplerAngleSecondDerivative: number;
  outputAngleSecondDerivative: number;
  closureDeterminantMm2: number;
}
export interface FourBarPhysicalPreparation {
  kind: 'four-real-pin-linkage';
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
  definition?: CompiledFourBar;
  basePositionWorldMm: Vec3;
  baseRotationWorld: UnitQuaternion;
  frameBodyId: string | null;
  frameBodyIds: string[];
  sourcePartIds: string[];
  rigidBodies: {
    id: string;
    role: FourBarBodyRole;
    sourceBodyIds: string[];
    parts: Part[];
    mass: SpatialBoardMass;
  }[];
  independentCoordinateCount: 1;
  coordinate?: {
    index: 0;
    shaftId: string;
    bodyId: string;
    closureJointIds: [string, string, string, string];
    semantics: 'one input coordinate after elimination of four actual ideal pin closures';
  };
  motor?: {
    coordinateIndex: 0;
    shaftId: string;
    bodyId: string;
    targetAngularVelocityRadPerSec: number;
    torqueLimitNmm: number;
    velocityGainPerSec: number;
  };
  pivotsFrameMm?: { A: Vec3; B: Vec3; C: Vec3; D: Vec3 };
  evaluateBodies?: (angleDeltaRad: readonly number[]) => FloatingBodyKinematics[];
  certifyInputRange?: (
    fromDeltaRad: number,
    toDeltaRad: number,
  ) => ReturnType<typeof certifyFourBarInputRange>;
  /** Bounds for a real material point in the declared one-coordinate interval.
   * The common surface registry must supply actual points, not caller geometry. */
  pointMotionBounds?: (
    bodyId: string,
    pointInitialFrameMm: Vec3,
    deltaRad: number,
  ) => { norm: number; first: number; second: number };
  materialProofScope: string;
  scope: string;
}
const capabilities = new WeakMap<
  FourBarPhysicalPreparation,
  { construction: G2ConstructionReport; density: number }
>();
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, s: number): Vec3 => a.map((v) => v * s) as Vec3;
const turn = (v: Vec3): Vec3 => [-v[1], v[0], 0];
const rotate = (v: Vec3, angle: number): Vec3 => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [c * v[0] - s * v[1], s * v[0] + c * v[1], v[2]];
};
function finite(values: readonly number[], label: string) {
  if (!values.every(Number.isFinite)) {
    throw new Error(label + ' must remain finite.');
  }
}
function fail(code: string, message: string): never {
  throw new EditorError(code, message);
}
function unique(ids: readonly string[], label: string) {
  if (ids.some((id) => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length) {
    fail('FOURBAR_PHYSICAL_DUPLICATE', label + ' must contain unique actual IDs.');
  }
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) {
      freeze(child);
    }
    Object.freeze(value);
  }
  return value;
}
function rotateTensor(inertia: SpatialTensor, angle: number): SpatialTensor {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const r = [
    [c, -s, 0],
    [s, c, 0],
    [0, 0, 1],
  ];
  return r.map((row) =>
    r.map((other) =>
      row.reduce(
        (sum, value, i) => sum + value * inertia[i].reduce((inner, entry, j) => inner + entry * other[j], 0),
        0,
      ),
    ),
  );
}

/** Exact differentiated closure, not finite differences and not a gear ratio.
 * B + b e_beta = D + c e_psi. Differentiating twice gives a 2x2 system for the
 * two dependent angular accelerations. A strict whole-domain elbow margin
 * ensures that these actual pin constraints can be eliminated locally. */
export function sampleFourBarPhysicalDerivatives(
  definition: CompiledFourBar,
  inputDeltaRad: number,
): FourBarPhysicalDerivatives {
  const sample = sampleFourBar(definition, inputDeltaRad, 1);
  const B = sample.inputPinMm;
  const C = sample.outputPinMm;
  const u: Vec2 = [C[0] - B[0], C[1] - B[1]];
  const v: Vec2 = [C[0] - definition.groundLengthMm, C[1]];
  const bp = sample.couplerAngularVelocityRadPerSec;
  const pp = sample.outputAngularVelocityRadPerSec;
  const a = -u[1];
  const b = v[1];
  const c = u[0];
  const d = -v[0];
  const determinant = a * d - b * c;
  if (
    Math.abs(determinant) <=
    128 * Number.EPSILON * Math.max(1, definition.couplerLengthMm * definition.outputLengthMm)
  ) {
    fail(
      'FOURBAR_PHYSICAL_SINGULAR',
      'Actual four-pin closure is numerically singular; no dependent link is frozen.',
    );
  }
  const rhs: Vec2 = [B[0] + u[0] * bp * bp - v[0] * pp * pp, B[1] + u[1] * bp * bp - v[1] * pp * pp];
  const bpp = (rhs[0] * d - b * rhs[1]) / determinant;
  const ppp = (a * rhs[1] - rhs[0] * c) / determinant;
  const Bpp: Vec2 = [-B[0], -B[1]];
  const Cpp: Vec2 = [-v[0] * pp * pp - v[1] * ppp, -v[1] * pp * pp + v[0] * ppp];
  finite([...Bpp, ...Cpp, bp, pp, bpp, ppp, determinant], 'Analytic actual four-pin derivatives');
  return {
    sample,
    inputPinSecondDerivativeMmPerRad2: Bpp,
    outputPinSecondDerivativeMmPerRad2: Cpp,
    couplerAngleFirstDerivative: bp,
    outputAngleFirstDerivative: pp,
    couplerAngleSecondDerivative: bpp,
    outputAngleSecondDerivative: ppp,
    closureDeterminantMm2: determinant,
  };
}

/** Every cuttable Part contributes to exactly one true glued body. The four
 * verified revolute pins, rather than an imposed transmission ratio, remove
 * dependent link coordinates. The remaining input q and six base coordinates
 * stay free. This is source/mass preparation, never a force or production pass. */
export async function prepareFourBarPhysicalMechanism(
  project: Project,
  mechanismId: string,
  options: FourBarPhysicalOptions,
): Promise<FourBarPhysicalPreparation> {
  const density = project.physics?.densityKgM3 ?? 700;
  const result: FourBarPhysicalPreparation = {
    kind: 'four-real-pin-linkage',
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
    independentCoordinateCount: 1,
    materialProofScope:
      'Original complete G2 world-material certificate over the actual one-coordinate pin-closure domain; a common free-base rigid transform preserves relative material separation. The dynamics backend must still certify every actual input interval and ground interval.',
    scope:
      'Full real cut-board mass, holes, thickness and 3D inertia for a free 6DOF glued frame and three actual moving four-bar links. Four proved ideal rigid pin closures eliminate dependent link coordinates; no gear ratio or output drive is imposed. Centred frictionless pins, rigid cured glue and uniform declared density are assumptions. Ready does not prove loaded dynamics, ground stability, wood strength or production success.',
  };
  const cancelled = () => Boolean(options?.signal?.aborted || options?.cancelled?.());
  try {
    if (!options || !['frame', 'external-world'].includes(options.driveReaction)) {
      fail(
        'FOURBAR_PHYSICAL_REACTION_REQUIRED',
        'Declare the actual input reaction on the frame or external world.',
      );
    }
    if (cancelled()) {
      fail('FOURBAR_PHYSICAL_CANCELLED', 'Four-bar source compilation cancelled.');
    }
    if (!Number.isFinite(density) || density <= 0) {
      fail('FOURBAR_PHYSICAL_DENSITY_INVALID', 'Uniform board density must be declared finite and positive.');
    }
    const data = project.mechanics;
    const m = data?.mechanisms.find((item) => item.id === mechanismId);
    if (!data?.g2 || !m) {
      fail('FOURBAR_PHYSICAL_SOURCE_MISSING', 'Original four-bar mechanism is missing.');
    }
    if (
      m.fourBarIds?.length !== 1 ||
      m.gearIds.length ||
      m.meshIds.length ||
      m.sliderCrankIds.length ||
      G2_MEMBER_FIELDS.some((field) => field !== 'fourBarIds' && (m[field]?.length ?? 0) > 0)
    ) {
      fail(
        'FOURBAR_PHYSICAL_TOPOLOGY_UNSUPPORTED',
        'This compiler requires exactly one real four-pin linkage, without omitted gear or other mechanism coordinates.',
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
      'Rigid body IDs',
    );
    const byPart = new Map(project.parts.map((part) => [part.id, part]));
    const byBody = new Map(data.bodies.map((body) => [body.id, body]));
    const bodies = m.bodyIds.map(
      (id) => byBody.get(id) ?? fail('FOURBAR_PHYSICAL_BODY_MISSING', 'Actual body is absent: ' + id),
    );
    for (const body of bodies) {
      unique(body.partIds, 'Body Part ownership');
      unique(body.fixedSourceJointIds, 'Body glue sources');
      if (!body.partIds.length || !body.partIds.includes(body.referencePartId)) {
        fail('FOURBAR_PHYSICAL_BODY_INVALID', 'Body must include its actual reference Part.');
      }
    }
    result.sourcePartIds = bodies.flatMap((body) => body.partIds);
    unique(result.sourcePartIds, 'All physical Part ownership');
    for (const id of result.sourcePartIds) {
      const part = byPart.get(id);
      if (!part) {
        fail('FOURBAR_PHYSICAL_PART_MISSING', 'Actual material board or pin is absent: ' + id);
      }
      const stockIssue = actualBoardStockIssue(project, part);
      if (stockIssue) {
        fail('FOURBAR_PHYSICAL_STOCK_MISSING', stockIssue);
      }
    }
    if (result.sourcePartIds.length !== project.parts.length) {
      fail(
        'FOURBAR_PHYSICAL_WORLD_UNSUPPORTED',
        'Unselected world boards cannot be omitted from the physical source.',
      );
    }
    const record = data.g2.fourBars?.find((item) => item.id === m.fourBarIds![0]);
    if (!record) {
      fail('FOURBAR_PHYSICAL_RECORD_MISSING', 'Actual four-bar record is absent.');
    }
    const shafts = m.shaftIds.map(
      (id) =>
        data.shafts.find((shaft) => shaft.id === id) ??
        fail('FOURBAR_PHYSICAL_SHAFT_MISSING', 'Actual shaft is absent: ' + id),
    );
    const input = shafts.find((shaft) => shaft.id === record.inputShaftId);
    const output = shafts.find((shaft) => shaft.id === record.outputShaftId);
    if (shafts.length !== 2 || !input || !output || input === output) {
      fail(
        'FOURBAR_PHYSICAL_SHAFT_UNSUPPORTED',
        'Four-bar requires its two distinct real ground-supported shafts.',
      );
    }
    const joints = m.motionJointIds.map(
      (id) =>
        data.motionJoints.find((joint) => joint.id === id) ??
        fail('FOURBAR_PHYSICAL_JOINT_MISSING', 'Actual pin/glue joint is absent: ' + id),
    );
    if (m.frameBodyIds.length !== 1 || !m.bodyIds.includes(m.frameBodyIds[0])) {
      fail(
        'FOURBAR_PHYSICAL_FRAME_UNSUPPORTED',
        'Use one explicit frame root connected by real glue to all support boards.',
      );
    }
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
            fail('FOURBAR_PHYSICAL_FRAME_GLUE_MISSING', 'Frame fixation lacks its actual glue records.');
          }
          const next = frameIds.has(joint.bodyAId) ? joint.bodyBId : joint.bodyAId;
          if (!m.bodyIds.includes(next)) {
            fail('FOURBAR_PHYSICAL_FRAME_MEMBER_MISSING', 'Glued frame body is outside original membership.');
          }
          frameIds.add(next);
          changed = true;
        }
      }
    }
    if (!frameIds.has(record.frameBodyId)) {
      fail(
        'FOURBAR_PHYSICAL_FRAME_DISCONNECTED',
        'Four-bar ground pivots have no proved rigid path to the selected actual frame.',
      );
    }
    const moving = [input.bodyId, record.couplerBodyId, output.bodyId];
    unique(moving, 'Three moving link bodies');
    if (
      moving.some((id) => frameIds.has(id) || !m.bodyIds.includes(id)) ||
      bodies.some((body) => !frameIds.has(body.id) && !moving.includes(body.id))
    ) {
      fail(
        'FOURBAR_PHYSICAL_BODY_UNSUPPORTED',
        'Exactly three unfixed moving links and one real frame cluster are required; no extra mass may be frozen or omitted.',
      );
    }
    if (
      joints.some(
        (joint) => joint.type === 'fixed' && (!frameIds.has(joint.bodyAId) || !frameIds.has(joint.bodyBId)),
      )
    ) {
      fail(
        'FOURBAR_PHYSICAL_FIXED_LINK_UNSUPPORTED',
        'A moving linkage member has an uncompiled rigid coupling.',
      );
    }
    const jointIds: [string, string, string, string] = [
      record.inputFrameJointId,
      record.inputCouplerJointId,
      record.couplerOutputJointId,
      record.outputFrameJointId,
    ];
    unique(jointIds, 'Four actual closure joints');
    const pins = jointIds.map(
      (id) =>
        joints.find((joint) => joint.id === id) ??
        fail('FOURBAR_PHYSICAL_PIN_MISSING', 'One of the four actual pin joints is missing: ' + id),
    );
    if (joints.some((joint) => joint.type !== 'fixed' && !jointIds.includes(joint.id))) {
      fail(
        'FOURBAR_PHYSICAL_JOINT_UNSUPPORTED',
        'An additional joint cannot be ignored during pin-closure elimination.',
      );
    }
    for (const pin of pins) {
      if (pin.type !== 'revolute') {
        fail('FOURBAR_PHYSICAL_PIN_INVALID', 'Each four-bar closure must be an actual revolute pin.');
      }
      if (pin.limitsRad !== null) {
        fail(
          'FOURBAR_PHYSICAL_STOPS_UNSUPPORTED',
          'Physical stop reactions are not part of this unrestricted four-bar mass compiler.',
        );
      }
      if (
        !pin.bearingSeats.length ||
        pin.bearingSeats.some(
          (seat) =>
            !byPart.get(seat.supportPartId)?.holes[seat.holeIndex]?.length ||
            !seat.journalPartIds.length ||
            seat.journalPartIds.some((id) => !byPart.has(id)),
        )
      ) {
        fail(
          'FOURBAR_PHYSICAL_PIN_MATERIAL_MISSING',
          'Actual bearing hole or pin journal material is missing.',
        );
      }
    }
    for (const shaft of shafts) {
      if (!shaft.journalPartIds.length || shaft.journalPartIds.some((id) => !byPart.has(id))) {
        fail('FOURBAR_PHYSICAL_SHAFT_MATERIAL_MISSING', 'Actual shaft journal material is missing.');
      }
    }
    const root = (id: string) => (frameIds.has(id) ? m.frameBodyIds[0] : id);
    const frameId = m.frameBodyIds[0];
    const expected = [
      [frameId, input.bodyId],
      [input.bodyId, record.couplerBodyId],
      [record.couplerBodyId, output.bodyId],
      [output.bodyId, frameId],
    ];
    const ref = (bodyId: string) =>
      byPart.get(byBody.get(bodyId)?.referencePartId ?? '') ??
      fail('FOURBAR_PHYSICAL_REFERENCE_MISSING', 'Actual pin-body reference board is missing.');
    const worldPins = pins.map((pin, index) => {
      const ends = [root(pin.bodyAId), root(pin.bodyBId)];
      if (!expected[index].every((id) => ends.includes(id))) {
        fail('FOURBAR_PHYSICAL_CLOSURE_MISMATCH', 'Pin endpoints do not form the actual four-link loop.');
      }
      const a = localToWorld(ref(pin.bodyAId), pin.anchorAmm);
      const b = localToWorld(ref(pin.bodyBId), pin.anchorBmm);
      if (Math.hypot(...sub(a, b)) > 1e-8) {
        fail('FOURBAR_PHYSICAL_PIN_MISMATCH', 'Two sides of a real pin do not share the same design pivot.');
      }
      return new THREE.Vector3(...a);
    });
    const [A, B, C, D] = worldPins;
    const basis = getShaftWorldFrame(project, input);
    const n = new THREE.Vector3(...basis.axisUnit);
    const ground = D.clone().sub(A).addScaledVector(n, -D.clone().sub(A).dot(n));
    if (!(ground.length() > 0)) {
      fail('FOURBAR_PHYSICAL_SINGULAR', 'Ground pivots coincide.');
    }
    const x = ground.clone().normalize();
    const y = n.clone().cross(x);
    const offset = B.clone().sub(A);
    const actualC = C.clone().sub(A);
    let theta = Math.atan2(offset.dot(y), offset.dot(x));
    if (theta < record.inputAngleRangeRad[0]) {
      theta += Math.ceil((record.inputAngleRangeRad[0] - theta) / (2 * Math.PI)) * 2 * Math.PI;
    }
    const definition = compileFourBar({ ...record, initialInputAngleRad: theta });
    const initial = sampleFourBarPhysicalDerivatives(definition, 0);
    if (
      Math.hypot(
        initial.sample.outputPinMm[0] - actualC.dot(x),
        initial.sample.outputPinMm[1] - actualC.dot(y),
      ) > 1e-8
    ) {
      fail(
        'FOURBAR_PHYSICAL_BRANCH_MISMATCH',
        'Declared four-bar branch differs from the actual boards; no output is reposed to repair it.',
      );
    }
    if (definition.fullPoseRepeatInputTurns !== '1') {
      fail(
        'FOURBAR_PHYSICAL_RANGE_UNSUPPORTED',
        'This first physical compiler needs a strictly nonsingular complete input cycle; finite working-range boundary forces require a separate backend.',
      );
    }
    const drives = m.driveIds.map(
      (id) =>
        data.drives.find((drive) => drive.id === id) ??
        fail('FOURBAR_PHYSICAL_DRIVE_MISSING', 'Actual input drive is absent.'),
    );
    if (
      drives.length !== 1 ||
      drives[0].shaftId !== input.id ||
      drives[0].jointId !== record.inputFrameJointId ||
      !Number.isFinite(drives[0].angularVelocityRadPerSec) ||
      !Number.isFinite(drives[0].torqueLimitNmm) ||
      drives[0].torqueLimitNmm <= 0
    ) {
      fail(
        'FOURBAR_PHYSICAL_DRIVE_UNSUPPORTED',
        'Only the real input shaft may have the single finite torque-limited drive.',
      );
    }
    const construction = options.construction ?? (await inspectG2Construction(project, mechanismId, options));
    result.construction = construction;
    if (!isG2ConstructionCurrent(project, construction) || construction.mechanismId !== mechanismId) {
      result.status = construction.status === 'failed' ? 'failed' : 'incomplete';
      result.code = 'FOURBAR_PHYSICAL_CONSTRUCTION_UNVERIFIED';
      result.reason =
        'The original complete board/glue/pin/stock/world-material certificate is stale, copied, incomplete or failed.';
      return result;
    }
    if (cancelled()) {
      fail('FOURBAR_PHYSICAL_CANCELLED', 'Four-bar source compilation cancelled.');
    }
    if ((project.physics?.densityKgM3 ?? 700) !== density) {
      fail('FOURBAR_PHYSICAL_SOURCE_STALE', 'Declared board density changed during source certification.');
    }
    const evidence = (kind: string, id: string) =>
      construction.evidence.some(
        (row) => row.check === kind && row.entityId === id && row.status === 'passed',
      );
    if (
      bodies.some((body) => !evidence('body-glue', body.id)) ||
      joints.some((joint) => !evidence('motion-joint', joint.id)) ||
      !evidence('four-bar', record.id)
    ) {
      fail(
        'FOURBAR_PHYSICAL_CONSTRAINT_UNVERIFIED',
        'An actual rigid body or pin closure lacks original construction proof.',
      );
    }
    const rotation = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, n));
    const inverse = rotation.clone().invert();
    const commonPoint = (point: THREE.Vector3) =>
      point.clone().sub(A).applyQuaternion(inverse).toArray() as Vec3;
    const commonPart = (part: Part): Part => {
      const e = new THREE.Euler().setFromQuaternion(inverse.clone().multiply(partQuaternion(part)));
      return {
        ...structuredClone(part),
        position: commonPoint(new THREE.Vector3(...part.position)),
        rotation: [e.x, e.y, e.z].map(THREE.MathUtils.radToDeg) as Vec3,
      };
    };
    const frameBodies = bodies.filter((body) => frameIds.has(body.id));
    const frameParts = frameBodies.flatMap((body) => body.partIds.map((id) => commonPart(byPart.get(id)!)));
    const origin = spatialBoardMass(frameParts, density).centerMm;
    const shift = (part: Part): Part => ({ ...part, position: sub(part.position, origin) });
    const shiftPoint = (point: THREE.Vector3) => sub(commonPoint(point), origin);
    result.frameBodyId = frameId;
    result.frameBodyIds = frameBodies.map((body) => body.id);
    result.baseRotationWorld = rotation.toArray() as UnitQuaternion;
    result.basePositionWorldMm = new THREE.Vector3(...origin)
      .applyQuaternion(rotation)
      .add(A)
      .toArray() as Vec3;
    const groups: { id: string; role: FourBarBodyRole; sourceBodyIds: string[]; parts: Part[] }[] = [
      { id: frameId, role: 'frame', sourceBodyIds: result.frameBodyIds, parts: frameParts.map(shift) },
      ...moving.map((id, index) => ({
        id,
        role: (['input', 'coupler', 'output'] as const)[index],
        sourceBodyIds: [id],
        parts: byBody.get(id)!.partIds.map((partId) => shift(commonPart(byPart.get(partId)!))),
      })),
    ];
    result.rigidBodies = groups.map((group) => ({ ...group, mass: spatialBoardMass(group.parts, density) }));
    const massIds = result.rigidBodies.flatMap((body) => body.mass.partIds);
    unique(massIds, 'All four-bar mass ownership');
    if (
      massIds.length !== result.sourcePartIds.length ||
      massIds.some((id) => !result.sourcePartIds.includes(id))
    ) {
      fail(
        'FOURBAR_PHYSICAL_MASS_INCOMPLETE',
        'Every actual frame, link, shaft, washer and pin must contribute once to the floating mass.',
      );
    }
    const pivots = { A: shiftPoint(A), B: shiftPoint(B), C: shiftPoint(C), D: shiftPoint(D) };
    result.pivotsFrameMm = pivots;
    result.definition = definition;
    result.coordinate = {
      index: 0,
      shaftId: input.id,
      bodyId: input.bodyId,
      closureJointIds: jointIds,
      semantics: 'one input coordinate after elimination of four actual ideal pin closures',
    };
    result.motor = {
      coordinateIndex: 0,
      shaftId: input.id,
      bodyId: input.bodyId,
      targetAngularVelocityRadPerSec: drives[0].angularVelocityRadPerSec,
      torqueLimitNmm: drives[0].torqueLimitNmm,
      velocityGainPerSec: getDriveVelocityGainPerSec(drives[0]),
    };
    const physicalBodies = result.rigidBodies;
    result.evaluateBodies = (angles) => {
      if (!Array.isArray(angles) || angles.length !== 1 || !Number.isFinite(angles[0])) {
        throw new Error('Four actual pin closures leave exactly one finite independent input coordinate.');
      }
      const state = sampleFourBarPhysicalDerivatives(definition, angles[0]);
      const sample = state.sample;
      return physicalBodies.map((group) => {
        const mass = group.mass;
        const role = group.role;
        const body: FloatingBodyKinematics = {
          id: group.id,
          partIds: [...mass.partIds],
          massKg: mass.massKg,
          centerFrameMm: [...mass.centerMm],
          rotationDeltaFrame: [0, 0, 0, 1],
          inertiaAtCenterFrameKgMm2: mass.inertiaAtCenterKgMm2.map((row) => [...row]),
          linearJacobianFrameMmPerRad: [[0, 0, 0]],
          linearJacobianDerivativeFrameMmPerRad2: [[[0, 0, 0]]],
          angularJacobianFramePerRad: [[0, 0, 0]],
          angularJacobianDerivativeFramePerRad2: [[[0, 0, 0]]],
        };
        if (role === 'frame') {
          return body;
        }
        const angle =
          role === 'input'
            ? angles[0]
            : role === 'coupler'
              ? sample.couplerAngleDeltaRad
              : sample.outputAngleDeltaRad;
        const first =
          role === 'input'
            ? 1
            : role === 'coupler'
              ? state.couplerAngleFirstDerivative
              : state.outputAngleFirstDerivative;
        const second =
          role === 'input'
            ? 0
            : role === 'coupler'
              ? state.couplerAngleSecondDerivative
              : state.outputAngleSecondDerivative;
        const pivot = role === 'input' ? pivots.A : role === 'output' ? pivots.D : pivots.B;
        const lever = rotate(sub(mass.centerMm, pivot), angle);
        const base =
          role === 'coupler'
            ? ([pivots.A[0] + sample.inputPinMm[0], pivots.A[1] + sample.inputPinMm[1], pivots.B[2]] as Vec3)
            : pivot;
        const baseFirst: Vec3 = role === 'coupler' ? [...sample.inputPinDerivativeMmPerRad, 0] : [0, 0, 0];
        const baseSecond: Vec3 =
          role === 'coupler' ? [...state.inputPinSecondDerivativeMmPerRad2, 0] : [0, 0, 0];
        body.centerFrameMm = add(base, lever);
        body.inertiaAtCenterFrameKgMm2 = rotateTensor(mass.inertiaAtCenterKgMm2, angle);
        body.rotationDeltaFrame = new THREE.Quaternion()
          .setFromAxisAngle(new THREE.Vector3(0, 0, 1), angle)
          .toArray() as UnitQuaternion;
        body.linearJacobianFrameMmPerRad[0] = add(baseFirst, scale(turn(lever), first));
        body.linearJacobianDerivativeFrameMmPerRad2[0][0] = add(
          baseSecond,
          add(scale(turn(turn(lever)), first * first), scale(turn(lever), second)),
        );
        body.angularJacobianFramePerRad[0] = [0, 0, first];
        body.angularJacobianDerivativeFramePerRad2[0][0] = [0, 0, second];
        return body;
      });
    };
    result.certifyInputRange = (from, to) => certifyFourBarInputRange(definition, from, to);
    result.pointMotionBounds = (bodyId, p, delta) => {
      finite([...p, delta], 'Actual material-point bound');
      const body = physicalBodies.find((body) => body.id === bodyId);
      if (!body) {
        throw new Error('Point bounds require an actual compiled four-bar body.');
      }
      if (body.role === 'frame') {
        return { norm: Math.hypot(...p), first: 0, second: 0 };
      }
      const pivot = body.role === 'output' ? pivots.D : body.role === 'coupler' ? pivots.B : pivots.A;
      const radius = Math.hypot(p[0] - pivot[0], p[1] - pivot[1]);
      const speed =
        body.role === 'input'
          ? 1
          : body.role === 'coupler'
            ? definition.maximumCouplerAngularSpeedPerInputRad
            : definition.maximumOutputAngularSpeedPerInputRad;
      const acceleration =
        body.role === 'input'
          ? 0
          : body.role === 'coupler'
            ? definition.maximumCouplerAngularAccelerationPerInputRad2
            : definition.maximumOutputAngularAccelerationPerInputRad2;
      const orbit = body.role === 'coupler' ? definition.inputLengthMm : 0;
      const center = body.role === 'output' ? pivots.D : pivots.A;
      const bounds = {
        norm: Math.hypot(center[0], center[1], p[2]) + orbit + radius,
        first: (orbit + radius * speed) * Math.abs(delta),
        second: (orbit + radius * (speed * speed + acceleration)) * delta * delta,
      };
      finite(Object.values(bounds), 'Whole-domain four-bar material point bounds');
      return bounds;
    };
    assembleFloatingMass(result.evaluateBodies([0]), result.baseRotationWorld, Array(7).fill(0));
    if (!isG2ConstructionCurrent(project, construction) || cancelled()) {
      fail(
        'FOURBAR_PHYSICAL_SOURCE_STALE',
        'Source changed or compilation cancelled before registering complete board mass.',
      );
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
      result.coordinate,
      result.motor,
      result.pivotsFrameMm,
    ]) {
      freeze(value);
    }
    return Object.freeze(result);
  } catch (error) {
    const e = error as { code?: string; message?: string };
    result.code =
      error instanceof FourBarError
        ? 'FOURBAR_PHYSICAL_' + error.code.toUpperCase()
        : (e.code ?? 'FOURBAR_PHYSICAL_EXCEPTION');
    result.reason = e.message ?? String(error);
    result.status = /UNSUPPORTED|UNVERIFIED|STALE|CANCELLED|EXCEPTION|UNREACHABLE|SINGULAR/.test(result.code)
      ? 'incomplete'
      : 'failed';
    result.evaluateBodies = undefined;
    result.pointMotionBounds = undefined;
    result.certifyInputRange = undefined;
    return result;
  }
}

export function isFourBarPhysicalPreparationCurrent(
  project: Project,
  prepared: FourBarPhysicalPreparation,
): boolean {
  const capability = capabilities.get(prepared);
  return Boolean(
    capability &&
    prepared.status === 'ready' &&
    prepared.physicalPassed === false &&
    prepared.construction === capability.construction &&
    prepared.sourceDigest === capability.construction.sourceDigest &&
    (project.physics?.densityKgM3 ?? 700) === capability.density &&
    isG2ConstructionCurrent(project, capability.construction),
  );
}
