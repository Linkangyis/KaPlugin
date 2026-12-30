import Ajv from 'ajv';
import type { Diagnostic, Project, Vec3 } from '../core/types';
import { mechanicsSchema } from './schema';
import {
  mechanicsEntities,
  requiredMechanicsFeatures,
  SUPPORTED_MECHANICS_FEATURES,
  getDriveVelocityGainPerSec,
  type MechanicsData,
  type MotionJointRecord,
  type BearingSeat,
} from './model';
import { sliderCrankRange } from './kinematics';
import { requiredG2Features, G2_MEMBER_FIELDS } from './g2-model';
import { getPartManufacturing } from '../manufacturing/stocks';

const validateData = new Ajv({ allErrors: true, strict: true }).compile<MechanicsData>(mechanicsSchema);
const dot = (a: Vec3, b: Vec3) => a.reduce((sum, value, index) => sum + value * b[index], 0);
const norm = (a: Vec3) => Math.hypot(...a);
const UNIT_TOLERANCE = 1e-6;

/** Reference/semantic validation. Incomplete assembly remains a saveable draft;
 * a warning is never evidence that its fixed/bearing/contact geometry is valid. */
export function validateMechanics(project: Project): Diagnostic[] {
  const data = project.mechanics;
  if (data === undefined) {
    return [];
  }
  if (data?.schemaVersion !== 1) {
    return [
      {
        severity: 'error',
        code: 'UNSUPPORTED_MECHANICS_VERSION',
        message: '当前客户端不支持此机构数据版本；未删除或迁移未知内容。',
        field: 'mechanics.schemaVersion',
      },
    ];
  }
  if (data.g2 && data.g2.schemaVersion !== 1) {
    return [
      {
        severity: 'error',
        code: 'UNSUPPORTED_MECHANICS_G2_VERSION',
        message: '当前客户端不支持此G2数据版本，未删除未知内容。',
        field: 'mechanics.g2.schemaVersion',
      },
    ];
  }
  if (!validateData(data)) {
    return (validateData.errors ?? []).map((error) => ({
      severity: 'error',
      code: 'INVALID_ARGUMENT',
      message: `机构结构不合法：${error.instancePath} ${error.message}`,
      field: `mechanics${error.instancePath}`,
    }));
  }
  const diagnostics: Diagnostic[] = [];
  const add = (code: string, message: string, extra: Partial<Diagnostic> = {}) =>
    diagnostics.push({ severity: 'error', code, message, ...extra });
  const draft = (code: string, message: string, extra: Partial<Diagnostic> = {}) =>
    diagnostics.push({ severity: 'warning', code, message, ...extra });
  const parts = new Map(project.parts.map((part) => [part.id, part]));
  const oldJoints = new Map(project.joints.map((joint) => [joint.id, joint]));
  const modules = new Map(project.modules.map((module) => [module.id, module]));
  const stocks = new Set((project.stocks ?? []).map((stock) => stock.id));
  const bodies = new Map(data.bodies.map((body) => [body.id, body]));
  const shafts = new Map(data.shafts.map((shaft) => [shaft.id, shaft]));
  const gears = new Map(data.gears.map((gear) => [gear.id, gear]));
  const motionJoints = new Map(data.motionJoints.map((joint) => [joint.id, joint]));
  const drives = new Map(data.drives.map((drive) => [drive.id, drive]));
  const sliderCranks = new Map(data.sliderCranks.map((link) => [link.id, link]));
  const meshes = new Map(data.meshes.map((mesh) => [mesh.id, mesh]));
  const generatedModules = new Map(data.generatedModules.map((module) => [module.id, module]));
  const globalIds = new Set([
    project.id,
    ...project.parts.map((item) => item.id),
    ...project.modules.map((item) => item.id),
    ...project.joints.map((item) => item.id),
    ...project.materials.map((item) => item.id),
    ...project.assets.map((item) => item.id),
    ...project.steps.map((item) => item.id),
    ...project.cameras.map((item) => item.id),
    ...(project.stocks ?? []).map((item) => item.id),
  ]);
  for (const entity of mechanicsEntities(data)) {
    if (globalIds.has(entity.id)) {
      add('MECHANICS_DUPLICATE_ID', `机构 ID 与工程中已有实体重复：${entity.id}`, { field: 'mechanics' });
    }
    globalIds.add(entity.id);
  }
  for (const feature of data.requiredFeatures) {
    if (
      !SUPPORTED_MECHANICS_FEATURES.includes(feature) &&
      !(data.g2 && requiredG2Features(data.g2).some((f) => f === feature))
    ) {
      add('UNSUPPORTED_MECHANICS_FEATURE', `当前客户端尚未实现机构功能：${feature}`, {
        field: 'mechanics.requiredFeatures',
      });
    }
  }
  for (const feature of requiredMechanicsFeatures(data)) {
    if (!data.requiredFeatures.includes(feature)) {
      add('MECHANICS_FEATURE_DECLARATION_MISSING', `实际机构实体需要声明功能：${feature}`, {
        field: 'mechanics.requiredFeatures',
      });
    }
  }

  const unit = (vector: Vec3, field: string, extra: Partial<Diagnostic>) => {
    if (Math.abs(norm(vector) - 1) > UNIT_TOLERANCE) {
      add('MECHANICS_INVALID_AXIS', '机构轴线必须是非零单位向量。', { ...extra, field });
    }
  };
  const checkPart = (id: string, field: string, extra: Partial<Diagnostic> = {}) => {
    if (!parts.has(id)) {
      add('MECHANICS_INVALID_REFERENCE', `机构引用的板件不存在：${id}`, { ...extra, partId: id, field });
      return false;
    }
    return true;
  };
  const partOwner = new Map<string, string>();
  for (const body of data.bodies) {
    const extra = { bodyId: body.id };
    const prefix = `mechanics.bodies.${body.id}`;
    for (const id of body.partIds) {
      checkPart(id, `${prefix}.partIds`, extra);
      if (partOwner.has(id)) {
        add('MECHANICS_BODY_MEMBERSHIP_CONFLICT', `板件 ${id} 同时属于两个机构刚体。`, {
          ...extra,
          partId: id,
          field: `${prefix}.partIds`,
        });
      } else {
        partOwner.set(id, body.id);
      }
    }
    if (!body.partIds.includes(body.referencePartId)) {
      add('MECHANICS_REFERENCE_PART_NOT_MEMBER', '刚体参考板件必须属于该刚体。', {
        ...extra,
        partId: body.referencePartId,
        field: `${prefix}.referencePartId`,
      });
    }
    checkPart(body.referencePartId, `${prefix}.referencePartId`, extra);
    const parent = new Map(body.partIds.map((id) => [id, id]));
    const root = (id: string): string => {
      let next = id;
      while (parent.get(next) !== next) {
        next = parent.get(next)!;
      }
      return next;
    };
    for (const id of body.fixedSourceJointIds) {
      const joint = oldJoints.get(id);
      if (!joint) {
        add('MECHANICS_INVALID_REFERENCE', `刚体固定来源接头不存在：${id}`, { ...extra, jointId: id });
      } else if (joint.type !== 'glue') {
        add(
          'MECHANICS_FIXED_SOURCE_NOT_EXPLICIT',
          'G1 刚体固定来源必须是明确胶接；插接名称或备注不能代替固定证据。',
          { ...extra, jointId: id },
        );
      } else if (!body.partIds.includes(joint.partA) || !body.partIds.includes(joint.partB)) {
        add('MECHANICS_FIXED_SOURCE_OUTSIDE_BODY', '刚体内部胶接的两端必须都属于该刚体。', {
          ...extra,
          jointId: id,
        });
      } else {
        parent.set(root(joint.partB), root(joint.partA));
      }
    }
    if (new Set(body.partIds.map(root)).size > 1) {
      draft(
        'MECHANICS_DRAFT_BODY_FIXED_EVIDENCE',
        '多片刚体还没有完整的显式胶接连通证据；不能据此合并为受载刚体。',
        extra,
      );
    }
  }
  const member = (partId: string, bodyId: string, field: string, extra: Partial<Diagnostic>) => {
    if (checkPart(partId, field, extra) && partOwner.get(partId) !== bodyId) {
      add('MECHANICS_PART_NOT_BODY_MEMBER', `板件 ${partId} 不属于所声明的刚体 ${bodyId}。`, {
        ...extra,
        partId,
        field,
      });
    }
  };
  for (const shaft of data.shafts) {
    const extra = { shaftId: shaft.id, bodyId: shaft.bodyId };
    const prefix = `mechanics.shafts.${shaft.id}`;
    if (!bodies.has(shaft.bodyId)) {
      add('MECHANICS_INVALID_REFERENCE', '轴引用的刚体不存在。', { ...extra, field: `${prefix}.bodyId` });
    }
    unit(shaft.axis.axisUnit, `${prefix}.axis.axisUnit`, extra);
    unit(shaft.axis.zeroDirectionUnit, `${prefix}.axis.zeroDirectionUnit`, extra);
    if (Math.abs(dot(shaft.axis.axisUnit, shaft.axis.zeroDirectionUnit)) > UNIT_TOLERANCE) {
      add('MECHANICS_INVALID_AXIS', '轴角度零方向必须垂直于轴线。', {
        ...extra,
        field: `${prefix}.axis.zeroDirectionUnit`,
      });
    }
    for (const key of ['journalPartIds', 'corePartIds', 'hubPartIds', 'collarPartIds'] as const) {
      for (const id of shaft[key]) {
        member(id, shaft.bodyId, `${prefix}.${key}`, extra);
      }
    }
    if (!shaft.journalPartIds.length) {
      draft('MECHANICS_DRAFT_SHAFT_JOURNAL', '轴尚未指定真实叠片圆轴表面板件。', extra);
    }
  }
  const gearParts = new Set<string>();
  for (const gear of data.gears) {
    const extra = { gearId: gear.id, partId: gear.partId };
    const prefix = `mechanics.gears.${gear.id}`;
    checkPart(gear.partId, `${prefix}.partId`, extra);
    if (gearParts.has(gear.partId)) {
      add(
        'MECHANICS_GEAR_PART_REUSED',
        '同一真实板件不能拥有两个齿轮配方；叠片必须分别进入 Part/BOM。',
        extra,
      );
    }
    gearParts.add(gear.partId);
    if (gear.shaftId === null && !data.g2?.fixedGearBindings.some((binding) => binding.gearId === gear.id)) {
      draft('MECHANICS_DRAFT_GEAR_UNBOUND', '齿轮还没有绑定真实板件轴系。', extra);
    } else if (gear.shaftId !== null) {
      const shaft = shafts.get(gear.shaftId);
      if (!shaft) {
        add('MECHANICS_INVALID_REFERENCE', '齿轮引用的轴不存在。', { ...extra, shaftId: gear.shaftId });
      } else {
        member(gear.partId, shaft.bodyId, `${prefix}.partId`, { ...extra, shaftId: shaft.id });
      }
    }
    if (gear.generation.attachment === 'detached') {
      draft(
        'MECHANICS_DRAFT_GEAR_DETACHED',
        '齿轮已解除参数关联；旧齿数和配方不能作为运动学与制造通过证据。',
        extra,
      );
    }
  }

  const bodyParent = new Map(data.bodies.map((body) => [body.id, body.id]));
  const bodyRoot = (id: string): string => {
    let next = id;
    while (bodyParent.has(next) && bodyParent.get(next) !== next) {
      next = bodyParent.get(next)!;
    }
    return next;
  };
  for (const joint of data.motionJoints) {
    const extra = { motionJointId: joint.id };
    const prefix = `mechanics.motionJoints.${joint.id}`;
    if (!bodies.has(joint.bodyAId) || !bodies.has(joint.bodyBId)) {
      add('MECHANICS_INVALID_REFERENCE', '运动副必须引用两个存在的刚体。', { ...extra, field: prefix });
    }
    if (joint.bodyAId === joint.bodyBId) {
      add('MECHANICS_SELF_JOINT', '运动副两端不能是同一个刚体。', extra);
    }
    if (joint.type === 'fixed') {
      if (!joint.sourceJointIds.length) {
        draft(
          'MECHANICS_DRAFT_FIXED_EVIDENCE',
          '固定副尚未指定真实胶接来源；空记录不会构成固定证据。',
          extra,
        );
      }
      for (const id of joint.sourceJointIds) {
        const source = oldJoints.get(id);
        if (!source) {
          add('MECHANICS_INVALID_REFERENCE', '固定副的原始胶接不存在。', { ...extra, jointId: id });
        } else if (source.type !== 'glue') {
          add('MECHANICS_FIXED_SOURCE_NOT_EXPLICIT', '固定副只能引用明确胶接，不能读取接头名称推断硬锁。', {
            ...extra,
            jointId: id,
          });
        } else if (!(
          (partOwner.get(source.partA) === joint.bodyAId && partOwner.get(source.partB) === joint.bodyBId) ||
          (partOwner.get(source.partB) === joint.bodyAId && partOwner.get(source.partA) === joint.bodyBId)
        )) {
          add('MECHANICS_FIXED_SOURCE_WRONG_BODIES', '固定胶接两端与固定副刚体不一致。', {
            ...extra,
            jointId: id,
          });
        }
      }
      // Declared fixed DOF is checked for contradictions here; geometry validity
      // is a separate readiness gate and must precede actual rigid-body merging.
      if (bodies.has(joint.bodyAId) && bodies.has(joint.bodyBId)) {
        bodyParent.set(bodyRoot(joint.bodyBId), bodyRoot(joint.bodyAId));
      }
      continue;
    }
    unit(joint.axisAUnit, `${prefix}.axisAUnit`, extra);
    unit(joint.axisBUnit, `${prefix}.axisBUnit`, extra);
    const limits = joint.type === 'revolute' ? joint.limitsRad : joint.limitsMm;
    if (limits && limits[0] >= limits[1]) {
      add('MECHANICS_INVALID_LIMITS', '运动范围下限必须小于上限；固定关系请使用 fixed。', extra);
    }
    if (joint.type === 'revolute') {
      for (const [index, seat] of joint.bearingSeats.entries()) {
        const field = `${prefix}.bearingSeats.${index}`;
        member(seat.supportPartId, joint.bodyAId, `${field}.supportPartId`, extra);
        const support = parts.get(seat.supportPartId);
        if (support && seat.holeIndex >= support.holes.length) {
          add('MECHANICS_INVALID_HOLE_REFERENCE', '轴承座引用的真实孔索引不存在；不能自动改指向其它孔。', {
            ...extra,
            partId: support.id,
            field: `${field}.holeIndex`,
          });
        }
        for (const id of seat.journalPartIds) {
          member(id, joint.bodyBId, `${field}.journalPartIds`, extra);
        }
        if (!seat.journalPartIds.length) {
          draft('MECHANICS_DRAFT_BEARING_JOURNAL', '轴承孔尚未关联实际穿孔的轴表面板件。', extra);
        }
      }
      for (const [index, stop] of joint.axialStops.entries()) {
        member(stop.movingPartId, joint.bodyBId, `${prefix}.axialStops.${index}.movingPartId`, extra);
        member(stop.supportPartId, joint.bodyAId, `${prefix}.axialStops.${index}.supportPartId`, extra);
      }
      if (
        !joint.bearingSeats.length ||
        !['negative', 'positive'].every((direction) =>
          joint.axialStops.some((stop) => stop.direction === direction),
        )
      ) {
        draft('MECHANICS_DRAFT_REVOLUTE_SUPPORT', '转动副还缺真实轴承孔或两个方向的轴向限位证据。', extra);
      }
    } else {
      for (const id of joint.guidePartIds) {
        member(id, joint.bodyAId, `${prefix}.guidePartIds`, extra);
      }
      for (const id of joint.movingPartIds) {
        member(id, joint.bodyBId, `${prefix}.movingPartIds`, extra);
      }
      if (!joint.guidePartIds.length || !joint.movingPartIds.length) {
        draft('MECHANICS_DRAFT_PRISMATIC_GUIDE', '滑动副还缺真实导轨或滑块板件。', extra);
      }
    }
  }

  const shaftParent = new Map(data.shafts.map((shaft) => [shaft.id, shaft.id]));
  for (const joint of data.motionJoints) {
    if (joint.type !== 'fixed' && bodyRoot(joint.bodyAId) === bodyRoot(joint.bodyBId)) {
      add(
        'MECHANICS_DOF_FIXED_TOGETHER',
        '运动副两端已由显式 fixed 关系固定为同一刚体，不能同时保留转动或滑动自由度。',
        { motionJointId: joint.id },
      );
    }
  }
  const shaftRoot = (id: string): string => {
    let next = id;
    while (shaftParent.has(next) && shaftParent.get(next) !== next) {
      next = shaftParent.get(next)!;
    }
    return next;
  };
  const firstShaftForBody = new Map<string, string>();
  for (const shaft of data.shafts) {
    const rigidBody = bodyRoot(shaft.bodyId);
    const previous = firstShaftForBody.get(rigidBody);
    if (previous) {
      shaftParent.set(shaftRoot(shaft.id), shaftRoot(previous));
    } else {
      firstShaftForBody.set(rigidBody, shaft.id);
    }
  }
  const meshPairs = new Set<string>();
  for (const mesh of data.meshes) {
    const a = gears.get(mesh.gearAId);
    const b = gears.get(mesh.gearBId);
    const extra = { field: `mechanics.meshes.${mesh.id}` };
    if (!a || !b) {
      add('MECHANICS_INVALID_REFERENCE', '啮合引用的齿轮不存在。', extra);
      continue;
    }
    if (a.id === b.id) {
      add('MECHANICS_SELF_MESH', '齿轮不能与自己啮合。', { ...extra, gearId: a.id });
    }
    const pair = [a.id, b.id].sort().join('\u0000');
    if (meshPairs.has(pair)) {
      add('MECHANICS_DUPLICATE_MESH', '同一对齿轮已存在啮合关系。', extra);
    }
    meshPairs.add(pair);
    if (
      Math.abs(a.parameters.moduleMm - b.parameters.moduleMm) > 1e-9 ||
      Math.abs(a.parameters.pressureAngleDeg - b.parameters.pressureAngleDeg) > 1e-9
    ) {
      draft('MECHANICS_DRAFT_MESH_PARAMETERS', '配对齿轮的模数或压力角不同，尚不能认定有效啮合。', extra);
    }
    const sa = a.shaftId && shafts.get(a.shaftId);
    const sb = b.shaftId && shafts.get(b.shaftId);
    if (!sa || !sb) {
      draft('MECHANICS_DRAFT_MESH_UNBOUND', '啮合双方必须先绑定真实轴系。', extra);
      continue;
    }
    if (bodyRoot(sa.bodyId) === bodyRoot(sb.bodyId)) {
      add(
        'MECHANICS_EXTERNAL_MESH_FIXED_TOGETHER',
        '外啮合两轮被声明为同一固定刚体，无法保留相反转动自由度。',
        extra,
      );
    }
    shaftParent.set(shaftRoot(sb.id), shaftRoot(sa.id));
  }
  const drivenComponents = new Map<string, string>();
  for (const drive of data.drives) {
    const shaft = shafts.get(drive.shaftId);
    const joint = motionJoints.get(drive.jointId);
    const extra = { driveId: drive.id, shaftId: drive.shaftId, motionJointId: drive.jointId };
    try {
      getDriveVelocityGainPerSec(drive);
    } catch {
      add(
        'MECHANICS_INVALID_DRIVE_RESPONSE',
        '驱动响应须为有限正数（s⁻¹）；读取旧工程的省略字段不会写入默认值。',
        { ...extra, field: `mechanics.drives.${drive.id}.velocityGainPerSec` },
      );
    }
    if (!shaft || !joint) {
      add('MECHANICS_INVALID_REFERENCE', '驱动引用的轴或运动副不存在。', extra);
      continue;
    }
    if (joint.type !== 'revolute' || joint.bodyBId !== shaft.bodyId) {
      add('MECHANICS_DRIVE_DOF_MISMATCH', '旋转驱动必须对应所声明轴的转动副 bodyB。', extra);
    } else if (Math.abs(dot(joint.axisBUnit, shaft.axis.axisUnit)) < 1 - UNIT_TOLERANCE) {
      add('MECHANICS_DRIVE_DOF_MISMATCH', '驱动转动副与同一刚体局部轴的方向不一致。', extra);
    }
    const component = shaftRoot(shaft.id);
    if (drivenComponents.has(component)) {
      add(
        'MECHANICS_MULTIPLE_DRIVES',
        `同一传动组件存在第二个独立驱动（${drivenComponents.get(component)}）。`,
        extra,
      );
    } else {
      drivenComponents.set(component, drive.id);
    }
  }

  const joins = (joint: MotionJointRecord | undefined, a: string, b: string) =>
    joint && ((joint.bodyAId === a && joint.bodyBId === b) || (joint.bodyAId === b && joint.bodyBId === a));
  for (const link of data.sliderCranks) {
    const extra = { field: `mechanics.sliderCranks.${link.id}` };
    const shaft = shafts.get(link.crankShaftId);
    const crankPin = motionJoints.get(link.crankPinJointId);
    const sliderPin = motionJoints.get(link.sliderPinJointId);
    const guide = motionJoints.get(link.sliderGuideJointId);
    if (
      !shaft ||
      !bodies.has(link.rodBodyId) ||
      !bodies.has(link.sliderBodyId) ||
      !crankPin ||
      !sliderPin ||
      !guide
    ) {
      add('MECHANICS_INVALID_REFERENCE', '曲柄滑块引用的轴、刚体或关节不存在。', extra);
    } else {
      if (crankPin.type !== 'revolute' || !joins(crankPin, shaft.bodyId, link.rodBodyId)) {
        add('MECHANICS_LINKAGE_JOINT_MISMATCH', '曲柄销须真实连接曲柄轴刚体与连杆刚体。', {
          ...extra,
          motionJointId: crankPin.id,
        });
      }
      if (sliderPin.type !== 'revolute' || !joins(sliderPin, link.rodBodyId, link.sliderBodyId)) {
        add('MECHANICS_LINKAGE_JOINT_MISMATCH', '滑块销须真实连接连杆与滑块刚体。', {
          ...extra,
          motionJointId: sliderPin.id,
        });
      }
      if (guide.type !== 'prismatic' || guide.bodyBId !== link.sliderBodyId) {
        add('MECHANICS_LINKAGE_JOINT_MISMATCH', '滑块导轨必须是以滑块为 bodyB 的实际滑动副。', {
          ...extra,
          motionJointId: guide.id,
        });
      }
    }
    try {
      sliderCrankRange(link);
    } catch (error) {
      add('MECHANICS_INVALID_LINKAGE_RANGE', (error as Error).message, extra);
    }
  }

  for (const generated of data.generatedModules) {
    const extra = { generatedModuleId: generated.id };
    const prefix = `mechanics.generatedModules.${generated.id}`;
    for (const id of generated.partIds) {
      checkPart(id, `${prefix}.partIds`, extra);
    }
    if (!generated.partIds.includes(generated.referencePartId)) {
      add('MECHANICS_REFERENCE_PART_NOT_MEMBER', '生成模组的参考板件必须是实际成员。', {
        ...extra,
        partId: generated.referencePartId,
      });
    }
    checkPart(generated.referencePartId, `${prefix}.referencePartId`, extra);
    if (generated.moduleId !== null) {
      const module = modules.get(generated.moduleId);
      if (!module) {
        add('MECHANICS_INVALID_REFERENCE', '生成模组引用的界面模块不存在。', {
          ...extra,
          moduleId: generated.moduleId,
        });
      } else if (
        generated.partIds.some((id) => !module.partIds.includes(id) || parts.get(id)?.moduleId !== module.id)
      ) {
        add('MECHANICS_GENERATED_MODULE_MEMBERSHIP', '生成模组成员与界面模块归属不一致。', {
          ...extra,
          moduleId: module.id,
        });
      }
    }
    if (generated.recipe.stockId !== null && !stocks.has(generated.recipe.stockId)) {
      add('MECHANICS_INVALID_REFERENCE', '生成配方引用的生产板材不存在。', {
        ...extra,
        field: `${prefix}.recipe.stockId`,
      });
    }
    if (
      generated.attachment === 'parametric' &&
      generated.partIds.some(
        (id) => parts.has(id) && (parts.get(id)!.stockId ?? null) !== generated.recipe.stockId,
      )
    ) {
      add(
        'MECHANICS_GENERATED_STOCK_MISMATCH',
        '实际生成板件的生产板材与参数配方不一致；需要重新生成或解除参数关联。',
        extra,
      );
    }
    for (const id of generated.sourceJointIds) {
      const joint = oldJoints.get(id);
      if (!joint) {
        add('MECHANICS_INVALID_REFERENCE', '生成模组的原始连接不存在。', { ...extra, jointId: id });
      } else if (!generated.partIds.includes(joint.partA) || !generated.partIds.includes(joint.partB)) {
        add('MECHANICS_GENERATED_JOINT_MEMBERSHIP', '生成模组的连接两端必须是实际模组成员。', {
          ...extra,
          jointId: id,
        });
      }
    }
    const stamped = new Set<string>();
    for (const stamp of generated.partGeometryDigests) {
      if (!generated.partIds.includes(stamp.partId)) {
        add('MECHANICS_GENERATED_DIGEST_MEMBERSHIP', '几何摘要引用了模组外的板件。', {
          ...extra,
          partId: stamp.partId,
        });
      }
      if (stamped.has(stamp.partId)) {
        add('MECHANICS_GENERATED_DIGEST_DUPLICATE', '同一生成板件不能保存两个几何摘要。', {
          ...extra,
          partId: stamp.partId,
        });
      }
      stamped.add(stamp.partId);
    }
    if (generated.partIds.some((id) => !stamped.has(id))) {
      add(
        'MECHANICS_GENERATED_DIGEST_MISSING',
        '生成模组必须逐件保存几何摘要，不能漏掉叠片、销或挡圈。',
        extra,
      );
    }
  }
  for (const mechanism of data.mechanisms) {
    const extra = { mechanismId: mechanism.id };
    const collections = {
      bodyIds: bodies,
      shaftIds: shafts,
      gearIds: gears,
      meshIds: meshes,
      motionJointIds: motionJoints,
      driveIds: drives,
      sliderCrankIds: sliderCranks,
      generatedModuleIds: generatedModules,
    };
    for (const [key, collection] of Object.entries(collections)) {
      for (const id of mechanism[key as keyof typeof collections]) {
        if (!collection.has(id)) {
          add('MECHANICS_INVALID_REFERENCE', `机构成员 ${key} 不存在：${id}`, {
            ...extra,
            field: `mechanics.mechanisms.${mechanism.id}.${key}`,
          });
        }
      }
    }
    for (const id of mechanism.frameBodyIds) {
      if (!mechanism.bodyIds.includes(id) || !bodies.has(id)) {
        add('MECHANICS_FRAME_NOT_MEMBER', '机架必须是机构内的真实刚体成员。', { ...extra, bodyId: id });
      } else if (bodies.get(id)!.role !== 'frame') {
        add('MECHANICS_FRAME_ROLE_MISMATCH', 'frameBodyIds 必须引用 role=frame 的真实板件刚体。', {
          ...extra,
          bodyId: id,
        });
      }
    }
    const missing = new Set<string>();
    for (const id of mechanism.shaftIds) {
      const shaft = shafts.get(id);
      if (shaft && !mechanism.bodyIds.includes(shaft.bodyId)) {
        missing.add(shaft.bodyId);
      }
    }
    for (const id of mechanism.gearIds) {
      const gear = gears.get(id);
      if (gear?.shaftId && !mechanism.shaftIds.includes(gear.shaftId)) {
        missing.add(gear.shaftId);
      }
    }
    for (const id of mechanism.meshIds) {
      const mesh = meshes.get(id);
      if (mesh) {
        for (const gearId of [mesh.gearAId, mesh.gearBId]) {
          if (!mechanism.gearIds.includes(gearId)) {
            missing.add(gearId);
          }
        }
      }
    }
    for (const id of mechanism.motionJointIds) {
      const joint = motionJoints.get(id);
      if (joint) {
        for (const bodyId of [joint.bodyAId, joint.bodyBId]) {
          if (!mechanism.bodyIds.includes(bodyId)) {
            missing.add(bodyId);
          }
        }
      }
    }
    for (const id of mechanism.driveIds) {
      const drive = drives.get(id);
      if (drive) {
        if (!mechanism.shaftIds.includes(drive.shaftId)) {
          missing.add(drive.shaftId);
        }
        if (!mechanism.motionJointIds.includes(drive.jointId)) {
          missing.add(drive.jointId);
        }
      }
    }
    for (const id of mechanism.sliderCrankIds) {
      const link = sliderCranks.get(id);
      if (!link) {
        continue;
      }
      if (!mechanism.shaftIds.includes(link.crankShaftId)) {
        missing.add(link.crankShaftId);
      }
      for (const bodyId of [link.rodBodyId, link.sliderBodyId]) {
        if (!mechanism.bodyIds.includes(bodyId)) {
          missing.add(bodyId);
        }
      }
      for (const jointId of [link.crankPinJointId, link.sliderPinJointId, link.sliderGuideJointId]) {
        if (!mechanism.motionJointIds.includes(jointId)) {
          missing.add(jointId);
        }
      }
    }
    for (const id of mechanism.generatedModuleIds) {
      const generated = generatedModules.get(id);
      if (!generated) {
        continue;
      }
      for (const partId of generated.partIds) {
        const bodyId = partOwner.get(partId);
        if (!bodyId || !mechanism.bodyIds.includes(bodyId)) {
          missing.add(bodyId ?? partId);
        }
      }
    }
    if (missing.size) {
      draft('MECHANICS_DRAFT_MECHANISM_MEMBERS', `机构还缺少已引用的成员：${[...missing].join('、')}`, extra);
    }
    if (!mechanism.frameBodyIds.length || !mechanism.driveIds.length) {
      draft('MECHANICS_DRAFT_MECHANISM_INPUT', '机构还没有完整机架或输入驱动声明。', extra);
    }
  }
  const legacy = new Set<string>();
  for (const warning of data.migrationWarnings) {
    if (legacy.has(warning.jointId)) {
      add('MECHANICS_DUPLICATE_LEGACY_WARNING', '同一原始接头不能有两份迁移确认状态。', {
        jointId: warning.jointId,
      });
    }
    legacy.add(warning.jointId);
    if (!oldJoints.has(warning.jointId)) {
      add('MECHANICS_INVALID_REFERENCE', '迁移记录引用的原始接头不存在。', { jointId: warning.jointId });
    }
    if (warning.replacementMotionJointId !== null) {
      const replacement = motionJoints.get(warning.replacementMotionJointId);
      const source = oldJoints.get(warning.jointId);
      if (!replacement) {
        add('MECHANICS_INVALID_REFERENCE', '迁移记录引用的替代运动副不存在。', {
          jointId: warning.jointId,
          motionJointId: warning.replacementMotionJointId,
        });
      } else if (
        source &&
        !joins(replacement, partOwner.get(source.partA) ?? '', partOwner.get(source.partB) ?? '')
      ) {
        add('MECHANICS_LEGACY_REPLACEMENT_WRONG_BODIES', '迁移替代运动副与原接头实际板件所属刚体不一致。', {
          jointId: warning.jointId,
          motionJointId: replacement.id,
        });
      }
    }
    if (warning.state === 'unreviewed') {
      draft('MECHANICS_DRAFT_LEGACY_LOCK', '旧名称推断的刚性锁定尚未核验，不能当作新机构的真实固定。', {
        jointId: warning.jointId,
      });
    } else if (
      !warning.confirmationSourceDigest ||
      (warning.state === 'replaced-explicitly' && warning.replacementMotionJointId === null)
    ) {
      add('MECHANICS_LEGACY_CONFIRMATION_MISSING', '迁移确认必须保存有效来源摘要及明确替代关系。', {
        jointId: warning.jointId,
      });
    }
  }
  return [...diagnostics, ...validateMechanicsG2References(project)];
}

