import { EditorError, type Project } from '../core/types';
import type { ExactRatio } from './kinematics';
import {
  createEmptyMechanics,
  mechanicsEntities,
  requiredMechanicsFeatures,
  type MechanismRecord,
} from './model';
import { G2_COLLECTIONS, G2_MEMBER_FIELDS, createEmptyMechanicsG2 } from './g2-model';
import { getShaftWorldFrame, inspectMechanismConstruction } from './inspection';
import * as THREE from 'three';
import {
  prepareIsolatedMechanismRuntime,
  type PreparedMechanismRuntime,
  type MechanismPartPose,
  type MechanismAngularRange,
} from './runtime';
import {
  prepareIsolatedG2Runtime,
  type PreparedG2Runtime,
  type G2RuntimeSample,
  type G2PartMotion,
  type G2PivotMotion,
  type G2CamContact,
  type G2VerifiedGearPair,
} from './g2-runtime';
import { stableGenerationJSON } from './generation-stamp';
import type { MechanismConstructionReport } from './inspection-types';
import { inspectG2Mechanism, type G2ProjectInspectionOptions } from './g2-inspection';

/** A derived mathematical boundary, not a second persisted Drive or a new
 * physical/BOM object. Every edge will be traced to verified real meshes and
 * one actual source motor/hand input in the original mechanism. */
export interface DerivedMechanismBoundaryInput {
  sourceMechanismId: string;
  sourceDriveId: string;
  sourceShaftId: string;
  targetShaftId: string;
  pathMeshIds: string[];
  exactRatioToSourceDrive: ExactRatio;
  semantics: 'ideal-derived-shared-shaft-boundary';
}
const abs = (n: bigint) => (n < 0n ? -n : n);
const gcd = (a: bigint, b: bigint): bigint => {
  a = abs(a);
  b = abs(b);
  while (b) {
    [a, b] = [b, a % b];
  }
  return a || 1n;
};
const lcm = (a: bigint, b: bigint) => abs((a / gcd(a, b)) * b);
function frozen<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) {
      frozen(child);
    }
    Object.freeze(value);
  }
  return value;
}
function ratio(value: ExactRatio) {
  const n = BigInt(value.numerator);
  const d = BigInt(value.denominator);
  if (!n || d <= 0n) {
    throw new EditorError('COMPOSED_BOUNDARY_RATIO', '真实减速输出必须有非零、正分母的精确齿比');
  }
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}
/** All upstream labelled bodies return AND the downstream periodic operating
 * trajectory repeats. This is an integer source-input cycle; a cam's wheel
 * full pose remains unknown even when this driving trajectory repeats. */
export function composedInputRepeat(
  upstreamInputTurns: string,
  downstreamInputTurns: string,
  boundary: ExactRatio,
): string {
  const upstream = BigInt(upstreamInputTurns);
  const downstream = BigInt(downstreamInputTurns);
  const k = ratio(boundary);
  if (upstream <= 0n || downstream <= 0n) {
    throw new EditorError('COMPOSED_PERIOD', '机构重复圈数必须为正整数');
  }
  const denominator = (k.d * downstream) / gcd(k.n, k.d * downstream);
  const repeated = lcm(upstream, denominator);
  if (repeated > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new EditorError('COMPOSED_PERIOD', '组合完整周期超出可安全证明的输入圈数');
  }
  return String(repeated);
}
export function composedInputRange(
  downstreamRange: [number, number],
  boundary: ExactRatio,
): [number, number] {
  const exact = ratio(boundary);
  const k = Number(exact.n) / Number(exact.d);
  const values = downstreamRange.map((value) => value / k).sort((a, b) => a - b);
  if (![k, ...values].every(Number.isFinite) || values[0] > 0 || values[1] < 0 || values[0] >= values[1]) {
    throw new EditorError('COMPOSED_WORKING_RANGE', '真实有限下游工作域必须有序并包含原始装配姿态');
  }
  return values as [number, number];
}

