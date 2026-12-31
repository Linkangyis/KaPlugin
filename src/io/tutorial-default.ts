import type { TutorialBook } from './tutorial';
import { registry } from '../extensions/registry';
type Pen = CanvasRenderingContext2D;
type Box = { x: number; y: number; w: number; h: number };
const ink = '#34442f';
const base = '#f7f6f1';
const tint = '#e8eadf';
const font = '"Segoe UI","Microsoft YaHei",sans-serif';
function split<T>(items: T[], count: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / count) }, (_, i) =>
    items.slice(i * count, (i + 1) * count),
  );
}

function layout(book: TutorialBook) {
  const { width: w, height: h } = book;
  const margin = Math.min(96, w * 0.055, h * 0.055);
  const large = Math.min(w, h) > 1500;
  const top = Math.min(280, h * 0.16, margin + 175);
  const bottom = h - margin - 50;
  const width = w - 2 * margin;
  const height = bottom - top;
  return { w, h, margin, large, top, bottom, width, height };
}

function text(
  c: Pen,
  value: string,
  x: number,
  y: number,
  size: number,
  max: number,
  color = ink,
  weight = 500,
) {
  c.fillStyle = color;
  c.font = weight + ' ' + size + 'px ' + font;
  c.textAlign = 'left';
  c.fillText(value, x, y, max);
}
function page(book: TutorialBook, title: string) {
  book.signal.throwIfAborted();
  const c = book.newPage(title);
  const { w, h, margin: x, large, top, bottom, width } = layout(book);
  c.fillStyle = base;
  c.fillRect(0, 0, w, h);
  const size = large ? 46 : 38;
  text(
    c,
    'K A P L U G I N    /    P A P E R   P R O D U C T',
    x,
    top - 2 * size - 75,
    18,
    width,
    '#4f5a47',
    600,
  );
  text(c, title, x, top - size - 52, size, width, '#29382e', 650);
  text(c, book.project.name, x, top - 48, 20, width, '#657061');
  c.fillStyle = '#a8af9f';
  c.fillRect(x, top - 26, width, 2);
  c.fillRect(x, bottom + 18, width, 2);
  const { parts, modules } = book.project;
  text(c, parts.length + ' 件  /  ' + modules.length + ' 模块  /  毫米 mm', x, bottom + 56, 18, width * 0.66);
  c.textAlign = 'right';
  c.fillText('装配图解   /   ' + String(book.pageNumber).padStart(2, '0'), w - x, bottom + 56, width * 0.3);
  c.textAlign = 'left';
  return c;
}
function lines(c: Pen, value: string, max: number, size: number) {
  c.font = size + 'px ' + font;
  const result: string[] = [];
  let line = '';
  for (const ch of value) {
    if (ch === '\n' || (line && c.measureText(line + ch).width > max)) {
      result.push(line);
      line = '';
    }
    if (ch !== '\n') {
      line += ch;
    }
  }
  if (line) {
    result.push(line);
  }
  return result;
}
type Note = { title: string; body: string };
// Flow entire notes into the remaining space, including an individual line longer than a page.
function notes(book: TutorialBook, title: string, items: Note[], forcePage = false) {
  if (!items.length && !forcePage) {
    return;
  }
  const { margin, top, bottom, width } = layout(book);
  let c = page(book, title);
  let y = top;
  for (const item of items) {
    const content = lines(c, item.body, width, 24);
    if (!content.length) {
      continue;
    }
    for (const [index, line] of content.entries()) {
      const needsHeading = !!item.title && !index;
      if (y + (needsHeading ? 92 : 38) > bottom) {
        c = page(book, title);
        y = top;
      }
      if (item.title && (!index || y === top)) {
        text(c, item.title + (index ? '（续）' : ''), margin, y + 31, 28, width, ink, 650);
        y += 54;
      }
      text(c, line, margin, y + 27, 24, width, '#505c4d', 400);
      y += 38;
    }
    y += 25;
  }
}
async function cover(book: TutorialBook) {
  const { project, steps } = book;
  const { margin: x, top: y, width: w, height: h, large } = layout(book);
  const c = page(book, book.title || '从平面，到完整产品');
  const wide = w > h;
  const gap = large ? 42 : 28;
  const end = y + h;
  const front: Box = { x, y, w: wide ? w * 0.61 : w, h: wide ? h * 0.82 : h * 0.56 };
  const back: Box = wide
    ? { x: x + front.w + gap, y, w: w - front.w - gap, h: h * 0.36 }
    : { x, y: y + front.h + gap, w: w * 0.52, h: h * 0.29 };
  const prep = wide
    ? { x: back.x, y: y + back.h + gap, w: back.w }
    : { x: x + back.w + gap, y: back.y, w: w - back.w - gap };
  for (const [box, key, name] of [
    [front, 'overview:front', '01   正面'],
    [back, 'overview:back', '02   背面'],
  ] as const) {
    c.fillStyle = '#fff';
    c.fillRect(box.x, box.y, box.w, box.h);
    await book.drawImage(c, key, box.x + 18, box.y + 38, box.w - 36, box.h - 54);
    text(c, name, box.x + 18, box.y + 30, 19, box.w - 36, '#657061', 600);
  }
  const size = large ? 26 : 22;
  text(c, '拼装前准备', prep.x, prep.y + 36, large ? 34 : 29, prep.w, ink, 650);
  const blurb = [
    project.parts.length + ' 件  ·  ' + project.modules.length + ' 模块  ·  ' + steps.length + ' 步',
    '默认板厚 ' + project.settings.defaultThickness + ' mm  ·  间隙 ' + project.settings.clearance + ' mm',
    '',
    '红色箭头表示安装方向。',
    '深色编号与零件表对应。',
    '灰色为前面步骤已装好的结构。',
  ];
  book.wrapText(c, blurb.join('\n'), prep.x, prep.y + 89, prep.w, size);
  const tip = project.steps.length
    ? '先核对零件和正反面，再按步骤试装。印刷和加工请使用独立生产文件中的尺寸、工艺与补偿设置。'
    : '工程尚未编写装配步骤，本教程按模块顺序生成安装示意。请在编辑器中核对安装方向、距离和说明后发布。';
  const tipHeight = lines(c, tip, w - 48, size).length * size * 1.45;
  const noteHeight = Math.min(end - (wide ? y + front.h : back.y + back.h) - gap, tipHeight + size * 2);
  const noteY = end - noteHeight;
  c.fillStyle = tint;
  c.fillRect(x, noteY, w, noteHeight);
  book.wrapText(c, tip, x + 24, noteY + (noteHeight - tipHeight) / 2 + size, w - 48, size, 4, ink);
}
export async function drawDefault(book: TutorialBook) {
  const { project, steps, rows } = book;
  const parts = new Map(project.parts.map((p) => [p.id, p]));
  const { width: w, height: h, margin, large, top } = layout(book);
  const extra: Note[] = [];
  const note = (
    c: Pen,
    title: string,
    value: string,
    x: number,
    y: number,
    width: number,
    size: number,
    max: number,
    color?: string,
  ) => {
    const all = lines(c, value, width, size);
    if (all.length > max) {
      extra.push({ title, body: value });
    }
    book.wrapText(c, value, x, y, width, size, max, color);
  };
  await cover(book);
  const moduleCount = Math.max(1, Math.floor(h / (large ? 650 : 455)));
  for (const items of split(rows, moduleCount)) {
    const c = page(book, '零件与模块图解');
    const slot = Math.min(large ? 760 : 620, h / items.length);
    for (const [i, row] of items.entries()) {
      const y = top + i * slot;
      const title = row.module.name + (row.total > 1 ? '   ' + row.index + ' / ' + row.total : '');
      c.fillStyle = tint;
      c.fillRect(margin, y, w, 48);
      text(c, title, margin + 16, y + 33, 25, w - 32, ink, 600);
      const left = w * 0.31;
      const size = large ? 22 : 20;
      note(
        c,
        '模块 / ' + title,
        row.module.notes || '核对正反面，按连接位置组装。',
        margin + 9,
        y + 83,
        left - 18,
        size,
        3,
      );
      const cols = Math.min(3, row.partIds.length);
      const tileW = left / cols;
      const tileH = (slot - 185) / Math.ceil(row.partIds.length / cols);
      row.partIds.forEach((id, j) => {
        book.drawPart(
          c,
          parts.get(id)!,
          margin + (j % cols) * tileW,
          y + 163 + Math.floor(j / cols) * tileH,
          tileW - 6,
          tileH - 5,
        );
      });
      await book.drawImage(c, row.imageKey, margin + left + 30, y + 63, w - left - 30, slot - 87);
    }
  }
  const columns = w >= 1420 ? 2 : 1;
  const rowCount = h >= 1350 ? 2 : 1;
  const gap = large ? 40 : 26;
  const perPage = columns * rowCount;
  for (const [n, items] of split(steps, perPage).entries()) {
    const c = page(book, '一步一步，完成装配');
    text(c, '灰色为已装结构，实色为本步零件。沿红色箭头对齐装入。', margin, top + 29, large ? 24 : 21, w);
    const cols = Math.min(items.length, columns);
    const cellW = (w - (cols - 1) * gap) / cols;
    const cellH = (h - 65) / Math.ceil(items.length / cols);
    for (const [i, step] of items.entries()) {
      const x = margin + (i % cols) * (cellW + gap);
      const y = top + 65 + Math.floor(i / cols) * cellH;
      const index = n * perPage + i + 1;
      c.fillStyle = tint;
      c.fillRect(x, y, cellW, 58);
      const title = String(index).padStart(2, '0') + '  ' + step.name;
      text(c, title, x + 16, y + 40, large ? 30 : 26, cellW - 32, ink, 600);
      const side = cellW > cellH * 1.25;
      const size = large ? 24 : 21;
      const tx = x + 12;
      const tw = side ? cellW * 0.32 : cellW - 24;
      const imageX = side ? tx + tw + 22 : x;
      const imageH = side ? cellH - 104 : cellH - 96 - 7 * size * 1.45;
      await book.drawImage(c, 'step:' + step.id, imageX, y + 74, x + cellW - imageX, imageH);
      const ty = side ? y + 117 : y + imageH + 105;
      const codes = step.partIds.map((id) => parts.get(id)?.code || id).join(' · ');
      note(c, title + ' / 零件', codes, tx, ty, tw, size, 3, ink);
      note(c, title, step.notes || '对齐连接位置，轻压到位后检查配合。', tx, ty + size * 4.5, tw, size, 4);
    }
  }
  notes(book, '装配说明补充', extra);
}
export async function appendTutorialPages(book: TutorialBook) {
  const { project, signal } = book;
  for (const { item, ext } of registry.entries('tutorial')) {
    if (item.type !== 'page') {
      continue;
    }
    const supplements = await registry.run(
      ext,
      item.command!,
      { steps: project.steps },
      { project, readonly: true, signal },
    );
    if (!Array.isArray(supplements)) {
      throw new Error(ext.id + ' 教程扩展需返回页面数组');
    }
    for (const spec of supplements) {
      notes(
        book,
        String(spec.title || item.title || '补充说明'),
        (spec.lines ?? []).map((row: unknown) => ({ title: '', body: String(row) })),
        true,
      );
    }
  }
}
