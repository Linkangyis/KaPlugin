import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import {inspectProduction} from './preflight';
import type { Diagnostic, ManufacturingSettings, Part, Project, SheetPlacement, Vec2 } from '../core/types';
import { EditorError } from '../core/types';
import { bom, zipProject, zipBlob } from '../io/project';
import { appendBundledMaterialSources } from '../io/builtin-material-package';
import { exportFlatPart, generateTutorial } from '../io/render-exports';
import { getManufacturing, getPrintLabels, box, placementPoint, offsetArtworkProfile, sheetSVG, sheetDXF, calibrationSVG } from './model';
import type { PrintLabel } from './print-labels';

export interface ProductionOptions { includeTutorial?: boolean }
export type PrintSide = 'front' | 'back';
export type FlipAxis = 'x' | 'y';
const TILE_PIXELS = 2048;
const TILE_OVERLAP_PIXELS = 2;
const BITMAP_BUDGET = 64 * 1024 * 1024;
const yieldTask = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/** Axis reversed in the back PDF when the physical sheet is turned over. */
export function duplexAxis(settings: Pick<ManufacturingSettings, 'sheetWidth' | 'sheetHeight' | 'duplexFlip'>): FlipAxis {
  const portrait = settings.sheetHeight >= settings.sheetWidth;
  return (settings.duplexFlip === 'long-edge') === portrait ? 'x' : 'y';
}
export function duplexPoint(point: Vec2, settings: ManufacturingSettings, side: PrintSide): Vec2 {
  if (side === 'front') return [...point];
  return duplexAxis(settings) === 'x' ? [settings.sheetWidth - point[0], point[1]] : [point[0], settings.sheetHeight - point[1]];
}
export function printPoint(part: Part, placement: SheetPlacement, point: Vec2, settings: ManufacturingSettings, side: PrintSide): Vec2 {
  return duplexPoint(placementPoint(part, placement, point), settings, side);
}
/** Canvas affine matrix maps a per-part image in physical millimetres to sheet mm. */
export function artworkTransform(part: Part, placement: SheetPlacement, settings: ManufacturingSettings, side: PrintSide, extent?: { widthMm: number; heightMm: number }): [number, number, number, number, number, number] {
  const b = box(part), width = extent?.widthMm ?? b.w + 2 * settings.bleed, height = extent?.heightMm ?? b.h + 2 * settings.bleed;
  const bleedX = (width - b.w) / 2, bleedY = (height - b.h) / 2;
  const left = side === 'front' ? b.x - bleedX : b.x + b.w + bleedX;
  const right = side === 'front' ? b.x + b.w + bleedX : b.x - bleedX;
  const top = b.y + b.h + bleedY, bottom = b.y - bleedY;
  const p0 = printPoint(part, placement, [left, top], settings, side);
  const px = printPoint(part, placement, [right, top], settings, side);
  const py = printPoint(part, placement, [left, bottom], settings, side);
  return [(px[0] - p0[0]) / width, (px[1] - p0[1]) / width, (py[0] - p0[0]) / height, (py[1] - p0[1]) / height, p0[0], p0[1]];
}
export function artworkBleed(part: Part, settings: ManufacturingSettings): number {
  const b = box(part), points = offsetArtworkProfile(part, settings.bleed).flat();
  // A miter can project beyond nominal bleed. Cover the true expanded profile so
  // clipped acute corners receive ink instead of exposing a white rectangle edge.
  return Math.max(settings.bleed, ...points.flatMap(p => [b.x - p[0], p[0] - b.x - b.w, b.y - p[1], p[1] - b.y - b.h]));
}
interface CachedArtwork { bitmap: ImageBitmap; widthMm: number; heightMm: number; bytes: number }
class ArtworkCache {
  private entries = new Map<string, CachedArtwork>();
  private bytes = 0;
  constructor(private project: Project, private settings: ManufacturingSettings) {}
  async get(part: Part, side: PrintSide): Promise<CachedArtwork> {
    const key = `${part.id}:${side}`, existing = this.entries.get(key);
    if (existing) { this.entries.delete(key); this.entries.set(key, existing); return existing; }
    const image = await exportFlatPart(this.project, part.id, { side, dpi: this.settings.printDpi, bleed: artworkBleed(part, this.settings) });
    const bitmap = await createImageBitmap(image.blob), bytes = bitmap.width * bitmap.height * 4;
    while (this.entries.size && this.bytes + bytes > BITMAP_BUDGET) {
      const oldest = this.entries.keys().next().value!; const item = this.entries.get(oldest)!; item.bitmap.close(); this.bytes -= item.bytes; this.entries.delete(oldest);
    }
    const item = { bitmap, widthMm: image.widthMm, heightMm: image.heightMm, bytes }; this.entries.set(key, item); this.bytes += bytes; return item;
  }
  dispose() { for (const entry of this.entries.values()) entry.bitmap.close(); this.entries.clear(); this.bytes = 0; }
}
function clipProfile(ctx: CanvasRenderingContext2D, part: Part, placement: SheetPlacement, profile: Vec2[][], settings: ManufacturingSettings, side: PrintSide) {
  ctx.beginPath();
  for (const ring of profile) { ring.forEach((point, index) => { const mapped = printPoint(part, placement, point, settings, side); if (index) ctx.lineTo(...mapped); else ctx.moveTo(...mapped); }); ctx.closePath(); }
  ctx.clip('evenodd');
}
function markPositions(settings: ManufacturingSettings): Vec2[] {
  const inset = Math.max(3, settings.margin / 2);
  return [[inset, inset], [settings.sheetWidth - inset, inset], [inset, settings.sheetHeight - inset], [settings.sheetWidth - inset, settings.sheetHeight - inset]];
}
function drawRegistration(ctx: CanvasRenderingContext2D, settings: ManufacturingSettings, side: PrintSide) {
  if (!settings.registrationMarks) return;
  ctx.save(); ctx.strokeStyle = '#000000'; ctx.lineWidth = .2;
  for (const point of markPositions(settings)) { const [x, y] = duplexPoint(point, settings, side); ctx.beginPath(); ctx.moveTo(x - 2, y); ctx.lineTo(x + 2, y); ctx.moveTo(x, y - 2); ctx.lineTo(x, y + 2); ctx.stroke(); ctx.beginPath(); ctx.arc(x, y, 1.25, 0, Math.PI * 2); ctx.stroke(); }
  ctx.restore();
}
function drawPrintLabels(ctx: CanvasRenderingContext2D, labels: PrintLabel[], settings: ManufacturingSettings, side: PrintSide) {
  ctx.save();
  try {
    ctx.fillStyle = '#202720'; ctx.strokeStyle = '#576057'; ctx.lineWidth = .15;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const label of labels) {
      ctx.font = `${label.fontSizeMm}px Consolas, "Microsoft YaHei", monospace`;
      const metrics = ctx.measureText(label.code);
      // The layout has reserved a physical rectangle. Never squeeze, truncate,
      // or paint past it when a machine's font fallback differs from the plan.
      const inkWidth = Math.max(metrics.width, 2 * Math.max(Math.abs(metrics.actualBoundingBoxLeft), Math.abs(metrics.actualBoundingBoxRight)));
      const inkHeight = 2 * Math.max(Math.abs(metrics.actualBoundingBoxAscent), Math.abs(metrics.actualBoundingBoxDescent));
      if (inkWidth > label.w + .001 || inkHeight > label.h + .001) throw new EditorError('PRINT_LABEL_FONT_OVERFLOW', `${label.code} 的编号字体超出预留区域，请减小编号字号或重新拼板。`, { partId: label.partId, sheet: label.sheet, reservedMm: [label.w, label.h], measuredMm: [inkWidth, inkHeight] });
      if (label.leader) {
        const from = duplexPoint(label.leader.from, settings, side), to = duplexPoint(label.leader.to, settings, side);
        ctx.beginPath(); ctx.moveTo(...from); ctx.lineTo(...to); ctx.stroke();
      }
      // Back-side paper positions reflect, but these independent text glyphs do
      // not inherit the mirrored artwork transform or a part's flipPrint flag.
      const center = duplexPoint([label.x + label.w / 2, label.y + label.h / 2], settings, side);
      ctx.fillText(label.code, ...center);
    }
  } finally { ctx.restore(); }
}
function intersectsTile(part: Part, placement: SheetPlacement, settings: ManufacturingSettings, side: PrintSide, tile: { x: number; y: number; w: number; h: number }) {
  const b = box(part), bleed = artworkBleed(part, settings);
  const points = [[b.x - bleed, b.y - bleed], [b.x + b.w + bleed, b.y - bleed], [b.x - bleed, b.y + b.h + bleed], [b.x + b.w + bleed, b.y + b.h + bleed]].map(p => printPoint(part, placement, p as Vec2, settings, side));
  const minX = Math.min(...points.map(p => p[0])), maxX = Math.max(...points.map(p => p[0])), minY = Math.min(...points.map(p => p[1])), maxY = Math.max(...points.map(p => p[1]));
  return minX <= tile.x + tile.w && maxX >= tile.x && minY <= tile.y + tile.h && maxY >= tile.y;
}
function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> { return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new EditorError('IMAGE_ENCODING_FAILED', '印刷图像编码失败')), 'image/png')); }

