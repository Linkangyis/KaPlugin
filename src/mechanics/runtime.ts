import * as THREE from 'three';
import { EditorError, type Part, type Project, type Vec3 } from '../core/types';
import { localToWorld, normalizeProfile, partMatrix, partQuaternion } from '../core/geometry';
import type { PartPose } from '../render/geometry';
import { inspectConnections } from '../manufacturing/connection-inspection';
import { generateBoardMechanismModule } from './board-modules';
import {
  assertGearGeneration,
  geometryDigest,
  sameGearOutline,
  stableGenerationJSON,
} from './generation-stamp';
import {
  compileGearTrain,
  sampleGearTrain,
  sampleGearTrainAtInputAngle,
  sampleSliderCrank,
  sliderCrankRange,
  type CompiledGearTrain,
  type GearTrainSample,
  type ShaftSample,
  type GearSample,
  type SliderCrankSample,
} from './kinematics';
import {
  createEmptyMechanics,
  mechanicsEntities,
  requiredMechanicsFeatures,
  type BoardBody,
  type BoardShaft,
  type GeneratedBoardModule,
  type MechanicsData,
  type MechanismRecord,
  type MotionJointRecord,
  type SliderCrankRecord,
} from './model';
import { validateMechanicsReadiness } from './validation';

export interface MechanismPartPose extends PartPose {
  quaternion: [number, number, number, number];
}
export interface MechanismSliderSample extends SliderCrankSample {
  id: string;
  crankShaftAngleRad: number;
  guideDisplacementMm: number;
  prismaticCoordinateMm: number;
  crankPinWorldMm: Vec3;
  sliderPinWorldMm: Vec3;
}
export interface MechanismRuntimeSample {
  model: 'ideal-kinematics';
  projectId: string;
  sourceRevision: number;
  mechanismId: string;
  timeSec: number;
  inputAngleDeltaRad: number;
  poses: ReadonlyMap<string, MechanismPartPose>;
  shafts: ShaftSample[];
  gears: GearSample[];
  sliderCranks: MechanismSliderSample[];
  fullPoseRepeatInputTurns: string;
  assumptions: string;
}
/** Analytic bounds in input radians, prepared from every actual outline vertex
 * on both board faces. These are geometry bounds, not sampled observations. */
export interface MechanismPartMotion {
  partId: string;
  rigidGroupId: string;
  kind: 'fixed' | 'fixed-axis' | 'connecting-rod' | 'slider';
  axisUnit: Vec3;
  axialRangeMm: [number, number];
  completeCycleBoundsWorldMm: { min: Vec3; max: Vec3 };
  maximumPointSpeedMmPerInputRad: number;
  maximumPointAccelerationMmPerInputRad2: number;
  maximumPointDeviationFromIdealPlaneMm: number;
  rotation?: { centerWorldMm: Vec3; angleRatioToInput: number };
  translation?: { axisUnit: Vec3; minimumMm: number; maximumMm: number };
}
export interface MechanismPivotMotion {
  jointId: string;
  rigidGroupAId: string;
  rigidGroupBId: string;
  initialWorldMm: Vec3;
  axisUnit: Vec3;
  proof: 'fixed-bearing-axis' | 'slider-crank-pin-closure';
}
export interface MechanismAngularRange {
  status: 'passed' | 'incomplete';
  inputRangeRad: [number, number];
  constraints: {
    jointId: string;
    limitsRad: [number, number];
    boundedRelativeAngleRad: [number, number];
    certified: boolean;
  }[];
  reason?: string;
}
export interface PreparedMechanismRuntime {
  readonly projectId: string;
  readonly sourceRevision: number;
  readonly mechanismId: string;
  readonly disposed: boolean;
  sample(timeSec: number): MechanismRuntimeSample;
  sampleAtInputAngle(
    inputAngleDeltaRad: number,
    inputAngularVelocityRadPerSec?: number,
    timeSec?: number,
  ): MechanismRuntimeSample;
  reset(): MechanismRuntimeSample;
  describeMotion(): readonly MechanismPartMotion[];
  describePivots(): readonly MechanismPivotMotion[];
  certifyAngularLimits(inputAngleFromRad: number, inputAngleToRad: number): MechanismAngularRange;
  dispose(): void;
}

type Binding = {
  partId: string;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  rotation: Vec3;
  visible: boolean;
};
type Cluster = { id: string; bodyIds: string[]; bindings: Binding[]; fixed: boolean; shaftIds: string[] };
type Axis = {
  shaft: BoardShaft;
  center: THREE.Vector3;
  direction: THREE.Vector3;
  sign: 1 | -1;
  clusterId: string;
  representativeId: string;
};
type JointFrame = { joint: MotionJointRecord; clusterA: string; clusterB: string; axisBSign: 1 | -1 };
type Linkage = {
  record: SliderCrankRecord;
  shaft: Axis;
  rodCluster: string;
  sliderCluster: string;
  initialPin: THREE.Vector3;
  initialSliderPin: THREE.Vector3;
  initialRodA: THREE.Vector3;
  initialRodB: THREE.Vector3;
  center: THREE.Vector3;
  x: THREE.Vector3;
  y: THREE.Vector3;
  normal: THREE.Vector3;
  startCrankAngle: number;
  startRodVector: THREE.Vector3;
  startSliderX: number;
  restGuideCoordinate: number;
  guideLimits: [number, number];
};
type Scope = { mechanism: MechanismRecord; mechanics: MechanicsData; parts: Part[]; source: Project };
type CacheEntry = {
  projectId: string;
  revision: number;
  signature: string;
  promise: Promise<PreparedMechanismRuntime>;
  runtime?: PreparedMechanismRuntime;
  cancelled: boolean;
};
const cache = new Map<string, CacheEntry>();
let preparationsStarted = 0;
const POSITION_TOLERANCE = 1e-8;
const ANGLE_TOLERANCE = 1e-6;
const AXIS_ROUNDOFF = 1e-12;
const assumptions =
  '理想运动学：仅声明的机架保持设计姿态，转子采用显式固定平行轴，胶接已按真实材料表面核验；没有计算齿面受力、摩擦、自由世界稳定性、木料强度或生产放行。';

