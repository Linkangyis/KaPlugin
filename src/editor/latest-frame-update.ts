/** Keep pointer samples out of the command backlog. Every commit still uses the domain queue. */
export function latestFrameUpdate<T>(
  apply: (value: T) => Promise<unknown>,
  onError: (error: unknown) => void,
) {
  let pending: T | undefined;
  let active: Promise<void> | undefined;
  let frame = 0;
  const scheduleFrame = () => {
    if (!frame && !active && pending !== undefined) {
      frame = requestAnimationFrame(() => {
        frame = 0;
        void commit();
      });
    }
  };
  const commit = (): Promise<void> => {
    if (active) {
      return active;
    }
    if (pending === undefined) {
      return Promise.resolve();
    }
    const value = pending;
    pending = undefined;
    const work = Promise.resolve()
      .then(() => apply(value))
      .then(
        () => {},
        (error) => {
          onError(error);
        },
      );
    active = work;
    void work.then(() => {
      if (active === work) {
        active = undefined;
      }
      scheduleFrame();
    });
    return work;
  };
  return {
    schedule(value: T) {
      pending = value;
      scheduleFrame();
    },
    async flush() {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      while (active || pending !== undefined) {
        await commit();
        if (frame) {
          cancelAnimationFrame(frame);
          frame = 0;
        }
      }
    },
    cancel() {
      if (frame) {
        cancelAnimationFrame(frame);
      }
      frame = 0;
      pending = undefined;
    },
  };
}
