import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import { inspectProduction } from './preflight';
import type { Diagnostic, ManufacturingSettings, Part, Project, SheetPlacement, Vec2 } from '../core/types';
import { EditorError } from '../core/types';
import { bom, zipProject, zipBlob } from '../io/project';
import { appendBundledMaterialSources } from '../io/builtin-material-package';
import { exportFlatPart, generateTutorial } from '../io/render-exports';
import {
  getManufacturing,
  getPrintLabels,
  box,
  placementPoint,
  offsetArtworkProfile,
  sheetSVG,
  sheetDXF,
  calibrationSVG,
} from './model';
import type { PrintLabel } from './print-labels';
import { sheetAI } from './illustrator';
import { openOutput, printEvent, selectedOutputs, type PrintOutput } from '../print/outputs';
import { TiffRgbTileWriter } from '../io/tiff';
import { sheetOutput, planFormats, extraFiles } from './path-export';
import { registry } from '../extensions/registry';
import {
  getBoardStock,
  getPartManufacturing,
  getPartStockId,
  getSheetManufacturing,
  getSheetStockId,
  getStockManufacturing,
} from './stocks';
import { mechanismProductionDocuments } from '../io/mechanism-production-documents';

export interface ProductionOptions {
  includeTutorial?: boolean;
  signal?: AbortSignal;
  requiredFormats?: string[];
  guide?: { dpi?: number; includeModules?: boolean };
}
export type PrintSide = 'front' | 'back';
export type FlipAxis = 'x' | 'y';
const TILE_PIXELS = 2048;
const TILE_OVERLAP_PIXELS = 2;
const BITMAP_BUDGET = 64 * 1024 * 1024;
const yieldTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Axis reversed in the back PDF when the physical sheet is turned over. */
export function duplexAxis(
  settings: Pick<ManufacturingSettings, 'sheetWidth' | 'sheetHeight' | 'duplexFlip'>,
): FlipAxis {
  const portrait = settings.sheetHeight >= settings.sheetWidth;
  return (settings.duplexFlip === 'long-edge') === portrait ? 'x' : 'y';
}
export function duplexPoint(point: Vec2, settings: ManufacturingSettings, side: PrintSide): Vec2 {
  if (side === 'front') {
    return [...point];
  }
  return duplexAxis(settings) === 'x'
    ? [settings.sheetWidth - point[0], point[1]]
    : [point[0], settings.sheetHeight - point[1]];
}
export function printPoint(
  part: Part,
  placement: SheetPlacement,
  point: Vec2,
  settings: ManufacturingSettings,
  side: PrintSide,
): Vec2 {
  return duplexPoint(placementPoint(part, placement, point), settings, side);
}
/** Canvas affine matrix maps a per-part image in physical millimetres to sheet mm. */
export function artworkTransform(
  part: Part,
  placement: SheetPlacement,
  settings: ManufacturingSettings,
  side: PrintSide,
  extent?: { widthMm: number; heightMm: number },
): [number, number, number, number, number, number] {
  const b = box(part);
  const width = extent?.widthMm ?? b.w + 2 * settings.bleed;
  const height = extent?.heightMm ?? b.h + 2 * settings.bleed;
  const bleedX = (width - b.w) / 2;
  const bleedY = (height - b.h) / 2;
  const left = side === 'front' ? b.x - bleedX : b.x + b.w + bleedX;
  const right = side === 'front' ? b.x + b.w + bleedX : b.x - bleedX;
  const top = b.y + b.h + bleedY;
  const bottom = b.y - bleedY;
  const p0 = printPoint(part, placement, [left, top], settings, side);
  const px = printPoint(part, placement, [right, top], settings, side);
  const py = printPoint(part, placement, [left, bottom], settings, side);
  return [
    (px[0] - p0[0]) / width,
    (px[1] - p0[1]) / width,
    (py[0] - p0[0]) / height,
    (py[1] - p0[1]) / height,
    p0[0],
    p0[1],
  ];
}
export function artworkBleed(part: Part, settings: ManufacturingSettings): number {
  const b = box(part);
  const points = offsetArtworkProfile(part, settings.bleed).flat();
  // A miter can project beyond nominal bleed. Cover the true expanded profile so
  // clipped acute corners receive ink instead of exposing a white rectangle edge.
  return Math.max(
    settings.bleed,
    ...points.flatMap((p) => [b.x - p[0], p[0] - b.x - b.w, b.y - p[1], p[1] - b.y - b.h]),
  );
}
interface CachedArtwork {
  bitmap: ImageBitmap;
  widthMm: number;
  heightMm: number;
  bytes: number;
}
class ArtworkCache {
  private entries = new Map<string, CachedArtwork>();
  private bytes = 0;
  constructor(private project: Project) {}
  async get(part: Part, side: PrintSide, settings: ManufacturingSettings): Promise<CachedArtwork> {
    const bleed = artworkBleed(part, settings);
    // A physical stock controls resolution and bleed independently of appearance.
    // Never reuse a bitmap rendered for another stock's manufacturing settings.
    const key = JSON.stringify([part.id, side, settings.printDpi, bleed]);
    const existing = this.entries.get(key);
    if (existing) {
      this.entries.delete(key);
      this.entries.set(key, existing);
      return existing;
    }
    const image = await exportFlatPart(this.project, part.id, { side, dpi: settings.printDpi, bleed });
    const bitmap = await createImageBitmap(image.blob);
    const bytes = bitmap.width * bitmap.height * 4;
    while (this.entries.size && this.bytes + bytes > BITMAP_BUDGET) {
      const oldest = this.entries.keys().next().value!;
      const item = this.entries.get(oldest)!;
      item.bitmap.close();
      this.bytes -= item.bytes;
      this.entries.delete(oldest);
    }
    const item = { bitmap, widthMm: image.widthMm, heightMm: image.heightMm, bytes };
    this.entries.set(key, item);
    this.bytes += bytes;
    return item;
  }
  dispose() {
    for (const entry of this.entries.values()) {
      entry.bitmap.close();
    }
    this.entries.clear();
    this.bytes = 0;
  }
}
function clipProfile(
  ctx: CanvasRenderingContext2D,
  part: Part,
  placement: SheetPlacement,
  profile: Vec2[][],
  settings: ManufacturingSettings,
  side: PrintSide,
) {
  ctx.beginPath();
  for (const ring of profile) {
    ring.forEach((point, index) => {
      const mapped = printPoint(part, placement, point, settings, side);
      if (index) {
        ctx.lineTo(...mapped);
      } else {
        ctx.moveTo(...mapped);
      }
    });
    ctx.closePath();
  }
  ctx.clip('evenodd');
}
function markPositions(settings: ManufacturingSettings): Vec2[] {
  const inset = Math.max(3, settings.margin / 2);
  return [
    [inset, inset],
    [settings.sheetWidth - inset, inset],
    [inset, settings.sheetHeight - inset],
    [settings.sheetWidth - inset, settings.sheetHeight - inset],
  ];
}
function drawRegistration(ctx: CanvasRenderingContext2D, settings: ManufacturingSettings, side: PrintSide) {
  if (!settings.registrationMarks) {
    return;
  }
  ctx.save();
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 0.2;
  for (const point of markPositions(settings)) {
    const [x, y] = duplexPoint(point, settings, side);
    ctx.beginPath();
    ctx.moveTo(x - 2, y);
    ctx.lineTo(x + 2, y);
    ctx.moveTo(x, y - 2);
    ctx.lineTo(x, y + 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 1.25, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}
function drawPrintLabels(
  ctx: CanvasRenderingContext2D,
  labels: PrintLabel[],
  settings: ManufacturingSettings,
  side: PrintSide,
) {
  ctx.save();
  try {
    ctx.fillStyle = '#202720';
    ctx.strokeStyle = '#576057';
    ctx.lineWidth = 0.15;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const label of labels) {
      ctx.font = `${label.fontSizeMm}px Consolas, "Microsoft YaHei", monospace`;
      const metrics = ctx.measureText(label.code);
      // The layout has reserved a physical rectangle. Never squeeze, truncate,
      // or paint past it when a machine's font fallback differs from the plan.
      const inkWidth = Math.max(
        metrics.width,
        2 * Math.max(Math.abs(metrics.actualBoundingBoxLeft), Math.abs(metrics.actualBoundingBoxRight)),
      );
      const inkHeight =
        2 * Math.max(Math.abs(metrics.actualBoundingBoxAscent), Math.abs(metrics.actualBoundingBoxDescent));
      if (inkWidth > label.w + 0.001 || inkHeight > label.h + 0.001) {
        throw new EditorError(
          'PRINT_LABEL_FONT_OVERFLOW',
          `${label.code} 的编号字体超出预留区域，请减小编号字号或重新拼板。`,
          {
            partId: label.partId,
            sheet: label.sheet,
            reservedMm: [label.w, label.h],
            measuredMm: [inkWidth, inkHeight],
          },
        );
      }
      if (label.leader) {
        const from = duplexPoint(label.leader.from, settings, side);
        const to = duplexPoint(label.leader.to, settings, side);
        ctx.beginPath();
        ctx.moveTo(...from);
        ctx.lineTo(...to);
        ctx.stroke();
      }
      // Back-side paper positions reflect, but these independent text glyphs do
      // not inherit the mirrored artwork transform or a part's flipPrint flag.
      const center = duplexPoint([label.x + label.w / 2, label.y + label.h / 2], settings, side);
      ctx.fillText(label.code, ...center);
    }
  } finally {
    ctx.restore();
  }
}
function intersectsTile(
  part: Part,
  placement: SheetPlacement,
  settings: ManufacturingSettings,
  side: PrintSide,
  tile: { x: number; y: number; w: number; h: number },
) {
  const b = box(part);
  const bleed = artworkBleed(part, settings);
  const points = [
    [b.x - bleed, b.y - bleed],
    [b.x + b.w + bleed, b.y - bleed],
    [b.x - bleed, b.y + b.h + bleed],
    [b.x + b.w + bleed, b.y + b.h + bleed],
  ].map((p) => printPoint(part, placement, p as Vec2, settings, side));
  const minX = Math.min(...points.map((p) => p[0]));
  const maxX = Math.max(...points.map((p) => p[0]));
  const minY = Math.min(...points.map((p) => p[1]));
  const maxY = Math.max(...points.map((p) => p[1]));
  return minX <= tile.x + tile.w && maxX >= tile.x && minY <= tile.y + tile.h && maxY >= tile.y;
}
function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new EditorError('IMAGE_ENCODING_FAILED', '印刷图像编码失败'))),
      'image/png',
    ),
  );
}

