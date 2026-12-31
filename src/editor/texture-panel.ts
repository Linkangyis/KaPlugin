import { escapeHtml as esc } from '../ui/fields';
import './texture-panel.css';
import { pickInput } from '../bridge/application-paths';
import { EditorError } from '../core/types';
import type { Material, Part, Project, TextureFilters, TextureLayer, Vec2 } from '../core/types';
import { createPrintCanvas } from '../io/render-exports';
import { fileDataUrl } from '../io/project';
import { bounds2 } from '../render/geometry';
import { readTexturePlacement } from '../render/textures';
import { DEFAULT_TEXTURE_FILTERS, readTextureFilters } from '../render/texture-filters';
import { mountMaterialLibrary } from './material-library';
import { applyTextureFilesAsLayers } from './texture-layer-import';
import { getMaterialPreset } from '../materials/presets';
import { DEFAULT_NORMAL_MAP } from '../core/normal-maps';
import { applyNormalMapFileToPart } from '../io/normal-map-import';
import { normalPanelHTML, normalPanelChanges, refreshNormalDraft } from './normal-panel';

export interface TexturePanelOptions {
  project: Project;
  part: Part | null;
  execute: (name: string, args: Record<string, unknown>) => Promise<any>;
  showPreview: (title: string, html: string) => void;
}
type Side = 'front' | 'back';
interface PanelSession {
  side: Side;
  mode: 'base' | 'layers' | 'normal';
  selectedLayer: string | null;
  busy: boolean;
  message: string;
  error: boolean;
  listeners: Set<() => void>;
}
const sessions = new Map<string, PanelSession>();
const thumbnailCache = new Map<string, string>();

const sourceBack = (part: Part, side: Side) => (side === 'back') !== !!part.flipPrint;
function getSession(key: string): PanelSession {
  let session = sessions.get(key);
  if (!session) {
    session = {
      side: 'front',
      mode: 'base',
      selectedLayer: null,
      busy: false,
      message: '',
      error: false,
      listeners: new Set(),
    };
    sessions.set(key, session);
  }
  if (sessions.size > 200) {
    for (const [id, item] of sessions) {
      if (id !== key && !item.busy && !item.listeners.size) {
        sessions.delete(id);
        if (sessions.size <= 160) {
          break;
        }
      }
    }
  }
  return session;
}
function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('图像无法解码，请换用有效的 PNG、JPEG 或 WebP'));
    image.src = url;
  });
}
async function currentPartMaterial(
  projectId: string,
  partId: string,
  execute: TexturePanelOptions['execute'],
) {
  const result = await execute('kap_project_get', { projectId });
  const project = result.project as Project;
  const part = project.parts.find((p) => p.id === partId);
  if (!part) {
    throw new Error('纸片已被删除');
  }
  if (part.locked) {
    throw new Error('纸片已锁定');
  }
  const material = project.materials.find((m) => m.id === part.materialId);
  if (!material) {
    throw new Error('纸片的材质不存在');
  }
  return { project, part, material };
}
async function applyPartMaterial(
  projectId: string,
  partId: string,
  changes: Partial<Material>,
  back: boolean,
  execute: TexturePanelOptions['execute'],
): Promise<string> {
  const latest = await currentPartMaterial(projectId, partId, execute);
  const source = latest.material;
  const legacyBack = readTexturePlacement(source, true);
  // Freeze legacy fallback on first front edit, keeping the opposite face still.
  const patch: Partial<Material> = !back
    ? {
        backTextureScale: legacyBack.scale,
        backTextureOffset: legacyBack.offset,
        backTextureRotation: legacyBack.rotation,
        ...changes,
      }
    : changes;
  if (latest.project.parts.some((p) => p.id !== partId && p.materialId === source.id)) {
    const { id: _id, ...copy } = source;
    const created = await execute('kap_material_create', {
      projectId,
      expectedRevision: latest.project.revision,
      ...copy,
      name: `${latest.part.code || latest.part.name} · ${source.name}`.slice(0, 256),
      ...patch,
    });
    try {
      await execute('kap_material_assign', {
        projectId,
        expectedRevision: created.revision,
        materialId: created.id,
        partIds: [partId],
      });
    } catch (error) {
      try {
        await execute('kap_material_delete', { projectId, materialId: created.id });
      } catch {
        /* Domain layer protects an intervening reference. */
      }
      throw error;
    }
    return created.id;
  }
  await execute('kap_material_update', {
    projectId,
    expectedRevision: latest.project.revision,
    materialId: source.id,
    changes: patch,
  });
  return source.id;
}
/** Shared entry point for the inspector, canvas drops and file-menu imports. */
export async function applyTextureFileToPart(
  projectId: string,
  partId: string,
  file: File,
  side: Side,
  execute: TexturePanelOptions['execute'],
  expectedRevision?: number,
) {
  if (file.size > 20 * 1024 * 1024) {
    throw new Error('图片不能超过20MB');
  }
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const mime =
    bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71
      ? 'image/png'
      : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
        ? 'image/jpeg'
        : String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
            String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
          ? 'image/webp'
          : null;
  if (!mime) {
    throw new Error('只支持有效的 PNG、JPEG 或 WebP 图片');
  }
  const normalized = new File([file], file.name, { type: mime });
  const dataUrl = await fileDataUrl(normalized);
  const image = await loadImage(dataUrl);
  if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 64_000_000) {
    throw new Error('图像像素过大，请缩小到6400万像素以内');
  }
  const { project, part, material } = await currentPartMaterial(projectId, partId, execute);
  if (expectedRevision !== undefined && expectedRevision !== project.revision) {
    throw new EditorError('REVISION_CONFLICT', '导入期间工程已改变', {
      expectedRevision,
      actualRevision: project.revision,
    });
  }
  const back = sourceBack(part, side);
  const legacy = readTexturePlacement(material, true);
  const asset = { $ref: 'image' };
  const changes = back
    ? { backTextureAssetId: asset }
    : {
        textureAssetId: asset,
        backTextureScale: legacy.scale,
        backTextureOffset: legacy.offset,
        backTextureRotation: legacy.rotation,
      };
  const commands: Record<string, unknown>[] = [
    { name: 'kap_asset_create', as: 'image', args: { name: file.name.slice(0, 256), mime, dataUrl } },
  ];
  const shared = project.parts.some((p) => p.id !== partId && p.materialId === material.id);
  if (shared) {
    const { id: _id, ...copy } = material;
    commands.push(
      {
        name: 'kap_material_create',
        as: 'surface',
        args: { ...copy, name: (part.code + ' · ' + material.name).slice(0, 256), ...changes },
      },
      { name: 'kap_material_assign', args: { partIds: [partId], materialId: { $ref: 'surface' } } },
    );
  } else {
    commands.push({ name: 'kap_material_update', args: { materialId: material.id, changes } });
  }
  const result = await execute('kap_batch', {
    projectId,
    expectedRevision: project.revision,
    commands,
    compact: true,
  });
  return {
    projectId,
    partId,
    assetId: result.idMap.image as string,
    materialId: result.idMap.surface ?? material.id,
    side,
    revision: result.revision,
  };
}

