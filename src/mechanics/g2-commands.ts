import * as THREE from 'three';
import { newId } from '../core/defaults';
import { cloneData as clone } from '../core/clone-data';
import { EditorError, type Part, type Project } from '../core/types';
import { partBounds, partQuaternion } from '../core/geometry';
import { getStockManufacturing } from '../manufacturing/stocks';
import { createEmptyMechanics, requiredMechanicsFeatures, type GenerationStamp } from './model';
import {
  createEmptyMechanicsG2,
  G2_COLLECTIONS,
  G2_MEMBER_FIELDS,
  type InternalGearRecord,
  type RackRecord,
  type CamRecord,
} from './g2-model';
import { generateInternalSpurGear } from './internal-gear-profile';
import { generateRackProfile } from './rack-profile';
import { generateInlineRollerCam } from './cam-profile';
import { geometryDigest, recipeDigest, sameGearOutline, stableGenerationJSON } from './generation-stamp';
import { validateMechanicsG2References } from './validation';
import { G2_TOOLS } from './g2-tools-schema';

type Args = Record<string, any>;
export type G2ProfileRecord = InternalGearRecord | RackRecord | CamRecord;
const kinds = {
  internal_gear: {
    collection: 'internalGears',
    key: 'internalGearId',
    type: 'internal-spur',
    label: '内齿圈',
  },
  rack: { collection: 'racks', key: 'rackId', type: 'rack', label: '齿条' },
  cam: { collection: 'cams', key: 'camId', type: 'inline-roller-cam', label: '凸轮' },
  fixed_gear_binding: {
    collection: 'fixedGearBindings',
    key: 'fixedGearBindingId',
    type: 'fixed-external-gear',
    label: '固定外轮绑定',
  },
  internal_mesh: { collection: 'internalMeshes', key: 'internalMeshId', type: 'internal', label: '内啮合' },
  rack_mesh: { collection: 'rackMeshes', key: 'rackMeshId', type: 'rack-pinion', label: '齿条啮合' },
  planetary: { collection: 'planetaries', key: 'planetaryId', type: 'standard-planetary', label: '行星组' },
  cam_follower: {
    collection: 'camFollowers',
    key: 'camFollowerId',
    type: 'inline-roller-follower',
    label: '凸轮滚轮从动机构',
  },
  four_bar: { collection: 'fourBars', key: 'fourBarId', type: 'four-bar', label: '四杆机构' },
} as const;
type Kind = keyof typeof kinds;
const toolNames = new Map(G2_TOOLS.map((tool) => [tool.name, tool]));
const readData = (project: Project) => project.mechanics?.g2 ?? createEmptyMechanicsG2();
const writeData = (project: Project) =>
  ((project.mechanics ??= createEmptyMechanics()).g2 ??= createEmptyMechanicsG2());
const find = <T extends { id: string }>(items: readonly T[], id: string, label = 'G2对象'): T => {
  const value = items.find((item) => item.id === id);
  if (!value) {
    throw new EditorError('NOT_FOUND', `${label}不存在：${id}`);
  }
  return value;
};
const actualPart = (project: Project, id: string, editable = false) => {
  const value = find(project.parts, id, '真实板件');
  if (editable && value.locked) {
    throw new EditorError('LOCKED', `板件已锁定：${value.name}`, { partId: id });
  }
  return value;
};
const summary = (part: Part, geometry = false) =>
  geometry
    ? clone(part)
    : {
        id: part.id,
        name: part.name,
        code: part.code,
        thickness: part.thickness,
        stockId: part.stockId ?? null,
        materialId: part.materialId,
        moduleId: part.moduleId,
        position: clone(part.position),
        rotation: clone(part.rotation),
        locked: part.locked,
        bounds: partBounds(part),
      };
const changed = (project: Project) => {
  if (project.mechanics) {
    project.mechanics.requiredFeatures = requiredMechanicsFeatures(project.mechanics);
  }
  delete project.layout;
};
const nextCode = (project: Project) => {
  let n = 1;
  while (project.parts.some((part) => part.code === `P${String(n).padStart(2, '0')}`)) {
    n++;
  }
  return `P${String(n).padStart(2, '0')}`;
};

/** Explicit references, including nested real carrier-hole/bearing evidence.
 * No names, recipe numbers or generated preview IDs become dependencies. */