export async function renderPrintPDF(
  project: Project,
  labels: PrintLabel[],
  side: PrintSide,
  sheetIndices: number[],
  addFile: (path: string, content: Blob | string | Uint8Array) => Promise<void>,
  onProgress: (text: string, ratio?: number) => void,
  outputs: PrintOutput[] = [],
  signal?: AbortSignal,
): Promise<Blob> {
  const layout = project.layout!;
  const first = getSheetManufacturing(project, layout, sheetIndices[0]);
  const sheetManifest = productionSheetManifest(project);
  const pdf = new jsPDF({
    unit: 'mm',
    format: [first.sheetWidth, first.sheetHeight],
    orientation: first.sheetWidth > first.sheetHeight ? 'landscape' : 'portrait',
    compress: true,
  });
  const sheetSettings = sheetIndices.map((sheet) => getSheetManufacturing(project, layout, sheet));
  const tileCounts = sheetSettings.map(
    (settings) =>
      Math.ceil(Math.ceil((settings.sheetWidth / 25.4) * settings.printDpi) / TILE_PIXELS) *
      Math.ceil(Math.ceil((settings.sheetHeight / 25.4) * settings.printDpi) / TILE_PIXELS),
  );
  const sideName = side === 'front' ? '正面' : '背面';
  const totalSideTiles = tileCounts.reduce((sum, count) => sum + count, 0);
  let completedTiles = 0;
  onProgress(`${sideName}印刷：准备 ${sheetIndices.length} 板`, 0);
  await yieldTask();
  const cache = new ArtworkCache(project);
  const profiles = new Map(
    project.parts.map((part) => [
      part.id,
      offsetArtworkProfile(part, getPartManufacturing(project, part).bleed),
    ]),
  );
  const parts = new Map(project.parts.map((part) => [part.id, part]));
  const canvas = document.createElement('canvas');
  const preview = document.createElement('canvas');
  let tiff: TiffRgbTileWriter | undefined;
  try {
    for (let localIndex = 0; localIndex < sheetIndices.length; localIndex++) {
      const sheet = sheetIndices[localIndex];
      const settings = sheetSettings[localIndex];
      const meta = sheetManifest[sheet];
      const page = {
        side,
        sheet,
        localPage: meta.localPage,
        stockId: meta.stockId,
        dpi: settings.printDpi,
        widthMm: settings.sheetWidth,
        heightMm: settings.sheetHeight,
      };
      await printEvent('onWillPrintSheet', project, page, signal);
      const totalTiles = tileCounts[localIndex];
      const orientation = settings.sheetWidth > settings.sheetHeight ? 'landscape' : 'portrait';
      const pixelsX = Math.ceil((settings.sheetWidth / 25.4) * settings.printDpi);
      const pixelsY = Math.ceil((settings.sheetHeight / 25.4) * settings.printDpi);
      const ppmX = pixelsX / settings.sheetWidth;
      const ppmY = pixelsY / settings.sheetHeight;
      // Encode the very same production pixels, including bleed/labels/duplex,
      // without allocating a sheet-sized canvas or a sheet-sized RGBA buffer.
      tiff = new TiffRgbTileWriter({
        width: pixelsX,
        height: pixelsY,
        dpiX: ppmX * 25.4,
        dpiY: ppmY * 25.4,
        tileWidth: TILE_PIXELS,
        tileHeight: TILE_PIXELS,
        compression: 'deflate',
      });
      for (const output of outputs) {
        await output.beginSheet(meta, pixelsX, pixelsY, TILE_PIXELS);
      }
      if (localIndex > 0) {
        pdf.addPage([settings.sheetWidth, settings.sheetHeight], orientation);
      }
      const scale = Math.min(1, 1600 / Math.max(pixelsX, pixelsY));
      preview.width = Math.max(1, Math.round(pixelsX * scale));
      preview.height = Math.max(1, Math.round(pixelsY * scale));
      const previewContext = preview.getContext('2d')!;
      previewContext.fillStyle = '#ffffff';
      previewContext.fillRect(0, 0, preview.width, preview.height);
      const placements = layout.placements.filter((item) => item.sheet === sheet);
      let tileIndex = 0;
      const sheetLabels = labels.filter((label) => label.sheet === sheet);
      for (let y = 0; y < pixelsY; y += TILE_PIXELS) {
        for (let x = 0; x < pixelsX; x += TILE_PIXELS) {
          const coreWidth = Math.min(TILE_PIXELS, pixelsX - x);
          const coreHeight = Math.min(TILE_PIXELS, pixelsY - y);
          // Render a common pixel grid, with a guard on every interior boundary.
          // PDF viewers may interpolate an image edge against the page; overlapping
          // the same opaque pixels ensures that edge already has artwork behind it.
          const left = Math.max(0, x - TILE_OVERLAP_PIXELS);
          const top = Math.max(0, y - TILE_OVERLAP_PIXELS);
          const right = Math.min(pixelsX, x + coreWidth + TILE_OVERLAP_PIXELS);
          const bottom = Math.min(pixelsY, y + coreHeight + TILE_OVERLAP_PIXELS);
          canvas.width = right - left;
          canvas.height = bottom - top;
          const ctx = canvas.getContext('2d')!;
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.setTransform(ppmX, 0, 0, ppmY, -left, -top);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          const tile = { x: left / ppmX, y: top / ppmY, w: canvas.width / ppmX, h: canvas.height / ppmY };
          for (const placement of placements) {
            const part = parts.get(placement.partId)!;
            if (!intersectsTile(part, placement, settings, side, tile)) {
              continue;
            }
            const artwork = await cache.get(part, side, settings);
            ctx.save();
            clipProfile(ctx, part, placement, profiles.get(part.id)!, settings, side);
            ctx.transform(...artworkTransform(part, placement, settings, side, artwork));
            ctx.drawImage(artwork.bitmap, 0, 0, artwork.widthMm, artwork.heightMm);
            ctx.restore();
          }
          drawPrintLabels(ctx, sheetLabels, settings, side);
          drawRegistration(ctx, settings, side);
          const tilePixels = ctx.getImageData(x - left, y - top, coreWidth, coreHeight);
          await tiff.appendTile({ x, y, width: coreWidth, height: coreHeight, rgba: tilePixels.data });
          const frame = {
            x,
            y,
            width: coreWidth,
            height: coreHeight,
            left,
            top,
            pixelsWide: canvas.width,
            pixelsHigh: canvas.height,
            box: tile,
          };
          await printEvent('onDidRenderPrintTile', project, { ...page, ...frame }, signal);
          for (const output of outputs) {
            onProgress(
              `${sideName} · ${output.info.colorSpace} 处理 · 第 ${sheet + 1} 板 · 图块 ${tileIndex + 1}/${totalTiles}`,
            );
            const full = ctx.getImageData(0, 0, canvas.width, canvas.height);
            await output.tile(frame, new Uint8Array(full.data.buffer as ArrayBuffer));
          }
          pdf.addImage(canvas, 'PNG', tile.x, tile.y, tile.w, tile.h, `${side}-${sheet}-${x}-${y}`, 'FAST');
          // All adjacent rectangles share the *same integer boundary*. Fractional
          // drawImage edges blend separately with white and form pale grid lines.
          // The source crop excludes the PDF overlap while keeping filter guards.
          const previewLeft = Math.round((x / pixelsX) * preview.width);
          const previewTop = Math.round((y / pixelsY) * preview.height);
          const previewRight = Math.round(((x + coreWidth) / pixelsX) * preview.width);
          const previewBottom = Math.round(((y + coreHeight) / pixelsY) * preview.height);
          previewContext.drawImage(
            canvas,
            x - left,
            y - top,
            coreWidth,
            coreHeight,
            previewLeft,
            previewTop,
            previewRight - previewLeft,
            previewBottom - previewTop,
          );
          onProgress(
            `${sideName}印刷：本组第 ${localIndex + 1}/${sheetIndices.length} 板（全局 ${sheet + 1}），图块 ${++tileIndex}/${totalTiles}`,
            ++completedTiles / totalSideTiles,
          );
          await yieldTask();
        }
      }
      onProgress(`编码${sideName}印刷 TIFF：全局第 ${sheet + 1} 板`);
      await yieldTask();
      await addFile(`${sheetManifest[sheet].directory}/print-${side}.tif`, tiff.finish());
      tiff.dispose();
      tiff = undefined;
      for (const output of outputs) {
        await output.endSheet(addFile);
      }
      await printEvent('onDidPrintSheet', project, page, signal);
      await addFile(`${sheetManifest[sheet].directory}/print-${side}-preview.png`, await canvasBlob(preview));
      preview.width = preview.height = 1;
    }
    onProgress(`编码${sideName}印刷 PDF`);
    await yieldTask();
    pdf.setProperties({
      title: `${project.name} · ${sideName}生产印刷`,
      subject: sheetSettings
        .map(
          (settings, i) =>
            `${i + 1}: ${settings.sheetWidth} × ${settings.sheetHeight} mm / ${settings.printDpi} dpi / ${settings.duplexFlip}`,
        )
        .join('; '),
      creator: 'KaPlugin Editor',
    });
    return pdf.output('blob');
  } finally {
    tiff?.dispose();
    cache.dispose();
    canvas.width = canvas.height = preview.width = preview.height = 1;
  }
}

