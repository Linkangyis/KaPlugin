import type { ToolDefinition } from '../core/types';
const text = { type: 'string', minLength: 1 };
const id = text;
const bool = { type: 'boolean' };
const num = { type: 'number' };
const positive = { type: 'number', exclusiveMinimum: 0 };
const define = (
  name: string,
  description: string,
  properties: Record<string, unknown> = {},
  required: string[] = [],
): ToolDefinition => ({
  name,
  description,
  inputSchema: {
    type: 'object',
    properties: { projectId: id, expectedRevision: { type: 'integer', minimum: 0 }, ...properties },
    required: ['projectId', ...required],
    additionalProperties: false,
  },
  annotations: {
    readOnlyHint:
      !name.endsWith('_cancel') && (!name.startsWith('kap_mechanism_playback_') || name.endsWith('_status')),
    destructiveHint: false,
    openWorldHint: false,
  },
});
export const MECHANISM_CHECK_TOOLS: ToolDefinition[] = [
  define(
    'kap_mechanism_check',
    '在独立Worker核验真实板件、胶面、轴承孔、止推挡圈、滑轨和啮合。默认stage=full-cycle完成构造及正反完整姿态周期、驱动周期或真实有限工作范围的连续材料证明。stage=construction对G1单独核验构造；G2同时联合核验原始板件/板材SHA、真实连接/机构方程与完整世界材料范围。默认background=true立即返回jobId，用status查进度/报告、cancel终止。几何检查不等于负载物理、材料强度或生产放行。',
    { mechanismId: text, background: bool, stage: { type: 'string', enum: ['construction', 'full-cycle'] } },
    ['mechanismId'],
  ),
  define(
    'kap_mechanism_check_status',
    '读取指定或最新机构检查任务，返回进度、源revision及stale。includeReport=true取得逐项真实板件证据与可定位诊断，不返回贴图或逐帧位姿。',
    { jobId: text, includeReport: bool },
    [],
  ),
  define(
    'kap_mechanism_check_cancel',
    '终止指定或最新机构检查Worker，保留任务状态与进度；已返回的完整报告仍可查询。取消或计算未完成绝不会视为通过，不改变工程。',
    { jobId: text },
    [],
  ),
];
export const MECHANISM_PHYSICS_TOOLS: ToolDefinition[] = [
  define(
    'kap_mechanism_physics_check',
    '独立Worker执行真实板件受载。mode=supported-frame（默认）为理想外部机架支撑；mode=free-ground为6自由度机架、实际齿面与地面联合接触，摩擦/密度/稳定性门槛取project.physics。只驱动输入，无强迫齿比或自动精度重算；每接受步核验材料、连续轨迹和能量。当前free-ground后端覆盖平行轴外齿/曲柄滑块、双转轴内齿对与四个真实板销闭合的四杆；实际结果以本次完整报告为准，机架需实际胶接，其他结构明确未完成。未传时长时默认正反完整周期；durationSec可设为1秒且无上限，明确时长且未传minimumInputTurns时只检查该时段，不强制完整圈数。minimumInputTurns可额外明确覆盖圈数。driveReaction仅free-ground使用，frame是输入与机架的内部反力，external-world是外部手摇力矩；不生成额外硬件。所有passed均限声明的理想孔轴/导轨与未经实物标定的材料条件，不代表木料胶水强度或自动生产放行。默认background=true返回jobId，用status/cancel；report省略轮廓/贴图。',
    {
      mechanismId: id,
      mode: { type: 'string', enum: ['supported-frame', 'free-ground'] },
      driveReaction: { type: 'string', enum: ['frame', 'external-world'] },
      direction: { type: 'string', enum: ['forward', 'reverse', 'both'] },
      durationSec: positive,
      minimumInputTurns: positive,
      background: { type: 'boolean' },
    },
    ['mechanismId'],
  ),
  define(
    'kap_mechanism_physics_status',
    '读取指定或最新受载任务的模式、源版本、stale、进度与限定范围结果。includeReport=true保留接触/轨迹/能量账本和来源板件ID，省略材料轮廓与贴图。',
    { jobId: id, includeReport: { type: 'boolean' } },
  ),
  define(
    'kap_mechanism_physics_cancel',
    '终止指定或最新受载Worker，无需等待普通命令；取消不算通过、不改真实工程，已有完整结果仍保留。',
    { jobId: id },
  ),
];
export const MECHANISM_PLAYBACK_TOOLS: ToolDefinition[] = [
  define(
    'kap_mechanism_playback_start',
    '在活动工程三维视口开始共享理想机构预览。direction仅改变瞬态方向，playbackRate仅改变瞬态倍速，不写驱动配方/Part/历史。只核验可运行的真实构造，不能替代生产检查。',
    {
      mechanismId: id,
      direction: { type: 'string', enum: ['forward', 'reverse'] },
      playbackRate: { type: 'number', exclusiveMinimum: 0 },
    },
    ['mechanismId'],
  ),
  define(
    'kap_mechanism_playback_pause',
    '暂停当前机构预览或取消正在准备的预览，保留当前姿态，速度读数变为0。',
  ),
  define(
    'kap_mechanism_playback_reverse',
    '反转当前预览的瞬态方向，保持当前位置；不修改工程声明的驱动转速。',
  ),
  define(
    'kap_mechanism_playback_seek',
    '跳到timeSec或inputAngleDeltaRad指定的设计初态相对位置并暂停，两者必须选一个。timeSec按声明驱动解释，输入角保持未折叠值。',
    { timeSec: num, inputAngleDeltaRad: num },
  ),
  define(
    'kap_mechanism_playback_step',
    '按deltaTimeSec或deltaAngleRad单步并暂停，两者必须选一个。秒数按工程声明的驱动解释，独立于当前反向/倍率。',
    { deltaTimeSec: num, deltaAngleRad: num },
  ),
  define('kap_mechanism_playback_reset', '结束预览并恢复装配显示、释放运行态缓存，不改变真实制造姿态。'),
  define(
    'kap_mechanism_playback_status',
    '读取当前预览源版本、正反方向、倍率、输入角、循环时间、轴rpm与滑块位置。默认不返回所有片件姿态；partIds可请求指定实际片件。',
    { partIds: { type: 'array', items: id, minItems: 1, uniqueItems: true } },
  ),
];