async function renderPrintPDF(project: Project, labels: PrintLabel[], side: PrintSide, addFile: (path: string, content: Blob | string | Uint8Array) => Promise<void>, onProgress: (text: string, ratio?: number) => void): Promise<Blob> {
  const settings = getManufacturing(project), layout = project.layout!, orientation = settings.sheetWidth > settings.sheetHeight ? 'landscape' : 'portrait';
  const pdf = new jsPDF({ unit: 'mm', format: [settings.sheetWidth, settings.sheetHeight], orientation, compress: true });
  const pixelsX = Math.ceil(settings.sheetWidth / 25.4 * settings.printDpi), pixelsY = Math.ceil(settings.sheetHeight / 25.4 * settings.printDpi), ppmX = pixelsX / settings.sheetWidth, ppmY = pixelsY / settings.sheetHeight;
  const sideName = side === 'front' ? '正面' : '背面', totalTiles = Math.ceil(pixelsX / TILE_PIXELS) * Math.ceil(pixelsY / TILE_PIXELS), totalSideTiles = totalTiles * layout.sheetCount;
  let completedTiles = 0;
  onProgress(`${sideName}印刷：准备 ${layout.sheetCount} 板`, 0);
  await yieldTask();
  const cache = new ArtworkCache(project, settings), profiles = new Map(project.parts.map(part => [part.id, offsetArtworkProfile(part, settings.bleed)]));
  const parts = new Map(project.parts.map(part => [part.id, part]));
  const canvas = document.createElement('canvas'), preview = document.createElement('canvas');
  try {
    for (let sheet = 0; sheet < layout.sheetCount; sheet++) {
      if (sheet > 0) pdf.addPage([settings.sheetWidth, settings.sheetHeight], orientation);
      const scale = Math.min(1, 1600 / Math.max(pixelsX, pixelsY)); preview.width = Math.max(1, Math.round(pixelsX * scale)); preview.height = Math.max(1, Math.round(pixelsY * scale));
      const previewContext = preview.getContext('2d')!; previewContext.fillStyle = '#ffffff'; previewContext.fillRect(0, 0, preview.width, preview.height);
      const placements = layout.placements.filter(item => item.sheet === sheet); let tileIndex = 0;
      const sheetLabels = labels.filter(label => label.sheet === sheet);
      for (let y = 0; y < pixelsY; y += TILE_PIXELS) for (let x = 0; x < pixelsX; x += TILE_PIXELS) {
        const coreWidth = Math.min(TILE_PIXELS, pixelsX - x), coreHeight = Math.min(TILE_PIXELS, pixelsY - y);
        // Render a common pixel grid, with a guard on every interior boundary.
        // PDF viewers may interpolate an image edge against the page; overlapping
        // the same opaque pixels ensures that edge already has artwork behind it.
        const left = Math.max(0, x - TILE_OVERLAP_PIXELS), top = Math.max(0, y - TILE_OVERLAP_PIXELS);
        const right = Math.min(pixelsX, x + coreWidth + TILE_OVERLAP_PIXELS), bottom = Math.min(pixelsY, y + coreHeight + TILE_OVERLAP_PIXELS);
        canvas.width = right - left; canvas.height = bottom - top;
        const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.setTransform(ppmX, 0, 0, ppmY, -left, -top); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
        const tile = { x: left / ppmX, y: top / ppmY, w: canvas.width / ppmX, h: canvas.height / ppmY };
        for (const placement of placements) {
          const part = parts.get(placement.partId)!; if (!intersectsTile(part, placement, settings, side, tile)) continue;
          const artwork = await cache.get(part, side); ctx.save();
          clipProfile(ctx, part, placement, profiles.get(part.id)!, settings, side);
          ctx.transform(...artworkTransform(part, placement, settings, side, artwork)); ctx.drawImage(artwork.bitmap, 0, 0, artwork.widthMm, artwork.heightMm); ctx.restore();
        }
        drawPrintLabels(ctx, sheetLabels, settings, side);
        drawRegistration(ctx, settings, side);
        pdf.addImage(canvas, 'PNG', tile.x, tile.y, tile.w, tile.h, `${side}-${sheet}-${x}-${y}`, 'FAST');
        // All adjacent rectangles share the *same integer boundary*. Fractional
        // drawImage edges blend separately with white and form pale grid lines.
        // The source crop excludes the PDF overlap while keeping filter guards.
        const previewLeft = Math.round(x / pixelsX * preview.width), previewTop = Math.round(y / pixelsY * preview.height);
        const previewRight = Math.round((x + coreWidth) / pixelsX * preview.width), previewBottom = Math.round((y + coreHeight) / pixelsY * preview.height);
        previewContext.drawImage(canvas, x - left, y - top, coreWidth, coreHeight, previewLeft, previewTop, previewRight - previewLeft, previewBottom - previewTop);
        onProgress(`${sideName}印刷：第 ${sheet + 1}/${layout.sheetCount} 板，图块 ${++tileIndex}/${totalTiles}`, ++completedTiles / totalSideTiles); await yieldTask();
      }
      await addFile(`sheets/${String(sheet + 1).padStart(3, '0')}/print-${side}-preview.png`, await canvasBlob(preview));
      preview.width = preview.height = 1;
    }
    onProgress(`编码${sideName}印刷 PDF`); await yieldTask();
    pdf.setProperties({ title: `${project.name} · ${sideName}生产印刷`, subject: `${settings.sheetWidth} × ${settings.sheetHeight} mm / ${settings.printDpi} dpi / ${settings.duplexFlip}`, creator: 'KaPlugin Editor' });
    return pdf.output('blob');
  } finally { cache.dispose(); canvas.width = canvas.height = preview.width = preview.height = 1; }
}

