import { escapeHtml as esc } from '../ui/fields';
import type { Project } from '../core/types';
import { getPartStockId, getStockManufacturing } from '../manufacturing/stocks';
import './stock-panel.css';

export function stockLabel(project: Project, stockId: string | null) {
  const m = getStockManufacturing(project, stockId);
  return `${stockId === null ? '默认 · ' : ''}${m.materialName} · ${m.materialThickness} mm`;
}
export function stockOptions(project: Project): Array<[string, string]> {
  return [
    ['', stockLabel(project, null)],
    ...(project.stocks ?? []).map((stock) => [stock.id, stockLabel(project, stock.id)] as [string, string]),
  ];
}
export function stockManagerHTML(project: Project, stockId: string | null, selectionCount: number) {
  const m = getStockManufacturing(project, stockId);
  const assigned = project.parts.filter((part) => getPartStockId(part) === stockId).length;
  return [
    `<section class="stock-manager">`,
    `<label class="field">`,
    `<span>当前生产板材</span>`,
    `<select id="stock-inspect" aria-label="当前生产板材">`,
    stockOptions(project)
      .map(
        ([id, label]) =>
          `<option value="${esc(id)}" ${id === (stockId ?? '') ? 'selected' : ''}>${esc(label)}</option>`,
      )
      .join(''),
    `</select></label>\n`,
    `  <div class="stock-summary">`,
    `<span>${assigned} 个零件 · ${m.process === 'laser' ? '激光切割' : '模切'}</span>`,
    `<small>${esc(stockId ?? 'default')} · ${m.sheetWidth} × ${m.sheetHeight} mm</small></div>\n`,
    `  <div class="form-actions">`,
    `<button data-action="stock-create">＋ 新增板材</button>`,
    `<button data-action="stock-copy">复制参数</button>`,
    `<button data-action="stock-delete" class="danger" ${stockId === null ? 'disabled' : ''}>删除板材</button></div>\n`,
    `  <div class="stock-assignment">`,
    `<button data-action="stock-assign-selected" ${selectionCount ? '' : 'disabled'}>应用到所选 ${selectionCount} 个零件</button>`,
    `<div>`,
    `<select id="stock-module-target" aria-label="分配板材的模块" ${project.modules.length ? '' : 'disabled'}>`,
    `${project.modules.length ? project.modules.map((module) => `<option value="${esc(module.id)}">${esc(module.name)} (${module.partIds.length})</option>`).join('') : '<option value="">尚无模块</option>'}`,
    `</select>`,
    `<button data-action="stock-assign-module" ${project.modules.length ? '' : 'disabled'}>应用到模块</button></div></div>\n`,
    `  <p class="inline-note">每款板材分别拼板和导出。分配或改厚度会同步实际板厚，孔槽保持原样，随后请重新检查连接。</p></section>`,
  ].join('');
}
