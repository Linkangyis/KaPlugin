import * as THREE from 'three';
import { EditorError, type Part, type Project, type Vec3 } from '../core/types';
import { localToWorld, normalizeProfile, partQuaternion } from '../core/geometry';
import { inspectMechanismConstruction, getShaftWorldFrame } from './inspection';
import type { MechanismConstructionReport } from './inspection-types';
import { assertGearGeneration, stableGenerationJSON } from './generation-stamp';
import { assertG2Generation } from './g2-commands';
import {
  createEmptyMechanics,
  mechanicsEntities,
  requiredMechanicsFeatures,
  type BoardBody,
  type BoardShaft,
  type MechanismRecord,
  type MotionJointRecord,
} from './model';
import { G2_COLLECTIONS, G2_MEMBER_FIELDS, type InternalGearRecord } from './g2-model';
import {
  compileInternalGearPair,
  compileRackPinion,
  compileStandardPlanetary,
  sampleInternalGearPair,
  sampleRackPinion,
  sampleStandardPlanetary,
  type CompiledInternalGearPair,
  type CompiledRackPinion,
  type CompiledStandardPlanetary,
  type G2AngularState,
  type G2ExactRatio,
} from './g2-kinematics';
import type { MechanismPartPose, MechanismPivotMotion, MechanismAngularRange } from './runtime';
import type { GearSample, ShaftSample } from './kinematics';
import { compileFourBar, sampleFourBar, certifyFourBarInputRange, type CompiledFourBar } from './purefourbar';
import {
  compileCamFollower,
  sampleCamFollower,
  releaseCamFollower,
  type CompiledCamFollower,
} from './inline-cam-kinematics';
import type { DerivedMechanismBoundaryInput } from './composed-runtime';

export interface G2PartMotion {
  partId: string;
  rigidGroupId: string;
  kind:
    | 'fixed'
    | 'fixed-axis'
    | 'slider'
    | 'orbiting-axis'
    | 'nonlinear-axis'
    | 'floating-link'
    | 'rolling-follower';
  axisUnit: Vec3;
  axialRangeMm: [number, number];
  completeCycleBoundsWorldMm: { min: Vec3; max: Vec3 };
  maximumPointSpeedMmPerInputRad: number;
  maximumPointAccelerationMmPerInputRad2: number;
  maximumPointDeviationFromIdealPlaneMm: number;
  rotation?: { centerWorldMm: Vec3; angleRatioToInput: number };
  translation?: { axisUnit: Vec3; minimumMm: number; maximumMm: number };
  orbit?: {
    centerWorldMm: Vec3;
    initialAxisWorldMm: Vec3;
    carrierAngleRatioToInput: number;
    absoluteSpinRatioToInput: number;
  };
}
export interface G2RuntimeSample {
  model: 'ideal-kinematics';
  projectId: string;
  sourceRevision: number;
  mechanismId: string;
  timeSec: number;
  inputAngleDeltaRad: number;
  poses: ReadonlyMap<string, MechanismPartPose>;
  shafts: ShaftSample[];
  gears: GearSample[];
  /** A linear rack has no nonzero full-board repeat. Never invent a loop. */
  fullPoseRepeatInputTurns: string | null;
  inputWorkingRangeRad: [number, number] | null;
  members: G2AngularState[];
  rack?: { partId: string; positionMm: number; displacementMm: number; velocityMmPerSec: number };
  assumptions: string;
  driveCycleInputTurns?: string;
  camFollower?: {
    camId: string;
    camPartId: string;
    followerBodyId: string;
    rollerBodyId: string;
    liftMm: number;
    displacementMm: number;
    velocityMmPerSec: number;
    rollerSpinErrorBoundRad: number;
  };
}
export interface PreparedG2Runtime {
  readonly projectId: string;
  readonly sourceRevision: number;
  readonly mechanismId: string;
  readonly disposed: boolean;
  readonly kind:
    | 'rack-pinion'
    | 'fixed-centre-internal-pair'
    | 'standard-coaxial-planetary'
    | 'four-bar'
    | 'inline-roller-cam-follower'
    | 'composed-gear-driven';
  readonly definition:
    | CompiledRackPinion
    | CompiledInternalGearPair
    | CompiledStandardPlanetary
    | CompiledFourBar
    | CompiledCamFollower
    | {
        kind: 'composed-gear-driven';
        downstreamKind: PreparedG2Runtime['kind'];
        boundary: DerivedMechanismBoundaryInput;
      };
  readonly inputWorkingRangeRad: [number, number] | null;
  readonly driveCycleInputTurns?: string;
  readonly boardSourceReport: MechanismConstructionReport;
  sample(timeSec: number): G2RuntimeSample;
  sampleAtInputAngle(
    inputAngleDeltaRad: number,
    inputAngularVelocityRadPerSec?: number,
    timeSec?: number,
  ): G2RuntimeSample;
  reset(): G2RuntimeSample;
  describeMotion(): readonly G2PartMotion[];
  describePivots(): readonly G2PivotMotion[];
  describePrescribedContacts(): readonly G2CamContact[];
  describeVerifiedGearPairs?(): readonly G2VerifiedGearPair[];
  certifyAngularLimits(inputAngleFromRad: number, inputAngleToRad: number): MechanismAngularRange;
  dispose(): void;
}
export interface G2PivotMotion extends Omit<MechanismPivotMotion, 'proof'> {
  proof:
    'fixed-bearing-axis' | 'planet-carrier-pin-closure' | 'four-bar-pin-closure' | 'cam-follower-pin-closure';
}
export interface G2CamContact {
  camPartId: string;
  rollerPartIds: string[];
  nominalRollerRadiusMm: number;
  proof: 'convex-cam-curve-and-inscribed-roller';
  scope: string;
}
export interface G2VerifiedGearPair {
  meshId: string;
  partIds: [string, string];
  guaranteedClearanceMm: number | null;
  proof: 'actual-supported-affine-working-mesh-full-cycle';
  scope: string;
}
type Binding = {
  id: string;
  position: THREE.Vector3;
  rotation: Vec3;
  quaternion: THREE.Quaternion;
  visible: boolean;
};
type Cluster = { id: string; bodyIds: string[]; bindings: Binding[]; fixed: boolean };
type Motion = {
  clusterId: string;
  coefficient: number;
  center: THREE.Vector3;
  kind: 'fixed-axis' | 'slider' | 'orbiting-axis';
  direction?: THREE.Vector3;
  limits?: [number, number];
  orbitCenter?: THREE.Vector3;
  orbitCoefficient?: number;
};
type Axis = {
  shaft: BoardShaft;
  clusterId: string;
  center: THREE.Vector3;
  direction: THREE.Vector3;
  sign: number;
};
type Scope = { project: Project; mechanism: MechanismRecord; bodies: BoardBody[]; parts: Part[] };
const EPS = 1e-8;
const AXIS_EPS = 1e-12;
const TAU = 2 * Math.PI;
const v = (p: Vec3) => new THREE.Vector3(...p);
const numeric = (ratio: G2ExactRatio) => Number(ratio.numerator) / Number(ratio.denominator);
const direction = (part: Part, p: Vec3) => v(p).applyQuaternion(partQuaternion(part));
const phase = (zero: THREE.Vector3, x: THREE.Vector3, n: THREE.Vector3) =>
  Math.atan2(n.dot(zero.clone().cross(x)), zero.dot(x));
const wrap = (n: number) => Math.atan2(Math.sin(n), Math.cos(n));
const frozen = <T>(value: T): T => {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) {
      frozen(child);
    }
    Object.freeze(value);
  }
  return value;
};
function requireOne<T extends { id: string }>(items: readonly T[], id: string, label: string): T {
  const found = items.filter((item) => item.id === id);
  if (found.length !== 1) {
    throw new EditorError('G2_INVALID_REFERENCE', `${label}必须存在且ID唯一：${id}`);
  }
  return found[0];
}
function parallel(a: THREE.Vector3, b: THREE.Vector3, label: string) {
  if (a.clone().cross(b).length() > AXIS_EPS) {
    throw new EditorError('G2_NONPARALLEL_AXIS', `${label}不是受支持的严格平行轴/板面`);
  }
}
function close(a: THREE.Vector3, b: THREE.Vector3, label: string) {
  if (a.distanceTo(b) > Math.min(EPS, 64 * Number.EPSILON * Math.max(1, a.length(), b.length()))) {
    throw new EditorError('G2_ANCHOR_MISMATCH', `${label}真实设计锚点未重合`);
  }
}
function scope(project: Project, id: string): Scope {
  const m = project.mechanics;
  if (!m?.g2 || m.g2.schemaVersion !== 1) {
    throw new EditorError('G2_NOT_PRESENT', '工程没有受支持的G2数据');
  }
  const mechanism = requireOne(m.mechanisms, id, '机构');
  const bodies = mechanism.bodyIds.map((id) => requireOne(m.bodies, id, '真实刚体'));
  for (const [field, members] of Object.entries(mechanism)) {
    if (Array.isArray(members) && new Set(members).size !== members.length) {
      throw new EditorError('G2_INVALID_REFERENCE', '机构成员引用不能重复', { field });
    }
  }
  const partIds = new Set(bodies.flatMap((body) => body.partIds));
  const parts = [...partIds].map((id) => requireOne(project.parts, id, '真实板件'));
  const allEntities = [
    project,
    ...project.parts,
    ...project.modules,
    ...project.joints,
    ...project.materials,
    ...project.assets,
    ...project.steps,
    ...project.cameras,
    ...(project.stocks ?? []),
    ...mechanicsEntities(m),
  ];
  const counts = new Map<string, number>();
  for (const entity of allEntities) {
    counts.set(entity.id, (counts.get(entity.id) ?? 0) + 1);
  }
  const selectedIds = [
    id,
    ...parts.map((p) => p.id),
    ...mechanism.bodyIds,
    ...mechanism.shaftIds,
    ...mechanism.gearIds,
    ...mechanism.motionJointIds,
    ...mechanism.driveIds,
    ...mechanism.generatedModuleIds,
    ...G2_MEMBER_FIELDS.flatMap((field) => mechanism[field] ?? []),
  ];
  for (const selectedId of selectedIds) {
    if (counts.get(selectedId) !== 1) {
      throw new EditorError('G2_INVALID_REFERENCE', '选定成员ID在整个工程中必须唯一', { id: selectedId });
    }
  }
  for (const partId of partIds) {
    if (m.bodies.filter((body) => body.partIds.includes(partId)).length !== 1) {
      throw new EditorError('G2_PART_OWNERSHIP', '真实板件不能同时属于工程其它body', { partId });
    }
  }
  if (!bodies.length || !mechanism.frameBodyIds.length || mechanism.driveIds.length !== 1) {
    throw new EditorError('G2_SCOPE_INCOMPLETE', 'G2运行需要真实机架、板件刚体和恰好一个明确输入');
  }
  if (
    mechanism.sliderCrankIds.length ||
    mechanism.meshIds.length ||
    (mechanism.camIds?.length && !mechanism.camFollowerIds?.length)
  ) {
    throw new EditorError(
      'G2_COMPOSITE_UNSUPPORTED',
      '当前G2闭环尚不支持与G1齿轮图/滑块或未绑定凸轮混合，不能冻结未解的自由度',
    );
  }
  for (const part of parts) {
    if (
      !Array.isArray(part.position) ||
      part.position.length !== 3 ||
      !Array.isArray(part.rotation) ||
      part.rotation.length !== 3 ||
      ![...part.position, ...part.rotation, part.thickness].every(Number.isFinite) ||
      part.thickness <= 0
    ) {
      throw new EditorError('G2_INVALID_PART', '真实板件位姿/厚度无效', { partId: part.id });
    }
    normalizeProfile(part);
  }
  for (const generated of m.generatedModules) {
    if (
      generated.partIds.some((id) => partIds.has(id)) &&
      !mechanism.generatedModuleIds.includes(generated.id)
    ) {
      throw new EditorError('G2_SCOPE_INCOMPLETE', '机构遗漏所选板件的实际生成模组，不能跳过配方SHA', {
        generatedModuleId: generated.id,
      });
    }
  }
  return { project, mechanism, bodies, parts };
}
function signature(s: Scope): string {
  const m = s.project.mechanics!;
  const g2 = m.g2!;
  const chosen = Object.fromEntries(
    G2_COLLECTIONS.map((key, index) => [
      key,
      (s.mechanism[G2_MEMBER_FIELDS[index]] ?? []).map((id) =>
        requireOne(g2[key] as Array<{ id: string }>, id, 'G2成员'),
      ),
    ]),
  );
  return stableGenerationJSON({
    mechanism: s.mechanism,
    bodies: s.bodies,
    shafts: m.shafts.filter((item) => s.mechanism.shaftIds.includes(item.id)),
    joints: m.motionJoints.filter((item) => s.mechanism.motionJointIds.includes(item.id)),
    gears: m.gears.filter((item) => s.mechanism.gearIds.includes(item.id)),
    drives: m.drives.filter((item) => s.mechanism.driveIds.includes(item.id)),
    generated: m.generatedModules.filter((item) => s.mechanism.generatedModuleIds.includes(item.id)),
    g2: chosen,
    manufacturing: s.project.manufacturing ?? null,
    defaults: { thickness: s.project.settings.defaultThickness, clearance: s.project.settings.clearance },
    stocks: s.project.stocks ?? [],
    namespace: [
      s.project.id,
      ...s.project.parts.map((p) => p.id),
      ...s.project.joints.map((j) => j.id),
      ...s.project.modules.map((m) => m.id),
      ...s.project.materials.map((m) => m.id),
      ...s.project.assets.map((a) => a.id),
      ...s.project.steps.map((s) => s.id),
      ...s.project.cameras.map((c) => c.id),
      ...(s.project.stocks ?? []).map((s) => s.id),
      ...mechanicsEntities(m).map((e) => e.id),
    ],
    allRelevantOwners: m.bodies.filter((body) =>
      body.partIds.some((id) => s.parts.some((part) => part.id === id)),
    ),
    allRelevantGenerated: m.generatedModules.filter((module) =>
      module.partIds.some((id) => s.parts.some((part) => part.id === id)),
    ),
    sourceJoints: s.project.joints.filter((joint) =>
      s.parts.some((part) => part.id === joint.partA || part.id === joint.partB),
    ),
    parts: s.parts.map((part) => ({
      id: part.id,
      outline: part.outline,
      holes: part.holes,
      thickness: part.thickness,
      position: part.position,
      rotation: part.rotation,
      stockId: part.stockId ?? null,
    })),
  });
}
/** Exact source-only snapshot for proof freshness. Assets are never cloned. A
 * whole-world certificate additionally guards every other actual board. */