function memoryDiagnostics(project: Project): Diagnostic[] {
  const result: Diagnostic[] = [];
  for (const part of project.parts) {
    const settings = getPartManufacturing(project, part);
    const b = box(part);
    let bleed: number;
    try {
      bleed = artworkBleed(part, settings);
    } catch (error) {
      result.push({
        severity: 'error',
        code: 'INVALID_ARTWORK_PROFILE',
        message: `${part.code} 无法生成印刷出血：${error instanceof Error ? error.message : String(error)}`,
        partId: part.id,
      });
      continue;
    }
    const w = Math.max(16, Math.round(((b.w + 2 * bleed) / 25.4) * settings.printDpi));
    const h = Math.max(16, Math.round(((b.h + 2 * bleed) / 25.4) * settings.printDpi));
    if (w > 8192 || h > 8192 || w * h > 32_000_000) {
      result.push({
        severity: 'error',
        code: 'PRINT_PART_RASTER_LIMIT',
        message: `${part.code} 的单件印刷图 ${w}×${h}px 超出当前渲染上限（8192px/边，3200万像素）。请降低印刷dpi或将该零件拆为可独立制作的片件。`,
        partId: part.id,
      });
    }
  }
  for (const stockId of new Set(project.parts.map(getPartStockId))) {
    const settings = getStockManufacturing(project, stockId);
    const pixels =
      Math.ceil((settings.sheetWidth / 25.4) * settings.printDpi) *
      Math.ceil((settings.sheetHeight / 25.4) * settings.printDpi);
    if (pixels > 200_000_000) {
      result.push({
        severity: 'warning',
        code: 'LARGE_PRINT_SHEET',
        message: `板材「${stockName(project, stockId)}」单板印刷超过2亿像素，将按图块输出PDF，编码与文件体积可能较大。`,
      });
    }
  }
  return result;
}

