import type { ToolDefinition } from '../core/types';
import { EditorError } from '../core/types';
import type { EditorEngine } from '../core/engine';
import type { createMechanismPlayback } from '../editor/mechanism-playback';
export type MechanismPlaybackController = ReturnType<typeof createMechanismPlayback>;
const id = { type: 'string', minLength: 1 };
const num = { type: 'number' };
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
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
});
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
export async function executeMechanismPlayback(
  engine: EditorEngine,
  getController: () => MechanismPlaybackController | undefined,
  name: string,
  args: Record<string, any>,
) {
  if (!engine.hasProject(args.projectId)) {
    throw new EditorError('NOT_FOUND', '工程不存在');
  }
  if (engine.activeProjectId !== args.projectId) {
    throw new EditorError('PROJECT_NOT_ACTIVE', '请先激活需要预览的工程');
  }
  const revision = engine.getProjectRevision(args.projectId);
  if (args.expectedRevision !== undefined && args.expectedRevision !== revision) {
    throw new EditorError('REVISION_CONFLICT', '工程版本已改变', {
      expectedRevision: args.expectedRevision,
      actualRevision: revision,
    });
  }
  const controller = getController();
  if (!controller) {
    throw new EditorError('VIEWPORT_NOT_READY', '机构视口尚未准备好');
  }
  controller.sync();
  if (name === 'kap_mechanism_playback_start') {
    await controller.start(args.mechanismId, {
      expectedRevision: revision,
      direction: args.direction === 'reverse' ? -1 : 1,
      playbackRate: args.playbackRate ?? 1,
    });
  } else if (name === 'kap_mechanism_playback_pause') {
    controller.pause();
  } else if (name === 'kap_mechanism_playback_reverse') {
    controller.reverse();
  } else if (name === 'kap_mechanism_playback_reset') {
    controller.reset();
  } else if (name === 'kap_mechanism_playback_seek') {
    if ((args.timeSec !== undefined) === (args.inputAngleDeltaRad !== undefined)) {
      throw new EditorError('INVALID_ARGUMENT', 'timeSec与inputAngleDeltaRad必须选一个');
    }
    if (args.timeSec !== undefined) {
      controller.seek(args.timeSec);
    } else {
      controller.seekAngle(args.inputAngleDeltaRad);
    }
  } else if (name === 'kap_mechanism_playback_step') {
    if ((args.deltaTimeSec !== undefined) === (args.deltaAngleRad !== undefined)) {
      throw new EditorError('INVALID_ARGUMENT', 'deltaTimeSec与deltaAngleRad必须选一个');
    }
    if (args.deltaTimeSec !== undefined) {
      controller.step(args.deltaTimeSec);
    } else {
      controller.stepAngle(args.deltaAngleRad);
    }
  } else if (name !== 'kap_mechanism_playback_status') {
    throw new EditorError('UNKNOWN_TOOL', name);
  }
  const state = controller.state;
  const sample = state.sample;
  const partPoses = args.partIds?.map((partId: string) => {
    const pose = sample?.poses.get(partId);
    if (!pose) {
      throw new EditorError('NOT_FOUND', '当前机构没有所请求板件姿态', { partId });
    }
    return { partId, ...pose };
  });
  return {
    projectId: args.projectId,
    revision,
    sourceRevision: state.revision,
    mechanismId: state.mechanismId,
    model: 'ideal-kinematics',
    status: state.status,
    timeSec: state.timeSec,
    periodSec: state.periodSec,
    cyclic: state.cyclic,
    cycleKind: state.cycleKind,
    fullPoseRepeatInputTurns: sample?.fullPoseRepeatInputTurns ?? null,
    driveCycleInputTurns: sample?.driveCycleInputTurns ?? null,
    timeRangeSec: state.timeRangeSec,
    inputWorkingRangeRad: state.inputWorkingRangeRad,
    inputAngleDeltaRad: state.inputAngleDeltaRad,
    direction: state.direction,
    playbackRate: state.playbackRate,
    shafts: sample?.shafts ?? [],
    gears: sample?.gears ?? [],
    sliderCranks: sample?.sliderCranks ?? [],
    ...(sample?.members ? { members: sample.members } : {}),
    ...(sample?.rack ? { rack: sample.rack } : {}),
    ...(sample?.camFollower ? { camFollower: sample.camFollower } : {}),
    ...(sample?.boundaryInputs ? { boundaryInputs: sample.boundaryInputs } : {}),
    ...(partPoses ? { partPoses } : {}),
    assumptions: sample?.assumptions ?? '瞬态预览，不是受载或生产放行',
  };
}