export function g2References(
  project: Project,
  targetId: string,
): Array<{ collection: string; id: string; field: string }> {
  const data = project.mechanics?.g2;
  const result: Array<{ collection: string; id: string; field: string }> = [];
  const inspect = (collection: string, record: { id: string }, field: string, value: unknown) => {
    if (value === targetId || (Array.isArray(value) && value.includes(targetId))) {
      result.push({ collection, id: record.id, field });
    }
  };
  if (data) {
    for (const collection of G2_COLLECTIONS) {
      for (const record of data[collection] ?? []) {
        for (const field of referenceFields(collection)) {
          inspect(`g2.${collection}`, record, field, (record as any)[field]);
        }
        if ('planets' in record) {
          record.planets.forEach((planet, index) => {
            for (const field of ['gearId', 'shaftId', 'carrierJointId', 'carrierSupportPartId']) {
              inspect(`g2.${collection}`, record, `planets.${index}.${field}`, (planet as any)[field]);
            }
          });
        }
        if ('closure' in record && record.closure.type === 'closed-track') {
          inspect(`g2.${collection}`, record, 'closure.trackBodyId', record.closure.trackBodyId);
          inspect(`g2.${collection}`, record, 'closure.trackPartIds', record.closure.trackPartIds);
          record.closure.slots.forEach((slot, index) =>
            inspect(`g2.${collection}`, record, `closure.slots.${index}.partId`, slot.partId),
          );
        }
      }
    }
  }
  for (const mechanism of project.mechanics?.mechanisms ?? []) {
    for (const field of G2_MEMBER_FIELDS) {
      inspect('mechanisms', mechanism, field, mechanism[field]);
    }
  }
  return result;
}
function referenceFields(collection: string): string[] {
  const fields: Record<string, string[]> = {
    internalGears: ['partId', 'stockId', 'shaftId', 'fixedBodyId'],
    racks: ['partId', 'stockId', 'bodyId', 'prismaticJointId'],
    cams: ['partId', 'stockId', 'shaftId', 'fixedBodyId'],
    fixedGearBindings: ['gearId', 'fixedBodyId'],
    internalMeshes: ['pinionGearId', 'internalGearId'],
    rackMeshes: ['pinionGearId', 'rackId'],
    planetaries: ['sunGearId', 'ringGearId', 'carrierBodyId', 'carrierShaftId', 'carrierAxisJointId'],
    camFollowers: [
      'camId',
      'followerBodyId',
      'guideJointId',
      'rollerBodyId',
      'rollerPartIds',
      'rollerShaftId',
      'rollerJointId',
    ],
    fourBars: [
      'frameBodyId',
      'inputShaftId',
      'couplerBodyId',
      'outputShaftId',
      'inputFrameJointId',
      'inputCouplerJointId',
      'couplerOutputJointId',
      'outputFrameJointId',
    ],
  };
  return fields[collection] ?? [];
}
export function assertG2PartDeletion(project: Project, partId: string): void {
  const references = g2References(project, partId);
  if (references.length) {
    throw new EditorError('MECHANICS_REFERENCE_IN_USE', '板件仍被G2机构引用，请先解除真实依赖', {
      partId,
      references,
    });
  }
}

/** Material scope for locks/transforms/deletion, following explicit downstream
 * dependencies across G1 and G2, never inferring rigidity from membership. */
export function g2ReferencedPartIds(project: Project, entity: any): string[] {
  const m = project.mechanics;
  const data = m?.g2;
  const parts = new Set(project.parts.map((part) => part.id));
  const result = new Set<string>();
  const visited = new Set<string>();
  const all = [
    ...(m ? [...m.bodies, ...m.shafts, ...m.gears, ...m.motionJoints, ...m.drives] : []),
    ...(data ? G2_COLLECTIONS.flatMap((key) => (data[key] ?? []) as Array<{ id: string }>) : []),
    ...project.joints,
  ];
  const byId = new Map(all.map((record) => [record.id, record]));
  const visitId = (id: string | null | undefined) => {
    if (!id || visited.has(id)) {
      return;
    }
    visited.add(id);
    if (parts.has(id)) {
      result.add(id);
    } else {
      const item = byId.get(id);
      if (item) {
        visit(item);
      }
    }
  };
  const visit = (record: any) => {
    const fields = [
      'partId',
      'referencePartId',
      'bodyId',
      'fixedBodyId',
      'bodyAId',
      'bodyBId',
      'shaftId',
      'gearId',
      'pinionGearId',
      'internalGearId',
      'rackId',
      'sunGearId',
      'ringGearId',
      'carrierBodyId',
      'carrierShaftId',
      'carrierAxisJointId',
      'prismaticJointId',
      'jointId',
      'partA',
      'partB',
    ];
    fields.push(
      'camId',
      'followerBodyId',
      'guideJointId',
      'rollerBodyId',
      'rollerShaftId',
      'rollerJointId',
      'frameBodyId',
      'inputShaftId',
      'couplerBodyId',
      'outputShaftId',
      'inputFrameJointId',
      'inputCouplerJointId',
      'couplerOutputJointId',
      'outputFrameJointId',
    );
    for (const field of fields) {
      visitId(record[field]);
    }
    for (const field of [
      'partIds',
      'journalPartIds',
      'corePartIds',
      'hubPartIds',
      'collarPartIds',
      'guidePartIds',
      'movingPartIds',
      'sourceJointIds',
      'rollerPartIds',
    ]) {
      (record[field] ?? []).forEach(visitId);
    }
    for (const seat of record.bearingSeats ?? []) {
      visitId(seat.supportPartId);
      seat.journalPartIds.forEach(visitId);
    }
    for (const stop of record.axialStops ?? []) {
      visitId(stop.movingPartId);
      visitId(stop.supportPartId);
    }
    for (const planet of record.planets ?? []) {
      for (const field of ['gearId', 'shaftId', 'carrierJointId', 'carrierSupportPartId']) {
        visitId(planet[field]);
      }
    }
    if (record.closure?.type === 'closed-track') {
      visitId(record.closure.trackBodyId);
      record.closure.trackPartIds.forEach(visitId);
      record.closure.slots.forEach((slot: { partId: string }) => visitId(slot.partId));
    }
  };
  visit(entity);
  return [...result];
}
export function assertG2EditableEntity(project: Project, entity: any): void {
  g2ReferencedPartIds(project, entity).forEach((id) => actualPart(project, id, true));
}