const stockName = (project: Project, stockId: string | null) =>
  stockId === null ? getManufacturing(project).materialName : getBoardStock(project, stockId).name;
export function productionUsesStockFolders(project: Project) {
  return project.parts.some((part) => getPartStockId(part) !== null);
}
function stockFolderToken(project: Project, stockId: string) {
  const caseUnique = !(project.stocks ?? []).some(
    (stock) => stock.id !== stockId && stock.id.toLowerCase() === stockId.toLowerCase(),
  );
  if (/^[A-Za-z0-9_-]{1,64}$/.test(stockId) && caseUnique) {
    return `stock-${stockId}`;
  }
  // Imported IDs can contain path separators, device names, Unicode, or 256
  // characters. Keep Windows extraction paths bounded and case-distinct.
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < stockId.length; i++) {
    for (const byte of [stockId.charCodeAt(i) & 255, stockId.charCodeAt(i) >>> 8]) {
      hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
    }
  }
  return `stock-${stockId.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 40) || 'material'}-${hash.toString(16).padStart(16, '0')}`;
}
const stockFolder = (project: Project, stockId: string | null) =>
  productionUsesStockFolders(project)
    ? `stocks/${stockId === null ? 'default' : stockFolderToken(project, stockId)}`
    : '';
const stockFile = (project: Project, stockId: string | null, name: string) =>
  [stockFolder(project, stockId), name].filter(Boolean).join('/');
const calibrationPath = (project: Project, stockId: string | null) =>
  stockFile(project, stockId, 'calibration.svg');
/** Per-page source of truth: mixed-size PDF pages and corresponding CUT files use this same order. */
export function productionSheetManifest(project: Project, formats = planFormats()) {
  const layout = project.layout;
  if (!layout) {
    return [];
  }
  return Array.from({ length: layout.sheetCount }, (_, sheet) => {
    const stockId = getSheetStockId(layout, sheet);
    const settings = getSheetManufacturing(project, layout, sheet);
    return {
      sheet,
      pageNumber: sheet + 1,
      localPage: Array.from({ length: sheet + 1 }, (_, index) => getSheetStockId(layout, index)).filter(
        (id) => id === stockId,
      ).length,
      stockId,
      stockName: stockName(project, stockId),
      folder: stockFolder(project, stockId),
      materialName: settings.materialName,
      materialThickness: settings.materialThickness,
      process: settings.process,
      sheetWidth: settings.sheetWidth,
      sheetHeight: settings.sheetHeight,
      dpi: settings.printDpi,
      duplexFlip: settings.duplexFlip,
      backFlipAxis: duplexAxis(settings),
      bleedMm: settings.bleed,
      partLabels: { enabled: settings.partLabels !== false, fontSizeMm: settings.labelFontSizeMm ?? 2.5 },
      registrationMarks: settings.registrationMarks,
      registrationPointsMm: settings.registrationMarks ? markPositions(settings) : [],
      kerfMm: settings.process === 'laser' ? settings.kerf : 0,
      profileOffsetMm: settings.process === 'laser' ? settings.kerf / 2 : 0,
      settings,
      placements: layout.placements.filter((item) => item.sheet === sheet),
      directory: stockFile(project, stockId, `sheets/${String(sheet + 1).padStart(3, '0')}`),
      calibration: calibrationPath(project, stockId),
      cutAI: stockFile(project, stockId, `sheets/${String(sheet + 1).padStart(3, '0')}/CUT.ai`),
      ...Object.fromEntries(
        formats.extras.map(({ item }) => [
          'cut' + item.id!.toUpperCase(),
          stockFile(project, stockId, `sheets/${String(sheet + 1).padStart(3, '0')}/CUT.${item.id}`),
        ]),
      ),
      frontTIFF: stockFile(project, stockId, `sheets/${String(sheet + 1).padStart(3, '0')}/print-front.tif`),
      backTIFF: stockFile(project, stockId, `sheets/${String(sheet + 1).padStart(3, '0')}/print-back.tif`),
      rasterPixels: {
        width: Math.ceil((settings.sheetWidth / 25.4) * settings.printDpi),
        height: Math.ceil((settings.sheetHeight / 25.4) * settings.printDpi),
      },
      formats: {
        cutAI: 'Adobe Illustrator 5 compatible PostScript; CUT paths only',
        printTIFF: 'RGB 8-bit; lossless; physical page resolution',
        ...Object.fromEntries(formats.used.filter((v) => v.info).map((v) => [v.id, v.info])),
      },
      frontPDF: stockFile(project, stockId, 'print-front.pdf'),
      backPDF: stockFile(project, stockId, 'print-back.pdf'),
    };
  });
}
const ringArea = (ring: Vec2[]) =>
  Math.abs(
    ring.reduce((sum, point, i) => {
      const next = ring[(i + 1) % ring.length];
      return sum + point[0] * next[1] - next[0] * point[1];
    }, 0),
  ) / 2;