export function g2CurrentSourceSignature(project: Project, mechanismId: string): string {
  return stableGenerationJSON({
    runtimeSource: signature(scope(project, mechanismId)),
    allWorldParts: project.parts.map((part) => ({
      id: part.id,
      outline: part.outline,
      holes: part.holes,
      thickness: part.thickness,
      position: part.position,
      rotation: part.rotation,
      stockId: part.stockId ?? null,
    })),
    sourceJoints: project.joints,
  });
}
/** Check only the existing board-support subproblem; all omitted gear equations
 * are separately verified below. This projected report is NEVER an original
 * mechanism/assembly connection certificate. It creates no virtual Parts. */
async function boardSources(s: Scope): Promise<MechanismConstructionReport> {
  const m = s.project.mechanics!;
  const data = createEmptyMechanics();
  const choose = <T extends { id: string }>(records: T[], ids: string[]) =>
    ids.map((id) => requireOne(records, id, '板轴来源'));
  data.bodies = s.bodies;
  data.shafts = choose(m.shafts, s.mechanism.shaftIds);
  data.motionJoints = choose(m.motionJoints, s.mechanism.motionJointIds);
  data.drives = choose(m.drives, s.mechanism.driveIds);
  data.generatedModules = choose(m.generatedModules, s.mechanism.generatedModuleIds);
  data.migrationWarnings = m.migrationWarnings;
  data.mechanisms = [
    {
      id: s.mechanism.id,
      name: s.mechanism.name,
      bodyIds: [...s.mechanism.bodyIds],
      shaftIds: [...s.mechanism.shaftIds],
      gearIds: [],
      meshIds: [],
      motionJointIds: [...s.mechanism.motionJointIds],
      driveIds: [...s.mechanism.driveIds],
      sliderCrankIds: [],
      generatedModuleIds: [...s.mechanism.generatedModuleIds],
      frameBodyIds: [...s.mechanism.frameBodyIds],
    },
  ];
  data.requiredFeatures = requiredMechanicsFeatures(data);
  const report = await inspectMechanismConstruction({ ...s.project, mechanics: data }, s.mechanism.id);
  if (report.status !== 'passed') {
    throw new EditorError(
      'G2_BOARD_CONSTRUCTION_UNVERIFIED',
      '实际板轴/孔座/挡圈/滑轨/胶面没有通过，不能只根据齿比运转',
      { diagnostics: report.diagnostics },
    );
  }
  report.scope =
    'G2现有板件支撑分项：投影省略的齿轮方程/G2成员须另核验；此报告不能作为原工程完整机构或连通放行。' +
    report.scope;
  return frozen(report);
}

class Runtime implements PreparedG2Runtime {
  private dead = false;
  get disposed() {
    return this.dead;
  }
  constructor(
    readonly projectId: string,
    readonly sourceRevision: number,
    readonly mechanismId: string,
    readonly definition: CompiledRackPinion | CompiledInternalGearPair | CompiledStandardPlanetary,
    readonly boardSourceReport: MechanismConstructionReport,
    private source: WeakRef<Project>,
    private clusters: Cluster[],
    private motions: Motion[],
    private axes: Axis[],
    private normal: THREE.Vector3,
    private driveOmega: number,
    private gearShaftIds: Map<string, string | null>,
    private jointFrames: {
      joint: MotionJointRecord;
      a: string;
      b: string;
      sign: number;
      linearCoefficient?: number;
    }[],
    private bounds: G2PartMotion[],
    private pivots: G2PivotMotion[],
    readonly inputWorkingRangeRad: [number, number] | null,
  ) {}
  get kind() {
    return this.definition.kind;
  }
  private alive() {
    if (this.dead) {
      throw new EditorError('G2_RUNTIME_DISPOSED', 'G2运行态已关闭');
    }
    const p = this.source.deref();
    if (p && (p.id !== this.projectId || p.revision !== this.sourceRevision)) {
      throw new EditorError('G2_RUNTIME_STALE', '源工程版本已改变，不能继续旧运行态');
    }
  }
  sample(timeSec: number) {
    if (!Number.isFinite(timeSec)) {
      throw new EditorError('INVALID_ARGUMENT', '时间须有限');
    }
    return this.sampleAtInputAngle(timeSec * this.driveOmega, this.driveOmega, timeSec);
  }
  reset() {
    return this.sampleAtInputAngle(0, 0, 0);
  }
  describeMotion() {
    this.alive();
    return this.bounds;
  }
  describePivots() {
    this.alive();
    return this.pivots;
  }
  describePrescribedContacts(): readonly G2CamContact[] {
    this.alive();
    return [];
  }
  certifyAngularLimits(from: number, to: number): MechanismAngularRange {
    this.alive();
    if (![from, to].every(Number.isFinite)) {
      throw new EditorError('INVALID_ARGUMENT', '角区间须有限');
    }
    const result: MechanismAngularRange = { status: 'passed', inputRangeRad: [from, to], constraints: [] };
    const k = (id: string) =>
      this.motions.find((m) => m.clusterId === id)?.kind === 'slider'
        ? 0
        : (this.motions.find((m) => m.clusterId === id)?.coefficient ?? 0);
    for (const frame of this.jointFrames) {
      if (frame.joint.type === 'revolute' && frame.joint.limitsRad) {
        const ratio = frame.sign * (k(frame.b) - k(frame.a));
        const values = [ratio * from, ratio * to];
        const bounded: [number, number] = [Math.min(...values), Math.max(...values)];
        const limits = frame.joint.limitsRad;
        const certified = bounded[0] >= limits[0] - 1e-10 && bounded[1] <= limits[1] + 1e-10;
        result.constraints.push({
          jointId: frame.joint.id,
          limitsRad: [...limits],
          boundedRelativeAngleRad: bounded,
          certified,
        });
        if (!certified) {
          result.status = 'incomplete';
          result.reason = `真实转动副 ${frame.joint.id} 的完整相对角界超过限位，不能视为整周期通过`;
        }
      }
    }
    for (const frame of this.jointFrames) {
      if (frame.joint.type === 'prismatic') {
        const coordinates = [frame.linearCoefficient! * from, frame.linearCoefficient! * to];
        if (
          Math.min(...coordinates) < frame.joint.limitsMm[0] - EPS ||
          Math.max(...coordinates) > frame.joint.limitsMm[1] + EPS
        ) {
          result.status = 'incomplete';
          result.reason = `真实滑动副 ${frame.joint.id} 的工作范围超出声明行程`;
        }
      }
    }
    return result;
  }
  sampleAtInputAngle(input: number, omega = this.driveOmega, timeSec = 0): G2RuntimeSample {
    this.alive();
    if (![input, omega, timeSec].every(Number.isFinite)) {
      throw new EditorError('INVALID_ARGUMENT', '输入角/速度/时间须有限');
    }
    let members: G2AngularState[];
    let rack: G2RuntimeSample['rack'];
    if (this.definition.kind === 'rack-pinion') {
      const state = sampleRackPinion(this.definition, input, omega);
      members = [state.pinion];
      rack = {
        partId: this.definition.rackId,
        positionMm: state.rackPositionMm,
        displacementMm: state.rackDisplacementMm,
        velocityMmPerSec: state.rackVelocityMmPerSec,
      };
    } else if (this.definition.kind === 'fixed-centre-internal-pair') {
      const state = sampleInternalGearPair(this.definition, input, omega);
      members = [state.pinion, state.ring];
    } else {
      const state = sampleStandardPlanetary(this.definition, input, omega);
      members = [state.sun, state.ring, state.carrier, ...state.planets];
    }
    const change = new Map<string, { q: THREE.Quaternion; t: THREE.Vector3 }>();
    const angles = new Map<string, number>();
    for (const motion of this.motions) {
      if (motion.kind === 'slider') {
        const displacement = motion.coefficient * input;
        if (displacement < motion.limits![0] - EPS || displacement > motion.limits![1] + EPS) {
          throw new EditorError('G2_RACK_RANGE', '齿条运动超过真实导轨');
        }
        change.set(motion.clusterId, {
          q: new THREE.Quaternion(),
          t: motion.direction!.clone().multiplyScalar(displacement),
        });
        angles.set(motion.clusterId, 0);
      } else {
        const delta = motion.coefficient * input;
        const q = new THREE.Quaternion().setFromAxisAngle(this.normal, delta);
        const current =
          motion.kind === 'orbiting-axis'
            ? motion.center
                .clone()
                .sub(motion.orbitCenter!)
                .applyAxisAngle(this.normal, motion.orbitCoefficient! * input)
                .add(motion.orbitCenter!)
            : motion.center;
        change.set(motion.clusterId, { q, t: current.clone().sub(motion.center.clone().applyQuaternion(q)) });
        angles.set(motion.clusterId, delta);
      }
    }
    for (const frame of this.jointFrames) {
      if (frame.joint.type === 'revolute' && frame.joint.limitsRad) {
        const relative = frame.sign * ((angles.get(frame.b) ?? 0) - (angles.get(frame.a) ?? 0));
        if (relative < frame.joint.limitsRad[0] - 1e-10 || relative > frame.joint.limitsRad[1] + 1e-10) {
          throw new EditorError('G2_ROTATION_LIMIT', '真实转动副超过声明限位', {
            motionJointId: frame.joint.id,
          });
        }
      }
    }
    for (const frame of this.jointFrames) {
      if (frame.joint.type === 'prismatic') {
        const coordinate = frame.linearCoefficient! * input;
        if (coordinate < frame.joint.limitsMm[0] - EPS || coordinate > frame.joint.limitsMm[1] + EPS) {
          throw new EditorError('G2_PRISMATIC_LIMIT', '真实滑动副超过声明有限行程', {
            motionJointId: frame.joint.id,
          });
        }
      }
    }
    const poses = new Map<string, MechanismPartPose>();
    for (const cluster of this.clusters) {
      for (const binding of cluster.bindings) {
        const transform = change.get(cluster.id);
        const p = transform
          ? binding.position.clone().applyQuaternion(transform.q).add(transform.t)
          : binding.position;
        const q = transform ? transform.q.clone().multiply(binding.quaternion) : binding.quaternion;
        if (![...p.toArray(), ...q.toArray()].every(Number.isFinite)) {
          throw new EditorError('G2_NUMERIC_POSE', 'G2实际板件姿态超出有限范围', { partId: binding.id });
        }
        const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
        poses.set(binding.id, {
          position: p.toArray() as Vec3,
          rotation:
            input === 0 ? [...binding.rotation] : ([e.x, e.y, e.z].map(THREE.MathUtils.radToDeg) as Vec3),
          quaternion: q.toArray() as [number, number, number, number],
          visible: binding.visible,
          dimmed: false,
          active: !cluster.fixed,
        });
      }
    }
    const shafts = this.axes.map((axis) => {
      const motion = this.motions.find((m) => m.clusterId === axis.clusterId);
      const coefficient = motion?.kind === 'slider' ? 0 : (motion?.coefficient ?? 0) * axis.sign;
      const angleRad = axis.shaft.initialAngleRad + coefficient * input;
      const angularVelocityRadPerSec = coefficient * omega;
      const rpm = (angularVelocityRadPerSec * 60) / TAU;
      if (![angleRad, angularVelocityRadPerSec, rpm].every(Number.isFinite)) {
        throw new EditorError('G2_NUMERIC_POSE', 'G2真实轴运动量超出有限范围', { shaftId: axis.shaft.id });
      }
      return { id: axis.shaft.id, angleRad, angularVelocityRadPerSec, rpm };
    });
    const gears: GearSample[] = members.flatMap((member) => {
      const shaftId = this.gearShaftIds.get(member.id);
      const teeth =
        this.definition.kind === 'rack-pinion'
          ? this.definition.pinion.teeth
          : this.definition.kind === 'fixed-centre-internal-pair'
            ? member.id === this.definition.ring.id
              ? this.definition.ring.teeth
              : this.definition.pinion.teeth
            : member.id === this.definition.sun.id
              ? this.definition.sun.teeth
              : member.id === this.definition.ring.id
                ? this.definition.ring.teeth
                : this.definition.planet.teeth;
      return shaftId ? [{ ...member, shaftId, teeth }] : [];
    });
    return {
      model: 'ideal-kinematics',
      projectId: this.projectId,
      sourceRevision: this.sourceRevision,
      mechanismId: this.mechanismId,
      timeSec,
      inputAngleDeltaRad: input,
      poses,
      shafts,
      gears,
      members,
      ...(rack ? { rack } : {}),
      fullPoseRepeatInputTurns:
        this.definition.kind === 'rack-pinion' ? null : this.definition.fullPoseRepeatInputTurns,
      inputWorkingRangeRad: this.inputWorkingRangeRad,
      assumptions:
        'G2理想运行：真实板件与板轴支撑/胶面已核验，固定成员须实际接入机架；planet centre随载体孔公转且板件绝对自转，设计坐标未改。未计算真实齿面受载、摩擦、机架自由世界或材料强度，不能作为生产放行。',
    };
  }
  dispose() {
    if (this.dead) {
      return;
    }
    this.dead = true;
    this.clusters.length = this.motions.length = this.axes.length = this.jointFrames.length = 0;
    this.bounds = [];
    this.pivots = [];
    this.gearShaftIds.clear();
  }
}