function generate(type: G2ProfileRecord['type'], parameters: any) {
  if (type === 'internal-spur') {
    return generateInternalSpurGear(parameters);
  }
  if (type === 'rack') {
    return generateRackProfile(parameters);
  }
  return generateInlineRollerCam(parameters);
}
function stockParameters(project: Project, stockId: string | null, parameters: Args): Args {
  const stock = getStockManufacturing(project, stockId);
  if (
    (parameters.minimumBridgeMm !== undefined && parameters.minimumBridgeMm < stock.minBridge) ||
    (parameters.minimumFeatureMm !== undefined && parameters.minimumFeatureMm < stock.minFeature)
  ) {
    throw new EditorError('G2_STOCK_THRESHOLD_MISMATCH', '生成参数不能低于实际板材的最小桥宽/特征要求', {
      stockId,
      minimumBridgeMm: stock.minBridge,
      minimumFeatureMm: stock.minFeature,
    });
  }
  return {
    ...parameters,
    minimumBridgeMm: parameters.minimumBridgeMm ?? Math.max(stock.minBridge, 1e-7),
    ...('baseRadiusMm' in parameters
      ? {}
      : { minimumFeatureMm: parameters.minimumFeatureMm ?? Math.max(stock.minFeature, 1e-7) }),
  };
}
async function stamp(
  part: Part,
  record: Pick<G2ProfileRecord, 'type' | 'parameters'>,
): Promise<GenerationStamp> {
  const generated = generate(record.type, record.parameters);
  if (!sameGearOutline(part, generated)) {
    throw new EditorError('GENERATED_PROFILE_MISMATCH', 'G2真实板件与生成配方名义刀模不一致', {
      partId: part.id,
    });
  }
  return {
    generatorVersion: generated.generatorVersion,
    geometryDigest: await geometryDigest(part),
    recipeDigest: await recipeDigest(record.type, generated.parameters, generated.generatorVersion),
    attachment: 'parametric',
  };
}
/** Shared asynchronous recipe/actual material gate used by UI, MCP and runtime. */
export async function assertG2Generation(project: Project, record: G2ProfileRecord): Promise<void> {
  const part = actualPart(project, record.partId);
  const stock = getStockManufacturing(project, record.stockId);
  if (record.generation.attachment !== 'parametric') {
    throw new EditorError('GENERATED_G2_DETACHED', 'G2板件已解除参数关联，旧配方不能作为运行或生产证据', {
      id: record.id,
      partId: part.id,
    });
  }
  if (
    (part.stockId ?? null) !== record.stockId ||
    Math.abs(part.thickness - stock.materialThickness) > 1e-9
  ) {
    throw new EditorError('G2_STOCK_MISMATCH', '实际板材/板厚与G2配方绑定不一致，请再生或解除关联', {
      id: record.id,
      partId: part.id,
    });
  }
  stockParameters(project, record.stockId, record.parameters);
  const generated = generate(record.type, record.parameters);
  if (generated.generatorVersion !== record.generation.generatorVersion) {
    throw new EditorError('GENERATOR_VERSION_UNSUPPORTED', 'G2生成器版本不受当前客户端支持', {
      id: record.id,
    });
  }
  if (
    !sameGearOutline(part, generated) ||
    (await geometryDigest(part)) !== record.generation.geometryDigest ||
    (await recipeDigest(record.type, generated.parameters, generated.generatorVersion)) !==
      record.generation.recipeDigest
  ) {
    throw new EditorError(
      'GENERATED_PROFILE_MISMATCH',
      'G2配方、实际刀模或板厚的SHA关联失配，请明确再生或解除关联',
      { id: record.id, partId: part.id },
    );
  }
}
export async function reconcileG2PartChanges(before: Project, draft: Project): Promise<void> {
  const old = new Map(before.parts.map((part) => [part.id, part]));
  const g2 = draft.mechanics?.g2;
  if (!g2) {
    return;
  }
  for (const record of [...g2.internalGears, ...g2.racks, ...g2.cams]) {
    const actual = draft.parts.find((part) => part.id === record.partId);
    const previous = old.get(record.partId);
    if (!actual) {
      assertG2PartDeletion(draft, record.partId);
      continue;
    }
    if (!previous || record.generation.attachment !== 'parametric') {
      continue;
    }
    if (
      stableGenerationJSON({
        outline: actual.outline,
        holes: actual.holes,
        thickness: actual.thickness,
        stockId: actual.stockId ?? null,
      }) !==
      stableGenerationJSON({
        outline: previous.outline,
        holes: previous.holes,
        thickness: previous.thickness,
        stockId: previous.stockId ?? null,
      })
    ) {
      try {
        await assertG2Generation(draft, record);
      } catch (error) {
        throw new EditorError(
          'PARAMETRIC_PROFILE_EDIT_REQUIRES_DETACH',
          'G2参数板件请使用专用update再生，或先detach再手改刀模、板厚和板材',
          {
            partId: record.partId,
            id: record.id,
            cause: error instanceof EditorError ? error.code : String(error),
          },
        );
      }
    }
  }
  // Carrier-hole references have the same review requirement as a real bearing.
  for (const planetary of g2.planetaries) {
    for (const planet of planetary.planets) {
      const priorRecord = before.mechanics?.g2?.planetaries
        .find((item) => item.id === planetary.id)
        ?.planets.find((item) => item.gearId === planet.gearId);
      const priorPart = old.get(planet.carrierSupportPartId);
      const nextPart = draft.parts.find((part) => part.id === planet.carrierSupportPartId);
      if (
        priorRecord &&
        priorPart &&
        nextPart &&
        stableGenerationJSON(priorRecord) === stableGenerationJSON(planet) &&
        stableGenerationJSON(priorPart.holes[planet.carrierHoleIndex] ?? null) !==
          stableGenerationJSON(nextPart.holes[planet.carrierHoleIndex] ?? null)
      ) {
        throw new EditorError(
          'BEARING_HOLE_CHANGE_REQUIRES_REVIEW',
          '真实行星轮架支撑孔被编辑/重排，须同笔更新其孔及转动副证据',
          { planetaryId: planetary.id, partId: nextPart.id, holeIndex: planet.carrierHoleIndex },
        );
      }
    }
  }
  for (const follower of g2.camFollowers ?? []) {
    if (follower.closure.type === 'closed-track') {
      for (const slot of follower.closure.slots) {
        const prior = before.mechanics?.g2?.camFollowers?.find((item) => item.id === follower.id);
        const priorPart = old.get(slot.partId);
        const nextPart = draft.parts.find((item) => item.id === slot.partId);
        if (
          prior?.closure.type === 'closed-track' &&
          priorPart &&
          nextPart &&
          stableGenerationJSON(prior.closure) === stableGenerationJSON(follower.closure) &&
          stableGenerationJSON(priorPart.holes[slot.holeIndex] ?? null) !==
            stableGenerationJSON(nextPart.holes[slot.holeIndex] ?? null)
        ) {
          throw new EditorError(
            'CAPTURE_SLOT_CHANGE_REQUIRES_REVIEW',
            '真实凸轮回程槽被编辑或重排，须同笔明确更新其捕获轨道引用',
            { camFollowerId: follower.id, partId: slot.partId, holeIndex: slot.holeIndex },
          );
        }
      }
    }
  }
}

