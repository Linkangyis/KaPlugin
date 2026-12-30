import { EditorError, type Project } from '../core/types';
import {
  invalidateUnifiedMechanismRuntimeCache as invalidateMechanismRuntimeCache,
  prepareUnifiedMechanismRuntime as prepareMechanismRuntime,
  type UnifiedMechanismSample as MechanismRuntimeSample,
  type UnifiedMechanismRuntime as PreparedMechanismRuntime,
} from '../mechanics/unified-runtime';

export interface MechanismPlaybackState {
  projectId: string | null;
  revision: number | null;
  mechanismId: string | null;
  status: 'idle' | 'preparing' | 'playing' | 'paused';
  timeSec: number;
  periodSec: number;
  inputAngleDeltaRad: number;
  direction: 1 | -1;
  playbackRate: number;
  cyclic: boolean;
  timeRangeSec: [number, number];
  inputWorkingRangeRad: [number, number] | null;
  cycleKind: 'full-pose' | 'drive' | 'finite';
  sample: MechanismRuntimeSample | null;
}
export interface MechanismPlaybackStartOptions {
  direction?: 1 | -1;
  playbackRate?: number;
  expectedRevision?: number;
}
interface Options {
  getProject(): Project | null;
  blocked(): boolean;
  present(sample: MechanismRuntimeSample | null): void;
  changed?(state: MechanismPlaybackState): void;
  onError?(error: unknown): void;
  beforeStart?(): Promise<unknown>;
  prepare?: typeof prepareMechanismRuntime;
  invalidateCache?: typeof invalidateMechanismRuntimeCache;
  requestFrame?: typeof requestAnimationFrame;
  cancelFrame?: typeof cancelAnimationFrame;
}
const initial = (): MechanismPlaybackState => ({
  projectId: null,
  revision: null,
  mechanismId: null,
  status: 'idle',
  timeSec: 0,
  periodSec: 0,
  inputAngleDeltaRad: 0,
  direction: 1,
  playbackRate: 1,
  cyclic: true,
  cycleKind: 'full-pose',
  timeRangeSec: [0, 0],
  inputWorkingRangeRad: null,
  sample: null,
});
const finite = (value: number, label: string) => {
  if (!Number.isFinite(value)) {
    throw new EditorError('INVALID_ARGUMENT', label + '必须是有限数');
  }
};

/** Transient ideal preview. Angle is unwrapped; timeSec is only the displayed
 * cycle phase. Seek/step seconds always use the project's declared drive speed,
 * independently of the current reverse/rate setting. No Part/history writes. */
