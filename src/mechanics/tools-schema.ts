import type { ToolDefinition } from '../core/types';
import {
  bodySchema,
  shaftSchema,
  gearMeshSchema,
  motionJointSchema,
  driveSchema,
  mechanismSchema,
  sliderCrankSchema,
  gearParametersSchema,
  boardModuleRecipeSchema,
  type MechanicsSchema,
} from './schema';

const id = { type: 'string', minLength: 1, maxLength: 256 };
const name = { type: 'string', minLength: 1, maxLength: 256 };
const num = { type: 'number' };
const bool = { type: 'boolean' };
const nullable = (s: MechanicsSchema) => ({ anyOf: [s, { type: 'null' }] });
const vec3 = { type: 'array', items: num, minItems: 3, maxItems: 3 };
const common = { projectId: id, expectedRevision: { type: 'integer', minimum: 0 } };
const page = {
  offset: { type: 'integer', minimum: 0 },
  limit: { type: 'integer', minimum: 1, maximum: 200 },
  includeGeometry: bool,
};
const object = (properties: Record<string, MechanicsSchema>, required: string[] = []) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  required,
});
const withoutId = (schema: MechanicsSchema, partial = false): MechanicsSchema => {
  if (schema.oneOf) {
    return { oneOf: schema.oneOf.map((branch: MechanicsSchema) => withoutId(branch, partial)) };
  }
  const { id: _id, ...properties } = schema.properties;
  return object(
    properties,
    partial ? [] : schema.required.filter((key: string) => key !== 'id' && key !== 'name'),
  );
};
const optionalGearParameters = object(gearParametersSchema.properties, ['teeth', 'moduleMm']);
const gearParameterChanges = object(gearParametersSchema.properties);

export const MECHANICS_TOOLS: ToolDefinition[] = [];
export const MECHANICS_CREATORS: Record<string, { primary: 'id'; outputs: string[] }> = {};
function tool(
  suffix: string,
  description: string,
  properties: Record<string, MechanicsSchema> = {},
  required: string[] = [],
  readOnly = false,
) {
  MECHANICS_TOOLS.push({
    name: `kap_${suffix}`,
    description,
    inputSchema: object({ ...common, ...properties }, ['projectId', ...required]),
    annotations: {
      readOnlyHint: readOnly,
      destructiveHint: /_delete$/.test(suffix),
      idempotentHint: readOnly,
      openWorldHint: false,
    },
  });
}

tool(
  'gear_preview',
  '只读预览真实可切渐开线齿轮，返回尺寸、曲线误差与诊断；includeGeometry=true 才返回刀模点，不创建工程或硬件。',
  { parameters: optionalGearParameters, stockId: nullable(id), includeGeometry: bool },
  ['parameters'],
  true,
);
tool(
  'gear_create',
  '创建参数齿轮及对应真实板件，厚度来自实际板材；允许未绑定轴的草稿，保存草稿不代表可运行或可生产。',
  {
    name,
    code: name,
    parameters: optionalGearParameters,
    stockId: nullable(id),
    materialId: id,
    moduleId: nullable(id),
    position: vec3,
    rotation: vec3,
    shaftId: nullable(id),
    phaseRad: num,
  },
  ['parameters'],
);
tool(
  'gear_update',
  '原子更新齿轮配方/绑定并重建同一板件刀模与 SHA-256 摘要；已解除关联的齿轮须明确 regenerate=true，锁定板件拒绝修改。',
  {
    gearId: id,
    changes: object({
      name,
      parameters: gearParameterChanges,
      shaftId: nullable(id),
      phaseRad: num,
      stockId: nullable(id),
      materialId: id,
      position: vec3,
      rotation: vec3,
    }),
    regenerate: bool,
  },
  ['gearId', 'changes'],
);
tool(
  'gear_detach',
  '明确解除齿轮参数关联后允许手改刀模，保留来源配方；解除后的形状不能作为已验证参数齿轮运行。',
  { gearId: id },
  ['gearId'],
);
tool(
  'gear_delete',
  '删除齿轮逻辑，默认保留真实板件；依赖默认拒绝，cascade=true 才删除逻辑依赖，deleteParts=true 才删除实际板件。',
  { gearId: id, cascade: bool, deleteParts: bool },
  ['gearId'],
);
tool(
  'gear_list',
  '分页读取齿轮，默认不返回轮廓/图片，includeGeometry=true 显式请求真实刀模。',
  page,
  [],
  true,
);
tool(
  'gear_get',
  '读取一个齿轮的配方、绑定、实际板件摘要；includeGeometry=true 才读取轮廓，摘要不替代运行制造检查。',
  { gearId: id, includeGeometry: bool },
  ['gearId'],
  true,
);
MECHANICS_CREATORS.kap_gear_create = { primary: 'id', outputs: ['gearId', 'partId', 'shaftId', 'bodyId'] };