type FourRole = 'input' | 'coupler' | 'output';
class FourBarRuntime implements PreparedG2Runtime {
  private dead = false;
  get disposed() {
    return this.dead;
  }
  readonly kind = 'four-bar' as const;
  readonly inputWorkingRangeRad: [number, number] | null;
  constructor(
    readonly projectId: string,
    readonly sourceRevision: number,
    readonly mechanismId: string,
    readonly definition: CompiledFourBar,
    readonly boardSourceReport: MechanismConstructionReport,
    private source: WeakRef<Project>,
    private clusters: Cluster[],
    private axes: Axis[],
    private roles: Map<string, FourRole>,
    private n: THREE.Vector3,
    private x: THREE.Vector3,
    private y: THREE.Vector3,
    private A: THREE.Vector3,
    private B: THREE.Vector3,
    private D: THREE.Vector3,
    private omega: number,
    private jointFrames: {
      id: string;
      a: string;
      b: string;
      sign: number;
      limits: [number, number] | null;
    }[],
    private bounds: G2PartMotion[],
    private pivots: G2PivotMotion[],
    private memberIds: [string, string, string],
  ) {
    this.inputWorkingRangeRad = definition.inputWorkingRangeRad;
  }
  private alive() {
    if (this.dead) {
      throw new EditorError('G2_RUNTIME_DISPOSED', '四杆运行态已关闭');
    }
    const p = this.source.deref();
    if (p && p.revision !== this.sourceRevision) {
      throw new EditorError('G2_RUNTIME_STALE', '真实四杆源版本已变化');
    }
  }
  sample(timeSec: number) {
    return this.sampleAtInputAngle(timeSec * this.omega, this.omega, timeSec);
  }
  reset() {
    return this.sampleAtInputAngle(0, 0);
  }
  describeMotion() {
    this.alive();
    return this.bounds;
  }
  describePivots() {
    this.alive();
    return this.pivots;
  }
  describePrescribedContacts(): readonly G2CamContact[] {
    this.alive();
    return [];
  }
  private state(input: number, omega = 0) {
    const state = sampleFourBar(this.definition, input, omega);
    const deltas = { input, coupler: state.couplerAngleDeltaRad, output: state.outputAngleDeltaRad };
    const velocities = {
      input: omega,
      coupler: state.couplerAngularVelocityRadPerSec,
      output: state.outputAngularVelocityRadPerSec,
    };
    return { state, deltas, velocities };
  }
  certifyAngularLimits(from: number, to: number): MechanismAngularRange {
    this.alive();
    const reach = certifyFourBarInputRange(this.definition, from, to);
    const result: MechanismAngularRange = {
      status: reach.status,
      inputRangeRad: [from, to],
      constraints: [],
      ...(reach.reason ? { reason: reach.reason } : {}),
    };
    if (reach.status !== 'passed') {
      return result;
    }
    const midpoint = from + (to - from) / 2;
    const state = this.state(midpoint);
    const half = Math.abs(to - from) / 2;
    const speed = (role?: FourRole) =>
      role === 'input'
        ? 1
        : role === 'coupler'
          ? this.definition.maximumCouplerAngularSpeedPerInputRad
          : role === 'output'
            ? this.definition.maximumOutputAngularSpeedPerInputRad
            : 0;
    for (const frame of this.jointFrames) {
      if (frame.limits) {
        const a = this.roles.get(frame.a);
        const b = this.roles.get(frame.b);
        const center = frame.sign * ((b ? state.deltas[b] : 0) - (a ? state.deltas[a] : 0));
        const uncertainty = (speed(a) + speed(b)) * half;
        const bounded: [number, number] = [center - uncertainty, center + uncertainty];
        const certified =
          bounded.every(Number.isFinite) &&
          bounded[0] >= frame.limits[0] - 1e-10 &&
          bounded[1] <= frame.limits[1] + 1e-10;
        result.constraints.push({
          jointId: frame.id,
          limitsRad: [...frame.limits],
          boundedRelativeAngleRad: bounded,
          certified,
        });
        if (!certified) {
          result.status = 'incomplete';
          result.reason = `真实四杆销副 ${frame.id} 的完整相对角范围未获得限位证书`;
        }
      }
    }
    return result;
  }
  sampleAtInputAngle(input: number, omega = this.omega, timeSec = 0): G2RuntimeSample {
    this.alive();
    if (![input, omega, timeSec].every(Number.isFinite)) {
      throw new EditorError('G2_NUMERIC_POSE', '四杆输入须有限');
    }
    const { state, deltas, velocities } = this.state(input, omega);
    const B = this.A.clone()
      .addScaledVector(this.x, state.inputPinMm[0])
      .addScaledVector(this.y, state.inputPinMm[1])
      .addScaledVector(this.n, this.B.clone().sub(this.A).dot(this.n));
    const qInput = new THREE.Quaternion().setFromAxisAngle(this.n, input);
    const qOutput = new THREE.Quaternion().setFromAxisAngle(this.n, deltas.output);
    const qCoupler = new THREE.Quaternion().setFromAxisAngle(this.n, deltas.coupler);
    const transforms = {
      input: { q: qInput, t: this.A.clone().sub(this.A.clone().applyQuaternion(qInput)) },
      output: { q: qOutput, t: this.D.clone().sub(this.D.clone().applyQuaternion(qOutput)) },
      coupler: { q: qCoupler, t: B.sub(this.B.clone().applyQuaternion(qCoupler)) },
    };
    for (const frame of this.jointFrames) {
      if (frame.limits) {
        const a = this.roles.get(frame.a);
        const b = this.roles.get(frame.b);
        const relative = frame.sign * ((b ? deltas[b] : 0) - (a ? deltas[a] : 0));
        if (relative < frame.limits[0] - 1e-10 || relative > frame.limits[1] + 1e-10) {
          throw new EditorError('G2_ROTATION_LIMIT', '真实四杆销副超出限位', { jointId: frame.id });
        }
      }
    }
    const poses = new Map<string, MechanismPartPose>();
    for (const cluster of this.clusters) {
      for (const binding of cluster.bindings) {
        const role = this.roles.get(cluster.id);
        const transform = role ? transforms[role] : null;
        const p = transform
          ? binding.position.clone().applyQuaternion(transform.q).add(transform.t)
          : binding.position;
        const q = transform ? transform.q.clone().multiply(binding.quaternion) : binding.quaternion;
        const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
        if (![...p.toArray(), ...q.toArray()].every(Number.isFinite)) {
          throw new EditorError('G2_NUMERIC_POSE', '真实四杆板件姿态超出有限范围');
        }
        poses.set(binding.id, {
          position: p.toArray() as Vec3,
          rotation:
            input === 0 ? [...binding.rotation] : ([e.x, e.y, e.z].map(THREE.MathUtils.radToDeg) as Vec3),
          quaternion: q.toArray() as [number, number, number, number],
          visible: binding.visible,
          dimmed: false,
          active: !cluster.fixed,
        });
      }
    }
    const shafts = this.axes.map((axis) => {
      const role = this.roles.get(axis.clusterId);
      const angleRad = axis.shaft.initialAngleRad + (role ? deltas[role] * axis.sign : 0);
      const angularVelocityRadPerSec = role ? velocities[role] * axis.sign : 0;
      const rpm = (angularVelocityRadPerSec * 60) / TAU;
      if (![angleRad, angularVelocityRadPerSec, rpm].every(Number.isFinite)) {
        throw new EditorError('G2_NUMERIC_POSE', '真实四杆轴数据超出有限范围');
      }
      return { id: axis.shaft.id, angleRad, angularVelocityRadPerSec, rpm };
    });
    const members: G2AngularState[] = [
      {
        id: this.memberIds[0],
        angleRad: state.inputAngleRad,
        angleDeltaRad: input,
        angularVelocityRadPerSec: omega,
        rpm: (omega * 60) / TAU,
      },
      {
        id: this.memberIds[1],
        angleRad: state.couplerAngleRad,
        angleDeltaRad: deltas.coupler,
        angularVelocityRadPerSec: velocities.coupler,
        rpm: (velocities.coupler * 60) / TAU,
      },
      {
        id: this.memberIds[2],
        angleRad: state.outputAngleRad,
        angleDeltaRad: deltas.output,
        angularVelocityRadPerSec: velocities.output,
        rpm: (velocities.output * 60) / TAU,
      },
    ];
    return {
      model: 'ideal-kinematics',
      projectId: this.projectId,
      sourceRevision: this.sourceRevision,
      mechanismId: this.mechanismId,
      timeSec,
      inputAngleDeltaRad: input,
      poses,
      shafts,
      gears: [],
      members,
      fullPoseRepeatInputTurns: this.definition.fullPoseRepeatInputTurns,
      inputWorkingRangeRad: this.inputWorkingRangeRad,
      assumptions:
        '真实板件四杆：四个销/孔/挡圈和胶面来源已核验；解析圆交点分支与完整域死点界，真实层间偏置保持。仅理想机构位置/速度，不证明自由机架、回程力、摩擦/负载/材料强度或生产放行。',
    };
  }
  dispose() {
    if (this.dead) {
      return;
    }
    this.dead = true;
    this.clusters.length = this.axes.length = this.jointFrames.length = 0;
    this.roles.clear();
    this.bounds = [];
    this.pivots = [];
  }
}

function buildFourBar(
  s: Scope,
  boardReport: MechanismConstructionReport,
  clusters: Cluster[],
  axes: Axis[],
  n: THREE.Vector3,
  joints: MotionJointRecord[],
  bodyRoot: (id: string) => string,
  ref: (id: string) => Part,
  driveOmega: number,
): PreparedG2Runtime {
  const p = s.project;
  const m = p.mechanics!;
  const mechanism = s.mechanism;
  const ids = mechanism.fourBarIds ?? [];
  if (
    ids.length !== 1 ||
    mechanism.gearIds.length ||
    G2_MEMBER_FIELDS.filter((field) => field !== 'fourBarIds').some(
      (field) => (mechanism[field]?.length ?? 0) > 0,
    )
  ) {
    throw new EditorError('G2_COMPOSITE_UNSUPPORTED', '当前四杆须是单个明确真实四杆拓扑，不忽略额外成员');
  }
  const record = requireOne(m.g2!.fourBars ?? [], ids[0], '真实四杆');
  const inputAxis = requireOne(
    axes.map((a) => ({ ...a, id: a.shaft.id })),
    record.inputShaftId,
    '真实输入轴',
  );
  const outputAxis = requireOne(
    axes.map((a) => ({ ...a, id: a.shaft.id })),
    record.outputShaftId,
    '真实输出轴',
  );
  const drive = requireOne(m.drives, mechanism.driveIds[0], '真实输入');
  if (drive.shaftId !== inputAxis.shaft.id) {
    throw new EditorError('G2_INPUT_MEMBER_MISMATCH', '四杆唯一drive须对应真实输入轴');
  }
  if (!clusters.find((c) => c.id === bodyRoot(record.frameBodyId))?.fixed) {
    throw new EditorError('G2_FIXED_MEMBER_NOT_SUPPORTED', '四杆机架须有真实fixed cluster');
  }
  const roles = new Map<string, FourRole>([
    [inputAxis.clusterId, 'input'],
    [bodyRoot(record.couplerBodyId), 'coupler'],
    [outputAxis.clusterId, 'output'],
  ]);
  if (
    roles.size !== 3 ||
    clusters.some((cluster) => !cluster.fixed && !roles.has(cluster.id)) ||
    [...roles.keys()].some((id) => clusters.find((c) => c.id === id)?.fixed)
  ) {
    throw new EditorError(
      'G2_UNSOLVED_BODY',
      '四杆必须包含三个明确且独立可动的真实刚体，不能固定或忽略未解body',
    );
  }
  const required = [
    record.inputFrameJointId,
    record.inputCouplerJointId,
    record.couplerOutputJointId,
    record.outputFrameJointId,
  ];
  if (
    new Set(required).size !== 4 ||
    joints.some((joint) => joint.type !== 'fixed' && !required.includes(joint.id))
  ) {
    throw new EditorError('G2_UNSOLVED_JOINT', '四杆只能包含实际闭合的四个转动副，不能忽略额外限制');
  }
  const endpoints = (id: string, clusterA: string, clusterB: string) => {
    const j = requireOne(joints, id, '四杆销副');
    if (
      j.type !== 'revolute' ||
      !(
        (bodyRoot(j.bodyAId) === clusterA && bodyRoot(j.bodyBId) === clusterB) ||
        (bodyRoot(j.bodyAId) === clusterB && bodyRoot(j.bodyBId) === clusterA)
      )
    ) {
      throw new EditorError('G2_FOURBAR_JOINT_MISMATCH', '四杆销副真实body端点不符');
    }
    parallel(direction(ref(j.bodyAId), j.axisAUnit), n, '四杆真实销轴');
    parallel(direction(ref(j.bodyBId), j.axisBUnit), n, '四杆真实销轴');
    const a = v(localToWorld(ref(j.bodyAId), j.anchorAmm));
    const b = v(localToWorld(ref(j.bodyBId), j.anchorBmm));
    close(a, b, '四杆销锚点');
    return { joint: j, point: a };
  };
  const frame = bodyRoot(record.frameBodyId);
  const i = inputAxis.clusterId;
  const c = bodyRoot(record.couplerBodyId);
  const o = outputAxis.clusterId;
  const PA = endpoints(required[0], frame, i);
  const PB = endpoints(required[1], i, c);
  const PC = endpoints(required[2], c, o);
  const PD = endpoints(required[3], o, frame);
  const A = PA.point;
  const B = PB.point;
  const C = PC.point;
  const D = PD.point;
  if (
    A.clone().sub(inputAxis.center).cross(n).length() > EPS ||
    D.clone().sub(outputAxis.center).cross(n).length() > EPS
  ) {
    throw new EditorError('G2_FOURBAR_AXIS_MISMATCH', '四杆地轴必须与真实销副共轴');
  }
  const planar = (a: THREE.Vector3, b: THREE.Vector3) =>
    b.clone().sub(a).addScaledVector(n, -b.clone().sub(a).dot(n));
  const ground = planar(A, D);
  const x = ground.clone().normalize();
  const y = n.clone().cross(x);
  const input = planar(A, B);
  const output = planar(A, C);
  const lengths = [
    [ground.length(), record.groundLengthMm],
    [input.length(), record.inputLengthMm],
    [planar(B, C).length(), record.couplerLengthMm],
    [planar(D, C).length(), record.outputLengthMm],
  ];
  if (
    lengths.some(
      ([actual, declared]) =>
        !Number.isFinite(declared) ||
        Math.abs(actual - declared) > Math.min(EPS, 64 * Number.EPSILON * Math.max(1, actual, declared)),
    )
  ) {
    throw new EditorError('G2_FOURBAR_LENGTH_MISMATCH', '四杆声明尺寸必须匹配真实板件销锚点');
  }
  let theta = phase(x, input.clone().normalize(), n);
  if (theta < record.inputAngleRangeRad[0]) {
    theta += Math.ceil((record.inputAngleRangeRad[0] - theta) / TAU) * TAU;
  }
  const definition = compileFourBar({ ...record, initialInputAngleRad: theta });
  const initial = sampleFourBar(definition, 0);
  if (Math.hypot(initial.outputPinMm[0] - output.dot(x), initial.outputPinMm[1] - output.dot(y)) > EPS) {
    throw new EditorError(
      'G2_FOURBAR_BRANCH_MISMATCH',
      '保存四杆分支与真实板件初态不一致，不能旋转输出去修复',
    );
  }
  for (const axis of axes) {
    const role = roles.get(axis.clusterId);
    if (
      (role === 'input' && axis.center.clone().sub(A).cross(n).length() > EPS) ||
      (role === 'output' && axis.center.clone().sub(D).cross(n).length() > EPS)
    ) {
      throw new EditorError('G2_FOURBAR_AXIS_MISMATCH', '同一输入/输出刚体的实际附加轴不共轴');
    }
  }
  const pivots = [PA, PB, PC, PD].map(({ joint, point }, index): G2PivotMotion =>
    frozen({
      jointId: joint.id,
      rigidGroupAId: bodyRoot(joint.bodyAId),
      rigidGroupBId: bodyRoot(joint.bodyBId),
      initialWorldMm: point.toArray() as Vec3,
      axisUnit: n.toArray() as Vec3,
      proof: index === 1 || index === 2 ? 'four-bar-pin-closure' : 'fixed-bearing-axis',
    }),
  );
  const frames = [PA, PB, PC, PD].map(({ joint }) => ({
    id: joint.id,
    a: bodyRoot(joint.bodyAId),
    b: bodyRoot(joint.bodyBId),
    sign: direction(ref(joint.bodyBId), joint.axisBUnit).dot(n) >= 0 ? 1 : -1,
    limits: joint.limitsRad ? ([...joint.limitsRad] as [number, number]) : null,
  }));
  const bounds: G2PartMotion[] = [];
  for (const cluster of clusters) {
    for (const binding of cluster.bindings) {
      const part = requireOne(s.parts, binding.id, '真实四杆板件');
      const role = roles.get(cluster.id);
      const pivot = role === 'output' ? D : role === 'coupler' ? B : A;
      const worldCenter = role === 'output' ? D : A;
      let radius = 0;
      let axial: [number, number] = [Infinity, -Infinity];
      const min: Vec3 = [Infinity, Infinity, Infinity];
      const max: Vec3 = [-Infinity, -Infinity, -Infinity];
      for (const [x, y] of part.outline) {
        for (const h of [-part.thickness / 2, part.thickness / 2]) {
          const point = v(localToWorld(part, [x, y, h]));
          const z = point.dot(n);
          axial = [Math.min(axial[0], z), Math.max(axial[1], z)];
          if (!role) {
            point.toArray().forEach((v, i) => {
              min[i] = Math.min(min[i], v);
              max[i] = Math.max(max[i], v);
            });
          } else {
            const d = point.clone().sub(pivot);
            const ownRadius = d.clone().addScaledVector(n, -d.dot(n)).length();
            const extent = ownRadius + (role === 'coupler' ? record.inputLengthMm : 0);
            const center = worldCenter.clone().addScaledVector(n, point.clone().sub(worldCenter).dot(n));
            radius = Math.max(radius, ownRadius);
            for (let j = 0; j < 3; j++) {
              const reach = extent * Math.sqrt(Math.max(0, 1 - n.getComponent(j) ** 2));
              min[j] = Math.min(min[j], center.getComponent(j) - reach);
              max[j] = Math.max(max[j], center.getComponent(j) + reach);
            }
          }
        }
      }
      const angularSpeed =
        role === 'input'
          ? 1
          : role === 'coupler'
            ? definition.maximumCouplerAngularSpeedPerInputRad
            : role === 'output'
              ? definition.maximumOutputAngularSpeedPerInputRad
              : 0;
      const angularAccel =
        role === 'coupler'
          ? definition.maximumCouplerAngularAccelerationPerInputRad2
          : role === 'output'
            ? definition.maximumOutputAngularAccelerationPerInputRad2
            : 0;
      const speed = radius * angularSpeed + (role === 'coupler' ? record.inputLengthMm : 0);
      const acceleration =
        radius * (angularSpeed ** 2 + angularAccel) + (role === 'coupler' ? record.inputLengthMm : 0);
      if (![...min, ...max, ...axial, speed, acceleration].every(Number.isFinite)) {
        throw new EditorError('G2_NUMERIC_BOUNDS', '四杆整个域的实际材料包络无效');
      }
      bounds.push(
        frozen({
          partId: part.id,
          rigidGroupId: cluster.id,
          kind:
            role === 'coupler'
              ? 'floating-link'
              : role === 'output'
                ? 'nonlinear-axis'
                : role === 'input'
                  ? 'fixed-axis'
                  : 'fixed',
          axisUnit: n.toArray() as Vec3,
          axialRangeMm: axial,
          completeCycleBoundsWorldMm: { min, max },
          maximumPointSpeedMmPerInputRad: speed,
          maximumPointAccelerationMmPerInputRad2: acceleration,
          maximumPointDeviationFromIdealPlaneMm: 0,
          ...(role === 'input'
            ? { rotation: { centerWorldMm: A.toArray() as Vec3, angleRatioToInput: 1 } }
            : {}),
        }),
      );
    }
  }
  const runtime = new FourBarRuntime(
    p.id,
    p.revision,
    mechanism.id,
    definition,
    boardReport,
    new WeakRef(p),
    clusters,
    axes,
    roles,
    n,
    x,
    y,
    A,
    B,
    D,
    driveOmega,
    frames,
    frozen(bounds),
    frozen(pivots),
    [record.inputShaftId, record.couplerBodyId, record.outputShaftId],
  );
  runtime.reset();
  return runtime;
}