/** Physical stock use is distinct from an appearance material shared by many parts. */
export function productionStockUsage(project: Project) {
  const sheets = productionSheetManifest(project);
  const stockIds = new Set([...project.parts.map(getPartStockId), ...sheets.map((sheet) => sheet.stockId)]);
  const usedFolders = new Set<string>();
  return [...stockIds].map((stockId) => {
    const settings = getStockManufacturing(project, stockId);
    const parts = project.parts.filter((part) => getPartStockId(part) === stockId);
    const sheetNumbers = sheets.filter((sheet) => sheet.stockId === stockId).map((sheet) => sheet.pageNumber);
    const folder = stockFolder(project, stockId);
    if (usedFolders.has(folder.toLowerCase())) {
      throw new EditorError(
        'STOCK_FOLDER_COLLISION',
        '板材的生产文件夹标识发生冲突，请重新创建其中一款板材后再导出',
        { stockId },
      );
    }
    usedFolders.add(folder.toLowerCase());
    const partAreaMm2 = parts.reduce(
      (sum, part) =>
        sum + ringArea(part.outline) - part.holes.reduce((holes, ring) => holes + ringArea(ring), 0),
      0,
    );
    return {
      stockId,
      stockName: stockName(project, stockId),
      materialName: settings.materialName,
      materialThickness: settings.materialThickness,
      process: settings.process,
      sheetWidth: settings.sheetWidth,
      sheetHeight: settings.sheetHeight,
      sheetCount: sheetNumbers.length,
      partCount: parts.length,
      partIds: parts.map((part) => part.id),
      sheetNumbers,
      partAreaMm2,
      purchasedAreaMm2: sheetNumbers.length * settings.sheetWidth * settings.sheetHeight,
      folder,
      calibration: calibrationPath(project, stockId),
      frontPDF: stockFile(project, stockId, 'print-front.pdf'),
      backPDF: stockFile(project, stockId, 'print-back.pdf'),
      bom: stockFile(project, stockId, 'BOM.csv'),
      manufacturing: stockFile(project, stockId, 'manufacturing.json'),
      settings,
    };
  });
}
export function stockBOM(project: Project) {
  const csv = (value: unknown) => '"' + String(value ?? '').replaceAll('"', '""') + '"';
  return (
    '\uFEFF' +
    [
      [
        '板材 ID（空为默认）',
        '板材名称',
        '实体材料',
        '厚 mm',
        '工艺',
        '板宽 mm',
        '板高 mm',
        '板数',
        '零件数',
        '零件净面积 mm²',
        '板材采购面积 mm²',
        '全局板号',
        '文件夹',
        '正面 PDF',
        '背面 PDF',
      ],
      ...productionStockUsage(project).map((stock) => [
        stock.stockId,
        stock.stockName,
        stock.materialName,
        stock.materialThickness,
        stock.process,
        stock.sheetWidth,
        stock.sheetHeight,
        stock.sheetCount,
        stock.partCount,
        stock.partAreaMm2.toFixed(2),
        stock.purchasedAreaMm2.toFixed(2),
        stock.sheetNumbers.join(' / '),
        stock.folder || '.',
        stock.frontPDF,
        stock.backPDF,
      ]),
    ]
      .map((row) => row.map(csv).join(','))
      .join('\r\n')
  );
}
export function productionReadme(project: Project, formats = planFormats()) {
  const grouped = productionUsesStockFolders(project);
  const stocks = productionStockUsage(project);
  const guide = stocks
    .map(
      (stock) =>
        `板材「${stock.stockName}」${stock.stockId ? `（ID: ${stock.stockId}）` : '（默认板材）'}：${stock.materialName} ${stock.materialThickness} mm；${stock.sheetWidth} × ${stock.sheetHeight} mm；${stock.sheetCount} 板 / ${stock.partCount} 片。\n文件夹：${stock.folder || '根目录'}；正面 ${stock.frontPDF}；背面 ${stock.backPDF}；PDF 页 1–${stock.sheetCount} 顺序对应全局板号 ${stock.sheetNumbers.join('、')}。\n工艺：${stock.process === 'laser' ? `激光，刀缝 ${stock.settings.kerf} mm，外轮廓外扩/孔内缩 ${stock.settings.kerf / 2} mm` : '模切，刀缝补偿 0 mm'}；印刷 ${stock.settings.printDpi} dpi，出血 ${stock.settings.bleed} mm；${stock.settings.partLabels !== false ? `旁注字号 ${stock.settings.labelFontSizeMm ?? 2.5} mm` : '不印旁注编号'}；${stock.settings.duplexFlip === 'long-edge' ? '沿长边' : '沿短边'}翻纸，背面${duplexAxis(stock.settings) === 'x' ? '左右' : '上下'}翻面；校准条 ${stock.calibration}。`,
    )
    .join('\n\n');
  return `${project.name} — 生产文件\n\n${guide}\n\n${grouped ? '每种板材已放入独立文件夹，含各自的正反面PDF、刀线、预览图、BOM、参数及校准条。根目录不另生成混合板材PDF。' : '本工程仅使用默认板材，生产文件保留在根目录。'}stock-index.json / stock-index.csv 按板材 ID 列出名称、厚度、工艺、文件夹与页数；stock-BOM.csv 汇总用量。\n每组 print-front.pdf / print-back.pdf 正反面页序一一对应，页面为该板材的真实毫米尺寸。按100%实际大小打印，关闭“适应纸张”；使用该板材的dpi、出血、套准与翻纸方式。文件已处理背面方向，不要在打印驱动中再次镜像。正式印刷不含红色刀线。\n零件编号印于外侧留白，与说明书及 BOM 同码，不覆盖图案或出血。print-labels.json 记录逐片正反面毫米位置、板材 ID 与背翻轴；旁注不是刀线，也不写入单件贴图。\n\n各组 sheets/NNN/${formats.used.map((v) => 'CUT.' + v.id).join('、')} 的 NNN 是全工程板号，可由 manifest.json 的 sheets 查到该组PDF localPage。仅将 CUT 图层用于切割；SVG 的 REGISTRATION 图层是套准标记。DXF为毫米、Y向上；SVG/印刷为左上原点、Y向下。CUT.ai 为 Adobe Illustrator 5 兼容 PostScript 可编辑矢量文件，1:1板幅、0.01mm红色闭合CUT刀线，不含旁注、套准线或板框。激光模式已补偿刀缝，不要再次补偿。\n每板 print-front.tif / print-back.tif 是与正式PDF使用同一生产像素的RGB 8位无损TIFF，包含该板材DPI、真实物理板幅、出血、旁注与套准；背面已经翻面，不要再次镜像。TIF按块无损压缩，无需外部转换程序。print-*-preview.png 仍是缩略检查图，不能代替正式PDF/TIF。\n${formats.extras.map((v) => v.item.title + ' · ' + v.ext.id + ' ' + v.ext.manifest.version).join('、')}\n${formats.missing.length ? '未生成格式 ' + formats.missing.map((v) => v.id + ' (' + v.reason + ')').join('、') : ''}\n各组 calibration.svg 仅适用于所属板材，不能混用；校准文件说明了是否需要施加激光刀缝补偿。\nproject.kaproj 是可重开工程；project.json 含完整工程和排版。builtin-materials.json 记录扫描材质的来源、许可与文件摘要；materials/polyhaven/ 保存原始图与许可，粗糙度仅用于三维显示；法线默认只用于三维，明确开启印刷明暗后才烘焙进PDF/TIF。\nBOM.csv 区分每片的实体板材与外观材质；stock-BOM.csv 是板材用量。manufacturing.json / manifest.json 的顶层 settingsScope 指明默认参数，生产以每组制造参数及 sheets 记录为准。physics-report.json 与 production-checks.json 保存本次预检；manifest.json 记录文件摘要。\n\n每种板材的首板均需按100%打印并实测尺寸、套准和试插配合后再批量复制。本导出为RGB印刷文件，请按照印厂要求确认印刷条件。\n`;
}
/** Text label locations must use the flip and typography of their own sheet. */
export function productionPrintLabels(project: Project, labels: PrintLabel[]) {
  const settings = getManufacturing(project);
  const layout = project.layout!;
  return {
    enabled: Array.from({ length: layout.sheetCount }, (_, sheet) =>
      getSheetManufacturing(project, layout, sheet),
    ).some((item) => item.partLabels !== false),
    units: 'mm',
    origin: 'top-left',
    yAxis: 'down',
    fontSizeMm: settings.labelFontSizeMm,
    settingsScope: 'default-stock; each label records its own sheet settings',
    placement: 'outside-artwork-and-bleed',
    textOrientation: 'upright-sheet-horizontal',
    sides: ['front', 'back'],
    labels: labels.map((label) => {
      const sheetSettings = getSheetManufacturing(project, layout, label.sheet);
      const center: Vec2 = [label.x + label.w / 2, label.y + label.h / 2];
      const backCenter = duplexPoint(center, sheetSettings, 'back');
      return {
        ...label,
        stockId: getSheetStockId(layout, label.sheet),
        backFlipAxis: duplexAxis(sheetSettings),
        front: {
          centerMm: center,
          boundsMm: { x: label.x, y: label.y, w: label.w, h: label.h },
          leader: label.leader,
        },
        back: {
          centerMm: backCenter,
          boundsMm: {
            x: backCenter[0] - label.w / 2,
            y: backCenter[1] - label.h / 2,
            w: label.w,
            h: label.h,
          },
          leader: label.leader
            ? {
                from: duplexPoint(label.leader.from, sheetSettings, 'back'),
                to: duplexPoint(label.leader.to, sheetSettings, 'back'),
              }
            : undefined,
        },
      };
    }),
  };
}