const entities = [
  { kind: 'body', key: 'bodyId', label: '板件刚体', schema: bodySchema, outputs: ['bodyId', 'partIds'] },
  { kind: 'shaft', key: 'shaftId', label: '板件轴系', schema: shaftSchema, outputs: ['shaftId', 'bodyId'] },
  { kind: 'gear_mesh', key: 'meshId', label: '外齿啮合关系', schema: gearMeshSchema, outputs: ['meshId'] },
  {
    kind: 'motion_joint',
    key: 'motionJointId',
    label: '明确运动副',
    schema: motionJointSchema,
    outputs: ['motionJointId'],
  },
  { kind: 'drive', key: 'driveId', label: '有限输入驱动', schema: driveSchema, outputs: ['driveId'] },
  { kind: 'mechanism', key: 'mechanismId', label: '机构', schema: mechanismSchema, outputs: ['mechanismId'] },
  {
    kind: 'slider_crank',
    key: 'sliderCrankId',
    label: '曲柄滑块关系',
    schema: sliderCrankSchema,
    outputs: ['sliderCrankId'],
  },
] as const;
for (const entity of entities) {
  const creation = withoutId(entity.schema);
  const controlNote =
    entity.kind === 'drive'
      ? ' velocityGainPerSec可配置P速度响应（s^-1，有限正数）；省略使用40。实际速度由载荷和有限扭矩决定，不强制rpm。'
      : '';
  const creationRequired: Record<string, string[]> = {
    body: ['partIds'],
    shaft: ['bodyId', 'axis'],
    gear_mesh: ['gearAId', 'gearBId'],
    drive: ['shaftId', 'jointId', 'angularVelocityRadPerSec', 'torqueLimitNmm'],
    mechanism: [],
    slider_crank: [
      'crankShaftId',
      'rodBodyId',
      'sliderBodyId',
      'crankPinJointId',
      'sliderPinJointId',
      'sliderGuideJointId',
      'crankRadiusMm',
      'rodLengthMm',
    ],
  };
  if (creation.oneOf) {
    tool(`${entity.kind}_create`, `建立${entity.label}，只引用真实板件和明确约束，名称不构成固定证据。`);
    const branches = creation.oneOf.map((branch: MechanicsSchema) =>
      object({ ...common, ...branch.properties }, [
        'projectId',
        'type',
        'bodyAId',
        'bodyBId',
        ...(branch.properties.type.const === 'fixed'
          ? ['sourceJointIds']
          : branch.properties.type.const === 'prismatic'
            ? ['limitsMm']
            : []),
      ]),
    );
    const properties = Object.assign({}, ...branches.map((branch: MechanicsSchema) => branch.properties), {
      type: { enum: ['fixed', 'revolute', 'prismatic'] },
    });
    MECHANICS_TOOLS.at(-1)!.inputSchema = {
      ...object(properties, ['projectId', 'type', 'bodyAId', 'bodyBId']),
      oneOf: branches,
    };
  } else {
    tool(
      `${entity.kind}_create`,
      `建立${entity.label}，只引用真实板件和明确约束，名称不构成固定证据。${controlNote}`,
      creation.properties,
      creationRequired[entity.kind],
    );
  }
  const changes = withoutId(entity.schema, true);
  // name-only updates apply to all discriminants; final merged record is strictly validated.
  if (changes.oneOf) {
    changes.anyOf = changes.oneOf;
    delete changes.oneOf;
  }
  tool(
    `${entity.kind}_update`,
    `修改${entity.label}；检查全部实际引用和受影响板件锁定状态，不自动移动实体或固定到世界。${controlNote}`,
    { [entity.key]: id, changes },
    [entity.key, 'changes'],
  );
  tool(
    `${entity.kind}_delete`,
    `删除${entity.label}逻辑，依赖默认拒绝；cascade=true 明确清理逻辑依赖，实体板件保持不变。`,
    { [entity.key]: id, cascade: bool },
    [entity.key],
  );
  tool(
    `${entity.kind}_get`,
    `读取${entity.label}；默认紧凑结果，includeGeometry=true 才读取关联实际板件刀模。${controlNote}`,
    { [entity.key]: id, includeGeometry: bool },
    [entity.key],
    true,
  );
  tool(`${entity.kind}_list`, `分页读取${entity.label}，默认不含轮廓/图片。`, page, [], true);
  MECHANICS_CREATORS[`kap_${entity.kind}_create`] = { primary: 'id', outputs: [...entity.outputs] };
}
tool(
  'mechanism_query_graph',
  '读取机构成员、明确连接、传动关系与草稿缺项；不更改 Part、不把分组当作实物连接。',
  { mechanismId: id },
  ['mechanismId'],
  true,
);
tool(
  'mechanism_sample',
  '只读采样共享机构运行时，真实局部轴/关节/初始曲柄姿态与UI一致，返回角度/rpm/曲柄及世界销点。inputAngleDeltaRad是相对设计初态的输入角增量；旧inputAngleRad同义且两者互斥。partIds可请求少量实际位姿，否则不返回全量pose。理想运动学不计算受载摩擦或制造放行。',
  {
    mechanismId: id,
    timeSec: num,
    inputAngleDeltaRad: num,
    inputAngleRad: num,
    partIds: { type: 'array', items: id, minItems: 1, uniqueItems: true },
  },
  ['mechanismId'],
  true,
);
for (const kind of ['body', 'mechanism'] as const) {
  const key = `${kind}Id`;
  const target = kind === 'body' ? '刚体' : '机构';
  const parameters = { [key]: id, translation: vec3, rotation: vec3, pivot: vec3 };
  tool(
    `${kind}_transform`,
    `整体变换${target}的全部真实板件。translation是世界mm增量，rotation是世界XYZ度增量；默认绕材料包络中心，可指定世界pivot。跨边界实体连接/运动关系或部分生成模组明确拒绝，局部轴和关节锚点保持不变；全归属装配步骤方向同步旋转，镜头保持并提示重新取景。`,
    parameters,
    [key],
  );
  tool(
    `${kind}_transform_preview`,
    `只读查询${target}的实际整体变换范围、关联板件/轴副、锁定或外部关系及预测位姿。可不传增量仅查询范围；不写Part或历史，不将变换可执行视为生产通过。`,
    parameters,
    [key],
    true,
  );
}

