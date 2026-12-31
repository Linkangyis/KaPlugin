import type { TutorialBook } from './tutorial';
import { registry } from '../extensions/registry';
function split<T>(items: T[], length: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / length) }, (_, i) =>
    items.slice(i * length, (i + 1) * length),
  );
}
function page(book: TutorialBook, title: string) {
  const ctx = book.newPage(title);
  if (book.width !== 1782 || book.height !== 2520) {
    const scale = Math.min(book.width / 1782, book.height / 2520);
    ctx.translate((book.width - 1782 * scale) / 2, (book.height - 2520 * scale) / 2);
    ctx.scale(scale, scale);
  }
  const number = book.pageNumber;
  const project = book.project;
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
  return ctx;
}
export async function drawDefault(book: TutorialBook) {
  const { project, steps, rows, groups, includeModules, signal, title } = book;
  const { drawImage, drawPart: flatMini, wrapText: wrapped } = book;
  const c = page(book, title || '从平面，到完整产品');
  await drawImage(c, 'overview:front', 96, 290, 1590, 1080);
  await drawImage(c, 'overview:back', 96, 1440, 850, 610);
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
  if (includeModules !== false) {
    for (const entries of split(rows, 3)) {
      signal.throwIfAborted();
      const ctx = page(book, '零件与模块图解');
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
        await drawImage(ctx, item.imageKey, 580, y + 66, 1100, 570);
        ctx.strokeStyle = '#d5d8cd';
        ctx.beginPath();
        ctx.moveTo(96, y + 664);
        ctx.lineTo(1686, y + 664);
        ctx.stroke();
      }
    }
  }
  for (const entries of split(steps, 4)) {
    signal.throwIfAborted();
    const ctx = page(book, '一步一步，完成装配');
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
      await drawImage(ctx, `step:${step.id}`, x, y + 80, 770, 590);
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
    ...groups.filter((m) => m.notes.length > 110).map((m) => ({ title: `模块 / ${m.name}`, body: m.notes })),
    ...steps
      .filter((s) => s.notes.length > 150 || s.partIds.length > 20)
      .map((s) => ({
        title: `步骤 / ${s.name}`,
        body: `${s.notes}\n零件：${s.partIds.map((id) => project.parts.find((p) => p.id === id)?.code || id).join(' · ')}`,
      })),
  ];
  if (notes.length) {
    let ctx = page(book, '装配说明补充');
    let y = 320;
    for (const note of notes) {
      const chunks = split(Array.from(note.body), 850).map((chars) => chars.join(''));
      for (let index = 0; index < chunks.length; index++) {
        if (y > 1750) {
          ctx = page(book, '装配说明补充');
          y = 320;
        }
        wrapped(ctx, note.title + (index ? '（续）' : ''), 96, y, 1590, 30, 2, '#34442f');
        y += 60;
        y += wrapped(ctx, chunks[index], 96, y, 1590, 27) + 65;
      }
    }
  }
}
export async function appendTutorialPages(book: TutorialBook) {
  const { project, signal, wrapText: wrapped } = book;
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
      const ctx = page(book, String(spec.title || item.title || '补充说明'));
      let y = 325;
      for (const row of spec.lines || []) {
        if (y > 2280) {
          throw new Error(ext.id + ' 补充说明超过页面范围，请拆分页');
        }
        y += wrapped(ctx, String(row), 96, y, 1590, 28) + 45;
      }
    }
  }
}
