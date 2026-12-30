import * as THREE from 'three';
import { newId } from '../core/defaults';
import { cloneData as clone } from '../core/clone-data';
import { EditorError, type Part, type Project, type Vec3 } from '../core/types';
import { normalizeProfile, partBounds, partQuaternion } from '../core/geometry';
import { getStockManufacturing } from '../manufacturing/stocks';
import { inspectConnections } from '../manufacturing/connection-inspection';
import {
  createEmptyMechanics,
  requiredMechanicsFeatures,
  getDriveVelocityGainPerSec,
  type MechanicsData,
  type BoardBody,
  type ExternalSpurGear,
  type LocalAxisFrame,
  type GeneratedBoardModule,
} from './model';
import {
  generateBoardMechanismModule,
  type GeneratedBoardModuleGeometry,
  type BoardModuleContext,
  type BoardModuleRecipeInput,
} from './board-modules';
import { generateSpurGear } from './gear-profile';
import {
  geometryDigest,
  stampGeneratedGear,
  assertGearGeneration,
  sameGearOutline,
  stableGenerationJSON,
} from './generation-stamp';
import { sampleSliderCrank } from './kinematics';
import { prepareUnifiedMechanismRuntime as prepareMechanismRuntime } from './unified-runtime';
import { MECHANICS_TOOLS } from './tools-schema';
import {
  g2References,
  g2ReferencedPartIds,
  assertG2EditableEntity,
  reconcileG2PartChanges,
} from './g2-commands';
import { G2_COLLECTIONS, G2_MEMBER_FIELDS } from './g2-model';

type Args = Record<string, any>;
const collection = {
  body: 'bodies',
  shaft: 'shafts',
  gear_mesh: 'meshes',
  motion_joint: 'motionJoints',
  drive: 'drives',
  mechanism: 'mechanisms',
  slider_crank: 'sliderCranks',
} as const;
const idKey = {
  body: 'bodyId',
  shaft: 'shaftId',
  gear_mesh: 'meshId',
  motion_joint: 'motionJointId',
  drive: 'driveId',
  mechanism: 'mechanismId',
  slider_crank: 'sliderCrankId',
} as const;
const label = {
  body: '板件刚体',
  shaft: '板件轴系',
  gear_mesh: '外齿啮合',
  motion_joint: '运动副',
  drive: '输入驱动',
  mechanism: '机构',
  slider_crank: '曲柄滑块',
} as const;
type Kind = keyof typeof collection;
const mechanismMemberFields = [
  'bodyIds',
  'shaftIds',
  'gearIds',
  'meshIds',
  'motionJointIds',
  'driveIds',
  'sliderCrankIds',
  'generatedModuleIds',
  'frameBodyIds',
] as const;
const toolNames = new Set(MECHANICS_TOOLS.map((t) => t.name));
const dataRead = (p: Project) => p.mechanics ?? createEmptyMechanics();
const dataWrite = (p: Project) => (p.mechanics ??= createEmptyMechanics());
const find = <T extends { id: string }>(items: readonly T[], id: string, kind = '机构对象'): T => {
  const item = items.find((i) => i.id === id);
  if (!item) {
    throw new EditorError('NOT_FOUND', `${kind}不存在：${id}`);
  }
  return item;
};
const part = (p: Project, id: string, write = false) => {
  const value = find(p.parts, id, '真实板件');
  if (write && value.locked) {
    throw new EditorError('LOCKED', `板件已锁定：${value.name}`, { partId: id });
  }
  return value;
};
const changed = (p: Project) => {
  if (p.mechanics) {
    p.mechanics.requiredFeatures = requiredMechanicsFeatures(p.mechanics);
  }
  delete p.layout;
};
const code = (p: Project) => {
  let n = 1;
  while (p.parts.some((p) => p.code === `P${String(n).padStart(2, '0')}`)) {
    n++;
  }
  return `P${String(n).padStart(2, '0')}`;
};
const detachedClone = <T>(v: T) => clone(v);
const summaryPart = (p: Part, includeGeometry = false) =>
  includeGeometry
    ? detachedClone(p)
    : {
        id: p.id,
        name: p.name,
        code: p.code,
        thickness: p.thickness,
        stockId: p.stockId ?? null,
        moduleId: p.moduleId,
        materialId: p.materialId,
        position: [...p.position],
        rotation: [...p.rotation],
        locked: p.locked,
        bounds: partBounds(p),
      };
const page = (items: any[], args: Args) => {
  const offset = args.offset ?? 0;
  const limit = args.limit ?? 50;
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 200
  ) {
    throw new EditorError('INVALID_ARGUMENT', '分页 offset/limit 无效');
  }
  return { items: items.slice(offset, offset + limit), total: items.length, offset, limit };
};

function normalizeUnit(v: Vec3, field: string): Vec3 {
  if (!Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite)) {
    throw new EditorError('INVALID_AXIS', `${field} 必须是三个有限数值`);
  }
  const l = Math.hypot(...v);
  if (!(l > 1e-12)) {
    throw new EditorError('INVALID_AXIS', `${field} 不能为零向量`);
  }
  return v.map((n) => n / l) as Vec3;
}
export function normalizeAxisFrame(frame: LocalAxisFrame): LocalAxisFrame {
  if (!frame.originMm.every(Number.isFinite)) {
    throw new EditorError('INVALID_AXIS', '轴局部原点必须有限');
  }
  const axis = new THREE.Vector3(...normalizeUnit(frame.axisUnit, 'axisUnit'));
  const zero = new THREE.Vector3(...normalizeUnit(frame.zeroDirectionUnit, 'zeroDirectionUnit'));
  zero.addScaledVector(axis, -zero.dot(axis));
  if (zero.length() < 1e-8) {
    throw new EditorError('INVALID_AXIS', '角度零方向不能平行于转轴');
  }
  return {
    originMm: clone(frame.originMm),
    axisUnit: axis.toArray() as Vec3,
    zeroDirectionUnit: zero.normalize().toArray() as Vec3,
  };
}

/** Explicit reference fields only: names/notes/geometry never become dependencies or locks. */
export function mechanicsReferences(
  project: Project,
  targetId: string,
): Array<{ collection: string; id: string; field: string }> {
  const m = dataRead(project);
  const refs: Array<{ collection: string; id: string; field: string }> = [];
  const inspect = (name: string, record: any, field: string, value: any) => {
    if (value === targetId || (Array.isArray(value) && value.includes(targetId))) {
      refs.push({ collection: name, id: record.id ?? record.jointId, field });
    }
  };
  for (const b of m.bodies) {
    for (const f of ['partIds', 'referencePartId', 'fixedSourceJointIds']) {
      inspect('bodies', b, f, (b as any)[f]);
    }
  }
  for (const s of m.shafts) {
    for (const f of ['bodyId', 'journalPartIds', 'corePartIds', 'hubPartIds', 'collarPartIds']) {
      inspect('shafts', s, f, (s as any)[f]);
    }
  }
  for (const g of m.gears) {
    for (const f of ['partId', 'shaftId']) {
      inspect('gears', g, f, (g as any)[f]);
    }
  }
  for (const x of m.meshes) {
    for (const f of ['gearAId', 'gearBId']) {
      inspect('meshes', x, f, (x as any)[f]);
    }
  }
  for (const j of m.motionJoints) {
    for (const f of ['bodyAId', 'bodyBId', 'sourceJointIds', 'guidePartIds', 'movingPartIds']) {
      inspect('motionJoints', j, f, (j as any)[f]);
    }
    if (j.type === 'revolute') {
      j.bearingSeats.forEach((s, i) => {
        inspect('motionJoints', j, `bearingSeats.${i}.supportPartId`, s.supportPartId);
        inspect('motionJoints', j, `bearingSeats.${i}.journalPartIds`, s.journalPartIds);
      });
      j.axialStops.forEach((s, i) => {
        inspect('motionJoints', j, `axialStops.${i}.movingPartId`, s.movingPartId);
        inspect('motionJoints', j, `axialStops.${i}.supportPartId`, s.supportPartId);
      });
    }
  }
  for (const d of m.drives) {
    for (const f of ['shaftId', 'jointId']) {
      inspect('drives', d, f, (d as any)[f]);
    }
  }
  for (const s of m.sliderCranks) {
    for (const f of [
      'crankShaftId',
      'rodBodyId',
      'sliderBodyId',
      'crankPinJointId',
      'sliderPinJointId',
      'sliderGuideJointId',
    ]) {
      inspect('sliderCranks', s, f, (s as any)[f]);
    }
  }
  for (const x of m.mechanisms) {
    for (const f of mechanismMemberFields) {
      inspect('mechanisms', x, f, x[f]);
    }
  }
  for (const x of m.generatedModules) {
    inspect('generatedModules', x, 'partIds', x.partIds);
    inspect('generatedModules', x, 'referencePartId', x.referencePartId);
    inspect('generatedModules', x, 'moduleId', x.moduleId);
    inspect('generatedModules', x, 'sourceJointIds', x.sourceJointIds);
    inspect('generatedModules', x, 'recipe.stockId', x.recipe.stockId);
  }
  for (const x of m.migrationWarnings) {
    inspect('migrationWarnings', x, 'jointId', x.jointId);
    inspect('migrationWarnings', x, 'replacementMotionJointId', x.replacementMotionJointId);
  }
  return [...refs, ...g2References(project, targetId)];
}

export function assertMechanicsPartDeletion(project: Project, partId: string): void {
  const refs = mechanicsReferences(project, partId);
  if (refs.length) {
    throw new EditorError('MECHANICS_REFERENCE_IN_USE', '板件仍被机构引用，请先明确解除关系或删除完整依赖', {
      partId,
      references: refs,
    });
  }
}