/** Uses exactly the production artwork generator, then clips its physical face. */
export async function renderClippedTexture(
  project: Project,
  part: Part,
  side: Side,
  maxPixels = 640,
): Promise<HTMLCanvasElement> {
  const b = bounds2(part);
  const dpi = Math.min(240, (maxPixels / Math.max(b.width, b.height)) * 25.4);
  const artwork = await createPrintCanvas(project, part, side, b.width, b.height, dpi, 'preview');
  const canvas = document.createElement('canvas');
  canvas.width = artwork.width;
  canvas.height = artwork.height;
  const ctx = canvas.getContext('2d')!;
  ctx.beginPath();
  for (const ring of [part.outline, ...part.holes]) {
    ring.forEach((point, i) => {
      const x = ((side === 'front' ? point[0] - b.x : b.x + b.width - point[0]) / b.width) * canvas.width;
      const y = ((b.y + b.height - point[1]) / b.height) * canvas.height;
      if (i) {
        ctx.lineTo(x, y);
      } else {
        ctx.moveTo(x, y);
      }
    });
    ctx.closePath();
  }
  ctx.save();
  ctx.clip('evenodd');
  ctx.drawImage(artwork, 0, 0);
  ctx.restore();
  artwork.width = artwork.height = 1;
  return canvas;
}