function memoryDiagnostics(project: Project): Diagnostic[] {
  const settings = getManufacturing(project), result: Diagnostic[] = [];
  for (const part of project.parts) {
    const b = box(part); let bleed = settings.bleed;
    try { bleed = artworkBleed(part, settings); } catch (error) { result.push({ severity: 'error', code: 'INVALID_ARTWORK_PROFILE', message: `${part.code} 无法生成印刷出血：${error instanceof Error ? error.message : String(error)}`, partId: part.id }); continue; }
    const w = Math.max(16, Math.round((b.w + 2 * bleed) / 25.4 * settings.printDpi)), h = Math.max(16, Math.round((b.h + 2 * bleed) / 25.4 * settings.printDpi));
    if (w > 8192 || h > 8192 || w * h > 32_000_000) result.push({ severity: 'error', code: 'PRINT_PART_RASTER_LIMIT', message: `${part.code} 的单件印刷图 ${w}×${h}px 超出当前渲染上限（8192px/边，3200万像素）。请降低印刷dpi或将该零件拆为可独立制作的片件。`, partId: part.id });
  }
  const pixels = Math.ceil(settings.sheetWidth / 25.4 * settings.printDpi) * Math.ceil(settings.sheetHeight / 25.4 * settings.printDpi);
  if (pixels > 200_000_000) result.push({ severity: 'warning', code: 'LARGE_PRINT_SHEET', message: '单板印刷超过2亿像素，将按图块输出PDF，编码与文件体积可能较大。' });
  return result;
}