/** Shared core hook: generic geometry/stock edits cannot silently corrupt recipes or hole indices. */
export async function reconcileMechanicsPartChanges(before: Project, draft: Project): Promise<void> {
  if (!before.mechanics && !draft.mechanics) {
    return;
  }
  const oldParts = new Map(before.parts.map((p) => [p.id, p]));
  for (const body of draft.mechanics?.bodies ?? []) {
    const oldBody = before.mechanics?.bodies.find((b) => b.id === body.id);
    if (!oldBody || body.referencePartId !== oldBody.referencePartId || body.partIds.length < 2) {
      continue;
    }
    const relevant = mechanicsReferences(draft, body.id).filter(
      (ref) => ref.collection === 'shafts' || ref.collection === 'motionJoints',
    );
    if (!relevant.length) {
      continue;
    }
    const oldReference = oldParts.get(body.referencePartId);
    const newReference = draft.parts.find((p) => p.id === body.referencePartId);
    if (!oldReference || !newReference) {
      continue;
    }
    const matrix = (p: Part) =>
      new THREE.Matrix4().compose(
        new THREE.Vector3(...p.position),
        partQuaternion(p),
        new THREE.Vector3(1, 1, 1),
      );
    const oldInverse = matrix(oldReference).invert();
    const nextInverse = matrix(newReference).invert();
    for (const id of body.partIds) {
      const oldMember = oldParts.get(id);
      const nextMember = draft.parts.find((p) => p.id === id);
      if (!oldMember || !nextMember) {
        continue;
      }
      const a = oldInverse.clone().multiply(matrix(oldMember)).elements;
      const b = nextInverse.clone().multiply(matrix(nextMember)).elements;
      if (a.some((n, index) => Math.abs(n - b[index]) > 1e-6)) {
        throw new EditorError(
          'MECHANICS_RIGID_ASSEMBLY_CHANGED',
          '带轴系/运动副的多片刚体需整体变换；不能只移动其中一片而沿用旧固定与局部坐标',
          { bodyId: body.id, partId: id, references: relevant },
        );
      }
    }
  }
  for (const p of draft.parts) {
    const old = oldParts.get(p.id);
    if (!old) {
      continue;
    }
    if (
      stableGenerationJSON({ outline: old.outline, holes: old.holes, thickness: old.thickness }) ===
      stableGenerationJSON({ outline: p.outline, holes: p.holes, thickness: p.thickness })
    ) {
      continue;
    }
    const gear = draft.mechanics?.gears.find((g) => g.partId === p.id);
    if (gear?.generation.attachment === 'parametric') {
      try {
        await assertGearGeneration(p, gear);
      } catch (error) {
        throw new EditorError(
          'PARAMETRIC_PROFILE_EDIT_REQUIRES_DETACH',
          '参数齿轮请使用 gear_update 重建，或先 gear_detach 再编辑真实刀模/板厚',
          { partId: p.id, gearId: gear.id, cause: error instanceof EditorError ? error.code : String(error) },
        );
      }
    }
    for (const module of draft.mechanics?.generatedModules ?? []) {
      if (module.attachment === 'parametric' && module.partIds.includes(p.id)) {
        const stored = module.partGeometryDigests.find((d) => d.partId === p.id)?.geometryDigest;
        if (stored !== (await geometryDigest(p))) {
          throw new EditorError(
            'PARAMETRIC_PROFILE_EDIT_REQUIRES_DETACH',
            '参数板件模组须整体重新生成或解除关联，不能只改一片',
            { partId: p.id, generatedModuleId: module.id },
          );
        }
      }
    }
    if (stableGenerationJSON(old.holes) !== stableGenerationJSON(p.holes)) {
      for (const j of draft.mechanics?.motionJoints ?? []) {
        if (j.type !== 'revolute') {
          continue;
        }
        const oldJoint = before.mechanics?.motionJoints.find((x) => x.id === j.id);
        if (oldJoint?.type !== 'revolute') {
          continue;
        }
        for (const seat of j.bearingSeats.filter((s) => s.supportPartId === p.id)) {
          const oldSeat = oldJoint.bearingSeats.find(
            (s) => s.supportPartId === p.id && s.holeIndex === seat.holeIndex,
          );
          if (
            oldSeat &&
            stableGenerationJSON(oldSeat) === stableGenerationJSON(seat) &&
            stableGenerationJSON(old.holes[oldSeat.holeIndex] ?? null) !==
              stableGenerationJSON(p.holes[seat.holeIndex] ?? null)
          ) {
            throw new EditorError(
              'BEARING_HOLE_CHANGE_REQUIRES_REVIEW',
              '轴承孔被修改、删除或重排，须在同一事务明确更新轴承孔引用与游隙',
              { partId: p.id, motionJointId: j.id, holeIndex: seat.holeIndex },
            );
          }
        }
      }
    }
  }
  await reconcileG2PartChanges(before, draft);
}

function referencedPartIds(project: Project, entity: any): string[] {
  const m = dataRead(project);
  const ids = new Set<string>();
  const add = (values: string[] | undefined) =>
    values?.forEach((id) => {
      if (project.parts.some((p) => p.id === id)) {
        ids.add(id);
      }
    });
  add(entity.partIds);
  add(entity.journalPartIds);
  add(entity.corePartIds);
  add(entity.hubPartIds);
  add(entity.collarPartIds);
  if (entity.partId) {
    add([entity.partId]);
  }
  if (entity.bodyId) {
    add(m.bodies.find((b) => b.id === entity.bodyId)?.partIds);
  }
  for (const field of ['bodyAId', 'bodyBId', 'rodBodyId', 'sliderBodyId']) {
    if (entity[field]) {
      add(m.bodies.find((b) => b.id === entity[field])?.partIds);
    }
  }
  entity.bodyIds?.forEach((id: string) => add(m.bodies.find((b) => b.id === id)?.partIds));
  if (entity.shaftId) {
    add(m.bodies.find((b) => b.id === m.shafts.find((s) => s.id === entity.shaftId)?.bodyId)?.partIds);
  }
  for (const field of ['gearAId', 'gearBId']) {
    if (entity[field]) {
      add([m.gears.find((g) => g.id === entity[field])?.partId].filter(Boolean) as string[]);
    }
  }
  if (m.g2 && G2_MEMBER_FIELDS.some((field) => entity[field]?.length)) {
    for (let index = 0; index < G2_MEMBER_FIELDS.length; index++) {
      for (const id of entity[G2_MEMBER_FIELDS[index]] ?? []) {
        const record = ((m.g2[G2_COLLECTIONS[index]] ?? []) as Array<{ id: string }>).find(
          (item) => item.id === id,
        );
        if (record) {
          add(g2ReferencedPartIds(project, record));
        }
      }
    }
  }
  return [...ids];
}
function editableEntity(p: Project, entity: any) {
  referencedPartIds(p, entity).forEach((id) => part(p, id, true));
}
function validateRefs(p: Project, kind: Kind, entity: any) {
  const m = dataRead(p);
  const partIds = (ids: string[] = []) => ids.forEach((id) => part(p, id));
  if (kind === 'body') {
    if (!entity.partIds.length || !entity.partIds.includes(entity.referencePartId)) {
      throw new EditorError('INVALID_REFERENCE', '刚体基准板件必须属于非空真实成员');
    }
    partIds(entity.partIds);
    for (const id of entity.partIds) {
      if (m.bodies.some((b) => b.id !== entity.id && b.partIds.includes(id))) {
        throw new EditorError('BODY_PART_ALREADY_OWNED', '板件已归属另一刚体', { partId: id });
      }
    }
    for (const id of entity.fixedSourceJointIds) {
      const j = find(p.joints, id, '实体胶接');
      if (j.type !== 'glue' || !entity.partIds.includes(j.partA) || !entity.partIds.includes(j.partB)) {
        throw new EditorError('INVALID_FIXED_EVIDENCE', '刚体固定证据必须是其成员之间的明确胶接', {
          jointId: id,
        });
      }
    }
  } else if (kind === 'shaft') {
    const b = find(m.bodies, entity.bodyId, '轴刚体');
    for (const field of ['journalPartIds', 'corePartIds', 'hubPartIds', 'collarPartIds']) {
      partIds(entity[field]);
      if (entity[field].some((id: string) => !b.partIds.includes(id))) {
        throw new EditorError('INVALID_REFERENCE', '轴系所有实体片件必须属于轴刚体', { field });
      }
    }
  } else if (kind === 'gear_mesh') {
    const a = find(m.gears, entity.gearAId, '齿轮');
    const b = find(m.gears, entity.gearBId, '齿轮');
    if (a.id === b.id || (a.shaftId && a.shaftId === b.shaftId)) {
      throw new EditorError('INVALID_GEAR_MESH', '外啮合须为两个不同转轴上的不同齿轮');
    }
    if (
      Math.abs(a.parameters.moduleMm - b.parameters.moduleMm) > 1e-9 ||
      Math.abs(a.parameters.pressureAngleDeg - b.parameters.pressureAngleDeg) > 1e-9
    ) {
      throw new EditorError('INVALID_GEAR_MESH', '配对齿轮模数和压力角必须相同');
    }
  } else if (kind === 'motion_joint') {
    const a = find(m.bodies, entity.bodyAId, '刚体');
    const b = find(m.bodies, entity.bodyBId, '刚体');
    if (a.id === b.id) {
      throw new EditorError('INVALID_MOTION_JOINT', '运动副不能连接同一刚体');
    }
    if (entity.type === 'fixed') {
      if (!entity.sourceJointIds.length) {
        throw new EditorError('INVALID_FIXED_EVIDENCE', '固定副必须声明真实胶接证据，不能只写 fixed');
      }
      for (const id of entity.sourceJointIds) {
        const j = find(p.joints, id, '胶接');
        if (
          j.type !== 'glue' ||
          !(
            (a.partIds.includes(j.partA) && b.partIds.includes(j.partB)) ||
            (b.partIds.includes(j.partA) && a.partIds.includes(j.partB))
          )
        ) {
          throw new EditorError('INVALID_FIXED_EVIDENCE', '固定副胶接必须真实连接两侧板件刚体');
        }
      }
      const evidence = entity.sourceJointIds.map((id: string) => find(p.joints, id));
      const ids = new Set(evidence.flatMap((j: any) => [j.partA, j.partB]));
      const inspected = inspectConnections({
        ...p,
        parts: p.parts.filter((part) => ids.has(part.id)),
        joints: evidence,
      });
      if (inspected.invalidJoints.length) {
        throw new EditorError('INVALID_FIXED_EVIDENCE', '固定副胶接没有通过真实材料贴合检查', {
          jointIds: inspected.invalidJoints,
          diagnostics: inspected.diagnostics,
        });
      }
    }
    if (entity.type === 'revolute') {
      for (const seat of entity.bearingSeats) {
        const support = part(p, seat.supportPartId);
        if (!support.holes[seat.holeIndex]) {
          throw new EditorError('INVALID_REFERENCE', '轴承必须引用真实孔洞');
        }
        partIds(seat.journalPartIds);
      }
      for (const stop of entity.axialStops) {
        partIds([stop.movingPartId, stop.supportPartId]);
      }
    }
    if (entity.type === 'prismatic') {
      partIds([...entity.guidePartIds, ...entity.movingPartIds]);
    }
  } else if (kind === 'drive') {
    try {
      getDriveVelocityGainPerSec(entity);
    } catch {
      throw new EditorError(
        'INVALID_DRIVE_RESPONSE',
        '驱动响应 velocityGainPerSec 必须为有限正数（s⁻¹），省略时使用40。',
      );
    }
    const s = find(m.shafts, entity.shaftId, '转轴');
    const j = find(m.motionJoints, entity.jointId, '运动副');
    if (j.type !== 'revolute' || ![j.bodyAId, j.bodyBId].includes(s.bodyId)) {
      throw new EditorError('INVALID_DRIVE', '驱动须引用该轴的真实转动副');
    }
  } else if (kind === 'mechanism') {
    const fields: Record<string, any[]> = {
      bodyIds: m.bodies,
      frameBodyIds: m.bodies,
      shaftIds: m.shafts,
      gearIds: m.gears,
      meshIds: m.meshes,
      motionJointIds: m.motionJoints,
      driveIds: m.drives,
      sliderCrankIds: m.sliderCranks,
      generatedModuleIds: m.generatedModules,
    };
    for (const [field, list] of Object.entries(fields)) {
      entity[field].forEach((id: string) => find(list, id, field));
    }
    if (m.g2) {
      for (let index = 0; index < G2_MEMBER_FIELDS.length; index++) {
        for (const id of entity[G2_MEMBER_FIELDS[index]] ?? []) {
          find((m.g2[G2_COLLECTIONS[index]] ?? []) as Array<{ id: string }>, id, G2_MEMBER_FIELDS[index]);
        }
      }
    } else if (G2_MEMBER_FIELDS.some((field) => entity[field]?.length)) {
      throw new EditorError('INVALID_REFERENCE', '机构G2成员不存在，不能用虚拟ID建立关系');
    }
    if (entity.frameBodyIds.some((id: string) => !entity.bodyIds.includes(id))) {
      throw new EditorError('INVALID_REFERENCE', '机架刚体必须在机构成员中');
    }
  } else {
    find(m.shafts, entity.crankShaftId, '曲柄轴');
    find(m.bodies, entity.rodBodyId, '连杆刚体');
    find(m.bodies, entity.sliderBodyId, '滑块刚体');
    for (const id of [entity.crankPinJointId, entity.sliderPinJointId]) {
      if (find(m.motionJoints, id, '销副').type !== 'revolute') {
        throw new EditorError('INVALID_REFERENCE', '曲柄连杆销必须为转动副');
      }
    }
    if (find(m.motionJoints, entity.sliderGuideJointId, '滑轨副').type !== 'prismatic') {
      throw new EditorError('INVALID_REFERENCE', '滑块必须由滑动副约束');
    }
    sampleSliderCrank(entity, 0);
  }
}