function bindProfile(project: Project, record: G2ProfileRecord): void {
  const m = project.mechanics!;
  let bodyId: string | null;
  if (record.type === 'rack') {
    bodyId = record.bodyId;
  } else {
    if (record.shaftId && record.fixedBodyId) {
      throw new EditorError('MECHANICS_G2_DUAL_BINDING', '旋转轴与固定刚体绑定互斥');
    }
    bodyId = record.shaftId ? find(m.shafts, record.shaftId, '真实轴').bodyId : record.fixedBodyId;
  }
  if (!bodyId) {
    return;
  }
  const body = find(m.bodies, bodyId, '实际刚体');
  assertG2EditableEntity(project, body);
  const owner = m.bodies.find((item) => item.partIds.includes(record.partId));
  if (owner && owner.id !== body.id) {
    throw new EditorError('BODY_PART_ALREADY_OWNED', '换绑前须明确调整原刚体成员和胶接，不能隐式改实物固定', {
      partId: record.partId,
      oldBodyId: owner.id,
      bodyId,
    });
  }
  if (!body.partIds.includes(record.partId)) {
    body.partIds.push(record.partId);
  } // Draft membership only; no invented glue.
}
function profilePhase(project: Project, record: G2ProfileRecord, part: Part): number {
  if (record.type === 'rack' || !record.shaftId) {
    return 0;
  }
  const m = project.mechanics!;
  const shaft = find(m.shafts, record.shaftId, '真实轴');
  const reference = actualPart(project, find(m.bodies, shaft.bodyId).referencePartId);
  const normal = new THREE.Vector3(...shaft.axis.axisUnit).applyQuaternion(partQuaternion(reference));
  const zero = new THREE.Vector3(...shaft.axis.zeroDirectionUnit).applyQuaternion(partQuaternion(reference));
  const x = new THREE.Vector3(1, 0, 0).applyQuaternion(partQuaternion(part));
  return Math.atan2(normal.dot(zero.clone().cross(x)), zero.dot(x)) - shaft.initialAngleRad;
}
function assertReferences(project: Project): void {
  const diagnostics = validateMechanicsG2References(project).filter((item) => item.severity === 'error');
  if (diagnostics.length) {
    throw new EditorError(diagnostics[0].code, diagnostics[0].message, { diagnostics });
  }
}
function phaseDefaults(project: Project, kind: Kind, record: Args): void {
  const m = project.mechanics!;
  const g = readData(project);
  const worldAxis = (shaftId: string | null, part: Part) => {
    if (!shaftId) {
      return new THREE.Vector3(0, 0, 1).applyQuaternion(partQuaternion(part));
    }
    const shaft = find(m.shafts, shaftId);
    const reference = actualPart(project, find(m.bodies, shaft.bodyId).referencePartId);
    return new THREE.Vector3(...shaft.axis.axisUnit).applyQuaternion(partQuaternion(reference));
  };
  if (kind === 'internal_mesh' && record.phaseDifferenceRad === undefined) {
    const pinion = find(m.gears, record.pinionGearId);
    const ring = find(g.internalGears, record.internalGearId);
    const a = actualPart(project, pinion.partId);
    const b = actualPart(project, ring.partId);
    const axis = worldAxis(ring.shaftId, b);
    const zero = new THREE.Vector3(1, 0, 0).applyQuaternion(partQuaternion(b));
    const perpendicular = axis.clone().cross(zero);
    const direction = new THREE.Vector3(...a.position).sub(new THREE.Vector3(...b.position));
    const beta = Math.atan2(direction.dot(perpendicular), direction.dot(zero));
    const ax = new THREE.Vector3(1, 0, 0).applyQuaternion(partQuaternion(a));
    const theta = Math.atan2(ax.dot(perpendicular), ax.dot(zero));
    record.phaseDifferenceRad =
      -pinion.parameters.teeth * theta - (ring.parameters.teeth - pinion.parameters.teeth) * beta;
  }
  if (kind === 'rack_mesh' && record.phaseInvariantRad === undefined) {
    const pinion = find(m.gears, record.pinionGearId);
    const rack = find(g.racks, record.rackId);
    const a = actualPart(project, pinion.partId);
    const b = actualPart(project, rack.partId);
    const travel = new THREE.Vector3(1, 0, 0).applyQuaternion(partQuaternion(b));
    const axis = worldAxis(pinion.shaftId, a);
    const across = axis.clone().cross(travel);
    const ax = new THREE.Vector3(1, 0, 0).applyQuaternion(partQuaternion(a));
    const theta = Math.atan2(ax.dot(across), ax.dot(travel));
    const x = new THREE.Vector3(...b.position).sub(new THREE.Vector3(...a.position)).dot(travel);
    record.phaseInvariantRad =
      pinion.parameters.teeth * theta - ((record.travelSign * 2) / pinion.parameters.moduleMm) * x;
  }
}
function relationRecord(kind: Kind, args: Args, id: string): Args {
  const fields = clone(args);
  delete fields.projectId;
  delete fields.expectedRevision;
  delete fields.includeGeometry;
  const record: Args = {
    id,
    name: args.name ?? kinds[kind].label,
    type: kinds[kind].type,
    ...(kind === 'rack_mesh' ? { travelSign: 1 } : {}),
    ...(kind === 'planetary' ? { carrierShaftId: null, carrierAxisJointId: null } : {}),
    ...fields,
  };
  if (kind === 'cam_follower') {
    record.rollerShaftId ??= null;
    record.rollerSpin ??= 'free';
    record.closure ??= { type: 'unassigned' };
  }
  if (kind === 'four_bar') {
    record.branch ??= 'positive';
    record.inputAngleRangeRad ??= [0, 2 * Math.PI];
  }
  return record;
}
/** Same read-only constraint draft path for the workbench and registered
 * follower/four-bar previews. It creates no manufacturing Part or source ID. */
