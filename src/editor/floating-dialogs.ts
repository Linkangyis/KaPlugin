import './floating-dialogs.css';
import { showNativePanel, releasePanel } from './native-panels';

interface DialogState {
  dialog: HTMLDialogElement;
  header: HTMLElement | null;
  positioned: boolean;
  movedByUser: boolean;
  x: number;
  y: number;
  drag: {
    pointerId: number;
    offsetX: number;
    offsetY: number;
    startX: number;
    startY: number;
    moved: boolean;
  } | null;
  suppressClick: boolean;
  dispose: () => void;
}

const states = new Map<HTMLDialogElement, DialogState>();
let topZ = 300;
const interactive =
  'button,input,select,textarea,a,[contenteditable]:not([contenteditable="false"]),[role="button"],[data-no-drag]';
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(Math.max(min, max), value));

function viewportBounds() {
  const viewport = window.visualViewport;
  return {
    x: viewport?.offsetLeft ?? 0,
    y: viewport?.offsetTop ?? 0,
    width: viewport?.width ?? window.innerWidth,
    height: viewport?.height ?? window.innerHeight,
  };
}

function bringToFront(state: DialogState) {
  if (!state.dialog.open || state.dialog.ownerDocument !== document) {
    return;
  }
  if (topZ > 100_000) {
    const open = [...states.values()]
      .filter((s) => s.dialog.open)
      .sort((a, b) => Number(a.dialog.style.zIndex) - Number(b.dialog.style.zIndex));
    topZ = 300;
    for (const item of open) {
      item.dialog.style.zIndex = String(++topZ);
    }
  }
  state.dialog.style.zIndex = String(++topZ);
}

function place(state: DialogState, x: number, y: number) {
  const viewport = viewportBounds();
  const padding = Math.max(0, Math.min(8, viewport.width / 4, viewport.height / 4));
  const menuBottom = document.querySelector('.menu-bar')?.getBoundingClientRect().bottom ?? 0;
  const minTop = Math.max(viewport.y + padding, menuBottom > 0 ? menuBottom + 4 : viewport.y + padding);
  state.dialog.style.setProperty('--floating-dialog-top-clearance', `${minTop}px`);
  const rect = state.dialog.getBoundingClientRect();
  state.x = clamp(x, viewport.x + padding, viewport.x + viewport.width - rect.width - padding);
  state.y = clamp(y, minTop, viewport.y + viewport.height - rect.height - padding);
  state.dialog.style.left = `${state.x}px`;
  state.dialog.style.top = `${state.y}px`;
  state.positioned = true;
}

function fit(state: DialogState) {
  if (!state.dialog.open || state.dialog.ownerDocument !== document) {
    return;
  }
  if (!state.positioned || !state.movedByUser) {
    const viewport = viewportBounds();
    const rect = state.dialog.getBoundingClientRect();
    place(
      state,
      viewport.x + (viewport.width - rect.width) / 2,
      viewport.y + (viewport.height - rect.height) / 2,
    );
  } else {
    place(state, state.x, state.y);
  }
}

function stopDrag(state: DialogState) {
  const drag = state.drag;
  state.drag = null;
  state.dialog.classList.remove('is-dragging');
  if (![...states.values()].some((s) => s.drag)) {
    document.body.classList.remove('floating-dialog-dragging');
  }
  if (drag && state.header?.hasPointerCapture(drag.pointerId)) {
    state.header.releasePointerCapture(drag.pointerId);
  }
}

function handleEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.isComposing) {
    return;
  }
  const top = [...states.values()]
    .filter((s) => s.dialog.open && s.dialog.isConnected && s.dialog.ownerDocument === document)
    .sort((a, b) => Number(a.dialog.style.zIndex) - Number(b.dialog.style.zIndex))
    .at(-1);
  if (!top) {
    return;
  }
  if (
    top.dialog.hasAttribute('data-picking-root') &&
    event.target instanceof Node &&
    top.dialog.contains(event.target)
  ) {
    return;
  }
  if (
    event.target instanceof HTMLInputElement &&
    event.target.closest('.settings-search') &&
    event.target.value
  ) {
    return;
  }
  event.preventDefault();
  event.stopImmediatePropagation();
  stopDrag(top);
  // Modeless dialogs do not receive the browser's modal Esc behavior. Keep the
  // existing cancel contract so form prompts settle as cancelled, never submitted.
  const allowed = top.dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
  if (allowed && top.dialog.open) {
    top.dialog.close();
  }
}