type CamRole = 'cam' | 'follower' | 'roller';
class CamRuntime implements PreparedG2Runtime {
  private dead = false;
  get disposed() {
    return this.dead;
  }
  readonly kind = 'inline-roller-cam-follower' as const;
  readonly driveCycleInputTurns = '1' as const;
  readonly inputWorkingRangeRad = null;
  constructor(
    readonly projectId: string,
    readonly sourceRevision: number,
    readonly mechanismId: string,
    readonly definition: CompiledCamFollower,
    readonly boardSourceReport: MechanismConstructionReport,
    private source: WeakRef<Project>,
    private clusters: Cluster[],
    private axes: Axis[],
    private roles: Map<string, CamRole>,
    private n: THREE.Vector3,
    private travel: THREE.Vector3,
    private center: THREE.Vector3,
    private rollerCenter: THREE.Vector3,
    private omega: number,
    private frames: {
      id: string;
      a: string;
      b: string;
      sign: number;
      limits: [number, number] | null;
      linear?: [number, number];
    }[],
    private bounds: G2PartMotion[],
    private pivots: G2PivotMotion[],
    private contact: G2CamContact,
    private ids: { camId: string; camPartId: string; followerBodyId: string; rollerBodyId: string },
  ) {}
  private alive() {
    if (this.dead) {
      throw new EditorError('G2_RUNTIME_DISPOSED', '凸轮运行态已关闭');
    }
    const p = this.source.deref();
    if (p && p.revision !== this.sourceRevision) {
      throw new EditorError('G2_RUNTIME_STALE', '凸轮实际工程版本已改变');
    }
  }
  sample(timeSec: number) {
    return this.sampleAtInputAngle(timeSec * this.omega, this.omega, timeSec);
  }
  reset() {
    return this.sampleAtInputAngle(0, 0);
  }
  describeMotion() {
    this.alive();
    return this.bounds;
  }
  describePivots() {
    this.alive();
    return this.pivots;
  }
  describePrescribedContacts() {
    this.alive();
    return [this.contact];
  }
  certifyAngularLimits(from: number, to: number): MechanismAngularRange {
    this.alive();
    if (![from, to].every(Number.isFinite)) {
      throw new EditorError('INVALID_ARGUMENT', '凸轮范围必须有限');
    }
    const result: MechanismAngularRange = { status: 'passed', inputRangeRad: [from, to], constraints: [] };
    const mid = from + (to - from) / 2;
    const state = sampleCamFollower(this.definition, mid);
    const half = Math.abs(to - from) / 2;
    const delta = (id: string) =>
      this.roles.get(id) === 'cam' ? mid : this.roles.get(id) === 'roller' ? state.rollerAngleDeltaRad : 0;
    const speed = (id: string) =>
      this.roles.get(id) === 'cam'
        ? 1
        : this.roles.get(id) === 'roller'
          ? this.definition.maximumRollerAngularSpeedPerInputRad
          : 0;
    for (const frame of this.frames) {
      if (frame.limits) {
        const center = frame.sign * (delta(frame.b) - delta(frame.a));
        const uncertainty = (speed(frame.a) + speed(frame.b)) * half;
        const bounded: [number, number] = [center - uncertainty, center + uncertainty];
        const certified =
          bounded.every(Number.isFinite) &&
          bounded[0] >= frame.limits[0] - 1e-10 &&
          bounded[1] <= frame.limits[1] + 1e-10;
        result.constraints.push({
          jointId: frame.id,
          limitsRad: [...frame.limits],
          boundedRelativeAngleRad: bounded,
          certified,
        });
        if (!certified) {
          result.status = 'incomplete';
          result.reason = `真实凸轮/滚轮销副 ${frame.id} 的完整角范围未证明在限位内`;
        }
      }
    }
    return result;
  }
  sampleAtInputAngle(input: number, omega = this.omega, timeSec = 0): G2RuntimeSample {
    this.alive();
    if (![input, omega, timeSec].every(Number.isFinite)) {
      throw new EditorError('G2_CAM_NUMERIC', '凸轮输入必须有限');
    }
    const state = sampleCamFollower(this.definition, input, omega);
    const shift = this.travel.clone().multiplyScalar(state.followerDisplacementMm);
    const camQ = new THREE.Quaternion().setFromAxisAngle(this.n, input);
    const rollerQ = new THREE.Quaternion().setFromAxisAngle(this.n, state.rollerAngleDeltaRad);
    const transforms = {
      cam: { q: camQ, t: this.center.clone().sub(this.center.clone().applyQuaternion(camQ)) },
      follower: { q: new THREE.Quaternion(), t: shift },
      roller: {
        q: rollerQ,
        t: this.rollerCenter.clone().add(shift).sub(this.rollerCenter.clone().applyQuaternion(rollerQ)),
      },
    };
    const delta = (id: string) =>
      this.roles.get(id) === 'cam' ? input : this.roles.get(id) === 'roller' ? state.rollerAngleDeltaRad : 0;
    for (const frame of this.frames) {
      if (frame.limits) {
        const relative = frame.sign * (delta(frame.b) - delta(frame.a));
        if (relative < frame.limits[0] - 1e-10 || relative > frame.limits[1] + 1e-10) {
          throw new EditorError('G2_ROTATION_LIMIT', '真实凸轮/滚轮销副超出限位', { jointId: frame.id });
        }
      }
      if (
        frame.linear &&
        (state.followerDisplacementMm < frame.linear[0] - EPS ||
          state.followerDisplacementMm > frame.linear[1] + EPS)
      ) {
        throw new EditorError('G2_PRISMATIC_LIMIT', '真实凸轮导轨行程不足');
      }
    }
    const poses = new Map<string, MechanismPartPose>();
    for (const cluster of this.clusters) {
      for (const binding of cluster.bindings) {
        const role = this.roles.get(cluster.id);
        const transform = role ? transforms[role] : null;
        const position = transform
          ? binding.position.clone().applyQuaternion(transform.q).add(transform.t)
          : binding.position;
        const q = transform ? transform.q.clone().multiply(binding.quaternion) : binding.quaternion;
        const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
        if (![...position.toArray(), ...q.toArray()].every(Number.isFinite)) {
          throw new EditorError('G2_CAM_NUMERIC', '凸轮真实板件姿态超出有限范围');
        }
        poses.set(binding.id, {
          position: position.toArray() as Vec3,
          rotation:
            input === 0 ? [...binding.rotation] : ([e.x, e.y, e.z].map(THREE.MathUtils.radToDeg) as Vec3),
          quaternion: q.toArray() as [number, number, number, number],
          visible: binding.visible,
          dimmed: false,
          active: !cluster.fixed,
        });
      }
    }
    const shafts = this.axes.map((axis) => {
      const role = this.roles.get(axis.clusterId);
      const d = role === 'cam' ? input : role === 'roller' ? state.rollerAngleDeltaRad : 0;
      const w = role === 'cam' ? omega : role === 'roller' ? state.rollerAngularVelocityRadPerSec : 0;
      const angleRad = axis.shaft.initialAngleRad + d * axis.sign;
      const angularVelocityRadPerSec = w * axis.sign;
      const rpm = (angularVelocityRadPerSec * 60) / TAU;
      if (![angleRad, angularVelocityRadPerSec, rpm].every(Number.isFinite)) {
        throw new EditorError('G2_CAM_NUMERIC', '凸轮真实轴数据超出有限范围');
      }
      return { id: axis.shaft.id, angleRad, angularVelocityRadPerSec, rpm };
    });
    const members: G2AngularState[] = [
      {
        id: this.ids.camId,
        angleRad: state.cam.angleRad,
        angleDeltaRad: input,
        angularVelocityRadPerSec: omega,
        rpm: (omega * 60) / TAU,
      },
      {
        id: this.ids.rollerBodyId,
        angleRad: state.rollerAngleRad,
        angleDeltaRad: state.rollerAngleDeltaRad,
        angularVelocityRadPerSec: state.rollerAngularVelocityRadPerSec,
        rpm: (state.rollerAngularVelocityRadPerSec * 60) / TAU,
      },
    ];
    return {
      model: 'ideal-kinematics',
      projectId: this.projectId,
      sourceRevision: this.sourceRevision,
      mechanismId: this.mechanismId,
      timeSec,
      inputAngleDeltaRad: input,
      poses,
      shafts,
      gears: [],
      members,
      fullPoseRepeatInputTurns: null,
      inputWorkingRangeRad: null,
      driveCycleInputTurns: '1',
      camFollower: {
        ...this.ids,
        liftMm: state.cam.liftMm,
        displacementMm: state.followerDisplacementMm,
        velocityMmPerSec: state.followerVelocityMmPerSec,
        rollerSpinErrorBoundRad: state.rollerSpinErrorBoundRad,
      },
      assumptions:
        '真实板件凸轮与可转滚轮：显式ideal-no-slip圆滚轮约束、有界弧长积分、真实导轨/孔轴/挡圈/胶面来源。cam一圈不是所有板件姿态重复；实际gravity回程力闭合、摩擦与受载跟随尚未证明，不能作为生产放行。',
    };
  }
  dispose() {
    if (this.dead) {
      return;
    }
    this.dead = true;
    releaseCamFollower(this.definition);
    this.clusters.length = this.axes.length = this.frames.length = 0;
    this.roles.clear();
    this.bounds = [];
    this.pivots = [];
  }
}