export function previewG2RelationDraft(
  project: Project,
  kind: Exclude<Kind, 'internal_gear' | 'rack' | 'cam'>,
  args: Args,
  replaceId?: string,
): Args {
  const record = relationRecord(kind, args, replaceId ?? `preview:${kind}`);
  const mechanics = clone(project.mechanics ?? createEmptyMechanics());
  const g2 = (mechanics.g2 ??= createEmptyMechanicsG2());
  const collection = kinds[kind].collection;
  (g2[collection] as any[] | undefined)?.splice(
    0,
    g2[collection]!.length,
    ...(g2[collection] as any[]).filter((item) => item.id !== replaceId),
  );
  (g2[collection] ??= []).push(record as never);
  const draft = { ...project, mechanics };
  const diagnostics = validateMechanicsG2References(draft);
  const parts = g2ReferencedPartIds(draft, record).map((id) =>
    summary(actualPart(project, id), args.includeGeometry === true),
  );
  const { id: _previewId, ...definition } = record;
  return {
    model: 'constraint-draft-preview',
    [kind]: definition,
    partIds: parts.map((part) => part.id),
    parts,
    diagnostics,
    referencesValid: !diagnostics.some((item) => item.severity === 'error'),
    scope:
      '只读草稿约束预览，未创建实体或固定关系；自由滚轮、回程闭合、四杆分支和完整工作范围须另行证明，预览不能作运行或生产通过。',
  };
}