function find<T extends { id: string }>(items: readonly T[], id: string, kind: string): T {
  const matches = items.filter((item) => item.id === id);
  if (matches.length !== 1) {
    throw new EditorError('MECHANISM_RUNTIME_REFERENCE', `${kind}必须存在且 ID 唯一：${id}`);
  }
  return matches[0];
}
function vector(p: Vec3): THREE.Vector3 {
  return new THREE.Vector3(...p);
}
function worldAxis(part: Part, local: Vec3): THREE.Vector3 {
  return vector(local).applyQuaternion(partQuaternion(part)).normalize();
}
function close(a: THREE.Vector3, b: THREE.Vector3, label: string): void {
  const roundoff = 64 * Number.EPSILON * Math.max(1, a.length(), b.length());
  if (a.distanceTo(b) > Math.min(POSITION_TOLERANCE, roundoff)) {
    throw new EditorError('MECHANISM_ANCHOR_MISMATCH', `${label}真实设计锚点未重合`, {
      distanceMm: a.distanceTo(b),
    });
  }
}
function aligned(a: THREE.Vector3, b: THREE.Vector3, label: string): void {
  if (a.clone().cross(b).length() > AXIS_ROUNDOFF) {
    throw new EditorError(
      'MECHANISM_NONPARALLEL_AXIS',
      `${label}轴线不平行，当前固定轴理想求解器不支持该机构`,
    );
  }
}
function selectScope(project: Project, mechanismId: string): Scope {
  const all = project.mechanics;
  if (!all || all.schemaVersion !== 1) {
    throw new EditorError('MECHANISM_RUNTIME_REFERENCE', '没有可运行的受支持机构数据');
  }
  const mechanism = find(all.mechanisms, mechanismId, '机构');
  const scoped = createEmptyMechanics();
  const collections = [
    ['bodyIds', 'bodies'],
    ['shaftIds', 'shafts'],
    ['gearIds', 'gears'],
    ['meshIds', 'meshes'],
    ['motionJointIds', 'motionJoints'],
    ['driveIds', 'drives'],
    ['sliderCrankIds', 'sliderCranks'],
    ['generatedModuleIds', 'generatedModules'],
  ] as const;
  for (const [members, collection] of collections) {
    (scoped[collection] as Array<{ id: string }>) = mechanism[members].map((id) =>
      find(all[collection] as Array<{ id: string }>, id, collection),
    );
  }
  scoped.mechanisms = [mechanism];
  const bodyPartIds = new Set(scoped.bodies.flatMap((body) => body.partIds));
  for (const generated of all.generatedModules) {
    if (
      generated.partIds.some((id) => bodyPartIds.has(id)) &&
      !mechanism.generatedModuleIds.includes(generated.id)
    ) {
      throw new EditorError(
        'MECHANISM_SCOPE_INCOMPLETE',
        '选定刚体包含生成模组的板件，但机构成员遗漏该模组；不能跳过配方核验',
        { generatedModuleId: generated.id },
      );
    }
  }
  const sourceJointIds = new Set([
    ...scoped.bodies.flatMap((body) => body.fixedSourceJointIds),
    ...scoped.motionJoints.flatMap((joint) => (joint.type === 'fixed' ? joint.sourceJointIds : [])),
  ]);
  scoped.migrationWarnings = all.migrationWarnings.filter((warning) => sourceJointIds.has(warning.jointId));
  scoped.requiredFeatures = requiredMechanicsFeatures(scoped);
  const selectedIds = new Set(mechanicsEntities(scoped).map((entity) => entity.id));
  const allIds = new Map<string, number>();
  for (const entity of mechanicsEntities(all)) {
    allIds.set(entity.id, (allIds.get(entity.id) ?? 0) + 1);
  }
  for (const id of selectedIds) {
    if (allIds.get(id) !== 1) {
      throw new EditorError('MECHANISM_RUNTIME_REFERENCE', '选定机构 ID 与其它机构实体重复', { id });
    }
  }
  const source = { ...project, mechanics: scoped }; // Shares immutable assets; never clones them.
  const issues = validateMechanicsReadiness(source).filter((issue) => issue.severity === 'error');
  if (issues.length) {
    throw new EditorError('MECHANISM_DRAFT_NOT_RUNNABLE', issues[0].message, { diagnostics: issues });
  }
  const parts = [...bodyPartIds].map((id) => find(project.parts, id, '真实板件'));
  for (const part of parts) {
    if (
      !Array.isArray(part.position) ||
      part.position.length !== 3 ||
      !Array.isArray(part.rotation) ||
      part.rotation.length !== 3 ||
      ![...part.position, ...part.rotation, part.thickness].every(Number.isFinite) ||
      part.thickness <= 0
    ) {
      throw new EditorError('MECHANISM_INVALID_PART', '选定实际板件的设计位姿或板厚无效', {
        partId: part.id,
      });
    }
    normalizeProfile(part);
  }
  return { mechanism, mechanics: scoped, parts, source };
}
function scopeSignature(scope: Scope): string {
  const jointIds = new Set([
    ...scope.mechanics.bodies.flatMap((body) => body.fixedSourceJointIds),
    ...scope.mechanics.motionJoints.flatMap((joint) => (joint.type === 'fixed' ? joint.sourceJointIds : [])),
    ...scope.mechanics.generatedModules.flatMap((module) => module.sourceJointIds),
  ]);
  return stableGenerationJSON({
    mechanics: scope.mechanics,
    parts: scope.parts.map((part) => ({
      id: part.id,
      outline: part.outline,
      holes: part.holes,
      thickness: part.thickness,
      position: part.position,
      rotation: part.rotation,
      stockId: part.stockId ?? null,
      visible: part.visible,
    })),
    joints: [...jointIds].map((id) => find(scope.source.joints, id, '固定来源接头')),
  });
}
async function verifyBoardModule(project: Project, record: GeneratedBoardModule): Promise<void> {
  if (record.attachment !== 'parametric') {
    throw new EditorError(
      'GENERATED_MODULE_DETACHED',
      '选定机构构件已解除生成关联，不能把来源配方当作当前真实构造',
      { generatedModuleId: record.id },
    );
  }
  if (record.generatorVersion !== 'board-modules/1') {
    throw new EditorError('GENERATOR_VERSION_UNSUPPORTED', '板件模组生成器版本不受支持', {
      generatedModuleId: record.id,
    });
  }
  const reference = find(project.parts, record.referencePartId, '模组参考板件');
  const canonical = generateBoardMechanismModule(
    {
      prefix: record.id,
      stockId: record.recipe.stockId,
      materialId: reference.materialId,
      thicknessMm: reference.thickness,
      minimumBridgeMm: 1e-7,
      center: [0, 0, 0],
      chordToleranceMm: record.recipe.chordToleranceMm,
    },
    record.recipe,
  );
  if (canonical.parts.length !== record.partIds.length) {
    throw new EditorError('GENERATED_PROFILE_MISMATCH', '模组配方与实际板件数量不同', {
      generatedModuleId: record.id,
    });
  }
  const canonicalReference = canonical.parts[record.partIds.indexOf(record.referencePartId)];
  if (!canonicalReference) {
    throw new EditorError('GENERATED_PROFILE_MISMATCH', '模组参考板件不属于名义清单');
  }
  const placement = partMatrix(reference).multiply(partMatrix(canonicalReference).invert());
  for (let i = 0; i < canonical.parts.length; i++) {
    const actual = find(project.parts, record.partIds[i], '模组板件');
    const expected = canonical.parts[i];
    const stamp = record.partGeometryDigests.find((stamp) => stamp.partId === actual.id);
    const expectedMatrix = placement.clone().multiply(partMatrix(expected));
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    expectedMatrix.decompose(p, q, scale);
    if (
      !stamp ||
      stamp.geometryDigest !== (await geometryDigest(actual)) ||
      !sameGearOutline(actual, expected) ||
      Math.abs(actual.thickness - expected.thickness) > 1e-9 ||
      p.distanceTo(vector(actual.position)) > POSITION_TOLERANCE ||
      q.angleTo(partQuaternion(actual)) > ANGLE_TOLERANCE
    ) {
      throw new EditorError(
        'GENERATED_PROFILE_MISMATCH',
        '模组配方、实际轮廓、逐件摘要或相对装配姿态不一致',
        { generatedModuleId: record.id, partId: actual.id },
      );
    }
  }
}
function verifyGlue(project: Project, bodies: BoardBody[], joints: string[], label: string): void {
  const ids = new Set(bodies.flatMap((body) => body.partIds));
  const sources = joints.map((id) => find(project.joints, id, '胶接来源'));
  if (sources.some((joint) => joint.type !== 'glue')) {
    throw new EditorError('MECHANISM_BODY_NOT_RIGID', `${label}的固定来源不是明确胶接`);
  }
  if (ids.size <= 1 && !sources.length) {
    return;
  }
  const inspected = inspectConnections({
    ...project,
    parts: [...ids].map((id) => find(project.parts, id, '胶接板件')),
    joints: sources,
  });
  if (inspected.invalidJoints.length || inspected.connectedComponents.length !== 1) {
    throw new EditorError('MECHANISM_BODY_NOT_RIGID', `${label}的真实材料胶面或固定连通性未通过`, {
      diagnostics: inspected.diagnostics,
    });
  }
}