export async function exportProduction(source: Project, options: ProductionOptions = {}, onProgress: (text: string, ratio?: number) => void = () => {}): Promise<{ blob: Blob; manifest: Record<string, unknown>; diagnostics: Diagnostic[] }> {
  const project=structuredClone(source);
  onProgress('准备生产资源包'); await yieldTask();
  const preflight=await inspectProduction(project,message=>onProgress(message),memoryDiagnostics(project)),diagnostics=preflight.diagnostics;
  if(!preflight.valid)throw new EditorError(preflight.physics&&!preflight.physics.passed?'PHYSICS_FAILED':'PRODUCTION_PREFLIGHT_FAILED','完整生产预检未通过，未生成生产包',{preflight,physics:preflight.physics,diagnostics});
  const physics=preflight.physics!;
  const layout = project.layout!; if (!layout || !Number.isInteger(layout.sheetCount) || layout.sheetCount < 1) throw new EditorError('PRODUCTION_PREFLIGHT_FAILED', '必须先生成有效生产拼板', { diagnostics });
  const settings = getManufacturing(project), zip = new JSZip(), files: { path: string; bytes: number; sha256: string }[] = [];
  const labelPlan = getPrintLabels(project, layout);
  if (labelPlan.diagnostics.some(item => item.severity === 'error')) throw new EditorError('PRODUCTION_PREFLIGHT_FAILED', '零件旁注编号无法安全放置，未生成生产包', { diagnostics: labelPlan.diagnostics });
  const printLabels = {
    enabled: settings.partLabels !== false, units: 'mm', origin: 'top-left', yAxis: 'down', fontSizeMm: settings.labelFontSizeMm,
    placement: 'outside-artwork-and-bleed', textOrientation: 'upright-sheet-horizontal', sides: ['front', 'back'],
    labels: labelPlan.labels.map(label => {
      const center: Vec2 = [label.x + label.w / 2, label.y + label.h / 2];
      const backCenter = duplexPoint(center, settings, 'back');
      return { ...label, front: { centerMm: center, boundsMm: { x: label.x, y: label.y, w: label.w, h: label.h }, leader: label.leader }, back: { centerMm: backCenter, boundsMm: { x: backCenter[0] - label.w / 2, y: backCenter[1] - label.h / 2, w: label.w, h: label.h }, leader: label.leader ? { from: duplexPoint(label.leader.from, settings, 'back'), to: duplexPoint(label.leader.to, settings, 'back') } : undefined } };
    })
  };
  const addFile = async (path: string, content: Blob | string | Uint8Array) => {
    const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content instanceof Blob ? new Uint8Array(await content.arrayBuffer()) : content;
    const hash = await crypto.subtle.digest('SHA-256', bytes as BufferSource); const sha256 = [...new Uint8Array(hash)].map(n => n.toString(16).padStart(2, '0')).join('');
    zip.file(path, bytes); files.push({ path, bytes: bytes.byteLength, sha256 });
  };
  onProgress('准备可重开工程与制造参数');
  await addFile('project.json', JSON.stringify(project, null, 2)); await addFile('project.kaproj', await zipProject(project, onProgress));
  files.push(...await appendBundledMaterialSources(zip,project,onProgress));
  onProgress('准备制造参数与检查记录');
  await addFile('BOM.csv', bom(project));
  await addFile('manufacturing.json', JSON.stringify({ ...settings, layout }, null, 2)); await addFile('diagnostics.json', JSON.stringify(diagnostics, null, 2));
  await addFile('physics-report.json',JSON.stringify(physics,null,2));
  await addFile('production-checks.json',JSON.stringify(preflight,null,2));
  await addFile('print-labels.json', JSON.stringify(printLabels, null, 2));
  onProgress(`生成切割文件 0/${layout.sheetCount}`, 0); await yieldTask();
  for (let sheet = 0; sheet < layout.sheetCount; sheet++) {
    const prefix = `sheets/${String(sheet + 1).padStart(3, '0')}`;
    await addFile(`${prefix}/CUT.svg`, sheetSVG(project, layout, sheet)); await addFile(`${prefix}/CUT.dxf`, sheetDXF(project, layout, sheet));
    onProgress(`生成切割文件 ${sheet + 1}/${layout.sheetCount}`, (sheet + 1) / layout.sheetCount); await yieldTask();
  }
  await addFile('calibration.svg', calibrationSVG(project));
  await addFile('print-front.pdf', await renderPrintPDF(project, labelPlan.labels, 'front', addFile, onProgress));
  await addFile('print-back.pdf', await renderPrintPDF(project, labelPlan.labels, 'back', addFile, onProgress));
  if (options.includeTutorial !== false) {
    const tutorial = await generateTutorial(project, {}, (progress, message) => onProgress(`装配教程 · ${message || '生成中'}`, progress));
    await addFile('tutorial/assembly.html', tutorial.html); await addFile('tutorial/assembly.pdf', tutorial.pdf);
  }
  onProgress('生成生产资源包清单'); await yieldTask();
  const axis = duplexAxis(settings);
  await addFile('README.txt', `${project.name} — 生产文件\n\n板材：${settings.sheetWidth} × ${settings.sheetHeight} mm；${layout.sheetCount} 板；${settings.materialName} ${settings.materialThickness} mm。\n工艺：${settings.process === 'laser' ? `激光；外轮廓外扩、孔向内缩 ${settings.kerf / 2} mm（刀缝 ${settings.kerf} mm）` : '模切；刀缝补偿 0 mm'}。\n\nprint-front.pdf / print-back.pdf：每页一块板材，顺序一一对应。页面为真实板材毫米尺寸，按100%实际大小打印，关闭“适应纸张”。图像分辨率 ${settings.printDpi} dpi，出血 ${settings.bleed} mm，已按出血轮廓裁切；正式印刷没有红色刀线。\n零件编号：${settings.partLabels !== false ? `正反面均在零件外侧留白印制 ${settings.labelFontSizeMm} mm 旁注编号，与说明书及 BOM 使用同一零件代码；不覆盖图案或出血，拥挤位置使用引线` : '已关闭旁注编号'}。print-labels.json 记录每个编号的正反面毫米坐标，文字保持正向；旁注及引线不属于切割线，也不会写入单件贴图。\n背面设置：${settings.duplexFlip === 'long-edge' ? '沿长边' : '沿短边'}翻纸；本板${settings.sheetHeight >= settings.sheetWidth ? '竖向' : '横向'}，背面页面按${axis === 'x' ? '左右' : '上下'}翻面对应实物。文件已处理零件背面观看方向和排版旋转，不要在打印驱动中再次镜像。\n\nsheets/NNN/CUT.svg、CUT.dxf：仅将 CUT 图层用于切割。SVG 的 REGISTRATION 图层是套准标记，不能当刀线。印刷套准位置与SVG一致。DXF为毫米，Y向上；SVG/印刷为左上原点、Y向下。\nprint-*-preview.png：缩略检查图，不能替代正式PDF生产打印。\ncalibration.svg：校准试插条；核对文件内补偿说明后打样。\nproject.kaproj：包含用户导入图片与内置材质依赖清单的可重开工程；重开扫描材质需安装相同材质库版本。project.json：含同一工程与排版的完整数据。\nbuiltin-materials.json：仅收集本工程纸片实际使用的内置扫描材质，记录来源、作者、CC0许可、原图尺寸、SHA-256及纸片正反面引用。materials/polyhaven/：这些材质的原始颜色、预览、法线和粗糙度图及license.txt，可独立提取；法线与粗糙度仅参与三维显示，不改变刀线和厚度。physics-report.json：本次重力模拟的参数、工程版本、全部零件与模块的位移记录。\nBOM.csv、manufacturing.json、diagnostics.json、manifest.json：零件表、参数、检查记录、文件摘要。\n\n首板按100%打印并实测尺寸、套准和试插配合后再复制批量。本导出为RGB印刷文件；承印方若要求CMYK/专色/ICC，应按其印前流程处理。\n`);
  const manifest: Record<string, unknown> = {
    format: 'kaplugin-production', version: 1, createdAt: new Date().toISOString(), projectId: project.id, projectRevision: project.revision,
    units: 'mm', process: settings.process, settings, layout, sheetCount: layout.sheetCount, partCount: project.parts.length,productionChecks:preflight.checks,
    physics:{engine:physics.engine,engineVersion:physics.engineVersion,status:physics.status,settings:physics.settings,rigidBodyCount:physics.rigidBodyCount,gluedAssemblies:physics.assemblies.length,support:physics.support,maxDisplacementMm:physics.maxDisplacementMm,maxDropMm:physics.maxDropMm,maxRotationDeg:physics.maxRotationDeg,report:'physics-report.json'},
    printing: { widthMm: settings.sheetWidth, heightMm: settings.sheetHeight, dpi: settings.printDpi, colorSpace: 'RGB', origin: 'top-left', yAxis: 'down', duplexFlip: settings.duplexFlip, backFlipAxis: axis, backArtworkOrientation: 'physical-negative-Z-outward-view', clipping: 'outer+bleed, holes-bleed', containsCutLines: false, partLabels: { enabled: printLabels.enabled, fontSizeMm: printLabels.fontSizeMm, placement: printLabels.placement, textOrientation: printLabels.textOrientation, count: printLabels.labels.length, report: 'print-labels.json' }, registrationMarks: settings.registrationMarks, registrationPointsMm: settings.registrationMarks ? markPositions(settings) : [], tilePixels: TILE_PIXELS, tileOverlapPixels: TILE_OVERLAP_PIXELS, previewIsProduction: false },
    cutting: { units: 'mm', cutLayer: 'CUT', kerfMm: settings.process === 'laser' ? settings.kerf : 0, profileOffsetMm: settings.process === 'laser' ? settings.kerf / 2 : 0, outerDirection: 'outward', holeDirection: 'inward' },
    diagnostics, files
  };
  zip.file('manifest.json', JSON.stringify(manifest, null, 2)); onProgress('封装生产 ZIP 0%', 0); await yieldTask();
  let previousPercent = -1;
  const blob = await zipBlob(zip, metadata => { const percent = Math.floor(metadata.percent); if (percent !== previousPercent) { previousPercent = percent; onProgress(`封装生产 ZIP ${percent}%`, metadata.percent / 100); } });
  onProgress('封装生产 ZIP 100%', 1);
  return { blob, manifest, diagnostics };
}