/** Invoked inside EditorEngine's awaited project transaction. No runtime pose is saved. */
export async function mutateG2Command(project: Project, name: string, args: Args): Promise<Args | null> {
  const tool = toolNames.get(name);
  if (!tool || tool.annotations?.readOnlyHint) {
    return null;
  }
  const match =
    /^kap_(internal_gear|rack|cam|fixed_gear_binding|internal_mesh|rack_mesh|planetary|cam_follower|four_bar)_(create|update|detach|delete)$/.exec(
      name,
    );
  if (!match) {
    return null;
  }
  const kind = match[1] as Kind;
  const verb = match[2];
  const spec = kinds[kind];
  const profile = ['internal_gear', 'rack', 'cam'].includes(kind);
  const g2 = writeData(project);
  const list = (g2[spec.collection] ??= []) as any[];
  if (verb === 'create' && profile) {
    const stockId = args.stockId ?? null;
    const generated = generate(
      spec.type as G2ProfileRecord['type'],
      stockParameters(project, stockId, args.parameters),
    );
    const materialId = args.materialId ?? project.materials[0]?.id;
    find(project.materials, materialId, '材质');
    if (args.moduleId) {
      find(project.modules, args.moduleId, '模块');
    }
    const part: Part = {
      id: newId('part'),
      name: args.name ?? spec.label,
      code: args.code ?? nextCode(project),
      outline: generated.outline,
      holes: generated.holes,
      thickness: getStockManufacturing(project, stockId).materialThickness,
      stockId,
      materialId,
      moduleId: args.moduleId ?? null,
      position: clone(args.position ?? [0, 0, 0]),
      rotation: clone(args.rotation ?? [0, 0, 0]),
      visible: true,
      locked: false,
      notes: 'G2真实名义刀模；刀缝仅在生产输出补偿，保存草稿不代表运动或生产放行。',
    };
    if (project.parts.some((item) => item.code === part.code)) {
      throw new EditorError('DUPLICATE_CODE', '板件编号已存在', { code: part.code });
    }
    const record: G2ProfileRecord = {
      id: newId(kind),
      name: part.name,
      type: spec.type,
      partId: part.id,
      stockId,
      parameters: generated.parameters,
      ...(kind === 'rack'
        ? { bodyId: args.bodyId ?? null, prismaticJointId: args.prismaticJointId ?? null }
        : {
            shaftId: args.shaftId ?? null,
            fixedBodyId: args.fixedBodyId ?? null,
            phaseRad: args.phaseRad ?? 0,
          }),
      generation: await stamp(part, {
        type: spec.type as G2ProfileRecord['type'],
        parameters: generated.parameters,
      } as G2ProfileRecord),
    } as G2ProfileRecord;
    if (record.type !== 'rack' && args.phaseRad === undefined && record.shaftId) {
      record.phaseRad = profilePhase(project, record, part);
    }
    project.parts.push(part);
    bindProfile(project, record);
    list.push(record);
    if (part.moduleId) {
      find(project.modules, part.moduleId).partIds.push(part.id);
    }
    assertReferences(project);
    changed(project);
    const bodyId =
      record.type === 'rack'
        ? record.bodyId
        : (record.fixedBodyId ??
          (record.shaftId ? find(project.mechanics!.shafts, record.shaftId).bodyId : null));
    return {
      id: record.id,
      [kind]: clone(record),
      partId: part.id,
      part: summary(part),
      outputRefs: {
        [spec.key]: record.id,
        partId: part.id,
        ...(bodyId ? { bodyId } : {}),
        ...('shaftId' in record && record.shaftId ? { shaftId: record.shaftId } : {}),
        ...(record.type === 'rack' && record.prismaticJointId
          ? { prismaticJointId: record.prismaticJointId }
          : {}),
      },
    };
  }
  if (verb === 'create') {
    const record = relationRecord(kind, args, newId(kind));
    phaseDefaults(project, kind, record);
    assertG2EditableEntity(project, record);
    list.push(record);
    assertReferences(project);
    changed(project);
    return { id: record.id, [kind]: clone(record), outputRefs: { [spec.key]: record.id } };
  }
  const record = find(list, args[spec.key], spec.label);
  assertG2EditableEntity(project, record);
  if (verb === 'detach') {
    record.generation.attachment = 'detached';
    changed(project);
    return { id: record.id, [kind]: clone(record) };
  }
  if (verb === 'delete') {
    // Deletion is the only G1-command dependency; generation stays independent of runtime.
    const { deleteMechanicsLogic, mechanicsReferences } = await import('./commands');
    const result = deleteMechanicsLogic(project, `g2.${spec.collection}`, record.id, args.cascade === true);
    if (profile && args.deleteParts === true) {
      const partId = record.partId;
      const extra: string[] = [];
      if (args.cascade === true) {
        for (const ref of mechanicsReferences(project, partId)) {
          if (ref.collection !== 'mechanisms' && ref.collection !== 'migrationWarnings') {
            extra.push(...deleteMechanicsLogic(project, ref.collection, ref.id, true).deletedEntityIds);
          }
        }
      }
      const refs = mechanicsReferences(project, partId);
      if (refs.length) {
        throw new EditorError(
          'MECHANICS_REFERENCE_IN_USE',
          '实际板件仍被其它机构构造引用，请先明确清理依赖',
          { partId, references: refs },
        );
      }
      const joints = project.joints.filter((joint) => joint.partA === partId || joint.partB === partId);
      for (const joint of joints) {
        if (mechanicsReferences(project, joint.id).length) {
          throw new EditorError('MECHANICS_REFERENCE_IN_USE', '删板件会破坏其它刚体的实体固定证据', {
            jointId: joint.id,
          });
        }
      }
      project.parts = project.parts.filter((part) => part.id !== partId);
      project.joints = project.joints.filter((joint) => !joints.includes(joint));
      project.modules.forEach((module) => {
        module.partIds = module.partIds.filter((id) => id !== partId);
      });
      project.steps.forEach((step) => {
        step.partIds = step.partIds.filter((id) => id !== partId);
      });
      return {
        ...result,
        deletedEntityIds: [...new Set([...result.deletedEntityIds, ...extra])],
        deletedPartIds: [partId],
      };
    }
    return result;
  }
  const edits = args.changes;
  const updated = { ...clone(record), ...clone(edits) };
  if (updated.type !== record.type) {
    throw new EditorError('INVALID_ARGUMENT', '改变G2构造类型请新建记录，不能沿用旧身份冒充另一种实体');
  }
  if (profile) {
    const part = actualPart(project, record.partId, true);
    const rebuild = edits.parameters !== undefined || edits.stockId !== undefined || args.regenerate === true;
    if (rebuild && record.generation.attachment === 'detached' && args.regenerate !== true) {
      throw new EditorError('GENERATED_G2_DETACHED', '手改G2板件须明确regenerate=true才覆盖实际刀模');
    }
    if (record.generation.attachment === 'parametric' && args.regenerate !== true) {
      await assertG2Generation(project, record);
    }
    if (edits.materialId) {
      find(project.materials, edits.materialId, '材质');
    }
    // Placement/material edits are Part properties, not duplicate hidden poses.
    for (const field of ['materialId', 'position', 'rotation']) {
      delete updated[field];
    }
    if (rebuild) {
      const stockId = edits.stockId === undefined ? record.stockId : edits.stockId;
      const generated = generate(
        record.type,
        stockParameters(project, stockId, { ...record.parameters, ...(edits.parameters ?? {}) }),
      );
      part.outline = generated.outline;
      part.holes = generated.holes;
      part.stockId = stockId;
      part.thickness = getStockManufacturing(project, stockId).materialThickness;
      updated.stockId = stockId;
      updated.parameters = generated.parameters;
      updated.generation = await stamp(part, updated);
    }
    bindProfile(project, updated);
    assertG2EditableEntity(project, updated);
    for (const field of ['name', 'materialId', 'position', 'rotation']) {
      if (edits[field] !== undefined) {
        (part as any)[field] = clone(edits[field]);
      }
    }
    if (
      updated.type !== 'rack' &&
      edits.shaftId !== undefined &&
      edits.phaseRad === undefined &&
      updated.shaftId
    ) {
      updated.phaseRad = profilePhase(project, updated, part);
    }
    Object.assign(record, updated);
    assertReferences(project);
    changed(project);
    return {
      id: record.id,
      [kind]: clone(record),
      partId: part.id,
      part: summary(part),
      changedPartIds: [part.id],
    };
  }
  phaseDefaults(project, kind, updated);
  assertG2EditableEntity(project, updated);
  Object.assign(record, updated);
  assertReferences(project);
  changed(project);
  return { id: record.id, [kind]: clone(record) };
}

