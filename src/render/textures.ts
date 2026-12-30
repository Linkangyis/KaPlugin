import * as THREE from 'three';
import type { Material, Part, Project, Vec2 } from '../core/types';
import { bounds2 } from './geometry';
import { filteredTextureSource, readTextureFilters } from './texture-filters';
import type { TextureSourceCache } from './texture-source-cache';
import {
  composeMaterialFace,
  compositionSourceKey,
  createPresetTile,
  facePreset,
  faceSampling,
  fillRepeating,
  hasVisibleLayers,
  type ComposeMaterialOptions,
} from './material-compositor';
import { loadPresetImage, loadPresetMap } from './preset-images';
import { readNormalMap } from '../core/normal-maps';
import { createNormalFace, normalSourceKey } from './normal-map-renderer';

function seeded(seed: string) {
  let n = 2166136261;
  for (const c of seed) {
    n = Math.imul(n ^ c.charCodeAt(0), 16777619);
  }
  return () => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return n / 4294967296;
  };
}
function woodBeam(
  ctx: CanvasRenderingContext2D,
  from: Vec2,
  to: Vec2,
  width: number,
  random: () => number,
  color = '#78614b',
) {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  ctx.save();
  ctx.translate(...from);
  ctx.rotate(Math.atan2(to[1] - from[1], to[0] - from[0]));
  ctx.fillStyle = '#493929';
  ctx.fillRect(-1, -width / 2 - 1, length + 2, width + 2);
  ctx.fillStyle = color;
  ctx.fillRect(0, -width / 2, length, width);
  for (let i = 0; i < 15; i++) {
    const y = (random() - 0.5) * width;
    ctx.strokeStyle = i % 3 ? '#261b144f' : '#ebd6a558';
    ctx.lineWidth = 0.5 + random();
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(length * 0.3, y + random() * 2, length * 0.6, y - random() * 2, length, y);
    ctx.stroke();
  }
  ctx.restore();
}
export function proceduralCanvas(part: Part, material: Material): HTMLCanvasElement {
  const b = bounds2(part);
  const ppm = Math.min(4, 1024 / Math.max(1, b.width, b.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(16, Math.ceil(b.width * ppm));
  canvas.height = Math.max(16, Math.ceil(b.height * ppm));
  const ctx = canvas.getContext('2d')!;
  const w = canvas.width;
  const h = canvas.height;
  const random = seeded(`${material.id}:${part.id}`);
  ctx.fillStyle = material.color;
  ctx.fillRect(0, 0, w, h);
  if (['brick', 'stone', 'plaster', 'roof', 'tile'].includes(material.type)) {
    const stone = material.type === 'stone';
    const tile = material.type === 'tile' || material.type === 'roof';
    const bw = (stone ? 15 : 11) * ppm;
    const bh = (stone ? 8 : tile ? 14 : 5) * ppm;
    for (let y = 0, row = 0; y < h; y += bh, row++) {
      for (let x = -bw; x < w; x += bw) {
        const xx = x + ((row % 2) * bw) / 2;
        ctx.fillStyle = stone
          ? `hsl(${29 + random() * 9} ${8 + random() * 10}% ${36 + random() * 22}%)`
          : `hsl(${16 + random() * 10} ${23 + random() * 15}% ${34 + random() * 25}%)`;
        ctx.fillRect(xx + 1, y + 1, bw - 2.2, bh - 2.2);
        ctx.strokeStyle = '#e0cfb040';
        ctx.lineWidth = 0.6;
        ctx.strokeRect(xx + 1.5, y + 1.4, bw - 3, bh - 3);
      }
    }
    if (material.type === 'plaster') {
      for (let y = 0; y < h; y += 5) {
        for (let x = 0; x < w; x += 5) {
          if (
            Math.sin(x * 0.027) + Math.cos(y * 0.032) + Math.sin((x + y) * 0.055) * 0.48 > -0.95 &&
            y < h * 0.84 &&
            x > w * 0.04 &&
            x < w * 0.96
          ) {
            ctx.fillStyle = `hsl(39 ${17 + random() * 13}% ${66 + random() * 15}%)`;
            ctx.fillRect(x, y, 6, 6);
          }
        }
      }
    }
  }
  if (material.type === 'wood') {
    for (let y = 0; y < h; y += 10 * ppm) {
      woodBeam(ctx, [0, y + 5 * ppm], [w, y + 5 * ppm], 10 * ppm - 1, random, material.color);
    }
  }
  for (let i = 0; i < (w * h) / 80; i++) {
    ctx.fillStyle = random() > 0.5 ? '#23180e18' : '#f9eacb25';
    ctx.fillRect(random() * w, random() * h, 1 + random() * 2, 1 + random() * 2);
  }
  const point = (p: Vec2): Vec2 => [(p[0] - b.x) * ppm, (b.y + b.height - p[1]) * ppm];
  for (const feature of part.printFeatures || []) {
    if (feature.type === 'beam') {
      woodBeam(ctx, point(feature.from), point(feature.to), feature.width * ppm, random, feature.color);
    } else {
      ctx.strokeStyle = feature.color || '#59432f';
      ctx.lineWidth = feature.width * ppm;
      ctx.beginPath();
      ctx.moveTo(...point(feature.from));
      ctx.lineTo(...point(feature.to));
      ctx.stroke();
    }
  }
  return canvas;
}
function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (!/^data:image\//i.test(dataUrl)) {
      reject(new Error('贴图必须是工程内嵌图像资源'));
      return;
    }
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('贴图图像无法解码'));
    image.src = dataUrl;
  });
}
export function readTexturePlacement(
  material: Material,
  back = false,
): { scale: Vec2; offset: Vec2; rotation: number } {
  return {
    scale: [...(back ? (material.backTextureScale ?? material.textureScale) : material.textureScale)] as Vec2,
    offset: [
      ...(back
        ? (material.backTextureOffset ?? material.textureOffset ?? [0, 0])
        : (material.textureOffset ?? [0, 0])),
    ] as Vec2,
    rotation: back ? (material.backTextureRotation ?? material.textureRotation) : material.textureRotation,
  };
}
export function configureTexture(texture: THREE.Texture, material: Material, back = false) {
  const placement = readTexturePlacement(material, back);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.fromArray(placement.scale);
  texture.offset.fromArray(placement.offset);
  texture.center.set(0.5, 0.5);
  texture.rotation = THREE.MathUtils.degToRad(placement.rotation || 0);
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
export async function composeTextureFace(
  part: Part,
  material: Material,
  project: Project,
  back: boolean,
  options: Omit<ComposeMaterialOptions, 'legacyBase'>,
): Promise<HTMLCanvasElement> {
  const assetId = back ? material.backTextureAssetId : material.textureAssetId;
  return composeMaterialFace(part, material, project, back, {
    ...options,
    legacyBase:
      !back && !assetId && !facePreset(material, back) ? proceduralCanvas(part, material) : undefined,
  });
}
function composedFaceNeeded(part: Part, material: Material, back: boolean): boolean {
  const preset = facePreset(material, back);
  const placement = readTexturePlacement(material, back);
  return (
    hasVisibleLayers(material, back) ||
    !!(preset && (placement.rotation % 360 !== 0 || (!back && part.printFeatures?.length)))
  );
}
function configurePresetTexture(texture: THREE.Texture, part: Part, material: Material, back: boolean) {
  configureTexture(texture, material, back);
  const b = bounds2(part);
  const preset = facePreset(material, back)!;
  const placement = readTexturePlacement(material, back);
  const period = (back ? material.backTexturePeriodMm : material.texturePeriodMm) || preset.tileSizeMm;
  texture.repeat.set((b.width / period[0]) * placement.scale[0], (b.height / period[1]) * placement.scale[1]);
  // Bake the centred phase into glTF-compatible offset/repeat values.
  texture.center.set(0, 0);
  texture.rotation = 0;
  texture.offset.set(
    placement.offset[0] + 0.5 - texture.repeat.x * 0.5,
    placement.offset[1] + 0.5 - texture.repeat.y * 0.5,
  );
  return texture;
}
function configureComposedTexture(texture: THREE.Texture) {
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
function previewFaceDimensions(part: Part) {
  const b = bounds2(part);
  const ppm = Math.min(4, 1024 / Math.max(1, b.width, b.height));
  return {
    widthPx: Math.max(16, Math.ceil(b.width * ppm)),
    heightPx: Math.max(16, Math.ceil(b.height * ppm)),
    widthMm: b.width,
    heightMm: b.height,
  };
}
/** Standalone maps own pixels; cached textures instead release their shared source lease. */
function ownedTexture(source: THREE.Source): THREE.Texture {
  const texture = new THREE.Texture();
  texture.source = source;
  const dispose = () => {
    texture.removeEventListener('dispose', dispose);
    const pixels = source.data;
    if (pixels instanceof HTMLCanvasElement) {
      pixels.width = pixels.height = 1;
    } else if (pixels instanceof HTMLImageElement) {
      pixels.removeAttribute('src');
    }
    source.data = null;
  };
  texture.addEventListener('dispose', dispose);
  return texture;
}
function filteredOwnedSource(
  pixels: HTMLImageElement | HTMLCanvasElement,
  filters: ReturnType<typeof readTextureFilters>,
): THREE.Source {
  const release = () => {
    if (pixels instanceof HTMLCanvasElement) {
      pixels.width = pixels.height = 1;
    } else {
      pixels.removeAttribute('src');
    }
  };
  try {
    const filtered = filteredTextureSource(pixels, filters);
    if (filtered !== pixels) {
      release();
    }
    return new THREE.Source(filtered);
  } catch (error) {
    release();
    throw error;
  }
}
export async function textureFor(
  part: Part,
  material: Material,
  project: Project,
  back = false,
  sources?: TextureSourceCache,
): Promise<THREE.Texture | null> {
  const assetId = back ? material.backTextureAssetId : material.textureAssetId;
  const preset = facePreset(material, back);
  const filters = readTextureFilters(material, back);
  if (composedFaceNeeded(part, material, back)) {
    const create = async () =>
      new THREE.Source(
        await composeTextureFace(part, material, project, back, {
          ...previewFaceDimensions(part),
          purpose: 'preview',
        }),
      );
    const texture = sources
      ? await sources.acquire('composited-face', compositionSourceKey(part, material, project, back), create)
      : ownedTexture(await create());
    return configureComposedTexture(texture);
  }
  if (preset) {
    const create = async () => {
      const pixels = preset.scan ? await loadPresetImage(preset, 'preview') : createPresetTile(preset);
      try {
        const filtered = filteredTextureSource(pixels, filters);
        if (filtered !== pixels) {
          pixels.width = pixels.height = 1;
        }
        return new THREE.Source(filtered);
      } catch (error) {
        pixels.width = pixels.height = 1;
        throw error;
      }
    };
    const texture = sources
      ? await sources.acquire(
          `preset:${preset.id}:${preset.scan?.preview.sha256 || 'procedural'}`,
          JSON.stringify(filters),
          create,
        )
      : ownedTexture(await create());
    return configurePresetTexture(texture, part, material, back);
  }
  if (assetId) {
    const asset = project.assets.find((a) => a.id === assetId);
    if (!asset) {
      throw new Error(`材质 ${material.name} 缺少贴图资源 ${assetId}`);
    }
    const filters = readTextureFilters(material, back);
    const dataUrl = asset.dataUrl;
    if (sources) {
      const texture = await sources.acquire(dataUrl, JSON.stringify(filters), async () =>
        filteredOwnedSource(await loadImage(dataUrl), filters),
      );
      return configureTexture(texture, material, back);
    }
    return configureTexture(
      ownedTexture(filteredOwnedSource(await loadImage(dataUrl), filters)),
      material,
      back,
    );
  }
  if (back) {
    return null;
  }
  return configureTexture(
    ownedTexture(filteredOwnedSource(proceduralCanvas(part, material), readTextureFilters(material))),
    material,
  );
}

export interface FaceTextureBundle {
  map: THREE.Texture | null;
  normalMap: THREE.Texture | null;
  roughnessMap: THREE.Texture | null;
}
export function disposeFaceTextureBundle(bundle: FaceTextureBundle) {
  for (const texture of new Set(Object.values(bundle))) {
    texture?.dispose();
  }
}

/** Baking an in-plane rotation changes tangent directions as well as pixel positions. */
export function rotateBakedNormalMap(canvas: HTMLCanvasElement, degrees: number) {
  if (degrees % 360 === 0) {
    return;
  }
  const ctx = canvas.getContext('2d')!;
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const angle = (degrees * Math.PI) / 180;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const x = pixels.data[i] / 127.5 - 1;
    const y = pixels.data[i + 1] / 127.5 - 1;
    pixels.data[i] = Math.round((x * c - y * s + 1) * 127.5);
    pixels.data[i + 1] = Math.round((x * s + y * c + 1) * 127.5);
  }
  ctx.putImageData(pixels, 0, 0);
}
async function presetSurfaceMap(
  part: Part,
  material: Material,
  back: boolean,
  kind: 'normal' | 'roughness',
  sources?: TextureSourceCache,
): Promise<THREE.Texture | null> {
  const preset = facePreset(material, back);
  const descriptor = preset?.scan?.[kind];
  if (!preset || !descriptor) {
    return null;
  }
  const composed = composedFaceNeeded(part, material, back);
  const placement = readTexturePlacement(material, back);
  const dimensions = previewFaceDimensions(part);
  const create = async () => {
    const pixels = await loadPresetMap(preset, kind);
    if (!pixels) {
      throw new Error(`材质 ${preset.label} 缺少 ${kind} 贴图`);
    }
    // Bundled scans are OpenGL. A remembered custom-map convention must not flip them.
    if (!composed) {
      return new THREE.Source(pixels);
    }
    const canvas = document.createElement('canvas');
    canvas.width = dimensions.widthPx;
    canvas.height = dimensions.heightPx;
    try {
      const ctx = canvas.getContext('2d')!;
      ctx.setTransform(
        dimensions.widthPx / dimensions.widthMm,
        0,
        0,
        dimensions.heightPx / dimensions.heightMm,
        dimensions.widthPx / 2,
        dimensions.heightPx / 2,
      );
      fillRepeating(
        ctx,
        pixels,
        pixels.width,
        pixels.height,
        faceSampling(part, material, back),
        dimensions.widthMm,
        dimensions.heightMm,
      );
      if (kind === 'normal') {
        rotateBakedNormalMap(canvas, placement.rotation);
      }
      return new THREE.Source(canvas);
    } catch (error) {
      canvas.width = canvas.height = 1;
      throw error;
    } finally {
      pixels.width = pixels.height = 1;
    }
  };
  // Colour filters and decals never change the physical foundation of a surface.
  const signature = composed
    ? JSON.stringify([dimensions, faceSampling(part, material, back), placement.rotation])
    : 'tile';
  const texture = sources
    ? await sources.acquire(`preset:${preset.id}:${kind}:${descriptor.sha256}`, signature, create)
    : ownedTexture(await create());
  if (composed) {
    configureComposedTexture(texture);
  } else {
    configurePresetTexture(texture, part, material, back);
  }
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}
async function normalTextureFor(
  part: Part,
  material: Material,
  project: Project,
  back: boolean,
  sources?: TextureSourceCache,
): Promise<THREE.Texture | null> {
  const settings = readNormalMap(material, back);
  if (settings.source === 'off') {
    return null;
  }
  if (settings.source === 'auto') {
    return presetSurfaceMap(part, material, back, 'normal', sources);
  }
  const create = async () =>
    new THREE.Source(
      await createNormalFace(part, material, project, back, {
        ...previewFaceDimensions(part),
        legacyBase: () => proceduralCanvas(part, material),
      }),
    );
  const texture = sources
    ? await sources.acquire('normal-face', normalSourceKey(part, material, project, back), create)
    : ownedTexture(await create());
  configureComposedTexture(texture);
  texture.colorSpace = THREE.NoColorSpace;
  return texture;
}
/** All channels settle together so failed and superseded loads cannot leave orphaned maps. */
export async function textureBundleFor(
  part: Part,
  material: Material,
  project: Project,
  back = false,
  sources?: TextureSourceCache,
): Promise<FaceTextureBundle> {
  const result = await Promise.allSettled([
    textureFor(part, material, project, back, sources),
    normalTextureFor(part, material, project, back, sources),
    presetSurfaceMap(part, material, back, 'roughness', sources),
  ]);
  const failure = result.find((item): item is PromiseRejectedResult => item.status === 'rejected');
  if (failure) {
    for (const item of result) {
      if (item.status === 'fulfilled') {
        item.value?.dispose();
      }
    }
    throw failure.reason;
  }
  const [map, normalMap, roughnessMap] = result.map(
    (item) => (item as PromiseFulfilledResult<THREE.Texture | null>).value,
  );
  return { map, normalMap, roughnessMap };
}
