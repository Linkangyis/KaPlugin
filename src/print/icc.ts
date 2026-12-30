import { validateICC, type Space, type TransformSettings } from './color';
export async function iccTransform(
  profile: Uint8Array<ArrayBuffer>,
  format: Space,
  options: TransformSettings,
  signal?: AbortSignal,
) {
  validateICC(profile, format);
  signal?.throwIfAborted();
  const worker = new Worker(new URL('./icc.worker.ts', import.meta.url), { type: 'module' });
  let active = true;
  function close() {
    active = false;
    worker.terminate();
  }
  async function send(data: object, transfer: Transferable[] = []) {
    signal?.throwIfAborted();
    if (!active) {
      throw Error('色彩转换器已释放。');
    }
    return new Promise<{ pixels: Uint8Array<ArrayBuffer>; name: string }>((resolve, reject) => {
      const aborted = () => {
        close();
        reject(signal?.reason);
      };
      const clear = () => {
        signal?.removeEventListener('abort', aborted);
        worker.onmessage = null;
        worker.onerror = null;
        worker.onmessageerror = null;
      };
      signal?.addEventListener('abort', aborted, { once: true });
      worker.onmessage = (event) => {
        clear();
        if (event.data.error) {
          reject(Error(event.data.error));
        } else {
          resolve(event.data);
        }
      };
      worker.onerror = (event) => {
        clear();
        reject(Error(event.message || 'ICC 工作线程加载失败。'));
      };
      worker.onmessageerror = () => {
        clear();
        reject(Error('ICC 图块通信失败。'));
      };
      try {
        worker.postMessage(data, transfer);
      } catch (e) {
        clear();
        reject(e);
      }
    });
  }
  try {
    const { name } = await send({ profile, format, options });
    return {
      name,
      close,
      async convert(rgba: Uint8Array<ArrayBuffer>) {
        return (await send({ rgba }, [rgba.buffer])).pixels;
      },
    };
  } catch (e) {
    close();
    throw e;
  }
}
