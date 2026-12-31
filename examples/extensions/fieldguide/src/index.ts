import { defineExtension, type TutorialBook, type TutorialStep } from '@kaplugin/sdk';

type Pen = CanvasRenderingContext2D;
const ink = '#193447';
const muted = '#516270';
const paper = '#f7f3e8';
const border = '#c9c5b7';
const face = '"Microsoft YaHei","Noto Sans CJK SC",sans-serif';
const mono = '"Consolas","Courier New",monospace';
const number = (n: number) => String(n).padStart(2, '0');
function text(
  c: Pen,
  value: string,
  x: number,
  y: number,
  size: number,
  color = ink,
  bold = 500,
  width = 1090,
  font = face,
) {
  c.fillStyle = color;
  c.font = bold + ' ' + size + 'px ' + font;
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  c.fillText(value, x, y, width);
}
function rect(c: Pen, x: number, y: number, w: number, h: number, color: string) {
  c.fillStyle = color;
  c.fillRect(x, y, w, h);
}
function panel(c: Pen, x: number, y: number, w: number, h: number) {
  rect(c, x, y, w, h, border);
  rect(c, x + 1, y + 1, w - 2, h - 2, '#fff');
}
function stripe(c: Pen, x: number, y: number, width: number, height: number, color: string) {
  c.save();
  c.beginPath();
  c.rect(x, y, width, height);
  c.clip();
  c.lineWidth = 5;
  c.strokeStyle = color;
  c.beginPath();
  for (let i = 0; i < width + height; i += 14) {
    c.moveTo(x + i, y);
    c.lineTo(x + i - height, y + height);
  }
  c.stroke();
  c.restore();
}
function badge(c: Pen, label: string, x: number, y: number, accent: string) {
  rect(c, x, y, 86, 62, accent);
  const contrast =
    Number.parseInt(accent.slice(1, 3), 16) * 0.299 +
    Number.parseInt(accent.slice(3, 5), 16) * 0.587 +
    Number.parseInt(accent.slice(5, 7), 16) * 0.114;
  text(c, label, x + 16, y + 45, 40, contrast > 155 ? '#142533' : '#fff', 700, 55, mono);
}
function pages<T>(array: T[], size: number) {
  return Array.from({ length: Math.ceil(array.length / size) }, (_, i) =>
    array.slice(i * size, (i + 1) * size),
  );
}
function lines(c: Pen, source: string, width: number, font: number) {
  c.font = '500 ' + font + 'px ' + face;
  const result: string[] = [];
  let row = '';
  for (const ch of source) {
    if (ch === '\n' || c.measureText(row + ch).width > width) {
      result.push(row);
      row = '';
    }
    if (ch !== '\n') {
      row += ch;
    }
  }
  if (row) {
    result.push(row);
  }
  return result;
}
async function render(book: TutorialBook) {
  const { project, steps, parameters: p, groups, rows } = book;
  const accent = String(p.accent);
  const cover = String(p.cover).trim() || book.title || project.name;
  const modules = pages(rows, 3);
  const stepsPerPage = Number(p.density);
  const sections = pages(steps, stepsPerPage);
  const start = modules.length + 2;
  const parts = new Map(project.parts.map((part) => [part.id, part]));
  const extra: { title: string; body: string }[] = [];
  const measure = document.createElement('canvas').getContext('2d')!;
  const note = (
    c: Pen,
    title: string,
    value: string,
    x: number,
    y: number,
    w: number,
    size: number,
    max: number,
  ) => {
    const all = lines(c, value, w, size);
    if (all.length > max) {
      extra.push({ title, body: value });
    }
    all.slice(0, max).forEach((line, i) => {
      const end = i === max - 1 && all.length > max;
      text(
        c,
        end ? line.slice(0, -6) + '… 见附页' : line,
        x,
        y + i * Math.ceil(size * 1.45),
        size,
        muted,
        500,
        w,
      );
    });
  };
  const page = (name: string, section: string, english: string) => {
    book.signal.throwIfAborted();
    const c = book.newPage(name);
    rect(c, 0, 0, book.width, book.height, paper);
    rect(c, 0, 0, book.width, 17, ink);
    rect(c, 0, 0, 330, 17, accent);
    // Four registration crosses repeat the geometry of an offset-printed booklet.
    for (const x of [40, 1220]) {
      for (const y of [55, 1740]) {
        rect(c, x - 8, y - 1, 16, 2, '#aaa897');
        rect(c, x - 1, y - 8, 2, 16, '#aaa897');
      }
    }
    rect(c, 76, 72, 9, 30, accent);
    text(c, 'K A P L U G I N    /    MODEL WORKS', 100, 96, 22, ink, 700, 485, mono);
    text(c, section, 830, 96, 20, muted, 600, 170);
    text(c, english, 980, 96, 21, ink, 700, 201, mono);
    rect(c, 76, 126, 1108, 2, ink);
    rect(c, 76, 1648, 1108, 2, ink);
    text(c, project.name, 76, 1705, 22, ink, 600, 660);
    if (book.pageNumber > 1) {
      text(c, '↑  返回封面', 815, 1705, 21, accent, 700, 152);
      book.linkToPage(1, '返回封面', 802, 1660, 178, 65);
    } else {
      text(c, '装配说明书', 815, 1705, 21, muted, 700);
    }
    text(c, 'P. ' + number(book.pageNumber), 1053, 1709, 36, ink, 700, 130, mono);
    return c;
  };
  const chapter = (c: Pen, title: string, subtitle: string) => {
    text(c, title, 76, 223, 60, ink, 750, 740);
    text(c, subtitle, 855, 216, 24, muted, 600, 325);
    stripe(c, 76, 253, 1108, 10, accent);
  };
  const c = page(cover, '装配手册', 'ASSEMBLY  /  01');
  text(c, cover, 74, 256, 78, ink, 800, 1108);
  text(c, '模型拼装图解', 78, 321, 31, accent, 700, 266);
  text(c, 'ILLUSTRATED ASSEMBLY GUIDE', 345, 319, 24, muted, 600, 555, mono);
  stripe(c, 949, 295, 235, 27, accent);
  panel(c, 76, 369, 1108, 754);
  await book.drawImage(c, 'overview:front', 95, 390, 1070, 690);
  rect(c, 77, 370, 165, 45, ink);
  text(c, '01   正面', 97, 401, 22, 'white', 700);
  const stats = [
    [project.parts.length, '零件  PCS'],
    [groups.length, '分组  SETS'],
    [steps.length, '步骤  STEPS'],
  ];
  stats.forEach(([count, label], i) => {
    const x = 76 + i * 374;
    rect(c, x, 1150, 360, 108, ink);
    text(c, number(Number(count)), x + 24, 1226, 58, paper, 700, 124, mono);
    text(c, String(label), x + 165, 1216, 22, paper, 600, 176);
  });
  const left = p.reverse ? 509 : 76;
  if (p.reverse) {
    panel(c, 76, 1294, 388, 300);
    await book.drawImage(c, 'overview:back', 89, 1302, 362, 246);
    text(c, '02   背面', 101, 1572, 21, muted, 700);
  }
  text(
    c,
    project.steps.length ? '开始前，先核对板件' : '按模块生成的试装示意',
    left,
    1334,
    31,
    ink,
    700,
    1170 - left,
  );
  note(
    c,
    '装配前准备',
    project.steps.length
      ? '核对板号、孔位与正反面。先试装，确认方向后再按步骤固定。图中尺寸以工程文件为准。'
      : '工程还没有编写装配步骤，图解按分组生成。请核对安装方向及固定方式。',
    left,
    1390,
    1170 - left,
    25,
    4,
  );
  const links: [string, number][] = [];
  if (modules.length) {
    links.push(['零件索引', 2]);
  }
  if (sections.length) {
    links.push(['装配步骤', start]);
  }
  links.forEach(([label, target], i) => {
    const x = left + i * 332;
    rect(c, x, 1520, 305, 2, ink);
    text(c, label, x, 1573, 25, ink, 700);
    text(c, 'P. ' + number(target) + ' →', x + 171, 1573, 24, accent, 700, 130, mono);
    book.linkToPage(target, '前往' + label, x, 1520, 305, 76);
  });
  for (const [n, items] of modules.entries()) {
    const pen = page('零件索引 ' + number(n + 1), '零件索引', 'PARTS  /  02');
    chapter(pen, '零件与模块', '第 ' + (n + 1) + ' 组图  /  共 ' + modules.length + ' 组图');
    for (const [i, row] of items.entries()) {
      const y = 300 + i * 448;
      const label = row.module.name + (row.total > 1 ? '   ' + row.index + ' / ' + row.total : '');
      text(pen, label, 77, y + 25, 29, ink, 700, 750);
      text(pen, number(row.partIds.length) + '  PCS', 1020, y + 24, 24, accent, 700, 147, mono);
      panel(pen, 76, y + 47, 426, 304);
      panel(pen, 516, y + 47, 668, 304);
      const cols = Math.min(row.partIds.length, 3);
      const r = Math.ceil(row.partIds.length / cols);
      const w = 410 / cols;
      const h = 286 / r;
      row.partIds.forEach((id, j) => {
        const part = parts.get(id)!;
        const boxW = w - 7;
        const boxH = h - 5;
        book.drawPart(pen, part, 88 + (j % cols) * w, y + 58 + Math.floor(j / cols) * h, boxW, boxH);
      });
      await book.drawImage(pen, row.imageKey, 524, y + 53, 652, 292);
      note(pen, label, row.module.notes || '按图核对零件编号和接合方向。', 76, y + 387, 1108, 22, 2);
      if (i < items.length - 1) {
        rect(pen, 76, y + 431, 1108, 1, border);
      }
    }
    book.progress((0.35 * (n + 1)) / modules.length, '绘制零件索引');
  }
  const codes = (step: TutorialStep) => step.partIds.map((id) => parts.get(id)?.code || id).join('   /   ');
  for (const [n, items] of sections.entries()) {
    const pen = page('装配步骤 ' + number(n + 1), '装配步骤', 'STEPS  /  03');
    const single = items.length === 1;
    chapter(pen, '按图装配', '灰色为承接件，红箭头为装入方向');
    for (const [i, step] of items.entries()) {
      const index = n * stepsPerPage + i + 1;
      const y = 301 + i * 670;
      badge(pen, number(index), 76, y, accent);
      text(pen, step.name, 188, y + 43, 34, ink, 700, 786);
      text(pen, number(step.partIds.length) + '  PCS', 1027, y + 40, 24, muted, 600, 144, mono);
      const box = single ? 842 : 518;
      const imageX = single ? 76 : 444;
      const imageWidth = 1184 - imageX;
      panel(pen, imageX, y + 87, imageWidth, box);
      await book.drawImage(pen, 'step:' + step.id, imageX + 10, y + 97, imageWidth - 20, box - 20);
      const x = 76;
      const top = single ? y + 986 : y + 122;
      const w = single ? 1108 : 342;
      text(pen, '本步零件', x, top, 23, accent, 700, w);
      note(pen, step.name + ' / 零件', codes(step), x, top + 42, w, 23, 3);
      text(pen, '操作说明', x, top + 155, 23, accent, 700, w);
      note(
        pen,
        step.name,
        step.notes || '对齐图中的连接位置，试装后检查板件的朝向和配合。',
        x,
        top + 198,
        w,
        24,
        single ? 4 : 8,
      );
      if (i === 0 && !single) {
        rect(pen, 76, y + 640, 1108, 2, border);
      }
    }
    book.progress(0.35 + (0.6 * (n + 1)) / sections.length, '绘制装配步骤');
  }
  // The printed guide keeps every code and full note, including continuation pages.
  let pen: Pen | undefined;
  let y = 0;
  for (const item of extra) {
    const body = lines(measure, item.body, 1090, 25);
    for (const [index, line] of body.entries()) {
      if (!pen || y + (index === 0 ? 86 : 0) > 1602) {
        pen = page('装配补充', '补充说明', 'NOTES  /  04');
        chapter(pen, '装配补充', '长说明与完整零件表');
        y = 326;
        if (index) {
          text(pen, item.title + '（续）', 78, y, 28, accent, 700, 1100);
          y += 53;
        }
      }
      if (!index) {
        text(pen, item.title, 78, y, 28, accent, 700, 1100);
        y += 53;
      }
      text(pen, line, 78, y, 25, ink, 500, 1100);
      y += 38;
      if (index === body.length - 1) {
        y += 32;
      }
    }
  }
}
export default defineExtension({
  activate(ctx) {
    ctx.tutorial.register('handbook', render);
  },
});
