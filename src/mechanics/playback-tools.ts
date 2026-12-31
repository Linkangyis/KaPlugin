import { EditorError } from '../core/types';
import type { EditorEngine } from '../core/engine';
import type { createMechanismPlayback } from '../editor/mechanism-playback';
export type MechanismPlaybackController = ReturnType<typeof createMechanismPlayback>;
export { MECHANISM_PLAYBACK_TOOLS } from './service-schema';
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