const boardRecipeInput = {
  oneOf: boardModuleRecipeSchema.oneOf.map((branch: MechanicsSchema) => object(branch.properties, ['type'])),
};
const boardRecipeChanges = {
  anyOf: boardModuleRecipeSchema.oneOf.map((branch: MechanicsSchema) => object(branch.properties)),
};
tool(
  'board_mechanism_module_preview',
  '只读预览可切板件构件配方及真实叠片数量/连接接口；不会隐藏生成圆柱或把滑块焊到机架。',
  { recipe: boardRecipeInput, position: vec3, rotation: vec3, materialId: id, includeGeometry: bool },
  ['recipe'],
  true,
);
tool(
  'board_mechanism_module_create',
  '按实际板材厚度展开轴、孔座、环片、方芯销、曲柄、连杆或滑轨为真实板件与明确胶接；返回逐片ID、胶接组和连接接口，供AI继续分阶段建立运动副。',
  {
    name,
    recipe: boardRecipeInput,
    position: vec3,
    rotation: vec3,
    materialId: id,
    moduleId: nullable(id),
    createBodies: bool,
  },
  ['recipe'],
);
tool(
  'board_mechanism_module_get',
  '读取构件配方、真实逐片清单与当前放置下的连接接口；解除关联或摘要失配时保留可修复诊断。',
  { generatedModuleId: id, includeGeometry: bool },
  ['generatedModuleId'],
  true,
);
tool('board_mechanism_module_list', '分页读取板件构件配方与真实片件ID，默认不返回轮廓。', page, [], true);
tool(
  'board_mechanism_module_update',
  '原子重建参数构件，保留同语义板件ID并从当前基准板件推导放置；外部连接引用阻止移除其材料，手改构件须明确regenerate=true。',
  {
    generatedModuleId: id,
    changes: object({ name, recipe: boardRecipeChanges, materialId: id }),
    regenerate: bool,
  },
  ['generatedModuleId', 'changes'],
);
tool(
  'board_mechanism_module_detach',
  '明确解除整组板件的参数关联，允许手改刀模并保留配方来源；来源接口不等于已验证连接。',
  { generatedModuleId: id },
  ['generatedModuleId'],
);
tool(
  'board_mechanism_module_delete',
  '删除参数构件记录；默认保留物理Part，cascade=true 清理逻辑依赖，deleteParts=true 才删除真实板件与内部胶接。',
  { generatedModuleId: id, cascade: bool, deleteParts: bool },
  ['generatedModuleId'],
);
MECHANICS_CREATORS.kap_board_mechanism_module_create = {
  primary: 'id',
  outputs: [
    'generatedModuleId',
    'moduleId',
    'referencePartId',
    'partIds',
    'jointIds',
    'bodyIds',
    'bodyId',
    'frameBodyId',
    'sliderBodyId',
    'rotorBodyId',
    'linkBodyId',
    'journalPartIds',
    'corePartIds',
    'collarPartIds',
    'supportPartIds',
    'guidePartIds',
    'movingPartIds',
    'negativeStopPartId',
    'positiveStopPartId',
  ],
};
