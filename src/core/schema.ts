import Ajv from 'ajv';
import { tutorialSettingsSchema } from './tutorial-settings';
import { physicsSettingsSchema, physicsProperties } from '../physics/schema';
import { mechanicsSchema } from '../mechanics/schema';
import { MECHANICS_TOOLS } from '../mechanics/tools-schema';
import { G2_TOOLS } from '../mechanics/g2-tools-schema';
import { EditorError, type ToolDefinition } from './types';

type Schema = Record<string, any>;
export const str: Schema = { type: 'string' };
const name: Schema = { type: 'string', minLength: 1, maxLength: 256 };
export const idSchema: Schema = { type: 'string', minLength: 1, maxLength: 256 };
const num: Schema = { type: 'number' };
const positive: Schema = { type: 'number', exclusiveMinimum: 0 };
const nonnegative: Schema = { type: 'number', minimum: 0 };
const bool: Schema = { type: 'boolean' };
const color: Schema = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' };
const nullable = (schema: Schema): Schema => ({ anyOf: [schema, { type: 'null' }] });
export const tuple = (n: number): Schema => ({ type: 'array', items: num, minItems: n, maxItems: n });
export const vec2 = tuple(2);
export const vec3 = tuple(3);
const arr = (items: Schema, minItems = 0): Schema => ({ type: 'array', items, minItems });
const ids: Schema = { ...arr(idSchema), uniqueItems: true };
export const objectSchema = (
  properties: Record<string, Schema>,
  required = Object.keys(properties),
): Schema => ({ type: 'object', additionalProperties: false, properties, required });
const choices = (...values: string[]): Schema => ({ enum: values });
export const ringSchema: Schema = { ...arr(vec2, 3), maxItems: 10000 };
const rings: Schema = { ...arr(ringSchema), maxItems: 1000 };
const printFeature = objectSchema(
  { type: choices('beam', 'line'), from: vec2, to: vec2, width: positive, color },
  ['type', 'from', 'to', 'width'],
);
export const partProperties = {
  name,
  code: str,
  outline: ringSchema,
  holes: rings,
  thickness: positive,
  position: vec3,
  rotation: vec3,
  moduleId: nullable(idSchema),
  materialId: idSchema,
  stockId: nullable(idSchema),
  visible: bool,
  locked: bool,
  notes: str,
  flipPrint: bool,
  printFeatures: arr(printFeature),
};
const filterMultiplier: Schema = { type: 'number', minimum: 0, maximum: 3 };
export const textureFiltersSchema = objectSchema(
  { brightness: filterMultiplier, contrast: filterMultiplier, saturation: filterMultiplier },
  [],
);
export const normalMapProperties = {
  source: choices('auto', 'normal', 'height', 'off'),
  assetId: nullable(idSchema),
  strength: { type: 'number', minimum: 0, maximum: 4 },
  convention: choices('opengl', 'directx'),
  heightMm: { type: 'number', minimum: 0.01, maximum: 10 },
  printEnabled: bool,
  printStrength: { type: 'number', minimum: 0, maximum: 1 },
  lightAzimuth: { type: 'number', minimum: -180, maximum: 180 },
  lightElevation: { type: 'number', minimum: 5, maximum: 90 },
};
export const normalMapSchema = objectSchema(normalMapProperties, []);
const positiveVec2: Schema = { type: 'array', items: positive, minItems: 2, maxItems: 2 };
export const textureLayerProperties = {
  name,
  assetId: idSchema,
  visible: bool,
  opacity: { type: 'number', minimum: 0, maximum: 1 },
  position: vec2,
  size: positiveVec2,
  rotation: num,
  flipX: bool,
  flipY: bool,
  fit: choices('contain', 'cover', 'stretch'),
};
export const textureLayerSchema = objectSchema({ id: idSchema, ...textureLayerProperties });
const textureLayersSchema = { ...arr(textureLayerSchema), maxItems: 32 };
export const materialProperties = {
  name,
  type: choices('paper', 'wood', 'brick', 'plaster', 'stone', 'roof', 'tile', 'image'),
  color,
  backColor: color,
  edgeColor: color,
  roughness: { type: 'number', minimum: 0, maximum: 1 },
  textureAssetId: nullable(idSchema),
  backTextureAssetId: nullable(idSchema),
  textureScale: vec2,
  textureRotation: num,
  textureOffset: vec2,
  backTextureScale: vec2,
  backTextureOffset: vec2,
  backTextureRotation: num,
  textureFilters: textureFiltersSchema,
  backTextureFilters: textureFiltersSchema,
  presetId: nullable(idSchema),
  backPresetId: nullable(idSchema),
  texturePeriodMm: positiveVec2,
  backTexturePeriodMm: positiveVec2,
  metalness: { type: 'number', minimum: 0, maximum: 1 },
  backRoughness: { type: 'number', minimum: 0, maximum: 1 },
  backMetalness: { type: 'number', minimum: 0, maximum: 1 },
  textureLayers: textureLayersSchema,
  backTextureLayers: textureLayersSchema,
  normalMap: normalMapSchema,
  backNormalMap: normalMapSchema,
};
const optionalMaterialFields = new Set([
  'textureOffset',
  'backTextureScale',
  'backTextureOffset',
  'backTextureRotation',
  'textureFilters',
  'backTextureFilters',
  'presetId',
  'backPresetId',
  'texturePeriodMm',
  'backTexturePeriodMm',
  'metalness',
  'backRoughness',
  'backMetalness',
  'textureLayers',
  'backTextureLayers',
  'normalMap',
  'backNormalMap',
]);
const moduleProperties = { name, color, partIds: ids, notes: str };
const jointProperties = {
  name,
  type: choices('tab-slot', 'cross-lap', 'glue'),
  partA: idSchema,
  partB: idSchema,
  anchorA: vec3,
  anchorB: vec3,
  clearance: nonnegative,
  notes: str,
  tab: objectSchema({ width: positive, depth: positive, direction: vec2 }),
};
const stepProperties = {
  name,
  partIds: ids,
  direction: vec3,
  distance: nonnegative,
  duration: positive,
  notes: str,
  cameraId: nullable(idSchema),
};
const cameraProperties = {
  name,
  position: vec3,
  target: vec3,
  projection: choices('perspective', 'orthographic'),
  zoom: positive,
};
export const settingsProperties = {
  tutorial: tutorialSettingsSchema,
  units: { const: 'mm' },
  defaultThickness: positive,
  clearance: nonnegative,
  gridSize: positive,
  snap: bool,
  background: color,
};
const assetProperties = {
  name,
  mime: choices('image/png', 'image/jpeg', 'image/webp'),
  dataUrl: {
    type: 'string',
    maxLength: 30_000_000,
    pattern: '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$',
  },
};
const partRequired = Object.keys(partProperties).filter(
  (k) => !['flipPrint', 'printFeatures', 'stockId'].includes(k),
);
const manufacturingProperties = {
  process: choices('die-cut', 'laser'),
  sheetWidth: { ...positive, maximum: 3000 },
  sheetHeight: { ...positive, maximum: 3000 },
  margin: nonnegative,
  spacing: nonnegative,
  bleed: nonnegative,
  kerf: nonnegative,
  fitClearance: nonnegative,
  minFeature: nonnegative,
  minBridge: nonnegative,
  printDpi: { type: 'integer', minimum: 72, maximum: 600 },
  duplexFlip: choices('long-edge', 'short-edge'),
  registrationMarks: bool,
  allowRotation: bool,
  materialName: name,
  materialThickness: positive,
  partLabels: bool,
  labelFontSizeMm: { type: 'number', minimum: 1.5, maximum: 8 },
};
export const manufacturingSchema: Schema = objectSchema(
  manufacturingProperties,
  Object.keys(manufacturingProperties).filter((key) => !['partLabels', 'labelFontSizeMm'].includes(key)),
);
export const manufacturingChangesSchema: Schema = objectSchema(manufacturingProperties, []);
export const stockSchema: Schema = objectSchema({ id: idSchema, name, manufacturing: manufacturingSchema });
export const layoutSchema: Schema = objectSchema(
  {
    placements: arr(
      objectSchema({
        partId: idSchema,
        sheet: { type: 'integer', minimum: 0 },
        x: num,
        y: num,
        rotation: { enum: [0, 90] },
      }),
    ),
    sheetCount: { type: 'integer', minimum: 0 },
    sourceRevision: { type: 'integer', minimum: 0 },
    sheetStockIds: arr(nullable(idSchema)),
  },
  ['placements', 'sheetCount', 'sourceRevision'],
);
const folderName = { ...name, pattern: '\\S' };
const folderSchema = objectSchema({
  id: idSchema,
  name: folderName,
  parentId: nullable(idSchema),
  partIds: ids,
});
const extensionsSchema = objectSchema(
  {
    requiredChecks: ids,
    recipes: arr(
      objectSchema({
        id: idSchema,
        provider: idSchema,
        version: name,
        command: idSchema,
        parameters: { type: 'object' },
        partIds: ids,
        fingerprint: str,
      }),
    ),
  },
  [],
);
const projectionRoot = { type: 'array', items: vec2, minItems: 2, maxItems: 2 };
const projectionFields = {
  id: idSchema,
  partA: idSchema,
  partB: idSchema,
  jointIds: ids,
  roots: arr(projectionRoot, 1),
  shapes: rings,
  voids: arr(rings),
  relative: objectSchema({ position: vec3, rotation: vec3 }),
  sourceThickness: positive,
  hostThickness: positive,
  clearance: nonnegative,
  stockFit: bool,
  stockKey: str,
  edge: bool,
  relief: bool,
  referenceOnly: bool,
  positioned: bool,
  cuts: rings,
  edgeBefore: ringSchema,
  edgeAfter: ringSchema,
};
const projectionSchema = objectSchema(
  projectionFields,
  Object.keys(projectionFields).filter((k) => k !== 'edgeBefore' && k !== 'edgeAfter'),
);
export const projectSchema: Schema = objectSchema(
  {
    schemaVersion: { const: 1 },
    id: idSchema,
    name,
    revision: { type: 'integer', minimum: 0 },
    createdAt: str,
    updatedAt: str,
    settings: objectSchema(
      settingsProperties,
      Object.keys(settingsProperties).filter((k) => k !== 'tutorial'),
    ),
    parts: arr(objectSchema({ id: idSchema, ...partProperties }, ['id', ...partRequired])),
    folders: arr(folderSchema),
    projections: arr(projectionSchema),
    modules: arr(objectSchema({ id: idSchema, ...moduleProperties })),
    joints: arr(
      objectSchema({ id: idSchema, ...jointProperties }, [
        'id',
        ...Object.keys(jointProperties).filter((k) => k !== 'tab'),
      ]),
    ),
    materials: arr(
      objectSchema({ id: idSchema, ...materialProperties }, [
        'id',
        ...Object.keys(materialProperties).filter((k) => !optionalMaterialFields.has(k)),
      ]),
    ),
    assets: arr(objectSchema({ id: idSchema, ...assetProperties })),
    steps: arr(objectSchema({ id: idSchema, ...stepProperties })),
    cameras: arr(objectSchema({ id: idSchema, ...cameraProperties })),
    manufacturing: manufacturingSchema,
    stocks: arr(stockSchema),
    layout: layoutSchema,
    physics: physicsSettingsSchema,
    mechanics: mechanicsSchema,
    extensions: extensionsSchema,
  },
  [
    'schemaVersion',
    'id',
    'name',
    'revision',
    'createdAt',
    'updatedAt',
    'settings',
    'parts',
    'modules',
    'joints',
    'materials',
    'assets',
    'steps',
    'cameras',
  ],
);
export const viewProperties = {
  mode: choices('3d', '2d', 'split'),
  tool: choices('select', 'translate', 'rotate', 'scale'),
  space: choices('world', 'local'),
  materialMode: choices('printed', 'paper', 'modules'),
  explosion: { type: 'number', minimum: 0, maximum: 1 },
  labels: bool,
  grid: bool,
  cameraId: nullable(idSchema),
  autoSelect: bool,
  showTransform: bool,
  mechanismGuides: bool,
};
export const playbackProperties = { playing: bool, time: nonnegative, stepId: nullable(idSchema) };
export const workspaceSchema = objectSchema({
  projects: arr(projectSchema),
  activeProjectId: nullable(idSchema),
  selection: ids,
  view: objectSchema(
    viewProperties,
    Object.keys(viewProperties).filter(
      (k) => k !== 'autoSelect' && k !== 'showTransform' && k !== 'mechanismGuides',
    ),
  ),
  playback: objectSchema(playbackProperties),
});