class Runtime implements PreparedMechanismRuntime {
  private dead = false;
  get disposed() {
    return this.dead;
  }
  constructor(
    readonly projectId: string,
    readonly sourceRevision: number,
    readonly mechanismId: string,
    private projectRef: WeakRef<Project>,
    private train: CompiledGearTrain,
    private driveSign: 1 | -1,
    private axes: Axis[],
    private clusters: Cluster[],
    private linkages: Linkage[],
    private jointFrames: JointFrame[],
    private motion: MechanismPartMotion[],
    private pivots: MechanismPivotMotion[],
  ) {}
  private alive(): void {
    if (this.dead) {
      throw new EditorError('MECHANISM_RUNTIME_DISPOSED', '机构运行态已关闭，需要重新准备');
    }
    const source = this.projectRef.deref();
    if (source && (source.id !== this.projectId || source.revision !== this.sourceRevision)) {
      throw new EditorError('MECHANISM_RUNTIME_STALE', '工程版本已改变，旧运行态不能继续播放');
    }
  }
  sample(timeSec: number): MechanismRuntimeSample {
    this.alive();
    return this.fromSample(sampleGearTrain(this.train, timeSec));
  }
  sampleAtInputAngle(
    inputAngleDeltaRad: number,
    inputAngularVelocityRadPerSec?: number,
    timeSec = 0,
  ): MechanismRuntimeSample {
    this.alive();
    return this.fromSample(
      sampleGearTrainAtInputAngle(
        this.train,
        this.driveSign * inputAngleDeltaRad,
        inputAngularVelocityRadPerSec === undefined
          ? this.train.drive.angularVelocityRadPerSec
          : this.driveSign * inputAngularVelocityRadPerSec,
        timeSec,
      ),
    );
  }
  reset() {
    return this.sampleAtInputAngle(0, 0, 0);
  }
  describeMotion(): readonly MechanismPartMotion[] {
    this.alive();
    return this.motion;
  }
  describePivots(): readonly MechanismPivotMotion[] {
    this.alive();
    return this.pivots;
  }
  certifyAngularLimits(from: number, to: number): MechanismAngularRange {
    this.alive();
    if (![from, to].every(Number.isFinite)) {
      throw new EditorError('MECHANISM_NUMERIC_BOUNDS', '输入角区间必须有限');
    }
    const result: MechanismAngularRange = { status: 'passed', inputRangeRad: [from, to], constraints: [] };
    const bounds = new Map<string, [number, number]>();
    for (const cluster of this.clusters) {
      const axis = this.axes.find((axis) => axis.clusterId === cluster.id);
      if (axis) {
        const k =
          this.driveSign * this.train.shafts.find((item) => item.id === axis.representativeId)!.ratioToInput;
        bounds.set(cluster.id, [Math.min(k * from, k * to), Math.max(k * from, k * to)]);
      } else {
        const linkage = this.linkages.find((link) => link.rodCluster === cluster.id);
        if (!linkage) {
          bounds.set(cluster.id, [0, 0]);
          continue;
        }
        // Real rod orientation remains on one open half-plane (l > r+|e|).
        // Its two transverse extrema bound the whole cycle, including interior
        // pin motion that is invisible at the equal full-period endpoints.
        const initialX = linkage.startRodVector.dot(linkage.x);
        const initialY = linkage.startRodVector.dot(linkage.y);
        const angles = [-1, 1].map((sign) => {
          const y = linkage.record.offsetMm + sign * linkage.record.crankRadiusMm;
          const x =
            (linkage.record.branch === 'negative' ? -1 : 1) *
            Math.sqrt(linkage.record.rodLengthMm - Math.abs(y)) *
            Math.sqrt(linkage.record.rodLengthMm + Math.abs(y));
          return Math.atan2(initialX * y - initialY * x, initialX * x + initialY * y) * linkage.shaft.sign;
        });
        bounds.set(cluster.id, [Math.min(...angles), Math.max(...angles)]);
      }
    }
    for (const frame of this.jointFrames) {
      if (frame.joint.type === 'revolute' && frame.joint.limitsRad) {
        const a = bounds.get(frame.clusterA)!;
        const b = bounds.get(frame.clusterB)!;
        const raw = frame.clusterA === frame.clusterB ? [0, 0] : [b[0] - a[1], b[1] - a[0]];
        const interval: [number, number] = frame.axisBSign === 1 ? [raw[0], raw[1]] : [-raw[1], -raw[0]];
        const certified =
          interval[0] >= frame.joint.limitsRad[0] - 1e-10 && interval[1] <= frame.joint.limitsRad[1] + 1e-10;
        result.constraints.push({
          jointId: frame.joint.id,
          limitsRad: [...frame.joint.limitsRad],
          boundedRelativeAngleRad: interval,
          certified,
        });
        if (!certified) {
          result.status = 'incomplete';
          result.reason = `转动副「${frame.joint.name}」(${frame.joint.id}) 的完整相对角界 ${interval[0].toFixed(6)}…${interval[1].toFixed(6)} rad 不能证明处于限位 ${frame.joint.limitsRad[0]}…${frame.joint.limitsRad[1]} rad 内；不能把无材料碰撞当作整圈运动通过`;
        }
      }
    }
    return result;
  }
  private fromSample(sample: GearTrainSample): MechanismRuntimeSample {
    const sampled = new Map(sample.shafts.map((shaft) => [shaft.id, shaft]));
    const compiled = new Map(this.train.shafts.map((shaft) => [shaft.id, shaft]));
    const transforms = new Map<string, { q: THREE.Quaternion; t: THREE.Vector3; angle: number }>();
    const shaftSamples: ShaftSample[] = this.axes.map((axis) => {
      const state = sampled.get(axis.representativeId)!;
      const start = compiled.get(axis.representativeId)!;
      const delta = state.angleRad - start.initialAngleRad;
      if (!transforms.has(axis.clusterId)) {
        const q = new THREE.Quaternion().setFromAxisAngle(axis.direction, axis.sign * delta);
        const t = axis.center.clone().sub(axis.center.clone().applyQuaternion(q));
        transforms.set(axis.clusterId, { q, t, angle: delta });
      }
      return {
        id: axis.shaft.id,
        angleRad: axis.shaft.initialAngleRad + axis.sign * delta,
        angularVelocityRadPerSec: axis.sign * state.angularVelocityRadPerSec,
        rpm: axis.sign * state.rpm,
      };
    });
    const shaftStates = new Map(shaftSamples.map((shaft) => [shaft.id, shaft]));
    const sliderCranks: MechanismSliderSample[] = this.linkages.map((link) => {
      const shaft = shaftStates.get(link.shaft.shaft.id)!;
      const delta = shaft.angleRad - link.shaft.shaft.initialAngleRad;
      const analytic = sampleSliderCrank(
        link.record,
        link.startCrankAngle + delta,
        shaft.angularVelocityRadPerSec,
      );
      const crankTransform = transforms.get(link.shaft.clusterId)!;
      const pin = link.initialPin.clone().applyQuaternion(crankTransform.q).add(crankTransform.t);
      const sliderPin = link.center
        .clone()
        .addScaledVector(link.x, analytic.sliderPositionMm)
        .addScaledVector(link.y, link.record.offsetMm);
      const translation = sliderPin.clone().sub(link.initialSliderPin);
      const displacement = translation.dot(link.x);
      const coordinate = link.restGuideCoordinate + displacement;
      if (
        coordinate < link.guideLimits[0] - POSITION_TOLERANCE ||
        coordinate > link.guideLimits[1] + POSITION_TOLERANCE
      ) {
        throw new EditorError('MECHANISM_SLIDER_LIMIT', '曲柄输出超过真实滑轨声明范围', {
          sliderCrankId: link.record.id,
          coordinateMm: coordinate,
        });
      }
      transforms.set(link.sliderCluster, { q: new THREE.Quaternion(), t: translation, angle: 0 });
      const targetRod = sliderPin.clone().sub(pin).normalize();
      const angle = Math.atan2(
        link.normal.dot(link.startRodVector.clone().cross(targetRod)),
        link.startRodVector.dot(targetRod),
      );
      const q = new THREE.Quaternion().setFromAxisAngle(link.normal, angle);
      const t = pin.clone().sub(link.initialRodA.clone().applyQuaternion(q));
      transforms.set(link.rodCluster, { q, t, angle: angle * link.shaft.sign });
      return {
        id: link.record.id,
        ...analytic,
        crankShaftAngleRad: shaft.angleRad,
        guideDisplacementMm: displacement,
        prismaticCoordinateMm: coordinate,
        crankPinWorldMm: pin.toArray() as Vec3,
        sliderPinWorldMm: sliderPin.toArray() as Vec3,
      };
    });
    for (const frame of this.jointFrames) {
      if (frame.joint.type === 'revolute' && frame.joint.limitsRad) {
        const angle =
          frame.axisBSign *
          ((transforms.get(frame.clusterB)?.angle ?? 0) - (transforms.get(frame.clusterA)?.angle ?? 0));
        if (
          angle < frame.joint.limitsRad[0] - ANGLE_TOLERANCE ||
          angle > frame.joint.limitsRad[1] + ANGLE_TOLERANCE
        ) {
          throw new EditorError('MECHANISM_ROTATION_LIMIT', '理想转角超过声明的转动范围', {
            motionJointId: frame.joint.id,
            angleRad: angle,
          });
        }
      }
    }
    const poses = new Map<string, MechanismPartPose>();
    for (const cluster of this.clusters) {
      const change = transforms.get(cluster.id);
      for (const binding of cluster.bindings) {
        const p = change
          ? binding.position.clone().applyQuaternion(change.q).add(change.t)
          : binding.position;
        const q = change ? change.q.clone().multiply(binding.quaternion) : binding.quaternion;
        const euler = new THREE.Euler().setFromQuaternion(q, 'XYZ');
        const rotation =
          !change || sample.inputAngleDeltaRad === 0
            ? ([...binding.rotation] as Vec3)
            : ([euler.x, euler.y, euler.z].map(THREE.MathUtils.radToDeg) as Vec3);
        poses.set(binding.partId, {
          position: p.toArray() as Vec3,
          rotation,
          quaternion: q.toArray() as [number, number, number, number],
          visible: binding.visible,
          dimmed: false,
          active: !cluster.fixed,
        });
      }
    }
    const gearSamples = sample.gears.map((gear) => {
      // Compiled gear.shaftId is a representative. The original metadata mapping
      // lives in its unique gear definition captured by preparation below.
      const original = this.gearAxes.get(gear.id)!;
      return {
        ...gear,
        shaftId: original.shaft.id,
        angleRad: original.sign * gear.angleRad,
        angularVelocityRadPerSec: original.sign * gear.angularVelocityRadPerSec,
        rpm: original.sign * gear.rpm,
      };
    });
    return {
      model: 'ideal-kinematics',
      projectId: this.projectId,
      sourceRevision: this.sourceRevision,
      mechanismId: this.mechanismId,
      timeSec: sample.timeSec,
      inputAngleDeltaRad: this.driveSign * sample.inputAngleDeltaRad,
      poses,
      shafts: shaftSamples,
      gears: gearSamples,
      sliderCranks,
      fullPoseRepeatInputTurns: this.train.fullPoseRepeatInputTurns,
      assumptions,
    };
  }
  readonly gearAxes = new Map<string, Axis>();
  dispose(): void {
    if (this.dead) {
      return;
    }
    this.dead = true;
    this.axes.length = this.clusters.length = this.linkages.length = this.jointFrames.length = 0;
    this.motion = [];
    this.pivots = [];
    this.gearAxes.clear();
  }
}

