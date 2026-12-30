import { getMaterialPreset, type MaterialPreset } from '../materials/presets';

type BundledMap = NonNullable<MaterialPreset['scan']>['color'];
const MAX_MAP_BYTES = 64 * 1024 * 1024;
const BUNDLED_MAP_PATH = /^\/materials\/polyhaven\/[a-z0-9_]+\/[a-z0-9_.-]+\.(?:jpe?g|png|webp)$/;

/** Resolve an ID through the bundled catalog; callers cannot supply arbitrary image URLs. */
function trustedPreset(preset: MaterialPreset): MaterialPreset {
  const trusted = getMaterialPreset(preset.id);
  if (!trusted?.scan) {
    throw new Error(`材质 ${preset.label} 不是已安装的真实纹理材质`);
  }
  return trusted;
}

function mapURL(map: BundledMap): URL {
  if (!BUNDLED_MAP_PATH.test(map.path) || map.path.includes('..')) {
    throw new Error('内置材质资源路径无效');
  }
  if (
    !Number.isInteger(map.width) ||
    !Number.isInteger(map.height) ||
    map.width < 1 ||
    map.height < 1 ||
    map.width > 8192 ||
    map.height > 8192 ||
    map.width * map.height > 32_000_000
  ) {
    throw new Error('内置材质资源尺寸无效');
  }
  if (!/^[a-f0-9]{64}$/i.test(map.sha256)) {
    throw new Error('内置材质资源校验信息无效');
  }
  const url = new URL(map.path, location.href);
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== location.origin) {
    throw new Error('内置材质资源必须从应用本机同源目录读取');
  }
  return url;
}

async function decodeMap(blob: Blob, map: BundledMap): Promise<HTMLCanvasElement> {
  let bitmap: ImageBitmap | undefined;
  let image: HTMLImageElement | undefined;
  let objectURL: string | undefined;
  try {
    let source: CanvasImageSource;
    let width: number;
    let height: number;
    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(blob);
      } catch {
        throw new Error('内置材质图像无法解码');
      }
      source = bitmap;
      width = bitmap.width;
      height = bitmap.height;
    } else {
      image = new Image();
      objectURL = URL.createObjectURL(blob);
      image.src = objectURL;
      try {
        await image.decode();
      } catch {
        throw new Error('内置材质图像无法解码');
      }
      source = image;
      width = image.naturalWidth;
      height = image.naturalHeight;
    }
    if (width !== map.width || height !== map.height) {
      throw new Error(`内置材质图像尺寸不符：应为 ${map.width} × ${map.height}，实际为 ${width} × ${height}`);
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      canvas.width = canvas.height = 1;
      throw new Error('无法创建内置材质画布');
    }
    ctx.drawImage(source, 0, 0);
    return canvas;
  } finally {
    bitmap?.close();
    image?.removeAttribute('src');
    if (objectURL) {
      URL.revokeObjectURL(objectURL);
    }
  }
}

/** No decoded-image cache: scene Source pools own previews; each print tile is released after compositing. */
async function loadMapBlob(map: BundledMap, label: string): Promise<Blob> {
  const url = mapURL(map);
  let response: Response;
  try {
    response = await fetch(url, { credentials: 'same-origin', redirect: 'error' });
  } catch {
    throw new Error(`内置材质 ${label} 读取失败，请检查应用材质资源是否完整`);
  }
  if (!response.ok) {
    throw new Error(`内置材质 ${label} 读取失败（HTTP ${response.status}）`);
  }
  const announced = Number(response.headers.get('content-length'));
  if (Number.isFinite(announced) && announced > MAX_MAP_BYTES) {
    await response.body?.cancel();
    throw new Error(`内置材质 ${label} 文件过大`);
  }
  const blob = await response.blob();
  if (!blob.size || blob.size > MAX_MAP_BYTES) {
    throw new Error(`内置材质 ${label} 文件为空或过大`);
  }
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  const actual = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  if (actual !== map.sha256.toLowerCase()) {
    throw new Error(`内置材质 ${label} 文件校验失败，请重新安装完整材质资源`);
  }
  return blob;
}

/** The returned canvas belongs to its caller and must be released by resizing or its texture Source owner. */
export async function loadPresetImage(
  preset: MaterialPreset,
  purpose: 'print' | 'preview' = 'preview',
): Promise<HTMLCanvasElement> {
  const trusted = trustedPreset(preset);
  const map = purpose === 'print' ? trusted.scan!.color : trusted.scan!.preview;
  return decodeMap(await loadMapBlob(map, trusted.label), map);
}

/** PBR maps stay at their bundled resolution. Only explicit normal-light baking puts their shading into printed colour. */
export async function loadPresetMap(
  preset: MaterialPreset,
  map: 'normal' | 'roughness',
): Promise<HTMLCanvasElement | undefined> {
  const trusted = trustedPreset(preset);
  const entry = trusted.scan![map];
  return entry
    ? decodeMap(await loadMapBlob(entry, `${trusted.label} ${map === 'normal' ? '法线' : '粗糙度'}`), entry)
    : undefined;
}

/** Packaging keeps verified original bytes; it must not decode images or replace them with rendered/base64 copies. */
export async function loadPresetBlob(
  preset: MaterialPreset,
  map: 'color' | 'preview' | 'normal' | 'roughness',
): Promise<Blob | undefined> {
  const trusted = trustedPreset(preset);
  const entry = trusted.scan![map];
  return entry ? loadMapBlob(entry, `${trusted.label} ${map}`) : undefined;
}
