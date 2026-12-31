import * as THREE from 'three';
import type { Part, Project } from '../core/types';
import { nextRenderTask, validateSnapshotSize } from '../render/snapshot';
import { bounds2 } from '../render/geometry';
import { composeTextureFace, proceduralCanvas, textureFor } from '../render/textures';
import { needsMaterialComposition } from '../render/material-compositor';
import { acquireExportRenderer, type ExportRendererLease } from '../render/export-renderer';
import { bakeNormalPrint } from '../render/normal-map-renderer';
export function toBlob(canvas: HTMLCanvasElement, mime = 'image/png'): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('图像编码失败'))), mime),
  );
}

export interface FlatPartOptions {
  side: 'front' | 'back';
  dpi?: number;
  bleed?: number;
}
export async function exportFlatPart(
  project: Project,
  partId: string,
  options: FlatPartOptions,
): Promise<{ blob: Blob; widthMm: number; heightMm: number }> {
  const part = project.parts.find((p) => p.id === partId);
  if (!part) {
    throw new Error('找不到要印刷的零件');
  }
  const bleed = options.bleed ?? 0;
  const dpi = options.dpi ?? 300;
  if (
    !Number.isFinite(bleed) ||
    bleed < 0 ||
    bleed > 100 ||
    !Number.isFinite(dpi) ||
    dpi < 36 ||
    dpi > 1200
  ) {
    throw new Error('出血须为0–100mm，分辨率须为36–1200dpi');
  }
  const b = bounds2(part);
  const widthMm = b.width + 2 * bleed;
  const heightMm = b.height + 2 * bleed;
  const canvas = await createPrintCanvas(project, part, options.side, widthMm, heightMm, dpi);
  try {
    return { blob: await toBlob(canvas), widthMm, heightMm };
  } finally {
    canvas.width = canvas.height = 1;
  }
}

/** Full-bleed artwork. Cropping to the profile/holes and production nesting belong to manufacturing IO. */
export async function createPrintCanvas(
  project: Project,
  part: Part,
  side: 'front' | 'back',
  widthMm: number,
  heightMm: number,
  dpi = 300,
  purpose: 'print' | 'preview' = 'print',
): Promise<HTMLCanvasElement> {
  const b = bounds2(part);
  const width = Math.max(16, Math.round((widthMm / 25.4) * dpi));
  const height = Math.max(16, Math.round((heightMm / 25.4) * dpi));
  validateSnapshotSize(width, height);
  if (!(widthMm >= b.width) || !(heightMm >= b.height)) {
    throw new Error('印刷范围不能小于零件轮廓包围盒');
  }
  const source = project.materials.find((m) => m.id === part.materialId);
  if (!source) {
    throw new Error('零件缺少材质');
  }
  // Both artwork files are viewed from their physical outward face. The back face's
  // X direction is opposite to local +X, matching the mirrored back UV in geometry.ts.
  const backMaterial = (side === 'back') !== !!part.flipPrint;
  const finish = async (canvas: HTMLCanvasElement) => {
    try {
      return await bakeNormalPrint(canvas, part, source, project, backMaterial, {
        widthMm,
        heightMm,
        legacyBase: () => proceduralCanvas(part, source),
      });
    } catch (error) {
      canvas.width = canvas.height = 1;
      throw error;
    }
  };
  if (needsMaterialComposition(source, backMaterial)) {
    return finish(
      await composeTextureFace(part, source, project, backMaterial, {
        widthPx: width,
        heightPx: height,
        widthMm,
        heightMm,
        purpose,
      }),
    );
  }
  const texture = await textureFor(part, source, project, backMaterial);
  const material = new THREE.MeshBasicMaterial({
    color: texture ? '#ffffff' : backMaterial ? source.backColor : source.color,
    map: texture,
    toneMapped: false,
  });
  const geometry = new THREE.PlaneGeometry(widthMm, heightMm);
  const uv = geometry.getAttribute('uv');
  const extraU = (widthMm / b.width - 1) / 2;
  const extraV = (heightMm / b.height - 1) / 2;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, -extraU + uv.getX(i) * (1 + 2 * extraU), -extraV + uv.getY(i) * (1 + 2 * extraV));
  }
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(
    -widthMm / 2,
    widthMm / 2,
    heightMm / 2,
    -heightMm / 2,
    0.1,
    100,
  );
  camera.position.z = 10;
  scene.add(new THREE.Mesh(geometry, material));
  let lease: ExportRendererLease | undefined;
  try {
    lease = await acquireExportRenderer();
    const renderer = lease.renderer;
    renderer.setSize(width, height, false);
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.shadowMap.enabled = false;
    renderer.setClearColor(0x000000, 0);
    await nextRenderTask();
    renderer.render(scene, camera);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')!.drawImage(renderer.domElement, 0, 0);
    return finish(canvas);
  } finally {
    texture?.dispose();
    material.dispose();
    geometry.dispose();
    scene.clear();
    lease?.release();
  }
}

export async function renderClippedTexture(
  project: Project,
  part: Part,
  side: 'front' | 'back',
  maxPixels = 640,
): Promise<HTMLCanvasElement> {
  const b = bounds2(part);
  const dpi = Math.min(240, (maxPixels / Math.max(b.width, b.height)) * 25.4);
  const artwork = await createPrintCanvas(project, part, side, b.width, b.height, dpi, 'preview');
  const canvas = document.createElement('canvas');
  canvas.width = artwork.width;
  canvas.height = artwork.height;
  const ctx = canvas.getContext('2d')!;
  ctx.beginPath();
  for (const ring of [part.outline, ...part.holes]) {
    ring.forEach((point, i) => {
      const x = ((side === 'front' ? point[0] - b.x : b.x + b.width - point[0]) / b.width) * canvas.width;
      const y = ((b.y + b.height - point[1]) / b.height) * canvas.height;
      if (i) {
        ctx.lineTo(x, y);
      } else {
        ctx.moveTo(x, y);
      }
    });
    ctx.closePath();
  }
  ctx.save();
  ctx.clip('evenodd');
  ctx.drawImage(artwork, 0, 0);
  ctx.restore();
  artwork.width = artwork.height = 1;
  return canvas;
}
