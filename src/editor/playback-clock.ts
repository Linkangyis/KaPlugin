export interface PlaybackClockSample {
  /** Changes on project switches, revisions and explicit seeks. */
  key: string;
  time: number;
  duration: number;
}

interface PlaybackClockOptions {
  read(): PlaybackClockSample | null;
  commit(sample: PlaybackClockSample & { playing: boolean }, current: () => boolean): Promise<unknown>;
  onError?(error: unknown): void;
  requestFrame?: typeof requestAnimationFrame;
  cancelFrame?: typeof cancelAnimationFrame;
}

/** Advance at display cadence without queuing playback commands behind slow work. */
export function createPlaybackClock(options: PlaybackClockOptions) {
  const request = options.requestFrame ?? requestAnimationFrame;
  const cancel = options.cancelFrame ?? cancelAnimationFrame;
  let anchor: (PlaybackClockSample & { wallTime: number }) | null = null;
  let frame = 0, generation = 0, pending = false, disposed = false;
  const reset = () => { anchor = null; generation++; };
  const tick: FrameRequestCallback = wallTime => {
    if (disposed) return;
    frame = request(tick);
    const sample = options.read();
    if (!sample) { if (anchor) reset(); return; }
    if (!anchor || sample.key !== anchor.key || sample.duration !== anchor.duration) {
      anchor = { ...sample, wallTime }; generation++;
    }
    if (pending) return;
    const time = Math.min(sample.duration, anchor.time + Math.max(0, wallTime - anchor.wallTime) / 1000);
    if (time <= sample.time && time < sample.duration) return;
    const epoch = generation;
    const current = () => {
      const live = options.read();
      return !disposed && epoch === generation && !!live && live.key === sample.key && live.duration === sample.duration;
    };
    pending = true;
    // The guard is also passed into the domain queue: a seek/close may arrive
    // after this microtask and before the queued command actually executes.
    void Promise.resolve().then(() => current() ? options.commit({ ...sample, time, playing: time < sample.duration }, current) : undefined)
      .catch(error => { reset(); options.onError?.(error); })
      .finally(() => { pending = false; });
  };
  frame = request(tick);
  return {
    /** Call on visibility changes, seeks and blocking work, even when rAF is suspended. */
    reset,
    dispose() { disposed = true; reset(); cancel(frame); }
  };
}