/** G2 structure/reference gate only. Exact saved SHA and nominal regeneration
 * are checked asynchronously by shared G2 commands/runtime, never presumed here. */
export function validateMechanicsG2References(project: Project): Diagnostic[] {
  const m = project.mechanics;
  const g = m?.g2;
  if (!m) {
    return [];
  }
  if (!g) {
    return m.mechanisms.flatMap((mechanism) =>
      G2_MEMBER_FIELDS.filter((field) => mechanism[field]?.length).map((field) => ({
        severity: 'error' as const,
        code: 'MECHANICS_INVALID_REFERENCE',
        message: '机构引用了不存在的G2成员',
        field: `mechanics.mechanisms.${mechanism.id}.${field}`,
      })),
    );
  }
  const diagnostics: Diagnostic[] = [];
  const add = (code: string, message: string, field: string, severity: 'error' | 'warning' = 'error') =>
    diagnostics.push({ code, message, field, severity });
  const parts = new Map(project.parts.map((p) => [p.id, p]));
  const bodies = new Map(m.bodies.map((b) => [b.id, b]));
  const shafts = new Map(m.shafts.map((s) => [s.id, s]));
  const gears = new Map(m.gears.map((x) => [x.id, x]));
  const joints = new Map(m.motionJoints.map((j) => [j.id, j]));
  const draft = (message: string, field: string) =>
    add('MECHANICS_DRAFT_G2_BINDING', message, field, 'warning');
  const exists = (list: Map<string, any>, id: string | null, label: string, field: string) => {
    if (id !== null && !list.has(id)) {
      add('MECHANICS_INVALID_REFERENCE', `${label}不存在：${id}`, field);
    }
    return id === null ? undefined : list.get(id);
  };
  const own = (partId: string, bodyId: string, field: string) => {
    const body = exists(bodies, bodyId, 'G2刚体', field);
    if (body && !body.partIds.includes(partId)) {
      add('MECHANICS_G2_PART_NOT_BODY_MEMBER', 'G2实际板件必须归属明确绑定的刚体', field);
    }
  };
  const profileParts = new Set<string>();
  for (const [collection, records] of Object.entries({
    internalGears: g.internalGears,
    racks: g.racks,
    cams: g.cams,
  }) as [
    string,
    ((typeof g.internalGears)[number] | (typeof g.racks)[number] | (typeof g.cams)[number])[],
  ][]) {
    for (const record of records) {
      const field = `mechanics.g2.${collection}.${record.id}`;
      const part = exists(parts, record.partId, 'G2真实板件', `${field}.partId`);
      if (profileParts.has(record.partId) || m.gears.some((x) => x.partId === record.partId)) {
        add('MECHANICS_G2_DUPLICATE_PROFILE_SOURCE', '一片板件不能同时拥有两个参数生成真源', field);
      }
      profileParts.add(record.partId);
      if (record.generation.attachment === 'detached') {
        add('MECHANICS_DRAFT_G2_DETACHED', '板件已解除参数关联，不能作为已验证机构运行', field, 'warning');
      }
      if (part) {
        try {
          const stock = getPartManufacturing(project, part);
          if ((part.stockId ?? null) !== record.stockId) {
            add('MECHANICS_DRAFT_G2_STOCK', '真实板材与来源绑定不一致，须再生或解除关联', field, 'warning');
          }
          if (Math.abs(part.thickness - stock.materialThickness) > 1e-9) {
            add('MECHANICS_DRAFT_G2_STOCK', '真实板厚与当前板材不一致，须重建或明确校核', field, 'warning');
          }
          if (
            record.parameters.minimumBridgeMm < stock.minBridge ||
            ('minimumFeatureMm' in record.parameters && record.parameters.minimumFeatureMm < stock.minFeature)
          ) {
            add('MECHANICS_DRAFT_G2_STOCK', '生成阈值低于当前板材工艺要求，须重新校核', field, 'warning');
          }
        } catch (error) {
          add('MECHANICS_INVALID_REFERENCE', (error as Error).message, field);
        }
      }
      if (record.type === 'rack') {
        exists(bodies, record.bodyId, '齿条刚体', `${field}.bodyId`);
        const joint = exists(joints, record.prismaticJointId, '真实滑动副', `${field}.prismaticJointId`);
        if (record.bodyId) {
          own(record.partId, record.bodyId, field);
        }
        if (!record.bodyId || !record.prismaticJointId) {
          draft('齿条尚缺实际刚体/滑轨绑定', field);
        }
        if (joint && (joint.type !== 'prismatic' || joint.bodyBId !== record.bodyId)) {
          add('MECHANICS_G2_DOF_MISMATCH', '齿条滑轨必须为该bodyB的真实prismatic副', field);
        }
      } else {
        if (record.shaftId && record.fixedBodyId) {
          add('MECHANICS_G2_DUAL_BINDING', '转轴和固定刚体绑定互斥，不能同时声明', field);
        }
        const shaft = exists(shafts, record.shaftId, 'G2实体轴', `${field}.shaftId`);
        exists(bodies, record.fixedBodyId, '固定实体刚体', `${field}.fixedBodyId`);
        if (shaft) {
          own(record.partId, shaft.bodyId, field);
        }
        if (record.fixedBodyId) {
          own(record.partId, record.fixedBodyId, field);
        }
        if (!record.shaftId && !record.fixedBodyId) {
          draft('旋转件尚未绑定真实板轴或固定刚体', field);
        }
        if (
          record.type === 'inline-roller-cam' &&
          !(g.camFollowers ?? []).some((follower) => follower.camId === record.id)
        ) {
          add(
            'MECHANICS_DRAFT_G2_CAM_CLOSURE',
            '外凸轮仍需明确真实滚轮、滑轨与回程力闭合；刀模生成不代表可运行',
            field,
            'warning',
          );
        }
      }
    }
  }
  const bound = new Set<string>();
  for (const binding of g.fixedGearBindings) {
    const field = `mechanics.g2.fixedGearBindings.${binding.id}`;
    const gear = exists(gears, binding.gearId, '外齿轮', field);
    exists(bodies, binding.fixedBodyId, '固定刚体', field);
    if (bound.has(binding.gearId)) {
      add('MECHANICS_G2_DUPLICATE_FIXED_BINDING', '同一外齿轮不能有两个固定绑定', field);
    }
    bound.add(binding.gearId);
    if (gear) {
      if (gear.shaftId !== null) {
        add('MECHANICS_G2_DUAL_BINDING', '固定外轮必须解除旧旋转轴绑定，不能造固定轴或双重绑定', field);
      }
      own(gear.partId, binding.fixedBodyId, field);
    }
  }
  const internals = new Map(g.internalGears.map((x) => [x.id, x]));
  const racks = new Map(g.racks.map((x) => [x.id, x]));
  const sameStandard = (a: any, b: any, field: string) => {
    if (
      a &&
      b &&
      (a.parameters.moduleMm !== b.parameters.moduleMm ||
        a.parameters.pressureAngleDeg !== b.parameters.pressureAngleDeg ||
        a.parameters.profileShift !== 0 ||
        b.parameters.profileShift !== 0)
    ) {
      add('MECHANICS_G2_NONSTANDARD_PAIR', '当前G2配对要求相同模数/压力角及零变位', field);
    }
  };
  const pairs = new Set<string>();
  for (const mesh of g.internalMeshes) {
    const field = `mechanics.g2.internalMeshes.${mesh.id}`;
    const a = exists(gears, mesh.pinionGearId, '外齿轮', field);
    const b = exists(internals, mesh.internalGearId, '内齿轮', field);
    sameStandard(a, b, field);
    if (a && b && a.parameters.teeth >= b.parameters.teeth) {
      add('MECHANICS_G2_INTERNAL_TOOTH_ORDER', '内齿数必须大于外齿数', field);
    }
    const pair = `internal:${mesh.pinionGearId}:${mesh.internalGearId}`;
    if (pairs.has(pair)) {
      add('MECHANICS_G2_DUPLICATE_COUPLER', '配对关系重复', field);
    }
    pairs.add(pair);
  }
  for (const mesh of g.rackMeshes) {
    const field = `mechanics.g2.rackMeshes.${mesh.id}`;
    const a = exists(gears, mesh.pinionGearId, '齿条外轮', field);
    const b = exists(racks, mesh.rackId, '真实齿条', field);
    sameStandard(a, b, field);
    const pair = `rack:${mesh.pinionGearId}:${mesh.rackId}`;
    if (pairs.has(pair)) {
      add('MECHANICS_G2_DUPLICATE_COUPLER', '配对关系重复', field);
    }
    pairs.add(pair);
  }
  for (const planetary of g.planetaries) {
    const field = `mechanics.g2.planetaries.${planetary.id}`;
    const sun = exists(gears, planetary.sunGearId, '太阳轮', field);
    const ring = exists(internals, planetary.ringGearId, '内齿圈', field);
    const carrier = exists(bodies, planetary.carrierBodyId, '实体轮架刚体', field);
    const carrierShaft = exists(shafts, planetary.carrierShaftId, '轮架板轴', field);
    const axis = exists(joints, planetary.carrierAxisJointId, '轮架轴副', field);
    sameStandard(sun, ring, field);
    if (planetary.inputMember === planetary.fixedMember) {
      add('MECHANICS_G2_FIXED_INPUT', '行星输入不能同时为固定成员', field);
    }
    if (carrierShaft && carrierShaft.bodyId !== planetary.carrierBodyId) {
      add('MECHANICS_G2_CARRIER_BINDING', '轮架轴必须属于实际轮架刚体', field);
    }
    if (
      axis &&
      (axis.type !== 'revolute' ||
        axis.bodyBId !== planetary.carrierBodyId ||
        bodies.get(axis.bodyAId)?.role !== 'frame')
    ) {
      add('MECHANICS_G2_CARRIER_BINDING', '轮架轴副须为实际机架bodyA到轮架bodyB的revolute', field);
    }
    if (planetary.fixedMember !== 'carrier' && (!carrierShaft || !axis)) {
      draft('可转轮架还缺实体板轴/轴副绑定', field);
    }
    if (
      planetary.fixedMember === 'sun' &&
      !g.fixedGearBindings.some((b) => b.gearId === planetary.sunGearId)
    ) {
      draft('固定太阳轮还缺实际固定刚体绑定', field);
    }
    if (planetary.fixedMember === 'ring' && ring && !ring.fixedBodyId) {
      draft('固定齿圈还缺实际固定刚体绑定', field);
    }
    if (planetary.fixedMember !== 'sun' && sun && !sun.shaftId) {
      draft('可转太阳轮还缺实体轴绑定', field);
    }
    if (planetary.fixedMember !== 'ring' && ring && !ring.shaftId) {
      draft('可转内圈还缺实体轴绑定', field);
    }
    const unique = new Set<string>();
    const uniqueShafts = new Set<string>();
    const uniqueJoints = new Set<string>();
    const toothCounts = new Set<number>();
    for (const planet of planetary.planets) {
      const gear = exists(gears, planet.gearId, '行星外轮', field);
      const shaft = exists(shafts, planet.shaftId, '行星板轴', field);
      const joint = exists(joints, planet.carrierJointId, '轮架行星轴副', field);
      const support = exists(parts, planet.carrierSupportPartId, '轮架真实孔板', field);
      if (uniqueShafts.has(planet.shaftId) || uniqueJoints.has(planet.carrierJointId)) {
        add('MECHANICS_G2_DUPLICATE_PLANET', '独立行星不能重复使用同一真实板轴或轴副', field);
      }
      uniqueShafts.add(planet.shaftId);
      uniqueJoints.add(planet.carrierJointId);
      if (unique.has(planet.gearId) || planet.gearId === planetary.sunGearId) {
        add('MECHANICS_G2_DUPLICATE_PLANET', '行星必须为互不重复且不等于太阳轮的真实齿轮', field);
      }
      unique.add(planet.gearId);
      sameStandard(sun, gear, field);
      if (gear) {
        toothCounts.add(gear.parameters.teeth);
        if (gear.shaftId !== planet.shaftId) {
          add('MECHANICS_G2_PLANET_BINDING', '行星齿轮必须绑定声明的真实行星轴', field);
        }
        if (sun && ring && sun.parameters.teeth + 2 * gear.parameters.teeth !== ring.parameters.teeth) {
          add('MECHANICS_G2_PLANET_TOOTH_COUNTS', '标准行星必须满足R=S+2P', field);
        }
      }
      if (support && !support.holes[planet.carrierHoleIndex]) {
        add('MECHANICS_G2_CARRIER_HOLE', '行星支撑必须引用真实现存孔洞', field);
      }
      if (carrier && !carrier.partIds.includes(planet.carrierSupportPartId)) {
        add('MECHANICS_G2_CARRIER_HOLE', '行星孔板必须归属真实轮架', field);
      }
      if (
        joint &&
        shaft &&
        (joint.type !== 'revolute' ||
          joint.bodyAId !== planetary.carrierBodyId ||
          joint.bodyBId !== shaft.bodyId)
      ) {
        add('MECHANICS_G2_PLANET_DOF', '行星轴副须真实连接轮架bodyA与行星轴bodyB', field);
      }
      if (
        joint?.type === 'revolute' &&
        !joint.bearingSeats.some(
          (seat: BearingSeat) =>
            seat.supportPartId === planet.carrierSupportPartId &&
            seat.holeIndex === planet.carrierHoleIndex &&
            shaft?.journalPartIds.some((id: string) => seat.journalPartIds.includes(id)),
        )
      ) {
        draft('行星轮架真实孔尚缺与所声明轴表面一致的轴承座证据', field);
      }
    }
    if (toothCounts.size > 1) {
      add('MECHANICS_G2_NONSTANDARD_PLANETS', '标准等距行星组要求行星齿数相同', field);
    }
    if (sun && ring && (sun.parameters.teeth + ring.parameters.teeth) % planetary.planets.length !== 0) {
      add('MECHANICS_G2_PLANET_PHASE_COMPATIBILITY', '等距行星组未满足(S+R)/N为整数的齿相条件', field);
    }
  }
  const cams = new Map(g.cams.map((item) => [item.id, item]));
  const followers = new Map((g.camFollowers ?? []).map((item) => [item.id, item]));
  const fourBars = new Map((g.fourBars ?? []).map((item) => [item.id, item]));
  const joins = (joint: any, a: string, b: string) =>
    joint && ((joint.bodyAId === a && joint.bodyBId === b) || (joint.bodyAId === b && joint.bodyBId === a));
  const followerBodies = new Set<string>();
  for (const follower of g.camFollowers ?? []) {
    const field = `mechanics.g2.camFollowers.${follower.id}`;
    const cam = exists(cams, follower.camId, '真实参数凸轮', field);
    const moving = exists(bodies, follower.followerBodyId, '从动板件刚体', field);
    const roller = exists(bodies, follower.rollerBodyId, '板件滚轮刚体', field);
    const shaft = exists(shafts, follower.rollerShaftId, '滚轮板轴', field);
    const guide = exists(joints, follower.guideJointId, '从动滑轨', field);
    const pin = exists(joints, follower.rollerJointId, '滚轮转动副', field);
    if (followerBodies.has(follower.followerBodyId)) {
      add('MECHANICS_G2_DUPLICATE_FOLLOWER', '同一从动刚体不能重复声明独立凸轮从动关系', field);
    }
    followerBodies.add(follower.followerBodyId);
    if (moving && roller && moving.id === roller.id) {
      add('MECHANICS_G2_ROLLER_DOF', '滚轮与从动滑块须为独立真实刚体，不能把自由滚轮焊住', field);
    }
    if (
      shaft &&
      (![follower.rollerBodyId, follower.followerBodyId].includes(shaft.bodyId) ||
        (pin && shaft.bodyId !== pin.bodyBId))
    ) {
      add('MECHANICS_G2_ROLLER_DOF', '声明板轴必须归属实际滚轮/从动一侧的轴表面bodyB，不可造隐藏轴', field);
    }
    for (const id of follower.rollerPartIds) {
      exists(parts, id, '真实可切滚轮片', field);
      own(id, follower.rollerBodyId, field);
    }
    if (guide && (guide.type !== 'prismatic' || guide.bodyBId !== follower.followerBodyId)) {
      add('MECHANICS_G2_FOLLOWER_GUIDE', '凸轮从动件须为真实滑动副bodyB', field);
    }
    if (pin && (pin.type !== 'revolute' || !joins(pin, follower.followerBodyId, follower.rollerBodyId))) {
      add(
        'MECHANICS_G2_ROLLER_DOF',
        '滚轮转动副须连接真实从动件与独立滚轮；轮孔/轴表面方向由真实轴承座证据明确',
        field,
      );
    }
    if (cam && !cam.shaftId) {
      draft('从动凸轮尚未绑定可转的真实板轴', field);
    }
    if (follower.rollerSpin === 'free') {
      add(
        'MECHANICS_DRAFT_G2_ROLLER_SPIN',
        '滚轮自由自转未被求解，不能默认冻结其角度或把位置预览当完整运动',
        field,
        'warning',
      );
    }
    if (follower.closure.type === 'unassigned') {
      add(
        'MECHANICS_DRAFT_G2_CAM_CLOSURE',
        '凸轮从动件尚未明确重力或真实捕获轨道回程闭合，未添加隐藏弹簧',
        field,
        'warning',
      );
    } else if (follower.closure.type === 'gravity') {
      if (Math.abs(Math.hypot(...follower.closure.gravityDirectionWorldUnit) - 1) > 1e-6) {
        add('MECHANICS_INVALID_AXIS', '重力方向须为非零单位世界向量', field);
      }
      if (
        follower.closure.gravityDirectionWorldUnit.some(
          (value, index) => Math.abs(value - [0, -1, 0][index]) > 1e-6,
        )
      ) {
        add(
          'MECHANICS_G2_GRAVITY_MISMATCH',
          '回程重力必须与工程实际世界-Y重力一致，不能通过元数据改变受载环境',
          field,
        );
      }
    } else {
      const closure = follower.closure;
      exists(bodies, closure.trackBodyId, '真实回程轨道刚体', field);
      for (const id of closure.trackPartIds) {
        exists(parts, id, '可切捕获轨道片', field);
        own(id, closure.trackBodyId, field);
      }
      for (const slot of closure.slots) {
        const support = exists(parts, slot.partId, '实际捕获槽板', field);
        if (!closure.trackPartIds.includes(slot.partId) || (support && !support.holes[slot.holeIndex])) {
          add('MECHANICS_G2_CAPTURE_SLOT', '捕获轨道必须引用其真实板件内现存闭合孔槽', field);
        }
      }
      const camBody = cam?.shaftId ? shafts.get(cam.shaftId)?.bodyId : cam?.fixedBodyId;
      if (camBody && closure.trackBodyId !== camBody) {
        draft('回程轨道须与凸轮保持经过实物固定核验的共同运动，当前刚体绑定尚待核验', field);
      }
    }
  }
  for (const link of g.fourBars ?? []) {
    const field = `mechanics.g2.fourBars.${link.id}`;
    const frame = exists(bodies, link.frameBodyId, '四杆机架', field);
    const input = exists(shafts, link.inputShaftId, '四杆输入板轴', field);
    const output = exists(shafts, link.outputShaftId, '四杆输出板轴', field);
    const coupler = exists(bodies, link.couplerBodyId, '真实双销连杆', field);
    const inputJoint = exists(joints, link.inputFrameJointId, '输入架轴副', field);
    const inputPin = exists(joints, link.inputCouplerJointId, '输入连杆销副', field);
    const outputPin = exists(joints, link.couplerOutputJointId, '连杆输出销副', field);
    const outputJoint = exists(joints, link.outputFrameJointId, '输出架轴副', field);
    if (frame && frame.role !== 'frame') {
      add('MECHANICS_G2_FOUR_BAR_FRAME', '四杆地杆必须是实际role=frame刚体', field);
    }
    if (
      input &&
      output &&
      coupler &&
      new Set([link.frameBodyId, input.bodyId, coupler.id, output.bodyId]).size !== 4
    ) {
      add('MECHANICS_G2_FOUR_BAR_BODY', '四根杆须为四个独立真实刚体，不可复用一根轴或焊成同体', field);
    }
    if (
      new Set([
        link.inputFrameJointId,
        link.inputCouplerJointId,
        link.couplerOutputJointId,
        link.outputFrameJointId,
      ]).size !== 4
    ) {
      add('MECHANICS_G2_FOUR_BAR_JOINT', '四杆须引用四个不同的真实转动副', field);
    }
    for (const joint of [inputJoint, inputPin, outputPin, outputJoint]) {
      if (joint && joint.type !== 'revolute') {
        add('MECHANICS_G2_FOUR_BAR_JOINT', '四杆四个连接必须是实际revolute自由度', field);
      }
    }
    if (
      input &&
      inputJoint &&
      (inputJoint.bodyAId !== link.frameBodyId || inputJoint.bodyBId !== input.bodyId)
    ) {
      add('MECHANICS_G2_FOUR_BAR_JOINT', '输入中心轴副须为机架bodyA到输入轴bodyB', field);
    }
    if (
      output &&
      outputJoint &&
      (outputJoint.bodyAId !== link.frameBodyId || outputJoint.bodyBId !== output.bodyId)
    ) {
      add('MECHANICS_G2_FOUR_BAR_JOINT', '输出中心轴副须为机架bodyA到输出轴bodyB', field);
    }
    if (
      (input && inputPin && !joins(inputPin, input.bodyId, link.couplerBodyId)) ||
      (output && outputPin && !joins(outputPin, link.couplerBodyId, output.bodyId))
    ) {
      add('MECHANICS_G2_FOUR_BAR_JOINT', '四杆连杆销必须连接声明的两侧真实刚体', field);
    }
    const lengths = [link.groundLengthMm, link.inputLengthMm, link.couplerLengthMm, link.outputLengthMm];
    const longest = Math.max(...lengths);
    if (longest >= lengths.reduce((a, b) => a + b, 0) - longest) {
      add('MECHANICS_G2_FOUR_BAR_DIMENSIONS', '四杆长度不能组成非退化闭合四边形', field);
    }
    if (link.inputAngleRangeRad[0] >= link.inputAngleRangeRad[1]) {
      add('MECHANICS_G2_FOUR_BAR_RANGE', '四杆工作角域下限必须小于上限，不能把一帧当完整工作范围', field);
    }
    if (
      m.drives.filter((drive) => drive.shaftId === link.inputShaftId || drive.shaftId === link.outputShaftId)
        .length > 1
    ) {
      add('MECHANICS_G2_MULTIPLE_DRIVES', '同一四杆组件不能由输入和输出轴同时独立驱动', field);
    }
  }
  const collections: Record<(typeof G2_MEMBER_FIELDS)[number], Array<{ id: string }>> = {
    internalGearIds: g.internalGears,
    rackIds: g.racks,
    camIds: g.cams,
    fixedGearBindingIds: g.fixedGearBindings,
    internalMeshIds: g.internalMeshes,
    rackMeshIds: g.rackMeshes,
    planetaryIds: g.planetaries,
    camFollowerIds: g.camFollowers ?? [],
    fourBarIds: g.fourBars ?? [],
  };
  for (const mechanism of m.mechanisms) {
    for (const field of G2_MEMBER_FIELDS) {
      for (const id of mechanism[field] ?? []) {
        if (!collections[field].some((x) => x.id === id)) {
          add(
            'MECHANICS_INVALID_REFERENCE',
            `机构G2成员不存在：${id}`,
            `mechanics.mechanisms.${mechanism.id}.${field}`,
          );
        }
      }
    }
    const missing = new Set<string>();
    const body = (id: string | null) => {
      if (id && !mechanism.bodyIds.includes(id)) {
        missing.add(id);
      }
    };
    const shaft = (id: string | null) => {
      if (id && !mechanism.shaftIds.includes(id)) {
        missing.add(id);
      }
    };
    const joint = (id: string | null) => {
      if (id && !mechanism.motionJointIds.includes(id)) {
        missing.add(id);
      }
    };
    for (const id of mechanism.internalGearIds ?? []) {
      const x = internals.get(id);
      if (x) {
        shaft(x.shaftId);
        body(x.fixedBodyId);
        if (x.shaftId) {
          body(shafts.get(x.shaftId)?.bodyId ?? null);
        }
      }
    }
    for (const id of mechanism.rackIds ?? []) {
      const x = racks.get(id);
      if (x) {
        body(x.bodyId);
        joint(x.prismaticJointId);
      }
    }
    for (const id of mechanism.camIds ?? []) {
      const x = g.cams.find((item) => item.id === id);
      if (x) {
        shaft(x.shaftId);
        body(x.fixedBodyId);
        if (x.shaftId) {
          body(shafts.get(x.shaftId)?.bodyId ?? null);
        }
      }
    }
    for (const id of mechanism.fixedGearBindingIds ?? []) {
      const x = g.fixedGearBindings.find((x) => x.id === id);
      if (x) {
        body(x.fixedBodyId);
        if (!mechanism.gearIds.includes(x.gearId)) {
          missing.add(x.gearId);
        }
      }
    }
    for (const id of mechanism.internalMeshIds ?? []) {
      const x = g.internalMeshes.find((x) => x.id === id);
      if (x) {
        if (!mechanism.gearIds.includes(x.pinionGearId)) {
          missing.add(x.pinionGearId);
        }
        if (!(mechanism.internalGearIds ?? []).includes(x.internalGearId)) {
          missing.add(x.internalGearId);
        }
      }
    }
    for (const id of mechanism.rackMeshIds ?? []) {
      const x = g.rackMeshes.find((x) => x.id === id);
      if (x) {
        if (!mechanism.gearIds.includes(x.pinionGearId)) {
          missing.add(x.pinionGearId);
        }
        if (!(mechanism.rackIds ?? []).includes(x.rackId)) {
          missing.add(x.rackId);
        }
      }
    }
    for (const id of mechanism.planetaryIds ?? []) {
      const x = g.planetaries.find((x) => x.id === id);
      if (x) {
        body(x.carrierBodyId);
        shaft(x.carrierShaftId);
        joint(x.carrierAxisJointId);
        if (!mechanism.gearIds.includes(x.sunGearId)) {
          missing.add(x.sunGearId);
        }
        if (!(mechanism.internalGearIds ?? []).includes(x.ringGearId)) {
          missing.add(x.ringGearId);
        }
        for (const p of x.planets) {
          if (!mechanism.gearIds.includes(p.gearId)) {
            missing.add(p.gearId);
          }
          shaft(p.shaftId);
          joint(p.carrierJointId);
          body(shafts.get(p.shaftId)?.bodyId ?? null);
        }
      }
    }
    for (const id of mechanism.camFollowerIds ?? []) {
      const x = followers.get(id);
      if (x) {
        if (!(mechanism.camIds ?? []).includes(x.camId)) {
          missing.add(x.camId);
        }
        body(x.followerBodyId);
        body(x.rollerBodyId);
        shaft(x.rollerShaftId);
        joint(x.guideJointId);
        joint(x.rollerJointId);
        if (x.closure.type === 'closed-track') {
          body(x.closure.trackBodyId);
        }
      }
    }
    for (const id of mechanism.fourBarIds ?? []) {
      const x = fourBars.get(id);
      if (x) {
        body(x.frameBodyId);
        body(x.couplerBodyId);
        shaft(x.inputShaftId);
        shaft(x.outputShaftId);
        body(shafts.get(x.inputShaftId)?.bodyId ?? null);
        body(shafts.get(x.outputShaftId)?.bodyId ?? null);
        for (const id of [
          x.inputFrameJointId,
          x.inputCouplerJointId,
          x.couplerOutputJointId,
          x.outputFrameJointId,
        ]) {
          joint(id);
        }
      }
    }
    if (missing.size) {
      add(
        'MECHANICS_DRAFT_G2_MEMBERS',
        `机构还缺G2已引用成员：${[...missing].join('、')}`,
        `mechanics.mechanisms.${mechanism.id}`,
        'warning',
      );
    }
  }
  return diagnostics;
}

/** Run/production gate for structural drafts only. True profile digest, bearing
 * geometry, complete-period collision and dynamics checks remain separate gates. */
export function validateMechanicsReadiness(project: Project): Diagnostic[] {
  return validateMechanics(project).map((diagnostic) =>
    diagnostic.severity === 'warning' && diagnostic.code.startsWith('MECHANICS_DRAFT_')
      ? { ...diagnostic, severity: 'error' as const }
      : diagnostic,
  );
}
