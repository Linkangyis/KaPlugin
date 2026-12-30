import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { jsPDF } from 'jspdf';
import { registry } from '../extensions/registry';
import type { AssemblyStep, Module, Part, Project } from '../core/types';
import { RenderAssembly } from '../render/scene';
import {
  SnapshotRenderer,
  nextRenderTask,
  type SnapshotOptions,
  validateSnapshotSize,
} from '../render/snapshot';
import { bounds2 } from '../render/geometry';
import { composeTextureFace, proceduralCanvas, textureFor } from '../render/textures';
import { needsMaterialComposition } from '../render/material-compositor';
import { containedImageRect, renderTutorialSnapshot } from '../render/tutorial-snapshot';
import { acquireExportRenderer, type ExportRendererLease } from '../render/export-renderer';
import { bakeNormalPrint } from '../render/normal-map-renderer';

function toBlob(canvas: HTMLCanvasElement, mime = 'image/png'): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('图像编码失败'))), mime),
  );
}
function aborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new DOMException('导出已取消', 'AbortError');
  }
}
export async function exportGLB(project: Project): Promise<Blob> {
  const assembly = new RenderAssembly(project, false);
  try {
    await assembly.ready;
    if (assembly.errors.length) {
      throw new Error(assembly.errors.join('；'));
    }
    assembly.root.scale.setScalar(0.001);
    assembly.root.userData = { projectId: project.id, sourceUnits: 'mm', exportUnits: 'm' };
    const result = await new GLTFExporter().parseAsync(assembly.root, {
      binary: true,
      onlyVisible: true,
      maxTextureSize: 2048,
      trs: true,
    });
    if (!(result instanceof ArrayBuffer)) {
      throw new Error('GLB 编码未返回二进制');
    }
    return new Blob([result], { type: 'model/gltf-binary' });
  } finally {
    assembly.dispose();
  }
}
export async function exportPNG(project: Project, options: SnapshotOptions = {}): Promise<Blob> {
  const renderer = new SnapshotRenderer(project);
  let canvas: HTMLCanvasElement | undefined;
  try {
    canvas = await renderer.render(options);
    return await toBlob(canvas);
  } finally {
    if (canvas) {
      canvas.width = canvas.height = 1;
    }
    renderer.dispose();
  }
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

export interface TutorialOptions {
  title?: string;
  dpi?: number;
  signal?: AbortSignal;
  includeModules?: boolean;
}
interface TutorialPage {
  canvas: HTMLCanvasElement;
  title: string;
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
function page(title: string, project: Project, number: number, dpi: number): TutorialPage {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round((297 / 25.4) * dpi);
  canvas.height = Math.round((420 / 25.4) * dpi);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(canvas.width / 1782, canvas.height / 2520);
  ctx.fillStyle = '#f7f6f1';
  ctx.fillRect(0, 0, 1782, 2520);
  ctx.fillStyle = '#4f5a47';
  ctx.font = '600 18px "Microsoft YaHei",sans-serif';
  ctx.fillText('K A P L U G I N  /  P A P E R  P R O D U C T', 96, 96);
  ctx.font = '600 46px "Microsoft YaHei",sans-serif';
  ctx.fillStyle = '#29382e';
  ctx.fillText(title, 96, 172, 1320);
  ctx.fillStyle = '#657061';
  ctx.font = '20px "Microsoft YaHei",sans-serif';
  ctx.fillText(project.name, 96, 216, 1450);
  ctx.strokeStyle = '#8a927f';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(96, 244);
  ctx.lineTo(1686, 244);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(96, 2404);
  ctx.lineTo(1686, 2404);
  ctx.stroke();
  ctx.fillStyle = '#687160';
  ctx.font = '18px "Microsoft YaHei",sans-serif';
  ctx.fillText(`${project.parts.length} 件 / ${project.modules.length} 模块 / 毫米 mm`, 96, 2444);
  ctx.textAlign = 'right';
  ctx.fillText(`装配图解 · ${String(number).padStart(2, '0')}`, 1686, 2444);
  ctx.textAlign = 'left';
  return { canvas, title };
}
function context(page: TutorialPage) {
  return page.canvas.getContext('2d')!;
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
  const scale = Math.min((width - 12) / Math.max(1, b.width), (height - 42) / Math.max(1, b.height));
  ctx.save();
  ctx.translate(
    x + width / 2 - (b.x + b.width / 2) * scale,
    y + (height - 32) / 2 + (b.y + b.height / 2) * scale,
  );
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
  ctx.font = '18px "Microsoft YaHei",sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(part.code || part.name, x + width / 2, y + height - 8, width - 8);
  ctx.textAlign = 'left';
}

export async function generateTutorial(
  project: Project,
  options: TutorialOptions = {},
  onProgress: (progress: number, message?: string) => void = () => {},
): Promise<{ html: string; pdf: Blob; images: Record<string, string> }> {
  // Production includes hidden editing layers too. A private copy keeps the guide and BOM in agreement.
  project = { ...project, parts: project.parts.map((part) => ({ ...part, visible: true })) };
  const dpi = options.dpi ?? 150;
  if (!Number.isFinite(dpi) || dpi < 72 || dpi > 240) {
    throw new Error('教程分辨率须为72–240dpi');
  }
  aborted(options.signal);
  for (const { item, ext } of registry.entries('tutorial')) {
    if (item.type !== 'template') {
      continue;
    }
    const template = await registry.run(
      ext,
      item.command!,
      { steps: project.steps },
      { project, readonly: true, signal: options.signal },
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
  const renderer = new SnapshotRenderer(renderProject);
  const images: Record<string, string> = {};
  const pages: TutorialPage[] = [];
  const rows: ModuleRow[] = [];
  for (const module of groups) {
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
  const snapshot = async (key: string, settings: SnapshotOptions, description: string) => {
    aborted(options.signal);
    const canvas = await renderer.render(settings);
    images[key] = canvas.toDataURL('image/png');
    canvas.width = canvas.height = 1;
    onProgress((++completed / Math.max(1, total)) * 0.7, description);
    await nextRenderTask();
  };
  const assemblySnapshot = async (
    key: string,
    ids: string[],
    settings: {
      width: number;
      height: number;
      stepId?: string;
      camera?: import('../core/types').CameraPreset;
    },
    description: string,
  ) => {
    aborted(options.signal);
    const canvas = await renderTutorialSnapshot(project, renderer, ids, settings);
    images[key] = canvas.toDataURL('image/png');
    canvas.width = canvas.height = 1;
    onProgress((++completed / Math.max(1, total)) * 0.7, description);
    await nextRenderTask();
  };
  try {
    onProgress(0, '准备教程场景');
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
    const cover = page(options.title || '从平面，到完整产品', project, pages.length + 1, dpi);
    pages.push(cover);
    const c = context(cover);
    await drawImage(c, images['overview:front'], 96, 290, 1590, 1080);
    await drawImage(c, images['overview:back'], 96, 1440, 850, 610);
    wrapped(c, '完成效果 / 正面与背面', 96, 1404, 1400, 26, 2, '#34442f');
    wrapped(c, '拼装前准备', 1010, 1490, 580, 34, 2, '#34442f');
    wrapped(
      c,
      `零件总数：${project.parts.length}\n模块：${project.modules.length}\n步骤：${steps.length}\n默认卡纸厚度：${project.settings.defaultThickness} mm\n默认配合间隙：${project.settings.clearance} mm\n\n红色虚线与箭头表示安装方向。\n深色编号与零件表对应。\n灰色结构表示前面步骤已装好的部分。`,
      1010,
      1550,
      620,
      26,
      20,
    );
    wrapped(
      c,
      project.steps.length
        ? '先核对零件和正反面，再按步骤试装。印刷和加工请使用独立生产文件中的尺寸、工艺与补偿设置。'
        : '此工程尚未编写装配步骤；本教程按模块顺序生成默认安装示意。请在编辑器中调整安装方向、距离和说明后发布。',
      96,
      2190,
      1590,
      28,
      4,
    );
    if (options.includeModules !== false) {
      for (const entries of split(rows, 3)) {
        aborted(options.signal);
        const sheet = page('零件与模块图解', project, pages.length + 1, dpi);
        pages.push(sheet);
        const ctx = context(sheet);
        for (let row = 0; row < entries.length; row++) {
          const item = entries[row];
          const y = 300 + row * 690;
          ctx.fillStyle = '#e8eadf';
          ctx.fillRect(96, y, 1590, 48);
          wrapped(
            ctx,
            `${item.module.name}${item.total > 1 ? `  ${item.index}/${item.total}` : ''}`,
            116,
            y + 33,
            1450,
            26,
            1,
            '#34442f',
          );
          wrapped(ctx, item.module.notes || '核对正反面，按连接位置组装。', 106, y + 86, 420, 22, 3);
          item.partIds.forEach((id, i) => {
            const part = project.parts.find((p) => p.id === id)!;
            flatMini(ctx, part, 106 + (i % 3) * 144, y + 190 + Math.floor(i / 3) * 139, 134, 134);
          });
          await drawImage(ctx, images[item.imageKey], 580, y + 66, 1100, 570);
          ctx.strokeStyle = '#d5d8cd';
          ctx.beginPath();
          ctx.moveTo(96, y + 664);
          ctx.lineTo(1686, y + 664);
          ctx.stroke();
        }
      }
    }
    for (const entries of split(steps, 4)) {
      aborted(options.signal);
      const sheet = page('一步一步，完成装配', project, pages.length + 1, dpi);
      pages.push(sheet);
      const ctx = context(sheet);
      wrapped(ctx, '灰色为已完成结构，实色为本步零件。沿红色箭头对齐装入。', 96, 300, 1590, 24, 2);
      for (let cell = 0; cell < entries.length; cell++) {
        const step = entries[cell];
        const index = steps.indexOf(step);
        const x = 96 + (cell % 2) * 820;
        const y = 355 + Math.floor(cell / 2) * 990;
        ctx.fillStyle = '#e8eadf';
        ctx.fillRect(x, y, 770, 70);
        wrapped(
          ctx,
          `${String(index + 1).padStart(2, '0')}  ${step.name}`,
          x + 18,
          y + 47,
          730,
          30,
          1,
          '#34442f',
        );
        await drawImage(ctx, images[`step:${step.id}`], x, y + 80, 770, 590);
        wrapped(
          ctx,
          step.partIds.map((id) => project.parts.find((p) => p.id === id)?.code || id).join(' · '),
          x + 14,
          y + 714,
          740,
          23,
          3,
          '#405039',
        );
        wrapped(ctx, step.notes || '对齐连接位置，轻压到位后检查配合。', x + 14, y + 826, 740, 24, 4);
      }
    }
    // Full notes and all part codes remain available even when a compact card uses ellipses.
    const notes = [
      ...groups
        .filter((m) => m.notes.length > 110)
        .map((m) => ({ title: `模块 / ${m.name}`, body: m.notes })),
      ...steps
        .filter((s) => s.notes.length > 150 || s.partIds.length > 20)
        .map((s) => ({
          title: `步骤 / ${s.name}`,
          body: `${s.notes}\n零件：${s.partIds.map((id) => project.parts.find((p) => p.id === id)?.code || id).join(' · ')}`,
        })),
    ];
    if (notes.length) {
      let sheet = page('装配说明补充', project, pages.length + 1, dpi);
      pages.push(sheet);
      let ctx = context(sheet);
      let y = 320;
      for (const note of notes) {
        const chunks = split(Array.from(note.body), 850).map((chars) => chars.join(''));
        for (let index = 0; index < chunks.length; index++) {
          if (y > 1750) {
            sheet = page('装配说明补充', project, pages.length + 1, dpi);
            pages.push(sheet);
            ctx = context(sheet);
            y = 320;
          }
          wrapped(ctx, note.title + (index ? '（续）' : ''), 96, y, 1590, 30, 2, '#34442f');
          y += 60;
          y += wrapped(ctx, chunks[index], 96, y, 1590, 27) + 65;
        }
      }
    }
    for (const { item, ext } of registry.entries('tutorial')) {
      if (item.type !== 'page') {
        continue;
      }
      const supplements = await registry.run(
        ext,
        item.command!,
        { steps: project.steps },
        { project, readonly: true, signal: options.signal },
      );
      if (!Array.isArray(supplements)) {
        throw new Error(ext.id + ' 教程扩展需返回页面数组');
      }
      for (const spec of supplements) {
        const sheet = page(String(spec.title || item.title || '补充说明'), project, pages.length + 1, dpi);
        pages.push(sheet);
        const ctx = context(sheet);
        let y = 325;
        for (const row of spec.lines || []) {
          if (y > 2280) {
            throw new Error(ext.id + ' 补充说明超过页面范围，请拆分页');
          }
          y += wrapped(ctx, String(row), 96, y, 1590, 28) + 45;
        }
      }
    }
    const pdf = new jsPDF({ unit: 'mm', format: 'a3', orientation: 'portrait', compress: true });
    const htmlPages: string[] = [];
    for (let i = 0; i < pages.length; i++) {
      aborted(options.signal);
      const entry = pages[i];
      const png = entry.canvas.toDataURL('image/png');
      if (i > 0) {
        pdf.addPage('a3', 'portrait');
      }
      pdf.addImage(entry.canvas, 'PNG', 0, 0, 297, 420, `sheet-${i}`, 'FAST');
      htmlPages.push(
        `<section class="tutorial-sheet"><img src="${png}" alt="${escape(entry.title)} · 第${i + 1}页"></section>`,
      );
      entry.canvas.width = entry.canvas.height = 1;
      onProgress(0.7 + (0.3 * (i + 1)) / pages.length, `教程排版 ${i + 1}/${pages.length}`);
      await nextRenderTask();
    }
    pdf.setProperties({
      title: options.title || `${project.name} · 装配教程`,
      subject: 'A3竖版装配图解',
      creator: 'KaPlugin Editor',
    });
    const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(project.name)} · 装配教程</title><style>@page{size:A3 portrait;margin:0}*{box-sizing:border-box}body{margin:0;background:#deded8}.tutorial-sheet{width:297mm;height:420mm;margin:14px auto;background:white;break-after:page;page-break-after:always}.tutorial-sheet:last-child{break-after:auto;page-break-after:auto}.tutorial-sheet img{display:block;width:100%;height:100%}@media print{body{background:white}.tutorial-sheet{margin:0}}@media screen and (max-width:1123px){.tutorial-sheet{width:100%;height:auto;aspect-ratio:297/420}}</style></head><body>${htmlPages.join('')}</body></html>`;
    return { html, pdf: pdf.output('blob'), images };
  } finally {
    renderer.dispose();
    for (const entry of pages) {
      entry.canvas.width = entry.canvas.height = 1;
    }
  }
}