export function createMechanismPlayback(options: Options) {
  const request = options.requestFrame ?? requestAnimationFrame;
  const cancel = options.cancelFrame ?? cancelAnimationFrame;
  const prepare = options.prepare ?? prepareMechanismRuntime;
  const invalidate = options.invalidateCache ?? invalidateMechanismRuntimeCache;
  let runtime: PreparedMechanismRuntime | null = null;
  let frame = 0;
  let wall: number | null = null;
  let epoch = 0;
  let disposed = false;
  let declaredOmega = 0;
  let state = initial();
  const notify = () => options.changed?.({ ...state });
  const sleep = () => {
    if (frame) {
      cancel(frame);
    }
    frame = 0;
    wall = null;
  };
  const sourceCurrent = () => {
    const p = options.getProject();
    return !!p && p.id === state.projectId && p.revision === state.revision;
  };
  const clear = () => {
    epoch++;
    sleep();
    const sourceId = state.projectId;
    runtime?.dispose();
    runtime = null;
    if (sourceId) {
      invalidate(sourceId);
    }
    declaredOmega = 0;
    state = initial();
    options.present(null);
    notify();
  };
  const requireRuntime = () => {
    if (disposed) {
      throw new EditorError('MECHANISM_PREVIEW_CLOSED', '机构预览已关闭');
    }
    if (!runtime || runtime.disposed || !sourceCurrent()) {
      throw new EditorError('MECHANISM_PREVIEW_STALE', '机构预览尚未就绪或已过期，请重新运行');
    }
    return runtime;
  };
  const phaseTime = (angle: number) => {
    const time = angle / declaredOmega;
    if (!state.cyclic) {
      return time;
    }
    return ((time % state.periodSec) + state.periodSec) % state.periodSec;
  };
  const effectiveOmega = (direction = state.direction, rate = state.playbackRate) =>
    direction * rate * declaredOmega;
  const sample = (angle: number, omega: number, requestedTime?: number) => {
    const prepared = requireRuntime();
    const time = requestedTime ?? phaseTime(angle);
    finite(angle, '输入角');
    finite(omega, '角速度');
    finite(time, '显示时间');
    return prepared.sampleAtInputAngle(angle, omega, time);
  };
  // A rejected sample leaves the previous position/time/status untouched.
  const commit = (candidate: MechanismRuntimeSample, changes: Partial<MechanismPlaybackState>) => {
    options.present(candidate);
    state = {
      ...state,
      ...changes,
      timeSec: candidate.timeSec,
      inputAngleDeltaRad: candidate.inputAngleDeltaRad,
      sample: candidate,
    };
    notify();
  };
  const sync = () => {
    if (disposed) {
      return;
    }
    if (state.projectId && !sourceCurrent()) {
      clear();
      return;
    }
    if (state.status !== 'playing' || !runtime || runtime.disposed || options.blocked()) {
      sleep();
      return;
    }
    if (!frame) {
      frame = request(tick);
    }
  };
  const tick: FrameRequestCallback = (timestamp) => {
    frame = 0;
    if (disposed || !sourceCurrent() || state.status !== 'playing' || options.blocked()) {
      sync();
      return;
    }
    try {
      finite(timestamp, '时钟');
      if (wall !== null) {
        const proposed = state.inputAngleDeltaRad + (effectiveOmega() * Math.max(0, timestamp - wall)) / 1000;
        const range = state.inputWorkingRangeRad;
        const angle = range ? Math.max(range[0], Math.min(range[1], proposed)) : proposed;
        const reached = angle !== proposed;
        const candidate = sample(angle, reached ? 0 : effectiveOmega());
        commit(candidate, reached ? { status: 'paused' } : {});
      }
      wall = timestamp;
      sync();
    } catch (error) {
      try {
        commit(sample(state.inputAngleDeltaRad, 0, state.timeSec), { status: 'paused' });
      } catch {
        state = { ...state, status: 'paused' };
        notify();
      }
      sleep();
      options.onError?.(error);
    }
  };
  const validateStart = (p: Project, settings: MechanismPlaybackStartOptions, same: boolean) => {
    const direction = settings.direction ?? (same ? state.direction : 1);
    const playbackRate = settings.playbackRate ?? (same ? state.playbackRate : 1);
    if ((direction !== 1 && direction !== -1) || !Number.isFinite(playbackRate) || playbackRate <= 0) {
      throw new EditorError('INVALID_ARGUMENT', '播放方向须为 1/-1，倍率须为正有限数');
    }
    if (
      settings.expectedRevision !== undefined &&
      (!Number.isSafeInteger(settings.expectedRevision) ||
        settings.expectedRevision < 0 ||
        settings.expectedRevision !== p.revision)
    ) {
      throw new EditorError('REVISION_CONFLICT', '工程版本已改变，请重新读取后预览', {
        expectedRevision: settings.expectedRevision,
        actualRevision: p.revision,
      });
    }
    return { direction: direction as 1 | -1, playbackRate };
  };
  async function start(mechanismId: string, settings: MechanismPlaybackStartOptions = {}) {
    if (disposed) {
      throw new EditorError('MECHANISM_PREVIEW_CLOSED', '机构预览已关闭');
    }
    const p = options.getProject();
    if (!p) {
      throw new EditorError('NOT_FOUND', '请先打开工程');
    }
    const same = !!runtime && !runtime.disposed && sourceCurrent() && state.mechanismId === mechanismId;
    const playback = validateStart(p, settings, same);
    if (same) {
      const candidate = sample(
        state.inputAngleDeltaRad,
        effectiveOmega(playback.direction, playback.playbackRate),
        state.timeSec,
      );
      sleep();
      commit(candidate, { ...playback, status: 'playing' });
      sync();
      return;
    }
    clear();
    const token = epoch;
    state = {
      ...state,
      ...playback,
      projectId: p.id,
      revision: p.revision,
      mechanismId,
      status: 'preparing',
    };
    notify();
    try {
      await options.beforeStart?.();
      if (disposed || token !== epoch) {
        return;
      }
      if (!sourceCurrent()) {
        clear();
        return;
      }
      const prepared = await prepare(p, mechanismId);
      if (disposed || token !== epoch || !sourceCurrent()) {
        if (prepared !== runtime) {
          prepared.dispose();
        }
        if (token === epoch && !disposed) {
          clear();
        }
        return;
      }
      runtime = prepared;
      const initialSample = prepared.sample(0);
      const mechanism = p.mechanics!.mechanisms.find((m) => m.id === mechanismId)!;
      const drive = p.mechanics!.drives.find((d) => mechanism.driveIds.includes(d.id));
      declaredOmega =
        initialSample.shafts.find((s) => s.id === drive?.shaftId)?.angularVelocityRadPerSec ?? 0;
      if (!Number.isFinite(declaredOmega) || declaredOmega === 0) {
        throw new EditorError('MECHANISM_PREVIEW_PERIOD', '请设置非零有限输入转速');
      }
      const repeat = initialSample.fullPoseRepeatInputTurns ?? initialSample.driveCycleInputTurns;
      const cyclic = repeat != null;
      if (cyclic) {
        const turns = Number(repeat);
        const period = (turns * 2 * Math.PI) / Math.abs(declaredOmega);
        if (!Number.isSafeInteger(turns) || turns < 1 || !Number.isFinite(period) || period <= 0) {
          throw new EditorError('MECHANISM_PREVIEW_PERIOD', '完整循环时长无效');
        }
        state = {
          ...state,
          cyclic: true,
          cycleKind: initialSample.fullPoseRepeatInputTurns === null ? 'drive' : 'full-pose',
          periodSec: period,
          timeRangeSec: [0, period],
          inputWorkingRangeRad: null,
        };
      } else {
        const range = initialSample.inputWorkingRangeRad ?? prepared.inputWorkingRangeRad;
        if (!range || !range.every(Number.isFinite) || range[0] > 0 || range[1] < 0 || range[0] >= range[1]) {
          throw new EditorError('MECHANISM_PREVIEW_RANGE', '非循环机构需要覆盖设计初态的有限工作范围');
        }
        const times = range.map((a) => a / declaredOmega).sort((a, b) => a - b) as [number, number];
        state = {
          ...state,
          cyclic: false,
          cycleKind: 'finite',
          periodSec: times[1] - times[0],
          timeRangeSec: times,
          inputWorkingRangeRad: [...range],
        };
      }
      const candidate = sample(0, effectiveOmega(), 0);
      commit(candidate, { status: 'playing' });
      sync();
    } catch (error) {
      if (token === epoch && !disposed) {
        clear();
        throw error;
      }
    }
  }
  const seekAngle = (inputAngleDeltaRad: number, timeSec?: number) => {
    const candidate = sample(inputAngleDeltaRad, 0, timeSec);
    sleep();
    commit(candidate, { status: 'paused' });
  };
  return {
    get state(): MechanismPlaybackState {
      return { ...state };
    },
    start,
    pause() {
      if (state.status === 'preparing') {
        clear();
        return;
      }
      if (!runtime) {
        return;
      }
      const candidate = sample(state.inputAngleDeltaRad, 0, state.timeSec);
      sleep();
      commit(candidate, { status: 'paused' });
    },
    reverse() {
      const direction = -state.direction as 1 | -1;
      const candidate = sample(
        state.inputAngleDeltaRad,
        state.status === 'playing' ? effectiveOmega(direction) : 0,
        state.timeSec,
      );
      sleep();
      commit(candidate, { direction });
      sync();
    },
    seek(timeSec: number) {
      requireRuntime();
      if (!Number.isFinite(timeSec) || timeSec < state.timeRangeSec[0] || timeSec > state.timeRangeSec[1]) {
        throw new EditorError(
          'INVALID_ARGUMENT',
          state.cyclic ? '时间必须在完整机构循环范围内' : '时间必须在实际有限工作范围内',
        );
      }
      seekAngle(timeSec * declaredOmega, timeSec);
    },
    seekAngle,
    step(deltaTimeSec: number) {
      finite(deltaTimeSec, '时间增量');
      seekAngle(state.inputAngleDeltaRad + declaredOmega * deltaTimeSec);
    },
    stepAngle(deltaAngleRad: number) {
      finite(deltaAngleRad, '角增量');
      seekAngle(state.inputAngleDeltaRad + deltaAngleRad);
    },
    reset: clear,
    sync,
    suspendClock() {
      sleep();
      sync();
    },
    dispose() {
      if (disposed) {
        return;
      }
      clear();
      disposed = true;
    },
  };
}