type Fraction = { n: bigint; d: bigint };
const rational = (n: bigint, d: bigint): Fraction => {
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
};
const multiply = (a: Fraction, b: Fraction) => rational(a.n * b.n, a.d * b.d);
function one<T extends { id: string }>(values: readonly T[], id: string): T {
  const matches = values.filter((value) => value.id === id);
  if (matches.length !== 1) {
    throw new EditorError('COMPOSED_REFERENCE', `真实引用须存在且ID唯一：${id}`);
  }
  return matches[0];
}
function original(project: Project, id: string) {
  const data = project.mechanics;
  if (!data?.g2) {
    throw new EditorError('COMPOSED_REFERENCE', '没有实际复用机构数据');
  }
  const mechanism = one(data.mechanisms, id);
  if (!mechanism.meshIds.length || mechanism.sliderCrankIds.length || mechanism.driveIds.length !== 1) {
    throw new EditorError(
      'COMPOSED_DOF_UNSUPPORTED',
      '组合机构要求真实外齿传动及恰好一个独立实际drive，不冻结额外非线性机构',
    );
  }
  for (const [field, values] of Object.entries(mechanism)) {
    if (Array.isArray(values) && new Set(values).size !== values.length) {
      throw new EditorError('COMPOSED_REFERENCE', `机构成员不能重复：${field}`);
    }
  }
  const entities = [
    project,
    ...project.parts,
    ...project.modules,
    ...project.joints,
    ...project.materials,
    ...project.assets,
    ...project.steps,
    ...project.cameras,
    ...(project.stocks ?? []),
    ...mechanicsEntities(data),
  ];
  const counts = new Map<string, number>();
  for (const entity of entities) {
    counts.set(entity.id, (counts.get(entity.id) ?? 0) + 1);
  }
  const chosen = [
    mechanism.id,
    ...mechanism.bodyIds,
    ...mechanism.shaftIds,
    ...mechanism.gearIds,
    ...mechanism.meshIds,
    ...mechanism.motionJointIds,
    ...mechanism.driveIds,
    ...mechanism.generatedModuleIds,
    ...G2_MEMBER_FIELDS.flatMap((field) => mechanism[field] ?? []),
  ];
  const selectedParts = new Set(mechanism.bodyIds.flatMap((id) => one(data.bodies, id).partIds));
  chosen.push(...selectedParts);
  for (const selected of chosen) {
    if (counts.get(selected) !== 1) {
      throw new EditorError('COMPOSED_REFERENCE', `选定ID在全部真工程中不唯一：${selected}`);
    }
  }
  for (const partId of selectedParts) {
    if (data.bodies.filter((body) => body.partIds.includes(partId)).length !== 1) {
      throw new EditorError('COMPOSED_REFERENCE', '真实板件只能有唯一全项目body所有权', { partId });
    }
  }
  const parent = new Map(mechanism.bodyIds.map((id) => [id, id]));
  const root = (id: string) => {
    let found = id;
    if (!parent.has(id)) {
      throw new EditorError('COMPOSED_REFERENCE', `刚体不属于原组合机构：${id}`);
    }
    while (parent.get(found) !== found) {
      found = parent.get(found)!;
    }
    return found;
  };
  for (const jointId of mechanism.motionJointIds) {
    const joint = one(data.motionJoints, jointId);
    if (joint.type === 'fixed') {
      parent.set(root(joint.bodyBId), root(joint.bodyAId));
    }
  }
  const frameRoots = new Set(mechanism.frameBodyIds.map(root));
  const drive = one(data.drives, mechanism.driveIds[0]);
  const inputShaft = one(data.shafts, drive.shaftId);
  const normal = new THREE.Vector3(...getShaftWorldFrame(project, inputShaft).axisUnit);
  const primaryCount =
    (mechanism.rackMeshIds?.length ?? 0) +
    (mechanism.camFollowerIds?.length ?? 0) +
    (mechanism.fourBarIds?.length ?? 0);
  if (
    primaryCount !== 1 ||
    (mechanism.planetaryIds?.length ?? 0) ||
    (mechanism.internalMeshIds?.length ?? 0) ||
    (mechanism.internalGearIds?.length ?? 0) ||
    (mechanism.fixedGearBindingIds?.length ?? 0)
  ) {
    throw new EditorError(
      'COMPOSED_DOF_UNSUPPORTED',
      '当前共享轴组合只支持一个真实齿条/凸轮/四杆单元；其它未解自由度明确不支持',
    );
  }
  let targetShaftId: string;
  let requiredBodies: string[];
  let primaryGears: string[] = [];
  if (mechanism.rackMeshIds?.length) {
    const mesh = one(data.g2.rackMeshes, mechanism.rackMeshIds[0]);
    const pinion = one(data.gears, mesh.pinionGearId);
    const rack = one(data.g2.racks, mesh.rackId);
    if (!pinion.shaftId || !rack.bodyId) {
      throw new EditorError('COMPOSED_REFERENCE', '齿条没有真实输入板轴/body');
    }
    targetShaftId = pinion.shaftId;
    primaryGears = [pinion.id];
    requiredBodies = [one(data.shafts, targetShaftId).bodyId, rack.bodyId];
  } else if (mechanism.camFollowerIds?.length) {
    const follower = one(data.g2.camFollowers ?? [], mechanism.camFollowerIds[0]);
    const cam = one(data.g2.cams, follower.camId);
    if (!cam.shaftId) {
      throw new EditorError('COMPOSED_REFERENCE', '凸轮没有实际输入板轴');
    }
    targetShaftId = cam.shaftId;
    requiredBodies = [one(data.shafts, targetShaftId).bodyId, follower.followerBodyId, follower.rollerBodyId];
  } else {
    const four = one(data.g2.fourBars ?? [], mechanism.fourBarIds![0]);
    targetShaftId = four.inputShaftId;
    requiredBodies = [
      one(data.shafts, targetShaftId).bodyId,
      four.couplerBodyId,
      one(data.shafts, four.outputShaftId).bodyId,
    ];
  }
  if (!mechanism.shaftIds.includes(targetShaftId)) {
    throw new EditorError('COMPOSED_REFERENCE', '共享轴不属于原组合机构');
  }
  const links = new Map<string, { to: string; ratio: Fraction; meshId: string }[]>();
  const add = (from: string, to: string, ratio: Fraction, meshId: string) => {
    let entries = links.get(from);
    if (!entries) {
      links.set(from, (entries = []));
    }
    entries.push({ to, ratio, meshId });
  };
  for (const id of mechanism.meshIds) {
    const mesh = one(data.meshes, id);
    const a = one(data.gears, mesh.gearAId);
    const b = one(data.gears, mesh.gearBId);
    if (!a.shaftId || !b.shaftId) {
      throw new EditorError('COMPOSED_REFERENCE', '传动链外轮必须绑定真实板轴');
    }
    const aa = one(data.shafts, a.shaftId);
    const bb = one(data.shafts, b.shaftId);
    const na = new THREE.Vector3(...getShaftWorldFrame(project, aa).axisUnit);
    const nb = new THREE.Vector3(...getShaftWorldFrame(project, bb).axisUnit);
    if (
      na.clone().cross(normal).length() > 1e-12 ||
      nb.clone().cross(normal).length() > 1e-12 ||
      na.dot(nb) <= 0
    ) {
      throw new EditorError('COMPOSED_AXIS_UNSUPPORTED', '真实减速链只支持严格平行同向的啮合轴');
    }
    const ra = root(aa.bodyId);
    const rb = root(bb.bodyId);
    if (ra === rb) {
      throw new EditorError('COMPOSED_GLUED_MESH', '两啮合轮不能被实际胶面固定为同一转子');
    }
    add(ra, rb, rational(-BigInt(a.parameters.teeth), BigInt(b.parameters.teeth)), id);
    add(rb, ra, rational(-BigInt(b.parameters.teeth), BigInt(a.parameters.teeth)), id);
  }
  const ratios = new Map<string, { ratio: Fraction; path: string[] }>([
    [root(inputShaft.bodyId), { ratio: { n: 1n, d: 1n }, path: [] }],
  ]);
  const pending = [root(inputShaft.bodyId)];
  for (let i = 0; i < pending.length; i++) {
    const from = pending[i];
    const state = ratios.get(from)!;
    for (const edge of links.get(from) ?? []) {
      const value = multiply(state.ratio, edge.ratio);
      const existing = ratios.get(edge.to);
      if (existing && (existing.ratio.n !== value.n || existing.ratio.d !== value.d)) {
        throw new EditorError('COMPOSED_RATIO_CONFLICT', '原减速链闭环存在矛盾精确齿比');
      }
      if (!existing) {
        ratios.set(edge.to, { ratio: value, path: [...state.path, edge.meshId] });
        pending.push(edge.to);
      }
    }
  }
  for (const rootId of links.keys()) {
    if (!ratios.has(rootId)) {
      throw new EditorError('COMPOSED_UNSOLVED_TRAIN', '原外齿链包含未由唯一源drive求解的转子');
    }
  }
  const target = one(data.shafts, targetShaftId);
  const state = ratios.get(root(target.bodyId));
  if (!state || !state.path.length || frameRoots.has(root(target.bodyId))) {
    throw new EditorError('COMPOSED_UNSOLVED_TRAIN', '下游输入须由实际外齿路径到达共享可转板轴');
  }
  const sign = new THREE.Vector3(...getShaftWorldFrame(project, target).axisUnit).dot(normal) >= 0 ? 1n : -1n;
  const exact = rational(sign * state.ratio.n, state.ratio.d);
  return {
    data,
    mechanism,
    root,
    frameRoots,
    drive,
    target,
    normal,
    ratios,
    downstreamRoots: new Set([...requiredBodies.map(root), ...frameRoots]),
    primaryGears,
    boundary: {
      sourceMechanismId: id,
      sourceDriveId: drive.id,
      sourceShaftId: drive.shaftId,
      targetShaftId,
      pathMeshIds: [...state.path],
      exactRatioToSourceDrive: { numerator: String(exact.n), denominator: String(exact.d) },
      semantics: 'ideal-derived-shared-shaft-boundary' as const,
    },
  };
}
/** Selection only. The driver/profiles/glue/axes are checked geometrically by
 * the actual solvers before this declaration can become a running boundary. */