export function mountTexturePanel(host: HTMLElement, options: TexturePanelOptions): () => void {
  const { project, part, execute, showPreview } = options;
  host.classList.add('tp-panel');
  host.dataset.texturePanel = 'true';
  if (!part) {
    host.innerHTML =
      '<div class="tp-heading">纸片贴图</div><p class="tp-empty">选择一张纸片，编辑正面和背面的印刷图。</p>';
    return () => {
      host.replaceChildren();
    };
  }
  const material = project.materials.find((m) => m.id === part.materialId);
  if (!material) {
    host.innerHTML = '<p class="tp-empty">此纸片的材质不存在。</p>';
    return () => {
      host.replaceChildren();
    };
  }
  const session = getSession(`${project.id}:${part.id}`);
  const events = new AbortController();
  const signal = events.signal;
  let disposed = false;
  let previewGeneration = 0;
  let chromeGeneration = 0;
  let filterPreviewTimer = 0;
  let layerPreviewTimer = 0;
  let libraryCleanup: (() => void) | undefined;
  let previewRunning = false;
  let previewPending: Project | undefined;
  let renderedSession = '';
  let drag:
    | {
        pointerId: number;
        x: number;
        y: number;
        layer: TextureLayer;
        draft: TextureLayer;
        scale: number;
        resize: boolean;
        side: Side;
      }
    | undefined;
  let ignorePreviewClick = false;
  host.dataset.partId = part.id;
  host.dataset.materialId = material.id;
  const notify = () => {
    for (const listener of session.listeners) {
      listener();
    }
  };
  function status() {
    if (disposed) {
      return;
    }
    host.classList.toggle('is-busy', session.busy);
    host.dataset.textureBusy = String(session.busy);
    host
      .querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>('input,button,select')
      .forEach((control) => {
        control.disabled = session.busy || part!.locked;
      });
    host.querySelectorAll<HTMLButtonElement>('[data-layer-action]').forEach((control) => {
      const action = control.dataset.layerAction;
      control.disabled ||=
        action === 'import'
          ? layers().length >= 32
          : !selected() || (action === 'duplicate' && layers().length >= 32);
    });
    const message = host.querySelector<HTMLElement>('.tp-status');
    if (message) {
      message.textContent = part!.locked
        ? '纸片已锁定，请先在层级中解锁。'
        : session.message || '拖入图片，或从资源中选择。';
      message.classList.toggle('is-error', session.error);
    }
  }
  function sessionChanged() {
    if (disposed) {
      return;
    }
    if (renderedSession !== `${session.side}:${session.mode}:${session.selectedLayer}`) {
      render();
    } else {
      status();
    }
  }
  session.listeners.add(sessionChanged);
  async function work(operation: () => Promise<void>, success = '贴图已更新，三维与生产印刷同步。') {
    if (session.busy || part!.locked) {
      return;
    }
    session.busy = true;
    session.error = false;
    session.message = '正在应用贴图…';
    notify();
    try {
      await operation();
      session.message = success;
    } catch (error) {
      session.error = true;
      session.message = error instanceof Error ? error.message : String(error);
    } finally {
      session.busy = false;
      notify();
    }
  }
  async function current(): Promise<{ project: Project; part: Part; material: Material }> {
    return currentPartMaterial(project.id, part!.id, execute);
  }
  async function applyChanges(changes: Partial<Material>, back: boolean) {
    await applyPartMaterial(project.id, part!.id, changes, back, execute);
  }
  function placementPatch(scale: Vec2, offset: Vec2, rotation: number, back: boolean): Partial<Material> {
    return back
      ? { backTextureScale: scale, backTextureOffset: offset, backTextureRotation: rotation }
      : { textureScale: scale, textureOffset: offset, textureRotation: rotation };
  }
  async function importFile(file: File, side: Side) {
    await applyTextureFileToPart(project.id, part!.id, file, side, execute);
  }
  async function applyNormal(changes: Record<string, unknown>, side = session.side) {
    const latest = await current();
    await execute('kap_part_normal_set', {
      projectId: project.id,
      partId: part!.id,
      side,
      changes,
      expectedRevision: latest.project.revision,
    });
  }
  const normalSuccess = '凹凸设置已应用；只有开启「印刷明暗」时才会改变印刷图。';
  const layers = (m: Material = material!, side = session.side): TextureLayer[] =>
    (sourceBack(part!, side) ? m.backTextureLayers : m.textureLayers) || [];
  const selected = () => layers().find((layer) => layer.id === session.selectedLayer);
  function previewLayer(layer: TextureLayer) {
    const key = sourceBack(part!, session.side) ? 'backTextureLayers' : 'textureLayers';
    const adjusted = { ...material!, [key]: layers().map((item) => (item.id === layer.id ? layer : item)) };
    void refreshPreview({
      ...project,
      materials: project.materials.map((item) => (item.id === adjusted.id ? adjusted : item)),
    });
  }
  async function layerCommand(name: string, args: Record<string, unknown>, side = session.side) {
    const latest = await current();
    return execute(name, {
      projectId: project.id,
      expectedRevision: latest.project.revision,
      partId: part!.id,
      side,
      ...args,
    });
  }
  async function addFiles(files: File[], side: Side) {
    session.mode = 'layers';
    const result = await applyTextureFilesAsLayers(project.id, part!.id, files, side, execute);
    session.selectedLayer = result.layerIds.at(-1) || null;
  }
  function releaseCanvases(root: Element | null) {
    root?.querySelectorAll('canvas').forEach((canvas) => {
      canvas.width = canvas.height = 1;
    });
  }
  function updateLayerOutline(layer = selected()) {
    const overlay = host.querySelector<HTMLElement>('.tp-layer-outline');
    const canvas = host.querySelector<HTMLCanvasElement>('.tp-artwork');
    const preview = host.querySelector<HTMLElement>('.tp-preview');
    if (!overlay || !canvas || !preview) {
      return;
    }
    overlay.hidden = session.mode !== 'layers' || !layer;
    if (!layer) {
      return;
    }
    const b = bounds2(part!);
    const rect = canvas.getBoundingClientRect();
    const parent = preview.getBoundingClientRect();
    const scale = rect.width / b.width;
    overlay.style.left = `${rect.left - parent.left + rect.width / 2 + layer.position[0] * scale}px`;
    overlay.style.top = `${rect.top - parent.top + rect.height / 2 - layer.position[1] * scale}px`;
    overlay.style.width = `${layer.size[0] * scale}px`;
    overlay.style.height = `${layer.size[1] * scale}px`;
    overlay.style.transform = `translate(-50%,-50%) rotate(${layer.rotation}deg)`;
  }
  async function refreshPreview(previewProject: Project = project) {
    if (previewRunning) {
      previewPending = previewProject;
      return;
    }
    previewRunning = true;
    const generation = ++previewGeneration;
    const side = session.side;
    host.dataset.previewState = 'loading';
    try {
      const canvas = await renderClippedTexture(previewProject, part!, side);
      if (disposed || generation !== previewGeneration) {
        canvas.width = canvas.height = 1;
        return;
      }
      canvas.className = 'tp-artwork';
      canvas.dataset.textureSide = side;
      canvas.setAttribute('aria-label', `${part!.code} ${side === 'front' ? '正面' : '背面'}贴图裁切预览`);
      const target = host.querySelector('.tp-preview-image');
      releaseCanvases(target);
      target?.replaceChildren(canvas);
      host.dataset.previewState = 'ready';
      updateLayerOutline(drag?.draft);
    } catch (error) {
      if (disposed || generation !== previewGeneration) {
        return;
      }
      host.dataset.previewState = 'error';
      const message = host.querySelector('.tp-preview-image');
      if (message) {
        message.textContent = error instanceof Error ? error.message : String(error);
      }
    } finally {
      previewRunning = false;
      if (!disposed && previewPending) {
        const next = previewPending;
        previewPending = undefined;
        void refreshPreview(next);
      }
    }
  }
  function render() {
    libraryCleanup?.();
    libraryCleanup = undefined;
    releaseCanvases(host);
    previewGeneration++;
    const chrome = ++chromeGeneration;
    const back = sourceBack(part!, session.side);
    const placement = readTexturePlacement(material!, back);
    const assetId = back ? material!.backTextureAssetId : material!.textureAssetId;
    const asset = project.assets.find((a) => a.id === assetId);
    const bounds = bounds2(part!);
    const filters = readTextureFilters(material!, back);
    const preset = getMaterialPreset(back ? material!.backPresetId : material!.presetId);
    const period = (back ? material!.backTexturePeriodMm : material!.texturePeriodMm) || preset?.tileSizeMm;
    const currentLayers = layers();
    if (!currentLayers.some((layer) => layer.id === session.selectedLayer)) {
      session.selectedLayer = currentLayers.at(-1)?.id || null;
    }
    const layer = selected();
    const layerInput = (label: string, field: string, value: number, min?: number, max?: number) =>
      [
        `<label>`,
        `<span>${label}</span>`,
        `<input type="number" data-layer-field="${field}" aria-label="图片${label}" value="${+value.toFixed(3)}" step="${field === 'rotation' ? 1 : 0.1}" ${min !== undefined ? `min="${min}"` : ''} ${max !== undefined ? `max="${max}"` : ''}></label>`,
      ].join('');
    const input = (label: string, name: string, value: number, min: number, max: number, step: number) =>
      `<label><span>${label}</span><input data-texture-control="${name}" type="number" value="${+value.toFixed(4)}" min="${min}" max="${max}" step="${step}"></label>`;
    const filterInput = (label: string, name: keyof TextureFilters) =>
      [
        `<div class="tp-filter-row">`,
        `<span>${label}</span>`,
        `<input type="range" data-texture-filter="${name}" aria-label="${label}滑块" min="0" max="300" step="1" value="${Math.round(filters[name] * 100)}">`,
        `<label class="tp-filter-value">`,
        `<input type="number" data-texture-filter="${name}" aria-label="${label}百分比" min="0" max="300" step="1" value="${+(filters[name] * 100).toFixed(2)}">`,
        `<span>%</span></label></div>`,
      ].join('');
    host.innerHTML = [
      `<div class="tp-heading">`,
      `<span>纸片贴图</span>`,
      `<small>${esc(part!.code)} · ${bounds.width.toFixed(1)} × ${bounds.height.toFixed(1)} mm</small></div>\n`,
      `      <div class="tp-tabs" role="tablist" aria-label="纸片正反面">`,
      `<button type="button" role="tab" data-texture-side="front" aria-selected="${session.side === 'front'}">正面</button>`,
      `<button type="button" role="tab" data-texture-side="back" aria-selected="${session.side === 'back'}">背面</button></div>\n`,
      `      <div class="tp-mode-tabs" role="tablist" aria-label="贴图编辑模式">`,
      `<button type="button" data-texture-mode="base" aria-selected="${session.mode === 'base'}">基础材质</button>`,
      `<button type="button" data-texture-mode="layers" aria-selected="${session.mode === 'layers'}">图片元素 `,
      `<small>${currentLayers.length}</small></button>`,
      `<button type="button" data-texture-mode="normal" aria-selected="${session.mode === 'normal'}">凹凸 / 印刷</button></div>\n`,
      `      <div class="tp-drop-zone" data-texture-drop>`,
      `<button type="button" class="tp-preview ${session.mode === 'layers' ? 'is-layer-editing' : ''}" data-texture-action="preview" title="${session.mode === 'layers' ? '拖动蓝色框移动图片，拖动角点缩放' : '放大印刷图预览'}">`,
      `<span class="tp-preview-image">正在生成纸片预览…</span>`,
      `<span class="tp-layer-outline" hidden>`,
      `<span class="tp-layer-handle" data-layer-resize></span></span>`,
      `<span class="tp-preview-zoom">放大 ↗</span></button>`,
      `<div class="tp-drop-hint">`,
      `${session.mode === 'normal' ? '印刷图预览 · 三维凹凸请在视口旋转查看' : '可同时拖入多张图片，独立叠加 · 每张最大 20 MB'}`,
      `</div></div>\n`,
      `      <div class="tp-layer-section" ${session.mode !== 'layers' ? 'hidden' : ''}>`,
      `<div class="tp-layer-toolbar">`,
      `<button type="button" data-layer-action="import">＋ 添加图片</button>`,
      `<span>${currentLayers.length} / 32</span>`,
      `<input type="file" data-layer-files multiple accept="image/png,image/jpeg,image/webp" hidden></div>\n`,
      `      <div class="tp-layer-list" role="list" aria-label="图片元素，从上到下">`,
      `${
        [...currentLayers]
          .reverse()
          .map((item) =>
            [
              `<div class="tp-layer-row ${item.id === session.selectedLayer ? 'is-selected' : ''}" draggable="true" data-layer-id="`,
              esc(item.id),
              `" role="listitem">`,
              `<button type="button" class="tp-layer-eye" data-layer-toggle="`,
              esc(item.id),
              `" title="${item.visible ? '隐藏图片' : '显示图片'}" aria-label="${item.visible ? '隐藏' : '显示'} `,
              esc(item.name),
              `">${item.visible ? '●' : '○'}</button>`,
              `<button type="button" class="tp-layer-select" data-layer-select="${esc(item.id)}">`,
              `<img data-layer-thumbnail="${esc(item.assetId)}" alt="">`,
              `<span>${esc(item.name)}</span></button></div>`,
            ].join(''),
          )
          .join('') ||
        '<p class="tp-note">在材质上叠加招牌、木梁或污渍。每张图片只贴一次，透明区域露出下层。</p>'
      }`,
      `</div>\n`,
      `      <div class="tp-layer-actions">`,
      `<button type="button" data-layer-action="duplicate" ${!layer ? 'disabled' : ''}>复制</button>`,
      `<button type="button" data-layer-action="delete" ${!layer ? 'disabled' : ''}>删除</button>`,
      `<button type="button" data-layer-action="up" ${!layer ? 'disabled' : ''}>上移</button>`,
      `<button type="button" data-layer-action="down" ${!layer ? 'disabled' : ''}>下移</button></div>\n`,
      `      <label class="tp-resource">`,
      `<span>已有资源</span>`,
      `<select data-layer-resource aria-label="添加已有图片资源">`,
      `<option value="">选择后添加为图片元素…</option>`,
      project.assets.map((item) => `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join(''),
      `</select></label>\n      `,
      layer
        ? [
            `<form class="tp-layer-form" data-layer-form>`,
            `<label class="tp-layer-name">`,
            `<span>图片名称</span>`,
            `<input data-layer-field="name" value="${esc(layer.name)}" maxlength="256"></label>`,
            `<div class="tp-controls">`,
            layerInput('横向位置 mm', 'x', layer.position[0]),
            layerInput('纵向位置 mm', 'y', layer.position[1]),
            layerInput('宽度 mm', 'width', layer.size[0], 0.01),
            layerInput('高度 mm', 'height', layer.size[1], 0.01),
            layerInput('旋转 °', 'rotation', layer.rotation),
            layerInput('不透明度 %', 'opacity', layer.opacity * 100, 0, 100),
            `</div>`,
            `<div class="tp-layer-checks">`,
            `<label>`,
            `<input type="checkbox" data-layer-lock-aspect checked> 保持比例</label>`,
            `<label>`,
            `<input type="checkbox" data-layer-field="flipX" ${layer.flipX ? 'checked' : ''}> 水平镜像</label>`,
            `<label>`,
            `<input type="checkbox" data-layer-field="flipY" ${layer.flipY ? 'checked' : ''}> 垂直镜像</label></div>`,
            `<label class="tp-resource">`,
            `<span>图片适配</span>`,
            `<select data-layer-field="fit">`,
            `<option value="contain" ${layer.fit === 'contain' ? 'selected' : ''}>完整显示</option>`,
            `<option value="cover" ${layer.fit === 'cover' ? 'selected' : ''}>填满并裁切</option>`,
            `<option value="stretch" ${layer.fit === 'stretch' ? 'selected' : ''}>拉伸</option></select></label>`,
            `<div class="tp-note">以当前面中心为原点，X 向右、Y 向上。拖动蓝框移动，拖动角点缩放；松开后应用。</div></form>`,
          ].join('')
        : '',
      `</div>\n`,
      `      <div class="tp-base-section" ${session.mode !== 'base' ? 'hidden' : ''}>`,
      `<details class="tp-material-library">`,
      `<summary>内置材质球</summary>`,
      `<div data-texture-material-library></div></details>\n      `,
      preset && period
        ? [
            `<div class="tp-preset-current">`,
            `<span>当前材质：${esc(preset.label)}</span>`,
            `<button type="button" data-texture-action="clear-preset">移除材质预设</button></div>`,
            `<div class="tp-controls tp-period">`,
            `<label>`,
            `<span>纹理周期宽 mm</span>`,
            `<input type="number" data-texture-period="x" min=".01" step="1" value="${period[0]}"></label>`,
            `<label>`,
            `<span>纹理周期高 mm</span>`,
            `<input type="number" data-texture-period="y" min=".01" step="1" value="${period[1]}"></label></div>`,
          ].join('')
        : '',
      `\n`,
      `      <div class="tp-file-row">`,
      `<button type="button" data-texture-action="import">导入图片…</button>`,
      `<span title="${esc(asset?.name || '')}">${esc(asset?.name || '当前为材质底色 / 程序纹理')}</span>`,
      `<input type="file" data-texture-file accept="image/png,image/jpeg,image/webp" hidden></div>\n`,
      `      <label class="tp-resource">`,
      `<span>图像资源</span>`,
      `<select data-texture-resource>`,
      `<option value="">无图片</option>`,
      project.assets
        .map(
          (a) => `<option value="${esc(a.id)}" ${a.id === assetId ? 'selected' : ''}>${esc(a.name)}</option>`,
        )
        .join(''),
      `</select></label>\n`,
      `      <form class="tp-transform" data-texture-form>`,
      `<div class="tp-controls">`,
      input('缩放 X %', 'scaleX', 100 / placement.scale[0], 0.1, 10000, 1),
      input('缩放 Y %', 'scaleY', 100 / placement.scale[1], 0.1, 10000, 1),
      input('横向偏移 %', 'offsetX', placement.offset[0] * 100, -10000, 10000, 1),
      input('纵向偏移 %', 'offsetY', placement.offset[1] * 100, -10000, 10000, 1),
      input('旋转 °', 'rotation', placement.rotation, -3600, 3600, 1),
      `</div>`,
      `<div class="tp-actions">`,
      `<button type="button" data-texture-action="cover">铺满纸片</button>`,
      `<button type="button" data-texture-action="reset">重置位置</button>`,
      `<button type="button" data-texture-action="clear">移除图片</button></div></form>\n`,
      `      <form class="tp-filters" data-texture-filters>`,
      `<div class="tp-filter-heading">`,
      `<span>贴图滤镜</span>`,
      `<button type="button" data-texture-action="reset-filters">重置滤镜</button></div>${filterInput('亮度', 'brightness')}${filterInput('对比度', 'contrast')}${filterInput('饱和度', 'saturation')}`,
      `<div class="tp-note">100% 为原始效果。拖动预览，松开应用；仅调整当前面，原图保留。${back && !asset ? ' 当前背面没有印刷图，导入后滤镜生效。' : ''}`,
      `</div></form>\n`,
      `      </div>`,
      `<div class="tp-normal-wrap" ${session.mode !== 'normal' ? 'hidden' : ''}>${normalPanelHTML(project, part!, material!, session.side)}`,
      `</div>`,
      part!.flipPrint ? '<div class="tp-note">此纸片已对调印刷正反面。</div>' : '',
      `<div class="tp-status" role="status"></div>`,
    ].join('');
    renderedSession = `${session.side}:${session.mode}:${session.selectedLayer}`;
    host.dataset.textureSide = session.side;
    host.dataset.textureMode = session.mode;
    status();
    void refreshPreview();
    const library = host.querySelector<HTMLElement>('[data-texture-material-library]')!;
    const details = host.querySelector<HTMLDetailsElement>('.tp-material-library')!;
    details.addEventListener(
      'toggle',
      () => {
        if (details.open && !libraryCleanup) {
          libraryCleanup = mountMaterialLibrary(library, {
            project,
            partIds: [part!.id],
            side: session.side,
            execute,
          });
        }
      },
      { signal },
    );
    void (async () => {
      for (const image of host.querySelectorAll<HTMLImageElement>('[data-layer-thumbnail]')) {
        if (disposed || chrome !== chromeGeneration) {
          return;
        }
        const asset = project.assets.find((item) => item.id === image.dataset.layerThumbnail);
        if (!asset) {
          continue;
        }
        const key = `${asset.id}:${asset.dataUrl.length}:${asset.dataUrl.slice(-64)}`;
        let thumbnail = thumbnailCache.get(key);
        if (!thumbnail) {
          try {
            // Embedded assets are local data, not network requests. Native CSP
            // intentionally permits only same-origin connections.
            const comma = asset.dataUrl.indexOf(',');
            const header = asset.dataUrl.slice(0, comma);
            if (comma < 0 || !/^data:image\/(png|jpeg|webp);base64$/i.test(header)) {
              continue;
            }
            const binary = atob(asset.dataUrl.slice(comma + 1));
            const bytes = new Uint8Array(binary.length);
            for (let index = 0; index < binary.length; index++) {
              bytes[index] = binary.charCodeAt(index);
            }
            const bitmap = await createImageBitmap(new Blob([bytes], { type: asset.mime }), {
              resizeWidth: 64,
              resizeQuality: 'low',
            });
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 64;
            const scale = Math.min(64 / bitmap.width, 64 / bitmap.height);
            const w = bitmap.width * scale;
            const h = bitmap.height * scale;
            canvas.getContext('2d')!.drawImage(bitmap, (64 - w) / 2, (64 - h) / 2, w, h);
            bitmap.close();
            thumbnail = canvas.toDataURL();
            canvas.width = canvas.height = 1;
            thumbnailCache.set(key, thumbnail);
            while (thumbnailCache.size > 64) {
              thumbnailCache.delete(thumbnailCache.keys().next().value!);
            }
          } catch {
            continue;
          }
        }
        if (disposed || chrome !== chromeGeneration) {
          return;
        }
        image.src = thumbnail;
      }
    })();
  }
  async function changeControls() {
    const value = (name: string) =>
      Number(host.querySelector<HTMLInputElement>(`[data-texture-control="${name}"]`)!.value);
    const scale: Vec2 = [100 / value('scaleX'), 100 / value('scaleY')];
    const offset: Vec2 = [value('offsetX') / 100, value('offsetY') / 100];
    const rotation = value('rotation');
    if (![...scale, ...offset, rotation].every(Number.isFinite) || scale.some((v) => v <= 0)) {
      throw new Error('请填写有效缩放、偏移和旋转值');
    }
    await applyChanges(
      placementPatch(scale, offset, rotation, sourceBack(part!, session.side)),
      sourceBack(part!, session.side),
    );
  }
  function filterValues(): TextureFilters {
    const values = {} as TextureFilters;
    for (const name of ['brightness', 'contrast', 'saturation'] as const) {
      const input = host.querySelector<HTMLInputElement>(
        `input[type="number"][data-texture-filter="${name}"]`,
      )!;
      if (!input.value.trim() || !input.checkValidity()) {
        throw new Error('滤镜参数须为 0–300% 的有效数值');
      }
      values[name] = Number(input.value) / 100;
      if (!Number.isFinite(values[name])) {
        throw new Error('滤镜参数须为有效数值');
      }
    }
    return values;
  }
  async function changeFilters() {
    window.clearTimeout(filterPreviewTimer);
    const back = sourceBack(part!, session.side);
    await applyChanges({ [back ? 'backTextureFilters' : 'textureFilters']: filterValues() }, back);
  }
  function layerFormValues(changedField?: string): Partial<TextureLayer> {
    const layer = selected();
    if (!layer) {
      throw new Error('请选择图片元素');
    }
    const input = (key: string) => host.querySelector<HTMLInputElement>(`[data-layer-field="${key}"]`)!;
    const number = (key: string) => {
      const field = input(key);
      if (!field.value.trim() || !field.checkValidity() || !Number.isFinite(Number(field.value))) {
        throw new Error('请填写有效图片尺寸、位置和不透明度');
      }
      return Number(field.value);
    };
    const size: Vec2 = [number('width'), number('height')];
    if (host.querySelector<HTMLInputElement>('[data-layer-lock-aspect]')?.checked) {
      if (changedField === 'width') {
        size[1] = (size[0] * layer.size[1]) / layer.size[0];
        input('height').value = String(+size[1].toFixed(3));
      }
      if (changedField === 'height') {
        size[0] = (size[1] * layer.size[0]) / layer.size[1];
        input('width').value = String(+size[0].toFixed(3));
      }
    }
    return {
      name: input('name').value,
      position: [number('x'), number('y')],
      size,
      rotation: number('rotation'),
      opacity: number('opacity') / 100,
      flipX: input('flipX').checked,
      flipY: input('flipY').checked,
      fit: input('fit').value as TextureLayer['fit'],
    };
  }
  async function changeLayer(field?: string) {
    window.clearTimeout(layerPreviewTimer);
    const layer = selected();
    if (!layer) {
      return;
    }
    await layerCommand('kap_texture_layer_update', { layerId: layer.id, changes: layerFormValues(field) });
  }
  host.addEventListener(
    'input',
    (event) => {
      const input = event.target as HTMLInputElement;
      const key = input.dataset.textureFilter;
      if (input.dataset.normalField && !session.busy && !part!.locked) {
        refreshNormalDraft(host);
        session.message = '凹凸设置尚未应用；完成后点击「应用凹凸设置」。';
        session.error = false;
        status();
        return;
      }
      if (input.dataset.layerField && !session.busy && !part!.locked) {
        window.clearTimeout(layerPreviewTimer);
        layerPreviewTimer = window.setTimeout(() => {
          try {
            const layer = selected();
            if (!disposed && layer) {
              const draft = { ...layer, ...layerFormValues(input.dataset.layerField) };
              updateLayerOutline(draft);
              previewLayer(draft);
            }
          } catch {
            /* Incomplete fields are checked on commit. */
          }
        }, 120);
        return;
      }
      if (!key || session.busy || part!.locked) {
        return;
      }
      for (const control of host.querySelectorAll<HTMLInputElement>(`[data-texture-filter="${key}"]`)) {
        if (control !== input) {
          control.value = input.value;
        }
      }
      window.clearTimeout(filterPreviewTimer);
      filterPreviewTimer = window.setTimeout(() => {
        if (disposed || session.busy) {
          return;
        }
        try {
          const back = sourceBack(part!, session.side);
          const adjusted = { ...material!, [back ? 'backTextureFilters' : 'textureFilters']: filterValues() };
          void refreshPreview({
            ...project,
            materials: project.materials.map((m) => (m.id === adjusted.id ? adjusted : m)),
          });
        } catch {
          /* An incomplete number is reported on commit, without interrupting typing. */
        }
      }, 120);
    },
    { signal },
  );
  function pickTexture(selector: string) {
    const input = host.querySelector<HTMLInputElement>(selector);
    if (input) {
      void pickInput(input, 'image').catch((error: Error) => {
        session.message = error.message;
        session.error = true;
        status();
      });
    }
  }
  host.addEventListener(
    'click',
    (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>('button');
      if (!button || button.disabled) {
        return;
      }
      if (button.dataset.textureSide) {
        session.side = button.dataset.textureSide as Side;
        render();
        return;
      }
      if (button.dataset.textureMode) {
        session.mode = button.dataset.textureMode as PanelSession['mode'];
        render();
        return;
      }
      if (button.dataset.normalAction) {
        const action = button.dataset.normalAction;
        if (action === 'import-normal' || action === 'import-height') {
          pickTexture(`[data-normal-file="${action === 'import-height' ? 'height' : 'normal'}"]`);
          return;
        }
        if (action === 'reset') {
          void work(() => applyNormal({ ...DEFAULT_NORMAL_MAP }), normalSuccess);
        }
        return;
      }
      if (button.dataset.layerSelect) {
        session.selectedLayer = button.dataset.layerSelect;
        render();
        return;
      }
      if (button.dataset.layerToggle) {
        const layer = layers().find((item) => item.id === button.dataset.layerToggle);
        if (layer) {
          void work(async () => {
            await layerCommand('kap_texture_layer_update', {
              layerId: layer.id,
              changes: { visible: !layer.visible },
            });
          });
        }
        return;
      }
      if (button.dataset.layerAction) {
        const action = button.dataset.layerAction;
        const layer = selected();
        if (action === 'import') {
          pickTexture('[data-layer-files]');
          return;
        }
        if (!layer) {
          return;
        }
        void work(async () => {
          if (action === 'duplicate') {
            const result = await layerCommand('kap_texture_layer_duplicate', { layerId: layer.id });
            session.selectedLayer = result.id;
          } else if (action === 'delete') {
            await layerCommand('kap_texture_layer_delete', { layerId: layer.id });
          } else {
            const ids = layers().map((item) => item.id);
            const index = ids.indexOf(layer.id);
            const next = index + (action === 'up' ? 1 : -1);
            if (next < 0 || next >= ids.length) {
              return;
            }
            [ids[index], ids[next]] = [ids[next], ids[index]];
            await layerCommand('kap_texture_layer_reorder', { layerIds: ids });
          }
        });
        return;
      }
      const action = button.dataset.textureAction;
      if (action === 'import') {
        pickTexture('[data-texture-file]');
        return;
      }
      if (action === 'preview') {
        if (
          ignorePreviewClick ||
          (session.mode === 'layers' && !(event.target as Element).closest('.tp-preview-zoom'))
        ) {
          ignorePreviewClick = false;
          return;
        }
        void work(async () => {
          const latest = await current();
          const side = session.side;
          const canvas = await renderClippedTexture(latest.project, latest.part, side, 1600);
          const url = canvas.toDataURL('image/png');
          canvas.width = canvas.height = 1;
          showPreview(
            `${part!.code} · ${side === 'front' ? '正面' : '背面'}印刷图`,
            `<div class="tp-large-preview"><img src="${url}" alt="${esc(part!.name)}贴图裁切预览"></div><p class="tp-large-caption">按纸片轮廓和孔洞裁切。开启「印刷明暗」时包含固定的凹凸明暗；三维视口的实时光照不直接打印。</p>`,
          );
        });
        return;
      }
      if (action === 'clear') {
        const back = sourceBack(part!, session.side);
        void work(() => applyChanges({ [back ? 'backTextureAssetId' : 'textureAssetId']: null }, back));
      }
      if (action === 'clear-preset') {
        const back = sourceBack(part!, session.side);
        void work(() => applyChanges({ [back ? 'backPresetId' : 'presetId']: null }, back));
      }
      if (action === 'reset-filters') {
        window.clearTimeout(filterPreviewTimer);
        const back = sourceBack(part!, session.side);
        void work(() =>
          applyChanges(
            { [back ? 'backTextureFilters' : 'textureFilters']: { ...DEFAULT_TEXTURE_FILTERS } },
            back,
          ),
        );
      }
      if (action === 'reset') {
        const back = sourceBack(part!, session.side);
        void work(() => applyChanges(placementPatch([1, 1], [0, 0], 0, back), back));
      }
      if (action === 'cover') {
        void work(async () => {
          const latest = await current();
          const back = sourceBack(latest.part, session.side);
          const id = back ? latest.material.backTextureAssetId : latest.material.textureAssetId;
          const asset = latest.project.assets.find((a) => a.id === id);
          if (!asset) {
            throw new Error('请先为当前面选择图片');
          }
          const image = await loadImage(asset.dataUrl);
          const b = bounds2(latest.part);
          const imageRatio = image.naturalWidth / image.naturalHeight;
          const paperRatio = b.width / b.height;
          const scale: Vec2 =
            imageRatio > paperRatio ? [paperRatio / imageRatio, 1] : [1, imageRatio / paperRatio];
          await applyChanges(placementPatch(scale, [0, 0], 0, back), back);
        });
      }
    },
    { signal },
  );
  host.addEventListener(
    'change',
    (event) => {
      const target = event.target as HTMLInputElement;
      if (target.matches('[data-normal-file]') && target.files?.[0]) {
        const file = target.files[0];
        const side = session.side;
        const source = target.dataset.normalFile as 'normal' | 'height';
        target.value = '';
        void work(async () => {
          await applyNormalMapFileToPart(project.id, part!.id, file, side, execute, { source });
        }, normalSuccess);
      } else if (target.matches('[data-normal-field]')) {
        if (!session.busy && !part!.locked) {
          refreshNormalDraft(host);
        }
      } else if (target.matches('[data-layer-files]') && target.files?.length) {
        const files = [...target.files];
        const side = session.side;
        void work(() => addFiles(files, side));
      } else if (target.matches('[data-layer-field]')) {
        void work(() => changeLayer(target.dataset.layerField));
      } else if (target.matches('[data-layer-resource]') && target.value) {
        const asset = project.assets.find((item) => item.id === target.value);
        if (asset) {
          void work(async () => {
            const result = await layerCommand('kap_texture_layer_add', {
              assetId: asset.id,
              name: asset.name,
            });
            session.selectedLayer = result.id;
          });
        }
      } else if (target.matches('[data-texture-period]')) {
        void work(async () => {
          const controls = [...host.querySelectorAll<HTMLInputElement>('[data-texture-period]')];
          if (controls.some((input) => !input.value.trim() || !input.checkValidity())) {
            throw new Error('纹理周期必须大于 0 mm');
          }
          const period = controls.map((input) => Number(input.value)) as Vec2;
          const back = sourceBack(part!, session.side);
          await applyChanges({ [back ? 'backTexturePeriodMm' : 'texturePeriodMm']: period }, back);
        });
      } else if (target.matches('[data-texture-file]') && target.files?.[0]) {
        const file = target.files[0];
        const side = session.side;
        void work(() => importFile(file, side));
      } else if (target.matches('[data-texture-resource]')) {
        const back = sourceBack(part!, session.side);
        void work(() =>
          applyChanges({ [back ? 'backTextureAssetId' : 'textureAssetId']: target.value || null }, back),
        );
      } else if (target.matches('[data-texture-control]')) {
        void work(changeControls);
      } else if (target.matches('[data-texture-filter]')) {
        void work(changeFilters);
      }
    },
    { signal },
  );
  host.addEventListener(
    'submit',
    (event) => {
      if ((event.target as Element).matches('[data-texture-form]')) {
        event.preventDefault();
        event.stopPropagation();
        void work(changeControls);
      }
    },
    { signal },
  );
  host.addEventListener(
    'submit',
    (event) => {
      if ((event.target as Element).matches('[data-texture-filters]')) {
        event.preventDefault();
        event.stopPropagation();
        void work(changeFilters);
      }
    },
    { signal },
  );
  host.addEventListener(
    'submit',
    (event) => {
      if ((event.target as Element).matches('[data-layer-form]')) {
        event.preventDefault();
        event.stopPropagation();
        void work(() => changeLayer());
      }
    },
    { signal },
  );
  host.addEventListener(
    'submit',
    (event) => {
      if ((event.target as Element).matches('[data-normal-form]')) {
        event.preventDefault();
        event.stopPropagation();
        void work(() => applyNormal(normalPanelChanges(host)), normalSuccess);
      }
    },
    { signal },
  );
  host.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0) {
        return;
      }
      const layer = selected();
      const target = event.target as Element;
      if (
        !layer ||
        session.mode !== 'layers' ||
        session.busy ||
        part!.locked ||
        !target.closest('.tp-layer-outline')
      ) {
        return;
      }
      const canvas = host.querySelector<HTMLCanvasElement>('.tp-artwork');
      if (!canvas) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      host.setPointerCapture(event.pointerId);
      drag = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        layer: structuredClone(layer),
        draft: structuredClone(layer),
        scale: canvas.getBoundingClientRect().width / bounds2(part!).width,
        resize: !!target.closest('[data-layer-resize]'),
        side: session.side,
      };
      ignorePreviewClick = true;
    },
    { signal },
  );
  host.addEventListener(
    'pointermove',
    (event) => {
      if (!drag || event.pointerId !== drag.pointerId) {
        return;
      }
      const dx = (event.clientX - drag.x) / drag.scale;
      const dy = (event.clientY - drag.y) / drag.scale;
      if (drag.resize) {
        const angle = (drag.layer.rotation * Math.PI) / 180;
        const localX = dx * Math.cos(angle) + dy * Math.sin(angle);
        const localY = -dx * Math.sin(angle) + dy * Math.cos(angle);
        const width = Math.max(0.1, drag.layer.size[0] + 2 * localX);
        const height = Math.max(0.1, drag.layer.size[1] + 2 * localY);
        drag.draft.size = host.querySelector<HTMLInputElement>('[data-layer-lock-aspect]')?.checked
          ? [width, (width * drag.layer.size[1]) / drag.layer.size[0]]
          : [width, height];
      } else {
        drag.draft.position = [drag.layer.position[0] + dx, drag.layer.position[1] - dy];
      }
      updateLayerOutline(drag.draft);
      for (const [key, value] of Object.entries({
        x: drag.draft.position[0],
        y: drag.draft.position[1],
        width: drag.draft.size[0],
        height: drag.draft.size[1],
      })) {
        const input = host.querySelector<HTMLInputElement>(`[data-layer-field="${key}"]`);
        if (input) {
          input.value = String(+value.toFixed(3));
        }
      }
      if (!layerPreviewTimer) {
        layerPreviewTimer = window.setTimeout(() => {
          layerPreviewTimer = 0;
          if (drag && !disposed) {
            previewLayer(drag.draft);
          }
        }, 70);
      }
    },
    { signal },
  );
  function endDrag(event: PointerEvent, cancel: boolean) {
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    const completed = drag;
    drag = undefined;
    window.clearTimeout(layerPreviewTimer);
    layerPreviewTimer = 0;
    if (host.hasPointerCapture(event.pointerId)) {
      host.releasePointerCapture(event.pointerId);
    }
    if (cancel) {
      updateLayerOutline();
      void refreshPreview();
      return;
    }
    if (
      completed.draft.position.every((value, index) => value === completed.layer.position[index]) &&
      completed.draft.size.every((value, index) => value === completed.layer.size[index])
    ) {
      return;
    }
    void work(async () => {
      await layerCommand(
        'kap_texture_layer_update',
        {
          layerId: completed.layer.id,
          changes: { position: completed.draft.position, size: completed.draft.size },
        },
        completed.side,
      );
    });
  }
  host.addEventListener('pointerup', (event) => endDrag(event, false), { signal });
  host.addEventListener('pointercancel', (event) => endDrag(event, true), { signal });
  host.addEventListener(
    'dragstart',
    (event) => {
      const row = (event.target as Element).closest<HTMLElement>('[data-layer-id]');
      if (row && !session.busy && !part!.locked) {
        event.dataTransfer?.setData('text/x-kap-layer', row.dataset.layerId!);
      }
    },
    { signal },
  );
  host.addEventListener(
    'dragover',
    (event) => {
      event.preventDefault();
      event.stopPropagation();
      host.classList.add('is-drag-over');
    },
    { signal },
  );
  host.addEventListener(
    'dragleave',
    (event) => {
      if (!host.contains(event.relatedTarget as Node)) {
        host.classList.remove('is-drag-over');
      }
    },
    { signal },
  );
  host.addEventListener(
    'drop',
    (event) => {
      event.preventDefault();
      event.stopPropagation();
      host.classList.remove('is-drag-over');
      const layerId = event.dataTransfer?.getData('text/x-kap-layer');
      const row = (event.target as Element).closest<HTMLElement>('[data-layer-id]');
      if (layerId && row) {
        const ids = layers().map((item) => item.id);
        const from = ids.indexOf(layerId);
        const to = ids.indexOf(row.dataset.layerId!);
        if (from >= 0 && to >= 0 && from !== to) {
          ids.splice(from, 1);
          ids.splice(to, 0, layerId);
          void work(async () => {
            await layerCommand('kap_texture_layer_reorder', { layerIds: ids });
          });
        }
        return;
      }
      const files = event.dataTransfer?.files;
      if (!files?.length) {
        return;
      }
      if (session.mode === 'normal') {
        const side = session.side;
        const source =
          host.querySelector<HTMLSelectElement>('[data-normal-field="source"]')?.value === 'height'
            ? 'height'
            : 'normal';
        void work(async () => {
          if (files.length !== 1) {
            throw new Error('凹凸贴图每次只导入一张图片。');
          }
          await applyNormalMapFileToPart(project.id, part!.id, files[0], side, execute, { source });
        }, normalSuccess);
        return;
      }
      const side = session.side;
      void work(() => addFiles([...files], side));
    },
    { signal },
  );
  render();
  const resize = new ResizeObserver(() => updateLayerOutline(drag?.draft));
  resize.observe(host);
  return () => {
    disposed = true;
    previewGeneration++;
    previewPending = undefined;
    window.clearTimeout(filterPreviewTimer);
    window.clearTimeout(layerPreviewTimer);
    libraryCleanup?.();
    resize.disconnect();
    events.abort();
    session.listeners.delete(sessionChanged);
    releaseCanvases(host);
    host.replaceChildren();
  };
}
