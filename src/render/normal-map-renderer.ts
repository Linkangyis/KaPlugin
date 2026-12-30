import type { Material, Part, Project } from '../core/types';
import { readNormalMap } from '../core/normal-maps';
import { bounds2 } from './geometry';
import {
  assetVersion,
  composeMaterialFace,
  facePreset,
  faceSampling,
  fillRepeating,
  readFacePlacement,
} from './material-compositor';
import { loadPresetMap } from './preset-images';

export interface NormalFaceOptions {
  widthMm: number;
  heightMm: number;
  widthPx?: number;
  heightPx?: number;
  legacyBase?: () => HTMLCanvasElement;
}
const MAX_NORMAL_EDGE = 1024;
const release = (canvas: HTMLCanvasElement | undefined) => {
  if (canvas) {
    canvas.width = canvas.height = 1;
  }
};
export function normalFaceSize(
  widthMm: number,
  heightMm: number,
  widthPx = widthMm * 4,
  heightPx = heightMm * 4,
) {
  const scale = Math.min(1, MAX_NORMAL_EDGE / Math.max(widthPx, heightPx));
  return {
    widthPx: Math.max(16, Math.ceil(widthPx * scale)),
    heightPx: Math.max(16, Math.ceil(heightPx * scale)),
  };
}

/** Image revisions are independent of colour filters and decal layers. */
export function normalSourceKey(part: Part, material: Material, project: Project, back = false): string {
  const settings = readNormalMap(material, back);
  const preset = facePreset(material, back);
  const baseId = back ? material.backTextureAssetId : material.textureAssetId;
  return JSON.stringify([
    settings.source,
    settings.assetId,
    settings.convention,
    settings.heightMm,
    settings.assetId ? assetVersion(project, settings.assetId) : null,
    readFacePlacement(material, back),
    back ? material.backTexturePeriodMm : material.texturePeriodMm,
    preset?.id,
    preset?.scan?.normal?.sha256,
    bounds2(part),
    settings.source === 'height' && !settings.assetId
      ? [
          baseId ? assetVersion(project, baseId) : null,
          back ? material.backColor : material.color,
          !baseId && !preset && !back ? [part.id, material.id, material.type, part.printFeatures] : null,
        ]
      : null,
  ]);
}

