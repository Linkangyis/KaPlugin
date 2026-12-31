import { jsPDF } from 'jspdf';
import {
  EditorError,
  type AssemblyStep,
  type Module,
  type Project,
  type Part,
  type CameraPreset,
} from '../core/types';
import { registry } from '../extensions/registry';
import type { TutorialSettings, TutorialValue } from '../core/tutorial-settings';
import { bounds2 } from '../render/geometry';
import {
  SnapshotRenderer,
  nextRenderTask,
  validateSnapshotSize,
  type SnapshotOptions,
} from '../render/snapshot';
import { containedImageRect, renderTutorialSnapshot } from '../render/tutorial-snapshot';
import { planTutorialContext } from '../render/tutorial-context';
import { renderClippedTexture } from './print-canvas';
import { drawDefault, appendTutorialPages } from './tutorial-default';

export interface TutorialOptions {
  title?: string;
  dpi?: number;
  signal?: AbortSignal;
  includeModules?: boolean;
  /** Explicit overrides are preview-only drafts or one-off exports, never changes to the project. */
  tutorial?: TutorialSettings;
  preview?: boolean;
  previewPage?: number;
  destination?: 'preview' | 'standalone' | 'production';
}
interface ModuleRow {
  module: Module;
  partIds: string[];
  index: number;
  total: number;
  imageKey: string;
}
const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
function split<T>(items: T[], length: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / length) }, (_, i) =>
    items.slice(i * length, (i + 1) * length),
  );
}
function wrapped(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  width: number,
  font = 24,
  lines = Infinity,
  color = '#5a6355',
): number {
  ctx.font = `${font}px "Segoe UI","Microsoft YaHei",sans-serif`;
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  let line = '';
  let count = 0;
  for (const ch of text) {
    if (ch === '\n' || ctx.measureText(line + ch).width > width) {
      if (count + 1 >= lines) {
        ctx.fillText(`${line.replace(/.{0,2}$/, '')}…`, x, y + count * font * 1.45, width);
        return (count + 1) * font * 1.45;
      }
      ctx.fillText(line, x, y + count++ * font * 1.45);
      line = ch === '\n' ? '' : ch;
    } else {
      line += ch;
    }
  }
  if (line) {
    ctx.fillText(line, x, y + count++ * font * 1.45);
  }
  return count * font * 1.45;
}
async function drawImage(
  ctx: CanvasRenderingContext2D,
  url: string,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('教程图像无法读取'));
    image.src = url;
  });
  const rect = containedImageRect(image.naturalWidth, image.naturalHeight, x, y, width, height);
  ctx.drawImage(image, rect.x, rect.y, rect.width, rect.height);
}
function flatMini(
  ctx: CanvasRenderingContext2D,
  part: Part,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  const b = bounds2(part);
  if (width <= 0 || height <= 0) {
    throw new Error('零件示意框需要正宽高');
  }
  const label = Math.min(18, height * 0.22, width * 0.26);
  const inset = Math.min(6, width * 0.07, height * 0.07);
  const picture = height - label * 1.7;
  const scale = Math.min(
    (width - 2 * inset) / Math.max(1, b.width),
    (picture - 2 * inset) / Math.max(1, b.height),
  );
  ctx.save();
  ctx.translate(x + width / 2 - (b.x + b.width / 2) * scale, y + picture / 2 + (b.y + b.height / 2) * scale);
  ctx.scale(scale, -scale);
  ctx.beginPath();
  for (const poly of [part.outline, ...part.holes]) {
    poly.forEach((p, i) => (i === 0 ? ctx.moveTo(...p) : ctx.lineTo(...p)));
    ctx.closePath();
  }
  ctx.fillStyle = '#c7b48f';
  ctx.fill('evenodd');
  ctx.lineWidth = 1 / scale;
  ctx.strokeStyle = '#756648';
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = '#4c594a';
  ctx.font = label + 'px "Microsoft YaHei",sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(part.code || part.name, x + width / 2, y + height - label * 0.4, width - inset * 2);
  ctx.textAlign = 'left';
}