export async function readG2Command(project: Project, name: string, args: Args): Promise<Args | null> {
  const tool = toolNames.get(name);
  if (!tool?.annotations?.readOnlyHint) {
    return null;
  }
  const match =
    /^kap_(internal_gear|rack|cam|fixed_gear_binding|internal_mesh|rack_mesh|planetary|cam_follower|four_bar)_(preview|get|list)$/.exec(
      name,
    );
  if (!match) {
    return null;
  }
  const kind = match[1] as Kind;
  const verb = match[2];
  const spec = kinds[kind];
  const profile = ['internal_gear', 'rack', 'cam'].includes(kind);
  if (verb === 'preview' && !profile) {
    return previewG2RelationDraft(project, kind as Exclude<Kind, 'internal_gear' | 'rack' | 'cam'>, args);
  }
  if (verb === 'preview') {
    const stockId = args.stockId ?? null;
    const generated = generate(
      spec.type as G2ProfileRecord['type'],
      stockParameters(project, stockId, args.parameters),
    );
    return {
      type: spec.type,
      stockId,
      thicknessMm: getStockManufacturing(project, stockId).materialThickness,
      parameters: generated.parameters,
      generatorVersion: generated.generatorVersion,
      metrics: generated.metrics,
      diagnostics: generated.diagnostics,
      ...(args.includeGeometry === true
        ? { outline: clone(generated.outline), holes: clone(generated.holes) }
        : {}),
      scope: '只读可制造刀模预览，尚未加入工程；不代表绑定、完整周期或受载验收。',
    };
  }
  const list = (readData(project)[spec.collection] ?? []) as any[];
  const decorate = async (record: any) => {
    const result: Args = { ...clone(record) };
    if (profile) {
      result.part = summary(actualPart(project, record.partId), args.includeGeometry === true);
      result.generationDiagnostics = [];
      if (record.generation.attachment === 'detached') {
        result.association = 'detached';
      } else {
        try {
          await assertG2Generation(project, record);
          result.association = 'recipe-and-geometry-verified';
        } catch (error) {
          result.association = 'mismatch';
          result.generationDiagnostics.push({
            code: error instanceof EditorError ? error.code : 'GENERATION_CHECK_ERROR',
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }
    } else if (args.includeGeometry === true) {
      result.parts = g2ReferencedPartIds(project, record).map((id) => summary(actualPart(project, id), true));
    }
    return result;
  };
  if (verb === 'get') {
    const record = find(list, args[spec.key], spec.label);
    return { id: record.id, [kind]: await decorate(record) };
  }
  const offset = args.offset ?? 0;
  const limit = args.limit ?? 50;
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 200
  ) {
    throw new EditorError('INVALID_ARGUMENT', '分页offset/limit无效');
  }
  return {
    [spec.collection]: await Promise.all(list.slice(offset, offset + limit).map(decorate)),
    total: list.length,
    offset,
    limit,
  };
}