export async function exportProduction(
  source: Project,
  options: ProductionOptions = {},
  onProgress: (text: string, ratio?: number) => void = () => {},
): Promise<{ blob: Blob; manifest: Record<string, unknown>; diagnostics: Diagnostic[] }> {
  const observer = onProgress;
  onProgress = (message, ratio) => {
    options.signal?.throwIfAborted();
    observer(message, ratio);
  };
  options.signal?.throwIfAborted();
  const project = structuredClone(source);
  if (options.includeTutorial !== false) {
    registry.resolveTutorial(project.settings.tutorial);
  }
  let tutorialMetadata: import('../io/tutorial').TutorialMetadata | undefined;
  const providers = selectedOutputs(options.requiredFormats);
  const formats = planFormats(
    options.requiredFormats?.filter((id) => !providers.some((v) => v.item.id === id)),
  );
  const outputs: PrintOutput[] = [];
  registry.leases++;
  try {
    onProgress('准备生产资源包');
    await yieldTask();
    const preflight = await inspectProduction(
      project,
      (message) => onProgress(message),
      memoryDiagnostics(project),
      options.signal,
    );
    const diagnostics = preflight.diagnostics;
    if (!preflight.valid) {
      throw new EditorError(
        preflight.physics && !preflight.physics.passed ? 'PHYSICS_FAILED' : 'PRODUCTION_PREFLIGHT_FAILED',
        '完整生产预检未通过，未生成生产包',
        { preflight, physics: preflight.physics, diagnostics },
      );
    }
    const physics = preflight.physics;
    const mechanismPhysics = preflight.mechanismPhysics;
    const mechanismDirectory = (id: string) => {
      const index = mechanismPhysics?.checks.findIndex((item) => item.mechanismId === id) ?? -1;
      if (index < 0) {
        throw new EditorError('MECHANISM_REPORT_MISMATCH', '生产报告缺少实际机构');
      }
      return `mechanisms/${String(index + 1).padStart(3, '0')}`;
    };
    const layout = project.layout!;
    if (!layout || !Number.isInteger(layout.sheetCount) || layout.sheetCount < 1) {
      throw new EditorError('PRODUCTION_PREFLIGHT_FAILED', '必须先生成有效生产拼板', { diagnostics });
    }
    const settings = getManufacturing(project);
    const zip = new JSZip();
    const files: { path: string; bytes: number; sha256: string }[] = [];
    const labelPlan = getPrintLabels(project, layout);
    if (labelPlan.diagnostics.some((item) => item.severity === 'error')) {
      throw new EditorError('PRODUCTION_PREFLIGHT_FAILED', '零件旁注编号无法安全放置，未生成生产包', {
        diagnostics: labelPlan.diagnostics,
      });
    }
    const printLabels = productionPrintLabels(project, labelPlan.labels);
    for (const provider of providers) {
      onProgress('准备印刷扩展 · ' + provider.ext.manifest.name);
      outputs.push(await openOutput(provider, project, options.signal));
    }
    const variants = outputs.map((output) => output.info);
    const variantsFor = (front: string, back: string) =>
      Object.fromEntries(
        variants.map((v) => [
          v.id,
          {
            front: front.replace(/(\.\w+)$/, '-' + v.id + '$1'),
            back: back.replace(/(\.\w+)$/, '-' + v.id + '$1'),
          },
        ]),
      );
    const sheets = productionSheetManifest(project, formats).map((page) => ({
      ...page,
      ...(variants.length
        ? {
            printVariants: variantsFor(page.frontTIFF, page.backTIFF),
          }
        : {}),
    }));
    const stocks = productionStockUsage(project).map((group) => ({
      ...group,
      ...(variants.length
        ? {
            printVariants: variantsFor(group.frontPDF, group.backPDF),
          }
        : {}),
    }));
    await printEvent(
      'onWillPrint',
      project,
      { variants, sheets: sheets.length, stocks: stocks.length },
      options.signal,
    );
    const grouped = productionUsesStockFolders(project);
    const addFile = async (path: string, content: Blob | string | Uint8Array) => {
      if (files.some((v) => v.path.toLowerCase() === path.toLowerCase())) {
        throw new EditorError('DUPLICATE_FILE', '生产文件名冲突 ' + path);
      }
      const bytes =
        typeof content === 'string'
          ? new TextEncoder().encode(content)
          : content instanceof Blob
            ? new Uint8Array(await content.arrayBuffer())
            : content;
      const hash = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
      const sha256 = [...new Uint8Array(hash)].map((n) => n.toString(16).padStart(2, '0')).join('');
      zip.file(path, bytes);
      files.push({ path, bytes: bytes.byteLength, sha256 });
      await printEvent(
        'onDidWriteProductionFile',
        project,
        { path, bytes: bytes.byteLength, sha256 },
        options.signal,
      );
    };
    onProgress('准备可重开工程与制造参数');
    await addFile('project.json', JSON.stringify(project, null, 2));
    await addFile('project.kaproj', await zipProject(project, onProgress));
    files.push(...(await appendBundledMaterialSources(zip, project, onProgress)));
    onProgress('准备制造参数与检查记录');
    await addFile('BOM.csv', bom(project));
    await addFile('stock-BOM.csv', stockBOM(project));
    await addFile('stock-index.csv', stockBOM(project));
    await addFile(
      'stock-index.json',
      JSON.stringify(
        { format: 'kaplugin-stock-index', version: 1, units: 'mm', grouped, stocks, sheets },
        null,
        2,
      ),
    );
    await addFile(
      'manufacturing.json',
      JSON.stringify({ ...settings, settingsScope: 'default-stock', stocks, sheets, layout }, null, 2),
    );
    await addFile('diagnostics.json', JSON.stringify(diagnostics, null, 2));
    await addFile('physics-report.json', JSON.stringify(mechanismPhysics ?? physics, null, 2));
    if (mechanismPhysics) {
      for (const item of mechanismPhysics.checks) {
        const prefix = mechanismDirectory(item.mechanismId);
        await addFile(`${prefix}/construction-report.json`, JSON.stringify(item.construction, null, 2));
        await addFile(`${prefix}/loaded-physics-report.json`, JSON.stringify(item.physics, null, 2));
      }
    }
    if (mechanismPhysics) {
      onProgress('生成同源机构运转、胶接和实物标定资料');
      const documents = await mechanismProductionDocuments(project, mechanismPhysics);
      await addFile('mechanisms/operating.html', documents.html);
      await addFile('mechanisms/operating.json', JSON.stringify(documents.data, null, 2));
      await addFile('mechanisms/physical-calibration-record.csv', documents.calibrationCSV);
    }
    await addFile('production-checks.json', JSON.stringify(preflight, null, 2));
    await addFile('print-labels.json', JSON.stringify(printLabels, null, 2));
    onProgress(`生成切割文件 0/${layout.sheetCount}`, 0);
    await yieldTask();
    for (let sheet = 0; sheet < layout.sheetCount; sheet++) {
      const prefix = sheets[sheet].directory;
      await addFile(`${prefix}/CUT.svg`, sheetSVG(project, layout, sheet));
      await addFile(`${prefix}/CUT.dxf`, sheetDXF(project, layout, sheet));
      await addFile(`${prefix}/CUT.ai`, sheetAI(project, layout, sheet));
      for (const { item } of formats.extras) {
        onProgress(
          '转换 ' + item.id + ' 刀线 ' + (sheet + 1) + '/' + layout.sheetCount,
          sheet / layout.sheetCount,
        );
        await addFile(
          prefix + '/CUT.' + item.id,
          await sheetOutput(project, layout, sheet, item.id!, options.signal),
        );
      }
      await extraFiles(
        project,
        'sheet',
        prefix + '/',
        { sheet, stockId: sheets[sheet].stockId },
        addFile,
        options.signal,
      );
      onProgress(`生成切割文件 ${sheet + 1}/${layout.sheetCount}`, (sheet + 1) / layout.sheetCount);
      await yieldTask();
    }
    for (const stock of stocks) {
      const stockSheets = sheets.filter((sheet) => sheet.stockId === stock.stockId);
      const indices = stockSheets.map((sheet) => sheet.sheet);
      onProgress(`准备板材「${stock.stockName}」独立生产文件`);
      await yieldTask();
      if (grouped) {
        await addFile(
          stock.bom,
          bom({ ...project, parts: project.parts.filter((part) => getPartStockId(part) === stock.stockId) }),
        );
        await addFile(
          stock.manufacturing,
          JSON.stringify(
            {
              stockId: stock.stockId,
              stockName: stock.stockName,
              ...stock.settings,
              settings: stock.settings,
              sheets: stockSheets,
              partIds: stock.partIds,
            },
            null,
            2,
          ),
        );
      }
      await extraFiles(
        project,
        'stock',
        stock.folder ? stock.folder + '/' : '',
        { stockId: stock.stockId },
        addFile,
        options.signal,
      );
      await addFile(stock.calibration, calibrationSVG(project, stock.stockId));
      // Each physical stock owns its own PDFs; never allocate a second combined
      // document or leave operators guessing which material a page is intended for.
      for (const side of ['front', 'back'] as const) {
        const file = side === 'front' ? stock.frontPDF : stock.backPDF;
        const sideContext = { stockId: stock.stockId, side, indices };
        await printEvent('onWillPrintSide', project, sideContext, options.signal);
        for (const output of outputs) {
          await output.beginSide(side);
        }
        const rgb = await renderPrintPDF(
          project,
          labelPlan.labels,
          side,
          indices,
          addFile,
          (message, ratio) => onProgress(`${stock.stockName} · ${message}`, ratio),
          outputs,
          options.signal,
        );
        await addFile(file, rgb);
        for (const output of outputs) {
          await output.endSide(addFile, file);
        }
        await printEvent('onDidPrintSide', project, sideContext, options.signal);
      }
    }
    await printEvent('onDidPrint', project, { variants, sheets: sheets.length }, options.signal);
    await extraFiles(project, 'project', '', { printVariants: variants }, addFile, options.signal);
    if (options.includeTutorial !== false) {
      await extraFiles(project, 'tutorial', 'tutorial/', { steps: project.steps }, addFile, options.signal);
      const tutorial = await generateTutorial(
        project,
        { ...options.guide, signal: options.signal, destination: 'production' },
        (progress, message) => onProgress(`装配教程 · ${message || '生成中'}`, progress),
      );
      tutorialMetadata = tutorial.metadata;
      await addFile('tutorial/assembly.html', tutorial.html);
      await addFile('tutorial/assembly.pdf', tutorial.pdf);
    }
    onProgress('生成生产资源包清单');
    await yieldTask();
    const axis = duplexAxis(settings);
    const instructions = variants
      .map(
        (v) =>
          `另附 ${v.colorSpace} 正反面印刷文件 · print-front-${v.id}.pdf / .tif、print-back-${v.id}.pdf / .tif。配置 ${v.profile?.name ?? '由扩展提供'}。同一面只使用一个版本，请勿重复转换。\n`,
      )
      .join('');
    const guide = productionReadme(project, formats);
    await addFile(
      'README.txt',
      variants.length
        ? guide.replace(/本导出为RGB印刷文件[^\n]+/, '原印刷文件和预览为 RGB。\n' + instructions)
        : guide,
    );
    const manifest: Record<string, unknown> = {
      format: 'kaplugin-production',
      version: 1,
      createdAt: new Date().toISOString(),
      projectId: project.id,
      projectRevision: project.revision,
      ...(tutorialMetadata ? { tutorial: tutorialMetadata } : {}),
      units: 'mm',
      process:
        new Set(stocks.map((stock) => stock.process)).size > 1
          ? 'mixed'
          : (stocks[0]?.process ?? settings.process),
      settings,
      settingsScope: 'default-stock',
      stocks,
      sheets,
      layout,
      sheetCount: layout.sheetCount,
      partCount: project.parts.length,
      productionChecks: preflight.checks,
      physics: mechanismPhysics
        ? {
            engine: 'Board contact dynamics',
            mode: 'free-ground',
            status: mechanismPhysics.status,
            sourceDigest: mechanismPhysics.sourceDigest,
            sourcePartIds: mechanismPhysics.sourcePartIds,
            scope: mechanismPhysics.scope,
            mechanisms: mechanismPhysics.checks.map((item) => ({
              mechanismId: item.mechanismId,
              requiredInputTurns: item.requiredInputTurns,
              status: item.physics?.status,
              materialStrength: item.physics?.materialStrength,
              constructionReport: `${mechanismDirectory(item.mechanismId)}/construction-report.json`,
              physicsReport: `${mechanismDirectory(item.mechanismId)}/loaded-physics-report.json`,
            })),
            report: 'physics-report.json',
          }
        : {
            engine: physics!.engine,
            engineVersion: physics!.engineVersion,
            status: physics!.status,
            settings: physics!.settings,
            rigidBodyCount: physics!.rigidBodyCount,
            gluedAssemblies: physics!.assemblies.length,
            support: physics!.support,
            maxDisplacementMm: physics!.maxDisplacementMm,
            maxDropMm: physics!.maxDropMm,
            maxRotationDeg: physics!.maxRotationDeg,
            report: 'physics-report.json',
          },
      printing: {
        settingsScope: 'default-stock; use sheets for page parameters',
        perSheet: true,
        widthMm: settings.sheetWidth,
        heightMm: settings.sheetHeight,
        dpi: settings.printDpi,
        colorSpace: 'RGB',
        variants,
        tiff: {
          perSheet: true,
          bitsPerSample: 8,
          lossless: true,
          compression: 'Deflate when available',
          dpiMetadata: 'actual pixel count divided by physical sheet size',
        },
        origin: 'top-left',
        yAxis: 'down',
        duplexFlip: settings.duplexFlip,
        backFlipAxis: axis,
        backArtworkOrientation: 'physical-negative-Z-outward-view',
        clipping: 'outer+bleed, holes-bleed',
        containsCutLines: false,
        partLabels: {
          enabled: printLabels.enabled,
          fontSizeMm: printLabels.fontSizeMm,
          placement: printLabels.placement,
          textOrientation: printLabels.textOrientation,
          count: printLabels.labels.length,
          report: 'print-labels.json',
        },
        registrationMarks: settings.registrationMarks,
        registrationPointsMm: settings.registrationMarks ? markPositions(settings) : [],
        tilePixels: TILE_PIXELS,
        tileOverlapPixels: TILE_OVERLAP_PIXELS,
        previewIsProduction: false,
      },
      cutting: {
        formats: formats.used.map((v) => v.id),
        providers: formats.used,
        missing: formats.missing,
        aiFormat: 'Adobe Illustrator 5 compatible PostScript',
        ...Object.fromEntries(formats.used.filter((v) => v.info).map((v) => [v.id, v.info])),
        settingsScope: 'default-stock; use sheets for cutting parameters',
        perSheet: true,
        units: 'mm',
        cutLayer: 'CUT',
        kerfMm: settings.process === 'laser' ? settings.kerf : 0,
        profileOffsetMm: settings.process === 'laser' ? settings.kerf / 2 : 0,
        outerDirection: 'outward',
        holeDirection: 'inward',
      },
      diagnostics,
      files,
    };
    zip.file('manifest.json', JSON.stringify(manifest, null, 2));
    onProgress('封装生产 ZIP 0%', 0);
    await yieldTask();
    let previousPercent = -1;
    await printEvent('onWillPackageProduction', project, { files: files.length, variants }, options.signal);
    const blob = await zipBlob(zip, (metadata) => {
      const percent = Math.floor(metadata.percent);
      if (percent !== previousPercent) {
        previousPercent = percent;
        onProgress(`封装生产 ZIP ${percent}%`, metadata.percent / 100);
      }
    });
    onProgress('封装生产 ZIP 100%', 1);
    await printEvent(
      'onDidPackageProduction',
      project,
      { files: files.length, bytes: blob.size, variants },
      options.signal,
    );
    return { blob, manifest, diagnostics };
  } catch (e) {
    void printEvent('onDidFailPrint', project, {
      code: (e as EditorError).code ?? 'PRINT_FAILED',
      cancelled: !!options.signal?.aborted,
    });
    throw e;
  } finally {
    for (const output of outputs) {
      await output.close();
    }
    registry.leases--;
  }
}
