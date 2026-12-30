import type { Asset, Diagnostic, Material, Part, Project, TextureLayer, Vec2 } from '../core/types';
import { normalizeProfile } from '../core/geometry';
import { getMaterialPreset, type MaterialPreset } from '../materials/presets';
import { offsetProfile, placementPoint } from './model';
import { getPartManufacturing, getSheetManufacturing } from './stocks';
import { readNormalMap, normalMapAvailable } from '../core/normal-maps';

export interface AssetInspection {
  assetId: string;
  name: string;
  mime: string;
  status: 'structure-verified' | 'invalid' | 'unverified';
  /** Container checks cannot certify entropy decoding; production export still decodes every used image. */
  decodeStatus: 'not-run';
  width?: number;
  height?: number;
  orientation?: number;
  reason?: string;
}
export interface PrintFaceInspection {
  partId: string;
  partCode: string;
  side: 'front' | 'back';
  materialSide: 'front' | 'back';
  source: 'asset' | 'procedural' | 'solid' | 'preset' | 'scan';
  assetId?: string;
  /** Bundled scans retain their real catalogue identity, not a synthetic project asset ID. */
  presetId?: string;
  presetName?: string;
  presetSource?: MaterialPreset['source'];
  sourcePath?: string;
  sourceSha256?: string;
  tilePeriodMm?: Vec2;
  dimensionSource?: 'bundled-manifest';
  decodeStatus?: 'not-run';
  /** Absent for the base. Layer IDs are scoped to material face. */
  layerId?: string;
  layerName?: string;
  status: 'measured' | 'not-applicable' | 'unverified' | 'invalid';
  widthPx?: number;
  heightPx?: number;
  effectiveDpi?: number;
  targetDpi: number;
}
export interface ReadinessReport {
  diagnostics: Diagnostic[];
  assemblyCoverage: {
    totalParts: number;
    coveredParts: number;
    missingPartIds: string[];
    repeatedPartIds: string[];
    emptyStepIds: string[];
  };
  assetInspections: AssetInspection[];
  printFaces: PrintFaceInspection[];
  scope: string[];
}

