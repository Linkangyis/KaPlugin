import { escapeHtml as esc } from '../ui/fields';
import './material-library.css';
import type { Project } from '../core/types';
import { MATERIAL_PRESETS } from '../materials/presets';
import { filterMaterialPresets } from '../materials/search';
import { getMaterialSwatch } from '../render/material-swatches';

export interface MaterialLibraryOptions {
  project: Project;
  partIds: string[];
  side: 'front' | 'back' | 'both';
  execute: (name: string, args: Record<string, unknown>) => Promise<any>;
}

interface LibraryPreferences {
  search: string;
  category: string;
  scrollTop: number;
}
const preferencesByProject = new Map<string, LibraryPreferences>();
function libraryPreferences(projectId: string): LibraryPreferences {
  const preferences = preferencesByProject.get(projectId) ?? { search: '', category: 'all', scrollTop: 0 };
  // Inspector remounts after every material change. Keep only session UI choices,
  // separate from project history, and cap abandoned project entries.
  preferencesByProject.delete(projectId);
  preferencesByProject.set(projectId, preferences);
  while (preferencesByProject.size > 20) {
    preferencesByProject.delete(preferencesByProject.keys().next().value!);
  }
  return preferences;
}

/** Compact preset browser. Swatches share the renderer owned by material-swatches. */
export function mountMaterialLibrary(host: HTMLElement, options: MaterialLibraryOptions): () => void {
  const events = new AbortController();
  const preferences = libraryPreferences(options.project.id);
  let disposed = false;
  let generation = 0;
  let busy = false;
  let category = preferences.category;
  let search = preferences.search;
  let renderingSwatch = false;
  const presets = MATERIAL_PRESETS;
  const categories = [...new Set(presets.map((preset) => preset.category))];
  if (category !== 'all' && !categories.includes(category)) {
    category = preferences.category = 'all';
  }
  host.classList.add('ml-library');
  host.dataset.materialLibrary = 'true';
  host.innerHTML = [
    `<div class="ml-heading">`,
    `<strong>材质球库</strong>`,
    `<span>`,
    `${options.partIds.length ? `${options.partIds.length} 个零件 · ${options.side === 'both' ? '双面' : options.side === 'back' ? '背面' : '正面'}` : '可浏览 · 选择零件后应用'}`,
    `</span></div>\n`,
    `    <label class="ml-search">`,
    `<span>搜索</span>`,
    `<input type="search" data-material-search aria-label="搜索材质" placeholder="泥地、沙场、旧地板…" value="`,
    esc(search),
    `" maxlength="256" autocomplete="off"></label>\n`,
    `    <div class="ml-filter-row">`,
    `<label class="ml-category">`,
    `<span>分类</span>`,
    `<select data-material-category aria-label="材质分类">`,
    `<option value="all">全部材质</option>`,
    categories
      .map(
        (value) =>
          `<option value="${esc(value)}" ${value === category ? 'selected' : ''}>${esc(value)}</option>`,
      )
      .join(''),
    `</select></label>`,
    `<span class="ml-count" data-material-count aria-live="polite"></span></div>\n`,
    `    <div class="ml-presets" aria-label="内置材质球"></div>\n`,
    `    <p class="ml-source-credit">真实贴图：Poly Haven · CC0 · 已内置离线文件</p><p class="ml-hint">按真实尺寸平铺纹理。选择材质保留上方图片元素，可继续叠加招牌、污渍等图案。</p><p class="ml-status" role="status"></p>`,
  ].join('');
  const grid = host.querySelector<HTMLElement>('.ml-presets')!;
  const queue: { button: HTMLButtonElement; generation: number }[] = [];
  async function renderQueuedSwatches() {
    if (renderingSwatch || disposed) {
      return;
    }
    renderingSwatch = true;
    try {
      while (queue.length && !disposed) {
        const job = queue.shift()!;
        const { button } = job;
        if (job.generation !== generation || !button.isConnected) {
          continue;
        }
        try {
          const url = await getMaterialSwatch(button.dataset.materialPreset!);
          if (disposed || job.generation !== generation || !button.isConnected) {
            continue;
          }
          const image = document.createElement('img');
          image.src = url;
          image.alt = '';
          image.loading = 'lazy';
          button.querySelector('.ml-sphere')?.replaceChildren(image);
        } catch {
          button.querySelector('.ml-loading')?.remove();
        }
      }
    } finally {
      renderingSwatch = false;
    }
  }
  function enqueue(button: HTMLButtonElement) {
    if (button.dataset.swatchQueued || disposed) {
      return;
    }
    button.dataset.swatchQueued = 'true';
    queue.push({ button, generation });
    void renderQueuedSwatches();
  }
  const observer =
    typeof IntersectionObserver === 'undefined'
      ? undefined
      : new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (entry.isIntersecting) {
                observer!.unobserve(entry.target);
                enqueue(entry.target as HTMLButtonElement);
              }
            }
          },
          { root: grid, rootMargin: '64px 0px' },
        );
  function enqueueVisibleFallback() {
    if (observer || !grid.clientHeight) {
      return;
    }
    const bounds = grid.getBoundingClientRect();
    for (const button of grid.querySelectorAll<HTMLButtonElement>('[data-material-preset]')) {
      const card = button.getBoundingClientRect();
      if (card.bottom >= bounds.top - 64 && card.top <= bounds.bottom + 64) {
        enqueue(button);
      }
    }
  }
  function renderList(resetScroll = true) {
    generation++;
    queue.length = 0;
    observer?.disconnect();
    const matches = filterMaterialPresets(presets, category === 'all' ? undefined : category, search);
    grid.innerHTML = matches.length
      ? matches
          .map((preset) =>
            [
              `<button type="button" data-material-preset="`,
              esc(preset.id),
              `" data-material-origin="${preset.scan ? 'scan' : 'procedural'}" class="ml-preset" title="`,
              esc(
                [
                  preset.label,
                  preset.description || preset.category,
                  preset.scan
                    ? `${preset.source?.provider} · ${preset.source?.license} · ${preset.scan.color.width} × ${preset.scan.color.height} 原始色图`
                    : '',
                  preset.tags?.join(' · '),
                ]
                  .filter(Boolean)
                  .join('\n'),
              ),
              `" ${!options.partIds.length || busy ? 'disabled' : ''}>`,
              `<span class="ml-sphere">`,
              `<span class="ml-loading"></span></span>`,
              `<span>${esc(preset.label || preset.id)}</span></button>`,
            ].join(''),
          )
          .join('')
      : '<p class="ml-empty">没有匹配的材质，请更换关键词或分类。</p>';
    grid.scrollTop = resetScroll ? 0 : preferences.scrollTop;
    preferences.scrollTop = grid.scrollTop;
    host.querySelector<HTMLElement>('[data-material-count]')!.textContent =
      `${matches.length} / ${presets.length} 款`;
    if (observer) {
      for (const button of grid.querySelectorAll('[data-material-preset]')) {
        observer.observe(button);
      }
    } else {
      enqueueVisibleFallback();
    }
  }
  grid.addEventListener(
    'scroll',
    () => {
      preferences.scrollTop = grid.scrollTop;
      enqueueVisibleFallback();
    },
    { signal: events.signal, passive: true },
  );
  host.addEventListener(
    'input',
    (event) => {
      const target = event.target as HTMLInputElement;
      if (target.matches('[data-material-search]')) {
        search = preferences.search = target.value;
        renderList();
      }
    },
    { signal: events.signal },
  );
  host.addEventListener(
    'change',
    (event) => {
      const target = event.target as HTMLSelectElement;
      if (target.matches('[data-material-category]')) {
        category = preferences.category = target.value;
        renderList();
      }
    },
    { signal: events.signal },
  );
  host.addEventListener(
    'click',
    (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>('[data-material-preset]');
      if (!button || button.disabled || busy || !options.partIds.length) {
        return;
      }
      busy = true;
      host.querySelectorAll<HTMLButtonElement>('button').forEach((item) => {
        item.disabled = true;
      });
      const status = host.querySelector<HTMLElement>('.ml-status')!;
      status.textContent = '正在应用材质…';
      status.classList.remove('is-error');
      void (async () => {
        try {
          const latest = await options.execute('kap_project_get', { projectId: options.project.id });
          await options.execute('kap_material_preset_apply', {
            projectId: options.project.id,
            expectedRevision: latest.project.revision,
            presetId: button.dataset.materialPreset,
            partIds: options.partIds,
            side: options.side,
          });
          if (!disposed) {
            status.textContent = '材质已应用，三维与印刷同步。';
          }
        } catch (error) {
          if (!disposed) {
            status.textContent = error instanceof Error ? error.message : String(error);
            status.classList.add('is-error');
          }
        } finally {
          busy = false;
          if (!disposed) {
            host.querySelectorAll<HTMLButtonElement>('button').forEach((item) => {
              item.disabled = !options.partIds.length;
            });
          }
        }
      })();
    },
    { signal: events.signal },
  );
  renderList(false);
  return () => {
    if (disposed) {
      return;
    }
    preferences.scrollTop = grid.scrollTop;
    disposed = true;
    generation++;
    queue.length = 0;
    observer?.disconnect();
    events.abort();
    host.replaceChildren();
  };
}