function entityDefaults(kind: Kind, args: Args): any {
  const fields = clone(args);
  delete fields.projectId;
  delete fields.expectedRevision;
  const base = { id: newId(kind), name: args.name ?? `新${label[kind]}` };
  if (kind === 'body') {
    return {
      ...base,
      partIds: [],
      referencePartId: args.partIds?.[0],
      role: 'rotor',
      fixedSourceJointIds: [],
      ...fields,
    };
  }
  if (kind === 'shaft') {
    return {
      ...base,
      journalPartIds: [],
      corePartIds: [],
      hubPartIds: [],
      collarPartIds: [],
      initialAngleRad: 0,
      ...fields,
      axis: normalizeAxisFrame(args.axis),
    };
  }
  if (kind === 'gear_mesh') {
    return { ...base, type: 'external', phaseSumRad: 0, ...fields };
  }
  if (kind === 'drive') {
    return { ...base, type: 'revolute-velocity', ...fields };
  }
  if (kind === 'mechanism') {
    return { ...base, ...Object.fromEntries(mechanismMemberFields.map((f) => [f, []])), ...fields };
  }
  if (kind === 'slider_crank') {
    return { ...base, offsetMm: 0, branch: 'positive', ...fields };
  }
  const common = { ...base, anchorAmm: [0, 0, 0], anchorBmm: [0, 0, 0] };
  if (args.type === 'fixed') {
    return { ...common, sourceJointIds: [], ...fields };
  }
  const axes = {
    axisAUnit: normalizeUnit(args.axisAUnit ?? [0, 0, 1], 'axisAUnit'),
    axisBUnit: normalizeUnit(args.axisBUnit ?? [0, 0, 1], 'axisBUnit'),
  };
  if (args.type === 'revolute') {
    return { ...common, limitsRad: null, bearingSeats: [], axialStops: [], ...fields, ...axes };
  }
  if (args.type === 'prismatic') {
    return { ...common, guidePartIds: [], movingPartIds: [], runningClearanceMm: 0.1, ...fields, ...axes };
  }
  throw new EditorError('INVALID_MOTION_JOINT', '仅支持明确 fixed/revolute/prismatic 运动副');
}

export function deleteMechanicsLogic(project: Project, name: string, entityId: string, cascade: boolean) {
  const m = dataWrite(project);
  const pending = new Set([entityId]);
  const deletions = new Set<string>();
  while (pending.size) {
    const id = pending.values().next().value!;
    pending.delete(id);
    if (deletions.has(id)) {
      continue;
    }
    deletions.add(id);
    for (const ref of mechanicsReferences(project, id)) {
      if (ref.id === id || ref.collection === 'mechanisms' || ref.collection === 'migrationWarnings') {
        continue;
      }
      if (!cascade) {
        throw new EditorError('MECHANICS_REFERENCE_IN_USE', '机构对象仍有依赖，默认不会隐式删除', {
          id: entityId,
          references: mechanicsReferences(project, id),
        });
      }
      pending.add(ref.id);
    }
  }
  const memberships = mechanicsReferences(project, entityId).filter((ref) => ref.collection === 'mechanisms');
  if (memberships.length && !cascade) {
    throw new EditorError('MECHANICS_REFERENCE_IN_USE', '机构成员仍被引用，请明确 cascade 清理成员引用', {
      id: entityId,
      references: memberships,
    });
  }
  const names = [
    'bodies',
    'shafts',
    'gears',
    'meshes',
    'motionJoints',
    'drives',
    'sliderCranks',
    'mechanisms',
    'generatedModules',
  ] as const;
  for (const c of names) {
    for (const entity of m[c]) {
      if (deletions.has(entity.id)) {
        editableEntity(project, entity);
      }
    }
  }
  if (m.g2) {
    for (const c of G2_COLLECTIONS) {
      for (const entity of m.g2[c] ?? []) {
        if (deletions.has(entity.id)) {
          assertG2EditableEntity(project, entity);
        }
      }
    }
  }
  for (const c of names) {
    (m[c] as any[]) = (m[c] as any[]).filter((entity) => !deletions.has(entity.id));
  }
  if (m.g2) {
    for (const c of G2_COLLECTIONS) {
      if (m.g2[c]) {
        (m.g2[c] as any[]) = (m.g2[c] as any[]).filter((entity) => !deletions.has(entity.id));
      }
    }
  }
  for (const mechanism of m.mechanisms) {
    for (const field of mechanismMemberFields) {
      mechanism[field] = mechanism[field].filter((id) => !deletions.has(id));
    }
  }
  for (const mechanism of m.mechanisms) {
    for (const field of G2_MEMBER_FIELDS) {
      if (mechanism[field] !== undefined) {
        mechanism[field] = mechanism[field]!.filter((id) => !deletions.has(id));
      }
    }
  }
  for (const warning of m.migrationWarnings) {
    if (warning.replacementMotionJointId && deletions.has(warning.replacementMotionJointId)) {
      warning.replacementMotionJointId = null;
      warning.confirmationSourceDigest = null;
      warning.state = 'unreviewed';
    }
  }
  changed(project);
  return { id: entityId, deleted: true, deletedEntityIds: [...deletions] };
}
const deleteLogic = deleteMechanicsLogic;

