import { isImmediateControlTool } from './control-tools';
type Failure = { code: string; message: string; details?: unknown };
export interface HostInfo {
  baseUrl: string;
  token: string;
  instanceId: string;
  appName: string;
  appVersion: string;
  protocolVersion: number;
  exportDir: string;
  maxExportBytes?: number;
  logDir?: string;
  executablePath?: string;
}
declare global {
  interface Window {
    __KAP_HOST__?: HostInfo;
    kapHostWindowCommand?: (command: string) => Promise<unknown>;
    kapHostCloseApproved?: () => Promise<void>;
    kapHostCloseHandled?: () => Promise<void>;
    kapHostChooseSave?: (filename: string, requestId: string) => Promise<void>;
  }
}
let host: HostInfo | undefined;
export const nativeHost = () => host;
export async function chooseNativeSave(filename: string): Promise<string | null> {
  if (!host || !window.kapHostChooseSave) {
    return null;
  }
  const requestId = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const receive = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.id !== requestId) {
        return;
      }
      window.removeEventListener('kap-host-save-result', receive);
      if (detail.error) {
        reject(new Error(detail.error));
      } else {
        resolve(detail.path || null);
      }
    };
    window.addEventListener('kap-host-save-result', receive);
    window.kapHostChooseSave!(filename, requestId).catch((error) => {
      window.removeEventListener('kap-host-save-result', receive);
      reject(error);
    });
  });
}
export async function initializeHost() {
  if (!new URLSearchParams(location.search).has('host')) {
    return null;
  }
  await new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/__kap/bootstrap.js';
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('本机连接初始化失败'));
    document.head.append(s);
  });
  host = window.__KAP_HOST__;
  if (!host) {
    throw new Error('本机连接缺少启动信息');
  }
  return host;
}
export async function hostRequest<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  if (!host) {
    throw new Error('此功能需要桌面客户端');
  }
  const headers = new Headers(options.headers);
  headers.set('Authorization', `Bearer ${host.token}`);
  let response: Response;
  try {
    response = await fetch(new URL(path, host.baseUrl), { ...options, headers });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error;
    }
    throw Object.assign(
      new Error('本地文件服务连接中断，尚未确认操作是否完成。请检查目标文件；重启客户端后再操作。'),
      { code: 'HOST_CONNECTION_LOST' },
    );
  }
  let data: any;
  try {
    data = await response.json();
  } catch {
    throw Object.assign(
      new Error(`本地服务返回了无法读取的响应（${response.status}）。请检查目标文件并重新打开客户端。`),
      { code: 'HOST_INVALID_RESPONSE' },
    );
  }
  if (!response.ok || data.error) {
    const e = data.error || { code: 'HOST_ERROR', message: `本机请求失败 ${response.status}` };
    throw Object.assign(new Error(e.message), { code: e.code, details: e.details });
  }
  return data;
}
const post = (path: string, body: unknown) =>
  hostRequest(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
export async function readNativeFile(path: string): Promise<File> {
  const info = await post('/__kap/files/import', { path });
  const response = await fetch(info.url, { headers: { Authorization: `Bearer ${host!.token}` } });
  if (!response.ok) {
    throw new Error(`本地文件读取失败 ${response.status}`);
  }
  return new File([await response.blob()], info.name, { type: info.mime });
}
export async function writeOutput(
  blob: Blob,
  filename: string,
  options: { outputPath?: string; overwrite?: boolean; category?: 'project' } = {},
) {
  if (host) {
    const advertised = host.maxExportBytes;
    const limit =
      typeof advertised === 'number' && Number.isSafeInteger(advertised) && advertised > 0
        ? advertised
        : 256 * 1024 * 1024;
    if (blob.size > limit) {
      throw Object.assign(
        new Error(
          `导出文件为 ${(blob.size / 1048576).toFixed(1)} MiB，超过当前本地服务 ${(limit / 1048576).toFixed(0)} MiB 的写出上限。${advertised === undefined ? '请重新打开已更新的客户端后导出。' : '请拆分生产工程后分别导出。'}`,
        ),
        { code: 'FILE_TOO_LARGE', details: { bytes: blob.size, maxExportBytes: limit } },
      );
    }
    const q = new URLSearchParams({ filename, overwrite: String(options.overwrite === true) });
    if (options.category === 'project') {
      q.set('category', 'project');
    }
    if (options.outputPath) {
      q.set('outputPath', options.outputPath);
    }
    return hostRequest('/__kap/files/export?' + q, {
      method: 'POST',
      headers: { 'Content-Type': blob.type || 'application/octet-stream' },
      body: blob,
    });
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return { filename, size: blob.size, downloaded: true };
}
export class DesktopBridge {
  private sessionId = crypto.randomUUID().replaceAll('-', '');
  private running = false;
  private heartbeat?: ReturnType<typeof setInterval>;
  private backoff = 800;
  private controlAbort?: AbortController;
  constructor(
    private execute: (name: string, args: Record<string, any>, source?: string) => Promise<any>,
    private status: (text: string, busy?: boolean) => void,
  ) {}
  async start() {
    if (!host) {
      return;
    }
    this.running = true;
    await this.connect();
    this.heartbeat = setInterval(() => {
      post('/__kap/heartbeat', { sessionId: this.sessionId }).catch(() => this.status('本地工具 · 已断开'));
    }, 10000);
    this.controlAbort = new AbortController();
    void this.controlLoop(this.controlAbort.signal);
    void this.loop();
  }
  private async connect() {
    await post('/__kap/connect', { sessionId: this.sessionId });
    this.status('本地工具 · 已连接');
  }
  async reconnect() {
    if (!host) {
      throw new Error('请在桌面客户端中连接');
    }
    this.sessionId = crypto.randomUUID().replaceAll('-', '');
    await this.connect();
  }
  private async loop() {
    while (this.running) {
      try {
        const data = await hostRequest('/__kap/poll?sessionId=' + this.sessionId);
        this.backoff = 800;
        if (!data.command) {
          continue;
        }
        const command = data.command;
        this.status(`AI 操作中 · ${command.name}`, true);
        let result: unknown;
        let error: Failure | undefined;
        try {
          result = await this.execute(command.name, command.arguments || {}, 'mcp');
        } catch (e: any) {
          error = { code: e.code || 'EXECUTION_ERROR', message: e.message || String(e), details: e.details };
        }
        // A lost acknowledgement is never interpreted as permission to replay a mutation.
        try {
          await post('/__kap/result', {
            sessionId: this.sessionId,
            id: command.id,
            ...(error ? { error } : { result }),
          });
        } catch (e) {
          this.sessionId = crypto.randomUUID().replaceAll('-', '');
          throw e;
        }
        this.status('本地工具 · 已连接', false);
      } catch (e: any) {
        this.status('本地工具 · 已断开，正在重连', false);
        await new Promise((r) => setTimeout(r, this.backoff));
        this.backoff = Math.min(this.backoff * 2, 10000);
        try {
          await this.connect();
        } catch {}
      }
    }
  }
  // A separate authenticated lane carries explicit transient task controls. Ordinary writes
  // continue to await their acknowledgement in loop(), preserving serial edits.
  private async controlLoop(signal: AbortSignal) {
    while (this.running && !signal.aborted) {
      try {
        const sessionId = this.sessionId;
        const data = await hostRequest('/__kap/control-poll?sessionId=' + sessionId, { signal });
        if (!data.command || sessionId !== this.sessionId || signal.aborted) {
          continue;
        }
        const command = data.command;
        let result: unknown;
        let error: Failure | undefined;
        try {
          if (!isImmediateControlTool(command.name)) {
            throw Object.assign(new Error('控制通道仅允许已声明的任务状态、取消和瞬态播放控制'), {
              code: 'INVALID_CONTROL_COMMAND',
            });
          }
          result = await this.execute(command.name, command.arguments || {}, 'mcp');
        } catch (e: any) {
          error = { code: e.code || 'EXECUTION_ERROR', message: e.message || String(e), details: e.details };
        }
        await post('/__kap/result', { sessionId, id: command.id, ...(error ? { error } : { result }) });
      } catch {
        if (!signal.aborted) {
          await new Promise((resolve) => setTimeout(resolve, 800));
        }
      }
    }
  }
  stop() {
    this.running = false;
    this.controlAbort?.abort();
    clearInterval(this.heartbeat);
  }
}
