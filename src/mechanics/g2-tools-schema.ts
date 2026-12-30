import type { ToolDefinition } from '../core/types';
import type { MechanicsSchema } from './schema';
import {
  g2Object,
  internalGearParametersSchema,
  rackParametersSchema,
  camParametersSchema,
  internalMeshRecordSchema,
  rackMeshRecordSchema,
  fixedGearBindingSchema,
  planetaryRecordSchema,
  camFollowerRecordSchema,
  fourBarRecordSchema,
} from './g2-schema';

const id = { type: 'string', minLength: 1, maxLength: 256 };
const num = { type: 'number' };
const bool = { type: 'boolean' };
const nullable = (schema: MechanicsSchema) => ({ anyOf: [schema, { type: 'null' }] });
const vec3 = { type: 'array', items: num, minItems: 3, maxItems: 3 };
const common = { projectId: id, expectedRevision: { type: 'integer', minimum: 0 } };
const page = {
  offset: { type: 'integer', minimum: 0 },
  limit: { type: 'integer', minimum: 1, maximum: 200 },
  includeGeometry: bool,
};
const object = (properties: Record<string, MechanicsSchema>, required: string[] = []) =>
  g2Object(properties, required);
export const G2_TOOLS: ToolDefinition[] = [];
export const G2_CREATORS: Record<string, { primary: 'id'; outputs: string[] }> = {};
function tool(
  suffix: string,
  description: string,
  properties: Record<string, MechanicsSchema>,
  required: string[] = [],
  readOnly = false,
) {
  G2_TOOLS.push({
    name: `kap_${suffix}`,
    description,
    inputSchema: object({ ...common, ...properties }, ['projectId', ...required]),
    annotations: {
      readOnlyHint: readOnly,
      destructiveHint: suffix.endsWith('_delete'),
      idempotentHint: readOnly,
      openWorldHint: false,
    },
  });
}
const profiles = [
  {
    kind: 'internal_gear',
    key: 'internalGearId',
    label: '真实内齿圈',
    parameters: internalGearParametersSchema,
    required: ['teeth', 'moduleMm'],
    bindings: { shaftId: nullable(id), fixedBodyId: nullable(id), phaseRad: num },
    outputs: ['internalGearId', 'partId', 'shaftId', 'bodyId'],
  },
  {
    kind: 'rack',
    key: 'rackId',
    label: '真实齿条',
    parameters: rackParametersSchema,
    required: ['teeth', 'moduleMm'],
    bindings: { bodyId: nullable(id), prismaticJointId: nullable(id) },
    outputs: ['rackId', 'partId', 'bodyId', 'prismaticJointId'],
  },
  {
    kind: 'cam',
    key: 'camId',
    label: '真实滚轮凸轮',
    parameters: camParametersSchema,
    required: ['baseRadiusMm', 'liftMm', 'rollerRadiusMm'],
    bindings: { shaftId: nullable(id), fixedBodyId: nullable(id), phaseRad: num },
    outputs: ['camId', 'partId', 'shaftId', 'bodyId'],
  },
] as const;
for (const entity of profiles) {
  const parameters = object(entity.parameters.properties, [...entity.required]);
  tool(
    `${entity.kind}_preview`,
    `只读预览${entity.label}的可切轮廓、板材阈值与诊断；不创建Part，预览不代表可运行或生产通过。`,
    { parameters, stockId: nullable(id), includeGeometry: bool },
    ['parameters'],
    true,
  );
  tool(
    `${entity.kind}_create`,
    `创建${entity.label}配方及唯一真实Part，板厚和最小制造特征来自实际板材；允许未绑定的可保存草稿，不生成隐藏轴或胶接。`,
    {
      name: id,
      code: id,
      parameters,
      stockId: nullable(id),
      materialId: id,
      moduleId: nullable(id),
      position: vec3,
      rotation: vec3,
      ...entity.bindings,
    },
    ['parameters'],
  );
  tool(
    `${entity.kind}_update`,
    `原子重建${entity.label}的同一实际Part与SHA摘要；手改/解除关联后需明确regenerate=true才覆盖刀模，全部受影响实体检查锁定。`,
    {
      [entity.key]: id,
      changes: object({
        name: id,
        parameters: object(entity.parameters.properties),
        stockId: nullable(id),
        materialId: id,
        position: vec3,
        rotation: vec3,
        ...entity.bindings,
      }),
      regenerate: bool,
    },
    [entity.key, 'changes'],
  );
  tool(
    `${entity.kind}_detach`,
    `明确解除${entity.label}参数关联并保留来源配方；解除后可手改实际刀模，不能据旧配方运行。`,
    { [entity.key]: id },
    [entity.key],
  );
  tool(
    `${entity.kind}_delete`,
    `删除${entity.label}记录，默认保留真实Part；依赖默认拒绝，cascade=true清理逻辑依赖，deleteParts=true才删真实材料。`,
    { [entity.key]: id, cascade: bool, deleteParts: bool },
    [entity.key],
  );
  tool(
    `${entity.kind}_get`,
    `读取${entity.label}的真实Part与配方SHA关联诊断；includeGeometry=true才返回实际刀模。`,
    { [entity.key]: id, includeGeometry: bool },
    [entity.key],
    true,
  );
  tool(`${entity.kind}_list`, `分页读取${entity.label}，默认不返回轮廓或图片。`, page, [], true);
  G2_CREATORS[`kap_${entity.kind}_create`] = { primary: 'id', outputs: [...entity.outputs] };
}
const relations = [
  {
    kind: 'fixed_gear_binding',
    key: 'fixedGearBindingId',
    label: '固定外齿轮实体绑定',
    schema: fixedGearBindingSchema,
    required: ['gearId', 'fixedBodyId'],
  },
  {
    kind: 'internal_mesh',
    key: 'internalMeshId',
    label: '内齿啮合',
    schema: internalMeshRecordSchema,
    required: ['pinionGearId', 'internalGearId'],
  },
  {
    kind: 'rack_mesh',
    key: 'rackMeshId',
    label: '齿条小齿轮啮合',
    schema: rackMeshRecordSchema,
    required: ['pinionGearId', 'rackId'],
  },
  {
    kind: 'planetary',
    key: 'planetaryId',
    label: '全板件行星组',
    schema: planetaryRecordSchema,
    required: ['sunGearId', 'ringGearId', 'carrierBodyId', 'inputMember', 'fixedMember', 'planets'],
  },
  {
    kind: 'cam_follower',
    key: 'camFollowerId',
    label: '全板件凸轮滚轮从动机构',
    schema: camFollowerRecordSchema,
    required: ['camId', 'followerBodyId', 'guideJointId', 'rollerBodyId', 'rollerPartIds', 'rollerJointId'],
  },
  {
    kind: 'four_bar',
    key: 'fourBarId',
    label: '全板件四杆机构',
    schema: fourBarRecordSchema,
    required: [
      'frameBodyId',
      'inputShaftId',
      'couplerBodyId',
      'outputShaftId',
      'inputFrameJointId',
      'inputCouplerJointId',
      'couplerOutputJointId',
      'outputFrameJointId',
      'groundLengthMm',
      'inputLengthMm',
      'couplerLengthMm',
      'outputLengthMm',
    ],
  },
] as const;
for (const entity of relations) {
  const { id: _id, ...properties } = entity.schema.properties;
  tool(
    `${entity.kind}_create`,
    `建立${entity.label}，只绑定存在的Part、刚体、轴和真实轴副；完整几何/周期与受载另行验收。`,
    properties,
    [...entity.required],
  );
  tool(
    `${entity.kind}_update`,
    `修改${entity.label}的明确引用，检查真实材料锁定和全部关系；不添加假轴、假轴承或假固定。`,
    { [entity.key]: id, changes: object(properties) },
    [entity.key, 'changes'],
  );
  tool(
    `${entity.kind}_delete`,
    `删除${entity.label}逻辑，依赖默认拒绝，cascade=true明确清理逻辑依赖和机构成员，保留真实材料。`,
    { [entity.key]: id, cascade: bool },
    [entity.key],
  );
  tool(
    `${entity.kind}_get`,
    `读取${entity.label}及真实引用；includeGeometry=true才返回关联Part刀模。`,
    { [entity.key]: id, includeGeometry: bool },
    [entity.key],
    true,
  );
  tool(`${entity.kind}_list`, `分页读取${entity.label}，保存记录不代表运行或生产通过。`, page, [], true);
  G2_CREATORS[`kap_${entity.kind}_create`] = { primary: 'id', outputs: [entity.key] };
  if (entity.kind === 'cam_follower' || entity.kind === 'four_bar') {
    tool(
      `${entity.kind}_preview`,
      `只读预览${entity.label}的真实引用及草稿缺项；不创建零件、固定关系或运行时姿态，不把未解自由度和未验完整工作域当作通过。`,
      { ...properties, includeGeometry: bool },
      [...entity.required],
      true,
    );
  }
}