/** Idempotent installation. Keeps existing close, cancel and form submit handlers intact. */
export function installFloatingDialog(dialog: HTMLDialogElement): () => void {
  const existing = states.get(dialog);
  if (existing) {
    return existing.dispose;
  }
  const header = dialog.querySelector<HTMLElement>(':scope > header, :scope > form > header');
  const state: DialogState = {
    dialog,
    header,
    positioned: false,
    movedByUser: false,
    x: 0,
    y: 0,
    drag: null,
    suppressClick: false,
    dispose: () => {},
  };
  const original = {
    style: dialog.getAttribute('style'),
    ariaModal: dialog.getAttribute('aria-modal'),
    hadClass: dialog.classList.contains('floating-dialog'),
  };
  dialog.classList.add('floating-dialog');
  dialog.setAttribute('aria-modal', 'false');
  states.set(dialog, state);
  if (states.size === 1) {
    document.addEventListener('keydown', handleEscape, true);
  }

  const activate = () => bringToFront(state);
  const resize = () => fit(state);
  const down = (event: PointerEvent) => {
    if (
      event.button !== 0 ||
      !event.isPrimary ||
      !dialog.open ||
      (event.target as Element).closest(interactive)
    ) {
      return;
    }
    const rect = dialog.getBoundingClientRect();
    state.drag = {
      pointerId: event.pointerId,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    };
    place(state, rect.left, rect.top);
    header?.setPointerCapture(event.pointerId);
    dialog.classList.add('is-dragging');
    document.body.classList.add('floating-dialog-dragging');
    event.preventDefault();
    event.stopPropagation();
  };
  const move = (event: PointerEvent) => {
    const drag = state.drag;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 2) {
      drag.moved = true;
      state.movedByUser = true;
    }
    place(state, event.clientX - drag.offsetX, event.clientY - drag.offsetY);
    event.preventDefault();
  };
  const up = (event: PointerEvent) => {
    if (!state.drag || state.drag.pointerId !== event.pointerId) {
      return;
    }
    state.suppressClick = state.drag.moved;
    stopDrag(state);
    // A drag released over a close/submit button must not synthesize its action.
    setTimeout(() => {
      state.suppressClick = false;
    }, 0);
  };
  const lostCapture = () => {
    if (state.drag) {
      stopDrag(state);
    }
  };
  const click = (event: MouseEvent) => {
    if (!state.suppressClick) {
      return;
    }
    state.suppressClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const closed = () => {
    if (!dialog.open) {
      stopDrag(state);
    }
  };
  const sizeObserver = new ResizeObserver(resize);
  const openObserver = new MutationObserver(() => {
    if (dialog.open) {
      fit(state);
    } else {
      stopDrag(state);
    }
  });
  sizeObserver.observe(dialog);
  openObserver.observe(dialog, { attributes: true, attributeFilter: ['open'] });
  dialog.addEventListener('pointerdown', activate, true);
  dialog.addEventListener('focusin', activate);
  dialog.addEventListener('click', click, true);
  dialog.addEventListener('close', closed);
  header?.addEventListener('pointerdown', down);
  header?.addEventListener('pointermove', move);
  header?.addEventListener('pointerup', up);
  header?.addEventListener('pointercancel', up);
  header?.addEventListener('lostpointercapture', lostCapture);
  window.addEventListener('resize', resize);
  window.visualViewport?.addEventListener('resize', resize);
  window.visualViewport?.addEventListener('scroll', resize);
  state.dispose = () => {
    releasePanel(dialog);
    stopDrag(state);
    sizeObserver.disconnect();
    openObserver.disconnect();
    dialog.removeEventListener('pointerdown', activate, true);
    dialog.removeEventListener('focusin', activate);
    dialog.removeEventListener('click', click, true);
    dialog.removeEventListener('close', closed);
    header?.removeEventListener('pointerdown', down);
    header?.removeEventListener('pointermove', move);
    header?.removeEventListener('pointerup', up);
    header?.removeEventListener('pointercancel', up);
    header?.removeEventListener('lostpointercapture', lostCapture);
    window.removeEventListener('resize', resize);
    window.visualViewport?.removeEventListener('resize', resize);
    window.visualViewport?.removeEventListener('scroll', resize);
    states.delete(dialog);
    if (!states.size) {
      document.removeEventListener('keydown', handleEscape, true);
    }
    if (!original.hadClass) {
      dialog.classList.remove('floating-dialog');
    }
    if (original.style === null) {
      dialog.removeAttribute('style');
    } else {
      dialog.setAttribute('style', original.style);
    }
    if (original.ariaModal === null) {
      dialog.removeAttribute('aria-modal');
    } else {
      dialog.setAttribute('aria-modal', original.ariaModal);
    }
  };
  if (dialog.open) {
    fit(state);
    bringToFront(state);
  }
  return state.dispose;
}

/** Open without a modal backdrop or inert page; remember a user-dragged position for this dialog. */
export function showFloatingDialog(dialog: HTMLDialogElement, mode: 'normal' | 'message' = 'normal'): void {
  installFloatingDialog(dialog);
  if (!dialog.open) {
    const details = { kind: dialog.dataset.panelKind || dialog.id || dialog.classList[0], mode };
    const notify = (open: boolean) =>
      document.dispatchEvent(new CustomEvent('kap-dialog', { detail: { ...details, open } }));
    dialog.addEventListener('close', () => notify(false), { once: true });
    queueMicrotask(() => {
      if (dialog.open) {
        notify(true);
      }
    });
  }
  if (showNativePanel(dialog, mode === 'message')) {
    return;
  }
  // Accommodate an existing modal instance during a live integration refresh.
  if (dialog.open && dialog.matches(':modal')) {
    dialog.close();
  }
  if (!dialog.open) {
    dialog.show();
  }
  const state = states.get(dialog)!;
  fit(state);
  bringToFront(state);
}
