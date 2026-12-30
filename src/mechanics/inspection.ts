import * as THREE from 'three';
import type { Diagnostic, Part, Project, Vec2, Vec3 } from '../core/types';
import { localToWorld, normalizeProfile, partMatrix, partQuaternion } from '../core/geometry';
import { getPartManufacturing, getStockManufacturing } from '../manufacturing/stocks';
import { inspectConnections, type ConnectionInspection } from '../manufacturing/connection-inspection';
import {
  inspectSolidIntersections,
  inspectSolidPair,
  sweepSolidPair,
} from '../manufacturing/solid-inspection';
import type { BoardBody, BoardShaft, MotionJointRecord, RevoluteMotionJoint } from './model';
import { validateMechanics } from './validation';
import { assertGearGeneration, geometryDigest, recipeDigest, sameGearOutline } from './generation-stamp';
import { generateBoardMechanismModule } from './board-modules';
import { sampleSliderCrank, sliderCrankRange } from './kinematics';
import { inspectRotatingProfiles, type RotationInspection } from './continuous-rotation';
import { isG2ConstructionCurrent, verifiedG2ConstructionEdges } from './g2-construction';
import { G2_MEMBER_FIELDS } from './g2-model';
import type {
  MechanismConstructionEvidence,
  MechanismConstructionOptions,
  MechanismConstructionReport,
  ShaftWorldFrame,
  MechanismAssemblyConnections,
  VerifiedMechanicsConnectionEdge,
} from './inspection-types';
export type {
  MechanismConstructionOptions,
  MechanismConstructionReport,
  ShaftWorldFrame,
} from './inspection-types';

const TOL = 0.001;
const ANGLE = 1e-6;
const TAU = 2 * Math.PI;
const dot = (a: Vec3, b: Vec3) => a.reduce((sum, value, i) => sum + value * b[i], 0);
const sub = (a: Vec3, b: Vec3): Vec3 => a.map((value, i) => value - b[i]) as Vec3;
const scale = (a: Vec3, value: number): Vec3 => a.map((n) => n * value) as Vec3;
const add = (a: Vec3, b: Vec3): Vec3 => a.map((value, i) => value + b[i]) as Vec3;
const distance = (a: Vec3, b: Vec3) => Math.hypot(...sub(a, b));
const direction = (part: Part, value: Vec3): Vec3 =>
  new THREE.Vector3(...value).applyQuaternion(partQuaternion(part)).toArray() as Vec3;
const normalize = (value: Vec3): Vec3 => {
  const n = Math.hypot(...value);
  if (!Number.isFinite(n) || n <= 1e-10) {
    throw new Error('轴方向不能为零或非有限数值');
  }
  return scale(value, 1 / n);
};
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const cross = (a: Vec3, b: Vec3): Vec3 =>
  new THREE.Vector3(...a).cross(new THREE.Vector3(...b)).toArray() as Vec3;
const angleAround = (zero: Vec3, value: Vec3, axis: Vec3) =>
  Math.atan2(dot(cross(zero, value), axis), dot(zero, value));
// A common-plane certificate cannot accept tilted axes from a loose dot-product
// threshold. This tolerance is angular sine in radians.
const parallel = (a: Vec3, b: Vec3) => Math.hypot(...cross(a, b)) < 1e-8;
const intervalOverlap = (a: [number, number], b: [number, number]) =>
  Math.min(a[1], b[1]) - Math.max(a[0], b[0]);
const segmentDistance = (p: Vec2, a: Vec2, b: Vec2) => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
const cycleCache = new Map<string, RotationInspection>();

export function getShaftWorldFrame(project: Project, shaft: BoardShaft | string): ShaftWorldFrame {
  const record =
    typeof shaft === 'string' ? project.mechanics?.shafts.find((item) => item.id === shaft) : shaft;
  const body = record && project.mechanics?.bodies.find((item) => item.id === record.bodyId);
  const reference = body && project.parts.find((part) => part.id === body.referencePartId);
  if (!record || !body || !reference) {
    throw new Error('轴必须引用实际刚体及其真实参考板件');
  }
  const axisUnit = normalize(direction(reference, record.axis.axisUnit));
  const zero = direction(reference, record.axis.zeroDirectionUnit);
  return {
    originMm: localToWorld(reference, record.axis.originMm),
    axisUnit,
    zeroDirectionUnit: normalize(sub(zero, scale(axisUnit, dot(zero, axisUnit)))),
  };
}

interface Circle {
  center: Vec2;
  radius: number;
  minimumBoundaryRadius: number;
  maximumVertexRadius: number;
}
function actualCircle(ring: Vec2[]): Circle | null {
  if (ring.length < 8) {
    return null;
  }
  const a = ring[0];
  const b = ring[Math.floor(ring.length / 3)];
  const c = ring[Math.floor((ring.length * 2) / 3)];
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-10) {
    return null;
  }
  const q = (v: Vec2) => v[0] ** 2 + v[1] ** 2;
  const center: Vec2 = [
    (q(a) * (b[1] - c[1]) + q(b) * (c[1] - a[1]) + q(c) * (a[1] - b[1])) / d,
    (q(a) * (c[0] - b[0]) + q(b) * (a[0] - c[0]) + q(c) * (b[0] - a[0])) / d,
  ];
  const radii = ring.map((point) => Math.hypot(point[0] - center[0], point[1] - center[1]));
  const radius = radii.reduce((sum, value) => sum + value, 0) / radii.length;
  if (!Number.isFinite(radius) || radius <= 0 || Math.max(...radii) - Math.min(...radii) > TOL) {
    return null;
  }
  return {
    center,
    radius,
    minimumBoundaryRadius: Math.min(
      ...ring.map((p, i) => segmentDistance(center, p, ring[(i + 1) % ring.length])),
    ),
    maximumVertexRadius: Math.max(...radii),
  };
}
function commonProfile(part: Part, frame: ShaftWorldFrame) {
  const v = cross(frame.axisUnit, frame.zeroDirectionUnit);
  const profile = normalizeProfile(part);
  const ring = (points: Vec2[]): Vec2[] =>
    points.map(([x, y]) => {
      const p = sub(localToWorld(part, [x, y, 0]), frame.originMm);
      return [dot(p, frame.zeroDirectionUnit), dot(p, v)];
    });
  return { outline: ring(profile.outline), holes: profile.holes.map(ring) };
}
function axialSpan(part: Part, frame: ShaftWorldFrame): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const [x, y] of part.outline) {
    for (const z of [-part.thickness / 2, part.thickness / 2]) {
      const value = dot(sub(localToWorld(part, [x, y, z]), frame.originMm), frame.axisUnit);
      lo = Math.min(lo, value);
      hi = Math.max(hi, value);
    }
  }
  return [lo, hi];
}
function completeRadialEnvelope(part: Part, frame: ShaftWorldFrame): number {
  let maximum = 0;
  for (const [x, y] of part.outline) {
    for (const z of [-part.thickness / 2, part.thickness / 2]) {
      const point = sub(localToWorld(part, [x, y, z]), frame.originMm);
      maximum = Math.max(
        maximum,
        Math.hypot(...sub(point, scale(frame.axisUnit, dot(point, frame.axisUnit)))),
      );
    }
  }
  return maximum;
}
/** Bound deviation from a mathematically repeated tooth polygon. The outline
 * must already equal the supported generator; an arbitrary near-symmetric mesh
 * may not use this proof to skip phases. Corresponding edge interiors inherit
 * the same point bound by convex interpolation. */
function actualToothSymmetryError(outline: Vec2[], teeth: number): number | null {
  if (outline.length % teeth !== 0) {
    return null;
  }
  const stride = outline.length / teeth;
  let maximum = 0;
  for (let tooth = 0; tooth < teeth; tooth++) {
    const angle = (TAU * tooth) / teeth;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    for (let index = 0; index < stride; index++) {
      const base = outline[index];
      const actual = outline[tooth * stride + index];
      maximum = Math.max(
        maximum,
        Math.hypot(actual[0] - base[0] * c + base[1] * s, actual[1] - base[0] * s - base[1] * c),
      );
    }
  }
  return maximum;
}
function shiftedZeroBacklashWorkingAngle(alpha: number, shiftSum: number, toothSum: number): number | null {
  const target = Math.tan(alpha) - alpha + (2 * Math.tan(alpha) * shiftSum) / toothSum;
  if (target < 0 || !Number.isFinite(target)) {
    return null;
  }
  let lo = 0;
  let hi = Math.PI / 2 - 1e-6;
  for (let iteration = 0; iteration < 80; iteration++) {
    const mid = (lo + hi) / 2;
    if (Math.tan(mid) - mid < target) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) / 2;
}

