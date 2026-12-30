import { escapeHtml as esc } from '../ui/fields';
import type { Material, Part, Project } from '../core/types';
import { normalMapAvailable, readNormalMap } from '../core/normal-maps';
import { getMaterialPreset } from '../materials/presets';

/** The form edits the selected physical face; domain commands own material isolation. */
export function normalPanelHTML(
  project: Project,
  part: Part,
  material: Material,
  side: 'front' | 'back',
): string {
  const back = (side === 'back') !== !!part.flipPrint;
  const normal = readNormalMap(material, back);
  const asset = project.assets.find((item) => item.id === normal.assetId);
  const preset = getMaterialPreset(back ? material.backPresetId : material.presetId);
  const custom = normal.source === 'normal' || normal.source === 'height';
  const number = (label: string, key: string, min: number, max: number, step: number, attrs = '') =>
    [
      `<label ${attrs}>`,
      `<span>${label}</span>`,
      `<input type="number" data-normal-field="${key}" aria-label="${label}" value="${normal[key as keyof typeof normal]}" min="${min}" max="${max}" step="${step}"></label>`,
    ].join('');
  const sourceLabel =
    normal.source === 'off'
      ? '当前面已关闭凹凸效果。'
      : normal.source === 'auto'
        ? normalMapAvailable(material, back)
          ? `使用「${preset?.label || '当前材质'}」自带的法线。`
          : '当前面没有可用的内置法线；自定义基础图片会覆盖内置纹理，可另外导入法线或高度图。'
        : asset
          ? `当前图像：${asset.name}`
          : normal.source === 'height'
            ? '未选高度图时，从基础材质图的明暗估算；颜色明暗不一定等于真实高度。'
            : '选择或导入一张法线贴图后应用。';
  return [
    `<form class="tp-normal-section" data-normal-panel data-normal-form novalidate>\n`,
    `    <div class="tp-normal-heading">`,
    `<span>表面凹凸</span>`,
    `<button type="button" data-normal-action="reset">恢复自动</button></div>\n`,
    `    <p class="tp-normal-intro">砖缝、木纹和地面细节可随三维光照变化；纸片厚度、轮廓和孔槽保持原样。</p>\n`,
    `    <label class="tp-resource">`,
    `<span>凹凸来源</span>`,
    `<select data-normal-field="source" aria-label="凹凸来源">\n`,
    `      <option value="auto" ${normal.source === 'auto' ? 'selected' : ''}>自动 · 使用材质自带法线</option>\n`,
    `      <option value="normal" ${normal.source === 'normal' ? 'selected' : ''}>自定义法线贴图</option>\n`,
    `      <option value="height" ${normal.source === 'height' ? 'selected' : ''}>灰度高度图</option>\n`,
    `      <option value="off" ${normal.source === 'off' ? 'selected' : ''}>关闭凹凸</option>\n`,
    `    </select></label>\n`,
    `    <div class="tp-normal-import">`,
    `<button type="button" data-normal-action="import-normal">导入法线…</button>`,
    `<button type="button" data-normal-action="import-height">导入高度图…</button>\n      `,
    `<input type="file" data-normal-file="normal" accept="image/png,image/jpeg,image/webp" hidden>`,
    `<input type="file" data-normal-file="height" accept="image/png,image/jpeg,image/webp" hidden>\n`,
    `    </div>\n`,
    `    <label class="tp-resource" data-normal-custom ${!custom ? 'hidden' : ''}>`,
    `<span>图像资源</span>`,
    `<select data-normal-field="assetId" aria-label="凹凸图像资源">`,
    `<option value="">无独立图（高度模式用基础图估算）</option>`,
    project.assets
      .map(
        (item) =>
          `<option value="${esc(item.id)}" ${item.id === normal.assetId ? 'selected' : ''}>${esc(item.name)}</option>`,
      )
      .join(''),
    `</select></label>\n`,
    `    <p class="tp-note tp-normal-source" data-normal-source-note>${esc(sourceLabel)}</p>\n`,
    `    <div class="tp-controls tp-normal-controls">${number('凹凸强度', 'strength', 0, 4, 0.1)}`,
    `${number('灰度估算高度 mm', 'heightMm', 0.01, 10, 0.1, `data-normal-height ${normal.source !== 'height' ? 'hidden' : ''}`)}`,
    `</div>\n`,
    `    <label class="tp-resource" data-normal-convention ${normal.source !== 'normal' ? 'hidden' : ''}>`,
    `<span>法线格式</span>`,
    `<select data-normal-field="convention" aria-label="法线格式">`,
    `<option value="opengl" ${normal.convention === 'opengl' ? 'selected' : ''}>OpenGL · Y+</option>`,
    `<option value="directx" ${normal.convention === 'directx' ? 'selected' : ''}>DirectX · Y 翻转</option></select></label>\n`,
    `    <p class="tp-note" data-normal-custom ${!custom ? 'hidden' : ''}>与基础贴图共用缩放、偏移和旋转；可在「基础材质」中调整。高度图按白高黑低估算，仅用于外观。</p>\n`,
    `    <div class="tp-normal-print">`,
    `<div class="tp-normal-heading">`,
    `<span>印刷明暗</span>`,
    `<span class="tp-normal-badge ${normal.printEnabled ? 'is-enabled' : ''}">${normal.printEnabled ? '已开启' : '默认关闭'}`,
    `</span></div>\n`,
    `      <label class="tp-normal-check">`,
    `<input type="checkbox" data-normal-field="printEnabled" ${normal.printEnabled ? 'checked' : ''}>`,
    `<span>把凹凸明暗加入印刷图</span></label>\n`,
    `      <p class="tp-note">打印只能保留固定的明暗错觉，摸起来仍是平面。开启后，上方预览与印刷文件会包含此效果；它与三维实时光照不同。</p>\n`,
    `      <div class="tp-controls tp-normal-print-controls" ${!normal.printEnabled ? 'hidden' : ''}>${number('印刷明暗强度', 'printStrength', 0, 1, 0.05)}${number('光线方位 °', 'lightAzimuth', -180, 180, 5)}${number('光线高度 °', 'lightElevation', 5, 90, 5)}`,
    `</div>\n`,
    `      <p class="tp-note" data-normal-off-note ${!normal.printEnabled || normal.source !== 'off' ? 'hidden' : ''}>当前凹凸来源已关闭，印刷明暗暂不生效。</p>\n`,
    `    </div>\n`,
    `    <div class="tp-actions tp-normal-apply">`,
    `<button type="submit" data-normal-action="apply">应用凹凸设置</button>`,
    `<span>应用后更新三维与印刷预览</span></div>\n`,
    `  </form>`,
  ].join('');
}