function freezeNumbers<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) {
      freezeNumbers(child);
    }
    Object.freeze(value);
  }
  return value;
}
function motionBounds(
  parts: Map<string, Part>,
  clusters: Cluster[],
  axes: Axis[],
  linkages: Linkage[],
  train: CompiledGearTrain,
  driveSign: number,
  normal: THREE.Vector3,
): MechanismPartMotion[] {
  // Rotation descriptors use the one common world normal. Opposite local shaft
  // axis signs already cancel in the world-space rigid-body transform.
  const ratio = (axis: Axis) =>
    driveSign * train.shafts.find((item) => item.id === axis.representativeId)!.ratioToInput;
  const descriptors: MechanismPartMotion[] = [];
  for (const cluster of clusters) {
    for (const binding of cluster.bindings) {
      const part = parts.get(binding.partId)!;
      const vertices = normalizeProfile(part).outline.flatMap(([x, y]) =>
        [-part.thickness / 2, part.thickness / 2].map((z) => vector(localToWorld(part, [x, y, z]))),
      );
      const axis = axes.find((item) => item.clusterId === cluster.id);
      const link = linkages.find(
        (item) => item.rodCluster === cluster.id || item.sliderCluster === cluster.id,
      );
      const min = [Infinity, Infinity, Infinity] as Vec3;
      const max = [-Infinity, -Infinity, -Infinity] as Vec3;
      const axial: [number, number] = [Infinity, -Infinity];
      const expand = (p: THREE.Vector3) =>
        p.toArray().forEach((v, i) => {
          min[i] = Math.min(min[i], v);
          max[i] = Math.max(max[i], v);
        });
      for (const p of vertices) {
        const z = p.dot(normal);
        axial[0] = Math.min(axial[0], z);
        axial[1] = Math.max(axial[1], z);
      }
      let kind: MechanismPartMotion['kind'] = 'fixed';
      let speed = 0;
      let acceleration = 0;
      let roundoffMotion = 0;
      let rotation: MechanismPartMotion['rotation'];
      let translation: MechanismPartMotion['translation'];
      if (axis) {
        kind = 'fixed-axis';
        const k = ratio(axis);
        rotation = { centerWorldMm: axis.center.toArray() as Vec3, angleRatioToInput: k };
        for (const p of vertices) {
          const offset = p.clone().sub(axis.center);
          const axialOffset = offset.dot(normal);
          const radius = offset.addScaledVector(normal, -axialOffset).length();
          const center = axis.center.clone().addScaledVector(normal, axialOffset).toArray();
          for (let i = 0; i < 3; i++) {
            const extent = radius * Math.sqrt(Math.max(0, 1 - normal.getComponent(i) ** 2));
            min[i] = Math.min(min[i], center[i] - extent);
            max[i] = Math.max(max[i], center[i] + extent);
          }
          const realOffset = p.clone().sub(axis.center);
          const actualRadius = realOffset
            .addScaledVector(axis.direction, -realOffset.dot(axis.direction))
            .length();
          speed = Math.max(speed, actualRadius * Math.abs(k));
          acceleration = Math.max(acceleration, actualRadius * k * k);
          roundoffMotion = Math.max(
            roundoffMotion,
            2 * p.clone().sub(axis.center).length() * axis.direction.clone().cross(normal).length(),
          );
        }
      } else if (link) {
        const r = link.record.crankRadiusMm;
        const l = link.record.rodLengthMm;
        const transverse = Math.abs(link.record.offsetMm) + r;
        const h = Math.sqrt(l - transverse) * Math.sqrt(l + transverse);
        const k = Math.abs(ratio(link.shaft));
        if (cluster.id === link.sliderCluster) {
          kind = 'slider';
          const range = sliderCrankRange(link.record);
          const lo = range.minimumMm - link.startSliderX;
          const hi = range.maximumMm - link.startSliderX;
          translation = { axisUnit: link.x.toArray() as Vec3, minimumMm: lo, maximumMm: hi };
          for (const p of vertices) {
            expand(p.clone().addScaledVector(link.x, lo));
            expand(p.clone().addScaledVector(link.x, hi));
          }
          roundoffMotion = Math.max(Math.abs(lo), Math.abs(hi)) * Math.abs(link.x.dot(normal));
          speed = (r + (r * transverse) / h) * k;
          acceleration = (r + (r * transverse) / h + (r * r * l * l) / (h * h * h)) * k * k;
        } else {
          kind = 'connecting-rod';
          const betaSpeed = r / h;
          const betaAcceleration = r / h + (r * r * transverse) / (h * h * h);
          for (const p of vertices) {
            const lever = p.clone().sub(link.initialRodA);
            const z = lever.dot(normal);
            const radius = lever.addScaledVector(normal, -z).length();
            const center = link.center.clone().addScaledVector(normal, z).toArray();
            for (let i = 0; i < 3; i++) {
              const extent = (r + radius) * Math.sqrt(Math.max(0, 1 - normal.getComponent(i) ** 2));
              min[i] = Math.min(min[i], center[i] - extent);
              max[i] = Math.max(max[i], center[i] + extent);
            }
            speed = Math.max(speed, (r + radius * betaSpeed) * k);
            acceleration = Math.max(
              acceleration,
              (r + radius * (betaAcceleration + betaSpeed * betaSpeed)) * k * k,
            );
            roundoffMotion = Math.max(
              roundoffMotion,
              2 * (r + p.clone().sub(link.initialRodA).length()) * link.normal.clone().cross(normal).length(),
            );
          }
        }
      } else {
        for (const p of vertices) {
          expand(p);
        }
      }
      // Only machine-roundoff axis differences are admitted. Account for even
      // those in every invariant-slab/envelope proof rather than calling them zero.
      axial[0] -= roundoffMotion;
      axial[1] += roundoffMotion;
      for (let i = 0; i < 3; i++) {
        min[i] -= roundoffMotion;
        max[i] += roundoffMotion;
      }
      if (![...min, ...max, ...axial, speed, acceleration].every(Number.isFinite)) {
        throw new EditorError('MECHANISM_NUMERIC_BOUNDS', '机构完整周期几何界超出有限数值范围', {
          partId: part.id,
        });
      }
      descriptors.push(
        freezeNumbers({
          partId: part.id,
          rigidGroupId: cluster.id,
          kind,
          axisUnit: normal.toArray() as Vec3,
          axialRangeMm: axial,
          completeCycleBoundsWorldMm: { min, max },
          maximumPointSpeedMmPerInputRad: speed,
          maximumPointAccelerationMmPerInputRad2: acceleration,
          maximumPointDeviationFromIdealPlaneMm: roundoffMotion,
          ...(rotation ? { rotation } : {}),
          ...(translation ? { translation } : {}),
        }),
      );
    }
  }
  return Object.freeze(descriptors) as unknown as MechanismPartMotion[];
}