type TransformTarget = 'body' | 'mechanism';
function transformScope(project: Project, kind: TransformTarget, id: string) {
  const m = dataRead(project);
  const ids = new Set<string>();
  const target = kind === 'body' ? find(m.bodies, id, '刚体') : find(m.mechanisms, id, '机构');
  if (kind === 'body') {
    (target as BoardBody).partIds.forEach((id) => ids.add(id));
  } else {
    const mechanism = target as MechanicsData['mechanisms'][number];
    for (const bodyId of mechanism.bodyIds) {
      find(m.bodies, bodyId, '机构刚体').partIds.forEach((id) => ids.add(id));
    }
    for (const moduleId of mechanism.generatedModuleIds) {
      find(m.generatedModules, moduleId, '机构构件').partIds.forEach((id) => ids.add(id));
    }
    for (const gearId of mechanism.gearIds) {
      ids.add(find(m.gears, gearId, '机构齿轮').partId);
    }
    if (m.g2) {
      for (const field of ['internalGearIds', 'rackIds', 'camIds'] as const) {
        for (const id of mechanism[field] ?? []) {
          const collection =
            field === 'internalGearIds' ? m.g2.internalGears : field === 'rackIds' ? m.g2.racks : m.g2.cams;
          ids.add(find(collection as Array<{ id: string; partId: string }>, id, 'G2真实板件').partId);
        }
      }
    }
  }
  const parts = [...ids].map((id) => part(project, id));
  const diagnostics: Args[] = [];
  const block = (code: string, message: string, detail: Args) =>
    diagnostics.push({ code, message, ...detail });
  if (!parts.length) {
    block('MECHANICS_TRANSFORM_EMPTY', '所选对象没有实际板件，不能移动虚拟分组', {});
  }
  const touching = (partIds: string[]) => partIds.some((id) => ids.has(id));
  const contained = (partIds: string[]) => partIds.every((id) => ids.has(id));
  if (kind === 'mechanism') {
    const mechanism = target as MechanicsData['mechanisms'][number];
    const requiredBodies = new Set<string>();
    for (const shaftId of mechanism.shaftIds) {
      requiredBodies.add(find(m.shafts, shaftId, '机构轴').bodyId);
    }
    for (const gearId of mechanism.gearIds) {
      const gear = find(m.gears, gearId, '机构齿轮');
      if (gear.shaftId) {
        requiredBodies.add(find(m.shafts, gear.shaftId, '绑定轴').bodyId);
      }
    }
    for (const jointId of mechanism.motionJointIds) {
      const joint = find(m.motionJoints, jointId, '机构运动副');
      requiredBodies.add(joint.bodyAId);
      requiredBodies.add(joint.bodyBId);
    }
    for (const driveId of mechanism.driveIds) {
      const drive = find(m.drives, driveId, '机构驱动');
      const joint = find(m.motionJoints, drive.jointId, '驱动运动副');
      requiredBodies.add(find(m.shafts, drive.shaftId, '驱动轴').bodyId);
      requiredBodies.add(joint.bodyAId);
      requiredBodies.add(joint.bodyBId);
    }
    for (const linkageId of mechanism.sliderCrankIds) {
      const linkage = find(m.sliderCranks, linkageId, '机构曲柄滑块');
      requiredBodies.add(find(m.shafts, linkage.crankShaftId, '曲柄轴').bodyId);
      requiredBodies.add(linkage.rodBodyId);
      requiredBodies.add(linkage.sliderBodyId);
    }
    for (const bodyId of requiredBodies) {
      const body = find(m.bodies, bodyId, '被引用的实际刚体');
      if (!contained(body.partIds)) {
        block(
          'MECHANICS_TRANSFORM_SCOPE_INCOMPLETE',
          '所选机构引用了范围外实际刚体，请补全机构成员；不会偷偷扩展移动范围',
          { bodyId, outsidePartIds: body.partIds.filter((id) => !ids.has(id)) },
        );
      }
    }
  }
  const bodies = m.bodies.filter((body) => touching(body.partIds));
  for (const body of bodies) {
    if (!contained(body.partIds)) {
      block('MECHANICS_TRANSFORM_PARTIAL_BODY', '变换范围只包含另一刚体的部分板件，必须移动全部实体成员', {
        bodyId: body.id,
        outsidePartIds: body.partIds.filter((id) => !ids.has(id)),
      });
    }
  }
  for (const module of m.generatedModules) {
    if (module.attachment === 'parametric' && touching(module.partIds) && !contained(module.partIds)) {
      block(
        'MECHANICS_TRANSFORM_PARTIAL_GENERATED_MODULE',
        '参数构件须整体变换，不能改变其内部放置后沿用原配方接口',
        { generatedModuleId: module.id, outsidePartIds: module.partIds.filter((id) => !ids.has(id)) },
      );
    }
  }
  const sourceJoints = project.joints.filter((j) => ids.has(j.partA) || ids.has(j.partB));
  for (const joint of sourceJoints) {
    if (ids.has(joint.partA) !== ids.has(joint.partB)) {
      block(
        'MECHANICS_TRANSFORM_EXTERNAL_CONNECTION',
        '真实实体连接跨越变换边界，请选择完整机构或先明确解除该连接',
        { jointId: joint.id, outsidePartIds: [joint.partA, joint.partB].filter((id) => !ids.has(id)) },
      );
    }
  }
  const motionJoints = m.motionJoints.filter((joint) => touching(referencedPartIds(project, joint)));
  for (const joint of motionJoints) {
    const references = [...referencedPartIds(project, joint)];
    if (joint.type === 'revolute') {
      references.push(
        ...joint.bearingSeats.flatMap((s) => [s.supportPartId, ...s.journalPartIds]),
        ...joint.axialStops.flatMap((s) => [s.movingPartId, s.supportPartId]),
      );
    }
    if (joint.type === 'prismatic') {
      references.push(...joint.guidePartIds, ...joint.movingPartIds);
    }
    if (!contained(references)) {
      block(
        'MECHANICS_TRANSFORM_EXTERNAL_MOTION_JOINT',
        '运动副的孔座/轴或滑动双方跨越变换范围，请移动完整机构',
        { motionJointId: joint.id, outsidePartIds: [...new Set(references.filter((id) => !ids.has(id)))] },
      );
    }
  }
  const gears = m.gears.filter((g) => ids.has(g.partId));
  for (const mesh of m.meshes) {
    const a = find(m.gears, mesh.gearAId, '啮合齿轮');
    const b = find(m.gears, mesh.gearBId, '啮合齿轮');
    if (ids.has(a.partId) !== ids.has(b.partId)) {
      block('MECHANICS_TRANSFORM_EXTERNAL_GEAR_MESH', '啮合两轮必须共同变换，不能保持关系而只移动其中一轮', {
        meshId: mesh.id,
        outsidePartIds: [a.partId, b.partId].filter((id) => !ids.has(id)),
      });
    }
  }
  for (const linkage of m.sliderCranks) {
    const shaft = find(m.shafts, linkage.crankShaftId, '曲柄轴');
    const members = [shaft.bodyId, linkage.rodBodyId, linkage.sliderBodyId].flatMap(
      (id) => find(m.bodies, id, '曲柄滑块刚体').partIds,
    );
    if (touching(members) && !contained(members)) {
      block('MECHANICS_TRANSFORM_EXTERNAL_LINKAGE', '曲柄、连杆和滑块跨越变换范围，请共同移动完整机构', {
        sliderCrankId: linkage.id,
        outsidePartIds: members.filter((id) => !ids.has(id)),
      });
    }
  }
  if (m.g2) {
    for (const collection of G2_COLLECTIONS) {
      for (const record of m.g2[collection] ?? []) {
        const members = g2ReferencedPartIds(project, record);
        if (touching(members) && !contained(members)) {
          block(
            'MECHANICS_TRANSFORM_EXTERNAL_G2_REFERENCE',
            'G2齿条、内齿啮合或行星构造跨越变换边界，请完整移动实际材料及其绑定',
            {
              g2Collection: collection,
              g2Id: record.id,
              outsidePartIds: members.filter((id) => !ids.has(id)),
            },
          );
        }
      }
    }
  }
  const locked = parts.filter((part) => part.locked).map((part) => part.id);
  if (locked.length) {
    block('LOCKED', '变换范围包含锁定板件，整笔操作拒绝', { partIds: locked });
  }
  return { target, ids, parts, bodies, gears, motionJoints, sourceJoints, diagnostics };
}

/** World rigid increments only, matching module_transform; no scaling or hidden body pose. */
function planMechanicsTransform(project: Project, kind: TransformTarget, args: Args, preview: boolean) {
  const id = args[`${kind}Id`];
  const scope = transformScope(project, kind, id);
  const vector = (value: unknown, field: string): Vec3 => {
    if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite)) {
      throw new EditorError('INVALID_TRANSFORM', `${field} 必须是三个有限数值`);
    }
    return clone(value) as Vec3;
  };
  const translation = vector(args.translation ?? [0, 0, 0], 'translation');
  const rotation = vector(args.rotation ?? [0, 0, 0], 'rotation');
  const deltaQ = partQuaternion({ rotation });
  const rotates = deltaQ.angleTo(new THREE.Quaternion()) > 1e-12;
  if (!preview && !rotates && !translation.some((n) => n !== 0)) {
    throw new EditorError('INVALID_TRANSFORM', '请提供非零世界平移或旋转增量');
  }
  const box = new THREE.Box3();
  const point = new THREE.Vector3();
  for (const p of scope.parts) {
    const q = partQuaternion(p);
    const offset = new THREE.Vector3(...p.position);
    for (const [x, y] of p.outline) {
      for (const z of [-p.thickness / 2, p.thickness / 2]) {
        box.expandByPoint(point.set(x, y, z).applyQuaternion(q).add(offset));
      }
    }
  }
  const pivot = args.pivot
    ? vector(args.pivot, 'pivot')
    : scope.parts.length
      ? (['x', 'y', 'z'].map(
          (key) => box.min[key as 'x' | 'y' | 'z'] / 2 + box.max[key as 'x' | 'y' | 'z'] / 2,
        ) as Vec3)
      : ([0, 0, 0] as Vec3);
  const pivotV = new THREE.Vector3(...pivot);
  const translationV = new THREE.Vector3(...translation);
  const poses = scope.parts.map((p) => {
    const position = new THREE.Vector3(...p.position)
      .sub(pivotV)
      .applyQuaternion(deltaQ)
      .add(pivotV)
      .add(translationV)
      .toArray() as Vec3;
    const e = new THREE.Euler().setFromQuaternion(deltaQ.clone().multiply(partQuaternion(p)), 'XYZ');
    return {
      partId: p.id,
      code: p.code,
      position,
      rotation: [e.x, e.y, e.z].map(THREE.MathUtils.radToDeg) as Vec3,
    };
  });
  for (const pose of poses) {
    if (![...pose.position, ...pose.rotation].every(Number.isFinite)) {
      scope.diagnostics.push({
        code: 'MECHANICS_TRANSFORM_NUMERIC_RANGE',
        message: '所选坐标/增量不能表示为有限真实位姿，请调整模型坐标或变换范围',
        partId: pose.partId,
      });
    }
  }
  const steps = project.steps.filter((step) => step.partIds.some((id) => scope.ids.has(id)));
  const mixedSteps = steps.filter((step) => step.partIds.some((id) => !scope.ids.has(id)));
  if (rotates) {
    for (const step of mixedSteps) {
      scope.diagnostics.push({
        code: 'MECHANICS_TRANSFORM_SHARED_ASSEMBLY_STEP',
        message: '一条装配步骤混合移动范围内外板件，旋转将使共同插入方向失配，请先拆分步骤或扩大范围',
        stepId: step.id,
        outsidePartIds: step.partIds.filter((id) => !scope.ids.has(id)),
      });
    }
  }
  const stepDirections = rotates
    ? steps
        .filter((step) => step.partIds.every((id) => scope.ids.has(id)))
        .map((step) => ({
          stepId: step.id,
          direction: new THREE.Vector3(...step.direction).applyQuaternion(deltaQ).toArray() as Vec3,
        }))
    : [];
  const referencedCameraIds = [
    ...new Set(steps.map((step) => step.cameraId).filter((id): id is string => !!id)),
  ];
  const m = dataRead(project);
  const bodyIds = scope.bodies.map((b) => b.id);
  const result = {
    id,
    model: preview ? 'rigid-world-transform-preview' : 'rigid-world-transform',
    sourceRevision: project.revision,
    [kind]: { id: scope.target.id, name: scope.target.name },
    translation,
    rotation,
    pivot,
    partIds: [...scope.ids],
    changedPartIds: [...scope.ids],
    bodyIds,
    referencePartIds: scope.bodies.map((b) => b.referencePartId),
    shaftIds: m.shafts.filter((s) => bodyIds.includes(s.bodyId)).map((s) => s.id),
    gearIds: scope.gears.map((g) => g.id),
    sourceJointIds: scope.sourceJoints.map((j) => j.id),
    motionJointIds: scope.motionJoints.map((j) => j.id),
    generatedModuleIds: m.generatedModules
      .filter((g) => g.partIds.some((id) => scope.ids.has(id)))
      .map((g) => g.id),
    changedStepIds: stepDirections.map((s) => s.stepId),
    referencedCameraIds,
    ...(referencedCameraIds.length ? { cameraNote: '相关镜头保持原世界位置；变换后请重新取景。' } : {}),
    scope:
      '所有位姿写入真实Part；不改轮廓/板厚/板材/局部轴与锚点，不暗中断开外部关系，也不固定到世界。变换成功不是运动或生产验收通过。',
  };
  return { scope, poses, stepDirections, result };
}

