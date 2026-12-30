import { installFloatingDialog, showFloatingDialog } from './floating-dialogs';
import { WINDOW_ICONS } from './window-controls';
export interface SaveConfirmationOptions {
  title: string;
  message: string;
  saveLabel: string;
  discardLabel: string;
  save: (progress: (text: string) => void) => Promise<boolean>;
  discard: () => Promise<void>;
  onPending?: (pending: boolean) => void;
  saveEnabled?: boolean;
}
export function confirmSave(options: SaveConfirmationOptions): Promise<boolean> {
  const dialog = document.createElement('dialog');
  dialog.className = 'save-confirmation';
  dialog.innerHTML = `<header><b></b><button type="button" aria-label="继续编辑">${WINDOW_ICONS.close}</button></header><div class="save-confirmation-body"><p></p><div class="save-confirmation-actions"><button type="button" class="primary" data-choice="save"></button><button type="button" data-choice="discard"></button><button type="button" data-choice="cancel">继续编辑</button></div></div>`;
  dialog.querySelector('header b')!.textContent = options.title;
  const message = dialog.querySelector('p')!;
  message.textContent = options.message;
  const save = dialog.querySelector<HTMLButtonElement>('[data-choice=save]')!;
  const discard = dialog.querySelector<HTMLButtonElement>('[data-choice=discard]')!;
  const cancel = dialog.querySelector<HTMLButtonElement>('[data-choice=cancel]')!;
  const close = dialog.querySelector<HTMLButtonElement>('header button')!;
  save.textContent = options.saveLabel;
  save.disabled = options.saveEnabled === false;
  discard.textContent = options.discardLabel;
  document.body.append(dialog);
  const dispose = installFloatingDialog(dialog);
  let busy = false;
  let settled = false;
  options.onPending?.(true);
  showFloatingDialog(dialog, 'message');
  return new Promise((resolve) => {
    const finish = (confirmed: boolean) => {
      if (settled) {
        return;
      }
      settled = true;
      dialog.close();
      dispose();
      dialog.remove();
      options.onPending?.(false);
      resolve(confirmed);
    };
    const setBusy = (value: boolean) => {
      busy = value;
      [save, discard, cancel, close].forEach((button) => (button.disabled = value));
      save.disabled = value || options.saveEnabled === false;
    };
    cancel.onclick = close.onclick = () => {
      if (!busy) {
        finish(false);
      }
    };
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      if (!busy) {
        finish(false);
      }
    });
    save.onclick = async () => {
      if (busy) {
        return;
      }
      setBusy(true);
      try {
        const result = await options.save((text) => (message.textContent = text));
        if (result) {
          finish(true);
        } else {
          message.textContent = '保存已取消，窗口保持打开。';
        }
      } catch (e: any) {
        message.textContent = `保存失败：${e.message}。窗口保持打开。`;
      } finally {
        setBusy(false);
      }
    };
    discard.onclick = async () => {
      if (busy) {
        return;
      }
      setBusy(true);
      try {
        await options.discard();
        finish(true);
      } catch (e: any) {
        message.textContent = `未能关闭：${e.message}。请继续编辑。`;
      } finally {
        setBusy(false);
      }
    };
  });
}
