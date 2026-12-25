/** Give the viewport a chance to paint between completed operations.
 * A minimized WebView2 can keep visibilityState="visible" but stop sending frames.
 * The timer only releases this UI yield. It never ends a command or its computation.
 */
export function yieldForPaint(frames: 1 | 2 = 1): Promise<void> {
  return new Promise(resolve => {
    if (typeof document === 'undefined' || document.visibilityState !== 'visible' ||
        typeof requestAnimationFrame !== 'function') {
      setTimeout(resolve, 0);
      return;
    }
    let frame: number;
    const resume = () => {
      clearTimeout(fallback);
      cancelAnimationFrame(frame);
      resolve();
    };
    const fallback = setTimeout(resume, 100);
    frame = requestAnimationFrame(frames === 1 ? resume : () => {
      frame = requestAnimationFrame(resume);
    });
  });
}
