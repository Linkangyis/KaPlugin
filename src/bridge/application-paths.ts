import { hostRequest, nativeHost, readNativeFile } from './desktop';

export type PathKey =
  | 'executable'
  | 'export'
  | 'project'
  | 'import'
  | 'production'
  | 'drawing'
  | 'document'
  | 'image'
  | 'video'
  | 'model'
  | 'workspace'
  | 'profile'
  | 'logs'
  | 'extensions'
  | 'extensionCache'
  | 'extensionDev';
export type Paths = Record<PathKey, string>;
export interface PathSettings {
  revision: number;
  effective: Paths;
  overrides: Paths;
  defaults: Paths;
  dataDir: string;
  staticDir: string;
  database: string;
  activeProfile: string;
  warning?: string;
  offline: boolean;
  customRoot: boolean;
}
type Choice = {
  kind: 'directory' | 'executable' | 'image' | 'svg' | 'project';
  initial: string;
  multiple?: boolean;
  panel?: string;
};
declare global {
  interface Window {
    kapHostChoosePaths?: (request: Choice, id: string) => Promise<void>;
  }
}
let current: PathSettings | undefined;
export function applicationPaths() {
  return current;
}
export async function loadPaths(overrides?: Paths) {
  const settings = await hostRequest<PathSettings>(
    '/__kap/paths',
    overrides
      ? {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ revision: current?.revision, overrides }),
        }
      : {},
  );
  const host = nativeHost()!;
  current = settings;
  host.exportDir = settings.effective.export;
  host.logDir = settings.effective.logs;
  return settings;
}
export function choosePaths(request: Choice): Promise<string[]> {
  if (!window.kapHostChoosePaths) {
    return Promise.reject(new Error('请在已更新的桌面客户端中选择路径'));
  }
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const remove = () => window.removeEventListener('kap-host-pick-result', receive);
    const receive = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.id !== id) {
        return;
      }
      remove();
      if (detail.error) {
        reject(new Error(detail.error));
      } else {
        resolve(detail.paths ?? []);
      }
    };
    window.addEventListener('kap-host-pick-result', receive);
    window.kapHostChoosePaths!(request, id).catch((e) => {
      remove();
      reject(e);
    });
  });
}

// Feed native choices into the same import controls as browser file picks.
// Never route a completed asynchronous pick to a newly selected part.
export async function pickInput(
  input: HTMLInputElement,
  kind: 'project' | 'image' | 'svg',
  stillCurrent: () => boolean = () => true,
) {
  const initial = kind === 'project' ? current?.effective.project : current?.effective.import;
  if (!initial || !window.kapHostChoosePaths) {
    input.value = '';
    input.click();
    return;
  }
  const paths = await choosePaths({ kind, initial, multiple: input.multiple });
  if (!paths.length) {
    return;
  }
  const files = new DataTransfer();
  for (const path of paths) {
    files.items.add(await readNativeFile(path));
  }
  if (!input.isConnected || !stillCurrent()) {
    throw new Error('导入目标已变化，请重新选择');
  }
  input.files = files.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
