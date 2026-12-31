import { chooseNativeSave, nativeHost, writeOutput } from '../bridge/desktop';
import { error } from './api';
import type { Installed } from './registry';
import { endpoint } from './packages';
import { beginExportProgress } from '../io/export-progress';
import { bounds2 } from '../render/geometry';
import { composeTextureFace } from '../render/textures';
import { compositionSourceKey } from '../render/material-compositor';
import type { Project } from '../core/types';
import type {
  NativeInput,
  NativeResult,
  NativeRunOptions,
  BoardSurface,
  ExtensionTask,
  ExtensionSaveResult,
} from '../../sdk/index';

const asBlob = (input: NativeInput = '') => (input instanceof Blob ? input : new Blob([input]));

/** Frames have a one-byte channel and a little-endian uint32 byte count. Payloads are opaque. */
export async function readToolResult(
  stream: ReadableStream<Uint8Array>,
  opts: NativeRunOptions,
  signal: AbortSignal,
): Promise<NativeResult> {
  const reader = stream.getReader();
  const chunks: Uint8Array<ArrayBuffer>[][] = [[], []];
  const header = new Uint8Array(5);
  let have = 0;
  let data = new Uint8Array(0);
  let used = 0;
  let code: number | undefined;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      let at = 0;
      while (at < value.length) {
        if (code !== undefined) {
          throw error('原生工具返回了多余的输出');
        }
        if (have < 5) {
          const n = Math.min(5 - have, value.length - at);
          header.set(value.subarray(at, at + n), have);
          at += n;
          have += n;
          if (have < 5) {
            continue;
          }
          const size = new DataView(header.buffer).getUint32(1, true);
          if (header[0] < 1 || header[0] > 4 || (header[0] === 3 && size !== 4)) {
            throw error('原生工具流头异常');
          }
          data = new Uint8Array(size);
          used = 0;
        }
        const n = Math.min(data.length - used, value.length - at);
        data.set(value.subarray(at, at + n), used);
        used += n;
        at += n;
        if (used < data.length) {
          continue;
        }
        const channel = header[0];
        have = 0;
        if (channel === 4) {
          throw error(new TextDecoder().decode(data), 'NATIVE_START_FAILED');
        }
        if (channel === 3) {
          code = new DataView(data.buffer).getInt32(0, true);
          continue;
        }
        const callback = channel === 1 ? opts.onStdout : opts.onStderr;
        const keep = channel === 1 ? opts.collectStdout : opts.collectStderr;
        if (keep ?? !callback) {
          chunks[channel - 1].push(data);
        }
        if (callback) {
          await callback(data);
        }
      }
    }
    signal.throwIfAborted();
    if (code === undefined || have !== 0) {
      throw error('原生工具连接中断，未收到退出状态', 'NATIVE_INCOMPLETE');
    }
    const merge = (parts: Uint8Array<ArrayBuffer>[]) => {
      const result = new Uint8Array(parts.reduce((n, a) => n + a.length, 0));
      let start = 0;
      for (const part of parts) {
        result.set(part, start);
        start += part.length;
      }
      return result;
    };
    return { exitCode: code, stdout: merge(chunks[0]), stderr: merge(chunks[1]) };
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function runNative(ext: Installed, id: string, opts: NativeRunOptions, lifetime: AbortSignal) {
  ext.require('native.run');
  const program = ext.manifest.contributes.nativeTools?.find((t) => t.id === id);
  if (!program || ext.owner.reason(ext) || !ext.info.trusted) {
    throw error('未声明或未授权的原生工具 ' + id, 'EXTENSION_FORBIDDEN');
  }
  const args = opts.args ?? [];
  if (
    !Array.isArray(args) ||
    args.some((a) => typeof a !== 'string' || a.includes('\0')) ||
    (!program.allowArgs && args.length)
  ) {
    throw error('工具未声明动态参数或参数有误');
  }
  const host = nativeHost();
  if (!host) {
    throw error('此工具需要 Windows 桌面客户端', 'NATIVE_UNAVAILABLE');
  }
  const signal = opts.signal ? AbortSignal.any([opts.signal, lifetime]) : lifetime;
  signal.throwIfAborted();
  const query = new URLSearchParams({ key: ext.info.digest, extension: ext.id, tool: id });
  const encoded = new TextEncoder().encode(JSON.stringify(args));
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, encoded.length, true);
  const response = await fetch(new URL(endpoint + 'native?' + query, host.baseUrl), {
    method: 'POST',
    signal,
    headers: { Authorization: 'Bearer ' + host.token, 'Content-Type': 'application/octet-stream' },
    body: new Blob([size, encoded, asBlob(opts.input)]),
  });
  if (!response.ok || !response.body) {
    const detail = await response.json().catch(() => null);
    throw error(detail?.error?.message || '原生工具服务不可用', 'NATIVE_UNAVAILABLE');
  }
  return readToolResult(response.body, opts, signal);
}

