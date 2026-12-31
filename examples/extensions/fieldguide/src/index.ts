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
      // Keep closing punctuation with the preceding character on a narrow panel.
      if (/[，。；：！？、）】》]/u.test(ch) && row.length > 1) {
        const carry = Array.from(row);
        row = carry.pop()!;
        result.push(carry.join(''));
      } else {
        result.push(row);
        row = '';
      }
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
  const { project, steps, parameters: p, groups, rows, width: W, height: H } = book;
  const accent = String(p.accent);
  const cover = String(p.cover).trim() || book.title || project.name;
  // The template owns all three layouts. Only the pictures are fitted into their frames.
  const wide = W > H;
  const tall = H > W * 1.2;
  const margin = tall ? 76 : 54;
  const width = W - 2 * margin;
  const right = W - margin;
  const head = tall ? 128 : 92;
  const foot = H - (tall ? 134 : 94);
  const startY = head + (tall ? 172 : 114);
  const bodyHeight = foot - startY - 14;
  const moduleRows = Math.max(1, Math.floor((bodyHeight + 8) / 380));
  const modules = pages(rows, moduleRows);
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
    rect(c, 0, 0, W, H, paper);
    rect(c, 0, 0, W, 15, ink);
    rect(c, 0, 0, width * 0.3, 15, accent);
    for (const x of [margin * 0.5, W - margin * 0.5]) {
      for (const y of [margin * 0.56 + 11, H - margin * 0.52]) {
        rect(c, x - 7, y - 1, 14, 2, '#aaa897');
        rect(c, x - 1, y - 7, 2, 14, '#aaa897');
      }
    }
    rect(c, margin, head - 54, 9, 29, accent);
    text(c, 'K A P L U G I N    /    MODEL WORKS', margin + 24, head - 30, 22, ink, 700, width - 390, mono);
    text(c, section, right - 350, head - 30, 20, muted, 600, 135);
    text(c, english, right - 198, head - 30, 21, ink, 700, 198, mono);
    rect(c, margin, head, width, 2, ink);
    rect(c, margin, foot, width, 2, ink);
    const baseline = foot + (tall ? 59 : 50);
    text(c, project.name, margin, baseline, 22, ink, 600, width - 402);
    if (book.pageNumber > 1) {
      text(c, '↑  返回封面', right - 363, baseline, 21, accent, 700, 152);
      book.linkToPage(1, '返回封面', right - 378, baseline - 42, 170, 60);
    } else {
      text(c, '装配说明书', right - 363, baseline, 21, muted, 700, 160);
    }
    text(c, 'P. ' + number(book.pageNumber), right - 130, baseline + 3, 34, ink, 700, 130, mono);
    return c;
  };
  const chapter = (c: Pen, title: string, subtitle: string) => {
    text(c, title, margin, head + (tall ? 96 : 61), tall ? 60 : 43, ink, 750, width - 371);
    text(c, subtitle, right - 360, head + (tall ? 90 : 59), 22, muted, 600, 360);
    stripe(c, margin, startY - (tall ? 46 : 31), width, 9, accent);
  };
  async function hero(c: Pen, key: 'front' | 'back', x: number, y: number, w: number, h: number) {
    panel(c, x, y, w, h);
    const front = key === 'front';
    await book.drawImage(c, 'overview:' + key, x + 10, y + 28, w - 20, h - 40);
    rect(c, x + 1, y + 1, 126, 36, ink);
    text(c, front ? '01   正面' : '02   背面', x + 17, y + 26, 19, '#fff', 700, 105);
  }
  const c = page(cover, '装配手册', 'ASSEMBLY  /  01');
  text(c, cover, margin, head + (tall ? 123 : 77), tall ? 78 : 55, ink, 800, width);
  text(c, '模型拼装图解', margin, head + (tall ? 190 : 124), tall ? 31 : 26, accent, 700, 246);
  text(
    c,
    'ILLUSTRATED ASSEMBLY GUIDE',
    margin + 246,
    head + (tall ? 187 : 122),
    23,
    muted,
    600,
    width - 515,
    mono,
  );
  stripe(c, right - 219, head + (tall ? 164 : 100), 219, 24, accent);
  const overviewY = head + (tall ? 237 : 154);
  const frontWidth = wide ? width * 0.55 : width;
  const statsH = tall ? 106 : 81;
  const statY = wide ? foot - 26 - statsH : foot - (tall ? 492 : 335);
  const bottom = foot - (tall ? 48 : 24);
  const gap = tall ? 28 : 18;
  const heroH = statY - overviewY - gap;
  await hero(c, 'front', margin, overviewY, frontWidth, heroH);
  const stats = [
    [project.parts.length, '零件', 'PCS'],
    [groups.length, '分组', 'SETS'],
    [steps.length, '步骤', 'STEPS'],
  ] as const;
  const statW = (frontWidth - 24) / 3;
  stats.forEach(([count, label, unit], i) => {
    const x = margin + i * (statW + 12);
    rect(c, x, statY, statW, statsH, ink);
    text(c, number(count), x + 17, statY + statsH * 0.7, tall ? 56 : 42, paper, 700, statW * 0.35, mono);
    text(
      c,
      label + '  ' + unit,
      x + statW * 0.46,
      statY + statsH * 0.62,
      tall ? 22 : 18,
      paper,
      600,
      statW * 0.5,
    );
  });
  let left = wide ? margin + frontWidth + 32 : margin;
  let prepY = wide ? overviewY : statY + statsH + gap;
  if (p.reverse) {
    if (wide) {
      const backH = (bottom - prepY) * 0.48;
      await hero(c, 'back', left, prepY, right - left, backH);
      prepY += backH + 24;
    } else {
      const backW = width * 0.34;
      await hero(c, 'back', margin, prepY, backW, bottom - prepY);
      left += backW + 32;
    }
  }
  const prepWidth = right - left;
  text(
    c,
    project.steps.length ? '开始前，先核对板件' : '按模块生成的试装示意',
    left,
    prepY + 31,
    tall ? 31 : 26,
    ink,
    700,
    prepWidth,
  );
  note(
    c,
    '装配前准备',
    project.steps.length
      ? '核对板号、孔位与正反面。先试装，确认方向后再按步骤固定。图中尺寸以工程文件为准。'
      : '工程还没有编写装配步骤，图解按分组生成。请核对安装方向及固定方式。',
    left,
    prepY + (tall ? 88 : 70),
    prepWidth,
    tall ? 25 : 21,
    tall ? 4 : 3,
  );
  const links: [string, number][] = [];
  if (modules.length) {
    links.push(['零件索引', 2]);
  }
  if (sections.length) {
    links.push(['装配步骤', start]);
  }
  links.forEach(([label, target], i) => {
    const linkWidth = (prepWidth - 22) / 2;
    const x = left + i * (linkWidth + 22);
    rect(c, x, bottom - 58, linkWidth, 2, ink);
    text(c, label, x, bottom - 14, tall ? 25 : 22, ink, 700, linkWidth * 0.49);
    text(
      c,
      'P. ' + number(target) + ' →',
      x + linkWidth * 0.54,
      bottom - 14,
      22,
      accent,
      700,
      linkWidth * 0.46,
      mono,
    );
    book.linkToPage(target, '前往' + label, x, bottom - 58, linkWidth, 58);
  });
  for (const [n, items] of modules.entries()) {
    const pen = page('零件索引 ' + number(n + 1), '零件索引', 'PARTS  /  02');
    chapter(pen, '零件与模块', '第 ' + (n + 1) + ' 组图  /  共 ' + modules.length + ' 组图');
    const slot = Math.min(bodyHeight / items.length, 740);
    for (const [i, row] of items.entries()) {
      const y = startY + i * slot;
      const label = row.module.name + (row.total > 1 ? '   ' + row.index + ' / ' + row.total : '');
      text(pen, label, margin, y + 25, 28, ink, 700, width - 175);
      text(pen, number(row.partIds.length) + '  PCS', right - 138, y + 24, 23, accent, 700, 138, mono);
      const h = slot - 139;
      const indexW = Math.floor(width * 0.382);
      const pictureX = margin + indexW + 14;
      panel(pen, margin, y + 46, indexW, h);
      panel(pen, pictureX, y + 46, right - pictureX, h);
      const cols = Math.min(row.partIds.length, 3);
      const tileW = (indexW - 16) / cols;
      const tileH = (h - 16) / Math.ceil(row.partIds.length / cols);
      row.partIds.forEach((id, j) => {
        book.drawPart(
          pen,
          parts.get(id)!,
          margin + 10 + (j % cols) * tileW,
          y + 56 + Math.floor(j / cols) * tileH,
          tileW - 4,
          tileH - 4,
        );
      });
      await book.drawImage(pen, row.imageKey, pictureX + 8, y + 54, right - pictureX - 16, h - 16);
      note(
        pen,
        label,
        row.module.notes || '按图核对零件编号和接合方向。',
        margin,
        y + slot - 60,
        width,
        22,
        2,
      );
      if (i < items.length - 1) {
        rect(pen, margin, y + slot - 11, width, 1, border);
      }
    }
    book.progress((0.35 * (n + 1)) / modules.length, '绘制零件索引');
  }
  const codes = (step: TutorialStep) => step.partIds.map((id) => parts.get(id)?.code || id).join('   /   ');
  for (const [n, items] of sections.entries()) {
    const pen = page('装配步骤 ' + number(n + 1), '装配步骤', 'STEPS  /  03');
    chapter(pen, '按图装配', '灰色为承接件，红箭头为装入方向');
    // Two columns on the landscape sheet. Portrait and square pages use rows.
    const cols = wide ? items.length : 1;
    const cardWidth = (width - (cols - 1) * 38) / cols;
    const cardHeight = bodyHeight / Math.ceil(items.length / cols);
    for (const [i, step] of items.entries()) {
      const index = n * stepsPerPage + i + 1;
      const x = margin + (i % cols) * (cardWidth + 38);
      const y = startY + Math.floor(i / cols) * cardHeight;
      const side = cardWidth > cardHeight * 1.15;
      const size = tall ? 23 : 20;
      badge(pen, number(index), x, y, accent);
      text(pen, step.name, x + 105, y + 42, tall ? 34 : 29, ink, 700, cardWidth - 270);
      text(
        pen,
        number(step.partIds.length) + '  PCS',
        x + cardWidth - 140,
        y + 39,
        22,
        muted,
        600,
        140,
        mono,
      );
      const textW = side ? Math.floor(cardWidth * 0.345) : cardWidth;
      const imageX = side ? x + textW + 22 : x;
      const imageW = x + cardWidth - imageX;
      const imageH = side ? cardHeight - 112 : cardHeight - (tall ? 464 : 305);
      panel(pen, imageX, y + 81, imageW, imageH);
      await book.drawImage(pen, 'step:' + step.id, imageX + 9, y + 90, imageW - 18, imageH - 18);
      const top = side ? y + 107 : y + imageH + 122;
      const codeLines = tall ? 3 : 1;
      const noteTop = top + (tall ? 158 : 80);
      const maxNotes = Math.max(1, Math.floor((y + cardHeight - noteTop - 30) / Math.ceil(size * 1.45)));
      text(pen, '本步零件', x, top, size, accent, 700, textW);
      note(pen, step.name + ' / 零件', codes(step), x, top + 36, textW, size, codeLines);
      text(pen, '操作说明', x, noteTop, size, accent, 700, textW);
      note(
        pen,
        step.name,
        step.notes || '对齐图中的连接位置，试装后检查板件的朝向和配合。',
        x,
        noteTop + 36,
        textW,
        size,
        maxNotes,
      );
      if (i < items.length - 1) {
        if (cols === 2) {
          rect(pen, x + cardWidth + 18, y, 1, cardHeight - 22, border);
        } else {
          rect(pen, x, y + cardHeight - 14, width, 1, border);
        }
      }
    }
    book.progress(0.35 + (0.6 * (n + 1)) / sections.length, '绘制装配步骤');
  }
  // Overflow continues at the same type size, with a repeated heading after each page break.
  let pen: Pen | undefined;
  let y = 0;
  for (const item of extra) {
    for (const [index, line] of lines(measure, item.body, width, 24).entries()) {
      if (!pen || y + (index ? 0 : 53) > foot - 35) {
        pen = page('装配补充', '补充说明', 'NOTES  /  04');
        chapter(pen, '装配补充', '长说明与完整零件表');
        y = startY + 28;
      }
      if (!index || y === startY + 28) {
        text(pen, item.title + (index ? '（续）' : ''), margin, y, 28, accent, 700, width);
        y += 53;
      }
      text(pen, line, margin, y, 24, ink, 500, width);
      y += 38;
    }
    y += 32;
  }
}
export default defineExtension({
  activate(ctx) {
    ctx.tutorial.register('handbook', render);
  },
});