export const DOMAIN_TOOLS: ToolDefinition[] = [];
function tool(
  suffix: string,
  description: string,
  properties: Record<string, Schema> = {},
  required: string[] = [],
  readOnly = false,
  project = true,
) {
  const common = project
    ? { projectId: idSchema, ...(!readOnly ? { expectedRevision: { type: 'integer', minimum: 0 } } : {}) }
    : {};
  DOMAIN_TOOLS.push({
    name: `kap_${suffix}`,
    description,
    inputSchema: objectSchema({ ...common, ...properties }, [...(project ? ['projectId'] : []), ...required]),
    annotations: {
      readOnlyHint: readOnly,
      destructiveHint: !readOnly && /(delete|close|import_data)/.test(suffix),
      idempotentHint: readOnly,
      openWorldHint: false,
    },
  });
}
tool('get_state', '读取工程、选择、视图与播放状态。', {}, [], true, false);
export const discoveryFields = {
  query: { type: 'string', maxLength: 256, description: '按工具名、用途或中英文关键词筛选，空格分隔。' },
  names: { type: 'array', items: idSchema, uniqueItems: true, minItems: 1 },
  stageable: bool,
  batchable: bool,
  readOnly: bool,
  includeSchema: bool,
  offset: { type: 'integer', minimum: 0 },
  limit: { type: 'integer', minimum: 1 },
};
tool(
  'get_capabilities',
  '查询当前工具目录及事务能力。无参数保留完整 Schema，建议优先 kap_tool_search。',
  discoveryFields,
  [],
  true,
  false,
);
tool('project_create', '新建空白毫米工程并激活。', { name }, [], false, false);
tool('project_list', '列出已打开工程。', {}, [], true, false);
tool('project_get', '读取指定工程的完整数据。', {}, [], true);
tool(
  'project_update',
  '更新工程名称、制造/物理参数或排版数据。',
  {
    changes: objectSchema(
      {
        name,
        manufacturing: manufacturingSchema,
        layout: layoutSchema,
        physics: physicsSettingsSchema,
        extensions: extensionsSchema,
      },
      [],
    ),
  },
  ['changes'],
);
tool('project_activate', '激活指定工程。');
tool('project_close', '关闭指定工程；未保存状态由调用方提示。');
tool(
  'project_import_data',
  '载入现有完整工程数据，保留工程与实体ID；同ID工程需要明确replace。整包一次出现，不用于默认逐层建模；创建产品优先按层调用kap_edit_stage。',
  {
    project: projectSchema,
    projectId: idSchema,
    replace: bool,
    expectedRevision: { type: 'integer', minimum: 0 },
  },
  ['project'],
  false,
  false,
);
tool('project_validate', '检查工程结构、轮廓、引用和连接。', {}, [], true);
tool(
  'part_create',
  '创建矩形、圆形或任意多边形薄板；角度为XYZ欧拉度。stockId 指定物理生产板材，省略/null 使用默认板材；省略 thickness 时随所选板材厚度，materialId 仅控制外观。',
  {
    ...partProperties,
    shape: choices('rectangle', 'circle', 'polygon'),
    width: positive,
    height: positive,
    radius: positive,
    segments: { type: 'integer', minimum: 8, maximum: 256 },
  },
  [],
);
for (const entity of ['part', 'module', 'joint', 'material', 'asset', 'step', 'camera']) {
  const idKey = `${entity}Id`;
  tool(`${entity}_list`, `列出工程中的${entity}对象。`, {}, [], true);
  tool(`${entity}_get`, `读取指定${entity}对象。`, { [idKey]: idSchema }, [idKey], true);
  tool(`${entity}_delete`, `删除指定${entity}，检查或清理关联引用。`, { [idKey]: idSchema }, [idKey]);
}
tool(
  'part_update',
  '更新零件属性；锁定零件仅允许单独解锁。修改 stockId 时自动同步所选生产板材厚度，除非同时明确 thickness；孔槽/连接不自动修改，生产前需重新检查。',
  { partId: idSchema, changes: objectSchema(partProperties, []) },
  ['partId', 'changes'],
);
tool(
  'stock_list',
  '列出工程生产板材、完整制造参数及已分配零件。第一项 id:null 表示工程默认板材；外观材质球与物理板材相互独立。',
  {},
  [],
  true,
);
tool(
  'stock_get',
  '读取一款生产板材及已分配零件；stockId:null 读取工程默认板材。',
  { stockId: nullable(idSchema) },
  ['stockId'],
  true,
);
tool(
  'stock_create',
  '创建独立生产板材，manufacturing 可部分指定，未指定项从工程默认板材复制，后续互不联动。name 与 manufacturing.materialName 同步；返回 id 可供阶段别名引用。',
  { name, manufacturing: manufacturingChangesSchema },
  [],
);
tool(
  'stock_update',
  '更新板材名称或部分制造参数；stockId:null 编辑默认板材。默认同步已绑定零件的实际厚度，syncThickness:false 保留现有厚度并由生产检查检查匹配。影响锁定零件时整体拒绝；不改变孔槽、接头或位置，厚度变化后需重检连接。旧排版失效。',
  {
    stockId: nullable(idSchema),
    changes: objectSchema({ name, manufacturing: manufacturingChangesSchema }, []),
    syncThickness: bool,
  },
  ['stockId', 'changes'],
);
tool(
  'stock_assign',
  '给已有零件分配物理生产板材；stockId:null 使用默认板材。partIds 或 moduleId 二选一；moduleId 仅作用于当前模块成员，不影响未来加入的零件。默认同步实际厚度，syncThickness:false 保留厚度供预检；不改孔槽/接头/位置，有锁定成员整体失败，旧排版失效。',
  { stockId: nullable(idSchema), partIds: { ...ids, minItems: 1 }, moduleId: idSchema, syncThickness: bool },
  ['stockId'],
);
tool(
  'stock_delete',
  '删除自定义板材；被零件引用时必须明确 replacementStockId（null 为默认板材），先原子重分配并默认同步实际厚度，再删除。不能删除默认板材，有锁定引用零件时失败；syncThickness:false 保留厚度供生产预检。',
  { stockId: idSchema, replacementStockId: nullable(idSchema), syncThickness: bool },
  ['stockId'],
);
tool('part_duplicate', '复制零件并生成新ID。', { partId: idSchema, name, offset: vec3 }, ['partId']);
tool(
  'part_transform',
  '设置或增量修改位姿；增量旋转按world/local空间组合。',
  { partId: idSchema, position: vec3, rotation: vec3, relative: bool, space: choices('world', 'local') },
  ['partId'],
);
tool(
  'part_resize',
  '按包围盒缩放轮廓、孔洞和接头本地锚点，板厚单独指定。',
  { partId: idSchema, width: positive, height: positive, thickness: positive },
  ['partId'],
);
tool('profile_set', '替换外轮廓和可选孔洞。', { partId: idSchema, outline: ringSchema, holes: rings }, [
  'partId',
  'outline',
]);
const vertex = {
  partId: idSchema,
  ring: choices('outline', 'hole'),
  holeIndex: { type: 'integer', minimum: 0 },
  index: { type: 'integer', minimum: 0 },
};
tool('profile_vertex_add', '插入轮廓顶点。', { ...vertex, point: vec2 }, ['partId', 'index', 'point']);
tool('profile_vertex_update', '更新轮廓顶点。', { ...vertex, point: vec2 }, ['partId', 'index', 'point']);
tool('profile_vertex_remove', '删除轮廓顶点。', vertex, ['partId', 'index']);
tool('profile_hole_add', '增加严格位于外轮廓内的孔。', { partId: idSchema, outline: ringSchema }, [
  'partId',
  'outline',
]);
tool(
  'profile_hole_update',
  '替换孔洞轮廓。',
  { partId: idSchema, holeIndex: { type: 'integer', minimum: 0 }, outline: ringSchema },
  ['partId', 'holeIndex', 'outline'],
);
tool('profile_hole_delete', '删除孔洞。', { partId: idSchema, holeIndex: { type: 'integer', minimum: 0 } }, [
  'partId',
  'holeIndex',
]);
tool(
  'profile_boolean',
  '对二维轮廓进行并集或差集；拒绝分离零件。',
  { partId: idSchema, operation: choices('union', 'difference'), polygon: ringSchema },
  ['partId', 'operation', 'polygon'],
);
for (const kind of ['tab', 'slot']) {
  tool(
    `profile_${kind}_add`,
    kind === 'tab' ? '将矩形插舌与零件并为一片。' : '用矩形差集生成内部槽或边缘半槽。',
    { partId: idSchema, center: vec2, width: positive, depth: positive, angle: num },
    ['partId', 'center', 'width', 'depth'],
  );
}
for (const [entity, props] of Object.entries({
  module: moduleProperties,
  joint: jointProperties,
  material: materialProperties,
  step: stepProperties,
  camera: cameraProperties,
})) {
  const required = entity === 'joint' ? ['partA', 'partB'] : [];
  tool(
    `${entity}_create`,
    entity === 'joint'
      ? '记录两个零件间的已有连接或点胶，不修改几何。新开孔并生成插舌用 kap_connector_create。'
      : `创建${entity}并生成稳定ID。`,
    props,
    required,
  );
  const updateProps = { ...props };
  if (entity === 'module') {
    delete (updateProps as any).partIds;
  }
  tool(
    `${entity}_update`,
    `更新${entity}属性。`,
    { [`${entity}Id`]: idSchema, changes: objectSchema(updateProps, []) },
    [`${entity}Id`, 'changes'],
  );
}
tool(
  'folder_list',
  '列出层级树的文件夹、上级 ID、直接成员 partIds 及根目录零件 rootPartIds。层级与生产模块独立。',
  {},
  [],
  true,
);
tool(
  'folder_create',
  '创建层级文件夹，parentId 为空时建在根目录。传入 partIds 可直接将零件编组，不改变模块和装配。',
  { name: folderName, parentId: nullable(idSchema), partIds: ids },
  ['name'],
);
tool('folder_update', '重命名层级文件夹。', { folderId: idSchema, name: folderName }, ['folderId', 'name']);
tool(
  'folder_move',
  '将 folderId 所指的整个文件夹，或 partIds 中的零件移到 parentId 指定的目录。二选一，parentId 为 null 时移至根目录。',
  { folderId: idSchema, partIds: { ...ids, minItems: 1 }, parentId: nullable(idSchema) },
  ['parentId'],
);
tool('folder_delete', '解散文件夹。其直属零件和子文件夹移回上一级，所有零件保留。', { folderId: idSchema }, [
  'folderId',
]);
tool(
  'folder_set_state',
  '整组显示、隐藏、锁定或解锁，包含全部子文件夹。一次仅指定 visible 或 locked。锁定零件需要先解锁才能修改可见性。',
  { folderId: idSchema, visible: bool, locked: bool },
  ['folderId'],
);
tool(
  'module_assign',
  '将零件分配到模块，null表示移出模块。',
  { moduleId: nullable(idSchema), partIds: ids },
  ['moduleId', 'partIds'],
);
tool('module_duplicate', '复制模块、其零件与内部接头。', { moduleId: idSchema, name, offset: vec3 }, [
  'moduleId',
]);
tool(
  'module_transform',
  '整体移动或旋转模块所有零件。rotation 是世界 XYZ 增量角度；先绕 pivot 旋转再加 translation，pivot 默认实际世界几何包围盒中心。保留零件本地轮廓和接头锚点；有锁定成员时整体失败，外部连接需重新检查。',
  { moduleId: idSchema, translation: vec3, rotation: vec3, pivot: vec3 },
  ['moduleId'],
);
tool(
  'joint_align',
  '移动一端使连接锚点重合，可选择对齐装配方向。',
  { jointId: idSchema, movingPart: choices('A', 'B'), alignRotation: bool },
  ['jointId'],
);
tool('joint_check', '检查连接锚点、方向以及可用的插舌截面。', { jointId: idSchema }, [], true);
tool('material_assign', '给指定零件应用材质。', { materialId: idSchema, partIds: ids }, [
  'materialId',
  'partIds',
]);
tool(
  'material_preset_list',
  '列出离线内置材质球。可按 category 分类和 search 关键词组合筛选；搜索“真实贴图 泥地”“实景 木板”可优先获取内置CC0实景PBR资源。search 匹配名称、ID、分类、用途说明、标签，空格分隔多个关键词且全部匹配，不区分大小写。返回稳定 id（用作 presetId）、用途/标签、毫米周期、粗糙度/金属度；实景资源还返回source来源许可及scan原始图尺寸/SHA，不含图片字节，不需要工程。',
  { category: name, search: { type: 'string', maxLength: 256 } },
  [],
  true,
  false,
);
tool(
  'material_preset_apply',
  '将内置材质基底应用于指定零件的物理正面、背面或双面（默认 both）；自动独立共享材质，保留图片图层和原始资源，重置所选面的基础贴图与 UV/滤镜及显式法线设置，恢复自动使用新基底法线。',
  { presetId: idSchema, partIds: { ...ids, minItems: 1 }, side: choices('front', 'back', 'both') },
  ['presetId', 'partIds'],
);
const textureLayerTarget = { partId: idSchema, side: choices('front', 'back') };
tool(
  'part_normal_get',
  '读取零件物理正面或背面的完整法线设置（默认 front），包含默认值、共享材质 ID 和 normalAvailable（是否已配置可用法线来源）；不返回图片字节。auto 若基底没有内置法线则 normalAvailable:false。法线只改变表面光照，printEnabled:true 且来源可用才将固定方向光影烘焙进印刷图，纸板不会变成真实浮雕。',
  textureLayerTarget,
  ['partId'],
  true,
);
tool(
  'part_normal_set',
  '更新零件所选物理面的法线设置，自动独立共享材质、保留另一面。source:auto 复用内置扫描材质法线；normal 必须提供已导入的 assetId；height 可用灰度资产或 assetId:null 从基底亮度估算；off 关闭。auto/off 保留但不使用 assetId，仍保护资源引用；明确 assetId:null 可解除。strength 0–4；convention 区分 OpenGL/DirectX；heightMm 0.01–10 为虚拟高度。printEnabled 默认 false，仅开启后按 printStrength、lightAzimuth、lightElevation 烘焙固定光影；方位角 0 为页面上方、90 为右方、-45 为左上，仰角 5–90 度。不改变孔槽、几何和物理检测。',
  { ...textureLayerTarget, changes: normalMapSchema },
  ['partId', 'changes'],
);
tool(
  'texture_layer_list',
  '列出零件物理正面或背面的图片图层（默认 front），数组从底到顶；返回元数据，不返回图片字节。位置/尺寸为相对于该面中心的毫米，X 向右、Y 向上，旋转顺时针。',
  textureLayerTarget,
  ['partId'],
  true,
);
tool(
  'texture_layer_add',
  '在零件指定物理面顶部添加不重复的图片图层；自动独立共享材质。默认位置 [0,0] mm、尺寸 [40,40] mm、contain、可见、不透明；每面最多 32 层，返回新图层 id，可用于阶段别名。',
  { ...textureLayerTarget, ...textureLayerProperties },
  ['partId', 'assetId'],
);
tool(
  'texture_layer_update',
  '更新一个图片图层的内容、毫米位置/尺寸、顺时针角度、镜像、可见性或不透明度；保留其他图层，自动独立共享材质。',
  { ...textureLayerTarget, layerId: idSchema, changes: objectSchema(textureLayerProperties, []) },
  ['partId', 'layerId', 'changes'],
);
tool(
  'texture_layer_duplicate',
  '复制指定图片图层到其上方，生成新 ID；默认偏移 [3,-3] mm，offset 可覆盖。自动独立共享材质，返回新 id，可用于阶段别名。',
  { ...textureLayerTarget, layerId: idSchema, name, offset: vec2 },
  ['partId', 'layerId'],
);
tool(
  'texture_layer_delete',
  '删除指定图片图层，保留原始图片资源；自动独立共享材质。',
  { ...textureLayerTarget, layerId: idSchema },
  ['partId', 'layerId'],
);
tool(
  'texture_layer_reorder',
  '按从底到顶的顺序重排图片图层；layerIds 必须包含此物理面全部图层 ID 且各一次。',
  { ...textureLayerTarget, layerIds: ids },
  ['partId', 'layerIds'],
);
tool('asset_create', '创建本地内嵌PNG/JPEG/WebP图像资源。', assetProperties, ['name', 'mime', 'dataUrl']);
tool('step_reorder', '以全部步骤ID重排顺序，不改变步骤ID。', { stepIds: ids }, ['stepIds']);
tool('selection_set', '设置当前工程的选择。', { partIds: ids }, ['partIds']);
tool(
  'view_set',
  '更新显示模式、操作柄与视图设置。mechanismGuides显示当前预览机构（或首个机构）的名义分度/基/顶/根圆、实际轴线、中心距及名义啮合区；是瞬态辅助显示，不改变板件、制造坐标或编辑历史。',
  { changes: objectSchema(viewProperties, []) },
  ['changes'],
);
tool('playback_set', '更新装配播放状态；time单位为秒。', { changes: objectSchema(playbackProperties, []) }, [
  'changes',
]);
tool(
  'measure',
  '测量零件尺寸、净面积、体积或两世界坐标点距离。',
  { partIds: ids, pointA: vec3, pointB: vec3 },
  [],
  true,
);
tool('history_get', '读取可撤销和重做记录。', {}, [], true);
tool('history_undo', '撤销最近完整事务，revision继续递增。');
tool('history_redo', '重做最近撤销事务，revision继续递增。');
const commandAlias: Schema = {
  type: 'string',
  pattern: '^[A-Za-z][A-Za-z0-9_-]{0,63}$',
  description: '为本条命令新建的对象 ID 命名，仅供后续命令引用；同一事务内不可重复。',
};
const requestId = {
  ...idSchema,
  pattern: '\\S',
  description: '可选的工程内事务标识。断线后用 kap_stage_status 确认结果，不要盲目重放。',
};
const transactionOptions = {
  requestId,
  dryRun: {
    type: 'boolean',
    description: '只在草稿上计算，不提交，不触发编辑 Hook，试算 ID 不可用于正式请求。',
  },
  compact: { type: 'boolean', description: '精简回执。阶段默认精简，批处理默认保留各命令原始结果。' },
};
const commandSchema = objectSchema(
  {
    name: {
      ...idSchema,
      description: '使用 kap_tool_search({stageable:true}) 查询可嵌入的工具。命令名保留 kap_ 前缀。',
    },
    args: {
      type: 'object',
      description:
        '省略子命令 projectId 和 expectedRevision 即沿用外层。用 {"$ref":"wall"} 引用此前创建的对象，{"$ref":"joint.partA"} 取命名输出，{"$code":"P01"} 按唯一零件编号取 ID。不得引用未来命令或任意属性。',
    },
    as: commandAlias,
  },
  ['name', 'args'],
);
tool(
  'batch',
  '以单事务执行多条领域命令；任意失败完整回滚、成功后一次刷新。as 为本条新建对象设置别名，后续参数可使用 {"$ref":"别名"} 或 {"$ref":"别名.id"}。制作产品请按模块分次调用 kap_edit_stage，避免整个产品放入一次大批处理。',
  { ...transactionOptions, commands: { type: 'array', minItems: 1, maxItems: 1000, items: commandSchema } },
  ['commands'],
);
tool(
  'edit_stage',
  '一次提交一个建模阶段，按模块分层。最多 50 条，失败整体回滚，成功可一次撤销。支持同层建板、kap_connector_create、上色和最后拼板。通过 as、$ref、$code 引用对象。先用 kap_stage_preview 试算，用 requestId 查询提交回执。',
  {
    ...transactionOptions,
    label: { ...name, pattern: '\\S' },
    commands: { type: 'array', minItems: 1, maxItems: 50, items: commandSchema },
  },
  ['expectedRevision', 'label', 'commands'],
);
tool(
  'stage_preview',
  '用与 kap_edit_stage 相同的几何、锁定、引用和版本校验试算整层，不修改工程、历史、选择或文件。当前 revision 可作正式提交的 expectedRevision。预览不运行扩展否决和生产门禁。',
  {
    label: { ...name, pattern: '\\S' },
    expectedRevision: { type: 'integer', minimum: 0 },
    commands: { type: 'array', minItems: 1, maxItems: 50, items: commandSchema },
  },
  ['commands'],
  true,
);
tool(
  'stage_status',
  '用 requestId 查询本次会话当前工程中最近的阶段或批处理提交回执。found=false 仅表示没有记录。若 stale 请重新查询工程。',
  { requestId },
  ['requestId'],
  true,
);

