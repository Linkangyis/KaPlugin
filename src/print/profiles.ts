import { getState, setState, sha } from '../extensions/packages';
import type { Entry } from '../extensions/registry';
import { type PrintProfile, type Space, transformSettings, validateICC } from './color';
import { iccTransform } from './icc';

const keyFor = (entry: Entry) => 'profile.' + entry.item.id;
export function selectedProfile(entry: Entry) {
  return entry.ext.info.settings[keyFor(entry)] as PrintProfile | undefined;
}
const chunkSize = 1024 * 1024;
const chunkKey = (sha: string, i: number) => 'print-icc:' + sha + ':' + i;

// Never include profile bytes in settings backups, editor events or VM requests.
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
    throw Error('ICC 文件摘要无效。');
  }
  const size = await getState(chunkKey(hash, -1), 0);
  if (!Number.isSafeInteger(size) || size < 132 || size > 0xffffffff) {
    throw Error('自定义 ICC 已丢失，请重新导入。');
  }
  const bytes = new Uint8Array(size);
  for (let start = 0; start < size; start += chunkSize) {
    const data = atob(await getState(chunkKey(hash, start / chunkSize), ''));
    for (let i = 0; i < data.length; i++) {
      bytes[start + i] = data.charCodeAt(i);
    }
  }
  if ((await sha(bytes)) !== hash) {
    throw Error('自定义 ICC 不完整，请重新导入。');
  }
  return bytes;
}
export async function resolveProfile(entry: Entry) {
  const selection = selectedProfile(entry);
  const bytes = selection ? await read(selection.sha256) : (await entry.ext.pkg()).profiles[entry.item.id!];
  if (!bytes) {
    throw Error('印刷扩展缺少 ICC 文件。');
  }
  validateICC(bytes, entry.item.format as Space);
  return { bytes, sha256: await sha(bytes), custom: !!selection };
}

export async function changeProfile(entry: Entry, file?: File) {
  const { item, ext } = entry;
  const reg = ext.owner;
  ext.require('files.import');
  const assertAvailable = () => {
    if (reg.leases || reg.installed.get(ext.id) !== ext || reg.reason(ext)) {
      throw Error('扩展当前不可修改，请等待导出完成或先启用扩展。');
    }
  };
  assertAvailable();
  const key = keyFor(entry);
  const prior = selectedProfile(entry);
  let value: PrintProfile | undefined;
  if (file) {
    if (!/\.ic[cm]$/i.test(file.name)) {
      throw Error('请选择 .icc 或 .icm 文件。');
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const check = await iccTransform(bytes, item.format as Space, transformSettings({}));
    try {
      await check.convert(new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255]));
      value = { name: check.name, custom: true, sha256: await sha(bytes) };
      await store(bytes, value.sha256);
    } finally {
      check.close();
    }
  }
  assertAvailable();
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
  await reg.emit('onDidChangePrintProfile', {
    provider: ext.id,
    output: item.id,
    profile: value ?? item.profile,
  });
}
