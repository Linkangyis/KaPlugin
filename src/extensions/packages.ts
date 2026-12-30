import JSZip from 'jszip';
import { nativeHost, hostRequest } from '../bridge/desktop';
import { error, validateManifest, type Manifest } from './api';
export const hex = (data: ArrayBuffer) =>
  Array.from(new Uint8Array(data), (v) => v.toString(16).padStart(2, '0')).join('');
export const sha = async (data: BufferSource) => hex(await crypto.subtle.digest('SHA-256', data));
export async function unpack(bytes: ArrayBuffer) {
  const zip = await JSZip.loadAsync(new Uint8Array(bytes));
  const get = async (name: string) => {
    const file = zip.file(name);
    if (!file) {
      throw error('插件缺少 ' + name);
    }
    return file.async('string');
  };
  const m: Manifest = validateManifest(JSON.parse(await get('extension.json')));
  const hashes: Record<string, string> = {};
  const names = new Set<string>();
  for (const filename of Object.keys(zip.files).sort()) {
    const file = zip.files[filename];
    if (file.dir) {
      continue;
    }
    const folded = filename.toLowerCase();
    if (names.has(folded)) {
      throw error('包内文件名冲突');
    }
    names.add(folded);
    if (
      file.unsafeOriginalName !== filename ||
      filename.startsWith('/') ||
      /[\\:]/.test(filename) ||
      filename.split('/').some((p) => !p || p === '.' || p === '..' || p === '__proto__')
    ) {
      throw error('包内路径不安全');
    }
    if (filename !== 'signature.json') {
      hashes[filename] = await sha(await file.async('arraybuffer'));
    }
  }
  let signer = '';
  if (zip.file('signature.json')) {
    const signature = JSON.parse(await get('signature.json'));
    const decode = (s: string) => Uint8Array.from(atob(s), (v) => v.charCodeAt(0));
    const pub = decode(signature.publicKey);
    const key = await crypto.subtle.importKey('raw', pub, 'Ed25519', false, ['verify']);
    if (
      !(await crypto.subtle.verify(
        'Ed25519',
        key,
        decode(signature.signature),
        new TextEncoder().encode(JSON.stringify(hashes)),
      ))
    ) {
      throw error('签名校验失败');
    }
    signer = await sha(pub);
  }
  if (m.permissions.includes('native.execute') && (!signer || !hashes['bin/converter.exe'])) {
    throw error('原生扩展需要签名和可执行文件');
  }
  const code = m.main ? await get(m.main) : '';
  const profiles: Record<string, Uint8Array<ArrayBuffer>> = {};
  for (const entry of m.contributes.printOutputs ?? []) {
    if (entry.type !== 'icc') {
      continue;
    }
    const profile = zip.file(entry.profile!);
    if (!profile) {
      throw error('缺少内置 ICC 文件 ' + entry.profile);
    }
    profiles[entry.id!] = new Uint8Array(await profile.async('arraybuffer'));
  }
  const pages: Record<string, string> = {};
  for (const view of m.contributes.views || []) {
    if (view.html) {
      pages[view.id!] = await get(view.html);
    }
  }
  return {
    manifest: m,
    digest: await sha(bytes),
    code,
    pages,
    profiles,
    signer,
    binary: hashes['bin/converter.exe'],
  };
}
export type PackageData = Awaited<ReturnType<typeof unpack>>;
export const endpoint = '/__kap/extensions/';
export const post = (route: string, body: unknown) =>
  hostRequest(endpoint + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
export async function binaryRequest(route: string, opts: RequestInit = {}) {
  const h = nativeHost()!;
  const response = await fetch(new URL(endpoint + route, h.baseUrl), {
    ...opts,
    headers: { Authorization: 'Bearer ' + h.token, 'Content-Type': 'application/octet-stream' },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw error(body.error?.message || '扩展服务失败 ' + response.status);
  }
  return response.arrayBuffer();
}
let opening: Promise<IDBDatabase> | undefined;
function browserStore<T>(key: string, mode: 'get' | 'put' | 'delete', value?: T) {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('kap-extensions', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('packages');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return opening.then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction('packages', mode === 'get' ? 'readonly' : 'readwrite');
        const store = tx.objectStore('packages');
        const op =
          mode === 'get' ? store.get(key) : mode === 'delete' ? store.delete(key) : store.put(value, key);
        tx.oncomplete = () => resolve(op.result);
        tx.onabort = () => reject(tx.error);
      }),
  );
}
export async function getState<T>(key: string, fallback: T): Promise<T> {
  const value = nativeHost()
    ? (await hostRequest(endpoint + 'state?key=' + encodeURIComponent(key))).value
    : await browserStore<T>(key, 'get');
  return value ?? fallback;
}
export async function setState(key: string, value: unknown) {
  return nativeHost() ? post('state?key=' + encodeURIComponent(key), value) : browserStore(key, 'put', value);
}
export async function storePackage(pkg: PackageData, bytes: ArrayBuffer) {
  if (!nativeHost()) {
    return browserStore('zip:' + pkg.digest, 'put', bytes);
  }
  await binaryRequest('package?key=' + pkg.digest, { method: 'POST', body: bytes });
  if (pkg.binary && pkg.manifest.permissions.includes('native.execute')) {
    await post('grant?key=' + pkg.digest + '&binary=' + pkg.binary, {});
  }
}
export async function loadPackage(hash: string) {
  const buf = nativeHost()
    ? await binaryRequest('package?key=' + hash)
    : await browserStore<ArrayBuffer>('zip:' + hash, 'get');
  if (!buf || (await sha(buf)) !== hash) {
    throw error('扩展包缺失或内容已改变');
  }
  return unpack(buf);
}
export async function removePackage(hash: string) {
  if (nativeHost()) {
    await binaryRequest('package?key=' + hash, { method: 'DELETE' });
  } else {
    await browserStore('zip:' + hash, 'delete');
  }
}
