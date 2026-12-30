export interface PlaybackClockSample {
  /** Changes on project switches, revisions and explicit seeks. */
  key: string;
  time: number;
  duration: number;
}

interface PlaybackClockOptions {
  read(): PlaybackClockSample | null;
  speed?: () => number;
  commit(sample: PlaybackClockSample & { playing: boolean }, current: () => boolean): Promise<unknown>;
  onError?(error: unknown): void;
  requestFrame?: typeof requestAnimationFrame;
  cancelFrame?: typeof cancelAnimationFrame;
}

/** Run only while playback is active; state changes explicitly wake the clock. */
export function createPlaybackClock(options: PlaybackClockOptions) {
  const request = options.requestFrame ?? requestAnimationFrame;
  const cancel = options.cancelFrame ?? cancelAnimationFrame;
  let anchor: (PlaybackClockSample & { wallTime: number }) | null = null;
  let frame = 0;
  let generation = 0;
  let pending = false;
  let disposed = false;
  const sleep = () => {
    if (frame) {
      cancel(frame);
    }
    frame = 0;
    if (anchor) {
      anchor = null;
      generation++;
    }
  };
  const sync = () => {
    if (disposed) {
      return;
    }
    if (!options.read()) {
      sleep();
      return;
    }
    if (!frame) {
      frame = request(tick);
    }
  };
  const reset = () => {
    sleep();
    generation++;
    sync();
  };
  const tick: FrameRequestCallback = (wallTime) => {
    frame = 0;
    if (disposed) {
      return;
    }
    const sample = options.read();
    if (!sample) {
      sleep();
      return;
    }
    frame = request(tick);
    if (!anchor || sample.key !== anchor.key || sample.duration !== anchor.duration) {
      anchor = { ...sample, wallTime };
      generation++;
    }
    if (pending) {
      return;
    }
    const time = Math.min(
      sample.duration,
      anchor.time + (Math.max(0, wallTime - anchor.wallTime) * (options.speed?.() ?? 1)) / 1000,
    );
    if (time <= sample.time && time < sample.duration) {
      return;
    }
    const epoch = generation;
    const current = () => {
      const live = options.read();
      return (
        !disposed &&
        epoch === generation &&
        !!live &&
        live.key === sample.key &&
        live.duration === sample.duration
      );
    };
    pending = true;
    // The guard is also passed into the domain queue: a seek/close may arrive
    // after this microtask and before the queued command actually executes.
    void Promise.resolve()
      .then(() =>
        current() ? options.commit({ ...sample, time, playing: time < sample.duration }, current) : undefined,
      )
      .catch((error) => {
        reset();
        options.onError?.(error);
      })
      .finally(() => {
        pending = false;
        sync();
      });
  };
  sync();
  return {
    /** Call when play/pause, project or blocking-task state changes. No idle polling. */
    sync,
    /** Call on visibility changes, seeks and blocking work, even when rAF is suspended. */
    reset,
    dispose() {
      disposed = true;
      sleep();
      generation++;
    },
  };
}