const connectorInput = {
  partA: { ...idSchema, description: '插舌板 ID' },
  partB: { ...idSchema, description: '承接板 ID，使用此板材的默认间隙' },
  name,
  edgeCenter: { ...vec2, description: 'A 局部 XY 插舌根部中心，单位 mm。与 edgeIndex 二选一。' },
  edgeIndex: {
    type: 'integer',
    minimum: 0,
    description: 'A 局部外轮廓边的序号，从 0 开始，按规范化逆时针顺序。',
  },
  offset: { ...num, description: '仅用于 edgeIndex，从边起点沿边量到插舌中心的毫米数。省略则居中。' },
  angle: { ...num, description: 'A 局部 XY 插入方向，+X 为 0 度，+Y 为 90 度。可省略并按外法线推导。' },
  width: positive,
  depth: positive,
  clearance: nonnegative,
};
const connectorRequired = ['partA', 'partB', 'width', 'depth'];
tool(
  'connector_create',
  '两片正交板原子生成真实插舌、贯穿槽及连接。先按接触面定位，输入 edgeCenter 或 edgeIndex。可在阶段内用 as 绑定接头 ID。',
  connectorInput,
  connectorRequired,
);
tool(
  'connector_preview',
  '只读检查两片板间的正交插接。选边和参数与 kap_connector_create 一致，返回孔位、角度、截面与配合信息，接触偏差给出世界平移向量。',
  { ...connectorInput, expectedRevision: { type: 'integer', minimum: 0 } },
  connectorRequired,
  true,
);
tool(
  'manufacturing_set',
  '设置默认或指定 stockId 的制造参数。显式 stockId（null 表示默认板）按板材更新，可设置 syncThickness，省略 stockId 保留只改默认参数的行为。模切刀缝必须为 0。',
  { stockId: nullable(idSchema), syncThickness: bool, changes: manufacturingChangesSchema },
  ['changes'],
);
tool(
  'physics_settings_set',
  '更新当前工程物理检查参数，单位为 mm、秒和度。实际检查需在提交后独立调用。',
  { changes: objectSchema(physicsProperties, []) },
  ['changes'],
);
tool('layout_pack', '按板材分别自动拼板，返回 sheetStockIds。放在批处理或阶段最后一条，使用本次全部修改。');
tool(
  'layout_set',
  '手动拼板。多板材提供每张板的 sheetStockIds，板号从 0 开始，校验板材、边界和补偿间距。必须为阶段最后一条。',
  {
    placements: layoutSchema.properties.placements,
    sheetCount: { type: 'integer', minimum: 1 },
    sheetStockIds: layoutSchema.properties.sheetStockIds,
  },
  ['placements', 'sheetCount'],
);
tool(
  'settings_update',
  '更新工程设置。changes.tutorial 整体替换说明书模板、模板支持的 paperId 和参数。先用 kap_tutorial_templates 查询，仅传 {templateId:"builtin"} 恢复默认。',
  { changes: objectSchema(settingsProperties, []) },
  ['changes'],
);