export async function saveExtensionFile(
  ext: Installed,
  signal: AbortSignal,
  name: string,
  data: NativeInput,
  options: { prompt?: boolean; outputPath?: string; overwrite?: boolean } = {},
): Promise<ExtensionSaveResult | null> {
  ext.require('files.export');
  signal.throwIfAborted();
  if (!name || /[\\/:*?"<>|]/.test(name)) {
    throw error('请输入不含路径的文件名');
  }
  let outputPath = options.outputPath;
  let overwrite = options.overwrite === true;
  if (nativeHost() && options.prompt !== false) {
    if (!window.kapHostChooseSave) {
      throw error('系统另存为对话框不可用');
    }
    const chosen = await chooseNativeSave(name);
    if (!chosen) {
      return null;
    }
    outputPath = chosen;
    overwrite = true;
  } else if (!nativeHost() && outputPath) {
    throw error('网页只能使用浏览器下载');
  }
  if (
    outputPath &&
    outputPath.slice(outputPath.lastIndexOf('.')).toLowerCase() !==
      name.slice(name.lastIndexOf('.')).toLowerCase()
  ) {
    throw error('保存路径的后缀与文件格式不一致');
  }
  signal.throwIfAborted();
  return writeOutput(asBlob(data), name, { outputPath, overwrite });
}

export function extensionTask(
  ext: Installed,
  project: Project | undefined,
  lifetime: AbortSignal,
  title: string,
): ExtensionTask {
  ext.require('ui.contribute');
  lifetime.throwIfAborted();
  const job = beginExportProgress(
    project ?? { id: ext.id, name: ext.manifest.name },
    title || ext.manifest.name,
    { cancellable: true, cancelMessage: '正在取消扩展任务…', initialMessage: '正在准备…' },
  );
  const finish = () => {
    lifetime.removeEventListener('abort', finish);
    job.finish();
  };
  lifetime.addEventListener('abort', finish, { once: true });
  return { signal: AbortSignal.any([lifetime, job.signal]), update: job.update, finish };
}

export function boardSurface(p: Project, partId: string, lifetime: AbortSignal): BoardSurface {
  const part = p.parts.find((v) => v.id === partId);
  const material = p.materials.find((m) => m.id === part?.materialId);
  if (!part || !material) {
    throw error('找不到板件或其材质', 'NOT_FOUND');
  }
  const { width: widthMm, height: heightMm } = bounds2(part);
  return {
    widthMm,
    heightMm,
    edgeColor: material.edgeColor,
    key(side) {
      return compositionSourceKey(part, material, p, side === 'back');
    },
    async compose(side, options) {
      lifetime.throwIfAborted();
      const canvas = await composeTextureFace(part, material, p, side === 'back', {
        widthMm,
        heightMm,
        widthPx: options.widthPx,
        heightPx: options.heightPx,
        purpose: options.purpose ?? 'print',
      });
      if (lifetime.aborted) {
        canvas.width = canvas.height = 1;
        lifetime.throwIfAborted();
      }
      return canvas;
    },
  };
}