function mutateMechanicsTransform(project: Project, kind: TransformTarget, args: Args): Args {
  const planned = planMechanicsTransform(project, kind, args, false);
  if (planned.scope.diagnostics.length) {
    const issue = planned.scope.diagnostics[0];
    throw new EditorError(issue.code, issue.message, { diagnostics: planned.scope.diagnostics });
  }
  for (const pose of planned.poses) {
    const p = part(project, pose.partId);
    p.position = pose.position;
    p.rotation = pose.rotation;
  }
  for (const update of planned.stepDirections) {
    find(project.steps, update.stepId, '装配步骤').direction = update.direction;
  }
  changed(project);
  return planned.result;
}
function cascadeMaterialReferences(project: Project, ids: string[]): string[] {
  const deleted = new Set<string>();
  for (const id of ids) {
    for (const ref of mechanicsReferences(project, id)) {
      if (ref.collection === 'mechanisms' || ref.collection === 'migrationWarnings') {
        continue;
      }
      const result = deleteLogic(project, ref.collection, ref.id, true);
      result.deletedEntityIds.forEach(deleted.add, deleted);
    }
  }
  return [...deleted];
}

function boardContext(
  project: Project,
  prefix: string,
  recipe: BoardModuleRecipeInput,
  args: Args = {},
): BoardModuleContext {
  const stockId = recipe.stockId ?? null;
  const stock = getStockManufacturing(project, stockId);
  const materialId = args.materialId ?? project.materials[0]?.id;
  find(project.materials, materialId, '材质');
  return {
    prefix,
    stockId,
    materialId,
    thicknessMm: stock.materialThickness,
    minimumBridgeMm: Math.max(stock.minBridge, 1e-7),
    center: clone(args.position ?? [0, 0, 0]),
    rotation: clone(args.rotation ?? [0, 0, 0]),
    moduleId: args.moduleId ?? null,
    chordToleranceMm: (recipe as Args).chordToleranceMm ?? 0.01,
  };
}
function remapBoardInterfaces(
  geometry: GeneratedBoardModuleGeometry,
  partMap: Map<string, string>,
  jointMap: Map<string, string>,
) {
  const remap = (value: any, key = ''): any => {
    if (Array.isArray(value)) {
      return value.map((v) => remap(v, key));
    }
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, remap(v, k)]));
    }
    if (
      typeof value === 'string' &&
      (key.endsWith('PartId') ||
        key.endsWith('PartIds') ||
        key === 'partId' ||
        key === 'partIds' ||
        key === 'referencePartId')
    ) {
      return partMap.get(value) ?? value;
    }
    if (typeof value === 'string' && (key === 'fixedSourceJointIds' || key === 'sourceJointIds')) {
      return jointMap.get(value) ?? value;
    }
    return value;
  };
  return { rigidGroups: remap(geometry.rigidGroups), interfaces: remap(geometry.interfaces) };
}
function boardPlacement(project: Project, module: GeneratedBoardModule) {
  const reference = part(project, module.referencePartId);
  if (module.generatorVersion !== 'board-modules/1') {
    throw new EditorError(
      'GENERATOR_VERSION_UNSUPPORTED',
      '板件构件生成器版本不支持，不能从未知几何推导参数放置',
    );
  }
  const oldContext = boardContext(project, module.id, module.recipe, { materialId: reference.materialId });
  // Reconstruct the old canonical recipe with the ACTUAL stored layer thickness,
  // not a possibly edited stock's new thickness. No hidden placement is persisted.
  oldContext.thicknessMm = reference.thickness;
  oldContext.minimumBridgeMm = 1e-7;
  const canonical = generateBoardMechanismModule(oldContext, module.recipe);
  const index = module.partIds.indexOf(module.referencePartId);
  const canonicalReference = canonical.parts[index];
  if (!canonicalReference || canonical.parts.length !== module.partIds.length) {
    throw new EditorError('GENERATED_PROFILE_MISMATCH', '构件逐片清单与原配方不一致，无法安全保留身份');
  }
  const parent = partQuaternion(reference).multiply(partQuaternion(canonicalReference).invert());
  const offset = new THREE.Vector3(...canonicalReference.position).applyQuaternion(parent);
  const center = new THREE.Vector3(...reference.position).sub(offset).toArray() as Vec3;
  const euler = new THREE.Euler().setFromQuaternion(parent, 'XYZ');
  return {
    canonical,
    position: center,
    rotation: [euler.x, euler.y, euler.z].map(THREE.MathUtils.radToDeg) as Vec3,
    materialId: reference.materialId,
  };
}
function materializeBoard(
  project: Project,
  geometry: GeneratedBoardModuleGeometry,
  moduleId: string | null,
  existing?: { geometry: GeneratedBoardModuleGeometry; record: GeneratedBoardModule },
) {
  const oldPartMap = new Map(
    existing?.geometry.parts.map((p, i) => [p.id, existing.record.partIds[i]]) ?? [],
  );
  const oldJointMap = new Map(
    existing?.geometry.glueJoints.map((j, i) => [j.id, existing.record.sourceJointIds[i]]) ?? [],
  );
  const partMap = new Map(geometry.parts.map((p) => [p.id, oldPartMap.get(p.id) ?? newId('part')]));
  const jointMap = new Map(geometry.glueJoints.map((j) => [j.id, oldJointMap.get(j.id) ?? newId('joint')]));
  const newParts: Part[] = [];
  for (const source of geometry.parts) {
    const oldId = oldPartMap.get(source.id);
    const old = oldId ? part(project, oldId, true) : undefined;
    const physical = {
      ...clone(source),
      id: partMap.get(source.id)!,
      moduleId,
      code: old?.code ?? code(project),
      ...(old
        ? {
            materialId: old.materialId,
            visible: old.visible,
            notes: old.notes,
            ...(old.flipPrint !== undefined ? { flipPrint: old.flipPrint } : {}),
            ...(old.printFeatures ? { printFeatures: clone(old.printFeatures) } : {}),
          }
        : {}),
    };
    if (!old) {
      project.parts.push(physical);
    } else {
      Object.assign(old, physical);
    }
    newParts.push(physical);
  }
  const joints = geometry.glueJoints.map((source) => ({
    ...clone(source),
    id: jointMap.get(source.id)!,
    partA: partMap.get(source.partA)!,
    partB: partMap.get(source.partB)!,
  }));
  for (const joint of joints) {
    const old = project.joints.find((j) => j.id === joint.id);
    if (old) {
      Object.assign(old, joint);
    } else {
      project.joints.push(joint);
    }
  }
  if (moduleId) {
    const group = find(project.modules, moduleId, '模块');
    const all = new Set([...group.partIds, ...newParts.map((p) => p.id)]);
    group.partIds = [...all];
  }
  return { parts: newParts, joints, partMap, jointMap, ...remapBoardInterfaces(geometry, partMap, jointMap) };
}
async function boardDigests(parts: Part[]) {
  return Promise.all(parts.map(async (p) => ({ partId: p.id, geometryDigest: await geometryDigest(p) })));
}