const projectionPair = { partA: idSchema, partB: idSchema };
const projectionQuery = { ...projectionPair, projectionId: idSchema };
const newTab = objectSchema(
  {
    edgeIndex: { type: 'integer', minimum: 0 },
    offset: num,
    width: positive,
    depth: positive,
    count: { type: 'integer', minimum: 1 },
    pitch: positive,
    name: { ...name, pattern: '\\S' },
  },
  ['edgeIndex', 'width', 'depth'],
);
const createInput = {
  newTab: {
    ...newTab,
    description:
      '创建矩形插舌和对应槽。edgeIndex 取 tab_detect 的 straightEdges，offset 是从直边中点沿 start 到 end 的有符号距离。count 大于 1 时必填中心距 pitch。不得同时指定 roots、tabIds 或已有投影。',
  },
};
const projectionInputs = {
  ...projectionPair,
  roots: { ...arr(projectionRoot, 1), description: 'A 局部毫米根部端点对，按外轮廓逆时针顺序沿舌尖行进。' },
  tabIds: {
    ...ids,
    description:
      '取本次 tab_detect 返回的某条插舌边 edges[i].tabIds，或其中部分 ID。切换 A 板插舌边时用 placement 试装，face 仅指定 B 的正面或背面。',
  },
  placement: objectSchema(
    {
      point: vec2,
      face: choices('front', 'back'),
      inclination: { type: 'number', exclusiveMinimum: 0, maximum: 90 },
      rotation: num,
      reverse: bool,
    },
    ['point'],
  ),
  clearance: nonnegative,
  stockFit: bool,
  edge: bool,
  relief: bool,
};
const projectionWrite = {
  ...projectionInputs,
  moveSource: bool,
  connect: bool,
  linked: bool,
  referenceOnly: bool,
};
tool(
  'tab_detect',
  '识别板件局部 XY 外轮廓中的插舌，返回可创建插舌的直边 straightEdges 和每条已有插舌边 edges（局部方向、名称及 tabIds）以及各舌的宽、深、板厚、中心距和间距。异形舌可给出有向根部两端。',
  { partA: idSchema, roots: projectionInputs.roots },
  ['partA'],
  true,
);
tool(
  'projection_preview',
  '只读。传 newTab 预览新插舌，省略则使用已有插舌。A 插舌沿 B 法向投影为全厚度直切孔，返回入口、出口、截面、包络、装入扫掠及问题。默认当前姿态。placement.point 为 B 局部中面毫米坐标，inclination 为板间角，rotation 为根部边在 B 内的方向角。edge 允许开边，relief 沿插入方向让位。',
  {
    ...projectionInputs,
    ...createInput,
    projectionId: idSchema,
    useCurrent: bool,
    section: { type: 'number', minimum: 0, maximum: 1 },
  },
  [],
  true,
);
tool(
  'projection_apply',
  '按最新几何重新计算后原子开孔，默认只切 B、保留关联。传 newTab 同时在 A 加舌，需试装通过，不可仅保留参考。moveSource 同步摆放 A，connect 在已对齐并验证配合时建立连接，referenceOnly 只留参考。需先预览核对。',
  { ...projectionWrite, ...createInput },
  ['partA', 'partB', 'expectedRevision'],
);
tool(
  'projection_update',
  '先用 projection_preview 指定 projectionId 查看差异，按关联重算并替换原投影孔。useCurrent 跟随当前姿态，默认使用保存的相对定位。手工冲突拒绝覆盖。',
  { ...projectionWrite, projectionId: idSchema, useCurrent: bool },
  ['projectionId', 'expectedRevision'],
);
tool('projection_detach', '解除投影及其派生连接，保留实际孔槽与板件位置。', { projectionId: idSchema }, [
  'projectionId',
  'expectedRevision',
]);
tool('projection_list', '按插舌板、承接板或关联 ID 返回投影状态和连接。', projectionQuery, [], true);
tool(
  'projection_check',
  '复核投影关联的切割与装入，也可按 partA 和 partB 检查拟开孔及试装结果。',
  { ...projectionInputs, ...createInput, projectionId: idSchema, useCurrent: bool },
  [],
  true,
);
DOMAIN_TOOLS.push(...MECHANICS_TOOLS, ...G2_TOOLS);
const ajv = new Ajv({ allErrors: true, strict: true });
export const validateProjectSchema = ajv.compile(projectSchema);
export const validateWorkspaceSchema = ajv.compile(workspaceSchema);
const validators = new Map(DOMAIN_TOOLS.map((t) => [t.name, ajv.compile(t.inputSchema)]));
export function validateToolArguments(name: string, args: unknown) {
  const validate = validators.get(name);
  if (!validate) {
    throw new EditorError('NOT_FOUND', `未注册的领域命令 ${name}`, { name, kind: 'UNKNOWN_TOOL' });
  }
  if (!validate(args)) {
    throw new EditorError(
      'INVALID_ARGUMENT',
      (name === 'kap_physics_settings_set' ? '物理参数不合法' : name + ' 参数不符合 Schema') +
        ' (' +
        (validate.errors?.[0]?.instancePath || '/') +
        ' ' +
        (validate.errors?.[0]?.message ?? '') +
        ')',
      validate.errors?.map((e) => ({ path: e.instancePath, message: e.message, params: e.params })),
    );
  }
}
