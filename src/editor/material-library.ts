import './material-library.css';
import type { Project } from '../core/types';
import { MATERIAL_PRESETS } from '../materials/presets';
import { getMaterialSwatch } from '../render/material-swatches';

export interface MaterialLibraryOptions {
  project: Project;
  partIds: string[];
  side: 'front' | 'back' | 'both';
  execute: (name: string, args: Record<string, unknown>) => Promise<any>;
}
const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

/** Compact preset browser. Swatches share the renderer owned by material-swatches. */
export function mountMaterialLibrary(host: HTMLElement, options: MaterialLibraryOptions): () => void {
  const events = new AbortController();
  let disposed = false, generation = 0, busy = false, category = 'all';
  const presets = MATERIAL_PRESETS as readonly { id: string; name?: string; label?: string; category: string; description?: string }[];
  const categories = [...new Set(presets.map(preset => preset.category))];
  host.classList.add('ml-library');
  host.dataset.materialLibrary = 'true';
  function render() {
    generation++;
    host.innerHTML = `<div class="ml-heading"><strong>材质球库</strong><span>${options.partIds.length ? `${options.partIds.length} 个零件 · ${options.side === 'both' ? '双面' : options.side === 'back' ? '背面' : '正面'}` : '请选择零件'}</span></div>
      <label class="ml-category"><span>分类</span><select data-material-category aria-label="材质分类"><option value="all">全部材质</option>${categories.map(value => `<option value="${esc(value)}" ${value === category ? 'selected' : ''}>${esc(value)}</option>`).join('')}</select></label>
      <div class="ml-presets" role="list" aria-label="内置材质球">${presets.filter(preset => category === 'all' || preset.category === category).map(preset => `<button type="button" data-material-preset="${esc(preset.id)}" class="ml-preset" title="${esc(preset.description || preset.name || preset.label)}" ${!options.partIds.length ? 'disabled' : ''}><span class="ml-sphere"><span class="ml-loading"></span></span><span>${esc(preset.name || preset.label || preset.id)}</span></button>`).join('')}</div>
      <p class="ml-hint">按真实尺寸平铺纹理。选择材质保留上方图片元素，可继续叠加招牌、污渍等图案。</p><p class="ml-status" role="status"></p>`;
    const current = generation;
    void (async () => {
      for (const button of host.querySelectorAll<HTMLButtonElement>('[data-material-preset]')) {
        if (disposed || current !== generation) return;
        try {
          const url = await getMaterialSwatch(button.dataset.materialPreset!);
          if (disposed || current !== generation) return;
          const image = document.createElement('img'); image.src = url; image.alt = ''; image.loading = 'lazy';
          button.querySelector('.ml-sphere')?.replaceChildren(image);
        } catch { button.querySelector('.ml-loading')?.remove(); }
      }
    })();
  }
  host.addEventListener('change', event => {
    const target = event.target as HTMLSelectElement;
    if (target.matches('[data-material-category]') && !busy) { category = target.value; render(); }
  }, { signal: events.signal });
  host.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('[data-material-preset]');
    if (!button || button.disabled || busy || !options.partIds.length) return;
    busy = true;
    host.querySelectorAll<HTMLButtonElement>('button').forEach(item => { item.disabled = true; });
    const status = host.querySelector<HTMLElement>('.ml-status')!; status.textContent = '正在应用材质…'; status.classList.remove('is-error');
    void (async () => {
      try {
        const latest = await options.execute('kap_project_get', { projectId: options.project.id });
        await options.execute('kap_material_preset_apply', { projectId: options.project.id, expectedRevision: latest.project.revision, presetId: button.dataset.materialPreset, partIds: options.partIds, side: options.side });
        if (!disposed) status.textContent = '材质已应用，三维与印刷同步。';
      } catch (error) { if (!disposed) { status.textContent = error instanceof Error ? error.message : String(error); status.classList.add('is-error'); } }
      finally { busy = false; if (!disposed) host.querySelectorAll<HTMLButtonElement>('button').forEach(item => { item.disabled = !options.partIds.length; }); }
    })();
  }, { signal: events.signal });
  render();
  return () => { disposed = true; generation++; events.abort(); host.replaceChildren(); };
}