const invalid = (reason: string): never => {
  throw new Error(reason);
};
const be16 = (b: Uint8Array, i: number) => b[i] * 256 + b[i + 1];
const be32 = (b: Uint8Array, i: number) => b[i] * 16777216 + b[i + 1] * 65536 + b[i + 2] * 256 + b[i + 3];
const le24 = (b: Uint8Array, i: number) => b[i] + b[i + 1] * 256 + b[i + 2] * 65536;
const le32 = (b: Uint8Array, i: number) => le24(b, i) + b[i + 3] * 16777216;
const ascii = (b: Uint8Array, i: number, length: number) => String.fromCharCode(...b.subarray(i, i + length));
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) {
    n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  }
  return n >>> 0;
});
function crc32(bytes: Uint8Array, start: number, end: number) {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) {
    crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
interface ImageHeader {
  width: number;
  height: number;
  orientation?: number;
  unverified?: string;
}
function pngHeader(bytes: Uint8Array): ImageHeader {
  if (![137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n)) {
    invalid('PNG 文件签名无效');
  }
  let at = 8;
  let width = 0;
  let height = 0;
  let dataBytes = 0;
  let palette = false;
  let colorType = -1;
  let ended = false;
  let animated = false;
  let orientation: number | undefined;
  while (at < bytes.length) {
    if (at + 12 > bytes.length) {
      invalid('PNG 数据块被截断');
    }
    const size = be32(bytes, at);
    const kind = ascii(bytes, at + 4, 4);
    const end = at + 12 + size;
    if (end > bytes.length) {
      invalid(`PNG ${kind} 数据块被截断`);
    }
    if (crc32(bytes, at + 4, end - 4) !== be32(bytes, end - 4)) {
      invalid(`PNG ${kind} 校验值不匹配`);
    }
    if (at === 8 && kind !== 'IHDR') {
      invalid('PNG 首块必须是 IHDR');
    }
    if (kind === 'IHDR') {
      if (at !== 8 || size !== 13) {
        invalid('PNG IHDR 重复或长度不合法');
      }
      width = be32(bytes, at + 8);
      height = be32(bytes, at + 12);
      colorType = bytes[at + 17];
      const bitDepth = bytes[at + 16];
      const depths: Record<number, number[]> = {
        0: [1, 2, 4, 8, 16],
        2: [8, 16],
        3: [1, 2, 4, 8],
        4: [8, 16],
        6: [8, 16],
      };
      if (!depths[colorType]?.includes(bitDepth) || bytes[at + 18] || bytes[at + 19] || bytes[at + 20] > 1) {
        invalid('PNG 像素格式不合法');
      }
    }
    if (kind === 'PLTE') {
      if (!size || size % 3 || size > 768) {
        invalid('PNG 调色板不合法');
      }
      palette = true;
    }
    if (kind === 'IDAT') {
      dataBytes += size;
    }
    if (kind === 'acTL') {
      animated = true;
    }
    if (kind === 'eXIf') {
      orientation = exifOrientation(bytes, at + 8, end - 4) ?? orientation;
    }
    if (kind === 'IEND') {
      if (size) {
        invalid('PNG IEND 长度不合法');
      }
      ended = true;
      break;
    }
    at = end;
  }
  if (!ended || !dataBytes || (colorType === 3 && !palette)) {
    invalid('PNG 缺少完整像素数据、调色板或结束块');
  }
  if (orientation && orientation >= 5) {
    [width, height] = [height, width];
  }
  return {
    width,
    height,
    orientation,
    ...(animated ? { unverified: '动画 PNG 未验证实际印刷帧，请导入静态图片' } : {}),
  };
}
function exifOrientation(bytes: Uint8Array, begin: number, end: number): number | undefined {
  const base = begin + (ascii(bytes, begin, 6) === 'Exif\0\0' ? 6 : 0);
  const little = ascii(bytes, base, 2) === 'II';
  if (!little && ascii(bytes, base, 2) !== 'MM') {
    return;
  }
  const u16 = (i: number) => (little ? bytes[i] + bytes[i + 1] * 256 : be16(bytes, i));
  const u32 = (i: number) => (little ? le32(bytes, i) : be32(bytes, i));
  if (base + 8 > end || u16(base + 2) !== 42) {
    return;
  }
  const ifd = base + u32(base + 4);
  if (ifd + 2 > end) {
    return;
  }
  for (let n = 0, count = Math.min(u16(ifd), 4096); n < count; n++) {
    const at = ifd + 2 + n * 12;
    if (at + 12 > end) {
      return;
    }
    if (u16(at) === 0x112 && u16(at + 2) === 3 && u32(at + 4) === 1) {
      const value = u16(at + 8);
      return value >= 1 && value <= 8 ? value : undefined;
    }
  }
}
function jpegHeader(bytes: Uint8Array): ImageHeader {
  if (bytes[0] !== 255 || bytes[1] !== 216) {
    invalid('JPEG 文件签名无效');
  }
  let at = 2;
  let width = 0;
  let height = 0;
  let scan = false;
  let ended = false;
  let orientation: number | undefined;
  let unsupported = false;
  while (at < bytes.length) {
    if (bytes[at++] !== 255) {
      invalid('JPEG 标记损坏');
    }
    while (bytes[at] === 255) {
      at++;
    }
    const kind = bytes[at++];
    if (kind === 217) {
      ended = true;
      break;
    }
    if (kind === 216 || kind === 0 || kind === undefined) {
      invalid('JPEG 标记不合法');
    }
    if ((kind >= 208 && kind <= 215) || kind === 1) {
      continue;
    }
    if (at + 2 > bytes.length) {
      invalid('JPEG 数据段被截断');
    }
    const length = be16(bytes, at);
    const end = at + length;
    if (length < 2 || end > bytes.length) {
      invalid('JPEG 数据段长度越界');
    }
    if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(kind)) {
      if (length < 8 || length !== 8 + 3 * bytes[at + 7]) {
        invalid('JPEG SOF 像素格式被截断');
      }
      height = be16(bytes, at + 3);
      width = be16(bytes, at + 5);
      unsupported ||= ![192, 193, 194].includes(kind);
    }
    if (kind === 225) {
      orientation = exifOrientation(bytes, at + 2, end) ?? orientation;
    }
    at = end;
    if (kind === 218) {
      scan = true;
      // Entropy-coded bytes may contain FF00 escapes and restart markers.
      while (at < bytes.length) {
        if (bytes[at] !== 255) {
          at++;
          continue;
        }
        let next = at + 1;
        while (bytes[next] === 255) {
          next++;
        }
        if (bytes[next] === 0 || (bytes[next] >= 208 && bytes[next] <= 215)) {
          at = next + 1;
          continue;
        }
        break;
      }
    }
  }
  if (!ended || !scan || !width || !height) {
    invalid('JPEG 缺少图像尺寸、扫描数据或结束标记');
  }
  if (orientation && orientation >= 5) {
    [width, height] = [height, width];
  }
  return {
    width,
    height,
    orientation,
    ...(unsupported ? { unverified: '此 JPEG 编码方式尚未验证，请重新导出为基线 JPEG 或 PNG' } : {}),
  };
}
function webpHeader(bytes: Uint8Array): ImageHeader {
  if (ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP' || bytes.length < 20) {
    invalid('WebP 文件签名无效');
  }
  const fileEnd = le32(bytes, 4) + 8;
  if (fileEnd > bytes.length || fileEnd < 20) {
    invalid('WebP 容器被截断');
  }
  let at = 12;
  let width = 0;
  let height = 0;
  let image = false;
  let animated = false;
  let orientation: number | undefined;
  while (at < fileEnd) {
    if (at + 8 > fileEnd) {
      invalid('WebP 数据块被截断');
    }
    const kind = ascii(bytes, at, 4);
    const size = le32(bytes, at + 4);
    const data = at + 8;
    const end = data + size;
    if (end > fileEnd) {
      invalid('WebP 数据块长度越界');
    }
    if (kind === 'VP8X') {
      if (size !== 10) {
        invalid('WebP 扩展头长度不合法');
      }
      width = le24(bytes, data + 4) + 1;
      height = le24(bytes, data + 7) + 1;
      animated ||= !!(bytes[data] & 2);
    } else if (kind === 'VP8 ') {
      if (
        size < 10 ||
        bytes[data] & 1 ||
        bytes[data + 3] !== 157 ||
        bytes[data + 4] !== 1 ||
        bytes[data + 5] !== 42
      ) {
        invalid('WebP VP8 帧头不合法');
      }
      const frameWidth = (bytes[data + 6] + bytes[data + 7] * 256) & 16383;
      const frameHeight = (bytes[data + 8] + bytes[data + 9] * 256) & 16383;
      if (width && (width !== frameWidth || height !== frameHeight)) {
        invalid('WebP 画布和像素帧尺寸不一致');
      }
      width = frameWidth;
      height = frameHeight;
      image = true;
    } else if (kind === 'VP8L') {
      if (size < 5 || bytes[data] !== 47 || bytes[data + 4] >> 5) {
        invalid('WebP 无损帧头不合法');
      }
      const bits = le32(bytes, data + 1);
      const frameWidth = (bits & 16383) + 1;
      const frameHeight = ((bits >>> 14) & 16383) + 1;
      if (width && (width !== frameWidth || height !== frameHeight)) {
        invalid('WebP 画布和像素帧尺寸不一致');
      }
      width = frameWidth;
      height = frameHeight;
      image = true;
    } else if (kind === 'ANMF') {
      animated = true;
    } else if (kind === 'EXIF') {
      orientation = exifOrientation(bytes, data, end) ?? orientation;
    }
    at = end + (size & 1);
  }
  if (!width || !height || (!image && !animated)) {
    invalid('WebP 缺少可读图像尺寸或帧');
  }
  if (orientation && orientation >= 5) {
    [width, height] = [height, width];
  }
  return {
    width,
    height,
    orientation,
    ...(animated ? { unverified: '动画 WebP 未验证实际印刷帧，请导入静态图片' } : {}),
  };
}
export function inspectImageAsset(asset: Asset): AssetInspection {
  const result: AssetInspection = {
    assetId: asset.id,
    name: asset.name,
    mime: asset.mime,
    status: 'unverified',
    decodeStatus: 'not-run',
  };
  try {
    if (!asset.dataUrl.startsWith(`data:${asset.mime};base64,`)) {
      invalid('图片 MIME 与内嵌数据不一致');
    }
    const encoded = asset.dataUrl.slice(asset.dataUrl.indexOf(',') + 1);
    if (encoded.length > 28 * 1024 * 1024) {
      invalid('图片资源超过允许的 20 MB');
    }
    const binary = atob(encoded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const header =
      asset.mime === 'image/png'
        ? pngHeader(bytes)
        : asset.mime === 'image/jpeg'
          ? jpegHeader(bytes)
          : asset.mime === 'image/webp'
            ? webpHeader(bytes)
            : undefined;
    if (!header) {
      return { ...result, reason: '未支持的图像类型，无法验证像素尺寸' };
    }
    if (!header.width || !header.height || header.width > 2147483647 || header.height > 2147483647) {
      invalid('图像像素尺寸不合法');
    }
    return {
      ...result,
      status: header.unverified ? 'unverified' : 'structure-verified',
      width: header.width,
      height: header.height,
      orientation: header.orientation,
      reason: header.unverified,
    };
  } catch (error) {
    return { ...result, status: 'invalid', reason: (error as Error).message };
  }
}

/** Minimum singular value of the UV-to-source-pixel derivative, in pixels per inch. */
function derivativeDpi(a: number, b: number, c: number, d: number): number {
  const trace = a * a + b * b + c * c + d * d;
  const determinant = (a * d - b * c) ** 2;
  // det/lambdaMax avoids catastrophic cancellation in very anisotropic maps.
  const maximum = (trace + Math.sqrt(Math.max(0, trace * trace - 4 * determinant))) / 2;
  return maximum > 0 ? Math.sqrt(determinant / maximum) * 25.4 : 0;
}
export function effectiveTextureDpi(
  widthPx: number,
  heightPx: number,
  widthMm: number,
  heightMm: number,
  scale: Vec2,
  rotationDeg: number,
): number {
  const angle = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return derivativeDpi(
    (widthPx * scale[0] * cos) / widthMm,
    (widthPx * scale[0] * sin) / heightMm,
    (-heightPx * scale[1] * sin) / widthMm,
    (heightPx * scale[1] * cos) / heightMm,
  );
}
/** Mirrors faceSampling's millimetre-based preset UVs. Rotation is applied to
 * physical space before period/scale, so rotating a tile cannot restore detail.
 * Part dimensions, offsets, mirrored printing and preview pixels do not alter it. */
export function effectivePresetTextureDpi(
  widthPx: number,
  heightPx: number,
  periodMm: Vec2,
  scale: Vec2,
  rotationDeg: number,
): number {
  const angle = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return derivativeDpi(
    (widthPx * scale[0] * cos) / periodMm[0],
    (-widthPx * scale[0] * sin) / periodMm[0],
    (heightPx * scale[1] * sin) / periodMm[1],
    (heightPx * scale[1] * cos) / periodMm[1],
  );
}
const bounds = (part: Part) => ({
  width: Math.max(...part.outline.map((v) => v[0])) - Math.min(...part.outline.map((v) => v[0])),
  height: Math.max(...part.outline.map((v) => v[1])) - Math.min(...part.outline.map((v) => v[1])),
});
function printFace(
  part: Part,
  material: Material,
  side: 'front' | 'back',
  assets: Map<string, AssetInspection>,
  targetDpi: number,
): PrintFaceInspection {
  const back = (side === 'back') !== !!part.flipPrint;
  const assetId = back ? material.backTextureAssetId : material.textureAssetId;
  const preset = getMaterialPreset(back ? material.backPresetId : material.presetId);
  const face: PrintFaceInspection = {
    partId: part.id,
    partCode: part.code,
    side,
    materialSide: back ? 'back' : 'front',
    source: assetId ? 'asset' : preset?.scan ? 'scan' : preset ? 'preset' : back ? 'solid' : 'procedural',
    status: 'not-applicable',
    targetDpi,
  };
  if (!assetId) {
    if (preset?.scan) {
      const image = preset.scan.color;
      const period = (back ? material.backTexturePeriodMm : material.texturePeriodMm) ?? preset.tileSizeMm;
      const scale = back ? (material.backTextureScale ?? material.textureScale) : material.textureScale;
      const rotation = back
        ? (material.backTextureRotation ?? material.textureRotation)
        : material.textureRotation;
      const measured: PrintFaceInspection = {
        ...face,
        presetId: preset.id,
        presetName: preset.label,
        presetSource: preset.source ? structuredClone(preset.source) : undefined,
        sourcePath: image.path,
        sourceSha256: image.sha256,
        tilePeriodMm: [...period],
        dimensionSource: 'bundled-manifest',
        decodeStatus: 'not-run',
        widthPx: image.width,
        heightPx: image.height,
        status: 'invalid',
      };
      if (
        !Number.isInteger(image.width) ||
        !Number.isInteger(image.height) ||
        image.width < 1 ||
        image.height < 1 ||
        !period.every((n) => Number.isFinite(n) && n > 0)
      ) {
        return measured;
      }
      return {
        ...measured,
        status: 'measured',
        effectiveDpi: effectivePresetTextureDpi(image.width, image.height, period, scale, rotation),
      };
    }
    // Only procedural presets have no source-pixel ceiling. Scans must use the
    // original colour image rather than the preview/normal-map resolution.
    if (preset || back) {
      return face;
    }
    const size = bounds(part);
    const ppm = Math.min(4, 1024 / Math.max(1, size.width, size.height));
    const widthPx = Math.max(16, Math.ceil(size.width * ppm));
    const heightPx = Math.max(16, Math.ceil(size.height * ppm));
    return {
      ...face,
      status: 'measured',
      widthPx,
      heightPx,
      effectiveDpi: effectiveTextureDpi(
        widthPx,
        heightPx,
        size.width,
        size.height,
        material.textureScale,
        material.textureRotation,
      ),
    };
  }
  face.assetId = assetId;
  const info = assets.get(assetId);
  if (!info || info.status === 'invalid') {
    return { ...face, status: 'invalid' };
  }
  if (!info.width || !info.height) {
    return { ...face, status: 'unverified' };
  }
  const scale = back ? (material.backTextureScale ?? material.textureScale) : material.textureScale;
  const rotation = back
    ? (material.backTextureRotation ?? material.textureRotation)
    : material.textureRotation;
  const size = bounds(part);
  const dpi = effectiveTextureDpi(info.width, info.height, size.width, size.height, scale, rotation);
  return {
    ...face,
    status: info.status === 'unverified' ? 'unverified' : 'measured',
    widthPx: info.width,
    heightPx: info.height,
    effectiveDpi: dpi,
  };
}

/** Pixel density after fitting a picture into its own physical millimetre box.
 * Image rotation/mirroring preserve singular values; base UV never applies here. */
export function effectiveLayerDpi(
  widthPx: number,
  heightPx: number,
  size: Vec2,
  fit: TextureLayer['fit'],
): number {
  const x = size[0] / widthPx;
  const y = size[1] / heightPx;
  return fit === 'contain' ? 25.4 / Math.min(x, y) : 25.4 / Math.max(x, y);
}
function printLayer(
  part: Part,
  side: 'front' | 'back',
  layer: TextureLayer,
  assets: Map<string, AssetInspection>,
  targetDpi: number,
): PrintFaceInspection {
  const face: PrintFaceInspection = {
    partId: part.id,
    partCode: part.code,
    side,
    materialSide: (side === 'back') !== !!part.flipPrint ? 'back' : 'front',
    source: 'asset',
    assetId: layer.assetId,
    layerId: layer.id,
    layerName: layer.name,
    status: 'invalid',
    targetDpi,
  };
  const info = assets.get(layer.assetId);
  if (!info || info.status === 'invalid') {
    return face;
  }
  if (!info.width || !info.height) {
    return { ...face, status: 'unverified' };
  }
  return {
    ...face,
    status: info.status === 'unverified' ? 'unverified' : 'measured',
    widthPx: info.width,
    heightPx: info.height,
    effectiveDpi: effectiveLayerDpi(info.width, info.height, layer.size, layer.fit),
  };
}
const visibleLayers = (layers: TextureLayer[] | undefined) =>
  (layers ?? []).filter((layer) => layer.visible && layer.opacity > 0);

/** Additional print/tutorial readiness checks; topology/layout/joints are inspected by their dedicated validators. */
export function inspectReadiness(project: Project): ReadinessReport {
  const diagnostics: Diagnostic[] = [];
  const report: ReadinessReport = {
    diagnostics,
    assemblyCoverage: {
      totalParts: project.parts.length,
      coveredParts: 0,
      missingPartIds: [],
      repeatedPartIds: [],
      emptyStepIds: [],
    },
    assetInspections: [],
    printFaces: [],
    scope: [
      '检查零件编号、装配步骤覆盖、图片容器完整性和实际 UV 的最低有效 DPI。',
      '图片结构检查不等于像素解码通过；正式导出仍须完成每张图像解码。程序生成纹理记录实际分辨率，但不按导入图片质量规则报警。',
      '内置扫描材质按原色贴图像素、毫米平铺周期与实际缩放计算最低有效 DPI；尺寸来自随应用发布的清单，此静态检查未执行原图解码或文件校验。',
      '低分辨率为印刷质量警告；不推断材料强度、胶水强度或实物加工公差。',
    ],
  };
  const codeOwners = new Map<string, Part[]>();
  const stepsByPart = new Map<string, string[]>();
  const partMap = new Map(project.parts.map((p) => [p.id, p]));
  for (const part of project.parts) {
    const manufacturing = getPartManufacturing(project, part);
    const code = part.code.trim();
    if (!code) {
      diagnostics.push({
        severity: 'error',
        code: 'EMPTY_PART_CODE',
        partId: part.id,
        message: `${part.name} 没有零件编号，无法对应刀线、零件表和装配说明。`,
      });
    } else {
      codeOwners.set(code, [...(codeOwners.get(code) ?? []), part]);
    }
    // All current cutting paths round to 4 decimal places, even in die-cut mode.
    const round = (ring: Vec2[]) => ring.map(([x, y]): Vec2 => [+x.toFixed(4), +y.toFixed(4)]);
    try {
      normalizeProfile(part); // Existing validator owns invalid source profiles.
      // An outer-only inward offset splitting into islands proves that a material
      // neck is below the configured bridge width. Holes are intentionally omitted
      // because productionPreflight already owns hole-to-edge/hole-to-hole gaps.
      // Leave two cutting-grid units of tolerance; a bridge exactly at the limit
      // should not be diagnosed because its centreline vanishes under erosion.
      const neckProbe = (manufacturing.minBridge - 0.0002) / 2;
      if (neckProbe > 0) {
        try {
          offsetProfile({ ...part, holes: [] }, -neckProbe);
        } catch (error) {
          const result = error as { code?: string; details?: { after?: { components?: number } } };
          if (result.code === 'KERF_TOPOLOGY_CHANGE' && (result.details?.after?.components ?? 0) > 1) {
            diagnostics.push({
              severity: 'warning',
              code: 'OUTLINE_THIN_NECK',
              partId: part.id,
              message: `${part.code} 的外轮廓存在小于配置桥宽 ${manufacturing.minBridge} mm 的细颈，内缩检查后分成多块；请加宽连接处或制作样件验证。此项不代表已计算材料强度。`,
            });
          }
        }
      }
      const placement = project.layout?.placements.find((item) => item.partId === part.id);
      if (!placement) {
        continue;
      } // Missing layout is reported by productionPreflight.
      const sheetManufacturing = getSheetManufacturing(project, project.layout!, placement.sheet);
      const paths = offsetProfile(
        part,
        sheetManufacturing.process === 'laser' ? sheetManufacturing.kerf / 2 : 0,
      ).map((ring) => ring.map((point) => placementPoint(part, placement, point)));
      const rounded = { outline: round(paths[0]), holes: paths.slice(1).map(round) };
      try {
        for (const ring of [rounded.outline, ...rounded.holes]) {
          if (
            ring.some(
              (p, i) => p[0] === ring[(i + 1) % ring.length][0] && p[1] === ring[(i + 1) % ring.length][1],
            )
          ) {
            throw new Error('相邻刀线顶点合并');
          }
        }
        normalizeProfile(rounded);
      } catch {
        diagnostics.push({
          severity: 'error',
          code: 'CUT_PRECISION_COLLAPSE',
          partId: part.id,
          message: `${part.code} 在 0.0001 mm 刀线输出精度下出现顶点合并、孔洞接触或轮廓无效，请简化或放大细节。`,
        });
      }
    } catch {
      /* Source geometry diagnostics are emitted by validateProject. */
    }
  }
  for (const [code, owners] of codeOwners) {
    if (owners.length > 1) {
      for (const part of owners) {
        diagnostics.push({
          severity: 'error',
          code: 'DUPLICATE_PART_CODE',
          partId: part.id,
          message: `零件编号 ${code} 重复用于 ${owners.map((p) => p.name).join('、')}，无法唯一定位实物，请使用不同编号。`,
        });
      }
    }
  }
  for (const step of project.steps) {
    if (!step.partIds.length) {
      report.assemblyCoverage.emptyStepIds.push(step.id);
      diagnostics.push({
        severity: 'warning',
        code: 'EMPTY_ASSEMBLY_STEP',
        field: `steps.${step.id}`,
        message: `装配步骤「${step.name}」没有零件，将产生空装配图。`,
      });
    }
    const seen = new Set<string>();
    for (const id of step.partIds) {
      if (!partMap.has(id)) {
        continue;
      } // Reference validator owns missing IDs.
      if (seen.has(id)) {
        diagnostics.push({
          severity: 'error',
          code: 'DUPLICATE_STEP_PART',
          partId: id,
          field: `steps.${step.id}`,
          message: `步骤「${step.name}」重复列出 ${partMap.get(id)!.code}。`,
        });
        continue;
      }
      seen.add(id);
      stepsByPart.set(id, [...(stepsByPart.get(id) ?? []), step.name]);
    }
  }
  for (const part of project.parts) {
    const steps = stepsByPart.get(part.id) ?? [];
    if (!steps.length) {
      if (project.parts.length === 1 && !project.steps.length) {
        report.assemblyCoverage.coveredParts++;
        continue;
      }
      report.assemblyCoverage.missingPartIds.push(part.id);
      diagnostics.push({
        severity: 'error',
        code: 'PART_WITHOUT_STEP',
        partId: part.id,
        message: `${part.code} 尚未编入装配步骤，无法交付完整安装说明。`,
      });
    } else {
      report.assemblyCoverage.coveredParts++;
      if (steps.length > 1) {
        report.assemblyCoverage.repeatedPartIds.push(part.id);
        diagnostics.push({
          severity: 'error',
          code: 'PART_REPEATED_ASSEMBLY',
          partId: part.id,
          message: `${part.code} 在「${steps.join('」、「')}」中重复装入；当前步骤表示首次安装，请只保留一个安装步骤。`,
        });
      }
    }
  }
  const materialMap = new Map(project.materials.map((m) => [m.id, m]));
  const usedAssetIds = new Set<string>();
  for (const part of project.parts) {
    const material = materialMap.get(part.materialId);
    if (!material) {
      continue;
    }
    for (const id of [material.textureAssetId, material.backTextureAssetId]) {
      if (id) {
        usedAssetIds.add(id);
      }
    }
    for (const back of [false, true]) {
      const normal = readNormalMap(material, back);
      if ((normal.source === 'normal' || normal.source === 'height') && normal.assetId) {
        usedAssetIds.add(normal.assetId);
      }
    }
    for (const layer of [
      ...visibleLayers(material.textureLayers),
      ...visibleLayers(material.backTextureLayers),
    ]) {
      usedAssetIds.add(layer.assetId);
    }
  }
  report.assetInspections = project.assets.filter((a) => usedAssetIds.has(a.id)).map(inspectImageAsset);
  const images = new Map(report.assetInspections.map((a) => [a.assetId, a]));
  for (const image of report.assetInspections) {
    if (image.status !== 'structure-verified') {
      diagnostics.push({
        severity: image.status === 'invalid' ? 'error' : 'warning',
        code: image.status === 'invalid' ? 'PRINT_ASSET_INVALID' : 'PRINT_ASSET_UNVERIFIED',
        field: `assets.${image.assetId}`,
        message: `印刷图片「${image.name}」${image.status === 'invalid' ? '无效' : '未完整验证'}：${image.reason}`,
      });
    }
    if (
      image.width &&
      image.height &&
      (image.width > 16384 || image.height > 16384 || image.width * image.height > 64_000_000)
    ) {
      diagnostics.push({
        severity: 'warning',
        code: 'PRINT_ASSET_LARGE',
        field: `assets.${image.assetId}`,
        message: `印刷图片「${image.name}」为 ${image.width}×${image.height} px，可能超过图形设备纹理尺寸或内存限制；请检查实际导出或缩小源图片。`,
      });
    }
  }
  for (const part of project.parts) {
    const material = materialMap.get(part.materialId);
    if (!material) {
      continue;
    }
    const manufacturing = getPartManufacturing(project, part);
    for (const side of ['front', 'back'] as const) {
      const normalBack = (side === 'back') !== !!part.flipPrint;
      const normal = readNormalMap(material, normalBack);
      if (normal.printEnabled && normal.source !== 'off' && normal.strength > 0 && normal.printStrength > 0) {
        if (!normalMapAvailable(material, normalBack)) {
          diagnostics.push({
            severity: 'warning',
            code: 'PRINT_RELIEF_UNAVAILABLE',
            partId: part.id,
            field: `print.${side}.normalMap`,
            message: `${part.code} ${side === 'front' ? '正面' : '背面'}已启用印刷明暗，但当前基底没有可用法线图；请导入法线/高度图，或选择从基底估算高度。`,
          });
        }
      }
      const face = printFace(part, material, side, images, manufacturing.printDpi);
      report.printFaces.push(face);
      if (face.source === 'scan' && face.status === 'invalid') {
        diagnostics.push({
          severity: 'error',
          code: 'PRINT_PRESET_INVALID',
          partId: part.id,
          field: `print.${side}`,
          message: `${part.code} ${side === 'front' ? '正面' : '背面'}扫描材质「${face.presetName}」的原图像素尺寸或毫米平铺周期无效，请重新选择材质或修复材质资源。`,
        });
      }
      if (
        (face.source === 'asset' || face.source === 'scan') &&
        face.effectiveDpi !== undefined &&
        face.effectiveDpi < manufacturing.printDpi - 0.5
      ) {
        const label =
          face.source === 'scan'
            ? `扫描材质「${face.presetName}」按原色贴图 ${face.widthPx}×${face.heightPx} px、平铺周期 ${face.tilePeriodMm![0]}×${face.tilePeriodMm![1]} mm 与当前缩放、旋转`
            : '图片按当前尺寸、缩放和旋转';
        diagnostics.push({
          severity: 'warning',
          code: 'PRINT_EFFECTIVE_DPI_LOW',
          partId: part.id,
          field: `print.${side}`,
          message: `${part.code} ${side === 'front' ? '正面' : '背面'}${label}的最低有效分辨率约 ${face.effectiveDpi.toFixed(1)} dpi，低于目标 ${manufacturing.printDpi} dpi；提高输出 DPI 不会补回源图细节。`,
        });
      }
      const layers =
        (side === 'back') !== !!part.flipPrint ? material.backTextureLayers : material.textureLayers;
      for (const layer of visibleLayers(layers)) {
        const picture = printLayer(part, side, layer, images, manufacturing.printDpi);
        const field = `print.${side}.layers.${layer.id}`;
        const label = `${part.code} ${side === 'front' ? '正面' : '背面'}图层「${layer.name}」`;
        report.printFaces.push(picture);
        if (picture.status === 'invalid') {
          diagnostics.push({
            severity: 'error',
            code: images.has(layer.assetId) ? 'PRINT_LAYER_ASSET_INVALID' : 'PRINT_LAYER_ASSET_MISSING',
            partId: part.id,
            field,
            message: `${label}引用的图片${images.has(layer.assetId) ? `无效：${images.get(layer.assetId)!.reason}` : '不存在，请重新导入或选择图片'}。`,
          });
        } else if (picture.status === 'unverified') {
          diagnostics.push({
            severity: 'warning',
            code: 'PRINT_LAYER_ASSET_UNVERIFIED',
            partId: part.id,
            field,
            message: `${label}的图片尚未完整验证，正式导出必须通过像素解码。`,
          });
        }
        if (picture.effectiveDpi !== undefined && picture.effectiveDpi < manufacturing.printDpi - 0.5) {
          diagnostics.push({
            severity: 'warning',
            code: 'PRINT_EFFECTIVE_DPI_LOW',
            partId: part.id,
            field,
            message: `${label}按 ${layer.size[0]}×${layer.size[1]} mm 与 ${layer.fit} 适配后的最低有效分辨率约 ${picture.effectiveDpi.toFixed(1)} dpi，低于目标 ${manufacturing.printDpi} dpi；提高输出 DPI 不会补回源图细节。`,
          });
        }
      }
    }
  }
  return report;
}
