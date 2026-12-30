import './context-menu.css';

export type Shortcut = { label: string; shortcut?: string; disabled?: boolean; action: () => unknown };
export type ShortcutMenu = { title: string; items: (Shortcut | null)[] };
export interface MenuPoint {
  target: Element;
  clientX: number;
  clientY: number;
}
const editable = 'textarea,select,input:not([type=checkbox]):not([type=range]),[contenteditable=true]';

let extend: ((point: MenuPoint, menu: ShortcutMenu) => void) | undefined;
export function extendContextMenu(fn: NonNullable<typeof extend>) {
  extend = fn;
}
export function installContextMenu(
  resolve: (point: MenuPoint) => ShortcutMenu | undefined,
  onError: (error: unknown) => void,
  document: Document = globalThis.document,
) {
  const window = document.defaultView!;
  let panel: HTMLElement | undefined;
  let previous: HTMLElement | undefined;
  let press: (MenuPoint & { id: number; dragged: boolean; deferred: boolean }) | undefined;
  const close = (restore = false) => {
    panel?.remove();
    panel = undefined;
    if (restore && previous?.isConnected) {
      previous.focus({ preventScroll: true });
    }
    previous = undefined;
  };
  function open(menu: ShortcutMenu, x: number, y: number) {
    close();
    previous = (document.activeElement as HTMLElement | null) ?? undefined;
    const root = (panel = document.createElement('div'));
    root.className = 'kap-menu-panel kap-context-menu';
    root.tabIndex = -1;
    root.setAttribute('role', 'menu');
    root.setAttribute('aria-label', menu.title);
    const heading = document.createElement('div');
    heading.className = 'context-title';
    heading.textContent = menu.title;
    root.append(heading);
    let separator = true;
    for (const item of menu.items) {
      if (!item) {
        separator = true;
        continue;
      }
      if (separator) {
        const rule = document.createElement('div');
        rule.className = 'kap-menu-separator';
        rule.setAttribute('role', 'separator');
        root.append(rule);
        separator = false;
      }
      const button = document.createElement('button');
      button.className = 'kap-menu-item';
      button.type = 'button';
      button.disabled = !!item.disabled;
      button.setAttribute('role', 'menuitem');
      button.tabIndex = -1;
      const label = document.createElement('span');
      label.className = 'kap-menu-label';
      label.textContent = item.label;
      button.append(label);
      if (item.shortcut) {
        const key = document.createElement('kbd');
        key.textContent = item.shortcut;
        button.append(key);
      }
      button.onclick = (e) => {
        e.stopPropagation();
        close();
        try {
          Promise.resolve(item.action()).catch(onError);
        } catch (error) {
          onError(error);
        }
      };
      root.append(button);
    }
    document.body.append(root);
    const rect = root.getBoundingClientRect();
    root.style.left = Math.max(6, Math.min(x, window.innerWidth - rect.width - 6)) + 'px';
    root.style.top = Math.max(6, Math.min(y, window.innerHeight - rect.height - 6)) + 'px';
    root.focus({ preventScroll: true });
  }
  const show = (point: MenuPoint) => {
    try {
      const menu = resolve(point) ?? { title: '快捷操作', items: [] };
      extend?.(point, menu);
      if (menu.items.length) {
        open(menu, point.clientX, point.clientY);
      }
    } catch (error) {
      onError(error);
    }
  };
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!panel?.contains(e.target as Node)) {
        close();
      }
      press =
        e.button === 2
          ? {
              target: e.target as Element,
              id: e.pointerId,
              clientX: e.clientX,
              clientY: e.clientY,
              dragged: false,
              deferred: false,
            }
          : undefined;
    },
    true,
  );
  const track = (e: PointerEvent) => {
    if (
      press &&
      e.pointerId === press.id &&
      Math.hypot(e.clientX - press.clientX, e.clientY - press.clientY) > 4
    ) {
      press.dragged = true;
    }
  };
  document.addEventListener(
    'pointermove',
    (e) => {
      if (e.buttons & 2) {
        track(e);
      }
    },
    true,
  );
  document.addEventListener(
    'pointerup',
    (e) => {
      if (!press || press.id !== e.pointerId) {
        return;
      }
      track(e);
      if (press.deferred) {
        if (!press.dragged) {
          show(press);
        }
        press = undefined;
      }
    },
    true,
  );
  document.addEventListener(
    'pointercancel',
    () => {
      press = undefined;
    },
    true,
  );
  document.addEventListener(
    'contextmenu',
    (e) => {
      const target = e.target as Element;
      if (target.closest(editable)) {
        return;
      }
      if (panel?.contains(target)) {
        e.preventDefault();
        return;
      }
      const click = e.button === 2 ? press : undefined;
      if (
        !target.closest('.editor-app,#output-body,.pj-dialog') &&
        !click?.target.closest('.editor-app,#output-body,.pj-dialog')
      ) {
        return;
      }
      if (target.closest('#output-body') && window.getSelection()?.toString()) {
        return;
      }
      e.preventDefault();
      if (click && e.buttons & 2) {
        click.deferred = true;
        return;
      }
      press = undefined;
      if (click?.dragged) {
        return;
      }
      if (click && click.target.isConnected) {
        show(click);
      } else {
        const rect = target.getBoundingClientRect();
        show({ target, clientX: e.clientX || rect.left + 12, clientY: e.clientY || rect.top + 12 });
      }
    },
    true,
  );
  document.addEventListener(
    'keydown',
    (e) => {
      if (!panel) {
        return;
      }
      e.stopImmediatePropagation();
      if (e.key === 'Escape' || e.key === 'Tab') {
        e.preventDefault();
        close(true);
        return;
      }
      const items = [...panel.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
      if (!items.length) {
        return;
      }
      const at = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        items[at]?.click();
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        return;
      }
      e.preventDefault();
      const next =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? items.length - 1
            : e.key === 'ArrowDown'
              ? at + 1
              : at <= 0
                ? items.length - 1
                : at - 1;
      items[next % items.length].focus();
    },
    true,
  );
  document.addEventListener(
    'focusin',
    (e) => {
      if (panel && !panel.contains(e.target as Node)) {
        close();
      }
    },
    true,
  );
  document.addEventListener(
    'scroll',
    (e) => {
      if (panel && !panel.contains(e.target as Node)) {
        close();
      }
    },
    true,
  );
  window.addEventListener('blur', () => {
    press = undefined;
    close();
  });
  window.addEventListener('resize', () => close());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      close();
    }
  });
  return { close };
}
