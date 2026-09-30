import * as THREE from 'three';
import type { Material, Part, Project, Vec2 } from '../core/types';
import { bounds2 } from './geometry';
import { filteredTextureSource, readTextureFilters } from './texture-filters';
import type { TextureSourceCache } from './texture-source-cache';

function seeded(seed: string) { let n = 2166136261; for (const c of seed) n = Math.imul(n ^ c.charCodeAt(0), 16777619); return () => { n = (Math.imul(n, 1664525) + 1013904223) >>> 0; return n / 4294967296; }; }
function woodBeam(ctx: CanvasRenderingContext2D, from: Vec2, to: Vec2, width: number, random: () => number, color = '#78614b') {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  ctx.save(); ctx.translate(...from); ctx.rotate(Math.atan2(to[1] - from[1], to[0] - from[0]));
  ctx.fillStyle = '#493929'; ctx.fillRect(-1, -width / 2 - 1, length + 2, width + 2); ctx.fillStyle = color; ctx.fillRect(0, -width / 2, length, width);
  for (let i = 0; i < 15; i++) { const y = (random() - .5) * width; ctx.strokeStyle = i % 3 ? '#261b144f' : '#ebd6a558'; ctx.lineWidth = .5 + random(); ctx.beginPath(); ctx.moveTo(0, y); ctx.bezierCurveTo(length * .3, y + random() * 2, length * .6, y - random() * 2, length, y); ctx.stroke(); }
  ctx.restore();
}
export function proceduralCanvas(part: Part, material: Material): HTMLCanvasElement {
  const b = bounds2(part), ppm = Math.min(4, 1024 / Math.max(1, b.width, b.height));
  const canvas = document.createElement('canvas'); canvas.width = Math.max(16, Math.ceil(b.width * ppm)); canvas.height = Math.max(16, Math.ceil(b.height * ppm));
  const ctx = canvas.getContext('2d')!; const w = canvas.width, h = canvas.height, random = seeded(`${material.id}:${part.id}`);
  ctx.fillStyle = material.color; ctx.fillRect(0, 0, w, h);
  if (['brick', 'stone', 'plaster', 'roof', 'tile'].includes(material.type)) {
    const stone = material.type === 'stone', tile = material.type === 'tile' || material.type === 'roof';
    const bw = (stone ? 15 : 11) * ppm, bh = (stone ? 8 : tile ? 14 : 5) * ppm;
    for (let y = 0, row = 0; y < h; y += bh, row++) for (let x = -bw; x < w; x += bw) {
      const xx = x + (row % 2) * bw / 2;
      ctx.fillStyle = stone ? `hsl(${29 + random() * 9} ${8 + random() * 10}% ${36 + random() * 22}%)` : `hsl(${16 + random() * 10} ${23 + random() * 15}% ${34 + random() * 25}%)`;
      ctx.fillRect(xx + 1, y + 1, bw - 2.2, bh - 2.2); ctx.strokeStyle = '#e0cfb040'; ctx.lineWidth = .6; ctx.strokeRect(xx + 1.5, y + 1.4, bw - 3, bh - 3);
    }
    if (material.type === 'plaster') for (let y = 0; y < h; y += 5) for (let x = 0; x < w; x += 5) {
      if (Math.sin(x * .027) + Math.cos(y * .032) + Math.sin((x + y) * .055) * .48 > -.95 && y < h * .84 && x > w * .04 && x < w * .96) { ctx.fillStyle = `hsl(39 ${17 + random() * 13}% ${66 + random() * 15}%)`; ctx.fillRect(x, y, 6, 6); }
    }
  }
  if (material.type === 'wood') for (let y = 0; y < h; y += 10 * ppm) woodBeam(ctx, [0, y + 5 * ppm], [w, y + 5 * ppm], 10 * ppm - 1, random, material.color);
  for (let i = 0; i < w * h / 80; i++) { ctx.fillStyle = random() > .5 ? '#23180e18' : '#f9eacb25'; ctx.fillRect(random() * w, random() * h, 1 + random() * 2, 1 + random() * 2); }
  const point = (p: Vec2): Vec2 => [(p[0] - b.x) * ppm, (b.y + b.height - p[1]) * ppm];
  for (const feature of part.printFeatures || []) {
    if (feature.type === 'beam') woodBeam(ctx, point(feature.from), point(feature.to), feature.width * ppm, random, feature.color);
    else { ctx.strokeStyle = feature.color || '#59432f'; ctx.lineWidth = feature.width * ppm; ctx.beginPath(); ctx.moveTo(...point(feature.from)); ctx.lineTo(...point(feature.to)); ctx.stroke(); }
  }
  return canvas;
}
function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (!/^data:image\//i.test(dataUrl)) { reject(new Error('贴图必须是工程内嵌图像资源')); return; }
    const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(new Error('贴图图像无法解码')); image.src = dataUrl;
  });
}
export function readTexturePlacement(material: Material, back = false): { scale: Vec2; offset: Vec2; rotation: number } {
  return { scale: [...(back ? material.backTextureScale ?? material.textureScale : material.textureScale)] as Vec2,
    offset: [...(back ? material.backTextureOffset ?? material.textureOffset ?? [0, 0] : material.textureOffset ?? [0, 0])] as Vec2,
    rotation: back ? material.backTextureRotation ?? material.textureRotation : material.textureRotation };
}
export function configureTexture(texture: THREE.Texture, material: Material, back = false) {
  const placement = readTexturePlacement(material, back);
  texture.colorSpace = THREE.SRGBColorSpace; texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.fromArray(placement.scale); texture.offset.fromArray(placement.offset);
  texture.center.set(.5, .5); texture.rotation = THREE.MathUtils.degToRad(placement.rotation || 0); texture.anisotropy = 4;
  texture.needsUpdate = true; return texture;
}
export async function textureFor(part: Part, material: Material, project: Project, back = false, sources?: TextureSourceCache): Promise<THREE.Texture | null> {
  const assetId = back ? material.backTextureAssetId : material.textureAssetId;
  if (assetId) {
    const asset = project.assets.find(a => a.id === assetId);
    if (!asset) throw new Error(`材质 ${material.name} 缺少贴图资源 ${assetId}`);
    const filters = readTextureFilters(material, back), dataUrl = asset.dataUrl;
    if (sources) {
      const texture = await sources.acquire(dataUrl, JSON.stringify(filters), async () =>
        new THREE.Source(filteredTextureSource(await loadImage(dataUrl), filters)));
      return configureTexture(texture, material, back);
    }
    const source = filteredTextureSource(await loadImage(dataUrl), filters);
    return configureTexture(new THREE.Texture(source), material, back);
  }
  if (back) return null;
  return configureTexture(new THREE.CanvasTexture(filteredTextureSource(proceduralCanvas(part, material), readTextureFilters(material)) as HTMLCanvasElement), material);
}
