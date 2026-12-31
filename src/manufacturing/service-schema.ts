import type { ToolDefinition } from '../core/types';
import { physicsProperties } from '../physics/schema';
export type ManufacturingStartTool = 'kap_production_preflight' | 'kap_export_production';
const bool = { type: 'boolean' };
const id = { type: 'string', minLength: 1 };
const revision = { type: 'integer', minimum: 0 };
export const MANUFACTURING_BACKGROUND_PROPERTIES = {
  background: {
    type: 'boolean',
    description: '默认false保留同步结果；true在捕获真实工程快照后立即返回jobId，后续查询status或cancel。',
  },
};
export const MANUFACTURING_EXPORT_FILE_PROPERTIES = {
  outputPath: {
    type: 'string',
    minLength: 1,
    description: '可选保存路径，原样交给现有文件保存服务；省略时沿用现有保存位置策略。',
  },
  overwrite: {
    type: 'boolean',
    description: '只有显式true才允许现有文件服务覆盖同名文件；任务失败或通信中断不会自动重写。',
  },
};
const schema = (properties: Record<string, unknown>, required: string[] = ['projectId']) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
/** Replace/extend the EXISTING start-tool schemas; these are not extra tools. */
export const MANUFACTURING_JOB_START_SCHEMAS: Record<ManufacturingStartTool, Record<string, unknown>> = {
  kap_production_preflight: schema({
    projectId: id,
    expectedRevision: revision,
    ...MANUFACTURING_BACKGROUND_PROPERTIES,
  }),
  kap_export_production: schema({
    projectId: id,
    expectedRevision: revision,
    ...MANUFACTURING_BACKGROUND_PROPERTIES,
    ...MANUFACTURING_EXPORT_FILE_PROPERTIES,
    includeTutorial: bool,
    requiredFormats: {
      type: 'array',
      items: { type: 'string', pattern: '^[a-z][a-z0-9]{0,15}$' },
      uniqueItems: true,
    },
  }),
};
const controlTool = (
  name: string,
  description: string,
  readOnly: boolean,
  includeResult = false,
): ToolDefinition => ({
  name,
  description,
  inputSchema: schema({
    projectId: id,
    jobId: id,
    expectedRevision: {
      ...revision,
      description: '匹配任务捕获的sourceRevision；当前工程改变时仍可查询旧任务并读取stale。',
    },
    ...(includeResult ? { includeResult: bool } : {}),
  }),
  annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false },
});
export const MANUFACTURING_JOB_TOOLS: ToolDefinition[] = [
  controlTool(
    'kap_production_preflight_status',
    '查询指定或当前工程最新生产预检任务的源版本、stale、阶段进度及耗时。includeResult:true仅在completed时返回完整检查结果；completed不代表valid:true。',
    true,
    true,
  ),
  controlTool(
    'kap_production_preflight_cancel',
    '立即请求取消指定或当前工程最新生产预检，不排队等待普通编辑命令。cancelling表示计算尚未确认退出，cancelled不会返回成功结果。',
    false,
  ),
  controlTool(
    'kap_export_production_status',
    '查询指定或当前工程最新生产包任务；includeResult:true仅在完成且写出返回后提供结果。writing不可取消；failed且writeStarted:true时须检查目标文件，禁止自动重试写入。',
    true,
    true,
  ),
  controlTool(
    'kap_export_production_cancel',
    '立即取消尚未写出的生产包任务。返回cancelling时保留任务占用直到计算退出，防止再次导出双写；已开始写出则保持writing且cancellable:false，不谎报撤销文件。',
    false,
  ),
];
const str = { type: 'string' };
const projectId = { type: 'string' };
const expectedRevision = { type: 'integer', minimum: 0 };
const file = { outputPath: str, overwrite: bool };
const stockId = { anyOf: [str, { type: 'null' }] };
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const define = (
  name: string,
  description: string,
  properties: Record<string, unknown> = {},
  required: string[] = [],
  readOnly = false,
): ToolDefinition => ({
  name,
  description,
  inputSchema: obj({ projectId, expectedRevision, ...properties }, ['projectId', ...required]),
  annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false },
});
export const MANUFACTURING_TOOLS: ToolDefinition[] = [
  define(
    'kap_manufacturing_get',
    '读取默认或指定stockId板材的工艺、板幅、刀缝、出血、双面配准及旁注编号设置。',
    { stockId },
    [],
    true,
  ),
  define('kap_layout_get', '读取当前生产拼板坐标。', {}, [], true),
  define(
    'kap_production_preflight',
    '完整生产门禁：实体穿模（含胶接组）、真实孔槽和全件连接、逐片装入路径、编号/步骤/印刷/刀线/拼板；静态产品检查重力稳定性，机构产品检查完整材料周期及工程配置的正反自由机架受载：physics.mechanismLoadMode=duration（默认）时每向physics.mechanismDurationSec秒（默认1秒，无上限），full-cycle则核验完整输入周期。短时通过只代表所列受载时段。机构全部真实板件必须纳入同一受载模型；尚无完整后端、取消或覆盖不足会明确阻止生产。',
    {},
    [],
    true,
  ),
  define(
    'kap_assembly_check',
    '独立检查所有片件真实穿模、连接与孔槽、连通性和连续直线装配路径，无需先拼板；返回零件对、步骤及修复定位信息。',
    {},
    [],
    true,
  ),
  define('kap_physics_settings_get', '读取重力模拟时长、位移/掉落/转动阈值、地面和摩擦参数。', {}, [], true),
  define(
    'kap_physics_check',
    '在隔离的真实刚体世界检查所有纸片（含隐藏/锁定项）掉落和全程最大位移；不改变工程姿态。真实孔槽靠接触摩擦，只有有效胶接记录按已涂胶并固化计算；glueAssumptions列明依赖胶水的片件，实物未涂胶时须纠正连接记录。contactQuality复核末态穿模和地面支承；PHYSICS_CONTACT_QUALITY_ERROR表示数值结果不可靠，位移仅供诊断，不能解释为实物松脱或放行生产。numerics返回实际积分步长。',
    { settings: obj(physicsProperties) },
    [],
    true,
  ),
  define(
    'kap_export_production',
    '导出按板材分组的生产 ZIP。调用 kap_export_formats(scope=production) 查询刀线和印刷扩展。requiredFormats 指定必须生成的格式 ID。默认生成所有可用默认格式，缺项在 manifest.cutting.missing 列出。',
    { ...file, includeTutorial: bool },
  ),
  define(
    'kap_export_calibration',
    '导出指定stockId（省略/null为默认板）的名义槽宽试插条SVG，以实测板材和机器校准配合。',
    { ...file, stockId },
  ),
  define(
    'kap_export_sheet',
    '按全局板号导出单板刀线，先查询 kap_export_formats(scope=sheet)，默认 svg。',
    {
      ...file,
      sheet: { type: 'integer', minimum: 0 },
      format: { type: 'string', pattern: '^[a-z][a-z0-9]{0,15}$' },
    },
    ['sheet'],
  ),
];
for (const tool of MANUFACTURING_TOOLS) {
  const jobSchema = MANUFACTURING_JOB_START_SCHEMAS[tool.name as ManufacturingStartTool];
  if (jobSchema) {
    tool.inputSchema = jobSchema;
  }
}
MANUFACTURING_TOOLS.push(...MANUFACTURING_JOB_TOOLS);
