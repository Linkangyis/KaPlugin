import type { Material, TextureFilters } from '../core/types';

export const DEFAULT_TEXTURE_FILTERS: Readonly<TextureFilters> = Object.freeze({
  brightness: 1,
  contrast: 1,
  saturation: 1,
});

/** Back-side adjustments never inherit front-side adjustments, including legacy projects. */
export function readTextureFilters(material: Material, back = false): TextureFilters {
  return { ...DEFAULT_TEXTURE_FILTERS, ...(back ? material.backTextureFilters : material.textureFilters) };
}

export function textureFilterCSS(filters: TextureFilters): string {
  return `brightness(${filters.brightness}) contrast(${filters.contrast}) saturate(${filters.saturation})`;
}

/** Bake only the derived texture. The embedded source image and its alpha stay untouched. */
export function filteredTextureSource(
  source: HTMLImageElement | HTMLCanvasElement,
  filters: TextureFilters,
): HTMLImageElement | HTMLCanvasElement {
  if (filters.brightness === 1 && filters.contrast === 1 && filters.saturation === 1) {
    return source;
  }
  const canvas = document.createElement('canvas');
  canvas.width = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  canvas.height = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
  const ctx = canvas.getContext('2d');
  if (!ctx || !('filter' in ctx)) {
    throw new Error('当前绘图环境不支持贴图滤镜，请使用支持 Canvas 滤镜的客户端。');
  }
  ctx.filter = textureFilterCSS(filters);
  ctx.drawImage(source, 0, 0);
  return canvas;
}
