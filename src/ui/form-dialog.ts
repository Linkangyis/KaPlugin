import { installFloatingDialog, showFloatingDialog } from '../editor/floating-dialogs';
import { desktopPanelsEnabled, focusPanel, releasePanel } from '../editor/native-panels';
import { readForm } from './fields';

export const formDialogMarkup = [
  '<dialog id="form-dialog">',
  '<form method="dialog" id="dialog-form">',
  '<header><b id="dialog-title"></b><button type="button" id="dialog-x">×</button></header>',
  '<div id="dialog-fields"></div>',
  '<footer><button type="button" id="dialog-cancel">取消</button>',
  '<button class="primary" type="submit">确定</button></footer>',
  '</form></dialog>',
].join('');

export interface PromptOptions {
  mode?: 'normal' | 'message';
  panel?: 'form' | 'video';
  canSubmit?: () => boolean;
}

/** Reuse the same form between prompts so that user-dragged positions survive. */
export function formDialog(dialog: HTMLDialogElement) {
  installFloatingDialog(dialog);
  let cancel: (() => void) | undefined;
  const form = dialog.querySelector<HTMLFormElement>('#dialog-form')!;
  function focusPending() {
    return (
      !!cancel &&
      desktopPanelsEnabled() &&
      (focusPanel('form') || focusPanel('small-form') || focusPanel('video'))
    );
  }
  async function ask(
    title: string,
    html: string,
    options: PromptOptions = {},
  ): Promise<Record<string, FormDataEntryValue> | null> {
    if (focusPending()) {
      throw new Error('请先确认或取消已打开的输入窗口');
    }
    cancel?.();
    dialog.dataset.panelKind = options.panel ?? 'form';
    dialog.querySelector('#dialog-title')!.textContent = title;
    dialog.querySelector('#dialog-fields')!.innerHTML = html;
    return new Promise((resolve) => {
      const events = new AbortController();
      const { signal } = events;
      function finish(data: ReturnType<typeof readForm> | null) {
        if (signal.aborted) {
          return;
        }
        events.abort();
        cancel = undefined;
        if (data && options.canSubmit && !options.canSubmit()) {
          data = null;
        }
        dialog.close();
        releasePanel(dialog);
        resolve(data);
      }
      cancel = () => finish(null);
      form.addEventListener(
        'submit',
        (event) => {
          event.preventDefault();
          finish(readForm(form));
        },
        { signal },
      );
      for (const button of dialog.querySelectorAll<HTMLButtonElement>('#dialog-cancel,#dialog-x')) {
        button.addEventListener('click', cancel, { signal });
      }
      dialog.addEventListener(
        'cancel',
        (event) => {
          event.preventDefault();
          finish(null);
        },
        { signal },
      );
      showFloatingDialog(dialog, options.mode);
    });
  }
  return {
    ask,
    focusPending,
    cancel: () => cancel?.(),
    get pending() {
      return !!cancel;
    },
  };
}
