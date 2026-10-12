import Ajv from 'ajv';
import type {Diagnostic, Project, Vec3} from '../core/types';
import {mechanicsSchema} from './schema';
import {mechanicsEntities, requiredMechanicsFeatures, SUPPORTED_MECHANICS_FEATURES, type MechanicsData, type MotionJointRecord} from './model';
import {sliderCrankRange} from './kinematics';

const validateData = new Ajv({allErrors: true, strict: true}).compile<MechanicsData>(mechanicsSchema);
const dot = (a: Vec3, b: Vec3) => a.reduce((sum, value, index) => sum + value * b[index], 0);
const norm = (a: Vec3) => Math.hypot(...a);
const UNIT_TOLERANCE = 1e-6;

/** Reference/semantic validation. Incomplete assembly remains a saveable draft;
 * a warning is never evidence that its fixed/bearing/contact geometry is valid. */
export function validateMechanics(project: Project): Diagnostic[] {
  const data = project.mechanics;
  if (data === undefined) return [];
  if (data?.schemaVersion !== 1) return [{severity: 'error', code: 'UNSUPPORTED_MECHANICS_VERSION', message: '当前客户端不支持此机构数据版本；未删除或迁移未知内容。', field: 'mechanics.schemaVersion'}];
  if (!validateData(data)) return (validateData.errors ?? []).map(error => ({severity: 'error', code: 'INVALID_ARGUMENT',
    message: `机构结构不合法：${error.instancePath} ${error.message}`, field: `mechanics${error.instancePath}`}));
  const diagnostics: Diagnostic[] = [];
  const add = (code: string, message: string, extra: Partial<Diagnostic> = {}) => diagnostics.push({severity: 'error', code, message, ...extra});
  const draft = (code: string, message: string, extra: Partial<Diagnostic> = {}) => diagnostics.push({severity: 'warning', code, message, ...extra});
  const parts = new Map(project.parts.map(part => [part.id, part]));
  const oldJoints = new Map(project.joints.map(joint => [joint.id, joint]));
  const modules = new Map(project.modules.map(module => [module.id, module]));
  const stocks = new Set((project.stocks ?? []).map(stock => stock.id));
  const bodies = new Map(data.bodies.map(body => [body.id, body]));
  const shafts = new Map(data.shafts.map(shaft => [shaft.id, shaft]));
  const gears = new Map(data.gears.map(gear => [gear.id, gear]));
  const motionJoints = new Map(data.motionJoints.map(joint => [joint.id, joint]));
  const drives = new Map(data.drives.map(drive => [drive.id, drive]));
  const sliderCranks = new Map(data.sliderCranks.map(link => [link.id, link]));
  const meshes = new Map(data.meshes.map(mesh => [mesh.id, mesh]));
  const generatedModules = new Map(data.generatedModules.map(module => [module.id, module]));
  const globalIds = new Set([project.id, ...project.parts.map(item => item.id), ...project.modules.map(item => item.id),
    ...project.joints.map(item => item.id), ...project.materials.map(item => item.id), ...project.assets.map(item => item.id),
    ...project.steps.map(item => item.id), ...project.cameras.map(item => item.id), ...(project.stocks ?? []).map(item => item.id)]);
  for (const entity of mechanicsEntities(data)) {
    if (globalIds.has(entity.id)) add('MECHANICS_DUPLICATE_ID', `机构 ID 与工程中已有实体重复：${entity.id}`, {field: 'mechanics'});
    globalIds.add(entity.id);
  }
  for (const feature of data.requiredFeatures) if (!SUPPORTED_MECHANICS_FEATURES.includes(feature)) {
    add('UNSUPPORTED_MECHANICS_FEATURE', `当前客户端尚未实现机构功能：${feature}`, {field: 'mechanics.requiredFeatures'});
  }
  for (const feature of requiredMechanicsFeatures(data)) if (!data.requiredFeatures.includes(feature)) {
    add('MECHANICS_FEATURE_DECLARATION_MISSING', `实际机构实体需要声明功能：${feature}`, {field: 'mechanics.requiredFeatures'});
  }

  const unit = (vector: Vec3, field: string, extra: Partial<Diagnostic>) => {
    if (Math.abs(norm(vector) - 1) > UNIT_TOLERANCE) add('MECHANICS_INVALID_AXIS', '机构轴线必须是非零单位向量。', {...extra, field});
  };
  const checkPart = (id: string, field: string, extra: Partial<Diagnostic> = {}) => {
    if (!parts.has(id)) {add('MECHANICS_INVALID_REFERENCE', `机构引用的板件不存在：${id}`, {...extra, partId: id, field}); return false;}
    return true;
  };
  const partOwner = new Map<string, string>();
  for (const body of data.bodies) {
    const extra = {bodyId: body.id}, prefix = `mechanics.bodies.${body.id}`;
    for (const id of body.partIds) {
      checkPart(id, `${prefix}.partIds`, extra);
      if (partOwner.has(id)) add('MECHANICS_BODY_MEMBERSHIP_CONFLICT', `板件 ${id} 同时属于两个机构刚体。`, {...extra, partId: id, field: `${prefix}.partIds`});
      else partOwner.set(id, body.id);
    }
    if (!body.partIds.includes(body.referencePartId)) add('MECHANICS_REFERENCE_PART_NOT_MEMBER', '刚体参考板件必须属于该刚体。', {...extra, partId: body.referencePartId, field: `${prefix}.referencePartId`});
    checkPart(body.referencePartId, `${prefix}.referencePartId`, extra);
    const parent = new Map(body.partIds.map(id => [id, id]));
    const root = (id: string): string => {let next = id; while (parent.get(next) !== next) next = parent.get(next)!; return next;};
    for (const id of body.fixedSourceJointIds) {
      const joint = oldJoints.get(id);
      if (!joint) add('MECHANICS_INVALID_REFERENCE', `刚体固定来源接头不存在：${id}`, {...extra, jointId: id});
      else if (joint.type !== 'glue') add('MECHANICS_FIXED_SOURCE_NOT_EXPLICIT', 'G1 刚体固定来源必须是明确胶接；插接名称或备注不能代替固定证据。', {...extra, jointId: id});
      else if (!body.partIds.includes(joint.partA) || !body.partIds.includes(joint.partB)) add('MECHANICS_FIXED_SOURCE_OUTSIDE_BODY', '刚体内部胶接的两端必须都属于该刚体。', {...extra, jointId: id});
      else parent.set(root(joint.partB), root(joint.partA));
    }
    if (new Set(body.partIds.map(root)).size > 1) draft('MECHANICS_DRAFT_BODY_FIXED_EVIDENCE', '多片刚体还没有完整的显式胶接连通证据；不能据此合并为受载刚体。', extra);
  }
  const member = (partId: string, bodyId: string, field: string, extra: Partial<Diagnostic>) => {
    if (checkPart(partId, field, extra) && partOwner.get(partId) !== bodyId) add('MECHANICS_PART_NOT_BODY_MEMBER', `板件 ${partId} 不属于所声明的刚体 ${bodyId}。`, {...extra, partId, field});
  };
  for (const shaft of data.shafts) {
    const extra = {shaftId: shaft.id, bodyId: shaft.bodyId}, prefix = `mechanics.shafts.${shaft.id}`;
    if (!bodies.has(shaft.bodyId)) add('MECHANICS_INVALID_REFERENCE', '轴引用的刚体不存在。', {...extra, field: `${prefix}.bodyId`});
    unit(shaft.axis.axisUnit, `${prefix}.axis.axisUnit`, extra); unit(shaft.axis.zeroDirectionUnit, `${prefix}.axis.zeroDirectionUnit`, extra);
    if (Math.abs(dot(shaft.axis.axisUnit, shaft.axis.zeroDirectionUnit)) > UNIT_TOLERANCE) add('MECHANICS_INVALID_AXIS', '轴角度零方向必须垂直于轴线。', {...extra, field: `${prefix}.axis.zeroDirectionUnit`});
    for (const key of ['journalPartIds', 'corePartIds', 'hubPartIds', 'collarPartIds'] as const) for (const id of shaft[key]) member(id, shaft.bodyId, `${prefix}.${key}`, extra);
    if (!shaft.journalPartIds.length) draft('MECHANICS_DRAFT_SHAFT_JOURNAL', '轴尚未指定真实叠片圆轴表面板件。', extra);
  }
  const gearParts = new Set<string>();
  for (const gear of data.gears) {
    const extra = {gearId: gear.id, partId: gear.partId}, prefix = `mechanics.gears.${gear.id}`;
    checkPart(gear.partId, `${prefix}.partId`, extra);
    if (gearParts.has(gear.partId)) add('MECHANICS_GEAR_PART_REUSED', '同一真实板件不能拥有两个齿轮配方；叠片必须分别进入 Part/BOM。', extra);
    gearParts.add(gear.partId);
    if (gear.shaftId === null) draft('MECHANICS_DRAFT_GEAR_UNBOUND', '齿轮还没有绑定真实板件轴系。', extra);
    else {
      const shaft = shafts.get(gear.shaftId);
      if (!shaft) add('MECHANICS_INVALID_REFERENCE', '齿轮引用的轴不存在。', {...extra, shaftId: gear.shaftId});
      else member(gear.partId, shaft.bodyId, `${prefix}.partId`, {...extra, shaftId: shaft.id});
    }
    if (gear.generation.attachment === 'detached') draft('MECHANICS_DRAFT_GEAR_DETACHED', '齿轮已解除参数关联；旧齿数和配方不能作为运动学与制造通过证据。', extra);
  }

  const bodyParent = new Map(data.bodies.map(body => [body.id, body.id]));
  const bodyRoot = (id: string): string => {let next = id; while (bodyParent.has(next) && bodyParent.get(next) !== next) next = bodyParent.get(next)!; return next;};
  for (const joint of data.motionJoints) {
    const extra = {motionJointId: joint.id}, prefix = `mechanics.motionJoints.${joint.id}`;
    if (!bodies.has(joint.bodyAId) || !bodies.has(joint.bodyBId)) add('MECHANICS_INVALID_REFERENCE', '运动副必须引用两个存在的刚体。', {...extra, field: prefix});
    if (joint.bodyAId === joint.bodyBId) add('MECHANICS_SELF_JOINT', '运动副两端不能是同一个刚体。', extra);
    if (joint.type === 'fixed') {
      if (!joint.sourceJointIds.length) draft('MECHANICS_DRAFT_FIXED_EVIDENCE', '固定副尚未指定真实胶接来源；空记录不会构成固定证据。', extra);
      for (const id of joint.sourceJointIds) {
        const source = oldJoints.get(id);
        if (!source) add('MECHANICS_INVALID_REFERENCE', '固定副的原始胶接不存在。', {...extra, jointId: id});
        else if (source.type !== 'glue') add('MECHANICS_FIXED_SOURCE_NOT_EXPLICIT', '固定副只能引用明确胶接，不能读取接头名称推断硬锁。', {...extra, jointId: id});
        else if (!((partOwner.get(source.partA) === joint.bodyAId && partOwner.get(source.partB) === joint.bodyBId)
          || (partOwner.get(source.partB) === joint.bodyAId && partOwner.get(source.partA) === joint.bodyBId))) add('MECHANICS_FIXED_SOURCE_WRONG_BODIES', '固定胶接两端与固定副刚体不一致。', {...extra, jointId: id});
      }
      // Declared fixed DOF is checked for contradictions here; geometry validity
      // is a separate readiness gate and must precede actual rigid-body merging.
      if (bodies.has(joint.bodyAId) && bodies.has(joint.bodyBId)) bodyParent.set(bodyRoot(joint.bodyBId), bodyRoot(joint.bodyAId));
      continue;
    }
    unit(joint.axisAUnit, `${prefix}.axisAUnit`, extra); unit(joint.axisBUnit, `${prefix}.axisBUnit`, extra);
    const limits = joint.type === 'revolute' ? joint.limitsRad : joint.limitsMm;
    if (limits && limits[0] >= limits[1]) add('MECHANICS_INVALID_LIMITS', '运动范围下限必须小于上限；固定关系请使用 fixed。', extra);
    if (joint.type === 'revolute') {
      for (const [index, seat] of joint.bearingSeats.entries()) {
        const field = `${prefix}.bearingSeats.${index}`;
        member(seat.supportPartId, joint.bodyAId, `${field}.supportPartId`, extra);
        const support = parts.get(seat.supportPartId);
        if (support && seat.holeIndex >= support.holes.length) add('MECHANICS_INVALID_HOLE_REFERENCE', '轴承座引用的真实孔索引不存在；不能自动改指向其它孔。', {...extra, partId: support.id, field: `${field}.holeIndex`});
        for (const id of seat.journalPartIds) member(id, joint.bodyBId, `${field}.journalPartIds`, extra);
        if (!seat.journalPartIds.length) draft('MECHANICS_DRAFT_BEARING_JOURNAL', '轴承孔尚未关联实际穿孔的轴表面板件。', extra);
      }
      for (const [index, stop] of joint.axialStops.entries()) {
        member(stop.movingPartId, joint.bodyBId, `${prefix}.axialStops.${index}.movingPartId`, extra);
        member(stop.supportPartId, joint.bodyAId, `${prefix}.axialStops.${index}.supportPartId`, extra);
      }
      if (!joint.bearingSeats.length || !['negative', 'positive'].every(direction => joint.axialStops.some(stop => stop.direction === direction))) {
        draft('MECHANICS_DRAFT_REVOLUTE_SUPPORT', '转动副还缺真实轴承孔或两个方向的轴向限位证据。', extra);
      }
    } else {
      for (const id of joint.guidePartIds) member(id, joint.bodyAId, `${prefix}.guidePartIds`, extra);
      for (const id of joint.movingPartIds) member(id, joint.bodyBId, `${prefix}.movingPartIds`, extra);
      if (!joint.guidePartIds.length || !joint.movingPartIds.length) draft('MECHANICS_DRAFT_PRISMATIC_GUIDE', '滑动副还缺真实导轨或滑块板件。', extra);
    }
  }

  const shaftParent = new Map(data.shafts.map(shaft => [shaft.id, shaft.id]));
  for (const joint of data.motionJoints) if (joint.type !== 'fixed' && bodyRoot(joint.bodyAId) === bodyRoot(joint.bodyBId)) {
    add('MECHANICS_DOF_FIXED_TOGETHER', '运动副两端已由显式 fixed 关系固定为同一刚体，不能同时保留转动或滑动自由度。', {motionJointId: joint.id});
  }
  const shaftRoot = (id: string): string => {let next = id; while (shaftParent.has(next) && shaftParent.get(next) !== next) next = shaftParent.get(next)!; return next;};
  const firstShaftForBody = new Map<string, string>();
  for (const shaft of data.shafts) {
    const rigidBody = bodyRoot(shaft.bodyId), previous = firstShaftForBody.get(rigidBody);
    if (previous) shaftParent.set(shaftRoot(shaft.id), shaftRoot(previous)); else firstShaftForBody.set(rigidBody, shaft.id);
  }
  const meshPairs = new Set<string>();
  for (const mesh of data.meshes) {
    const a = gears.get(mesh.gearAId), b = gears.get(mesh.gearBId), extra = {field: `mechanics.meshes.${mesh.id}`};
    if (!a || !b) {add('MECHANICS_INVALID_REFERENCE', '啮合引用的齿轮不存在。', extra); continue;}
    if (a.id === b.id) add('MECHANICS_SELF_MESH', '齿轮不能与自己啮合。', {...extra, gearId: a.id});
    const pair = [a.id, b.id].sort().join('\u0000');
    if (meshPairs.has(pair)) add('MECHANICS_DUPLICATE_MESH', '同一对齿轮已存在啮合关系。', extra); meshPairs.add(pair);
    if (Math.abs(a.parameters.moduleMm - b.parameters.moduleMm) > 1e-9 || Math.abs(a.parameters.pressureAngleDeg - b.parameters.pressureAngleDeg) > 1e-9) {
      draft('MECHANICS_DRAFT_MESH_PARAMETERS', '配对齿轮的模数或压力角不同，尚不能认定有效啮合。', extra);
    }
    const sa = a.shaftId && shafts.get(a.shaftId), sb = b.shaftId && shafts.get(b.shaftId);
    if (!sa || !sb) {draft('MECHANICS_DRAFT_MESH_UNBOUND', '啮合双方必须先绑定真实轴系。', extra); continue;}
    if (bodyRoot(sa.bodyId) === bodyRoot(sb.bodyId)) add('MECHANICS_EXTERNAL_MESH_FIXED_TOGETHER', '外啮合两轮被声明为同一固定刚体，无法保留相反转动自由度。', extra);
    shaftParent.set(shaftRoot(sb.id), shaftRoot(sa.id));
  }
  const drivenComponents = new Map<string, string>();
  for (const drive of data.drives) {
    const shaft = shafts.get(drive.shaftId), joint = motionJoints.get(drive.jointId), extra = {driveId: drive.id, shaftId: drive.shaftId, motionJointId: drive.jointId};
    if (!shaft || !joint) {add('MECHANICS_INVALID_REFERENCE', '驱动引用的轴或运动副不存在。', extra); continue;}
    if (joint.type !== 'revolute' || joint.bodyBId !== shaft.bodyId) add('MECHANICS_DRIVE_DOF_MISMATCH', '旋转驱动必须对应所声明轴的转动副 bodyB。', extra);
    else if (Math.abs(dot(joint.axisBUnit, shaft.axis.axisUnit)) < 1 - UNIT_TOLERANCE) add('MECHANICS_DRIVE_DOF_MISMATCH', '驱动转动副与同一刚体局部轴的方向不一致。', extra);
    const component = shaftRoot(shaft.id);
    if (drivenComponents.has(component)) add('MECHANICS_MULTIPLE_DRIVES', `同一传动组件存在第二个独立驱动（${drivenComponents.get(component)}）。`, extra);
    else drivenComponents.set(component, drive.id);
  }

  const joins = (joint: MotionJointRecord | undefined, a: string, b: string) => joint && ((joint.bodyAId === a && joint.bodyBId === b) || (joint.bodyAId === b && joint.bodyBId === a));
  for (const link of data.sliderCranks) {
    const extra = {field: `mechanics.sliderCranks.${link.id}`}, shaft = shafts.get(link.crankShaftId), crankPin = motionJoints.get(link.crankPinJointId), sliderPin = motionJoints.get(link.sliderPinJointId), guide = motionJoints.get(link.sliderGuideJointId);
    if (!shaft || !bodies.has(link.rodBodyId) || !bodies.has(link.sliderBodyId) || !crankPin || !sliderPin || !guide) add('MECHANICS_INVALID_REFERENCE', '曲柄滑块引用的轴、刚体或关节不存在。', extra);
    else {
      if (crankPin.type !== 'revolute' || !joins(crankPin, shaft.bodyId, link.rodBodyId)) add('MECHANICS_LINKAGE_JOINT_MISMATCH', '曲柄销须真实连接曲柄轴刚体与连杆刚体。', {...extra, motionJointId: crankPin.id});
      if (sliderPin.type !== 'revolute' || !joins(sliderPin, link.rodBodyId, link.sliderBodyId)) add('MECHANICS_LINKAGE_JOINT_MISMATCH', '滑块销须真实连接连杆与滑块刚体。', {...extra, motionJointId: sliderPin.id});
      if (guide.type !== 'prismatic' || guide.bodyBId !== link.sliderBodyId) add('MECHANICS_LINKAGE_JOINT_MISMATCH', '滑块导轨必须是以滑块为 bodyB 的实际滑动副。', {...extra, motionJointId: guide.id});
    }
    try {sliderCrankRange(link);} catch (error) {add('MECHANICS_INVALID_LINKAGE_RANGE', (error as Error).message, extra);}
  }

  for (const generated of data.generatedModules) {
    const extra = {generatedModuleId: generated.id}, prefix = `mechanics.generatedModules.${generated.id}`;
    for (const id of generated.partIds) checkPart(id, `${prefix}.partIds`, extra);
    if (!generated.partIds.includes(generated.referencePartId)) add('MECHANICS_REFERENCE_PART_NOT_MEMBER', '生成模组的参考板件必须是实际成员。', {...extra, partId: generated.referencePartId});
    checkPart(generated.referencePartId, `${prefix}.referencePartId`, extra);
    if (generated.moduleId !== null) {
      const module = modules.get(generated.moduleId);
      if (!module) add('MECHANICS_INVALID_REFERENCE', '生成模组引用的界面模块不存在。', {...extra, moduleId: generated.moduleId});
      else if (generated.partIds.some(id => !module.partIds.includes(id) || parts.get(id)?.moduleId !== module.id)) add('MECHANICS_GENERATED_MODULE_MEMBERSHIP', '生成模组成员与界面模块归属不一致。', {...extra, moduleId: module.id});
    }
    if (generated.recipe.stockId !== null && !stocks.has(generated.recipe.stockId)) add('MECHANICS_INVALID_REFERENCE', '生成配方引用的生产板材不存在。', {...extra, field: `${prefix}.recipe.stockId`});
    if (generated.attachment === 'parametric' && generated.partIds.some(id => parts.has(id) && (parts.get(id)!.stockId ?? null) !== generated.recipe.stockId)) add('MECHANICS_GENERATED_STOCK_MISMATCH', '实际生成板件的生产板材与参数配方不一致；需要重新生成或解除参数关联。', extra);
    for (const id of generated.sourceJointIds) {
      const joint = oldJoints.get(id);
      if (!joint) add('MECHANICS_INVALID_REFERENCE', '生成模组的原始连接不存在。', {...extra, jointId: id});
      else if (!generated.partIds.includes(joint.partA) || !generated.partIds.includes(joint.partB)) add('MECHANICS_GENERATED_JOINT_MEMBERSHIP', '生成模组的连接两端必须是实际模组成员。', {...extra, jointId: id});
    }
    const stamped = new Set<string>();
    for (const stamp of generated.partGeometryDigests) {
      if (!generated.partIds.includes(stamp.partId)) add('MECHANICS_GENERATED_DIGEST_MEMBERSHIP', '几何摘要引用了模组外的板件。', {...extra, partId: stamp.partId});
      if (stamped.has(stamp.partId)) add('MECHANICS_GENERATED_DIGEST_DUPLICATE', '同一生成板件不能保存两个几何摘要。', {...extra, partId: stamp.partId});
      stamped.add(stamp.partId);
    }
    if (generated.partIds.some(id => !stamped.has(id))) add('MECHANICS_GENERATED_DIGEST_MISSING', '生成模组必须逐件保存几何摘要，不能漏掉叠片、销或挡圈。', extra);
  }
  for (const mechanism of data.mechanisms) {
    const extra = {mechanismId: mechanism.id};
    const collections = {bodyIds: bodies, shaftIds: shafts, gearIds: gears, meshIds: meshes, motionJointIds: motionJoints,
      driveIds: drives, sliderCrankIds: sliderCranks, generatedModuleIds: generatedModules};
    for (const [key, collection] of Object.entries(collections)) for (const id of mechanism[key as keyof typeof collections]) if (!collection.has(id)) add('MECHANICS_INVALID_REFERENCE', `机构成员 ${key} 不存在：${id}`, {...extra, field: `mechanics.mechanisms.${mechanism.id}.${key}`});
    for (const id of mechanism.frameBodyIds) {
      if (!mechanism.bodyIds.includes(id) || !bodies.has(id)) add('MECHANICS_FRAME_NOT_MEMBER', '机架必须是机构内的真实刚体成员。', {...extra, bodyId: id});
      else if (bodies.get(id)!.role !== 'frame') add('MECHANICS_FRAME_ROLE_MISMATCH', 'frameBodyIds 必须引用 role=frame 的真实板件刚体。', {...extra, bodyId: id});
    }
    const missing = new Set<string>();
    for (const id of mechanism.shaftIds) {const shaft = shafts.get(id); if (shaft && !mechanism.bodyIds.includes(shaft.bodyId)) missing.add(shaft.bodyId);}
    for (const id of mechanism.gearIds) {const gear = gears.get(id); if (gear?.shaftId && !mechanism.shaftIds.includes(gear.shaftId)) missing.add(gear.shaftId);}
    for (const id of mechanism.meshIds) {const mesh = meshes.get(id); if (mesh) for (const gearId of [mesh.gearAId, mesh.gearBId]) if (!mechanism.gearIds.includes(gearId)) missing.add(gearId);}
    for (const id of mechanism.motionJointIds) {const joint = motionJoints.get(id); if (joint) for (const bodyId of [joint.bodyAId, joint.bodyBId]) if (!mechanism.bodyIds.includes(bodyId)) missing.add(bodyId);}
    for (const id of mechanism.driveIds) {const drive = drives.get(id); if (drive) {if (!mechanism.shaftIds.includes(drive.shaftId)) missing.add(drive.shaftId); if (!mechanism.motionJointIds.includes(drive.jointId)) missing.add(drive.jointId);}}
    for (const id of mechanism.sliderCrankIds) {
      const link = sliderCranks.get(id); if (!link) continue;
      if (!mechanism.shaftIds.includes(link.crankShaftId)) missing.add(link.crankShaftId);
      for (const bodyId of [link.rodBodyId, link.sliderBodyId]) if (!mechanism.bodyIds.includes(bodyId)) missing.add(bodyId);
      for (const jointId of [link.crankPinJointId, link.sliderPinJointId, link.sliderGuideJointId]) if (!mechanism.motionJointIds.includes(jointId)) missing.add(jointId);
    }
    for (const id of mechanism.generatedModuleIds) {
      const generated = generatedModules.get(id); if (!generated) continue;
      for (const partId of generated.partIds) {const bodyId = partOwner.get(partId); if (!bodyId || !mechanism.bodyIds.includes(bodyId)) missing.add(bodyId ?? partId);}
    }
    if (missing.size) draft('MECHANICS_DRAFT_MECHANISM_MEMBERS', `机构还缺少已引用的成员：${[...missing].join('、')}`, extra);
    if (!mechanism.frameBodyIds.length || !mechanism.driveIds.length) draft('MECHANICS_DRAFT_MECHANISM_INPUT', '机构还没有完整机架或输入驱动声明。', extra);
  }
  const legacy = new Set<string>();
  for (const warning of data.migrationWarnings) {
    if (legacy.has(warning.jointId)) add('MECHANICS_DUPLICATE_LEGACY_WARNING', '同一原始接头不能有两份迁移确认状态。', {jointId: warning.jointId}); legacy.add(warning.jointId);
    if (!oldJoints.has(warning.jointId)) add('MECHANICS_INVALID_REFERENCE', '迁移记录引用的原始接头不存在。', {jointId: warning.jointId});
    if (warning.replacementMotionJointId !== null) {
      const replacement = motionJoints.get(warning.replacementMotionJointId), source = oldJoints.get(warning.jointId);
      if (!replacement) add('MECHANICS_INVALID_REFERENCE', '迁移记录引用的替代运动副不存在。', {jointId: warning.jointId, motionJointId: warning.replacementMotionJointId});
      else if (source && !joins(replacement, partOwner.get(source.partA) ?? '', partOwner.get(source.partB) ?? '')) add('MECHANICS_LEGACY_REPLACEMENT_WRONG_BODIES', '迁移替代运动副与原接头实际板件所属刚体不一致。', {jointId: warning.jointId, motionJointId: replacement.id});
    }
    if (warning.state === 'unreviewed') draft('MECHANICS_DRAFT_LEGACY_LOCK', '旧名称推断的刚性锁定尚未核验，不能当作新机构的真实固定。', {jointId: warning.jointId});
    else if (!warning.confirmationSourceDigest || (warning.state === 'replaced-explicitly' && warning.replacementMotionJointId === null)) add('MECHANICS_LEGACY_CONFIRMATION_MISSING', '迁移确认必须保存有效来源摘要及明确替代关系。', {jointId: warning.jointId});
  }
  return diagnostics;
}

/** Run/production gate for structural drafts only. True profile digest, bearing
 * geometry, complete-period collision and dynamics checks remain separate gates. */
export function validateMechanicsReadiness(project: Project): Diagnostic[] {
  return validateMechanics(project).map(diagnostic => diagnostic.severity === 'warning' && diagnostic.code.startsWith('MECHANICS_DRAFT_')
    ? {...diagnostic, severity: 'error' as const} : diagnostic);
}
