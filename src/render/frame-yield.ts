/** Wait for a visible frame even on slow GPUs. A minimized WebView2 can still
 * report "visible" while it stops sending frames, so use the host state too. */
export function yieldForPaint(frames: 1 | 2 = 1): Promise<void> {
  return new Promise((resolve) => {
    if (
      typeof document === 'undefined' ||
      document.visibilityState !== 'visible' ||
      typeof requestAnimationFrame !== 'function'
    ) {
      setTimeout(resolve, 0);
      return;
    }
    let frame: number;
    let fallback: ReturnType<typeof setTimeout> | undefined;
    let finished = false;
    const resume = () => {
      if (finished) {
        return;
      }
      finished = true;
      clearTimeout(fallback);
      cancelAnimationFrame(frame);
      document.removeEventListener?.('visibilitychange', visibility);
      if (typeof window !== 'undefined') {
        window.removeEventListener('kap-host-window-state', hostState);
        window.removeEventListener('pagehide', resume);
      }
      resolve();
    };
    const visibility = () => {
      if (document.visibilityState !== 'visible') {
        resume();
      }
    };
    const hostState = (event: Event) => {
      if ((event as CustomEvent).detail?.minimized) {
        resume();
      }
    };
    document.addEventListener?.('visibilitychange', visibility);
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', resume);
      // Check for an already minimized host only if the frame has not arrived.
      // A slow foreground frame must never be mistaken for a completed stage.
      if (window.kapHostWindowCommand) {
        window.addEventListener('kap-host-window-state', hostState);
        const checkHost = async () => {
          if (finished) {
            return;
          }
          try {
            const state = (await window.kapHostWindowCommand!('ready')) as { minimized?: boolean };
            if (finished) {
              return;
            }
            if (state?.minimized || !document.hasFocus()) {
              return resume();
            }
            fallback = setTimeout(checkHost, 250);
          } catch {
            resume();
          }
        };
        fallback = setTimeout(checkHost, 100);
      }
    } else {
      // Non-DOM renderers have no window visibility events.
      fallback = setTimeout(resume, 100);
    }
    frame = requestAnimationFrame(
      frames === 1
        ? resume
        : () => {
            frame = requestAnimationFrame(resume);
          },
    );
  });
}