export function describeComposedBoundary(
  project: Project,
  mechanismId: string,
): DerivedMechanismBoundaryInput {
  return original(project, mechanismId).boundary;
}

function projected(
  project: Project,
  mechanism: MechanismRecord,
  bodyIds: string[],
  shaftIds: string[],
  gearIds: string[],
  meshIds: string[],
  drive: NonNullable<Project['mechanics']>['drives'][number],
  downstream: boolean,
): Project {
  const data = project.mechanics!;
  const result = createEmptyMechanics();
  const bodies = bodyIds.map((id) => one(data.bodies, id));
  const bodySet = new Set(bodyIds);
  const parts = new Set(bodies.flatMap((body) => body.partIds));
  result.bodies = bodies;
  result.shafts = shaftIds.map((id) => one(data.shafts, id));
  result.gears = gearIds.map((id) => one(data.gears, id));
  result.meshes = meshIds.map((id) => one(data.meshes, id));
  result.drives = [{ ...drive }];
  result.motionJoints = mechanism.motionJointIds
    .map((id) => one(data.motionJoints, id))
    .filter((joint) => bodySet.has(joint.bodyAId) && bodySet.has(joint.bodyBId));
  // A crossing recipe is verified ONCE by the original whole support proof.
  // No subproblem pretends that a partial recipe is a complete module.
  result.generatedModules = mechanism.generatedModuleIds
    .map((id) => one(data.generatedModules, id))
    .filter((module) => module.partIds.every((id) => parts.has(id)));
  result.migrationWarnings = data.migrationWarnings;
  const record: MechanismRecord = {
    id: mechanism.id,
    name: mechanism.name + ' · 数学支撑分项',
    bodyIds: [...bodyIds],
    shaftIds: [...shaftIds],
    gearIds: [...gearIds],
    meshIds: [...meshIds],
    driveIds: [drive.id],
    motionJointIds: result.motionJoints.map((joint) => joint.id),
    generatedModuleIds: result.generatedModules.map((module) => module.id),
    sliderCrankIds: [],
    frameBodyIds: mechanism.frameBodyIds.filter((id) => bodySet.has(id)),
  };
  if (downstream) {
    result.g2 = createEmptyMechanicsG2();
    for (const [index, collection] of G2_COLLECTIONS.entries()) {
      const ids = mechanism[G2_MEMBER_FIELDS[index]] ?? [];
      if (ids.length) {
        record[G2_MEMBER_FIELDS[index]] = [...ids];
        (result.g2[collection] as Array<{ id: string }>) = ids.map((id) =>
          one((data.g2![collection] ?? []) as Array<{ id: string }>, id),
        );
      }
    }
  }
  result.mechanisms = [record];
  result.requiredFeatures = requiredMechanicsFeatures(result);
  return { ...project, mechanics: result };
}