type Frame = { width: number; height: number; stepId?: string; camera?: CameraPreset };
type Progress = (ratio: number, message?: string) => void;
export interface TutorialBook {
  paperId: string;
  paper: Readonly<import('../core/tutorial-settings').TutorialPaper>;
  project: Project;
  title: string;
  templateId: string;
  parameters: Record<string, TutorialValue>;
  dpi: number;
  width: number;
  height: number;
  widthMm: number;
  heightMm: number;
  readonly pageNumber: number;
  includeModules: boolean;
  steps: AssemblyStep[];
  rows: ModuleRow[];
  groups: Module[];
  images: Record<string, string>;
  signal: AbortSignal;
  newPage(title: string): CanvasRenderingContext2D;
  linkToPage: (target: number, label: string, x: number, y: number, width: number, height: number) => void;
  drawImage: typeof drawImage;
  drawPart: typeof flatMini;
  wrapText: typeof wrapped;
  snapshot(options: SnapshotOptions): Promise<string>;
  assembly(partIds: string[], options: Frame): Promise<string>;
  connectionPlan(partIds: string[], stepId?: string): ReturnType<typeof planTutorialContext>;
  artwork(partId: string, side?: 'front' | 'back', maxPixels?: number): Promise<string>;
  progress: Progress;
}
export interface TutorialMetadata {
  paperId: string;
  templateId: string;
  title: string;
  provider: string;
  version?: string;
  pageCount: number;
  widthMm: number;
  heightMm: number;
  dpi: number;
  parameters: Record<string, TutorialValue>;
}
export interface TutorialResult {
  html: string;
  pdf: Blob;
  images: Record<string, string>;
  metadata: TutorialMetadata;
  previewImage?: string;
}
function png(canvas: HTMLCanvasElement) {
  try {
    const value = canvas.toDataURL('image/png');
    if (!value.startsWith('data:image/png;base64,')) {
      throw new Error('无法编码说明书图像');
    }
    return value;
  } finally {
    canvas.width = canvas.height = 1;
  }
}
export async function generateTutorial(
  source: Project,
  options: TutorialOptions = {},
  onProgress: Progress = () => {},
): Promise<TutorialResult> {
  const config = options.tutorial ?? source.settings.tutorial;
  const signal = options.signal ?? new AbortController().signal;
  const event = {
    projectId: source.id,
    revision: source.revision,
    templateId: config?.templateId ?? 'builtin',
    destination: options.destination ?? (options.preview ? 'preview' : 'standalone'),
  };
  registry.leases++;
  try {
    signal.throwIfAborted();
    const selected = registry.resolveTutorial(config);
    const { id: paperId, widthMm, heightMm } = selected.paper;
    Object.assign(event, { paperId, widthMm, heightMm });
    // Keep extensions and render helpers on the captured revision, including for background exports.
    const project = structuredClone(source);
    if (config) {
      project.settings.tutorial = structuredClone(config);
    }
    for (const part of project.parts) {
      part.visible = true;
    }
    if (selected.info.kind === 'renderer' && selected.entry) {
      await selected.entry.ext.start();
    }
    signal.throwIfAborted();
    await registry.emit('onWillRenderTutorial', { ...event }, project, undefined, signal);
    const result = await compose(project, selected, options, signal, onProgress, async (titles) => {
      if (registry.observes('onDidRenderTutorialPage')) {
        for (const [i, title] of titles.entries()) {
          signal.throwIfAborted();
          await registry.emit(
            'onDidRenderTutorialPage',
            { ...event, title, pageNumber: i + 1, pageCount: titles.length },
            project,
            undefined,
            signal,
          );
        }
      }
    });
    signal.throwIfAborted();
    await registry.emit(
      'onDidRenderTutorial',
      { ...event, ...structuredClone(result.metadata) },
      project,
      undefined,
      signal,
    );
    signal.throwIfAborted();
    return result;
  } catch (cause) {
    if (registry.observes('onDidFailTutorial')) {
      await registry.emit(
        'onDidFailTutorial',
        {
          ...event,
          message: cause instanceof Error ? cause.message : String(cause),
          cancelled: signal.aborted,
        },
        structuredClone(source),
      );
    }
    throw cause;
  } finally {
    registry.leases--;
  }
}
async function compose(
  project: Project,
  selected: ReturnType<typeof registry.resolveTutorial>,
  options: TutorialOptions,
  signal: AbortSignal,
  onProgress: Progress,
  notifyPages: (titles: string[]) => Promise<void>,
): Promise<TutorialResult> {
  const { entry, info, parameters } = selected;
  const requested = options.dpi ?? 150;
  if (!Number.isFinite(requested) || requested < 72 || requested > 240) {
    throw new EditorError('INVALID_ARGUMENT', '教程分辨率须为72–240dpi');
  }
  const { widthMm, heightMm } = selected.paper;
  const width = widthMm * 6;
  const height = heightMm * 6;
  // Only the inline MCP thumbnail has a transport budget. It uses the full layout coordinates.
  const dpi =
    options.previewPage === undefined
      ? requested
      : Math.min(
          requested,
          (4096 * 25.4) / Math.max(widthMm, heightMm),
          25.4 * Math.sqrt(2800000 / (widthMm * heightMm)),
        );
  const pixelsX = Math.round((widthMm / 25.4) * dpi);
  const pixelsY = Math.round((heightMm / 25.4) * dpi);
  if (!Number.isSafeInteger(pixelsX) || !Number.isSafeInteger(pixelsY) || Math.min(pixelsX, pixelsY) < 1) {
    throw new EditorError(
      'INVALID_TUTORIAL_PAPER',
      '此纸张在当前分辨率下无法生成有效像素，请核对毫米宽高和 DPI。',
    );
  }
  if (Math.max(pixelsX, pixelsY) > 32767 || pixelsX * pixelsY > 268435456) {
    throw new EditorError(
      'INVALID_TUTORIAL_PAPER',
      '页面超过画布可用尺寸，请降低说明书 DPI 或调整纸张宽高。',
    );
  }
  let lastProgress = 0;
  const progress: Progress = (ratio, msg) => {
    signal.throwIfAborted();
    if (!Number.isFinite(ratio)) {
      throw new Error('说明书进度无效');
    }
    lastProgress = Math.max(lastProgress, Math.min(1, ratio));
    onProgress(lastProgress, msg);
  };
  if (entry && info.kind === 'annotations') {
    const { ext, item } = entry;
    const template = await registry.run(
      ext,
      item.command!,
      { steps: project.steps },
      { project, readonly: true, signal },
    );
    if (!template || typeof template !== 'object') {
      throw new Error('教程模板需返回标题或步骤标注');
    }
    if (typeof template.title === 'string' && !options.title) {
      options = { ...options, title: template.title };
    }
    project = {
      ...project,
      steps: project.steps.map((step) => {
        const note = template.annotations?.[step.id];
        return typeof note === 'string'
          ? { ...step, notes: [step.notes, note].filter(Boolean).join(' · ') }
          : step;
      }),
    };
  }
  const groups: Module[] = project.modules
    .map((m) => ({ ...m, partIds: project.parts.filter((p) => p.moduleId === m.id).map((p) => p.id) }))
    .filter((m) => m.partIds.length);
  const unassigned = project.parts.filter((p) => !p.moduleId || !groups.some((m) => m.id === p.moduleId));
  if (unassigned.length) {
    groups.push({
      id: '__unassigned',
      name: '独立零件',
      color: '#c2ad87',
      notes: '此组包含尚未归入模块的零件。',
      partIds: unassigned.map((p) => p.id),
    });
  }
  const steps: AssemblyStep[] = project.steps.length
    ? project.steps
    : groups.map((module, i) => ({
        id: `tutorial-${module.id}`,
        name: module.name,
        partIds: module.partIds,
        direction: [0, 1, 0],
        distance: 40,
        duration: 2,
        notes: module.notes || '按零件编号和连接关系试装。',
        cameraId: null,
      }));
  const renderProject = { ...project, steps };
  const images: Record<string, string> = Object.create(null);
  const rows: ModuleRow[] = [];
  for (const module of options.includeModules === false ? [] : groups) {
    const chunks = split(module.partIds, 9);
    chunks.forEach((partIds, i) =>
      rows.push({
        module,
        partIds,
        index: i + 1,
        total: chunks.length,
        imageKey: `module:${module.id}${i ? ':' + (i + 1) : ''}`,
      }),
    );
  }
  const total = 2 + rows.length + steps.length;
  let completed = 0;

  let renderer: SnapshotRenderer | undefined;
  let live = true;
  const active = () => {
    signal.throwIfAborted();
    if (!live) {
      throw new Error('说明书绘制上下文已关闭');
    }
  };
  // Share a single snapshot renderer. Flat artwork needs the same offscreen GPU,
  // so release the 3D lease first. Serialize plugin calls even under Promise.all.
  let tail = Promise.resolve();
  const enqueue = (fn: () => Promise<HTMLCanvasElement>) => {
    active();
    const step = tail.then(async () => {
      active();
      const url = png(await fn());
      active();
      return url;
    });
    tail = step.then(
      () => {},
      () => {},
    );
    return step;
  };
  function scene() {
    return (renderer ??= new SnapshotRenderer(renderProject));
  }
  function releaseScene() {
    renderer?.dispose();
    renderer = undefined;
  }
  const view = (o: SnapshotOptions) => enqueue(() => scene().render(o));
  const detail = (ids: string[], o: Frame) =>
    enqueue(() => {
      validateSnapshotSize(o.width, o.height);
      return renderTutorialSnapshot(project, scene(), ids, o);
    });
  const artwork = (id: string, side: 'front' | 'back' = 'front', maxPixels = 640) =>
    enqueue(async () => {
      const part = project.parts.find((p) => p.id === id);
      if (!part) {
        throw new Error('说明书零件不存在 ' + id);
      }
      releaseScene();
      return renderClippedTexture(project, part, side, maxPixels);
    });
  const put = async (key: string, url: string, description: string) => {
    images[key] = url;
    progress((++completed / total) * 0.68, description);
    await nextRenderTask();
  };
  const snapshot = async (key: string, o: SnapshotOptions, label: string) => put(key, await view(o), label);
  const assemblySnapshot = async (key: string, ids: string[], o: Frame, label: string) =>
    put(key, await detail(ids, o), label);
  const previewOnly = options.preview === true || options.previewPage !== undefined;
  // PDF page boxes are limited to 14,400 units. A PDF 1.6 UserUnit preserves mm on long rolls.
  const userUnit = Math.max(1, Math.ceil(Math.max(widthMm, heightMm) / 5080));
  const format: [number, number] = [widthMm / userUnit, heightMm / userUnit];
  const orientation = widthMm > heightMm ? 'landscape' : 'portrait';
  const pdf = previewOnly
    ? undefined
    : new jsPDF({
        unit: 'mm',
        format,
        orientation,
        userUnit,
        compress: true,
      });
  if (pdf && userUnit > 1) {
    (pdf as unknown as { __private__: { setPdfVersion(version: string): void } }).__private__.setPdfVersion(
      '1.6',
    );
  }
  const htmlPages: string[] = [];
  const titles: string[] = [];
  const links: { page: number; target: number; label: string; x: number; y: number; w: number; h: number }[] =
    [];
  const linkToPage: TutorialBook['linkToPage'] = (target, label, x, y, w, h) => {
    active();
    if (
      !current ||
      !Number.isSafeInteger(target) ||
      target < 1 ||
      typeof label !== 'string' ||
      !label.trim() ||
      ![x, y, w, h].every(Number.isFinite) ||
      Math.min(x, y) < 0 ||
      Math.min(w, h) <= 0 ||
      x + w > width ||
      y + h > height
    ) {
      throw new Error('说明书页内链接无效');
    }
    links.push({ page: pageCount, target, label, x, y, w, h });
  };
  let pageCount = 0;
  let previewImage: string | undefined;
  let current: { title: string; canvas: HTMLCanvasElement } | undefined;
  function finishPage() {
    if (!current) {
      return;
    }
    const { canvas, title } = current;
    current = undefined;
    try {
      active();
      if (canvas.width !== pixelsX || canvas.height !== pixelsY) {
        throw new Error('模板改变了画布尺寸，请按 book.width 和 book.height 排版。');
      }
      if (options.previewPage !== undefined && options.previewPage !== pageCount) {
        return;
      }
      const image = png(canvas);
      if (options.previewPage !== undefined) {
        previewImage = image;
      }
      if (pdf) {
        if (pageCount > 1) {
          pdf.addPage(format, orientation);
        }
        pdf.addImage(image, 'PNG', 0, 0, format[0], format[1], 'sheet-' + pageCount, 'FAST');
      }
      const anchors = links
        .filter((v) => v.page === pageCount)
        .map(
          (l) =>
            `<a href="#sheet-${l.target}" aria-label="${escape(l.label)}" title="${escape(l.label)}" style="left:${(l.x / width) * 100}%;top:${(l.y / height) * 100}%;width:${(l.w / width) * 100}%;height:${(l.h / height) * 100}%"></a>`,
        )
        .join('');
      htmlPages.push(
        `<section class="tutorial-sheet"><span id="sheet-${pageCount}"></span>${anchors}<img src="${image}" alt="${escape(title)} · 第${pageCount}页"></section>`,
      );
    } finally {
      canvas.width = canvas.height = 1;
    }
  }
  function newPage(title: string) {
    active();
    finishPage();
    if (typeof title !== 'string' || !title.trim()) {
      throw new Error('说明书页面需要标题');
    }
    const canvas = document.createElement('canvas');
    canvas.width = pixelsX;
    canvas.height = pixelsY;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('无法创建说明书页面');
    }
    ctx.scale(canvas.width / width, canvas.height / height);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    current = { canvas, title };
    titles.push(title);
    pageCount++;
    progress(lastProgress, '正在绘制第 ' + pageCount + ' 页 · ' + title);
    return ctx;
  }
  try {
    progress(0, '准备教程场景');
    await snapshot('overview:front', { width: 1300, height: 900, labels: false }, '完成图');
    await snapshot(
      'overview:back',
      {
        width: 1300,
        height: 900,
        labels: false,
        camera: {
          id: 'back',
          name: '背面',
          position: [-500, 320, -650],
          target: [0, 0, 0],
          projection: 'orthographic',
          zoom: 1,
        },
      },
      '背面图',
    );
    for (const item of rows) {
      await assemblySnapshot(
        item.imageKey,
        item.partIds,
        { width: 1100, height: 570 },
        `模块：${item.module.name} ${item.index}/${item.total}`,
      );
    }
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      const camera = project.cameras.find((c) => c.id === step.cameraId);
      await assemblySnapshot(
        `step:${step.id}`,
        step.partIds,
        { width: 1155, height: 885, stepId: step.id, camera },
        `步骤：${step.name}`,
      );
    }
    releaseScene();
    progress(0.7, '使用说明书模板 · ' + info.title);
    const book: TutorialBook = {
      paperId: selected.paper.id,
      paper: Object.freeze({ ...selected.paper }),
      project,
      steps,
      rows,
      groups,
      images,
      signal,
      dpi,
      title: options.title ?? '',
      width,
      height,
      widthMm,
      heightMm,
      includeModules: options.includeModules !== false,
      parameters: { ...parameters },
      templateId: info.id,
      get pageNumber() {
        return pageCount;
      },
      newPage,
      linkToPage,
      drawImage: async (ctx, key, x, y, w, h) => {
        active();
        const url = images[key] ?? key;
        if (!url.startsWith('data:image/')) {
          throw new Error('说明书图像不存在 ' + key.slice(0, 100));
        }
        await drawImage(ctx, url, x, y, w, h);
        active();
      },
      wrapText: wrapped,
      drawPart: flatMini,
      snapshot: view,
      assembly: detail,
      artwork,
      connectionPlan: (ids, stepId) => planTutorialContext(project, ids, stepId),
      progress: (value, message) => progress(0.7 + Math.min(1, value) * 0.27, message),
    };
    if (entry && info.kind === 'renderer') {
      try {
        await registry.provide(entry.ext, 'tutorialTemplates', entry.item, book, {
          project,
          signal,
          readonly: true,
        });
      } catch (e) {
        signal.throwIfAborted();
        throw new EditorError(
          'TUTORIAL_RENDER_FAILED',
          '说明书模板「' + info.title + '」绘制失败，' + (e instanceof Error ? e.message : String(e)),
          { templateId: info.id },
        );
      }
    } else {
      await drawDefault(book);
    }
    active();
    if (!pageCount) {
      throw new EditorError('TUTORIAL_EMPTY', '说明书模板未绘制任何页面。', { templateId: info.id });
    }
    finishPage();
    await appendTutorialPages(book);
    finishPage();
    await tail;
    releaseScene();
    for (const l of links) {
      if (l.target > pageCount) {
        throw new EditorError('INVALID_TUTORIAL_LINK', '说明书链接超出总页数', {
          page: l.page,
          target: l.target,
          pageCount,
        });
      }
      if (pdf) {
        pdf.setPage(l.page);
        const units = 6 * userUnit;
        pdf.link(l.x / units, l.y / units, l.w / units, l.h / units, { pageNumber: l.target });
      }
    }
    await notifyPages(titles);
    if (options.previewPage !== undefined && !previewImage) {
      throw new EditorError('INVALID_ARGUMENT', '说明书页码超出范围', { pageCount });
    }
    const metadata: TutorialMetadata = {
      paperId: selected.paper.id,
      templateId: info.id,
      title: info.title,
      provider: info.provider,
      version: info.version,
      parameters,
      pageCount,
      widthMm,
      heightMm,
      dpi,
    };
    pdf?.setProperties({
      title: options.title || project.name + ' · 装配教程',
      subject: widthMm + ' × ' + heightMm + ' mm 装配图解',
      creator: 'KaPlugin Editor',
    });
    const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="kap-paper" content="${escape(selected.paper.id)}"><meta name="kap-template" content="${escape(info.id)}"><title>${escape(project.name)} · 装配教程</title><style>@page{size:${widthMm}mm ${heightMm}mm;margin:0}*{box-sizing:border-box}body{margin:0;background:#deded8}.tutorial-sheet{position:relative;width:${widthMm}mm;height:${heightMm}mm;margin:14px auto;background:white;break-after:page;page-break-after:always}.tutorial-sheet:last-child{break-after:auto;page-break-after:auto}.tutorial-sheet img{display:block;width:100%;height:100%}.tutorial-sheet span{position:absolute;top:0}.tutorial-sheet a{position:absolute;display:block}.tutorial-sheet a:focus-visible,.tutorial-sheet a:hover{outline:2px solid #228bb8}@media print{body{background:white}.tutorial-sheet{margin:0}}@media screen and (max-width:${Math.ceil((widthMm * 96) / 25.4)}px){.tutorial-sheet{width:100%;height:auto;aspect-ratio:${widthMm}/${heightMm}}}</style></head><body>${htmlPages.join('')}</body></html>`;
    const blob = pdf?.output('blob') ?? new Blob();
    progress(1, '说明书完成 · ' + pageCount + ' 页');
    return { html, pdf: blob, images, metadata, previewImage };
  } finally {
    live = false;
    await tail;
    releaseScene();
    if (current) {
      current.canvas.width = current.canvas.height = 1;
    }
  }
}