async function buildCam(
  s: Scope,
  boardReport: MechanismConstructionReport,
  clusters: Cluster[],
  axes: Axis[],
  n: THREE.Vector3,
  joints: MotionJointRecord[],
  bodyRoot: (id: string) => string,
  ref: (id: string) => Part,
  driveOmega: number,
): Promise<PreparedG2Runtime> {
  const p = s.project;
  const m = p.mechanics!;
  const mechanism = s.mechanism;
  const g2 = m.g2!;
  const ids = mechanism.camFollowerIds ?? [];
  if (
    ids.length !== 1 ||
    mechanism.camIds?.length !== 1 ||
    mechanism.gearIds.length ||
    G2_MEMBER_FIELDS.filter((field) => !['camIds', 'camFollowerIds'].includes(field)).some(
      (field) => (mechanism[field]?.length ?? 0) > 0,
    )
  ) {
    throw new EditorError('G2_COMPOSITE_UNSUPPORTED', '凸轮从动器须是一个完整实际拓扑，不忽略其它成员');
  }
  const record = requireOne(g2.camFollowers ?? [], ids[0], '真实凸轮从动器');
  const cam = requireOne(g2.cams, record.camId, '凸轮');
  if (mechanism.camIds[0] !== cam.id || !cam.shaftId || cam.fixedBodyId) {
    throw new EditorError('G2_CAM_UNBOUND', '凸轮必须绑定真实唯一输入板轴');
  }
  await assertG2Generation(p, cam);
  if (record.rollerSpin !== 'ideal-no-slip') {
    throw new EditorError('G2_UNSOLVED_ROLLER_DEGREE', 'free滚轮自转是未解DOF，不能冻结为零');
  }
  if (record.closure.type !== 'gravity') {
    throw new EditorError(
      'G2_CAM_CLOSURE_UNSUPPORTED',
      '凸轮必须声明实际回程方式；未分配或尚未认证closed-track不能伪造弹簧/回位力',
    );
  }
  if (record.closure.gravityDirectionWorldUnit.some((value, i) => value !== [0, -1, 0][i])) {
    throw new EditorError('G2_CAM_GRAVITY_MISMATCH', '回程重力必须匹配工程真实重力方向');
  }
  const camAxis = requireOne(
    axes.map((a) => ({ ...a, id: a.shaft.id })),
    cam.shaftId,
    '实际凸轮轴',
  );
  const drive = requireOne(m.drives, mechanism.driveIds[0], '实际输入');
  if (drive.shaftId !== camAxis.shaft.id) {
    throw new EditorError('G2_INPUT_MEMBER_MISMATCH', '唯一drive不对应真实凸轮轴');
  }
  const camPart = requireOne(s.parts, cam.partId, '实际凸轮板件');
  const camOwner = s.bodies.find((body) => body.partIds.includes(camPart.id))!;
  if (
    bodyRoot(camOwner.id) !== camAxis.clusterId ||
    v(camPart.position).sub(camAxis.center).cross(n).length() > EPS
  ) {
    throw new EditorError('G2_CAM_UNBOUND', '凸轮实际body/中心与板轴不符');
  }
  parallel(direction(camPart, [0, 0, 1]), n, '凸轮板面');
  if (direction(camPart, [0, 0, 1]).dot(n) <= 0) {
    throw new EditorError(
      'G2_CAM_ORIENTATION_UNSUPPORTED',
      '当前凸轮支持真实local+Z与drive轴同向；翻面轮廓不能套用同向升程公式',
    );
  }
  const frame = getShaftWorldFrame(p, camAxis.shaft);
  const zero = v(frame.zeroDirectionUnit);
  const travel = n.clone().cross(zero);
  const initialAngle = phase(zero, direction(camPart, [1, 0, 0]), n);
  if (Math.abs(wrap(initialAngle - camAxis.shaft.initialAngleRad - cam.phaseRad)) > 1e-9) {
    throw new EditorError('G2_PHASE_POSE_MISMATCH', '凸轮实际初态与保存相位不一致');
  }
  if (travel.dot(new THREE.Vector3(0, -1, 0)) >= -EPS) {
    throw new EditorError('G2_CAM_GRAVITY_MISMATCH', '实际导轨方向不能以工程重力完成回程');
  }
  const follower = requireOne(s.bodies, record.followerBodyId, '真实从动body');
  const roller = requireOne(s.bodies, record.rollerBodyId, '真实滚轮body');
  const rollerParts = record.rollerPartIds.map((id) => requireOne(s.parts, id, '真实轮板'));
  if (
    !rollerParts.length ||
    new Set(record.rollerPartIds).size !== rollerParts.length ||
    rollerParts.some((part) => !roller.partIds.includes(part.id))
  ) {
    throw new EditorError('G2_CAM_ROLLER_SOURCE', '滚轮实体必须真实且归属唯一滚轮body');
  }
  const rollerCenter = v(rollerParts[0].position);
  const rr = cam.parameters.rollerRadiusMm;
  for (const part of rollerParts) {
    parallel(direction(part, [0, 0, 1]), n, '实际滚轮板面');
    if (
      v(part.position).sub(rollerCenter).cross(n).length() > EPS ||
      part.outline.some(([x, y]) => Math.hypot(x, y) > rr + 64 * Number.EPSILON * rr) ||
      part.outline.reduce((radius, [x, y]) => Math.max(radius, Math.hypot(x, y)), 0) <
        rr - cam.parameters.chordToleranceMm
    ) {
      throw new EditorError(
        'G2_CAM_ROLLER_SOURCE',
        '实际滚轮必须为名义圆盘的内接板件，不能用其它形状伪造半径',
      );
    }
    const span = (part: Part) => {
      let lo = Infinity;
      let hi = -Infinity;
      for (const [x, y] of part.outline) {
        for (const z of [-part.thickness / 2, part.thickness / 2]) {
          const value = v(localToWorld(part, [x, y, z])).dot(n);
          lo = Math.min(lo, value);
          hi = Math.max(hi, value);
        }
      }
      return [lo, hi];
    };
    const a = span(part);
    const b = span(camPart);
    if (Math.min(a[1], b[1]) - Math.max(a[0], b[0]) <= EPS) {
      throw new EditorError('G2_GEAR_LAYER_DISJOINT', '凸轮与实际轮板没有同层接触');
    }
  }
  const roles = new Map<string, CamRole>([
    [camAxis.clusterId, 'cam'],
    [bodyRoot(follower.id), 'follower'],
    [bodyRoot(roller.id), 'roller'],
  ]);
  if (
    roles.size !== 3 ||
    [...roles.keys()].some((id) => clusters.find((c) => c.id === id)?.fixed) ||
    clusters.some((c) => !c.fixed && !roles.has(c.id))
  ) {
    throw new EditorError(
      'G2_UNSOLVED_BODY',
      '凸轮、从动架与可转滚轮必须是独立真实可动body，不能胶死或忽略DOF',
    );
  }
  const guide = requireOne(joints, record.guideJointId, '真实凸轮导轨');
  const pin = requireOne(joints, record.rollerJointId, '真实滚轮销副');
  if (
    guide.type !== 'prismatic' ||
    bodyRoot(guide.bodyBId) !== bodyRoot(follower.id) ||
    !clusters.find((c) => c.id === bodyRoot(guide.bodyAId))?.fixed
  ) {
    throw new EditorError('G2_CAM_GUIDE_SOURCE', '凸轮从动body必须接真实fixed导轨');
  }
  const axis = direction(ref(guide.bodyAId), guide.axisAUnit);
  parallel(axis, travel, '凸轮实际导轨');
  if (axis.dot(travel) < 0) {
    throw new EditorError('G2_CAM_GUIDE_SOURCE', '当前共线凸轮导轨需沿实际+Y');
  }
  if (
    pin.type !== 'revolute' ||
    !(
      (bodyRoot(pin.bodyAId) === bodyRoot(follower.id) && bodyRoot(pin.bodyBId) === bodyRoot(roller.id)) ||
      (bodyRoot(pin.bodyBId) === bodyRoot(follower.id) && bodyRoot(pin.bodyAId) === bodyRoot(roller.id))
    )
  ) {
    throw new EditorError('G2_CAM_ROLLER_SOURCE', '滚轮需通过实际销孔转动副接从动架');
  }
  const point = v(localToWorld(ref(pin.bodyAId), pin.anchorAmm));
  close(point, v(localToWorld(ref(pin.bodyBId), pin.anchorBmm)), '滚轮真实销');
  if (point.clone().sub(rollerCenter).cross(n).length() > EPS) {
    throw new EditorError('G2_CAM_ROLLER_SOURCE', '滚轮真实孔轴未在轮板中心');
  }
  if (record.rollerShaftId) {
    const a = requireOne(
      axes.map((a) => ({ ...a, id: a.shaft.id })),
      record.rollerShaftId,
      '真实滚轮销轴',
    );
    if (a.shaft.bodyId !== pin.bodyBId || a.center.clone().sub(rollerCenter).cross(n).length() > EPS) {
      throw new EditorError('G2_CAM_ROLLER_SOURCE', '声明滚轮销轴必须对应真实journal body和中心');
    }
  }
  const definition = compileCamFollower(
    cam.parameters,
    initialAngle,
    phase(zero, direction(ref(roller.id), [1, 0, 0]), n),
  );
  try {
    if (definition.camGeometryCertification !== 'passed') {
      throw new EditorError('G2_CAM_PROFILE_UNCERTIFIED', '真实凸轮完整压力/曲率轮廓尚未证明');
    }
    const state = sampleCamFollower(definition, 0);
    const radial = rollerCenter.clone().sub(camAxis.center);
    const nominalDistance = cam.parameters.baseRadiusMm + rr + state.cam.liftMm;
    if (Math.abs(radial.dot(zero)) > EPS || Math.abs(radial.dot(travel) - nominalDistance) > EPS) {
      throw new EditorError(
        'G2_CAM_INITIAL_CONTACT',
        '实际滚轮中心未在真实凸轮设计角对应的共线接触轨迹上，不能移动模型补齐',
      );
    }
    const range: [number, number] = [-state.cam.liftMm, cam.parameters.liftMm - state.cam.liftMm];
    const frames: CamRuntime['frames'] = [];
    const pivots: G2PivotMotion[] = [];
    for (const joint of joints) {
      if (joint.type !== 'fixed') {
        const a = bodyRoot(joint.bodyAId);
        const b = bodyRoot(joint.bodyBId);
        const point = v(localToWorld(ref(joint.bodyAId), joint.anchorAmm));
        close(point, v(localToWorld(ref(joint.bodyBId), joint.anchorBmm)), '凸轮运动副真实锚点');
        parallel(
          direction(ref(joint.bodyAId), joint.axisAUnit),
          direction(ref(joint.bodyBId), joint.axisBUnit),
          '凸轮真实副轴',
        );
        if (joint.type === 'prismatic') {
          if (roles.get(b) !== 'follower' || !clusters.find((c) => c.id === a)?.fixed) {
            throw new EditorError('G2_UNSOLVED_JOINT', '额外凸轮滑轨未得到完整位移解');
          }
          parallel(direction(ref(joint.bodyAId), joint.axisAUnit), travel, '额外真实凸轮滑轨');
          if (
            direction(ref(joint.bodyAId), joint.axisAUnit).dot(travel) < 0 ||
            range[0] < joint.limitsMm[0] - EPS ||
            range[1] > joint.limitsMm[1] + EPS
          ) {
            throw new EditorError('G2_CAM_GUIDE_RANGE', '实际滑轨全行程不能覆盖凸轮升回程');
          }
          frames.push({ id: joint.id, a, b, sign: 1, limits: null, linear: [...joint.limitsMm] });
        } else {
          parallel(direction(ref(joint.bodyAId), joint.axisAUnit), n, '凸轮真实销轴');
          const camBearing =
            (roles.get(a) === 'cam' && clusters.find((c) => c.id === b)?.fixed) ||
            (roles.get(b) === 'cam' && clusters.find((c) => c.id === a)?.fixed);
          const wheelPin =
            new Set([roles.get(a), roles.get(b)]).has('roller') &&
            new Set([roles.get(a), roles.get(b)]).has('follower');
          const axisPoint = camBearing ? camAxis.center : wheelPin ? rollerCenter : null;
          if (!axisPoint || point.clone().sub(axisPoint).cross(n).length() > EPS) {
            throw new EditorError('G2_UNSOLVED_JOINT', '额外真实凸轮销副未在所求解的共同轴上');
          }
          frames.push({
            id: joint.id,
            a,
            b,
            sign: direction(ref(joint.bodyBId), joint.axisBUnit).dot(n) >= 0 ? 1 : -1,
            limits: joint.limitsRad ? [...joint.limitsRad] : null,
          });
          pivots.push(
            frozen({
              jointId: joint.id,
              rigidGroupAId: a,
              rigidGroupBId: b,
              initialWorldMm: point.toArray() as Vec3,
              axisUnit: n.toArray() as Vec3,
              proof: camBearing ? 'fixed-bearing-axis' : 'cam-follower-pin-closure',
            }),
          );
        }
      }
    }
    for (const a of axes) {
      const role = roles.get(a.clusterId);
      const pivot =
        role === 'cam' ? camAxis.center : role === 'roller' || role === 'follower' ? rollerCenter : null;
      if (pivot && a.center.clone().sub(pivot).cross(n).length() > EPS) {
        throw new EditorError('G2_CAM_AXIS_MISMATCH', '真实凸轮/从动板轴与求解销中心不符');
      }
    }
    const bounds: G2PartMotion[] = [];
    const spinError = Math.max(
      sampleCamFollower(definition, TAU).rollerSpinErrorBoundRad,
      sampleCamFollower(definition, -TAU).rollerSpinErrorBoundRad,
    );
    for (const cluster of clusters) {
      for (const binding of cluster.bindings) {
        const part = requireOne(s.parts, binding.id, '真实凸轮板件');
        const role = roles.get(cluster.id);
        const min: Vec3 = [Infinity, Infinity, Infinity];
        const max: Vec3 = [-Infinity, -Infinity, -Infinity];
        const axial: [number, number] = [Infinity, -Infinity];
        let radius = 0;
        for (const [x, y] of part.outline) {
          for (const h of [-part.thickness / 2, part.thickness / 2]) {
            const point = v(localToWorld(part, [x, y, h]));
            const z = point.dot(n);
            const pivot = role === 'cam' ? camAxis.center : rollerCenter;
            axial[0] = Math.min(axial[0], z);
            axial[1] = Math.max(axial[1], z);
            if (role === 'cam' || role === 'roller') {
              const d = point.clone().sub(pivot);
              const r = d.clone().addScaledVector(n, -d.dot(n)).length();
              const center = pivot.clone().addScaledVector(n, d.dot(n));
              radius = Math.max(radius, r);
              for (let j = 0; j < 3; j++) {
                const extent = r * Math.sqrt(Math.max(0, 1 - n.getComponent(j) ** 2));
                const offsets = role === 'roller' ? range.map((d) => travel.getComponent(j) * d) : [0, 0];
                min[j] = Math.min(min[j], center.getComponent(j) - extent + Math.min(...offsets));
                max[j] = Math.max(max[j], center.getComponent(j) + extent + Math.max(...offsets));
              }
            } else {
              for (const d of role === 'follower' ? range : [0, 0]) {
                const v = point.clone().addScaledVector(travel, d);
                v.toArray().forEach((v, i) => {
                  min[i] = Math.min(min[i], v);
                  max[i] = Math.max(max[i], v);
                });
              }
            }
          }
        }
        if (role === 'follower' || role === 'roller') {
          axial[0] += Math.min(...range.map((d) => d * travel.dot(n)));
          axial[1] += Math.max(...range.map((d) => d * travel.dot(n)));
        }
        const angular =
          role === 'cam' ? 1 : role === 'roller' ? definition.maximumRollerAngularSpeedPerInputRad : 0;
        const speed =
          radius * angular +
          (role === 'follower' || role === 'roller' ? definition.maximumFollowerSpeedMmPerInputRad : 0);
        const acceleration =
          radius *
            (angular ** 2 +
              (role === 'roller' ? definition.maximumRollerAngularAccelerationPerInputRad2 : 0)) +
          (role === 'follower' || role === 'roller'
            ? definition.maximumFollowerAccelerationMmPerInputRad2
            : 0);
        const deviation = role === 'roller' ? radius * spinError : 0;
        if (![...min, ...max, ...axial, speed, acceleration, deviation].every(Number.isFinite)) {
          throw new EditorError('G2_NUMERIC_BOUNDS', '凸轮实际材料全周期包络无效');
        }
        bounds.push(
          frozen({
            partId: part.id,
            rigidGroupId: cluster.id,
            kind:
              role === 'cam'
                ? 'fixed-axis'
                : role === 'follower'
                  ? 'slider'
                  : role === 'roller'
                    ? 'rolling-follower'
                    : 'fixed',
            axisUnit: n.toArray() as Vec3,
            axialRangeMm: axial,
            completeCycleBoundsWorldMm: { min, max },
            maximumPointSpeedMmPerInputRad: speed,
            maximumPointAccelerationMmPerInputRad2: acceleration,
            maximumPointDeviationFromIdealPlaneMm: deviation,
            ...(role === 'cam'
              ? { rotation: { centerWorldMm: camAxis.center.toArray() as Vec3, angleRatioToInput: 1 } }
              : {}),
            ...(role === 'follower'
              ? {
                  translation: {
                    axisUnit: travel.toArray() as Vec3,
                    minimumMm: range[0],
                    maximumMm: range[1],
                  },
                }
              : {}),
          }),
        );
      }
    }
    const contact: G2CamContact = frozen({
      camPartId: camPart.id,
      rollerPartIds: [...record.rollerPartIds],
      nominalRollerRadiusMm: rr,
      proof: 'convex-cam-curve-and-inscribed-roller',
      scope:
        'Actual cam chord polygon lies inside its certified strictly convex nominal normal-offset curve; actual roller polygon lies inside the nominal tangent disk for every spin. This proves material nonpenetration, not no-slip friction/return force.',
    });
    const runtime = new CamRuntime(
      p.id,
      p.revision,
      mechanism.id,
      definition,
      boardReport,
      new WeakRef(p),
      clusters,
      axes,
      roles,
      n,
      travel,
      camAxis.center,
      rollerCenter,
      driveOmega,
      frames,
      frozen(bounds),
      frozen(pivots),
      contact,
      { camId: cam.id, camPartId: camPart.id, followerBodyId: follower.id, rollerBodyId: roller.id },
    );
    runtime.reset();
    return runtime;
  } catch (error) {
    releaseCamFollower(definition);
    throw error;
  }
}