async function mutateBoardModule(project: Project, name: string, args: Args): Promise<Args> {
  const m = dataWrite(project);
  if (name === 'kap_board_mechanism_module_create') {
    const id = newId('generatedModule');
    const moduleId = args.moduleId === undefined ? newId('module') : args.moduleId;
    if (args.moduleId) {
      find(project.modules, args.moduleId, '模块');
    }
    const geometry = generateBoardMechanismModule(
      boardContext(project, id, args.recipe, { ...args, moduleId }),
      args.recipe,
    );
    if (args.moduleId === undefined) {
      project.modules.push({
        id: moduleId,
        name: args.name ?? `板件构件 · ${geometry.recipe.type}`,
        color: '#d3a55e',
        partIds: [],
        notes: '全部实体由现有板件体系制造；分组本身不是固定或轴承证据。',
      });
    }
    const installed = materializeBoard(project, geometry, moduleId);
    const generatedModule: GeneratedBoardModule = {
      id,
      name: args.name ?? `板件构件 · ${geometry.recipe.type}`,
      recipe: geometry.recipe,
      partIds: installed.parts.map((p) => p.id),
      sourceJointIds: installed.joints.map((j) => j.id),
      referencePartId: installed.partMap.get(geometry.referencePartId)!,
      moduleId,
      generatorVersion: geometry.generatorVersion,
      partGeometryDigests: await boardDigests(installed.parts),
      attachment: 'parametric',
    };
    m.generatedModules.push(generatedModule);
    const bodies: BoardBody[] =
      args.createBodies === true
        ? installed.rigidGroups.map((group: any) => ({
            id: newId('body'),
            name: `${generatedModule.name} · ${group.role}`,
            role: group.role,
            partIds: group.partIds,
            referencePartId: group.referencePartId,
            fixedSourceJointIds: group.fixedSourceJointIds,
          }))
        : [];
    m.bodies.push(...bodies);
    changed(project);
    const roleRefs = Object.fromEntries(
      ['frame', 'slider', 'rotor', 'link'].flatMap((role) => {
        const list = bodies.filter((b) => b.role === role);
        return list.length === 1 ? [[`${role}BodyId`, list[0].id]] : [];
      }),
    );
    const journal = installed.interfaces.find((feature: any) => feature.type === 'journal');
    const guide = installed.interfaces.find((feature: any) => feature.type === 'sliding-guide');
    const componentRefs = {
      ...(journal
        ? {
            journalPartIds: journal.journalPartIds,
            corePartIds: journal.corePartIds,
            collarPartIds: journal.collarPartIds,
          }
        : {}),
      supportPartIds: installed.interfaces
        .filter((feature: any) => feature.type === 'bearing-hole')
        .map((feature: any) => feature.partId),
      ...(guide
        ? {
            guidePartIds: guide.guidePartIds,
            movingPartIds: guide.movingPartIds,
            negativeStopPartId: guide.negativeStopPartId,
            positiveStopPartId: guide.positiveStopPartId,
          }
        : {}),
    };
    return {
      id,
      generatedModule: clone(generatedModule),
      partIds: [...generatedModule.partIds],
      jointIds: [...generatedModule.sourceJointIds],
      rigidGroups: installed.rigidGroups,
      interfaces: installed.interfaces,
      metrics: geometry.metrics,
      scope: geometry.scope,
      outputRefs: {
        generatedModuleId: id,
        ...(moduleId ? { moduleId } : {}),
        referencePartId: generatedModule.referencePartId,
        partIds: [...generatedModule.partIds],
        jointIds: [...generatedModule.sourceJointIds],
        bodyIds: bodies.map((b) => b.id),
        ...(bodies.length === 1 ? { bodyId: bodies[0].id } : {}),
        ...roleRefs,
        ...componentRefs,
      },
    };
  }
  const record = find(m.generatedModules, args.generatedModuleId, '板件构件');
  record.partIds.forEach((id) => part(project, id, true));
  if (name.endsWith('_detach')) {
    record.attachment = 'detached';
    changed(project);
    return { id: record.id, generatedModule: clone(record) };
  }
  if (name.endsWith('_delete')) {
    const result = deleteLogic(project, 'generatedModules', record.id, args.cascade === true);
    if (args.deleteParts === true) {
      // Dependants of real Parts/Joints are explicit; logical module deletion alone
      // must never silently erase a user's separately defined motion topology.
      const cascaded =
        args.cascade === true
          ? cascadeMaterialReferences(project, [...record.partIds, ...record.sourceJointIds])
          : [];
      for (const id of record.partIds) {
        assertMechanicsPartDeletion(project, id);
      }
      for (const id of record.sourceJointIds) {
        if (mechanicsReferences(project, id).length) {
          throw new EditorError('MECHANICS_REFERENCE_IN_USE', '构件胶接仍是另一机构的固定证据', {
            jointId: id,
          });
        }
      }
      const ids = new Set(record.partIds);
      project.parts = project.parts.filter((p) => !ids.has(p.id));
      project.joints = project.joints.filter((j) => !ids.has(j.partA) && !ids.has(j.partB));
      project.modules.forEach((mod) => {
        mod.partIds = mod.partIds.filter((id) => !ids.has(id));
      });
      project.steps.forEach((step) => {
        step.partIds = step.partIds.filter((id) => !ids.has(id));
      });
      return {
        ...result,
        deletedEntityIds: [...new Set([...result.deletedEntityIds, ...cascaded])],
        deletedPartIds: [...ids],
      };
    }
    return result;
  }
  const edits = args.changes;
  const rebuild = edits.recipe !== undefined || args.regenerate === true;
  if (!rebuild) {
    if (edits.name !== undefined) {
      record.name = edits.name;
    }
    if (edits.materialId) {
      find(project.materials, edits.materialId, '材质');
      record.partIds.forEach((id) => {
        part(project, id, true).materialId = edits.materialId;
      });
    }
    changed(project);
    return { id: record.id, generatedModule: clone(record) };
  }
  if (record.attachment === 'detached' && args.regenerate !== true) {
    throw new EditorError('GENERATED_MODULE_DETACHED', '手改构件须明确 regenerate=true，避免覆盖用户刀模');
  }
  if (record.attachment === 'parametric' && args.regenerate !== true) {
    for (const stored of record.partGeometryDigests) {
      if ((await geometryDigest(part(project, stored.partId))) !== stored.geometryDigest) {
        throw new EditorError('GENERATED_PROFILE_MISMATCH', '构件材料摘要失配，请明确再生或解除关联');
      }
    }
  }
  const placement = boardPlacement(project, record);
  const recipe = { ...record.recipe, ...(edits.recipe ?? {}) } as BoardModuleRecipeInput;
  if (recipe.type !== record.recipe.type) {
    throw new EditorError('INVALID_BOARD_MODULE', '切换构件类型请创建新构件，不能把旧层身份冒充另一种构造');
  }
  const next = generateBoardMechanismModule(
    boardContext(project, record.id, recipe, {
      ...placement,
      materialId: edits.materialId ?? placement.materialId,
      moduleId: record.moduleId,
    }),
    recipe,
  );
  const oldParts = new Map(placement.canonical.parts.map((p, i) => [p.id, record.partIds[i]]));
  const oldJoints = new Map(placement.canonical.glueJoints.map((j, i) => [j.id, record.sourceJointIds[i]]));
  const removedParts = [...oldParts]
    .filter(([key]) => !next.parts.some((p) => p.id === key))
    .map(([, id]) => id);
  const removedJoints = [...oldJoints]
    .filter(([key]) => !next.glueJoints.some((j) => j.id === key))
    .map(([, id]) => id);
  for (const id of [...removedParts, ...removedJoints]) {
    const refs = mechanicsReferences(project, id).filter(
      (ref) => !(ref.collection === 'generatedModules' && ref.id === record.id),
    );
    if (refs.length) {
      throw new EditorError(
        'MECHANICS_REFERENCE_IN_USE',
        '再生会移除仍被引用的板片/胶接，请先明确解除相关轴系与运动副',
        { id, references: refs },
      );
    }
  }
  const installed = materializeBoard(project, next, record.moduleId, {
    geometry: placement.canonical,
    record,
  });
  const gone = new Set(removedParts);
  project.parts = project.parts.filter((p) => !gone.has(p.id));
  project.joints = project.joints.filter((j) => !removedJoints.includes(j.id));
  project.modules.forEach((mod) => {
    mod.partIds = mod.partIds.filter((id) => !gone.has(id));
  });
  project.steps.forEach((s) => {
    s.partIds = s.partIds.filter((id) => !gone.has(id));
  });
  record.partIds = installed.parts.map((p) => p.id);
  record.sourceJointIds = installed.joints.map((j) => j.id);
  record.referencePartId = installed.partMap.get(next.referencePartId)!;
  record.recipe = next.recipe;
  record.partGeometryDigests = await boardDigests(installed.parts);
  record.attachment = 'parametric';
  if (edits.name !== undefined) {
    record.name = edits.name;
  }
  if (edits.materialId) {
    record.partIds.forEach((id) => {
      part(project, id).materialId = edits.materialId;
    });
  }
  changed(project);
  return {
    id: record.id,
    generatedModule: clone(record),
    changedPartIds: [...record.partIds],
    deletedPartIds: removedParts,
    rigidGroups: installed.rigidGroups,
    interfaces: installed.interfaces,
    metrics: next.metrics,
    scope: next.scope,
  };
}