async function buildRuntime(project: Project, scope: Scope): Promise<Runtime> {
  preparationsStarted++;
  const m = scope.mechanics;
  const partById = new Map(scope.parts.map((part) => [part.id, part]));
  const bodyById = new Map(m.bodies.map((body) => [body.id, body]));
  for (const body of m.bodies) {
    verifyGlue(scope.source, [body], body.fixedSourceJointIds, body.name);
  }
  for (const gear of m.gears) {
    await assertGearGeneration(find(scope.parts, gear.partId, '齿轮板件'), gear);
  }
  for (const generated of m.generatedModules) {
    await verifyBoardModule(scope.source, generated);
  }
  const parents = new Map(m.bodies.map((body) => [body.id, body.id]));
  const root = (id: string): string => {
    let result = id;
    while (parents.get(result) !== result) {
      result = parents.get(result)!;
    }
    return result;
  };
  for (const joint of m.motionJoints) {
    if (joint.type === 'fixed') {
      const a = bodyById.get(joint.bodyAId)!;
      const b = bodyById.get(joint.bodyBId)!;
      verifyGlue(
        scope.source,
        [a, b],
        [...a.fixedSourceJointIds, ...b.fixedSourceJointIds, ...joint.sourceJointIds],
        joint.name,
      );
      parents.set(root(b.id), root(a.id));
    }
  }
  const clusters = new Map<string, Cluster>();
  for (const body of m.bodies) {
    const id = root(body.id);
    let cluster = clusters.get(id);
    if (!cluster) {
      cluster = { id, bodyIds: [], bindings: [], fixed: false, shaftIds: [] };
      clusters.set(id, cluster);
    }
    cluster.bodyIds.push(body.id);
    cluster.fixed ||= scope.mechanism.frameBodyIds.includes(body.id);
    for (const partId of body.partIds) {
      const part = partById.get(partId)!;
      cluster.bindings.push({
        partId,
        position: vector(part.position),
        quaternion: partQuaternion(part),
        rotation: [...part.rotation],
        visible: part.visible,
      });
    }
  }
  const reference = (bodyId: string) => partById.get(bodyById.get(bodyId)!.referencePartId)!;
  const drive = m.drives[0];
  if (m.drives.length !== 1) {
    throw new EditorError('MECHANISM_INPUT_COUNT', '当前理想运行态要求选定机构恰有一个独立输入');
  }
  const driveShaft = find(m.shafts, drive.shaftId, '输入轴');
  const common = worldAxis(reference(driveShaft.bodyId), driveShaft.axis.axisUnit);
  const axes: Axis[] = m.shafts.map((shaft) => {
    const ref = reference(shaft.bodyId);
    const direction = worldAxis(ref, shaft.axis.axisUnit);
    aligned(direction, common, shaft.name);
    const snapshot = {
      ...shaft,
      axis: {
        originMm: [...shaft.axis.originMm] as Vec3,
        axisUnit: [...shaft.axis.axisUnit] as Vec3,
        zeroDirectionUnit: [...shaft.axis.zeroDirectionUnit] as Vec3,
      },
      journalPartIds: [...shaft.journalPartIds],
      corePartIds: [...shaft.corePartIds],
      hubPartIds: [...shaft.hubPartIds],
      collarPartIds: [...shaft.collarPartIds],
    };
    return {
      shaft: snapshot,
      center: vector(localToWorld(ref, shaft.axis.originMm)),
      direction,
      sign: direction.dot(common) >= 0 ? 1 : -1,
      clusterId: root(shaft.bodyId),
      representativeId: '',
    };
  });
  for (const axis of axes) {
    const cluster = clusters.get(axis.clusterId)!;
    if (cluster.fixed) {
      throw new EditorError('MECHANISM_FRAME_DRIVEN', '绑定传动轴的刚体被固定到机架，不能假冻结为运行通过', {
        shaftId: axis.shaft.id,
      });
    }
    const first = axes.find((other) => other.clusterId === axis.clusterId)!;
    if (axis.center.clone().sub(first.center).cross(common).length() > POSITION_TOLERANCE) {
      throw new EditorError('MECHANISM_BODY_AXIS_CONFLICT', '同一刚性转子声明了不共轴的固定转轴', {
        bodyId: axis.shaft.bodyId,
      });
    }
    axis.representativeId = first.shaft.id;
    cluster.shaftIds.push(axis.shaft.id);
  }
  const axisMap = new Map(axes.map((axis) => [axis.shaft.id, axis]));
  const representatives = axes.filter((axis) => axis.representativeId === axis.shaft.id);
  for (const gear of m.gears) {
    const axis = axisMap.get(gear.shaftId!)!;
    const part = partById.get(gear.partId)!;
    aligned(worldAxis(part, [0, 0, 1]), axis.direction, gear.name);
    if (vector(part.position).sub(axis.center).cross(axis.direction).length() > POSITION_TOLERANCE) {
      throw new EditorError('MECHANISM_GEAR_AXIS_MISMATCH', '真实齿轮中心不在所绑定轴的中心线上', {
        gearId: gear.id,
      });
    }
  }
  const canonicalGears = m.gears.map((gear) => {
    const axis = axisMap.get(gear.shaftId!)!;
    const representative = axisMap.get(axis.representativeId)!;
    return {
      id: gear.id,
      shaftId: axis.representativeId,
      teeth: gear.parameters.teeth,
      phaseRad:
        axis.sign * (axis.shaft.initialAngleRad + gear.phaseRad) -
        representative.sign * representative.shaft.initialAngleRad,
    };
  });
  const canonicalMeshes = m.meshes.map((mesh) => {
    const a = find(m.gears, mesh.gearAId, '啮合齿轮');
    const b = find(m.gears, mesh.gearBId, '啮合齿轮');
    const sa = axisMap.get(a.shaftId!)!;
    const sb = axisMap.get(b.shaftId!)!;
    const localSum =
      a.parameters.teeth * (sa.shaft.initialAngleRad + a.phaseRad) +
      b.parameters.teeth * (sb.shaft.initialAngleRad + b.phaseRad);
    if (
      Math.abs(Math.atan2(Math.sin(mesh.phaseSumRad - localSum), Math.cos(mesh.phaseSumRad - localSum))) >
      1e-9
    ) {
      throw new EditorError('MECHANISM_PHASE_CONFLICT', '声明的初始啮合相位与轴/齿轮零位矛盾', {
        meshId: mesh.id,
      });
    }
    return {
      ...mesh,
      phaseSumRad:
        a.parameters.teeth * sa.sign * (sa.shaft.initialAngleRad + a.phaseRad) +
        b.parameters.teeth * sb.sign * (sb.shaft.initialAngleRad + b.phaseRad),
    };
  });
  const driveAxis = axisMap.get(drive.shaftId)!;
  const train = compileGearTrain({
    shafts: representatives.map((axis) => ({
      id: axis.shaft.id,
      initialAngleRad: axis.sign * axis.shaft.initialAngleRad,
    })),
    gears: canonicalGears,
    meshes: canonicalMeshes,
    drives: [
      {
        id: drive.id,
        shaftId: driveAxis.representativeId,
        angularVelocityRadPerSec: driveAxis.sign * drive.angularVelocityRadPerSec,
      },
    ],
  });
  const jointFrames: JointFrame[] = m.motionJoints
    .filter((joint) => joint.type !== 'fixed')
    .map((joint) => {
      const a = reference(joint.bodyAId);
      const b = reference(joint.bodyBId);
      const clusterA = root(joint.bodyAId);
      const clusterB = root(joint.bodyBId);
      const axisA = worldAxis(a, joint.axisAUnit);
      const axisB = worldAxis(b, joint.axisBUnit);
      aligned(axisA, axisB, joint.name);
      if (joint.type === 'revolute') {
        aligned(axisB, common, joint.name);
        close(vector(localToWorld(a, joint.anchorAmm)), vector(localToWorld(b, joint.anchorBmm)), joint.name);
        const rotating = axes.filter((axis) => axis.clusterId === clusterB);
        if (clusters.get(clusterA)!.fixed && rotating.length) {
          const pivot = vector(localToWorld(b, joint.anchorBmm));
          if (pivot.sub(rotating[0].center).cross(common).length() > POSITION_TOLERANCE) {
            throw new EditorError('MECHANISM_BEARING_AXIS_MISMATCH', '转子轴线没有穿过其实际机架转动副锚点', {
              motionJointId: joint.id,
            });
          }
        }
      }
      const snapshot =
        joint.type === 'revolute'
          ? { ...joint, limitsRad: joint.limitsRad ? ([...joint.limitsRad] as [number, number]) : null }
          : { ...joint, limitsMm: [...joint.limitsMm] as [number, number] };
      return { joint: snapshot, clusterA, clusterB, axisBSign: axisB.dot(common) >= 0 ? 1 : -1 };
    });
  const assigned = new Set(
    [...clusters.values()]
      .filter((cluster) => cluster.fixed || cluster.shaftIds.length)
      .map((cluster) => cluster.id),
  );
  const linkages: Linkage[] = m.sliderCranks.map((record) => {
    const shaft = axisMap.get(record.crankShaftId)!;
    const rodCluster = root(record.rodBodyId);
    const sliderCluster = root(record.sliderBodyId);
    if (assigned.has(rodCluster) || assigned.has(sliderCluster) || rodCluster === sliderCluster) {
      throw new EditorError(
        'MECHANISM_BODY_MOTION_CONFLICT',
        '连杆/滑块刚体已由另一运动关系占用，不能覆盖原求解或假固定',
      );
    }
    assigned.add(rodCluster);
    assigned.add(sliderCluster);
    const crankPin = find(m.motionJoints, record.crankPinJointId, '曲柄销');
    const sliderPin = find(m.motionJoints, record.sliderPinJointId, '滑块销');
    const guide = find(m.motionJoints, record.sliderGuideJointId, '滑轨');
    if (guide.type !== 'prismatic' || !clusters.get(root(guide.bodyAId))!.fixed) {
      throw new EditorError(
        'MECHANISM_MOVING_GUIDE_UNSUPPORTED',
        '当前曲柄滑块运行态要求实际导轨属于声明的机架',
      );
    }
    const anchor = (joint: MotionJointRecord, bodyId: string) =>
      vector(localToWorld(reference(bodyId), joint.bodyAId === bodyId ? joint.anchorAmm : joint.anchorBmm));
    const initialPin = anchor(crankPin, shaft.shaft.bodyId);
    const initialRodA = anchor(crankPin, record.rodBodyId);
    const initialRodB = anchor(sliderPin, record.rodBodyId);
    const initialSliderPin = anchor(sliderPin, record.sliderBodyId);
    close(initialPin, initialRodA, '曲柄/连杆销');
    close(initialRodB, initialSliderPin, '连杆/滑块销');
    const x = worldAxis(reference(guide.bodyAId), guide.axisAUnit);
    const normal = shaft.direction.clone();
    if (Math.abs(x.dot(normal)) > AXIS_ROUNDOFF) {
      throw new EditorError('MECHANISM_SLIDER_PLANE_MISMATCH', '滑轨方向不在曲柄转动平面内');
    }
    const y = normal.clone().cross(x).normalize();
    const center = shaft.center
      .clone()
      .addScaledVector(normal, initialPin.clone().sub(shaft.center).dot(normal));
    const radius = initialPin.distanceTo(center);
    const actualLength = initialRodA.distanceTo(initialRodB);
    const offset = initialSliderPin.clone().sub(center).dot(y);
    if (
      Math.abs(radius - record.crankRadiusMm) > POSITION_TOLERANCE ||
      Math.abs(actualLength - record.rodLengthMm) > POSITION_TOLERANCE ||
      Math.abs(offset - record.offsetMm) > POSITION_TOLERANCE ||
      Math.abs(initialSliderPin.clone().sub(center).dot(normal)) > POSITION_TOLERANCE
    ) {
      throw new EditorError('MECHANISM_LINKAGE_GEOMETRY_MISMATCH', 'r/l/偏心或销孔平面与真实设计锚点不一致', {
        sliderCrankId: record.id,
        radius,
        actualLength,
        offset,
      });
    }
    const branch = initialSliderPin.clone().sub(initialPin).dot(x) >= 0 ? 'positive' : 'negative';
    if (branch !== record.branch) {
      throw new EditorError('MECHANISM_LINKAGE_BRANCH_MISMATCH', '真实连杆方向与声明的滑块装配分支不同');
    }
    const startPin = initialPin.clone().sub(center);
    const startCrankAngle = Math.atan2(startPin.dot(y), startPin.dot(x));
    const startSliderX = initialSliderPin.clone().sub(center).dot(x);
    const guideA = anchor(guide, guide.bodyAId);
    const guideB = anchor(guide, guide.bodyBId);
    const difference = guideB.clone().sub(guideA);
    const restGuideCoordinate = difference.dot(x);
    if (difference.clone().addScaledVector(x, -restGuideCoordinate).length() > POSITION_TOLERANCE) {
      throw new EditorError('MECHANISM_GUIDE_ANCHOR_MISMATCH', '滑轨两锚点不在同一直线上');
    }
    // Use the validated real anchor geometry in the analytic closure. A nominal
    // recipe value must not make the actual rod's second pin drift off its joint.
    const actualRecord = { ...record, crankRadiusMm: radius, rodLengthMm: actualLength, offsetMm: offset };
    const range = sliderCrankRange(actualRecord);
    if (
      restGuideCoordinate + range.minimumMm - startSliderX < guide.limitsMm[0] - POSITION_TOLERANCE ||
      restGuideCoordinate + range.maximumMm - startSliderX > guide.limitsMm[1] + POSITION_TOLERANCE
    ) {
      throw new EditorError('MECHANISM_SLIDER_RANGE_MISMATCH', '完整曲柄行程超过声明的真实滑轨范围');
    }
    return {
      record: actualRecord,
      shaft,
      rodCluster,
      sliderCluster,
      initialPin,
      initialSliderPin,
      initialRodA,
      initialRodB,
      center,
      x,
      y,
      normal,
      startCrankAngle,
      startRodVector: initialRodB.clone().sub(initialRodA).normalize(),
      startSliderX,
      restGuideCoordinate,
      guideLimits: [...guide.limitsMm] as [number, number],
    };
  });
  for (const cluster of clusters.values()) {
    if (!assigned.has(cluster.id)) {
      throw new EditorError(
        'MECHANISM_UNSOLVED_BODY',
        '选定机构含没有姿态解或机架声明的刚体，不能默认为冻结',
        { bodyIds: cluster.bodyIds },
      );
    }
  }
  const pivots: MechanismPivotMotion[] = [];
  for (const frame of jointFrames) {
    if (
      frame.joint.type === 'prismatic' &&
      frame.clusterA !== frame.clusterB &&
      !linkages.some((link) => link.record.sliderGuideJointId === frame.joint.id)
    ) {
      throw new EditorError('MECHANISM_UNSOLVED_JOINT', '声明的滑动副没有完整周期位置解，不能忽略该约束', {
        motionJointId: frame.joint.id,
      });
    }
  }
  for (const frame of jointFrames) {
    if (frame.joint.type === 'revolute' && frame.clusterA !== frame.clusterB) {
      const anchor = vector(localToWorld(reference(frame.joint.bodyAId), frame.joint.anchorAmm));
      const linkage = linkages.find(
        (link) =>
          link.record.crankPinJointId === frame.joint.id || link.record.sliderPinJointId === frame.joint.id,
      );
      if (linkage) {
        pivots.push(
          freezeNumbers({
            jointId: frame.joint.id,
            rigidGroupAId: frame.clusterA,
            rigidGroupBId: frame.clusterB,
            initialWorldMm: anchor.toArray() as Vec3,
            axisUnit: common.toArray() as Vec3,
            proof: 'slider-crank-pin-closure',
          }),
        );
      } else {
        const a = clusters.get(frame.clusterA)!;
        const b = clusters.get(frame.clusterB)!;
        if (a.fixed && b.fixed) {
          continue;
        }
        const rotating = axes.find((axis) => axis.clusterId === (a.fixed ? b.id : a.id));
        if (
          (!a.fixed && !b.fixed) ||
          !rotating ||
          anchor.clone().sub(rotating.center).cross(common).length() > POSITION_TOLERANCE
        ) {
          throw new EditorError(
            'MECHANISM_UNSOLVED_JOINT',
            '声明的转动副没有完整周期锚点闭合解，不能忽略该约束',
            { motionJointId: frame.joint.id },
          );
        }
        pivots.push(
          freezeNumbers({
            jointId: frame.joint.id,
            rigidGroupAId: frame.clusterA,
            rigidGroupBId: frame.clusterB,
            initialWorldMm: anchor.toArray() as Vec3,
            axisUnit: common.toArray() as Vec3,
            proof: 'fixed-bearing-axis',
          }),
        );
      }
    }
  }
  const motions = motionBounds(
    partById,
    [...clusters.values()],
    axes,
    linkages,
    train,
    driveAxis.sign,
    common,
  );
  const runtime = new Runtime(
    project.id,
    project.revision,
    scope.mechanism.id,
    new WeakRef(project),
    train,
    driveAxis.sign,
    axes,
    [...clusters.values()],
    linkages,
    jointFrames,
    motions,
    Object.freeze(pivots) as unknown as MechanismPivotMotion[],
  );
  for (const gear of m.gears) {
    runtime.gearAxes.set(gear.id, axisMap.get(gear.shaftId!)!);
  }
  runtime.reset(); // Verify the complete original design pose before exposing playback.
  return runtime;
}