/** Actual material/connection proof. A passed result is not a gravity, load,
 * efficiency or arbitrary assembly-path pass; those remain distinct job gates. */
export async function inspectMechanismConstruction(
  project: Project,
  mechanismId: string,
  options: MechanismConstructionOptions = {},
): Promise<MechanismConstructionReport> {
  const started = performance.now();
  const report: MechanismConstructionReport = {
    projectId: project.id,
    revision: project.revision,
    mechanismId,
    status: 'incomplete',
    diagnostics: [],
    evidence: [],
    elapsedMs: 0,
    scope:
      '实际板件、SHA参数关联、胶接连通、同轴圆轴孔、双向止推、导轨及真实齿轮周期的构造几何检查。含隐藏/锁定板件。未替代自由机架重力稳定、受载物理、胶水/木料强度、全部机构运动包络或复杂装入路径的独立门禁。',
  };
  const addDiagnostic = (
    severity: Diagnostic['severity'],
    code: string,
    message: string,
    extra: Partial<Diagnostic> = {},
  ) => report.diagnostics.push({ severity, code, message, mechanismId, ...extra });
  const fail = (code: string, message: string, extra: Partial<Diagnostic> = {}) =>
    addDiagnostic('error', code, message, extra);
  const incomplete = (code: string, message: string, extra: Partial<Diagnostic> = {}) =>
    addDiagnostic('warning', code, message, extra);
  const cancelled = () => Boolean(options.signal?.aborted || options.cancelled?.());
  const finish = () => {
    report.status = report.diagnostics.some((d) => d.severity === 'error')
      ? 'failed'
      : report.diagnostics.some((d) => d.severity === 'warning')
        ? 'incomplete'
        : 'passed';
    report.elapsedMs = performance.now() - started;
    return report;
  };
  const evidence = (
    check: MechanismConstructionEvidence['check'],
    entityId: string,
    partIds: string[],
    before: number,
    details: Record<string, unknown>,
  ) => {
    const issues = report.diagnostics.slice(before);
    report.evidence.push({
      check,
      entityId,
      partIds,
      details,
      status: issues.some((d) => d.severity === 'error')
        ? 'failed'
        : issues.some((d) => d.severity === 'warning')
          ? 'incomplete'
          : 'passed',
    });
  };
  const data = project.mechanics;
  const mechanism = data?.mechanisms.find((item) => item.id === mechanismId);
  if (!data || !mechanism) {
    fail('MECHANISM_NOT_FOUND', '工程没有所请求的真实机构记录');
    return finish();
  }
  const { id: _id, name: _name, ...members } = mechanism;
  report.mechanismMembers = structuredClone(members);
  if (cancelled()) {
    incomplete('CONSTRUCTION_CANCELLED', '构造检查已取消，未完成不能放行');
    return finish();
  }
  const structural = validateMechanics(project).filter((d) => d.severity === 'error');
  if (structural.length) {
    report.diagnostics.push(...structural);
    return finish();
  }
  const bodies = new Map(data.bodies.map((body) => [body.id, body]));
  const shafts = new Map(data.shafts.map((shaft) => [shaft.id, shaft]));
  const parts = new Map(project.parts.map((part) => [part.id, part]));
  const chosenBodies = mechanism.bodyIds.map((id) => bodies.get(id)!);
  const chosenShafts = mechanism.shaftIds.map((id) => shafts.get(id)!);
  const chosenParts = [...new Set(chosenBodies.flatMap((body) => body.partIds))].map((id) => parts.get(id)!);
  const chosenPartIds = new Set(chosenParts.map((part) => part.id));
  const chosenBodyIds = new Set(mechanism.bodyIds);
  const chosenShaftIds = new Set(mechanism.shaftIds);
  if (!chosenBodies.length) {
    fail('MECHANISM_EMPTY', '机构没有实际板件刚体');
  }
  if (!mechanism.frameBodyIds.length) {
    fail('MECHANISM_FRAME_MISSING', '机构尚未指定真实机架；不能凭空固定到世界');
  }
  if (!mechanism.driveIds.length) {
    fail('MECHANISM_DRIVE_MISSING', '机构尚未指定明确输入驱动条件');
  }
  const requireMember = (id: string, allowed: Set<string>, kind: string) => {
    if (!allowed.has(id)) {
      fail('MECHANISM_MEMBER_MISSING', `机构的${kind}引用不在本机构成员中：${id}`);
    }
  };
  for (const shaft of chosenShafts) {
    requireMember(shaft.bodyId, chosenBodyIds, '轴刚体');
  }
  for (const gear of data.gears.filter((item) => mechanism.gearIds.includes(item.id))) {
    if (gear.shaftId) {
      requireMember(gear.shaftId, chosenShaftIds, '齿轮轴');
    }
  }
  for (const mesh of data.meshes.filter((item) => mechanism.meshIds.includes(item.id))) {
    for (const id of [mesh.gearAId, mesh.gearBId]) {
      requireMember(id, new Set(mechanism.gearIds), '啮合齿轮');
    }
  }
  for (const joint of data.motionJoints.filter((item) => mechanism.motionJointIds.includes(item.id))) {
    for (const id of [joint.bodyAId, joint.bodyBId]) {
      requireMember(id, chosenBodyIds, '关节刚体');
    }
  }
  const partOwners = new Map(
    chosenBodies.flatMap((body) => body.partIds.map((id) => [id, body.id] as const)),
  );
  const physical = project.joints.filter(
    (joint) => chosenPartIds.has(joint.partA) && chosenPartIds.has(joint.partB),
  );
  const glueChecks = inspectConnections({
    ...project,
    parts: chosenParts,
    joints: physical.filter((joint) => joint.type === 'glue'),
  });
  const validGlue = new Set(glueChecks.validJoints);
  // Existing connection validation proves opposing real surface patches and rejects
  // material intersection. Its legacy whole-project graph cannot model motion DOFs.
  report.diagnostics.push(...glueChecks.diagnostics.filter((d) => d.jointId));
  const parent = new Map(chosenBodies.map((body) => [body.id, body.id]));
  const root = (id: string): string => {
    let value = id;
    while (parent.get(value) !== value) {
      value = parent.get(value)!;
    }
    return value;
  };
  for (const joint of physical.filter((joint) => joint.type === 'glue' && validGlue.has(joint.id))) {
    const a = partOwners.get(joint.partA)!;
    const b = partOwners.get(joint.partB)!;
    if (a !== b) {
      parent.set(root(a), root(b));
    }
  }
  options.onProgress?.(0.05, '核对真实板材、胶接与参数摘要');
  for (const part of chosenParts) {
    const before = report.diagnostics.length;
    if (cancelled()) {
      incomplete('CONSTRUCTION_CANCELLED', '构造检查已取消');
      return finish();
    }
    const stock = getPartManufacturing(project, part);
    if (Math.abs(stock.materialThickness - part.thickness) > TOL) {
      fail('PART_STOCK_THICKNESS_MISMATCH', '真实板厚与所选生产板材不一致', { partId: part.id });
    }
    evidence('part', part.id, [part.id], before, {
      geometryDigest: await geometryDigest(part),
      stockId: part.stockId ?? null,
      actualThicknessMm: part.thickness,
      selectedStockThicknessMm: stock.materialThickness,
    });
  }
  for (const body of chosenBodies) {
    const before = report.diagnostics.length;
    const reached = new Set([body.referencePartId]);
    let changed = true;
    const internal = body.fixedSourceJointIds.map((id) => project.joints.find((joint) => joint.id === id)!);
    for (const joint of internal) {
      if (!validGlue.has(joint.id)) {
        fail('BODY_GLUE_GEOMETRY_INVALID', '刚体来源胶接没有通过真实材料接触检查', {
          bodyId: body.id,
          jointId: joint.id,
        });
      }
    }
    while (changed) {
      changed = false;
      for (const joint of internal) {
        if (validGlue.has(joint.id) && reached.has(joint.partA) !== reached.has(joint.partB)) {
          reached.add(joint.partA);
          reached.add(joint.partB);
          changed = true;
        }
      }
    }
    if (reached.size !== body.partIds.length) {
      fail(
        'BODY_NOT_PHYSICALLY_CONNECTED',
        '该刚体声明的固定来源还没有完整且几何有效的胶接路径，成员列表不是固定证据',
        { bodyId: body.id },
      );
    }
    evidence('body-glue', body.id, [...body.partIds], before, {
      validatedSourceJointIds: internal.filter((joint) => validGlue.has(joint.id)).map((joint) => joint.id),
      reachedPartIds: [...reached],
      availableValidGlueIds: physical
        .filter(
          (joint) =>
            joint.type === 'glue' &&
            validGlue.has(joint.id) &&
            body.partIds.includes(joint.partA) &&
            body.partIds.includes(joint.partB),
        )
        .map((joint) => joint.id),
    });
  }
  const generated = data.generatedModules.filter((item) => mechanism.generatedModuleIds.includes(item.id));
  for (const module of generated) {
    const before = report.diagnostics.length;
    for (const id of module.partIds) {
      requireMember(id, chosenPartIds, '生成实体板件');
    }
    try {
      if (module.attachment !== 'parametric') {
        throw new Error('构件已解除参数关联，原配方不能作为真实构造证据');
      }
      if (module.generatorVersion !== 'board-modules/1') {
        incomplete('GENERATOR_VERSION_UNSUPPORTED', '尚不能核验此构件生成器版本', {
          generatedModuleId: module.id,
        });
        evidence('generated-module', module.id, [...module.partIds], before, {
          generatorVersion: module.generatorVersion,
        });
        continue;
      }
      const stock = getStockManufacturing(project, module.recipe.stockId);
      const reference = parts.get(module.referencePartId)!;
      const canonical = generateBoardMechanismModule(
        {
          prefix: module.id,
          stockId: module.recipe.stockId,
          materialId: reference.materialId,
          thicknessMm: stock.materialThickness,
          center: [0, 0, 0],
          minimumBridgeMm: stock.minBridge,
        },
        module.recipe,
      );
      if (
        canonical.parts.length !== module.partIds.length ||
        canonical.glueJoints.length !== module.sourceJointIds.length
      ) {
        throw new Error('逐片或胶接清单与完整配方不一致');
      }
      const index = module.partIds.indexOf(module.referencePartId);
      const transform = partMatrix(reference).multiply(partMatrix(canonical.parts[index]).invert());
      for (const [i, id] of module.partIds.entries()) {
        const actual = parts.get(id)!;
        const expected = canonical.parts[i];
        const stored = module.partGeometryDigests.find((stamp) => stamp.partId === id)?.geometryDigest;
        const hash = await geometryDigest(actual);
        // Stored ACTUAL source SHA remains bit-exact. Only the regenerated
        // nominal transcendental coordinates tolerate bounded machine ulps;
        // compare vertex/hole order and thickness, never manufacturing slack.
        if (
          stored !== hash ||
          actual.thickness !== expected.thickness ||
          !sameGearOutline(actual, expected)
        ) {
          throw new Error(`板件 ${id} 的真实SHA、配方或板厚失配`);
        }
        const expectedMatrix = transform.clone().multiply(partMatrix(expected));
        const actualMatrix = partMatrix(actual);
        if (expectedMatrix.elements.some((value, n) => Math.abs(value - actualMatrix.elements[n]) > 1e-6)) {
          throw new Error(`板件 ${id} 的实际装配位姿与完整配方不一致`);
        }
      }
      for (const [i, id] of module.sourceJointIds.entries()) {
        const source = project.joints.find((joint) => joint.id === id);
        const template = canonical.glueJoints[i];
        if (
          !source ||
          source.type !== 'glue' ||
          !validGlue.has(id) ||
          source.partA !== module.partIds[canonical.parts.findIndex((part) => part.id === template.partA)] ||
          source.partB !== module.partIds[canonical.parts.findIndex((part) => part.id === template.partB)] ||
          distance(source.anchorA, template.anchorA) > TOL ||
          distance(source.anchorB, template.anchorB) > TOL
        ) {
          throw new Error(`胶接 ${id} 的真实连接与构件配方不一致`);
        }
      }
    } catch (error) {
      fail('GENERATED_MODULE_EVIDENCE_MISMATCH', (error as Error).message, { generatedModuleId: module.id });
    }
    evidence('generated-module', module.id, [...module.partIds], before, {
      generatorVersion: module.generatorVersion,
      recipe: module.recipe,
      attachment: module.attachment,
    });
  }
  const worlds = new Map<string, ShaftWorldFrame>();
  const journals = new Map<string, { part: Part; radius: number; span: [number, number] }[]>();
  for (const shaft of chosenShafts) {
    const before = report.diagnostics.length;
    const frame = getShaftWorldFrame(project, shaft);
    worlds.set(shaft.id, frame);
    const records: { part: Part; radius: number; span: [number, number] }[] = [];
    if (!shaft.journalPartIds.length) {
      fail('SHAFT_JOURNAL_MISSING', '轴没有真实圆轴表面板件', { shaftId: shaft.id });
    }
    for (const id of shaft.journalPartIds) {
      const part = parts.get(id)!;
      if (!parallel(direction(part, [0, 0, 1]), frame.axisUnit)) {
        incomplete('SHAFT_JOURNAL_PLANE_UNSUPPORTED', '尚不能证明非平行板件组成的轴表面', {
          shaftId: shaft.id,
          partId: id,
        });
        continue;
      }
      const profile = commonProfile(part, frame);
      const circle = actualCircle(profile.outline);
      if (!circle || Math.hypot(...circle.center) > TOL) {
        fail('SHAFT_JOURNAL_NOT_COAXIAL', '真实轴表面不是以所声明轴为中心的圆轮廓', {
          shaftId: shaft.id,
          partId: id,
        });
        continue;
      }
      records.push({ part, radius: completeRadialEnvelope(part, frame), span: axialSpan(part, frame) });
    }
    journals.set(shaft.id, records);
    evidence(
      'shaft',
      shaft.id,
      [...shaft.journalPartIds, ...shaft.corePartIds, ...shaft.hubPartIds, ...shaft.collarPartIds],
      before,
      {
        worldAxis: frame,
        actualJournals: records.map((record) => ({
          partId: record.part.id,
          maximumRadiusMm: record.radius,
          axialSpanMm: record.span,
        })),
      },
    );
  }
  const chosenJoints = data.motionJoints.filter((item) => mechanism.motionJointIds.includes(item.id));
  for (const joint of chosenJoints) {
    const before = report.diagnostics.length;
    const bodyA = bodies.get(joint.bodyAId)!;
    const bodyB = bodies.get(joint.bodyBId)!;
    const refA = parts.get(bodyA.referencePartId)!;
    const refB = parts.get(bodyB.referencePartId)!;
    const wa = localToWorld(refA, joint.anchorAmm);
    const wb = localToWorld(refB, joint.anchorBmm);
    const gap = distance(wa, wb);
    if (gap > TOL) {
      fail('MOTION_JOINT_ANCHOR_MISMATCH', `运动副真实世界锚点相距 ${gap.toFixed(4)} mm`, {
        motionJointId: joint.id,
      });
    }
    if (joint.type === 'fixed') {
      if (!joint.sourceJointIds.length || joint.sourceJointIds.some((id) => !validGlue.has(id))) {
        fail('FIXED_JOINT_GEOMETRY_MISSING', '固定副缺少实际几何有效的明确胶接', { motionJointId: joint.id });
      }
    } else {
      const axisA = normalize(direction(refA, joint.axisAUnit));
      const axisB = normalize(direction(refB, joint.axisBUnit));
      if (dot(axisA, axisB) <= 0 || !parallel(axisA, axisB)) {
        fail('MOTION_JOINT_AXIS_MISMATCH', '关节两端实际世界轴方向不同', { motionJointId: joint.id });
      }
      if (root(bodyA.id) === root(bodyB.id)) {
        fail('MOTION_FACES_GLUED', '真实胶接已跨越转动或滑动面，运动副不能继续保留自由度', {
          motionJointId: joint.id,
        });
      }
      if (joint.type === 'revolute') {
        inspectBearing(
          joint,
          { originMm: wa, axisUnit: axisA, zeroDirectionUnit: normalize(direction(refA, [1, 0, 0])) },
          bodyB,
        );
      } else {
        inspectPrismatic(joint, wa, axisA, bodyB);
      }
    }
    evidence('motion-joint', joint.id, [...bodyA.partIds, ...bodyB.partIds], before, {
      type: joint.type,
      worldAnchorAmm: wa,
      worldAnchorBmm: wb,
      anchorGapMm: gap,
    });
  }
  for (const shaft of chosenShafts) {
    const world = worlds.get(shaft.id)!;
    const support = chosenJoints
      .filter(
        (joint): joint is RevoluteMotionJoint => joint.type === 'revolute' && joint.bodyBId === shaft.bodyId,
      )
      .filter((joint) => {
        const reference = parts.get(bodies.get(joint.bodyBId)!.referencePartId)!;
        const origin = localToWorld(reference, joint.anchorBmm);
        const axis = normalize(direction(reference, joint.axisBUnit));
        return (
          parallel(axis, world.axisUnit) &&
          dot(axis, world.axisUnit) > 0 &&
          Math.hypot(...cross(sub(origin, world.originMm), world.axisUnit)) <= TOL &&
          joint.bearingSeats.some((seat) =>
            seat.journalPartIds.some((id) => shaft.journalPartIds.includes(id)),
          )
        );
      });
    if (!support.length) {
      fail('SHAFT_PHYSICAL_BEARING_MISSING', '该轴没有同轴且引用其真实轴片的支撑运动副', {
        shaftId: shaft.id,
      });
    }
  }
  for (const drive of data.drives.filter((item) => mechanism.driveIds.includes(item.id))) {
    const shaft = shafts.get(drive.shaftId);
    const joint = chosenJoints.find((item) => item.id === drive.jointId);
    requireMember(drive.shaftId, chosenShaftIds, '驱动轴');
    if (!shaft || !joint || joint.type !== 'revolute') {
      fail('DRIVE_REAL_JOINT_MISSING', '输入驱动没有本机构的真实转动副', { driveId: drive.id });
      continue;
    }
    const ref = parts.get(bodies.get(joint.bodyBId)!.referencePartId)!;
    const axis = normalize(direction(ref, joint.axisBUnit));
    const origin = localToWorld(ref, joint.anchorBmm);
    const world = worlds.get(shaft.id)!;
    if (
      !parallel(axis, world.axisUnit) ||
      dot(axis, world.axisUnit) <= 0 ||
      Math.hypot(...cross(sub(origin, world.originMm), world.axisUnit)) > TOL
    ) {
      fail('DRIVE_AXIS_NOT_PHYSICAL', '输入驱动指向另一根实际转轴而非所声明轴心', {
        driveId: drive.id,
        shaftId: shaft.id,
        motionJointId: joint.id,
      });
    }
  }
  function inspectBearing(joint: RevoluteMotionJoint, frame: ShaftWorldFrame, moving: BoardBody) {
    const extra = { motionJointId: joint.id };
    // Any stable perpendicular direction is sufficient for actual circle measurement.
    const helper: Vec3 = Math.abs(frame.axisUnit[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0];
    frame.zeroDirectionUnit = normalize(sub(helper, scale(frame.axisUnit, dot(helper, frame.axisUnit))));
    if (!joint.bearingSeats.length) {
      fail('BEARING_SEAT_MISSING', '转动副缺少真实轴孔座', extra);
    }
    for (const seat of joint.bearingSeats) {
      const seatBefore = report.diagnostics.length;
      const support = parts.get(seat.supportPartId)!;
      const outer = direction(support, [0, 0, 1]);
      if (!parallel(outer, frame.axisUnit)) {
        incomplete('BEARING_PLANE_UNSUPPORTED', '尚不能证明斜切轴孔的空间接触', {
          ...extra,
          partId: support.id,
        });
        continue;
      }
      const profile = commonProfile(support, frame);
      const hole = profile.holes[seat.holeIndex];
      const circle = hole && actualCircle(hole);
      if (!circle || Math.hypot(...circle.center) > TOL) {
        fail('BEARING_HOLE_NOT_COAXIAL', '实际孔洞不是以关节轴为中心的圆孔；名称或孔索引不足以证明同轴', {
          ...extra,
          partId: support.id,
        });
        continue;
      }
      const supportSpan = axialSpan(support, frame);
      const intervals: [number, number][] = [];
      let radius = 0;
      for (const id of seat.journalPartIds) {
        const part = parts.get(id)!;
        const q = commonProfile(part, frame);
        const journal = actualCircle(q.outline);
        const span = axialSpan(part, frame);
        if (
          !parallel(direction(part, [0, 0, 1]), frame.axisUnit) ||
          !journal ||
          Math.hypot(...journal.center) > TOL ||
          intervalOverlap(span, supportSpan) <= 0
        ) {
          fail('BEARING_JOURNAL_NOT_THROUGH', '声明轴片没有以真实圆轴表面贯穿该支撑孔', {
            ...extra,
            partId: id,
          });
          continue;
        }
        radius = Math.max(radius, completeRadialEnvelope(part, frame));
        intervals.push(span);
      }
      intervals.sort((a, b) => a[0] - b[0]);
      let reached = supportSpan[0];
      for (const span of intervals) {
        if (span[0] > reached + TOL) {
          break;
        }
        if (span[1] > reached) {
          reached = span[1];
        }
      }
      if (reached < supportSpan[1] - TOL) {
        fail('BEARING_JOURNAL_GAP', '真实轴片未连续覆盖孔座整个厚度，不能用离开孔的轴片当作支承', {
          ...extra,
          partId: support.id,
        });
      }
      const axisBoundaryRadius = Math.min(
        ...hole.map((point, index) => segmentDistance([0, 0], point, hole[(index + 1) % hole.length])),
      );
      const supportRadialSlant = (support.thickness / 2) * Math.hypot(...cross(outer, frame.axisUnit));
      const nominal = circle.radius - radius;
      const minimum = axisBoundaryRadius - supportRadialSlant - radius;
      if (minimum < -TOL) {
        fail('BEARING_REAL_CLEARANCE_NEGATIVE', '轴旋转整圆包络会进入真实多边形孔壁', {
          ...extra,
          partId: support.id,
        });
      }
      if (Math.abs(nominal - seat.radialClearanceMm) > TOL) {
        fail(
          'BEARING_CLEARANCE_RECORD_MISMATCH',
          `实际径向游隙 ${nominal.toFixed(4)} mm 与记录 ${seat.radialClearanceMm} mm 不符；直径差为其两倍`,
          { ...extra, partId: support.id },
        );
      }
      report.evidence.push({
        check: 'motion-joint',
        entityId: joint.id + ':' + support.id,
        status: report.diagnostics.slice(seatBefore).some((d) => d.severity === 'error')
          ? 'failed'
          : 'passed',
        partIds: [support.id, ...seat.journalPartIds],
        details: {
          actualBoreDiameterMm: 2 * circle.radius,
          actualJournalDiameterMm: 2 * radius,
          nominalRadialClearanceMm: nominal,
          guaranteedFullTurnRadialClearanceMm: minimum,
          coveredSupportSpanMm: supportSpan,
        },
      });
    }
    for (const sense of ['negative', 'positive'] as const) {
      const stops = joint.axialStops.filter((stop) => stop.direction === sense);
      if (!stops.length) {
        fail('BEARING_AXIAL_STOP_MISSING', `缺少${sense}方向的真实止推挡圈`, extra);
        continue;
      }
      for (const stop of stops) {
        const collar = parts.get(stop.movingPartId)!;
        const support = parts.get(stop.supportPartId)!;
        const a = axialSpan(collar, frame);
        const b = axialSpan(support, frame);
        const actual = sense === 'positive' ? b[0] - a[1] : a[0] - b[1];
        const hole = support.holes.find((_, index) =>
          joint.bearingSeats.some((seat) => seat.supportPartId === support.id && seat.holeIndex === index),
        );
        const circle = hole && actualCircle(commonProfile(support, frame).holes[support.holes.indexOf(hole)]);
        const blocker = inspectSolidPair(
          {
            ...collar,
            position: add(
              collar.position,
              scale(frame.axisUnit, (sense === 'positive' ? 1 : -1) * (stop.allowanceMm + 0.02)),
            ),
          },
          support,
        );
        if (
          !circle ||
          !parallel(direction(collar, [0, 0, 1]), frame.axisUnit) ||
          actual < -TOL ||
          Math.abs(actual - stop.allowanceMm) > TOL ||
          !blocker.intersects
        ) {
          fail('BEARING_AXIAL_STOP_NOT_REAL', '挡圈位置、轴向游隙或实体止推覆盖不符；记录不能代替实际肩台', {
            ...extra,
            partId: collar.id,
            relatedPartId: support.id,
          });
        }
      }
    }
  }
  function inspectPrismatic(
    joint: Extract<MotionJointRecord, { type: 'prismatic' }>,
    _origin: Vec3,
    axis: Vec3,
    moving: BoardBody,
  ) {
    const guides = joint.guidePartIds.map((id) => parts.get(id)!);
    const movers = joint.movingPartIds.map((id) => parts.get(id)!);
    if (!guides.length || !movers.length) {
      fail('SLIDER_GUIDE_PARTS_MISSING', '导轨与滑块必须由真实板件组成', { motionJointId: joint.id });
      return;
    }
    // movingPartIds describes directly guided surfaces. Pins/collars rigidly
    // attached to that slider still receive the exact same complete sweep.
    const allMovers = moving.partIds.map((id) => parts.get(id)!);
    for (const mover of allMovers) {
      for (const guide of guides) {
        if (
          sweepSolidPair(mover, guide, scale(axis, joint.limitsMm[0]), scale(axis, joint.limitsMm[1]))
            .intersects
        ) {
          fail('SLIDER_RANGE_MATERIAL_COLLISION', '声明滑动全行程进入真实导轨/限位材料', {
            motionJointId: joint.id,
            partId: mover.id,
            relatedPartId: guide.id,
          });
        }
      }
    }
    for (const [bound, sign] of [
      [joint.limitsMm[0], -1],
      [joint.limitsMm[1], 1],
    ] as const) {
      const blocked = movers.some((mover) =>
        guides.some(
          (guide) =>
            inspectSolidPair(
              { ...mover, position: add(mover.position, scale(axis, bound + sign * 0.02)) },
              guide,
            ).intersects,
        ),
      );
      if (!blocked) {
        fail('SLIDER_END_STOP_NOT_REAL', '行程端点没有对应的实际实体限位，不能仅填写limits', {
          motionJointId: joint.id,
        });
      }
    }
    const normal = normalize(direction(movers[0], [0, 0, 1]));
    if (Math.abs(dot(normal, axis)) > ANGLE) {
      incomplete('SLIDER_SPATIAL_GUIDE_UNSUPPORTED', '尚未证明非板面内的滑轨侧向约束', {
        motionJointId: joint.id,
      });
      return;
    }
    const sideways = normalize(cross(normal, axis));
    for (const sign of [-1, 1]) {
      if (
        movers.some((mover) =>
          guides.some(
            (guide) =>
              inspectSolidPair(
                { ...mover, position: add(mover.position, scale(sideways, sign * joint.runningClearanceMm)) },
                guide,
              ).intersects,
          ),
        )
      ) {
        fail('SLIDER_SIDE_CLEARANCE_TOO_SMALL', '声明侧向间隙已进入导轨材料', { motionJointId: joint.id });
      }
      if (
        !movers.some((mover) =>
          guides.some(
            (guide) =>
              inspectSolidPair(
                {
                  ...mover,
                  position: add(mover.position, scale(sideways, sign * (joint.runningClearanceMm + 0.02))),
                },
                guide,
              ).intersects,
          ),
        )
      ) {
        fail('SLIDER_SIDE_GUIDE_NOT_REAL', '实际侧轨不能在所声明游隙处限制侧移', { motionJointId: joint.id });
      }
      const reach = Math.max(...movers.map((part) => part.thickness)) * 3 + joint.runningClearanceMm;
      if (
        !movers.some((mover) =>
          guides.some(
            (guide) => sweepSolidPair(mover, guide, [0, 0, 0], scale(normal, sign * reach)).intersects,
          ),
        )
      ) {
        fail('SLIDER_LIFT_STOP_NOT_REAL', '滑块缺少底托或防抬板件，不能仅锁住额外自由度', {
          motionJointId: joint.id,
        });
      }
    }
  }
  options.onProgress?.(0.4, '核对真实齿轮相位、工作中心距与完整周期');
  const chosenGears = data.gears.filter((item) => mechanism.gearIds.includes(item.id));
  const verifiedGears = new Set<string>();
  for (const gear of chosenGears) {
    const before = report.diagnostics.length;
    const part = parts.get(gear.partId)!;
    const detail: Record<string, unknown> = { generation: gear.generation, shaftId: gear.shaftId };
    try {
      await assertGearGeneration(part, gear);
      verifiedGears.add(gear.id);
    } catch (error) {
      if ((error as { code?: string }).code === 'GENERATOR_VERSION_UNSUPPORTED') {
        incomplete('GENERATOR_VERSION_UNSUPPORTED', (error as Error).message, {
          gearId: gear.id,
          partId: part.id,
        });
      } else {
        fail('GEAR_GENERATION_MISMATCH', (error as Error).message, { gearId: gear.id, partId: part.id });
      }
    }
    if (!gear.shaftId || !worlds.has(gear.shaftId)) {
      fail('GEAR_SHAFT_UNBOUND', '齿轮尚未绑定本机构的真实轴系', { gearId: gear.id, partId: part.id });
    } else {
      const shaft = shafts.get(gear.shaftId)!;
      const frame = worlds.get(gear.shaftId)!;
      if (!parallel(direction(part, [0, 0, 1]), frame.axisUnit)) {
        incomplete('GEAR_AXIS_PLANE_UNSUPPORTED', '尚不能证明非平行齿轮板件的啮合', {
          gearId: gear.id,
          partId: part.id,
        });
      }
      const center = localToWorld(part, [0, 0, 0]);
      const radial = sub(
        sub(center, frame.originMm),
        scale(frame.axisUnit, dot(sub(center, frame.originMm), frame.axisUnit)),
      );
      if (Math.hypot(...radial) > TOL) {
        fail('GEAR_NOT_SHAFT_CENTERED', '真实齿轮中心没有落在轴线上', { gearId: gear.id, partId: part.id });
      }
      const actual = angleAround(frame.zeroDirectionUnit, direction(part, [1, 0, 0]), frame.axisUnit);
      const expected = shaft.initialAngleRad + gear.phaseRad;
      detail.actualPhaseRad = actual;
      detail.declaredPhaseRad = expected;
      detail.radialCenterOffsetMm = Math.hypot(...radial);
      if (Math.abs(wrap(actual - expected)) > 1e-6) {
        fail(
          'GEAR_PHASE_POSE_MISMATCH',
          '真实板件齿向与轴零方向/initialAngle/phase记录不一致，不会再旋转一次修正',
          { gearId: gear.id, partId: part.id },
        );
      }
    }
    evidence('gear', gear.id, [part.id], before, detail);
  }
  for (const mesh of data.meshes.filter((item) => mechanism.meshIds.includes(item.id))) {
    const before = report.diagnostics.length;
    const a = chosenGears.find((gear) => gear.id === mesh.gearAId)!;
    const b = chosenGears.find((gear) => gear.id === mesh.gearBId)!;
    if (!a || !b || !a.shaftId || !b.shaftId || !verifiedGears.has(a.id) || !verifiedGears.has(b.id)) {
      fail('MESH_UNVERIFIED_GEAR', '啮合必须引用已验证真实刀模及轴系的齿轮', {
        field: `mechanics.meshes.${mesh.id}`,
      });
      continue;
    }
    const sa = shafts.get(a.shaftId)!;
    const sb = shafts.get(b.shaftId)!;
    const fa = worlds.get(sa.id)!;
    const fb = worlds.get(sb.id)!;
    const pa = parts.get(a.partId)!;
    const pb = parts.get(b.partId)!;
    const details: Record<string, unknown> = {};
    if (root(sa.bodyId) === root(sb.bodyId)) {
      fail('MESH_FACES_GLUED', '实际胶接已把两个外啮合转子固定到一起，逻辑齿比不能代替可转构造', {
        partId: pa.id,
        relatedPartId: pb.id,
      });
    }
    if (
      Math.abs(a.parameters.moduleMm - b.parameters.moduleMm) > 1e-9 ||
      Math.abs(a.parameters.pressureAngleDeg - b.parameters.pressureAngleDeg) > 1e-9
    ) {
      fail('MESH_BASE_PITCH_MISMATCH', '真实齿轮模数或压力角不一致', { partId: pa.id, relatedPartId: pb.id });
    }
    if (dot(fa.axisUnit, fb.axisUnit) <= 0 || !parallel(fa.axisUnit, fb.axisUnit)) {
      incomplete(
        'MESH_AXIS_DIRECTION_UNSUPPORTED',
        '尚未证明不同向或非平行轴啮合，不能把固定中心公式套入空间轴',
        { partId: pa.id, relatedPartId: pb.id },
      );
      evidence('mesh', mesh.id, [pa.id, pb.id], before, details);
      continue;
    }
    if (intervalOverlap(axialSpan(pa, fa), axialSpan(pb, fa)) <= TOL) {
      fail('MESH_GEAR_LAYERS_DISJOINT', '实际齿轮板厚层面没有重叠，不能凭逻辑啮合传动', {
        partId: pa.id,
        relatedPartId: pb.id,
      });
    }
    const separation = sub(fb.originMm, fa.originMm);
    const planarSeparation = sub(separation, scale(fa.axisUnit, dot(separation, fa.axisUnit)));
    const centerDistance = Math.hypot(...planarSeparation);
    const alpha = (a.parameters.pressureAngleDeg * Math.PI) / 180;
    const zsum = a.parameters.teeth + b.parameters.teeth;
    const nominal = (a.parameters.moduleMm * zsum) / 2;
    const baseSum = nominal * Math.cos(alpha);
    const working = centerDistance > baseSum ? Math.acos(baseSum / centerDistance) : NaN;
    if (!Number.isFinite(working)) {
      fail('MESH_WORKING_CENTER_INVALID', '实际轴距无法形成所声明渐开线工作压力角', {
        partId: pa.id,
        relatedPartId: pb.id,
      });
    } else {
      const inv = (angle: number) => Math.tan(angle) - angle;
      const beta = (gear: typeof a) =>
        ((Math.PI * gear.parameters.moduleMm) / 2 +
          2 * gear.parameters.profileShift * gear.parameters.moduleMm * Math.tan(alpha) -
          gear.parameters.backlashMm / 2) /
          (gear.parameters.moduleMm * gear.parameters.teeth) +
        inv(alpha);
      const ra = a.parameters.moduleMm * (a.parameters.teeth / 2 + 1 + a.parameters.profileShift);
      const rb = b.parameters.moduleMm * (b.parameters.teeth / 2 + 1 + b.parameters.profileShift);
      const ba = ((a.parameters.moduleMm * a.parameters.teeth) / 2) * Math.cos(alpha);
      const bb = ((b.parameters.moduleMm * b.parameters.teeth) / 2) * Math.cos(alpha);
      const contactRatio =
        (Math.sqrt(ra * ra - ba * ba) + Math.sqrt(rb * rb - bb * bb) - centerDistance * Math.sin(working)) /
        (Math.PI * a.parameters.moduleMm * Math.cos(alpha));
      const backlash =
        (2 * Math.PI * centerDistance) / zsum -
        (2 *
          centerDistance *
          (a.parameters.teeth * (beta(a) - inv(working)) + b.parameters.teeth * (beta(b) - inv(working)))) /
          zsum;
      details.actualCenterDistanceMm = centerDistance;
      details.referenceCenterDistanceMm = nominal;
      details.workingPressureAngleDeg = (working * 180) / Math.PI;
      details.workingCircularBacklashMm = backlash;
      details.nominalContactRatio = contactRatio;
      const shiftAngle = shiftedZeroBacklashWorkingAngle(
        alpha,
        a.parameters.profileShift + b.parameters.profileShift,
        zsum,
      );
      if (shiftAngle === null) {
        incomplete('MESH_SHIFT_WORKING_ANGLE_UNSUPPORTED', '变位组合没有可证明的标准工作压力角', {
          partId: pa.id,
          relatedPartId: pb.id,
        });
      } else {
        details.zeroBacklashShiftWorkingPressureAngleDeg = (shiftAngle * 180) / Math.PI;
        details.zeroBacklashShiftWorkingCenterDistanceMm = (nominal * Math.cos(alpha)) / Math.cos(shiftAngle);
      }
      if (backlash < -TOL) {
        fail('MESH_WORKING_TOOTH_INTERFERENCE', '真实变位、齿厚与当前轴距造成负工作齿侧隙', {
          partId: pa.id,
          relatedPartId: pb.id,
        });
      }
      if (!(contactRatio >= 1)) {
        fail('MESH_CONTACT_DISCONTINUOUS', '当前工作轴距使有效接触比不足1，不能保证连续啮合', {
          partId: pa.id,
          relatedPartId: pb.id,
        });
      }
    }
    const phase =
      a.parameters.teeth * (sa.initialAngleRad + a.phaseRad) +
      b.parameters.teeth * (sb.initialAngleRad + b.phaseRad);
    if (Math.abs(wrap(mesh.phaseSumRad - phase)) > 1e-6) {
      fail('MESH_PHASE_RECORD_MISMATCH', '啮合相位记录与真实轴角/齿向初态不一致', {
        field: `mechanics.meshes.${mesh.id}`,
      });
    }
    if (!report.diagnostics.slice(before).some((d) => d.severity !== 'info')) {
      const aa = commonProfile(pa, fa);
      const ab = commonProfile(pb, fa);
      const centerB: Vec2 = [
        dot(separation, fa.zeroDirectionUnit),
        dot(separation, cross(fa.axisUnit, fa.zeroDirectionUnit)),
      ];
      const shift = (ring: Vec2[]) => ring.map(([x, y]): Vec2 => [x - centerB[0], y - centerB[1]]);
      const gcd = (x: number, y: number): number => (y === 0 ? x : gcd(y, x % y));
      const inputTurns = b.parameters.teeth / gcd(a.parameters.teeth, b.parameters.teeth);
      const symmetryA = actualToothSymmetryError(pa.outline, a.parameters.teeth);
      const symmetryB = actualToothSymmetryError(pb.outline, b.parameters.teeth);
      if (symmetryA === null || symmetryB === null || symmetryA > TOL || symmetryB > TOL) {
        incomplete('MESH_TOOTH_SYMMETRY_UNVERIFIED', '实际外轮廓尚未证明逐齿重复，不能缩短制造检查范围', {
          partId: pa.id,
          relatedPartId: pb.id,
        });
        evidence('mesh', mesh.id, [pa.id, pb.id], before, details);
        continue;
      }
      // Filling internal holes here is an explicitly conservative SUPERSET for
      // inter-gear separation only. Manufacturing, bearings and all other checks
      // retain the actual holes. Passing the superset proves every actual phase.
      const input = {
        id: pa.id,
        outline: aa.outline,
        holes: [],
        center: [0, 0] as Vec2,
        initialAngleRad: 0,
        angleDeltaRad: TAU / a.parameters.teeth,
      };
      const output = {
        id: pb.id,
        outline: shift(ab.outline),
        holes: [],
        center: centerB,
        initialAngleRad: 0,
        angleDeltaRad: -TAU / b.parameters.teeth,
      };
      const symmetryUncertaintyMm = 2 * (symmetryA + symmetryB);
      const key = await recipeDigest(
        'actual-symmetric-mesh-outer-superset',
        { input, output, symmetryUncertaintyMm },
        'actual-mesh-inspection/2',
      );
      const cached = cycleCache.get(key);
      const cycle = cached
        ? { ...cached, partIds: [pa.id, pb.id] as [string, string] }
        : inspectRotatingProfiles(input, output, {
            requiredClearanceMm: symmetryUncertaintyMm,
            maxIntervals: options.maximumMeshIntervals ?? 65536,
            cancelled,
          });
      details.cycle = cycle;
      details.cacheHit = Boolean(cached);
      details.completeRepeatInputTurns = inputTurns;
      details.toothSymmetry = {
        source: 'actual-outline-equals-supported-generator',
        maximumPointDeviationMm: [symmetryA, symmetryB],
        certifiedHausdorffUncertaintyMm: symmetryUncertaintyMm,
        proofMaterial:
          'filled-interior actual outer-outline conservative superset; actual voids remain in Part and all other checks',
        coveredPhases:
          'one matched tooth period plus verified rotational symmetry covers every gear-repeat phase',
      };
      if (cycle.status === 'failed') {
        fail('MESH_CYCLE_MATERIAL_INTERSECTION', '完整真实齿轮重复周期存在材料交叠或间隙不足', {
          partId: pa.id,
          relatedPartId: pb.id,
        });
      } else if (cycle.status !== 'passed') {
        incomplete('MESH_CYCLE_UNFINISHED', cycle.reason ?? '完整齿轮周期尚未证明', {
          partId: pa.id,
          relatedPartId: pb.id,
        });
      } else if (!cached) {
        cycleCache.set(key, cycle);
        while (cycleCache.size > 6) {
          cycleCache.delete(cycleCache.keys().next().value!);
        }
      }
    }
    evidence('mesh', mesh.id, [pa.id, pb.id], before, details);
  }
  for (const linkage of data.sliderCranks.filter((item) => mechanism.sliderCrankIds.includes(item.id))) {
    const before = report.diagnostics.length;
    const field = `mechanics.sliderCranks.${linkage.id}`;
    const shaft = shafts.get(linkage.crankShaftId)!;
    const frame = worlds.get(shaft.id)!;
    const crankJoint = chosenJoints.find((joint) => joint.id === linkage.crankPinJointId)!;
    const sliderJoint = chosenJoints.find((joint) => joint.id === linkage.sliderPinJointId)!;
    const guide = chosenJoints.find((joint) => joint.id === linkage.sliderGuideJointId)!;
    if (!crankJoint || !sliderJoint || guide?.type !== 'prismatic') {
      fail('LINKAGE_CONSTRUCTION_MEMBER_MISSING', '实际曲柄、连杆销或导轨关系不完整', { field });
      continue;
    }
    const anchor = (joint: MotionJointRecord, bodyId: string) =>
      localToWorld(
        parts.get(bodies.get(bodyId)!.referencePartId)!,
        joint.bodyAId === bodyId ? joint.anchorAmm : joint.anchorBmm,
      );
    const crankPin = anchor(crankJoint, shaft.bodyId);
    const rodPinA = anchor(crankJoint, linkage.rodBodyId);
    const rodPinB = anchor(sliderJoint, linkage.rodBodyId);
    const sliderPin = anchor(sliderJoint, linkage.sliderBodyId);
    const guideReference = parts.get(bodies.get(guide.bodyAId)!.referencePartId)!;
    const u = normalize(direction(guideReference, guide.axisAUnit));
    const n = frame.axisUnit;
    const v = normalize(cross(n, u));
    const center = add(frame.originMm, scale(n, dot(sub(crankPin, frame.originMm), n)));
    const radius = distance(crankPin, center);
    const rodLength = distance(rodPinA, rodPinB);
    const offset = dot(sub(sliderPin, center), v);
    const branch = dot(sub(sliderPin, crankPin), u) >= 0 ? 'positive' : 'negative';
    const crankVector = sub(crankPin, center);
    const startAngle = Math.atan2(dot(crankVector, v), dot(crankVector, u));
    const startSliderPosition = dot(sub(sliderPin, center), u);
    if (Math.abs(dot(u, n)) > 1e-8 || Math.abs(dot(sub(sliderPin, center), n)) > TOL) {
      incomplete('LINKAGE_SPACE_UNSUPPORTED', '尚未证明非共同平面的曲柄滑块', { field });
    }
    if (distance(crankPin, rodPinA) > TOL || distance(rodPinB, sliderPin) > TOL) {
      fail('LINKAGE_REAL_PIN_ANCHOR_MISMATCH', '曲柄—杆或杆—滑块的真实销孔锚点不闭合', { field });
    }
    if (
      Math.abs(radius - linkage.crankRadiusMm) > TOL ||
      Math.abs(rodLength - linkage.rodLengthMm) > TOL ||
      Math.abs(offset - linkage.offsetMm) > TOL
    ) {
      fail(
        'LINKAGE_ACTUAL_DIMENSION_MISMATCH',
        `实际销孔r=${radius.toFixed(4)}、l=${rodLength.toFixed(4)}、e=${offset.toFixed(4)} mm与运动参数不符`,
        { field },
      );
    }
    if (branch !== linkage.branch) {
      fail('LINKAGE_ACTUAL_BRANCH_MISMATCH', '真实连杆装配方向与所声明的分支不同', { field });
    }
    const range = sliderCrankRange(linkage);
    const expected = sampleSliderCrank(linkage, startAngle).sliderPositionMm;
    if (Math.abs(expected - startSliderPosition) > TOL) {
      fail(
        'LINKAGE_INITIAL_CLOSURE_INVALID',
        '实际初态销孔位置不满足所声明曲柄连杆闭合，不会移动模型补成演示',
        { field },
      );
    }
    const guideDelta = dot(sub(anchor(guide, guide.bodyBId), anchor(guide, guide.bodyAId)), u);
    const requiredLimits: [number, number] = [
      guideDelta + range.minimumMm - startSliderPosition,
      guideDelta + range.maximumMm - startSliderPosition,
    ];
    if (requiredLimits[0] < guide.limitsMm[0] - TOL || requiredLimits[1] > guide.limitsMm[1] + TOL) {
      fail('LINKAGE_ACTUAL_TRAVEL_TOO_SHORT', '实际完整曲柄行程超出经过实体验证的滑轨限位', {
        field,
        motionJointId: guide.id,
      });
    }
    evidence(
      'slider-crank',
      linkage.id,
      [
        ...bodies.get(shaft.bodyId)!.partIds,
        ...bodies.get(linkage.rodBodyId)!.partIds,
        ...bodies.get(linkage.sliderBodyId)!.partIds,
      ],
      before,
      {
        actualCrankRadiusMm: radius,
        actualRodPinDistanceMm: rodLength,
        actualOffsetMm: offset,
        actualBranch: branch,
        actualCrankPinWorldMm: crankPin,
        actualSliderPinWorldMm: sliderPin,
        initialCrankAngleRad: startAngle,
        initialSliderPositionMm: startSliderPosition,
        analyticFullTurnRange: range,
        requiredGuideCoordinatesMm: requiredLimits,
        actualGuideLimitsMm: guide.limitsMm,
      },
    );
  }
  const solids = inspectSolidIntersections({ parts: chosenParts });
  if (solids.status === 'failed') {
    report.diagnostics.push(...solids.diagnostics);
  } else if (solids.status !== 'passed') {
    incomplete('CONSTRUCTION_SOLID_CHECK_UNFINISHED', '实体材料检查尚未完成');
  }
  if (cancelled()) {
    incomplete('CONSTRUCTION_CANCELLED', '构造检查被取消，未完成不能放行');
  }
  options.onProgress?.(1, '构造几何检查完成');
  return finish();
}

/** Merge verified mechanical relationships into the WHOLE product's assembly
 * connectivity. No synthetic legacy Joint is created, and no moving relationship
 * becomes glue/fixed. This is not an insertion-path or load simulation proof.
 * Callers must pass fresh, internally produced construction reports. */
export function augmentAssemblyConnectionsWithMechanics(
  project: Project,
  legacy: ConnectionInspection,
  constructions: readonly MechanismConstructionReport[],
): MechanismAssemblyConnections {
  const diagnostics = legacy.diagnostics.filter(
    (d) => !['PART_WITHOUT_VALID_CONNECTION', 'ASSEMBLY_DISCONNECTED'].includes(d.code),
  );
  const graph = new Map(project.parts.map((part) => [part.id, new Set<string>()]));
  const mechanicsEdges: VerifiedMechanicsConnectionEdge[] = [];
  const validMotionJointIds: string[] = [];
  const validGearMeshIds: string[] = [];
  const edge = (a: string, b: string) => {
    if (graph.has(a) && graph.has(b) && a !== b) {
      graph.get(a)!.add(b);
      graph.get(b)!.add(a);
    }
  };
  for (const id of legacy.validJoints) {
    const joint = project.joints.find((joint) => joint.id === id);
    if (joint) {
      edge(joint.partA, joint.partB);
    }
  }
  let incomplete = false;
  const unresolvedParts = new Set<string>();
  const mechanics = project.mechanics;
  for (const mechanism of mechanics?.mechanisms ?? []) {
    const report = constructions.find((report) => report.mechanismId === mechanism.id);
    const { id: _id, name: _name, ...members } = mechanism;
    const sameIds = (a: readonly string[], b: readonly string[]) =>
      a.length === b.length && a.every((id) => b.includes(id));
    const memberKeys = new Set([...Object.keys(members), ...Object.keys(report?.mechanismMembers ?? {})]);
    const membersMatch =
      report?.mechanismMembers &&
      [...memberKeys].every((key) =>
        sameIds(
          (members as Record<string, string[] | undefined>)[key] ?? [],
          (report.mechanismMembers as Record<string, string[] | undefined>)[key] ?? [],
        ),
      );
    const bodiesMatch = mechanism.bodyIds.every((id) => {
      const body = mechanics!.bodies.find((body) => body.id === id);
      const checked = report?.evidence.find((e) => e.check === 'body-glue' && e.entityId === id);
      return body && checked && sameIds(body.partIds, checked.partIds);
    });
    const requiresG2 = G2_MEMBER_FIELDS.some((field) => (mechanism[field]?.length ?? 0) > 0);
    if (
      !report ||
      report.projectId !== project.id ||
      report.revision !== project.revision ||
      !membersMatch ||
      (report.status === 'passed' && !bodiesMatch) ||
      ((requiresG2 || report.g2CertificateVersion === 1) && !isG2ConstructionCurrent(project, report))
    ) {
      for (const body of mechanics!.bodies.filter((body) => mechanism.bodyIds.includes(body.id))) {
        for (const id of body.partIds) {
          unresolvedParts.add(id);
        }
      }
      incomplete = true;
      diagnostics.push({
        severity: 'warning',
        code: 'MECHANICS_CONNECTION_REPORT_MISSING',
        mechanismId: mechanism.id,
        message: '本工程机构尚无相同project、revision及真实成员的构造报告；没有用逻辑关系或旧报告放行连接。',
      });
      continue;
    }
    if (report.status !== 'passed') {
      incomplete ||= report.status === 'incomplete';
      if (report.status === 'incomplete') {
        for (const body of mechanics!.bodies.filter((body) => mechanism.bodyIds.includes(body.id))) {
          for (const id of body.partIds) {
            unresolvedParts.add(id);
          }
        }
      }
      diagnostics.push({
        severity: report.status === 'failed' ? 'error' : 'warning',
        code: 'MECHANICS_CONNECTION_CONSTRUCTION_NOT_PASSED',
        mechanismId: mechanism.id,
        message: '机构实际构造尚未通过；当前连通图仅显示已经验证的部分关系，不能生产放行。',
      });
    }
    const verified = (kind: MechanismConstructionEvidence['check'], id: string) =>
      report.evidence.some((e) => e.check === kind && e.entityId === id && e.status === 'passed');
    const add = (
      type: VerifiedMechanicsConnectionEdge['type'],
      sourceId: string,
      a: string,
      b: string,
      rigid = false,
    ) => {
      if (!graph.has(a) || !graph.has(b) || a === b) {
        return;
      }
      mechanicsEdges.push({ type, sourceId, partA: a, partB: b, rigid });
      edge(a, b);
    };
    for (const joint of mechanics!.motionJoints.filter((joint) =>
      mechanism.motionJointIds.includes(joint.id),
    )) {
      if (
        !verified('motion-joint', joint.id) ||
        !verified('body-glue', joint.bodyAId) ||
        !verified('body-glue', joint.bodyBId)
      ) {
        continue;
      }
      validMotionJointIds.push(joint.id);
      if (joint.type === 'fixed') {
        for (const id of joint.sourceJointIds) {
          const source = project.joints.find((item) => item.id === id);
          if (source && legacy.validJoints.includes(id)) {
            add('fixed-glue', joint.id, source.partA, source.partB, true);
          }
        }
      } else if (joint.type === 'revolute') {
        for (const seat of joint.bearingSeats) {
          for (const id of seat.journalPartIds) {
            add('revolute-bearing', joint.id, seat.supportPartId, id);
          }
        }
        for (const stop of joint.axialStops) {
          add('axial-stop', joint.id, stop.supportPartId, stop.movingPartId);
        }
      } else {
        // The guide Parts are one physically proved frame; all direct guided
        // surfaces connect to it as PRISMATIC relationships, never as glue.
        for (const mover of joint.movingPartIds) {
          for (const guide of joint.guidePartIds) {
            add('prismatic-guide', joint.id, guide, mover);
          }
        }
      }
    }
    for (const mesh of mechanics!.meshes.filter((mesh) => mechanism.meshIds.includes(mesh.id))) {
      if (verified('mesh', mesh.id)) {
        const a = mechanics!.gears.find((gear) => gear.id === mesh.gearAId)!;
        const b = mechanics!.gears.find((gear) => gear.id === mesh.gearBId)!;
        if (a && b && verified('gear', a.id) && verified('gear', b.id)) {
          validGearMeshIds.push(mesh.id);
          add('gear-mesh', mesh.id, a.partId, b.partId);
        }
      }
    }
    if (report.g2CertificateVersion === 1) {
      for (const verifiedEdge of verifiedG2ConstructionEdges(project, report)) {
        // Actual G2 contacts add connectivity only. Their motion DOFs are never
        // merged into the glue/rigid groups used by runtime or physics.
        add(verifiedEdge.type, verifiedEdge.sourceId, verifiedEdge.partA, verifiedEdge.partB, false);
        if (['gear-mesh', 'internal-gear-mesh', 'rack-pinion-mesh'].includes(verifiedEdge.type)) {
          validGearMeshIds.push(verifiedEdge.sourceId);
        }
      }
    }
  }
  const seen = new Set<string>();
  const connectedComponents: string[][] = [];
  const unconnectedPartIds: string[] = [];
  for (const part of project.parts) {
    if (!graph.get(part.id)!.size && project.parts.length > 1) {
      unconnectedPartIds.push(part.id);
      diagnostics.push({
        severity: unresolvedParts.has(part.id) ? 'warning' : 'error',
        code: 'PART_WITHOUT_VALID_CONNECTION',
        partId: part.id,
        message: `${part.code} 没有经真实几何验证的胶接、插接或运动连接；模块和名称不是连接。`,
      });
    }
    if (seen.has(part.id)) {
      continue;
    }
    const queue = [part.id];
    seen.add(part.id);
    for (let i = 0; i < queue.length; i++) {
      for (const id of graph.get(queue[i])!) {
        if (!seen.has(id)) {
          seen.add(id);
          queue.push(id);
        }
      }
    }
    connectedComponents.push(queue);
  }
  if (connectedComponents.length > 1) {
    diagnostics.push({
      severity: unresolvedParts.size ? 'warning' : 'error',
      code: 'ASSEMBLY_DISCONNECTED',
      message: `全部实际板件仍分成${connectedComponents.length}个组件；只采用已验证的真实关系，未冻结运动件补成连通。`,
    });
  }
  return {
    ...legacy,
    diagnostics,
    connectedComponents,
    unconnectedPartIds,
    mechanicsEdges,
    validMotionJointIds: [...new Set(validMotionJointIds)],
    validGearMeshIds: [...new Set(validGearMeshIds)],
    status: diagnostics.some((d) => d.severity === 'error') ? 'failed' : incomplete ? 'incomplete' : 'passed',
    scope:
      '整套真实Part连通性；加入经过同revision构造报告证明的轴孔/止推/导轨/啮合边，不创建假glue或tab-slot，不改变自由度。复杂装入路径、运动包络和受载物理须另验。',
  };
}
