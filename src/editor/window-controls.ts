const svg = (body: string) =>
  `<svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1" aria-hidden="true" focusable="false">${body}</svg>`;
export const WINDOW_ICONS = {
  minimize: svg('<path d="M1 6.5h10"/>'),
  maximize: svg('<rect x="1.5" y="1.5" width="9" height="9"/>'),
  restore: svg('<path d="M4.5 4.5V1.5h6v6H7.5"/><rect x="1.5" y="4.5" width="6" height="6"/>'),
  close: svg('<path d="M2 2l8 8M10 2l-8 8"/>'),
};
export function setWindowState(state?: { maximized?: boolean }, root: ParentNode = document) {
  const min = root.querySelector<HTMLElement>('[data-window="minimize"]');
  const max = root.querySelector<HTMLElement>('[data-window="maximize"],[data-window="restore"]');
  const close = root.querySelector<HTMLElement>('[data-window="close"]');
  if (min) {
    min.innerHTML = WINDOW_ICONS.minimize;
    min.title = '最小化';
  }
  if (max) {
    const maximized = !!state?.maximized;
    max.dataset.window = maximized ? 'restore' : 'maximize';
    max.innerHTML = maximized ? WINDOW_ICONS.restore : WINDOW_ICONS.maximize;
    max.setAttribute('aria-label', maximized ? '还原' : '最大化');
    max.title = maximized ? '还原' : '最大化';
  }
  if (close) {
    close.innerHTML = WINDOW_ICONS.close;
    close.title = '关闭';
  }
  max?.closest('.menu-bar')?.classList.toggle('is-maximized', !!state?.maximized);
}

export function bindWindowDrag(bar: HTMLElement, send: (action: string) => void) {
  const drag = bar.querySelector<HTMLElement>('.window-drag')!;
  // Wait for movement so Windows' move loop doesn't consume a double-click.
  let origin: { x: number; y: number } | undefined;
  drag.onpointerdown = (e) => {
    if (e.button === 0) {
      origin = { x: e.screenX, y: e.screenY };
      drag.setPointerCapture(e.pointerId);
    }
  };
  drag.onpointermove = (e) => {
    if (!origin || !(e.buttons & 1) || Math.hypot(e.screenX - origin.x, e.screenY - origin.y) < 3) {
      return;
    }
    origin = undefined;
    drag.releasePointerCapture(e.pointerId);
    send('drag');
  };
  drag.onpointerup =
    drag.onpointercancel =
    drag.onlostpointercapture =
      () => {
        origin = undefined;
      };
  const canMaximize = !!bar.querySelector('[data-window=maximize],[data-window=restore]');
  if (canMaximize) {
    drag.ondblclick = () => send('maximize');
  }
  drag.oncontextmenu = (e) => {
    e.preventDefault();
    if (canMaximize) {
      send('menu');
    }
  };
  bar.querySelector<HTMLElement>('.panel-resize-top')!.onpointerdown = (e) => {
    if (e.button === 0) {
      e.preventDefault();
      send('resize-top');
    }
  };
}
