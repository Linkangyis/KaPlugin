import { installFloatingDialog, showFloatingDialog } from '../editor/floating-dialogs';
import { desktopPanelsEnabled, type PanelKind } from '../editor/native-panels';

export const outputDialogMarkup = [
  '<dialog id="output-dialog">',
  '<header><b id="output-title"></b><button id="output-close">×</button></header>',
  '<div id="output-body"></div>',
  '</dialog>',
].join('');

type OutputEvents = {
  onClose: (kind?: string) => void;
  onClick: (event: MouseEvent, sourceId?: string) => void;
  onShow: (doc: Document) => void;
};
type OutputOptions = {
  title: string;
  content: string | HTMLElement;
  width: number;
  kind: PanelKind;
  sourceId?: string;
  bodyClass?: string;
};

/** Native reports each own a WebView. Browser reports use the original panel in place. */
export function outputDialogs(template: HTMLDialogElement, events: OutputEvents) {
  const windows = new Map<PanelKind, HTMLDialogElement>();
  const keyFor = (kind: PanelKind) => (desktopPanelsEnabled() ? kind : 'report');
  function create(key: PanelKind) {
    const detached = desktopPanelsEnabled();
    const dialog = detached ? (template.cloneNode(true) as HTMLDialogElement) : template;
    dialog.removeAttribute('open');
    if (detached) {
      document.body.append(dialog);
    }
    windows.set(key, dialog);
    const release = installFloatingDialog(dialog);
    dialog.querySelector<HTMLButtonElement>('#output-close')!.onclick = () => dialog.close();
    dialog.addEventListener('close', () => {
      if (dialog.open) {
        return;
      }
      events.onClose(dialog.dataset.panelKind);
      if (detached) {
        release();
        dialog.remove();
        windows.delete(key);
      }
    });
    if (detached) {
      dialog.addEventListener('click', (event) => {
        if (dialog.ownerDocument !== document) {
          events.onClick(event, dialog.dataset.sourceId);
        }
      });
    }
    return dialog;
  }
  function show({ title, content, width, kind, sourceId, bodyClass }: OutputOptions) {
    const key = keyFor(kind);
    const dialog = windows.get(key) ?? create(key);
    dialog.dataset.panelKind = kind;
    dialog.dataset.sourceId = sourceId ?? '';
    dialog.querySelector('#output-title')!.textContent = title;
    const body = dialog.querySelector<HTMLElement>('#output-body')!;
    body.className = bodyClass ?? '';
    if (typeof content === 'string') {
      body.innerHTML = content;
    } else {
      body.replaceChildren(content);
    }
    body.scrollTop = 0;
    dialog.style.width = width + 'px';
    showFloatingDialog(dialog);
    events.onShow(dialog.ownerDocument);
  }
  return { show, close: (kind: PanelKind) => windows.get(keyFor(kind))?.close() };
}
