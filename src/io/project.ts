import JSZip from 'jszip';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import type { Project, Vec2 } from '../core/types';
import { EditorError } from '../core/types';
import { getBundledMaterialManifest, validateBundledMaterialManifest } from './builtin-material-package';
import { getBoardStock, getPartManufacturing, getPartStockId } from '../manufacturing/stocks';
const MAX_ASSET = 32 * 1024 * 1024;
const MAX_ARCHIVE = 192 * 1024 * 1024;
export const uid = (prefix: string) => prefix + '_' + crypto.randomUUID().replaceAll('-', '').slice(0, 12);
export const safeName = (name: string) =>
  // eslint-disable-next-line no-control-regex -- Remove control characters from filenames.
  name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').slice(0, 100) || 'project';
export function fileDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('读取图片失败'));
    r.readAsDataURL(file);
  });
}
/** Retain compressed output in native Blob storage, avoiding JSZip's final
 * full-archive Uint8Array concatenation alongside all compressed chunks. */
export function zipBlob(
  zip: JSZip,
  onProgress: (metadata: JSZip.JSZipMetadata) => void = () => {},
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const parts: Blob[] = [];
    const chunks: Uint8Array[] = [];
    let chunkBytes = 0;
    let settled = false;
    const flush = () => {
      if (!chunks.length) {
        return;
      }
      parts.push(new Blob(chunks as BlobPart[]));
      chunks.length = 0;
      chunkBytes = 0;
    };
    const stream = zip.generateInternalStream({
      type: 'uint8array',
      streamFiles: true,
      compression: 'DEFLATE',
      compressionOptions: { level: 5 },
    });
    const fail = (error: unknown) => {
      if (settled) {
        return;
      }
      settled = true;
      stream.pause();
      parts.length = chunks.length = 0;
      reject(error);
    };
    stream
      .on('data', (chunk, metadata) => {
        if (settled) {
          return;
        }
        try {
          chunks.push(chunk);
          chunkBytes += chunk.byteLength;
          if (chunkBytes >= 1024 * 1024) {
            flush();
          }
          onProgress(metadata);
        } catch (error) {
          fail(error);
        }
      })
      .on('error', fail)
      .on('end', () => {
        if (settled) {
          return;
        }
        try {
          flush();
          const blob = new Blob(parts, { type: 'application/zip' });
          parts.length = 0;
          settled = true;
          resolve(blob);
        } catch (error) {
          fail(error);
        }
      })
      .resume();
  });
}
export async function zipProject(
  project: Project,
  onProgress: (message: string, ratio?: number) => void = () => {},
) {
  const zip = new JSZip();
  const manifest = structuredClone(project);
  const totalAssets = manifest.assets.length;
  onProgress(`整理工程图片资源 0/${totalAssets}`, totalAssets ? 0 : 1);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  for (let index = 0; index < totalAssets; index++) {
    const asset = manifest.assets[index];
    const match = /^data:(image\/(?:png|jpeg|webp));base64,([\s\S]+)$/.exec(asset.dataUrl);
    if (!match) {
      throw new EditorError('INVALID_ASSET', '仅支持 PNG、JPEG、WebP 图片资源');
    }
    const ext = match[1].split('/')[1];
    const path = `assets/${asset.id}.${ext}`;
    zip.file(path, match[2], { base64: true });
    asset.dataUrl = 'zip:' + path;
    onProgress(`整理工程图片资源 ${index + 1}/${totalAssets}`, (index + 1) / totalAssets);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  onProgress('准备工程清单');
  zip.file('project.json', JSON.stringify(manifest, null, 2));
  zip.file('builtin-materials.json', JSON.stringify(getBundledMaterialManifest(project), null, 2));
  onProgress('压缩工程资源包 0%', 0);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  let previousPercent = -1;
  const blob = await zipBlob(zip, (metadata) => {
    const percent = Math.floor(metadata.percent);
    if (percent !== previousPercent) {
      previousPercent = percent;
      onProgress(`压缩工程资源包 ${percent}%`, metadata.percent / 100);
    }
  });
  onProgress('压缩工程资源包 100%', 1);
  return blob;
}
export async function decodeProject(file: File | Blob, name = 'project.json'): Promise<Project> {
  if (file.size > MAX_ARCHIVE) {
    throw new EditorError('FILE_TOO_LARGE', '工程文件超过 192 MB');
  }
  if (name.toLowerCase().endsWith('.json')) {
    return JSON.parse(await file.text());
  }
  const zip = await JSZip.loadAsync(await file.arrayBuffer(), { checkCRC32: true });
  const entries = Object.values(zip.files).filter((e) => !e.dir);
  if (entries.length > 1200) {
    throw new EditorError('INVALID_ARCHIVE', '工程资源数量过多');
  }
  let declared = 0;
  for (const entry of entries) {
    const raw = (entry as any).unsafeOriginalName || entry.name;
    if (raw.includes('..') || raw.startsWith('/') || raw.includes('\\') || raw.includes(':')) {
      throw new EditorError('INVALID_ARCHIVE', '工程包包含非法资源路径');
    }
    const size = (entry as any)._data?.uncompressedSize || 0;
    if (size > MAX_ASSET || (declared += size) > MAX_ARCHIVE) {
      throw new EditorError('FILE_TOO_LARGE', '解压资源超过限制');
    }
  }
  const json = zip.file('project.json');
  if (!json) {
    throw new EditorError('INVALID_ARCHIVE', '工程包缺少 project.json');
  }
  const project = JSON.parse(await json.async('string')) as Project;
  const builtin = zip.file('builtin-materials.json');
  if (builtin) {
    let dependencies: unknown;
    try {
      dependencies = JSON.parse(await builtin.async('string'));
    } catch {
      throw new EditorError('BUILTIN_MATERIAL_MISMATCH', '内置材质依赖清单损坏，工程尚未打开。');
    }
    validateBundledMaterialManifest(project, dependencies);
  }
  for (const asset of project.assets || []) {
    if (!asset.dataUrl.startsWith('zip:')) {
      throw new EditorError('INVALID_ASSET', '图片资源引用无效');
    }
    const path = asset.dataUrl.slice(4);
    if (!path.startsWith('assets/') || path.includes('..')) {
      throw new EditorError('INVALID_ASSET', '图片资源路径无效');
    }
    const entry = zip.file(path);
    if (!entry) {
      throw new EditorError('MISSING_ASSET', `缺少资源 ${asset.name}`);
    }
    const bytes = await entry.async('uint8array');
    if (bytes.length > MAX_ASSET) {
      throw new EditorError('FILE_TOO_LARGE', '图片资源超过32 MB');
    }
    asset.dataUrl = await fileDataUrl(new Blob([bytes as BlobPart], { type: asset.mime }));
  }
  return project;
}
export function importSVG(
  text: string,
  thickness = 2,
): Array<{ name: string; outline: Vec2[]; holes: Vec2[][]; color: string }> {
  if (text.length > 8e6) {
    throw new EditorError('FILE_TOO_LARGE', 'SVG 文件过大');
  }
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  if (doc.querySelector('parsererror,script,foreignObject')) {
    throw new EditorError('INVALID_SVG', 'SVG 包含无效或不支持的元素');
  }
  if (
    [...doc.querySelectorAll('*')].some((el) =>
      [...el.attributes].some(
        (a) =>
          a.name.startsWith('on') || (['href', 'xlink:href'].includes(a.name) && !a.value.startsWith('#')),
      ),
    )
  ) {
    throw new EditorError('INVALID_SVG', 'SVG 外部资源和脚本不受支持');
  }
  const result = new SVGLoader().parse(new XMLSerializer().serializeToString(doc));
  const profiles: Array<{ name: string; outline: Vec2[]; holes: Vec2[][]; color: string }> = [];
  result.paths.forEach((path, i) =>
    SVGLoader.createShapes(path).forEach((shape, j) => {
      const points = shape.extractPoints(20);
      const asRing = (a: { x: number; y: number }[]) => {
        const p = a.map((v) => [v.x, -v.y] as Vec2);
        if (p.length > 1 && p[0][0] === p.at(-1)![0] && p[0][1] === p.at(-1)![1]) {
          p.pop();
        }
        return p;
      };
      const outline = asRing(points.shape);
      if (outline.length >= 3) {
        profiles.push({
          name: `SVG 零件 ${i + 1}-${j + 1}`,
          outline,
          holes: points.holes.map(asRing),
          color: '#' + path.color.getHexString(),
        });
      }
    }),
  );
  if (!profiles.length) {
    throw new EditorError('INVALID_SVG', '未找到可填充的闭合轮廓');
  }
  return profiles;
}
export function cutSVG(project: Project, sheetWidth = 600, padding = 12) {
  let x = padding;
  let y = 30;
  let row = 0;
  const items: string[] = [];
  const escape = (s: string) =>
    s.replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!,
    );
  for (const p of project.parts) {
    const xs = p.outline.map((v) => v[0]);
    const ys = p.outline.map((v) => v[1]);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const w = Math.max(...xs) - minX;
    const h = Math.max(...ys) - minY;
    if (w > sheetWidth - padding * 2) {
      throw new EditorError('SHEET_TOO_SMALL', `${p.code} 宽度超过画板，请增大板宽`);
    }
    if (x + w > sheetWidth - padding) {
      x = padding;
      y += row + 20;
      row = 0;
    }
    const ring = (a: Vec2[]) => 'M' + a.map((v) => v.map((n) => +n.toFixed(4)).join(',')).join('L') + 'Z';
    items.push(
      `<g data-part-id="${escape(p.id)}" transform="translate(${x - minX},${y + h + minY}) scale(1,-1)"><path d="${[p.outline, ...p.holes].map(ring).join(' ')}" fill="none" stroke="#d22d2d" stroke-width="0.1"/></g><text x="${x}" y="${y - 3}" font-size="3.5">${escape(p.code + ' ' + p.name)}</text>`,
    );
    x += w + padding;
    row = Math.max(row, h);
  }
  const height = y + row + 38;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetWidth}mm" height="${height}mm" viewBox="0 0 ${sheetWidth} ${height}"><title>${escape(project.name)} / 1:1 mm</title><g id="annotations" fill="#333"><text x="12" y="15" font-size="6">${escape(project.name)} · 1:1 / mm</text></g>${items.join('')}<path d="M12 ${height - 14}h100m-100 -3v6m100 -6v6" stroke="#333" stroke-width=".3"/><text x="12" y="${height - 20}" font-size="4">100 mm</text><text x="125" y="${height - 13}" font-size="3.5">红线切割 / 文字标注 / 请先实测刀缝与试插</text></svg>`;
}
export function bom(project: Project) {
  const csv = (v: unknown) => '"' + String(v ?? '').replaceAll('"', '""') + '"';
  return (
    '\uFEFF' +
    [
      [
        '编号',
        '名称',
        '模块',
        '数量',
        '宽 mm',
        '高 mm',
        '厚 mm',
        '实体材料',
        '备注',
        '板材 ID（空为默认）',
        '板材名称',
        '板材厚 mm',
        '工艺',
        '外观材质',
      ],
      ...project.parts.map((p) => {
        const stockId = getPartStockId(p);
        const settings = getPartManufacturing(project, p);
        const name = stockId === null ? settings.materialName : getBoardStock(project, stockId).name;
        return [
          p.code,
          p.name,
          project.modules.find((m) => m.id === p.moduleId)?.name || '',
          1,
          (Math.max(...p.outline.map((v) => v[0])) - Math.min(...p.outline.map((v) => v[0]))).toFixed(2),
          (Math.max(...p.outline.map((v) => v[1])) - Math.min(...p.outline.map((v) => v[1]))).toFixed(2),
          p.thickness,
          settings.materialName,
          p.notes,
          stockId,
          name,
          settings.materialThickness,
          settings.process,
          project.materials.find((m) => m.id === p.materialId)?.name || '',
        ];
      }),
    ]
      .map((row) => row.map(csv).join(','))
      .join('\r\n')
  );
}