async function embeddedMap(project: Project, id: string): Promise<HTMLCanvasElement> {
  const asset = project.assets.find((asset) => asset.id === id);
  if (!asset) {
    throw new Error(`法线或高度图资源不存在：${id}`);
  }
  if (!/^data:image\//i.test(asset.dataUrl)) {
    throw new Error('法线贴图必须是工程内嵌图像');
  }
  const image = new Image();
  try {
    image.src = asset.dataUrl;
    await image.decode();
    const size = normalFaceSize(
      image.naturalWidth,
      image.naturalHeight,
      image.naturalWidth,
      image.naturalHeight,
    );
    const canvas = document.createElement('canvas');
    canvas.width = size.widthPx;
    canvas.height = size.heightPx;
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } catch (error) {
    throw new Error(`法线或高度图无法解码：${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  } finally {
    image.removeAttribute('src');
  }
}

/** Convert to outward-face tangent space before sampling. Transparent texels are flat, never black normals. */
export function orientNormalPixels(
  canvas: HTMLCanvasElement,
  rotation: number,
  directX = false,
  scale: [number, number] = [1, 1],
) {
  const ctx = canvas.getContext('2d')!;
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const angle = (rotation * Math.PI) / 180;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const alpha = pixels.data[i + 3] / 255;
    const x = ((pixels.data[i] - 128) / 127) * alpha * Math.sign(scale[0]);
    const y = ((pixels.data[i + 1] - 128) / 127) * alpha * (directX ? -1 : 1) * Math.sign(scale[1]);
    const z = (pixels.data[i + 2] / 127.5 - 1) * alpha + 1 - alpha;
    const nx = x * c - y * s;
    const ny = x * s + y * c;
    const length = Math.hypot(nx, ny, z) || 1;
    pixels.data[i] = Math.round(128 + (127 * nx) / length);
    pixels.data[i + 1] = Math.round(128 + (127 * ny) / length);
    pixels.data[i + 2] = Math.round((Math.max(0, z / length) + 1) * 127.5);
    pixels.data[i + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
}

function heightToNormal(
  canvas: HTMLCanvasElement,
  widthMm: number,
  heightMm: number,
  heightMmAmplitude: number,
) {
  const ctx = canvas.getContext('2d')!;
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const w = canvas.width;
  const h = canvas.height;
  const heights = new Float32Array(w * h);
  for (let i = 0; i < heights.length; i++) {
    const p = i * 4;
    heights[i] =
      ((((0.2126 * pixels.data[p] + 0.7152 * pixels.data[p + 1] + 0.0722 * pixels.data[p + 2]) / 255) *
        pixels.data[p + 3]) /
        255) *
      heightMmAmplitude;
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const left = Math.max(0, x - 1);
      const right = Math.min(w - 1, x + 1);
      const top = Math.max(0, y - 1);
      const bottom = Math.min(h - 1, y + 1);
      const nx = -(heights[y * w + right] - heights[y * w + left]) / (((right - left) * widthMm) / w || 1);
      const ny = (heights[bottom * w + x] - heights[top * w + x]) / (((bottom - top) * heightMm) / h || 1);
      const length = Math.hypot(nx, ny, 1);
      const i = (y * w + x) * 4;
      pixels.data[i] = Math.round(128 + (127 * nx) / length);
      pixels.data[i + 1] = Math.round(128 + (127 * ny) / length);
      pixels.data[i + 2] = Math.round((1 / length + 1) * 127.5);
      pixels.data[i + 3] = 255;
    }
  }
  ctx.putImageData(pixels, 0, 0);
}

/** Bounded derived normals only. Auto never invents relief for unconfigured legacy materials. */
export async function createNormalFace(
  part: Part,
  material: Material,
  project: Project,
  back: boolean,
  options: NormalFaceOptions,
): Promise<HTMLCanvasElement | null> {
  const settings = readNormalMap(material, back);
  const preset = facePreset(material, back);
  if (settings.source === 'off' || (settings.source === 'auto' && !preset?.scan?.normal)) {
    return null;
  }
  if (settings.source === 'normal' && !settings.assetId) {
    throw new Error('请选择法线图资源');
  }
  const { widthMm, heightMm } = options;
  const size = normalFaceSize(widthMm, heightMm, options.widthPx, options.heightPx);
  let pixels: HTMLCanvasElement | undefined;
  let canvas: HTMLCanvasElement | undefined;
  try {
    if (settings.source === 'height' && !settings.assetId) {
      canvas = await composeMaterialFace(part, material, project, back, {
        ...size,
        widthMm,
        heightMm,
        purpose: 'preview',
        skipFilters: true,
        includeLayers: false,
        legacyBase:
          !back && !facePreset(material, back) && !material.textureAssetId
            ? options.legacyBase?.()
            : undefined,
      });
    } else {
      pixels =
        settings.source === 'auto'
          ? await loadPresetMap(preset!, 'normal')
          : await embeddedMap(project, settings.assetId!);
      if (!pixels) {
        return null;
      }
      if (settings.source !== 'height') {
        const placement = readFacePlacement(material, back);
        orientNormalPixels(
          pixels,
          placement.rotation,
          settings.source === 'normal' && settings.convention === 'directx',
          placement.scale,
        );
      }
      canvas = document.createElement('canvas');
      canvas.width = size.widthPx;
      canvas.height = size.heightPx;
      const ctx = canvas.getContext('2d')!;
      ctx.setTransform(
        size.widthPx / widthMm,
        0,
        0,
        size.heightPx / heightMm,
        size.widthPx / 2,
        size.heightPx / 2,
      );
      fillRepeating(
        ctx,
        pixels,
        pixels.width,
        pixels.height,
        faceSampling(part, material, back),
        widthMm,
        heightMm,
      );
    }
    if (settings.source === 'height') {
      heightToNormal(canvas, widthMm, heightMm, settings.heightMm);
    }
    return canvas;
  } catch (error) {
    release(canvas);
    throw error;
  } finally {
    release(pixels);
  }
}

/** Bake fixed, simulated shading into colour only on explicit opt-in; it never changes geometry. */
export async function bakeNormalPrint(
  canvas: HTMLCanvasElement,
  part: Part,
  material: Material,
  project: Project,
  back: boolean,
  options: NormalFaceOptions,
): Promise<HTMLCanvasElement> {
  const settings = readNormalMap(material, back);
  if (
    !settings.printEnabled ||
    settings.source === 'off' ||
    settings.printStrength === 0 ||
    settings.strength === 0
  ) {
    return canvas;
  }
  const normal = await createNormalFace(part, material, project, back, {
    ...options,
    widthPx: canvas.width,
    heightPx: canvas.height,
  });
  if (!normal) {
    return canvas;
  }
  try {
    const values = normal.getContext('2d')!.getImageData(0, 0, normal.width, normal.height).data;
    const ctx = canvas.getContext('2d')!;
    const az = (settings.lightAzimuth * Math.PI) / 180;
    const el = (settings.lightElevation * Math.PI) / 180;
    // Azimuth is clockwise from the top of the printed page: -45 degrees is upper left.
    const lx = Math.sin(az) * Math.cos(el);
    const ly = Math.cos(az) * Math.cos(el);
    const lz = Math.sin(el);
    const flat = 0.35 + 0.65 * lz;
    const left = new Uint16Array(canvas.width);
    const right = new Uint16Array(canvas.width);
    const blend = new Float32Array(canvas.width);
    const sample = new Float64Array(3);
    for (let x = 0; x < canvas.width; x++) {
      const sx = Math.max(0, Math.min(normal.width - 1, ((x + 0.5) * normal.width) / canvas.width - 0.5));
      left[x] = Math.floor(sx);
      right[x] = Math.min(normal.width - 1, left[x] + 1);
      blend[x] = sx - left[x];
    }
    for (let row = 0; row < canvas.height; row += 128) {
      const height = Math.min(128, canvas.height - row);
      const strip = ctx.getImageData(0, row, canvas.width, height);
      for (let y = 0; y < height; y++) {
        const sy = Math.max(
          0,
          Math.min(normal.height - 1, ((row + y + 0.5) * normal.height) / canvas.height - 0.5),
        );
        const top = Math.floor(sy);
        const bottom = Math.min(normal.height - 1, top + 1);
        const fy = sy - top;
        for (let x = 0; x < canvas.width; x++) {
          const p00 = (top * normal.width + left[x]) * 4;
          const p10 = (top * normal.width + right[x]) * 4;
          const p01 = (bottom * normal.width + left[x]) * 4;
          const p11 = (bottom * normal.width + right[x]) * 4;
          const fx = blend[x];
          // Interpolate the vector, then normalize it. Upscaling the lighting scalar
          // instead would preserve block edges and produce incorrect grazing highlights.
          for (let c = 0; c < 3; c++) {
            sample[c] =
              (values[p00 + c] * (1 - fx) + values[p10 + c] * fx) * (1 - fy) +
              (values[p01 + c] * (1 - fx) + values[p11 + c] * fx) * fy;
          }
          const nx = ((sample[0] - 128) / 127) * settings.strength;
          const ny = ((sample[1] - 128) / 127) * settings.strength;
          const nz = sample[2] / 127.5 - 1;
          const length = Math.hypot(nx, ny, nz) || 1;
          const dot = Math.max(0, (nx * lx + ny * ly + nz * lz) / length);
          const factor =
            1 + settings.printStrength * (Math.max(0.25, Math.min(1.8, (0.35 + 0.65 * dot) / flat)) - 1);
          const i = (y * canvas.width + x) * 4;
          for (let c = 0; c < 3; c++) {
            strip.data[i + c] = Math.round(strip.data[i + c] * factor);
          }
        }
      }
      ctx.putImageData(strip, 0, row);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    return canvas;
  } finally {
    release(normal);
  }
}