/** Called only inside the core's awaited cloned-project transaction. Unknown tools return null. */
export async function mutateMechanicsCommand(
  project: Project,
  name: string,
  args: Args,
): Promise<Args | null> {
  if (!toolNames.has(name) || MECHANICS_TOOLS.find((t) => t.name === name)?.annotations?.readOnlyHint) {
    return null;
  }
  if (name === 'kap_body_transform' || name === 'kap_mechanism_transform') {
    return mutateMechanicsTransform(project, name === 'kap_body_transform' ? 'body' : 'mechanism', args);
  }
  if (name.startsWith('kap_board_mechanism_module_')) {
    return mutateBoardModule(project, name, args);
  }
  const m = dataWrite(project);
  if (name === 'kap_gear_create') {
    const generated = generateSpurGear(args.parameters);
    const stockId = args.stockId ?? null;
    const thickness = getStockManufacturing(project, stockId).materialThickness;
    const materialId = args.materialId ?? project.materials[0]?.id;
    find(project.materials, materialId, '材质');
    if (args.shaftId) {
      const s = find(m.shafts, args.shaftId, '转轴');
      editableEntity(project, s);
    }
    if (args.moduleId) {
      find(project.modules, args.moduleId, '模块');
    }
    const p: Part = {
      id: newId('part'),
      name: args.name ?? `${generated.parameters.teeth}齿直齿轮`,
      code: args.code ?? code(project),
      outline: generated.outline,
      holes: generated.holes,
      thickness,
      position: clone(args.position ?? [0, 0, 0]),
      rotation: clone(args.rotation ?? [0, 0, 0]),
      moduleId: args.moduleId ?? null,
      materialId,
      stockId,
      visible: true,
      locked: false,
      notes: '参数化外直齿轮；名义刀模，刀缝仅在生产输出补偿。',
    };
    if (project.parts.some((existing) => existing.code === p.code)) {
      throw new EditorError('DUPLICATE_CODE', '板件编号已存在', { code: p.code });
    }
    const gear: ExternalSpurGear = {
      id: newId('gear'),
      name: p.name,
      type: 'external-spur',
      partId: p.id,
      shaftId: args.shaftId ?? null,
      phaseRad: args.phaseRad ?? 0,
      parameters: generated.parameters,
      generation: await stampGeneratedGear(p, generated.parameters),
    };
    project.parts.push(p);
    if (p.moduleId) {
      find(project.modules, p.moduleId).partIds.push(p.id);
    }
    m.gears.push(gear);
    const boundShaft = gear.shaftId ? find(m.shafts, gear.shaftId) : null;
    if (boundShaft) {
      find(m.bodies, boundShaft.bodyId).partIds.push(p.id);
    } // Explicit binding intent; no glue/fixed evidence is invented.
    changed(project);
    return {
      id: gear.id,
      gear: clone(gear),
      partId: p.id,
      part: summaryPart(p),
      outputRefs: {
        gearId: gear.id,
        partId: p.id,
        ...(boundShaft ? { shaftId: boundShaft.id, bodyId: boundShaft.bodyId } : {}),
      },
    };
  }
  if (name === 'kap_gear_update') {
    const gear = find(m.gears, args.gearId, '齿轮');
    const p = part(project, gear.partId, true);
    const changes = args.changes;
    const geometryChange =
      changes.parameters !== undefined || changes.stockId !== undefined || args.regenerate === true;
    if (geometryChange && gear.generation.attachment === 'detached' && args.regenerate !== true) {
      throw new EditorError('GENERATED_GEAR_DETACHED', '已手改齿轮须明确 regenerate=true 才覆盖实际刀模');
    }
    if (gear.generation.attachment === 'parametric' && args.regenerate !== true) {
      await assertGearGeneration(p, gear);
    }
    if (changes.shaftId) {
      const s = find(m.shafts, changes.shaftId, '转轴');
      const body = find(m.bodies, s.bodyId);
      editableEntity(project, s);
      const owner = m.bodies.find((b) => b.partIds.includes(p.id));
      if (owner && owner.id !== body.id) {
        throw new EditorError(
          'BODY_PART_ALREADY_OWNED',
          '绑定另一根轴前须明确调整旧/新刚体成员与胶接，不能隐式改实体固定',
          { partId: p.id, oldBodyId: owner.id, bodyId: body.id },
        );
      }
      if (!body.partIds.includes(p.id)) {
        body.partIds.push(p.id);
      }
    }
    if (changes.materialId) {
      find(project.materials, changes.materialId, '材质');
    }
    if (geometryChange) {
      const generated = generateSpurGear({ ...gear.parameters, ...(changes.parameters ?? {}) });
      Object.assign(p, normalizeProfile(generated));
      if (changes.stockId !== undefined) {
        p.stockId = changes.stockId;
        p.thickness = getStockManufacturing(project, changes.stockId).materialThickness;
      }
      gear.parameters = generated.parameters;
      gear.generation = await stampGeneratedGear(p, generated.parameters);
    }
    for (const field of ['name', 'shaftId', 'phaseRad']) {
      if (changes[field] !== undefined) {
        (gear as any)[field] = clone(changes[field]);
      }
    }
    for (const field of ['name', 'materialId', 'position', 'rotation']) {
      if (changes[field] !== undefined) {
        (p as any)[field] = clone(changes[field]);
      }
    }
    changed(project);
    return { id: gear.id, gear: clone(gear), partId: p.id, part: summaryPart(p), changedPartIds: [p.id] };
  }
  if (name === 'kap_gear_detach') {
    const g = find(m.gears, args.gearId, '齿轮');
    part(project, g.partId, true);
    g.generation.attachment = 'detached';
    changed(project);
    return { id: g.id, gear: clone(g) };
  }
  if (name === 'kap_gear_delete') {
    const g = find(m.gears, args.gearId, '齿轮');
    part(project, g.partId, true);
    const result = deleteLogic(project, 'gears', g.id, args.cascade === true);
    if (args.deleteParts === true) {
      const cascaded = args.cascade === true ? cascadeMaterialReferences(project, [g.partId]) : [];
      assertMechanicsPartDeletion(project, g.partId);
      const relatedJoints = project.joints.filter((j) => j.partA === g.partId || j.partB === g.partId);
      for (const j of relatedJoints) {
        if (mechanicsReferences(project, j.id).length) {
          throw new EditorError('MECHANICS_REFERENCE_IN_USE', '删板件会破坏其他机构的固定证据', {
            jointId: j.id,
          });
        }
      }
      project.parts = project.parts.filter((p) => p.id !== g.partId);
      project.modules.forEach((mod) => {
        mod.partIds = mod.partIds.filter((id) => id !== g.partId);
      });
      project.joints = project.joints.filter((j) => j.partA !== g.partId && j.partB !== g.partId);
      project.steps.forEach((s) => {
        s.partIds = s.partIds.filter((id) => id !== g.partId);
      });
      return {
        ...result,
        deletedEntityIds: [...new Set([...result.deletedEntityIds, ...cascaded])],
        deletedPartIds: [g.partId],
      };
    }
    return result;
  }
  const match =
    /^kap_(body|shaft|gear_mesh|motion_joint|drive|mechanism|slider_crank)_(create|update|delete)$/.exec(
      name,
    );
  if (!match) {
    return null;
  }
  const kind = match[1] as Kind;
  const verb = match[2];
  const list = m[collection[kind]] as any[];
  if (verb === 'create') {
    const entity = entityDefaults(kind, args);
    if (kind === 'gear_mesh' && args.phaseSumRad === undefined) {
      const a = find(m.gears, entity.gearAId);
      const b = find(m.gears, entity.gearBId);
      entity.phaseSumRad =
        a.parameters.teeth * ((m.shafts.find((s) => s.id === a.shaftId)?.initialAngleRad ?? 0) + a.phaseRad) +
        b.parameters.teeth * ((m.shafts.find((s) => s.id === b.shaftId)?.initialAngleRad ?? 0) + b.phaseRad);
    }
    validateRefs(project, kind, entity);
    editableEntity(project, entity);
    list.push(entity);
    changed(project);
    return {
      id: entity.id,
      [kind]: clone(entity),
      outputRefs: {
        [idKey[kind]]: entity.id,
        ...(kind === 'body' ? { partIds: [...entity.partIds] } : {}),
        ...(kind === 'shaft' ? { bodyId: entity.bodyId } : {}),
      },
    };
  }
  const entity = find(list, args[idKey[kind]], label[kind]);
  editableEntity(project, entity);
  if (verb === 'delete') {
    return deleteLogic(project, collection[kind], entity.id, args.cascade === true);
  }
  const updated = { ...clone(entity), ...clone(args.changes) };
  if (kind === 'body' && updated.referencePartId !== entity.referencePartId) {
    const refs = mechanicsReferences(project, entity.id).filter(
      (ref) => ref.collection === 'shafts' || ref.collection === 'motionJoints',
    );
    if (refs.length) {
      throw new EditorError(
        'MECHANICS_REFERENCE_FRAME_IN_USE',
        '更换刚体基准片须明确重建轴和运动副局部坐标；不能保持旧数值套入新基准',
        { bodyId: entity.id, references: refs },
      );
    }
  }
  if (kind === 'shaft' && args.changes.axis) {
    updated.axis = normalizeAxisFrame(updated.axis);
  }
  if (kind === 'motion_joint') {
    if (updated.type !== entity.type) {
      throw new EditorError(
        'INVALID_MOTION_JOINT',
        '切换自由度请创建新的明确运动副，不能保留另一类型的旧字段',
      );
    }
    for (const f of ['axisAUnit', 'axisBUnit']) {
      if (updated[f]) {
        updated[f] = normalizeUnit(updated[f], f);
      }
    }
  }
  validateRefs(project, kind, updated);
  editableEntity(project, updated);
  Object.assign(entity, updated);
  changed(project);
  return { id: entity.id, [kind]: clone(entity) };
}