function boundsFor(
  parts: Map<string, Part>,
  clusters: Cluster[],
  motions: Motion[],
  n: THREE.Vector3,
): G2PartMotion[] {
  const result: G2PartMotion[] = [];
  for (const cluster of clusters) {
    for (const binding of cluster.bindings) {
      const part = parts.get(binding.id)!;
      const motion = motions.find((m) => m.clusterId === cluster.id);
      const min: Vec3 = [Infinity, Infinity, Infinity];
      const max: Vec3 = [-Infinity, -Infinity, -Infinity];
      const axial: [number, number] = [Infinity, -Infinity];
      let speed = 0;
      let accel = 0;
      for (const [x, y] of part.outline) {
        for (const z of [-part.thickness / 2, part.thickness / 2]) {
          const p = v(localToWorld(part, [x, y, z]));
          const height = p.dot(n);
          const heightOffsets =
            motion?.kind === 'slider' ? motion.limits!.map((d) => d * motion.direction!.dot(n)) : [0, 0];
          axial[0] = Math.min(axial[0], height + Math.min(...heightOffsets));
          axial[1] = Math.max(axial[1], height + Math.max(...heightOffsets));
          if (motion && motion.kind !== 'slider') {
            const own = p.clone().sub(motion.center);
            const h = own.dot(n);
            const radius = own.addScaledVector(n, -h).length();
            const orbit =
              motion.kind === 'orbiting-axis'
                ? motion.center.clone().sub(motion.orbitCenter!).cross(n).length()
                : 0;
            const center = (motion.orbitCenter ?? motion.center)
              .clone()
              .addScaledVector(
                n,
                h +
                  (motion.kind === 'orbiting-axis'
                    ? motion.center.clone().sub(motion.orbitCenter!).dot(n)
                    : 0),
              );
            for (let i = 0; i < 3; i++) {
              const extent = (radius + orbit) * Math.sqrt(Math.max(0, 1 - n.getComponent(i) ** 2));
              min[i] = Math.min(min[i], center.getComponent(i) - extent);
              max[i] = Math.max(max[i], center.getComponent(i) + extent);
            }
            speed = Math.max(
              speed,
              radius * Math.abs(motion.coefficient) + orbit * Math.abs(motion.orbitCoefficient ?? 0),
            );
            accel = Math.max(
              accel,
              radius * motion.coefficient ** 2 + orbit * (motion.orbitCoefficient ?? 0) ** 2,
            );
          } else {
            const offsets = motion ? motion.limits! : [0, 0];
            for (const d of offsets) {
              const point = motion ? p.clone().addScaledVector(motion.direction!, d) : p;
              point.toArray().forEach((v, i) => {
                min[i] = Math.min(min[i], v);
                max[i] = Math.max(max[i], v);
              });
            }
            speed = Math.max(speed, Math.abs(motion?.coefficient ?? 0));
          }
        }
      }
      if (![...min, ...max, ...axial, speed, accel].every(Number.isFinite)) {
        throw new EditorError('G2_NUMERIC_BOUNDS', 'G2解析材料包络超出有限范围', { partId: part.id });
      }
      result.push(
        frozen({
          partId: part.id,
          rigidGroupId: cluster.id,
          kind: motion?.kind ?? 'fixed',
          axisUnit: n.toArray() as Vec3,
          axialRangeMm: axial,
          completeCycleBoundsWorldMm: { min, max },
          maximumPointSpeedMmPerInputRad: speed,
          maximumPointAccelerationMmPerInputRad2: accel,
          maximumPointDeviationFromIdealPlaneMm: 0,
          ...(motion?.kind === 'fixed-axis'
            ? {
                rotation: {
                  centerWorldMm: motion.center.toArray() as Vec3,
                  angleRatioToInput: motion.coefficient,
                },
              }
            : {}),
          ...(motion?.kind === 'orbiting-axis'
            ? {
                orbit: {
                  centerWorldMm: motion.orbitCenter!.toArray() as Vec3,
                  initialAxisWorldMm: motion.center.toArray() as Vec3,
                  carrierAngleRatioToInput: motion.orbitCoefficient!,
                  absoluteSpinRatioToInput: motion.coefficient,
                },
              }
            : {}),
          ...(motion?.kind === 'slider'
            ? {
                translation: {
                  axisUnit: motion.direction!.toArray() as Vec3,
                  minimumMm: motion.limits![0],
                  maximumMm: motion.limits![1],
                },
              }
            : {}),
        }),
      );
    }
  }
  return Object.freeze(result) as unknown as G2PartMotion[];
}