async function support(project: Project, mechanism: MechanismRecord) {
  const data = project.mechanics!;
  const result = createEmptyMechanics();
  result.bodies = mechanism.bodyIds.map((id) => one(data.bodies, id));
  result.shafts = mechanism.shaftIds.map((id) => one(data.shafts, id));
  result.motionJoints = mechanism.motionJointIds.map((id) => one(data.motionJoints, id));
  result.drives = mechanism.driveIds.map((id) => one(data.drives, id));
  result.generatedModules = mechanism.generatedModuleIds.map((id) => one(data.generatedModules, id));
  result.migrationWarnings = data.migrationWarnings;
  result.mechanisms = [
    {
      id: mechanism.id,
      name: mechanism.name,
      bodyIds: [...mechanism.bodyIds],
      shaftIds: [...mechanism.shaftIds],
      motionJointIds: [...mechanism.motionJointIds],
      driveIds: [...mechanism.driveIds],
      generatedModuleIds: [...mechanism.generatedModuleIds],
      frameBodyIds: [...mechanism.frameBodyIds],
      gearIds: [],
      meshIds: [],
      sliderCrankIds: [],
    },
  ];
  result.requiredFeatures = requiredMechanicsFeatures(result);
  const report = await inspectMechanismConstruction({ ...project, mechanics: result }, mechanism.id);
  if (report.status !== 'passed') {
    throw new EditorError('COMPOSED_BOARD_UNVERIFIED', '原组合机构全部真实板件/模组/孔轴/挡圈/胶面未通过', {
      diagnostics: report.diagnostics,
    });
  }
  report.scope =
    '原组合全部板件支撑分项；省略的方程、边界来源及全world材料必须联合另证，此投影报告不可独立放行原装配图。' +
    report.scope;
  return report;
}

export interface ComposedRuntimeSample extends Omit<G2RuntimeSample, 'driveCycleInputTurns'> {
  driveCycleInputTurns?: string;
  boundaryInputs: DerivedMechanismBoundaryInput[];
}
export interface PreparedComposedRuntime extends Omit<
  PreparedG2Runtime,
  'kind' | 'definition' | 'driveCycleInputTurns' | 'sample' | 'sampleAtInputAngle' | 'reset'
