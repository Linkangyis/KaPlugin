import { installFloatingDialog, showFloatingDialog } from '../editor/floating-dialogs';
import type { PanelKind } from '../editor/native-panels';
import { escapeHtml } from './fields';

type DialogOptions = {
  className: string;
  id?: string;
  panel?: PanelKind;
  width?: number;
  html?: string;
};

export function dialogElement({ className, id, panel, width, html }: DialogOptions) {
  const dialog = document.createElement('dialog');
  dialog.className = className;
  if (id) {
    dialog.id = id;
  }
  if (panel) {
    dialog.dataset.panelKind = panel;
  }
  if (width) {
    dialog.style.width = width + 'px';
  }
  if (html) {
    dialog.innerHTML = html;
  }
  return dialog;
}

export function dialogHeader(
  title: string,
  closeLabel = '关闭',
  closeAttribute = 'data-close',
  heading: 'b' | 'strong' = 'b',
) {
  return [
    '<header>',
    `<${heading}>${escapeHtml(title)}</${heading}>`,
    `<button type="button" ${closeAttribute} aria-label="${escapeHtml(closeLabel)}">×</button>`,
    '</header>',
  ].join('');
}

/**
 * Mount only after rendering the header. The host adopts the same element into
 * its own document. Use element.ownerDocument after show() to create children.
 */
export function mountDialog(element: HTMLDialogElement, mode: 'normal' | 'message' = 'normal') {
  document.body.append(element);
  const release = installFloatingDialog(element);
  const listeners = new AbortController();
  let disposed = false;
  function dispose() {
    if (disposed) {
      return;
    }
    disposed = true;
    listeners.abort();
    if (element.open) {
      element.close();
    }
    release();
    element.remove();
  }
  function show() {
    if (!disposed) {
      showFloatingDialog(element, mode);
    }
  }
  function onCancel(cancel: () => void, selector = '[data-close]') {
    const { signal } = listeners;
    element.addEventListener(
      'cancel',
      (event) => {
        event.preventDefault();
        cancel();
      },
      { signal },
    );
    for (const node of element.querySelectorAll<HTMLButtonElement>(selector)) {
      node.addEventListener('click', cancel, { signal });
    }
  }
  return { element, show, dispose, onCancel, signal: listeners.signal };
}

/** A transient inspector owns its listeners and renderer until the first close. */
export function inspectorDialog(
  options: DialogOptions & {
    mode?: 'normal' | 'message';
    closeSelector?: string;
    onOpenChange?: (open: boolean) => void;
    onDispose?: () => void;
  },
) {
  const dialog = mountDialog(dialogElement(options), options.mode);
  const { element, signal } = dialog;
  let active = true;
  function close() {
    if (!active) {
      return;
    }
    active = false;
    try {
      options.onDispose?.();
    } finally {
      dialog.dispose();
      options.onOpenChange?.(false);
    }
  }
  element.addEventListener('close', close, { signal });
  dialog.onCancel(close, options.closeSelector);
  function show() {
    if (active) {
      dialog.show();
      options.onOpenChange?.(true);
    }
  }
  return { element, show, signal, close, isOpen: () => active };
}