export function refreshNormalDraft(host: HTMLElement): void {
  const source = host.querySelector<HTMLSelectElement>('[data-normal-field="source"]')!.value;
  const print = host.querySelector<HTMLInputElement>('[data-normal-field="printEnabled"]')!.checked;
  host.querySelectorAll<HTMLElement>('[data-normal-custom]').forEach((node) => {
    node.hidden = source !== 'normal' && source !== 'height';
  });
  host.querySelector<HTMLElement>('[data-normal-convention]')!.hidden = source !== 'normal';
  host.querySelector<HTMLElement>('[data-normal-height]')!.hidden = source !== 'height';
  host.querySelector<HTMLElement>('.tp-normal-print-controls')!.hidden = !print;
  host.querySelector<HTMLElement>('[data-normal-off-note]')!.hidden = !print || source !== 'off';
  const badge = host.querySelector<HTMLElement>('.tp-normal-badge')!;
  badge.textContent = print ? '待应用 · 开启' : '待应用 · 关闭';
  badge.classList.toggle('is-enabled', print);
  const note = host.querySelector<HTMLElement>('[data-normal-source-note]')!;
  note.textContent =
    source === 'height'
      ? '可使用灰度高度图；留空时从基础材质图估算，颜色明暗不一定等于真实高度。'
      : source === 'normal'
        ? '选择法线资源后应用；紫蓝色法线图不能作为彩色印刷图使用。'
        : source === 'off'
          ? '应用后关闭当前面的凹凸效果。'
          : '应用后使用当前材质自带法线（如有）。';
}

export function normalPanelChanges(host: HTMLElement): Record<string, unknown> {
  const value = (name: string) =>
    host.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-normal-field="${name}"]`)!;
  const source = value('source').value;
  const assetId = value('assetId').value || null;
  if (source === 'normal' && !assetId) {
    throw new Error('请先选择法线图像资源，或点击「导入法线」。');
  }
  const changes: Record<string, unknown> = {
    source,
    assetId,
    convention: value('convention').value,
    printEnabled: (value('printEnabled') as HTMLInputElement).checked,
  };
  for (const key of ['strength', 'heightMm', 'printStrength', 'lightAzimuth', 'lightElevation']) {
    const input = value(key) as HTMLInputElement;
    if (
      !input.value.trim() ||
      !Number.isFinite(Number(input.value)) ||
      Number(input.value) < Number(input.min) ||
      Number(input.value) > Number(input.max)
    ) {
      throw new Error(`${input.getAttribute('aria-label')}须为 ${input.min}–${input.max} 的有效数值`);
    }
    changes[key] = Number(input.value);
  }
  return changes;
}