> {
  readonly kind: 'composed-gear-driven';
  readonly definition: {
    kind: 'composed-gear-driven';
    downstreamKind: PreparedG2Runtime['kind'];
    boundary: DerivedMechanismBoundaryInput;
  };
  readonly driveCycleInputTurns?: string;
  sample(timeSec: number): ComposedRuntimeSample;
  sampleAtInputAngle(input: number, omega?: number, timeSec?: number): ComposedRuntimeSample;
  reset(): ComposedRuntimeSample;
}
function sourceSignature(project: Project, id: string): string {
  const plan = original(project, id);
  return stableGenerationJSON({
    projectId: project.id,
    revision: project.revision,
    mechanism: plan.mechanism,
    mechanics: project.mechanics,
    parts: project.parts.map((part) => ({
      id: part.id,
      outline: part.outline,
      holes: part.holes,
      thickness: part.thickness,
      stockId: part.stockId ?? null,
      position: part.position,
      rotation: part.rotation,
    })),
    joints: project.joints,
    manufacturing: project.manufacturing ?? null,
    stocks: project.stocks ?? [],
    defaults: { thickness: project.settings.defaultThickness, clearance: project.settings.clearance },
  });
}
export function composedCurrentSourceSignature(project: Project, id: string): string {
  return sourceSignature(project, id);
}
export function mechanismIsComposed(project: Project, id: string): boolean {
  const mechanism = project.mechanics?.mechanisms.find((m) => m.id === id);
  return (
    !!mechanism?.meshIds.length &&
    (mechanism.rackMeshIds?.length ?? 0) +
      (mechanism.camFollowerIds?.length ?? 0) +
      (mechanism.fourBarIds?.length ?? 0) >
      0
  );
}
function equivalent(a: MechanismPartPose, b: MechanismPartPose) {
  const p = new THREE.Vector3(...a.position);
  const q = new THREE.Vector3(...b.position);
  const dot = Math.abs(new THREE.Quaternion(...a.quaternion).dot(new THREE.Quaternion(...b.quaternion)));
  return (
    p.distanceTo(q) <=
      Math.max(1e-10, Math.min(1e-8, 128 * Number.EPSILON * Math.max(1, p.length(), q.length()))) &&
    Math.abs(1 - dot) <= 128 * Number.EPSILON &&
    a.visible === b.visible
  );
}
class ComposedRuntime implements PreparedComposedRuntime {
  private dead = false;
  get disposed() {
    return this.dead;
  }
  readonly kind = 'composed-gear-driven' as const;
  readonly definition: PreparedComposedRuntime['definition'];
  readonly driveCycleInputTurns?: string;
  constructor(
    readonly projectId: string,
    readonly sourceRevision: number,
    readonly mechanismId: string,
    readonly boardSourceReport: MechanismConstructionReport,
    private source: WeakRef<Project>,
    private upstream: PreparedMechanismRuntime,
    private downstream: PreparedG2Runtime,
    private boundary: DerivedMechanismBoundaryInput,
    private k: number,
    private omega: number,
    private repeat: string | null,
    driveCycle: string | undefined,
    readonly inputWorkingRangeRad: [number, number] | null,
    private bounds: G2PartMotion[],
    private pivots: G2PivotMotion[],
    private partIds: string[],
    private verifiedMeshes: G2VerifiedGearPair[],
  ) {
    this.definition = frozen({ kind: this.kind, downstreamKind: downstream.kind, boundary });
    this.driveCycleInputTurns = driveCycle;
    frozen(this.inputWorkingRangeRad);
    frozen(this.bounds);
    frozen(this.pivots);
    frozen(this.verifiedMeshes);
    frozen(this.boardSourceReport);
  }
  private alive() {
    if (this.dead) {
      throw new EditorError('MECHANISM_RUNTIME_DISPOSED', '组合运行态已关闭');
    }
    const p = this.source.deref();
    if (p && (p.id !== this.projectId || p.revision !== this.sourceRevision)) {
      throw new EditorError('MECHANISM_RUNTIME_STALE', '组合真源版本已改变');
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
    return this.downstream.describePrescribedContacts();
  }
  describeVerifiedGearPairs(): readonly G2VerifiedGearPair[] {
    this.alive();
    return this.verifiedMeshes;
  }
  certifyAngularLimits(from: number, to: number): MechanismAngularRange {
    this.alive();
    const a = this.upstream.certifyAngularLimits(from, to);
    const b = this.downstream.certifyAngularLimits(this.k * from, this.k * to);
    return {
      status: a.status === 'passed' && b.status === 'passed' ? 'passed' : 'incomplete',
      inputRangeRad: [from, to],
      constraints: [...a.constraints, ...b.constraints],
      reason: a.reason ?? b.reason,
    };
  }
  sampleAtInputAngle(input: number, omega = this.omega, timeSec = 0): ComposedRuntimeSample {
    this.alive();
    if (![input, omega, timeSec, input * this.k, omega * this.k].every(Number.isFinite)) {
      throw new EditorError('COMPOSED_NUMERIC', '组合输入/派生边界超出有限范围');
    }
    if (
      this.inputWorkingRangeRad &&
      (input < this.inputWorkingRangeRad[0] || input > this.inputWorkingRangeRad[1])
    ) {
      throw new EditorError('COMPOSED_WORKING_RANGE', '组合输入超出实际下游可达工作域');
    }
    const parent = this.upstream.sampleAtInputAngle(input, omega, timeSec);
    const child = this.downstream.sampleAtInputAngle(input * this.k, omega * this.k, timeSec);
    const poses = new Map<string, MechanismPartPose>(parent.poses);
    for (const [id, pose] of child.poses) {
      const previous = poses.get(id);
      if (previous && !equivalent(previous, pose)) {
        throw new EditorError(
          'COMPOSED_SHARED_BODY_POSE_CONFLICT',
          '两个经过真源验证的方程在同一板件上产生矛盾绝对姿态，不能重写或累乘修复',
          { partId: id },
        );
      }
      if (!previous) {
        poses.set(id, pose);
      }
    }
    if (poses.size !== this.partIds.length || this.partIds.some((id) => !poses.has(id))) {
      throw new EditorError('COMPOSED_UNSOLVED_BODY', '原组合机构仍有未求解的实际板件');
    }
    const shafts = new Map(parent.shafts.map((s) => [s.id, s]));
    for (const shaft of child.shafts) {
      const previous = shafts.get(shaft.id);
      if (previous) {
        const scale = Math.max(
          1,
          Math.abs(previous.angleRad),
          Math.abs(shaft.angleRad),
          Math.abs(previous.angularVelocityRadPerSec),
          Math.abs(shaft.angularVelocityRadPerSec),
        );
        if (
          Math.abs(previous.angleRad - shaft.angleRad) > 128 * Number.EPSILON * scale ||
          Math.abs(previous.angularVelocityRadPerSec - shaft.angularVelocityRadPerSec) >
            128 * Number.EPSILON * scale
        ) {
          throw new EditorError('COMPOSED_SHARED_SHAFT_CONFLICT', '同一真实共享轴的累计角/速度不一致');
        }
      } else {
        shafts.set(shaft.id, shaft);
      }
    }
    // G1 gear angles use their actual saved shaft zero; rack member angles can
    // use a travel-axis datum. Keep the original shaft-datum gear state once.
    const gears = new Map(parent.gears.map((g) => [g.id, g]));
    for (const gear of child.gears) {
      if (!gears.has(gear.id)) {
        gears.set(gear.id, gear);
      }
    }
    return {
      ...child,
      projectId: this.projectId,
      sourceRevision: this.sourceRevision,
      mechanismId: this.mechanismId,
      inputAngleDeltaRad: input,
      timeSec,
      poses,
      shafts: [...shafts.values()],
      gears: [...gears.values()],
      fullPoseRepeatInputTurns: this.repeat,
      inputWorkingRangeRad: this.inputWorkingRangeRad,
      ...(this.driveCycleInputTurns ? { driveCycleInputTurns: this.driveCycleInputTurns } : {}),
      boundaryInputs: [this.boundary],
      assumptions:
        '组合ideal运动学：唯一实际输入经真实齿轮/胶合共享轴驱动下游；边界输入仅是来源可追溯的数学投影，没有第二个工程Drive或BOM实体。共享板件绝对姿态一致后去重，累计角不取模。未证明受载/摩擦/自由机架或生产物理通过。',
    };
  }
  dispose() {
    if (this.dead) {
      return;
    }
    this.dead = true;
    this.upstream.dispose();
    this.downstream.dispose();
    this.bounds = [];
    this.pivots = [];
    this.partIds = [];
    this.verifiedMeshes = [];
  }
}

export async function prepareIsolatedComposedRuntime(
  project: Project,
  mechanismId: string,
): Promise<PreparedComposedRuntime> {
  const signature = sourceSignature(project, mechanismId);
  const revision = project.revision;
  const plan = original(project, mechanismId);
  const boardReport = await support(project, plan.mechanism);
  let upstream: PreparedMechanismRuntime | undefined;
  let downstream: PreparedG2Runtime | undefined;
  try {
    const upstreamRoots = new Set([...plan.ratios.keys(), ...plan.frameRoots]);
    const upstreamBodies = plan.mechanism.bodyIds.filter((id) => upstreamRoots.has(plan.root(id)));
    const downstreamBodies = plan.mechanism.bodyIds.filter((id) => plan.downstreamRoots.has(plan.root(id)));
    const upstreamShafts = plan.mechanism.shaftIds.filter((id) =>
      plan.ratios.has(plan.root(one(plan.data.shafts, id).bodyId)),
    );
    const downstreamShafts = plan.mechanism.shaftIds.filter((id) =>
      plan.downstreamRoots.has(plan.root(one(plan.data.shafts, id).bodyId)),
    );
    const upstreamGears = plan.mechanism.gearIds.filter((id) => {
      const gear = one(plan.data.gears, id);
      return !!gear.shaftId && upstreamShafts.includes(gear.shaftId);
    });
    const primaryJoint = plan.mechanism.motionJointIds
      .map((id) => one(plan.data.motionJoints, id))
      .find(
        (joint) =>
          joint.type === 'revolute' &&
          joint.bodyBId === plan.target.bodyId &&
          plan.frameRoots.has(plan.root(joint.bodyAId)),
      );
    if (!primaryJoint) {
      throw new EditorError('COMPOSED_BOUNDARY_BEARING', '共享实际输入轴没有对应真实机架孔座，不建立虚拟轴');
    }
    const allIds = new Set([
      project.id,
      ...project.parts.map((p) => p.id),
      ...project.modules.map((m) => m.id),
      ...project.joints.map((j) => j.id),
      ...project.materials.map((m) => m.id),
      ...project.assets.map((a) => a.id),
      ...project.steps.map((s) => s.id),
      ...project.cameras.map((c) => c.id),
      ...(project.stocks ?? []).map((s) => s.id),
      ...mechanicsEntities(plan.data).map((entity) => entity.id),
    ]);
    let temporaryId = `derived-input:${mechanismId}:${plan.target.id}`;
    while (allIds.has(temporaryId)) {
      temporaryId += ':boundary';
    }
    const exact = ratio(plan.boundary.exactRatioToSourceDrive);
    const k = Number(exact.n) / Number(exact.d);
    if (!Number.isFinite(k) || k === 0) {
      throw new EditorError('COMPOSED_NUMERIC', '精确边界齿比不能表示为有限非零数');
    }
    const boundaryDrive = {
      ...plan.drive,
      id: temporaryId,
      name: '数学边界，来自 ' + plan.drive.id,
      shaftId: plan.target.id,
      jointId: primaryJoint.id,
      angularVelocityRadPerSec: plan.drive.angularVelocityRadPerSec * k,
    };
    const parentProject = projected(
      project,
      plan.mechanism,
      upstreamBodies,
      upstreamShafts,
      upstreamGears,
      plan.mechanism.meshIds,
      plan.drive,
      false,
    );
    const childProject = projected(
      project,
      plan.mechanism,
      downstreamBodies,
      downstreamShafts,
      plan.primaryGears,
      [],
      boundaryDrive,
      true,
    );
    if (plan.mechanism.gearIds.some((id) => !upstreamGears.includes(id) && !plan.primaryGears.includes(id))) {
      throw new EditorError(
        'COMPOSED_UNSOLVED_TRAIN',
        '原机构存在未被上游真实齿轮路径或下游单元求解的额外外轮记录，不能忽略其配方',
      );
    }
    const gearReport = await inspectMechanismConstruction(parentProject, mechanismId);
    if (gearReport.status !== 'passed') {
      throw new EditorError(
        'COMPOSED_GEAR_CONSTRUCTION_UNVERIFIED',
        '真实上游啮合相位、工作中心距/连续接触或源几何没有通过',
        { diagnostics: gearReport.diagnostics },
      );
    }
    boardReport.evidence.push(
      ...gearReport.evidence
        .filter((e) => e.check === 'gear' || e.check === 'mesh')
        .map((e) => ({
          ...e,
          details: { ...e.details, provenance: 'verified-upstream-subproblem-actual-gear-and-working-mesh' },
        })),
    );
    upstream = await prepareIsolatedMechanismRuntime(parentProject, mechanismId);
    downstream = await prepareIsolatedG2Runtime(childProject, mechanismId);
    const diagnostic = upstream.sampleAtInputAngle(1, 1).shafts.find((s) => s.id === plan.target.id);
    const zero = upstream.reset().shafts.find((s) => s.id === plan.target.id);
    if (
      !diagnostic ||
      !zero ||
      Math.abs(diagnostic.angleRad - zero.angleRad - k) >
        128 * Number.EPSILON * Math.max(1, Math.abs(k), Math.abs(zero.angleRad))
    ) {
      throw new EditorError('COMPOSED_BOUNDARY_RATIO', '精确原齿轮路径与经过真实构造验证的轴运行结果不一致');
    }
    const childZero = downstream.reset();
    const upstreamRepeat = upstream.reset().fullPoseRepeatInputTurns;
    const repeated = childZero.fullPoseRepeatInputTurns
      ? composedInputRepeat(
          upstreamRepeat,
          childZero.fullPoseRepeatInputTurns,
          plan.boundary.exactRatioToSourceDrive,
        )
      : null;
    const driveCycle = childZero.driveCycleInputTurns
      ? composedInputRepeat(
          upstreamRepeat,
          childZero.driveCycleInputTurns,
          plan.boundary.exactRatioToSourceDrive,
        )
      : undefined;
    const range = childZero.inputWorkingRangeRad
      ? composedInputRange(childZero.inputWorkingRangeRad, plan.boundary.exactRatioToSourceDrive)
      : null;
    const rootBody = new Map(plan.mechanism.bodyIds.map((id) => [id, plan.root(id)]));
    const partRoots = new Map(
      plan.mechanism.bodyIds.flatMap((id) =>
        one(plan.data.bodies, id).partIds.map((part) => [part, rootBody.get(id)!] as const),
      ),
    );
    const bounds = new Map<string, G2PartMotion>();
    const normalize = (motion: G2PartMotion, multiplier: number): G2PartMotion => {
      const sign = new THREE.Vector3(...motion.axisUnit).dot(plan.normal) >= 0 ? 1 : -1;
      return {
        ...motion,
        rigidGroupId: partRoots.get(motion.partId)!,
        axisUnit: plan.normal.toArray() as [number, number, number],
        axialRangeMm:
          sign > 0 ? [...motion.axialRangeMm] : [-motion.axialRangeMm[1], -motion.axialRangeMm[0]],
        maximumPointSpeedMmPerInputRad: motion.maximumPointSpeedMmPerInputRad * Math.abs(multiplier),
        maximumPointAccelerationMmPerInputRad2:
          motion.maximumPointAccelerationMmPerInputRad2 * multiplier ** 2,
        maximumPointDeviationFromIdealPlaneMm:
          motion.maximumPointDeviationFromIdealPlaneMm *
          Math.max(1, Math.ceil(Math.abs(k) * Number(repeated ?? driveCycle ?? '1'))),
        ...(motion.rotation
          ? {
              rotation: {
                ...motion.rotation,
                angleRatioToInput: motion.rotation.angleRatioToInput * multiplier * sign,
              },
            }
          : {}),
      };
    };
    for (const motion of upstream.describeMotion()) {
      if (motion.kind === 'connecting-rod') {
        throw new EditorError('COMPOSED_DOF_UNSUPPORTED', '当前上游只能是固定平行轴齿轮传动');
      }
      bounds.set(motion.partId, normalize(motion as G2PartMotion, 1));
    }
    for (const motion of downstream.describeMotion()) {
      if (!bounds.has(motion.partId)) {
        bounds.set(motion.partId, normalize(motion, k));
      }
    }
    const pivots = new Map<string, G2PivotMotion>();
    for (const p of [...upstream.describePivots(), ...downstream.describePivots()]) {
      if (p.proof === 'slider-crank-pin-closure') {
        throw new EditorError('COMPOSED_DOF_UNSUPPORTED', '当前组合不能忽略额外上游滑块机构');
      }
      pivots.set(p.jointId, {
        ...p,
        rigidGroupAId: plan.root(p.rigidGroupAId),
        rigidGroupBId: plan.root(p.rigidGroupBId),
        proof: p.proof,
      });
    }
    const partIds = [...new Set(plan.mechanism.bodyIds.flatMap((id) => one(plan.data.bodies, id).partIds))];
    const verifiedMeshes: G2VerifiedGearPair[] = gearReport.evidence
      .filter((e) => e.check === 'mesh' && e.status === 'passed')
      .map((e) => {
        const cycle = e.details.cycle as { status: string; guaranteedClearanceMm: number | null };
        const symmetry = e.details.toothSymmetry as { certifiedHausdorffUncertaintyMm: number };
        if (cycle?.status !== 'passed' || !symmetry || e.partIds.length !== 2) {
          throw new EditorError('COMPOSED_GEAR_CYCLE_UNVERIFIED', '上游实际齿轮没有完整齿周期/材料超集证明');
        }
        return {
          meshId: e.entityId,
          partIds: [...e.partIds] as [string, string],
          guaranteedClearanceMm:
            cycle.guaranteedClearanceMm === null
              ? null
              : Math.max(0, cycle.guaranteedClearanceMm - symmetry.certifiedHausdorffUncertaintyMm),
          proof: 'actual-supported-affine-working-mesh-full-cycle',
          scope:
            'Verified actual generator, source SHA/working centre/phase and linear external constraint; actual tooth-symmetry error bounds extend the continuous matched tooth period to every source-input phase. All other Parts checked independently.',
        };
      });
    const runtime = new ComposedRuntime(
      project.id,
      revision,
      mechanismId,
      boardReport,
      new WeakRef(project),
      upstream,
      downstream,
      plan.boundary,
      k,
      plan.drive.angularVelocityRadPerSec,
      repeated,
      driveCycle,
      range,
      [...bounds.values()],
      [...pivots.values()],
      partIds,
      verifiedMeshes,
    );
    runtime.reset();
    if (project.revision !== revision || sourceSignature(project, mechanismId) !== signature) {
      runtime.dispose();
      throw new EditorError('COMPOSED_RUNTIME_STALE', '组合准备中原真源改变');
    }
    return runtime;
  } catch (error) {
    upstream?.dispose();
    downstream?.dispose();
    throw error;
  }
}
type Entry = {
  projectId: string;
  revision: number;
  signature: string;
  cancelled: boolean;
  promise: Promise<PreparedComposedRuntime>;
  runtime?: PreparedComposedRuntime;
};
const cache = new Map<string, Entry>();
export async function prepareComposedRuntime(project: Project, id: string): Promise<PreparedComposedRuntime> {
  const signature = sourceSignature(project, id);
  const key = `${project.id}\0${project.revision}\0${id}`;
  for (const [key, old] of cache) {
    if (old.projectId === project.id && old.revision !== project.revision) {
      old.cancelled = true;
      old.runtime?.dispose();
      cache.delete(key);
    }
  }
  const old = cache.get(key);
  if (old && old.signature === signature && !old.cancelled && !old.runtime?.disposed) {
    return old.promise;
  }
  if (old) {
    old.cancelled = true;
    old.runtime?.dispose();
    cache.delete(key);
  }
  const entry = { projectId: project.id, revision: project.revision, signature, cancelled: false } as Entry;
  entry.promise = prepareIsolatedComposedRuntime(project, id)
    .then((runtime) => {
      if (entry.cancelled || cache.get(key) !== entry || sourceSignature(project, id) !== signature) {
        runtime.dispose();
        throw new EditorError('COMPOSED_RUNTIME_STALE', '组合准备已取消或源改变');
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
export function invalidateComposedRuntimeCache(projectId?: string) {
  for (const [key, entry] of cache) {
    if (projectId === undefined || entry.projectId === projectId) {
      entry.cancelled = true;
      entry.runtime?.dispose();
      cache.delete(key);
    }
  }
}
export function inspectComposedMechanism(
  project: Project,
  id: string,
  options: Omit<G2ProjectInspectionOptions, 'runtimeProvider'> = {},
) {
  return inspectG2Mechanism(project, id, { ...options, runtimeProvider: prepareIsolatedComposedRuntime });
}