async function build(s: Scope): Promise<PreparedG2Runtime> {
  const p = s.project;
  const m = p.mechanics!;
  const g2 = m.g2!;
  const mechanism = s.mechanism;
  const boardReport = await boardSources(s);
  const byPart = new Map(s.parts.map((part) => [part.id, part]));
  const byBody = new Map(s.bodies.map((body) => [body.id, body]));
  const ref = (id: string) =>
    requireOne(s.parts, requireOne(s.bodies, id, '刚体').referencePartId, '参考板件');
  const parent = new Map(s.bodies.map((body) => [body.id, body.id]));
  const root = (id: string): string => {
    let r = id;
    while (parent.get(r) !== r) {
      r = parent.get(r)!;
    }
    return r;
  };
  const joints = mechanism.motionJointIds.map((id) => requireOne(m.motionJoints, id, '真实运动副'));
  for (const joint of joints) {
    if (joint.type === 'fixed') {
      parent.set(root(joint.bodyBId), root(joint.bodyAId));
    }
  }
  const clusters = new Map<string, Cluster>();
  for (const body of s.bodies) {
    const id = root(body.id);
    let cluster = clusters.get(id);
    if (!cluster) {
      cluster = { id, bodyIds: [], bindings: [], fixed: false };
      clusters.set(id, cluster);
    }
    cluster.bodyIds.push(body.id);
    cluster.fixed ||= mechanism.frameBodyIds.includes(body.id);
    for (const id of body.partIds) {
      const part = byPart.get(id)!;
      cluster.bindings.push({
        id,
        position: v(part.position),
        rotation: [...part.rotation],
        quaternion: partQuaternion(part),
        visible: part.visible,
      });
    }
  }
  const fixed = (bodyId: string) => {
    if (!clusters.get(root(bodyId))?.fixed) {
      throw new EditorError(
        'G2_FIXED_MEMBER_NOT_SUPPORTED',
        '固定成员没有通过真实胶面连接到声明机架，不能自动冻结',
        { bodyId },
      );
    }
  };
  const drive = requireOne(m.drives, mechanism.driveIds[0], '输入');
  const inputShaft = requireOne(m.shafts, drive.shaftId, '真实输入轴');
  const inputFrame = getShaftWorldFrame(p, inputShaft);
  const n = v(inputFrame.axisUnit);
  const zero = v(inputFrame.zeroDirectionUnit);
  const center = v(inputFrame.originMm);
  const axes: Axis[] = mechanism.shaftIds.map((id) => {
    const shaft = requireOne(m.shafts, id, '轴');
    const frame = getShaftWorldFrame(p, shaft);
    parallel(v(frame.axisUnit), n, '真实轴');
    return {
      shaft: { ...shaft },
      clusterId: root(shaft.bodyId),
      center: v(frame.originMm),
      direction: v(frame.axisUnit),
      sign: v(frame.axisUnit).dot(n) >= 0 ? 1 : -1,
    };
  });
  const axis = (id: string) =>
    requireOne(
      axes.map((a) => ({ ...a, id: a.shaft.id })),
      id,
      '选定轴',
    );
  const external = (id: string) => {
    if (!mechanism.gearIds.includes(id)) {
      throw new EditorError('G2_SCOPE_INCOMPLETE', 'G2外轮不在机构成员中');
    }
    return requireOne(m.gears, id, '外轮');
  };
  const internal = (id: string): InternalGearRecord => {
    if (!mechanism.internalGearIds?.includes(id)) {
      throw new EditorError('G2_SCOPE_INCOMPLETE', 'G2内圈不在机构成员中');
    }
    return requireOne(g2.internalGears, id, '内圈');
  };
  const owner = (partId: string) => {
    const owners = s.bodies.filter((body) => body.partIds.includes(partId));
    if (owners.length !== 1) {
      throw new EditorError('G2_PART_OWNERSHIP', '真实板件必须有唯一选定刚体');
    }
    return owners[0].id;
  };
  if (mechanism.fourBarIds?.length) {
    return buildFourBar(
      s,
      boardReport,
      [...clusters.values()],
      axes,
      n,
      joints,
      root,
      ref,
      drive.angularVelocityRadPerSec,
    );
  }
  if (mechanism.camFollowerIds?.length) {
    return buildCam(
      s,
      boardReport,
      [...clusters.values()],
      axes,
      n,
      joints,
      root,
      ref,
      drive.angularVelocityRadPerSec,
    );
  }
  for (const id of mechanism.fixedGearBindingIds ?? []) {
    const binding = requireOne(g2.fixedGearBindings, id, '真实固定外轮绑定');
    const gear = external(binding.gearId);
    if (
      gear.shaftId ||
      owner(gear.partId) !== binding.fixedBodyId ||
      (mechanism.fixedGearBindingIds ?? []).filter(
        (otherId) => requireOne(g2.fixedGearBindings, otherId, '固定外轮绑定').gearId === gear.id,
      ).length !== 1
    ) {
      throw new EditorError(
        'G2_FIXED_GEAR_UNBOUND',
        '固定外轮绑定不能忽略、重复或覆盖实际运动轴；必须属于真实fixed body',
      );
    }
    fixed(binding.fixedBodyId);
  }
  for (const id of mechanism.gearIds) {
    const g = external(id);
    const part = requireOne(s.parts, g.partId, '外轮板件');
    await assertGearGeneration(part, g);
    parallel(direction(part, [0, 0, 1]), n, '外轮板面');
    if (g.shaftId) {
      const a = axis(g.shaftId);
      const world = getShaftWorldFrame(p, a.shaft);
      if (root(owner(part.id)) !== a.clusterId || v(part.position).sub(a.center).cross(n).length() > EPS) {
        throw new EditorError('G2_GEAR_AXIS_MISMATCH', '外輪实际中心/刚体与轴失配');
      }
      if (
        Math.abs(
          wrap(
            phase(v(world.zeroDirectionUnit), direction(part, [1, 0, 0]), v(world.axisUnit)) -
              a.shaft.initialAngleRad -
              g.phaseRad,
          ),
        ) > 1e-9
      ) {
        throw new EditorError('G2_PHASE_POSE_MISMATCH', '外轮真实齿向与保存轴相位不一致');
      }
    } else {
      const binding = (mechanism.fixedGearBindingIds ?? [])
        .map((id) => requireOne(g2.fixedGearBindings, id, '固定外轮绑定'))
        .find((b) => b.gearId === id);
      if (!binding || owner(part.id) !== binding.fixedBodyId) {
        throw new EditorError('G2_FIXED_GEAR_UNBOUND', '无shaft外轮必须显式绑定真实fixed body');
      }
      fixed(binding.fixedBodyId);
    }
  }
  for (const id of mechanism.internalGearIds ?? []) {
    const g = internal(id);
    await assertG2Generation(p, g);
    const part = requireOne(s.parts, g.partId, '内圈板件');
    parallel(direction(part, [0, 0, 1]), n, '内圈板面');
    if (g.fixedBodyId) {
      if (owner(part.id) !== g.fixedBodyId || g.shaftId) {
        throw new EditorError('G2_FIXED_GEAR_UNBOUND', '内圈固定/轴绑定互斥且须属于真实body');
      }
      fixed(g.fixedBodyId);
    } else if (
      !g.shaftId ||
      root(owner(part.id)) !== axis(g.shaftId).clusterId ||
      v(part.position).sub(axis(g.shaftId).center).cross(n).length() > EPS
    ) {
      throw new EditorError('G2_INTERNAL_UNBOUND', '运动内圈必须有真实同轴板轴');
    } else {
      const a = axis(g.shaftId);
      const world = getShaftWorldFrame(p, a.shaft);
      if (
        Math.abs(
          wrap(
            phase(v(world.zeroDirectionUnit), direction(part, [1, 0, 0]), v(world.axisUnit)) -
              a.shaft.initialAngleRad -
              g.phaseRad,
          ),
        ) > 1e-9
      ) {
        throw new EditorError('G2_PHASE_POSE_MISMATCH', '运动内圈真实齿向与保存轴相位不一致');
      }
    }
  }
  const motions: Motion[] = [];
  const gearShaftIds = new Map<string, string | null>();
  let definition: Runtime['definition'];
  let working: [number, number] | null = null;
  const assign = (
    body: string,
    coefficient: number,
    origin: THREE.Vector3,
    kind: Motion['kind'] = 'fixed-axis',
    extra: Partial<Motion> = {},
  ) => {
    const clusterId = root(body);
    if (clusters.get(clusterId)!.fixed) {
      if (coefficient !== 0) {
        throw new EditorError('G2_FIXED_MEMBER_DRIVEN', '真实fixed cluster被要求运动');
      }
      return;
    }
    if (motions.some((motion) => motion.clusterId === clusterId)) {
      throw new EditorError('G2_BODY_MOTION_CONFLICT', '同一刚体有重复/矛盾运动分配');
    }
    motions.push({ clusterId, coefficient, center: origin.clone(), kind, ...extra });
  };
  const initial = (part: Part) => phase(zero, direction(part, [1, 0, 0]), n);
  const gearData = (g: ReturnType<typeof external> | InternalGearRecord) => ({
    id: g.id,
    teeth: g.parameters.teeth,
    moduleMm: g.parameters.moduleMm,
    pressureAngleDeg: g.parameters.pressureAngleDeg,
    profileShift: 'profileShift' in g.parameters ? g.parameters.profileShift : 0,
    initialAngleRad: initial(byPart.get(g.partId)!),
  });
  const verifyInternalPhase = (
    record: { phaseDifferenceRad: number },
    pinion: ReturnType<typeof external>,
    ring: InternalGearRecord,
  ) => {
    const a = byPart.get(pinion.partId)!;
    const b = byPart.get(ring.partId)!;
    const normal = ring.shaftId ? axis(ring.shaftId).direction : direction(b, [0, 0, 1]);
    const zero = direction(b, [1, 0, 0]);
    const beta = phase(zero, v(a.position).sub(v(b.position)).normalize(), normal);
    const theta = phase(zero, direction(a, [1, 0, 0]), normal);
    const actual =
      -pinion.parameters.teeth * theta - (ring.parameters.teeth - pinion.parameters.teeth) * beta;
    if (Math.abs(wrap(actual - record.phaseDifferenceRad)) > 1e-9) {
      throw new EditorError('G2_INTERNAL_PHASE_RECORD', '保存内啮合相位与实际齿向/中心线不一致');
    }
  };
  const layers = (a: Part, b: Part) => {
    const da = v(a.position).dot(n);
    const db = v(b.position).dot(n);
    if (
      Math.min(da + a.thickness / 2, db + b.thickness / 2) -
        Math.max(da - a.thickness / 2, db - b.thickness / 2) <=
      EPS
    ) {
      throw new EditorError('G2_GEAR_LAYER_DISJOINT', '真实齿轮层面没有重叠，不能凭理想啮合传动');
    }
  };
  const planetIds = mechanism.planetaryIds ?? [];
  const rackIds = mechanism.rackMeshIds ?? [];
  const innerIds = mechanism.internalMeshIds ?? [];
  if (planetIds.length === 1 && !rackIds.length) {
    const record = requireOne(g2.planetaries, planetIds[0], '行星组');
    const sun = external(record.sunGearId);
    const ring = internal(record.ringGearId);
    const sunPart = byPart.get(sun.partId)!;
    const ringPart = byPart.get(ring.partId)!;
    if (record.carrierShaftId) {
      const carrierAxis = axis(record.carrierShaftId);
      if (
        carrierAxis.clusterId !== root(record.carrierBodyId) ||
        carrierAxis.center.clone().sub(center).cross(n).length() > EPS
      ) {
        throw new EditorError('G2_CARRIER_AXIS_MISMATCH', '声明载体板轴必须属于真实载体且与太阳轮/齿圈共轴');
      }
    }
    if (
      new Set(record.planets.map((item) => item.gearId)).size !== record.planets.length ||
      record.planets.length < 1
    ) {
      throw new EditorError('G2_PLANETARY_PIN_UNBOUND', '行星组必须包含互不重复的真实行星');
    }
    if (
      v(sunPart.position).sub(v(ringPart.position)).cross(n).length() > EPS ||
      v(sunPart.position).sub(center).cross(n).length() > EPS
    ) {
      throw new EditorError('G2_PLANETARY_COAXIAL', '实际太阳轮、齿圈和输入轴不共轴');
    }
    const carrierRef = ref(record.carrierBodyId);
    const carrierAngle = phase(zero, direction(carrierRef, [1, 0, 0]), n);
    const planets = record.planets.map((item) => {
      if (
        !mechanism.motionJointIds.includes(item.carrierJointId) ||
        !byBody.get(record.carrierBodyId)?.partIds.includes(item.carrierSupportPartId)
      ) {
        throw new EditorError('G2_SCOPE_INCOMPLETE', '行星真实载体孔/销副遗漏');
      }
      const g = external(item.gearId);
      const a = axis(item.shaftId);
      const joint = requireOne(joints, item.carrierJointId, '行星转动副');
      if (
        joint.type !== 'revolute' ||
        g.shaftId !== item.shaftId ||
        joint.bodyAId !== record.carrierBodyId ||
        root(joint.bodyBId) !== a.clusterId ||
        !joint.bearingSeats.some(
          (seat) =>
            seat.supportPartId === item.carrierSupportPartId &&
            seat.holeIndex === item.carrierHoleIndex &&
            seat.journalPartIds.some((id) => a.shaft.journalPartIds.includes(id)),
        )
      ) {
        throw new EditorError('G2_PLANETARY_PIN_UNBOUND', '行星必须由真实载体孔和其板轴销转动副支持');
      }
      const point = v(localToWorld(carrierRef, joint.anchorAmm));
      close(point, v(localToWorld(ref(joint.bodyBId), joint.anchorBmm)), '行星销');
      if (point.clone().sub(a.center).cross(n).length() > EPS) {
        throw new EditorError('G2_PLANETARY_PIN_AXIS', '载体孔/锚点不在实际行星轴线上');
      }
      const d = point.clone().sub(center);
      const radial = d.clone().addScaledVector(n, -d.dot(n));
      layers(sunPart, byPart.get(g.partId)!);
      layers(ringPart, byPart.get(g.partId)!);
      return { item, g, a, beta: phase(zero, radial.clone().normalize(), n), radius: radial.length() };
    });
    const base = planets[0].beta;
    const sorted = planets
      .slice()
      .sort((a, b) => ((a.beta - base + TAU) % TAU) - ((b.beta - base + TAU) % TAU));
    if (
      sorted.some(
        (item) =>
          item.g.parameters.teeth !== sorted[0].g.parameters.teeth ||
          item.g.parameters.moduleMm !== sun.parameters.moduleMm ||
          item.g.parameters.pressureAngleDeg !== sun.parameters.pressureAngleDeg ||
          item.g.parameters.profileShift !== 0,
      )
    ) {
      throw new EditorError(
        'G2_PLANET_PARAMETERS_MISMATCH',
        '标准行星必须采用相同实际齿数/模数/压力角与零变位',
      );
    }
    const orbit = (sun.parameters.moduleMm * (sun.parameters.teeth + sorted[0].g.parameters.teeth)) / 2;
    if (sorted.some((item) => Math.abs(item.radius - orbit) > EPS)) {
      throw new EditorError('G2_PLANETARY_HOLE_RADIUS', '真实载体孔不在标准共同节圆的公转半径上');
    }
    if (sorted.some((item, i) => Math.abs(wrap(item.beta - base - (i * TAU) / sorted.length)) > 1e-10)) {
      throw new EditorError('G2_PLANETARY_HOLE_SPACING', '真实载体孔不是等距行星装配位置');
    }
    if (record.fixedMember === 'sun') {
      fixed(owner(sun.partId));
    } else if (record.fixedMember === 'ring') {
      fixed(owner(ring.partId));
    } else {
      fixed(record.carrierBodyId);
    }
    const inputId =
      record.inputMember === 'sun'
        ? sun.shaftId
        : record.inputMember === 'ring'
          ? ring.shaftId
          : record.carrierShaftId;
    if (!inputId || drive.shaftId !== inputId) {
      throw new EditorError('G2_INPUT_MEMBER_MISMATCH', '唯一真实drive不对应行星声明输入');
    }
    if (record.fixedMember !== 'carrier') {
      if (!record.carrierAxisJointId || !mechanism.motionJointIds.includes(record.carrierAxisJointId)) {
        throw new EditorError('G2_CARRIER_AXIS_MISSING', '移动载体必须有明确真实中心转动副');
      }
      const joint = requireOne(joints, record.carrierAxisJointId, '载体中心副');
      if (
        joint.type !== 'revolute' ||
        root(joint.bodyBId) !== root(record.carrierBodyId) ||
        !clusters.get(root(joint.bodyAId))?.fixed
      ) {
        throw new EditorError('G2_CARRIER_AXIS_MISSING', '载体中心副没有真实机架支承');
      }
      if (v(localToWorld(carrierRef, joint.anchorBmm)).sub(center).cross(n).length() > EPS) {
        throw new EditorError('G2_CARRIER_AXIS_MISMATCH', '载体实际中心副未和太阳轮/齿圈共轴');
      }
    }
    definition = compileStandardPlanetary({
      sun: gearData(sun),
      ring: gearData(ring),
      planet: {
        teeth: sorted[0].g.parameters.teeth,
        moduleMm: sorted[0].g.parameters.moduleMm,
        pressureAngleDeg: sorted[0].g.parameters.pressureAngleDeg,
      },
      carrier: {
        id: record.carrierBodyId,
        initialAngleRad: carrierAngle,
        orbitPhaseRad: base - carrierAngle,
      },
      planets: sorted.map((item) => ({
        id: item.g.id,
        initialAngleRad: initial(byPart.get(item.g.partId)!),
      })),
      fixedMembers: [record.fixedMember],
      drives: [{ id: drive.id, member: record.inputMember }],
      frame: {
        centerWorldMm: center.toArray() as Vec3,
        axisUnit: n.toArray() as Vec3,
        zeroDirectionUnit: zero.toArray() as Vec3,
      },
    });
    assign(owner(sun.partId), numeric(definition.ratiosToInput.sun), center);
    assign(owner(ring.partId), numeric(definition.ratiosToInput.ring), center);
    assign(record.carrierBodyId, numeric(definition.ratiosToInput.carrier), center);
    for (const item of sorted) {
      assign(
        item.a.shaft.bodyId,
        numeric(definition.ratiosToInput.planetAbsolute),
        item.a.center,
        'orbiting-axis',
        { orbitCenter: center.clone(), orbitCoefficient: numeric(definition.ratiosToInput.carrier) },
      );
    }
    gearShaftIds.set(sun.id, sun.shaftId);
    gearShaftIds.set(ring.id, ring.shaftId);
    sorted.forEach((item) => gearShaftIds.set(item.g.id, item.g.shaftId));
    for (const id of innerIds) {
      const mesh = requireOne(g2.internalMeshes, id, '内啮合');
      if (mesh.internalGearId !== ring.id || !sorted.some((item) => item.g.id === mesh.pinionGearId)) {
        throw new EditorError('G2_COMPOSITE_UNSUPPORTED', '附加内啮合不属于当前行星组，不能忽略');
      }
      verifyInternalPhase(mesh, external(mesh.pinionGearId), ring);
    }
  } else if (!planetIds.length && innerIds.length === 1 && !rackIds.length) {
    const record = requireOne(g2.internalMeshes, innerIds[0], '内啮合');
    const pinion = external(record.pinionGearId);
    const ring = internal(record.internalGearId);
    const a = byPart.get(pinion.partId)!;
    const b = byPart.get(ring.partId)!;
    layers(a, b);
    verifyInternalPhase(record, pinion, ring);
    const ringCenter = v(b.position);
    const delta = v(a.position).sub(ringCenter);
    const beta = phase(zero, delta.clone().addScaledVector(n, -delta.dot(n)).normalize(), n);
    const input =
      drive.shaftId === pinion.shaftId ? 'pinion' : drive.shaftId === ring.shaftId ? 'ring' : null;
    if (!input) {
      throw new EditorError('G2_INPUT_MEMBER_MISMATCH', '唯一真实drive不对应内啮合输入');
    }
    if (ring.fixedBodyId) {
      throw new EditorError(
        'G2_FIXED_INTERNAL_PAIR_UNSUPPORTED',
        '固定齿圈配非轨道pinion不允许非零内部运动；需使用真实行星/轨道载体拓扑',
      );
    }
    definition = compileInternalGearPair({
      pinion: gearData(pinion),
      ring: gearData(ring),
      drive: input,
      centerAngleRad: beta,
      frame: {
        centerWorldMm: ringCenter.toArray() as Vec3,
        axisUnit: n.toArray() as Vec3,
        zeroDirectionUnit: zero.toArray() as Vec3,
      },
    });
    if (Math.abs(delta.clone().cross(n).length() - definition.centerDistanceMm) > EPS) {
      throw new EditorError('G2_INTERNAL_CENTRE_DISTANCE', '实际内啮合轴距与共同模数不一致');
    }
    assign(owner(a.id), numeric(definition.ratiosToInput.pinion), axis(pinion.shaftId!).center);
    assign(owner(b.id), numeric(definition.ratiosToInput.ring), axis(ring.shaftId!).center);
    gearShaftIds.set(pinion.id, pinion.shaftId);
    gearShaftIds.set(ring.id, ring.shaftId);
  } else if (!planetIds.length && rackIds.length === 1 && !innerIds.length) {
    const mesh = requireOne(g2.rackMeshes, rackIds[0], '齿条啮合');
    const pinion = external(mesh.pinionGearId);
    const rack = requireOne(g2.racks, mesh.rackId, '齿条');
    if (
      mechanism.rackIds?.length !== 1 ||
      mechanism.rackIds[0] !== rack.id ||
      !rack.bodyId ||
      !rack.prismaticJointId
    ) {
      throw new EditorError(
        'G2_RACK_UNBOUND',
        '齿条需要唯一已求解的真实profile/body及有限导轨，不能忽略同Part上的其它配方',
      );
    }
    await assertG2Generation(p, rack);
    const part = byPart.get(rack.partId)!;
    if (!part || owner(part.id) !== rack.bodyId || drive.shaftId !== pinion.shaftId) {
      throw new EditorError('G2_INPUT_MEMBER_MISMATCH', '齿条/输入外轮真实body/drive不一致');
    }
    if (
      rack.parameters.moduleMm !== pinion.parameters.moduleMm ||
      rack.parameters.pressureAngleDeg !== pinion.parameters.pressureAngleDeg ||
      rack.parameters.profileShift !== 0
    ) {
      throw new EditorError(
        'G2_RACK_PROFILE_MISMATCH',
        '真实齿条与小齿轮必须有相同模数/压力角，当前支持零变位',
      );
    }
    const guide = requireOne(joints, rack.prismaticJointId, '真实导轨');
    if (
      guide.type !== 'prismatic' ||
      root(guide.bodyBId) !== root(rack.bodyId) ||
      !clusters.get(root(guide.bodyAId))?.fixed
    ) {
      throw new EditorError('G2_RACK_GUIDE_UNSUPPORTED', '齿条导轨必须由实际机架约束');
    }
    const x = direction(part, [1, 0, 0]);
    const y = direction(part, [0, 1, 0]);
    const travel = direction(ref(guide.bodyAId), guide.axisAUnit);
    const pinionPart = byPart.get(pinion.partId)!;
    const pinCenter = axis(pinion.shaftId!).center;
    parallel(direction(part, [0, 0, 1]), n, '齿条板面');
    parallel(travel, x, '实际齿条导轨');
    if (travel.dot(x) < 0) {
      throw new EditorError('G2_RACK_GUIDE_SIGN', '当前齿条导轨需与真实local+X同向，不能反解限位记录');
    }
    const relative = pinCenter.clone().sub(v(part.position));
    const radius = (pinion.parameters.moduleMm * pinion.parameters.teeth) / 2;
    if (Math.abs(relative.dot(y) - radius) > EPS) {
      throw new EditorError('G2_RACK_PITCH_LINE', '真实小齿轮中心未放在齿条真实y=0节线正侧的节圆半径处');
    }
    const sign = n.clone().cross(y.clone().negate()).dot(x) >= 0 ? 1 : -1;
    if (mesh.travelSign !== sign) {
      throw new EditorError('G2_RACK_TRAVEL_SIGN', '记录行程方向与真实轴/节线/导轨相反');
    }
    close(
      v(localToWorld(ref(guide.bodyAId), guide.anchorAmm)),
      v(localToWorld(ref(guide.bodyBId), guide.anchorBmm)),
      '齿条导轨',
    );
    layers(part, pinionPart);
    const x0 = v(part.position).sub(pinCenter).dot(x);
    const theta0 = phase(x, direction(pinionPart, [1, 0, 0]), n);
    const pitch = Math.PI * rack.parameters.moduleMm;
    const halfLength = (rack.parameters.teeth * pitch) / 2;
    const pinionRadius = pinionPart.outline.reduce((r, [x, y]) => Math.max(r, Math.hypot(x, y)), 0);
    if (
      Math.max(...guide.limitsMm.map((limit) => Math.abs(x0 + limit))) + pinionRadius + pitch >
      halfLength
    ) {
      throw new EditorError(
        'G2_RACK_TOOTH_COVERAGE',
        '真实有限齿条在导轨整个行程不能持续覆盖小齿轮与一个完整齿距；无穿模不能代替持续传动',
      );
    }
    definition = compileRackPinion({
      pinion: { ...gearData(pinion), initialAngleRad: theta0 },
      rackId: part.id,
      initialRackPositionMm: x0,
      guideLimitsMm: [x0 + guide.limitsMm[0], x0 + guide.limitsMm[1]],
      rotationToTranslationSign: sign,
      pitchPhaseRad: mesh.phaseInvariantRad,
    });
    working = [
      guide.limitsMm[0] / definition.translationMmPerInputRad,
      guide.limitsMm[1] / definition.translationMmPerInputRad,
    ].sort((a, b) => a - b) as [number, number];
    assign(owner(pinionPart.id), 1, pinCenter);
    assign(rack.bodyId, definition.translationMmPerInputRad, v(part.position), 'slider', {
      direction: x,
      limits: [...guide.limitsMm],
    });
    gearShaftIds.set(pinion.id, pinion.shaftId);
  } else {
    throw new EditorError(
      'G2_TOPOLOGY_UNSUPPORTED',
      '当前G2运行态要求一个实际rack/internal/standardplanetary主拓扑，不冻结其它机构',
    );
  }
  const solvedGears = new Set(gearShaftIds.keys());
  if (
    [...mechanism.gearIds, ...(mechanism.internalGearIds ?? [])].some((id) => !solvedGears.has(id)) ||
    (mechanism.rackIds ?? []).some(
      (id) =>
        definition.kind !== 'rack-pinion' || requireOne(g2.racks, id, '齿条').partId !== definition.rackId,
    )
  ) {
    throw new EditorError(
      'G2_COMPOSITE_UNSUPPORTED',
      '选定机构包含没有由当前真实拓扑求解的齿轮/齿条，不能静默忽略',
    );
  }
  for (const cluster of clusters.values()) {
    if (!cluster.fixed && !motions.some((motion) => motion.clusterId === cluster.id)) {
      throw new EditorError('G2_UNSOLVED_BODY', '选定实际body没有完整运动解，不能默认冻结', {
        bodyIds: cluster.bodyIds,
      });
    }
  }
  const pivots: G2PivotMotion[] = [];
  const jointFrames = joints
    .filter((joint) => joint.type !== 'fixed')
    .map((joint) => {
      const a = root(joint.bodyAId);
      const b = root(joint.bodyBId);
      const axisA = direction(ref(joint.bodyAId), joint.axisAUnit);
      const axisB = direction(ref(joint.bodyBId), joint.axisBUnit);
      parallel(axisA, axisB, '实际运动副');
      if (joint.type === 'revolute') {
        parallel(axisA, n, '实际销轴');
        const point = v(localToWorld(ref(joint.bodyAId), joint.anchorAmm));
        close(point, v(localToWorld(ref(joint.bodyBId), joint.anchorBmm)), '转动副');
        const ma = motions.find((motion) => motion.clusterId === a);
        const mb = motions.find((motion) => motion.clusterId === b);
        const pa = ma?.kind === 'orbiting-axis' ? ma : mb?.kind === 'orbiting-axis' ? mb : null;
        if (
          pa &&
          ((ma?.kind === 'orbiting-axis' && mb?.kind === 'orbiting-axis') ||
            point.clone().sub(pa.center).cross(n).length() > EPS)
        ) {
          throw new EditorError('G2_UNSOLVED_JOINT', '行星销副没有真实共同轨道中心闭合');
        }
        if (pa) {
          const other = ma === pa ? mb : ma;
          if (
            other
              ? other.kind !== 'fixed-axis' ||
                Math.abs(other.coefficient - pa.orbitCoefficient!) > 1e-12 ||
                other.center.clone().sub(pa.orbitCenter!).cross(n).length() > EPS
              : pa.orbitCoefficient !== 0
          ) {
            throw new EditorError(
              'G2_UNSOLVED_JOINT',
              '行星轴的另一端未随同一真实载体轨道运动，不能忽略额外固定约束',
            );
          }
        }
        if (
          !pa &&
          ((ma && point.clone().sub(ma.center).cross(n).length() > EPS) ||
            (mb && point.clone().sub(mb.center).cross(n).length() > EPS))
        ) {
          throw new EditorError('G2_UNSOLVED_JOINT', '转动副真实锚点不在固定共同轴上');
        }
        pivots.push(
          frozen({
            jointId: joint.id,
            rigidGroupAId: a,
            rigidGroupBId: b,
            initialWorldMm: point.toArray() as Vec3,
            axisUnit: n.toArray() as Vec3,
            proof: pa ? 'planet-carrier-pin-closure' : 'fixed-bearing-axis',
          }),
        );
      } else {
        const mover = motions.find((motion) => motion.clusterId === b && motion.kind === 'slider');
        if (!mover || !clusters.get(a)?.fixed) {
          throw new EditorError('G2_UNSOLVED_JOINT', '附加滑动副没有真实固定导轨位置解');
        }
        parallel(axisA, mover.direction!, '实际附加导轨');
        close(
          v(localToWorld(ref(joint.bodyAId), joint.anchorAmm)),
          v(localToWorld(ref(joint.bodyBId), joint.anchorBmm)),
          '附加滑轨',
        );
        const coefficient = mover.coefficient * axisA.dot(mover.direction!);
        const range = joint.limitsMm.map((bound) => bound / coefficient).sort((a, b) => a - b);
        if (working) {
          working = [Math.max(working[0], range[0]), Math.min(working[1], range[1])];
          if (working[0] > working[1] || working[0] > 0 || working[1] < 0) {
            throw new EditorError('G2_PRISMATIC_LIMIT', '真实多个导轨的可达范围矛盾');
          }
        }
        return { joint: structuredClone(joint), a, b, sign: 1, linearCoefficient: coefficient };
      }
      return { joint: structuredClone(joint), a, b, sign: axisB.dot(n) >= 0 ? 1 : -1 };
    });
  if (working) {
    for (const motion of motions.filter((motion) => motion.kind === 'slider')) {
      motion.limits = working.map((angle) => angle * motion.coefficient).sort((a, b) => a - b) as [
        number,
        number,
      ];
    }
  }
  const runtime = new Runtime(
    p.id,
    p.revision,
    mechanism.id,
    definition,
    boardReport,
    new WeakRef(p),
    [...clusters.values()],
    motions,
    axes,
    n,
    drive.angularVelocityRadPerSec,
    gearShaftIds,
    jointFrames,
    boundsFor(byPart, [...clusters.values()], motions, n),
    Object.freeze(pivots) as unknown as G2PivotMotion[],
    working,
  );
  runtime.reset();
  return runtime;
}

