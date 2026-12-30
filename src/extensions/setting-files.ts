import { getState, setState, sha } from './packages';
import type { Installed } from './registry';
import type { Item } from './api';
type SettingFile = { name: string; sha256: string; custom: true; size: number };
const chunkSize = 1024 * 1024;
const chunkKey = (sha: string, i: number) => 'setting-file:' + sha + ':' + i;

async function store(bytes: Uint8Array<ArrayBuffer>, hash: string) {
  for (let start = 0; start < bytes.length; start += chunkSize) {
    const slice = bytes.subarray(start, start + chunkSize);
    let text = '';
    for (let at = 0; at < slice.length; at += 32768) {
      text += String.fromCharCode(...slice.subarray(at, at + 32768));
    }
    await setState(chunkKey(hash, start / chunkSize), btoa(text));
  }
  await setState(chunkKey(hash, -1), bytes.length);
}
async function read(hash: string) {
  if (!/^[0-9a-f]{64}$/.test(hash)) {
    throw Error('配置文件摘要无效。');
  }
  const size = await getState(chunkKey(hash, -1), 0);
  if (!Number.isSafeInteger(size) || size < 132 || size > 0xffffffff) {
    throw Error('自定义配置文件已丢失，请重新导入。');
  }
  const bytes = new Uint8Array(size);
  for (let start = 0; start < size; start += chunkSize) {
    const data = atob(await getState(chunkKey(hash, start / chunkSize), ''));
    for (let i = 0; i < data.length; i++) {
      bytes[start + i] = data.charCodeAt(i);
    }
  }
  if ((await sha(bytes)) !== hash) {
    throw Error('自定义配置文件不完整，请重新导入。');
  }
  return bytes;
}

export async function readSettingFile(ext: Installed, id: string) {
  ext.require('files.import');
  if (!ext.manifest.contributes.configuration?.some((i) => i.type === 'file' && i.id === id)) {
    throw Error('未声明的文件设置');
  }
  const value = ext.info.settings[id] as SettingFile | undefined;
  return value ? read(value.sha256) : undefined;
}
export async function changeSettingFile(ext: Installed, item: Item, file?: File) {
  const key = item.id!;
  const reg = ext.owner;
  ext.require('files.import');
  const prior = ext.info.settings[key];
  const check = () => {
    if (
      reg.leases ||
      reg.installed.get(ext.id) !== ext ||
      reg.reason(ext) ||
      ext.info.settings[key] !== prior
    ) {
      throw Error('配置已更改或当前正在导出，请稍后再试。');
    }
  };
  check();
  let value: SettingFile | undefined;
  if (file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const result = await reg.run(
      ext,
      item.command!,
      { id: key, name: file.name, bytes: bytes.slice() },
      { readonly: true },
    );
    if (!result?.name || typeof result.name !== 'string') {
      throw Error('扩展未接受此文件');
    }
    value = { name: result.name, sha256: await sha(bytes), size: bytes.byteLength, custom: true };
    await store(bytes, value.sha256);
  }
  check();
  if (value) {
    ext.info.settings[key] = value;
  } else {
    delete ext.info.settings[key];
  }
  try {
    await reg.refresh();
  } catch (e) {
    if (prior) {
      ext.info.settings[key] = prior;
    } else {
      delete ext.info.settings[key];
    }
    throw e;
  }
  await reg.emit('onDidChangeConfiguration', { key }, undefined, ext);
  if (item.info?.output) {
    await reg.emit('onDidChangePrintProfile', {
      provider: ext.id,
      output: item.info.output,
      profile: value ?? item.default,
    });
  }
}