export async function readMechanicsCommand(project: Project, name: string, args: Args): Promise<Args | null> {
  if (!toolNames.has(name) || !MECHANICS_TOOLS.find((t) => t.name === name)?.annotations?.readOnlyHint) {
    return null;
  }
  if (name === 'kap_body_transform_preview' || name === 'kap_mechanism_transform_preview') {
    const planned = planMechanicsTransform(
      project,
      name === 'kap_body_transform_preview' ? 'body' : 'mechanism',
      args,
      true,
    );
    return {
      ...planned.result,
      transformPossible: planned.scope.diagnostics.length === 0,
      diagnostics: planned.scope.diagnostics,
      proposedPartPoses: planned.scope.diagnostics.some((d) => d.code === 'MECHANICS_TRANSFORM_NUMERIC_RANGE')
        ? []
        : planned.poses,
      proposedStepDirections: planned.stepDirections,
    };
  }
  const m = dataRead(project);
  if (name === 'kap_board_mechanism_module_preview') {
    const generated = generateBoardMechanismModule(
      boardContext(project, 'preview', args.recipe, args),
      args.recipe,
    );
    return {
      recipe: generated.recipe,
      generatorVersion: generated.generatorVersion,
      partCount: generated.parts.length,
      jointCount: generated.glueJoints.length,
      parts: generated.parts.map((p) => summaryPart(p, args.includeGeometry === true)),
      rigidGroups: clone(generated.rigidGroups),
      interfaces: clone(generated.interfaces),
      metrics: generated.metrics,
      scope: `${generated.scope} 当前仅为只读预览，返回的preview IDs没有加入工程。`,
    };
  }
  if (name === 'kap_board_mechanism_module_get' || name === 'kap_board_mechanism_module_list') {
    const decorate = (record: GeneratedBoardModule) => ({
      ...clone(record),
      parts: record.partIds.map((id) => summaryPart(part(project, id), args.includeGeometry === true)),
    });
    if (name.endsWith('_list')) {
      const p = page(m.generatedModules, args);
      return { generatedModules: p.items.map(decorate), total: p.total, offset: p.offset, limit: p.limit };
    }
    const record = find(m.generatedModules, args.generatedModuleId, '板件构件');
    const result: Args = { id: record.id, generatedModule: decorate(record), generationDiagnostics: [] };
    if (record.attachment === 'detached') {
      result.association = 'detached';
      result.generationDiagnostics.push({
        code: 'GENERATED_MODULE_DETACHED',
        message: '仅保留来源配方，当前材料已允许手改；不将来源接口视为已验证连接。',
      });
      return result;
    }
    try {
      const placement = boardPlacement(project, record);
      const generated = generateBoardMechanismModule(
        boardContext(project, record.id, record.recipe, { ...placement, moduleId: record.moduleId }),
        record.recipe,
      );
      const partMap = new Map(generated.parts.map((p, i) => [p.id, record.partIds[i]]));
      const jointMap = new Map(generated.glueJoints.map((j, i) => [j.id, record.sourceJointIds[i]]));
      const mismatch = [];
      for (let i = 0; i < generated.parts.length; i++) {
        const actual = part(project, record.partIds[i]);
        const stored = record.partGeometryDigests.find((d) => d.partId === actual.id);
        const expected = generated.parts[i];
        const poseMismatch =
          actual.position.some((value, axis) => Math.abs(value - expected.position[axis]) > 1e-6) ||
          partQuaternion(actual).angleTo(partQuaternion(expected)) > 1e-6;
        if (
          !stored ||
          stored.geometryDigest !== (await geometryDigest(actual)) ||
          !sameGearOutline(actual, expected) ||
          Math.abs(actual.thickness - expected.thickness) > 1e-9 ||
          poseMismatch
        ) {
          mismatch.push(actual.id);
        }
      }
      if (mismatch.length) {
        result.association = 'mismatch';
        result.generationDiagnostics.push({
          code: 'GENERATED_PROFILE_MISMATCH',
          partIds: mismatch,
          message: '板件材料与生成配方/摘要不一致，须明确再生或解除。',
        });
      } else {
        result.association = 'recipe-and-geometry-verified';
        Object.assign(result, remapBoardInterfaces(generated, partMap, jointMap), {
          metrics: generated.metrics,
          scope: generated.scope,
        });
      }
    } catch (error) {
      result.association = 'mismatch';
      result.generationDiagnostics.push({
        code: error instanceof EditorError ? error.code : 'GENERATION_CHECK_ERROR',
        message: error instanceof Error ? error.message : String(error),
      });
    }
    return result;
  }
  if (name === 'kap_gear_preview') {
    const generated = generateSpurGear(args.parameters);
    return {
      model: 'nominal-manufacturing-profile',
      parameters: generated.parameters,
      metrics: generated.metrics,
      diagnostics: generated.diagnostics,
      thicknessMm: getStockManufacturing(project, args.stockId).materialThickness,
      generatorVersion: generated.generatorVersion,
      ...(args.includeGeometry === true ? { outline: generated.outline, holes: generated.holes } : {}),
    };
  }
  if (name === 'kap_gear_list' || name === 'kap_gear_get') {
    const decorate = (g: ExternalSpurGear) => ({
      ...clone(g),
      part: summaryPart(part(project, g.partId), args.includeGeometry === true),
      association: g.generation.attachment === 'detached' ? 'detached' : 'not-revalidated-in-list',
    });
    if (name === 'kap_gear_get') {
      const g = find(m.gears, args.gearId, '齿轮');
      const result = decorate(g);
      const diagnostics: Args[] = [];
      if (g.generation.attachment === 'parametric') {
        try {
          await assertGearGeneration(part(project, g.partId), g);
          result.association = 'recipe-and-geometry-verified';
        } catch (error) {
          result.association = 'mismatch';
          diagnostics.push({
            code: error instanceof EditorError ? error.code : 'GENERATION_CHECK_ERROR',
            message: error instanceof Error ? error.message : String(error),
          });
        }
      } else {
        diagnostics.push({
          code: 'GENERATED_GEAR_DETACHED',
          message: '已解除参数关联，可编辑或明确重新生成；不作为已验证参数齿轮运行。',
        });
      }
      (result as Args).generationDiagnostics = diagnostics;
      return { id: g.id, gear: result };
    }
    const p = page(m.gears, args);
    return { gears: p.items.map(decorate), total: p.total, offset: p.offset, limit: p.limit };
  }
  if (name === 'kap_mechanism_query_graph' || name === 'kap_mechanism_sample') {
    const mechanism = find(m.mechanisms, args.mechanismId, '机构');
    const bodies = mechanism.bodyIds.map((id) => find(m.bodies, id));
    const shafts = mechanism.shaftIds.map((id) => find(m.shafts, id));
    const gears = mechanism.gearIds.map((id) => find(m.gears, id));
    const meshes = mechanism.meshIds.map((id) => find(m.meshes, id));
    const drives = mechanism.driveIds.map((id) => find(m.drives, id));
    if (name === 'kap_mechanism_query_graph') {
      return {
        id: mechanism.id,
        mechanism: clone(mechanism),
        model: 'declared-board-constraint-graph',
        bodies: clone(bodies),
        shafts: clone(shafts),
        gears: clone(gears),
        meshes: clone(meshes),
        motionJoints: mechanism.motionJointIds.map((id) => clone(find(m.motionJoints, id))),
        drives: clone(drives),
        ...(m.g2 && G2_MEMBER_FIELDS.some((field) => mechanism[field]?.length)
          ? {
              g2: {
                schemaVersion: m.g2.schemaVersion,
                ...Object.fromEntries(
                  G2_COLLECTIONS.map((collection, index) => [
                    collection,
                    (mechanism[G2_MEMBER_FIELDS[index]] ?? []).map((id) =>
                      clone(find((m.g2![collection] ?? []) as Array<{ id: string }>, id, '机构G2成员')),
                    ),
                  ]),
                ),
              },
            }
          : {}),
        draftIssues: [
          ...gears
            .filter((g) => !g.shaftId && !m.g2?.fixedGearBindings.some((binding) => binding.gearId === g.id))
            .map((g) => ({ code: 'DRAFT_GEAR_UNBOUND', gearId: g.id })),
          ...(!drives.length ? [{ code: 'DRAFT_NO_DRIVE' }] : []),
        ],
      };
    }
    if (args.inputAngleRad !== undefined && args.inputAngleDeltaRad !== undefined) {
      throw new EditorError(
        'INVALID_ARGUMENT',
        'inputAngleRad 与 inputAngleDeltaRad 是同义角增量，请只选一个',
      );
    }
    const runtime = await prepareMechanismRuntime(project, mechanism.id);
    const delta = args.inputAngleDeltaRad ?? args.inputAngleRad;
    const sample =
      delta !== undefined
        ? runtime.sampleAtInputAngle(delta, undefined, args.timeSec ?? 0)
        : runtime.sample(args.timeSec ?? 0);
    let poses: Args[] | undefined;
    if (args.partIds) {
      if (!args.partIds.length || new Set(args.partIds).size !== args.partIds.length) {
        throw new EditorError('INVALID_ARGUMENT', '位姿请求partIds不能空或重复');
      }
      poses = args.partIds.map((id: string) => {
        const pose = sample.poses.get(id);
        if (!pose) {
          throw new EditorError('INVALID_REFERENCE', '位姿请求包含选定机构以外板件', { partId: id });
        }
        return { partId: id, ...clone(pose) };
      });
    }
    return {
      id: mechanism.id,
      model: sample.model,
      timeSec: sample.timeSec,
      inputAngleDeltaRad: sample.inputAngleDeltaRad,
      shafts: clone(sample.shafts),
      gears: clone(sample.gears),
      sliderCranks: clone(sample.sliderCranks),
      ...(poses ? { poses } : {}),
      fullPoseRepeatInputTurns: sample.fullPoseRepeatInputTurns,
      ...(sample.driveCycleInputTurns ? { driveCycleInputTurns: sample.driveCycleInputTurns } : {}),
      ...(sample.inputWorkingRangeRad ? { inputWorkingRangeRad: sample.inputWorkingRangeRad } : {}),
      ...(sample.members ? { members: clone(sample.members) } : {}),
      ...(sample.rack ? { rack: clone(sample.rack) } : {}),
      ...(sample.camFollower ? { camFollower: clone(sample.camFollower) } : {}),
      ...(sample.boundaryInputs ? { boundaryInputs: clone(sample.boundaryInputs) } : {}),
      assumptions: sample.assumptions,
    };
  }
  const match = /^kap_(body|shaft|gear_mesh|motion_joint|drive|mechanism|slider_crank)_(get|list)$/.exec(
    name,
  );
  if (!match) {
    return null;
  }
  const kind = match[1] as Kind;
  const list = m[collection[kind]] as any[];
  const decorate = (entity: any) => ({
    ...clone(entity),
    ...(args.includeGeometry === true
      ? { parts: referencedPartIds(project, entity).map((id) => summaryPart(part(project, id), true)) }
      : {}),
  });
  if (match[2] === 'get') {
    const entity = find(list, args[idKey[kind]], label[kind]);
    return { id: entity.id, [kind]: decorate(entity) };
  }
  const p = page(list, args);
  return { [collection[kind]]: p.items.map(decorate), total: p.total, offset: p.offset, limit: p.limit };
}