type Entry = {
  signature: string;
  revision: number;
  projectId: string;
  cancelled: boolean;
  promise: Promise<PreparedG2Runtime>;
  runtime?: PreparedG2Runtime;
};
const cache = new Map<string, Entry>();
export async function prepareIsolatedG2Runtime(
  project: Project,
  mechanismId: string,
): Promise<PreparedG2Runtime> {
  const selected = scope(project, mechanismId);
  const stamp = signature(selected);
  const revision = project.revision;
  const runtime = await build(selected);
  if (project.revision !== revision || signature(selected) !== stamp) {
    runtime.dispose();
    throw new EditorError('G2_RUNTIME_STALE', 'G2准备期间源数据改变');
  }
  return runtime;
}
export async function prepareG2Runtime(project: Project, mechanismId: string): Promise<PreparedG2Runtime> {
  const selected = scope(project, mechanismId);
  const stamp = signature(selected);
  const key = `${project.id}\0${project.revision}\0${mechanismId}`;
  for (const [id, entry] of cache) {
    if (entry.projectId === project.id && entry.revision !== project.revision) {
      entry.cancelled = true;
      entry.runtime?.dispose();
      cache.delete(id);
    }
  }
  const previous = cache.get(key);
  if (previous && previous.signature === stamp && !previous.cancelled && !previous.runtime?.disposed) {
    return previous.promise;
  }
  if (previous) {
    previous.cancelled = true;
    previous.runtime?.dispose();
    cache.delete(key);
  }
  const entry = {
    signature: stamp,
    revision: project.revision,
    projectId: project.id,
    cancelled: false,
  } as Entry;
  entry.promise = build(selected)
    .then((runtime) => {
      if (
        entry.cancelled ||
        cache.get(key) !== entry ||
        project.revision !== entry.revision ||
        signature(selected) !== stamp
      ) {
        runtime.dispose();
        throw new EditorError('G2_RUNTIME_STALE', 'G2准备已取消或陈旧');
      }
      entry.runtime = runtime;
      return runtime;
    })
    .catch((error) => {
      if (cache.get(key) === entry) {
        cache.delete(key);
      }
      throw error;
    });
  cache.set(key, entry);
  return entry.promise;
}
export function invalidateG2RuntimeCache(projectId?: string) {
  for (const [id, entry] of cache) {
    if (projectId === undefined || projectId === entry.projectId) {
      entry.cancelled = true;
      entry.runtime?.dispose();
      cache.delete(id);
    }
  }
}