/** Once per immutable revision/scope. A cheap exact geometry signature also
 * refuses a forged in-place edit with an unchanged revision on the next prepare. */
export async function prepareMechanismRuntime(
  project: Project,
  mechanismId: string,
): Promise<PreparedMechanismRuntime> {
  const scope = selectScope(project, mechanismId);
  const signature = scopeSignature(scope);
  const key = `${project.id}\u0000${project.revision}\u0000${mechanismId}`;
  for (const [otherKey, entry] of cache) {
    if (entry.projectId === project.id && entry.revision !== project.revision) {
      entry.cancelled = true;
      entry.runtime?.dispose();
      cache.delete(otherKey);
    }
  }
  const previous = cache.get(key);
  if (previous && previous.signature === signature && !previous.cancelled && !previous.runtime?.disposed) {
    return previous.promise;
  }
  if (previous) {
    previous.cancelled = true;
    previous.runtime?.dispose();
    cache.delete(key);
  }
  const entry = {
    projectId: project.id,
    revision: project.revision,
    signature,
    cancelled: false,
  } as CacheEntry;
  entry.promise = buildRuntime(project, scope)
    .then((runtime) => {
      if (
        entry.cancelled ||
        cache.get(key) !== entry ||
        project.id !== entry.projectId ||
        project.revision !== entry.revision ||
        scopeSignature(scope) !== signature
      ) {
        runtime.dispose();
        throw new EditorError('MECHANISM_RUNTIME_STALE', '机构准备已因关闭或修改失效');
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
/** Caller-owned snapshot runtime for exports. Live editor cache invalidation
 * cannot dispose this instance; callers must dispose it in their finally block. */
export async function prepareIsolatedMechanismRuntime(
  project: Project,
  mechanismId: string,
): Promise<PreparedMechanismRuntime> {
  const scope = selectScope(project, mechanismId);
  const signature = scopeSignature(scope);
  const projectId = project.id;
  const revision = project.revision;
  const runtime = await buildRuntime(project, scope);
  if (project.id !== projectId || project.revision !== revision || scopeSignature(scope) !== signature) {
    runtime.dispose();
    throw new EditorError('MECHANISM_RUNTIME_STALE', '独立导出快照在准备期间被修改');
  }
  return runtime;
}
export function invalidateMechanismRuntimeCache(projectId?: string): void {
  for (const [key, entry] of cache) {
    if (projectId === undefined || entry.projectId === projectId) {
      entry.cancelled = true;
      entry.runtime?.dispose();
      cache.delete(key);
    }
  }
}
export function mechanismRuntimeCacheStats(): { entries: number; preparationsStarted: number } {
  return { entries: cache.size, preparationsStarted };
}
