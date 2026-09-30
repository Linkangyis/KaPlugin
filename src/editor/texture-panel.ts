import './texture-panel.css';
import type { Material, Part, Project, TextureFilters, Vec2 } from '../core/types';
import { createPrintCanvas } from '../io/render-exports';
import { fileDataUrl } from '../io/project';
import { bounds2 } from '../render/geometry';
import { readTexturePlacement } from '../render/textures';
import { DEFAULT_TEXTURE_FILTERS, readTextureFilters } from '../render/texture-filters';

export interface TexturePanelOptions {
  project: Project; part: Part | null;
  execute: (name: string, args: Record<string, unknown>) => Promise<any>;
  showPreview: (title: string, html: string) => void;
}
type Side = 'front' | 'back';
interface PanelSession { side: Side; busy: boolean; message: string; error: boolean; listeners: Set<() => void> }
const sessions = new Map<string, PanelSession>();
const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
const sourceBack = (part: Part, side: Side) => (side === 'back') !== !!part.flipPrint;
function getSession(key: string): PanelSession {
  let session = sessions.get(key);
  if (!session) { session = { side: 'front', busy: false, message: '', error: false, listeners: new Set() }; sessions.set(key, session); }
  if (sessions.size > 200) for (const [id, item] of sessions) if (id !== key && !item.busy && !item.listeners.size) { sessions.delete(id); if (sessions.size <= 160) break; }
  return session;
}
function loadImage(url: string): Promise<HTMLImageElement> { return new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(new Error('图像无法解码，请换用有效的 PNG、JPEG 或 WebP')); image.src = url; }); }
async function currentPartMaterial(projectId: string, partId: string, execute: TexturePanelOptions['execute']) {
  const result = await execute('kap_project_get', { projectId }), project = result.project as Project;
  const part = project.parts.find(p => p.id === partId); if (!part) throw new Error('纸片已被删除'); if (part.locked) throw new Error('纸片已锁定');
  const material = project.materials.find(m => m.id === part.materialId); if (!material) throw new Error('纸片的材质不存在'); return { project, part, material };
}
async function applyPartMaterial(projectId: string, partId: string, changes: Partial<Material>, back: boolean, execute: TexturePanelOptions['execute']): Promise<string> {
  const latest = await currentPartMaterial(projectId, partId, execute), source = latest.material, legacyBack = readTexturePlacement(source, true);
  // Freeze legacy fallback on first front edit, keeping the opposite face still.
  const patch: Partial<Material> = !back ? { backTextureScale: legacyBack.scale, backTextureOffset: legacyBack.offset, backTextureRotation: legacyBack.rotation, ...changes } : changes;
  if (latest.project.parts.some(p => p.id !== partId && p.materialId === source.id)) {
    const { id: _id, ...copy } = source;
    const created = await execute('kap_material_create', { projectId, expectedRevision: latest.project.revision, ...copy, name: `${latest.part.code || latest.part.name} · ${source.name}`.slice(0, 256), ...patch });
    try { await execute('kap_material_assign', { projectId, expectedRevision: created.revision, materialId: created.id, partIds: [partId] }); }
    catch (error) { try { await execute('kap_material_delete', { projectId, materialId: created.id }); } catch { /* Domain layer protects an intervening reference. */ } throw error; }
    return created.id;
  }
  await execute('kap_material_update', { projectId, expectedRevision: latest.project.revision, materialId: source.id, changes: patch }); return source.id;
}
/** Shared entry point for the inspector, canvas drops and file-menu imports. */
export async function applyTextureFileToPart(projectId: string, partId: string, file: File, side: Side, execute: TexturePanelOptions['execute']) {
  if (file.size > 20 * 1024 * 1024) throw new Error('图片不能超过20MB');
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const mime = bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71 ? 'image/png' : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 ? 'image/jpeg' : String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP' ? 'image/webp' : null;
  if (!mime) throw new Error('只支持有效的 PNG、JPEG 或 WebP 图片');
  const normalized = new File([file], file.name, { type: mime }), dataUrl = await fileDataUrl(normalized), image = await loadImage(dataUrl);
  if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 64_000_000) throw new Error('图像像素过大，请缩小到6400万像素以内');
  const before = await currentPartMaterial(projectId, partId, execute);
  const asset = await execute('kap_asset_create', { projectId, expectedRevision: before.project.revision, name: file.name.slice(0, 256), mime, dataUrl });
  const latest = await currentPartMaterial(projectId, partId, execute), back = sourceBack(latest.part, side);
  const materialId = await applyPartMaterial(projectId, partId, { [back ? 'backTextureAssetId' : 'textureAssetId']: asset.id }, back, execute);
  return { projectId, partId, assetId: asset.id as string, materialId, side };
}

/** Uses exactly the production artwork generator, then clips its physical face. */
export async function renderClippedTexture(project: Project, part: Part, side: Side, maxPixels = 640): Promise<HTMLCanvasElement> {
  const b = bounds2(part), dpi = Math.min(240, maxPixels / Math.max(b.width, b.height) * 25.4);
  const artwork = await createPrintCanvas(project, part, side, b.width, b.height, dpi);
  const canvas = document.createElement('canvas'); canvas.width = artwork.width; canvas.height = artwork.height;
  const ctx = canvas.getContext('2d')!;
  ctx.beginPath();
  for (const ring of [part.outline, ...part.holes]) {
    ring.forEach((point, i) => {
      const x = (side === 'front' ? point[0] - b.x : b.x + b.width - point[0]) / b.width * canvas.width, y = (b.y + b.height - point[1]) / b.height * canvas.height;
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }); ctx.closePath();
  }
  ctx.save(); ctx.clip('evenodd'); ctx.drawImage(artwork, 0, 0); ctx.restore(); artwork.width = artwork.height = 1;
  return canvas;
}

export function mountTexturePanel(host: HTMLElement, options: TexturePanelOptions): () => void {
  const { project, part, execute, showPreview } = options;
  host.classList.add('tp-panel'); host.dataset.texturePanel = 'true';
  if (!part) { host.innerHTML = '<div class="tp-heading">纸片贴图</div><p class="tp-empty">选择一张纸片，编辑正面和背面的印刷图。</p>'; return () => { host.replaceChildren(); }; }
  const material = project.materials.find(m => m.id === part.materialId);
  if (!material) { host.innerHTML = '<p class="tp-empty">此纸片的材质不存在。</p>'; return () => { host.replaceChildren(); }; }
  const session = getSession(`${project.id}:${part.id}`), events = new AbortController(), signal = events.signal;
  let disposed = false, previewGeneration = 0, filterPreviewTimer = 0;
  host.dataset.partId = part.id; host.dataset.materialId = material.id;
  const notify = () => { for (const listener of session.listeners) listener(); };
  function status() {
    if (disposed) return;
    host.classList.toggle('is-busy', session.busy); host.dataset.textureBusy = String(session.busy);
    host.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>('input,button,select').forEach(control => { control.disabled = session.busy || part!.locked; });
    const message = host.querySelector<HTMLElement>('.tp-status');
    if (message) { message.textContent = part!.locked ? '纸片已锁定，请先在层级中解锁。' : session.message || '拖入图片，或从资源中选择。'; message.classList.toggle('is-error', session.error); }
  }
  session.listeners.add(status);
  async function work(operation: () => Promise<void>) {
    if (session.busy || part!.locked) return;
    session.busy = true; session.error = false; session.message = '正在应用贴图…'; notify();
    try { await operation(); session.message = '贴图已更新，三维与生产印刷同步。'; }
    catch (error) { session.error = true; session.message = error instanceof Error ? error.message : String(error); }
    finally { session.busy = false; notify(); }
  }
  async function current(): Promise<{ project: Project; part: Part; material: Material }> {
    return currentPartMaterial(project.id, part!.id, execute);
  }
  async function applyChanges(changes: Partial<Material>, back: boolean) {
    await applyPartMaterial(project.id, part!.id, changes, back, execute);
  }
  function placementPatch(scale: Vec2, offset: Vec2, rotation: number, back: boolean): Partial<Material> {
    return back ? { backTextureScale: scale, backTextureOffset: offset, backTextureRotation: rotation } : { textureScale: scale, textureOffset: offset, textureRotation: rotation };
  }
  async function importFile(file: File, side: Side) {
    await applyTextureFileToPart(project.id, part!.id, file, side, execute);
  }
  async function refreshPreview(previewProject: Project = project) {
    const generation = ++previewGeneration, side = session.side;
    host.dataset.previewState = 'loading';
    try {
      const canvas = await renderClippedTexture(previewProject, part!, side);
      if (disposed || generation !== previewGeneration) { canvas.width = canvas.height = 1; return; }
      canvas.className = 'tp-artwork'; canvas.dataset.textureSide = side; canvas.setAttribute('aria-label', `${part!.code} ${side === 'front' ? '正面' : '背面'}贴图裁切预览`);
      host.querySelector('.tp-preview-image')?.replaceChildren(canvas); host.dataset.previewState = 'ready';
    } catch (error) {
      if (disposed || generation !== previewGeneration) return;
      host.dataset.previewState = 'error'; const message = host.querySelector('.tp-preview-image'); if (message) message.textContent = error instanceof Error ? error.message : String(error);
    }
  }
  function render() {
    const back = sourceBack(part!, session.side), placement = readTexturePlacement(material!, back), assetId = back ? material!.backTextureAssetId : material!.textureAssetId;
    const asset = project.assets.find(a => a.id === assetId), bounds = bounds2(part!), filters = readTextureFilters(material!, back);
    const input = (label: string, name: string, value: number, min: number, max: number, step: number) => `<label><span>${label}</span><input data-texture-control="${name}" type="number" value="${+value.toFixed(4)}" min="${min}" max="${max}" step="${step}"></label>`;
    const filterInput = (label: string, name: keyof TextureFilters) => `<div class="tp-filter-row"><span>${label}</span><input type="range" data-texture-filter="${name}" aria-label="${label}滑块" min="0" max="300" step="1" value="${Math.round(filters[name] * 100)}"><label class="tp-filter-value"><input type="number" data-texture-filter="${name}" aria-label="${label}百分比" min="0" max="300" step="1" value="${+(filters[name] * 100).toFixed(2)}"><span>%</span></label></div>`;
    host.innerHTML = `<div class="tp-heading"><span>纸片贴图</span><small>${esc(part!.code)} · ${bounds.width.toFixed(1)} × ${bounds.height.toFixed(1)} mm</small></div>
      <div class="tp-tabs" role="tablist" aria-label="纸片正反面"><button type="button" role="tab" data-texture-side="front" aria-selected="${session.side === 'front'}">正面</button><button type="button" role="tab" data-texture-side="back" aria-selected="${session.side === 'back'}">背面</button></div>
      <div class="tp-drop-zone" data-texture-drop><button type="button" class="tp-preview" data-texture-action="preview" title="放大贴图预览"><span class="tp-preview-image">正在生成纸片预览…</span><span class="tp-preview-zoom">放大 ↗</span></button><div class="tp-drop-hint">拖入 PNG / JPEG / WebP · 最大20MB</div></div>
      <div class="tp-file-row"><button type="button" data-texture-action="import">导入图片…</button><span title="${esc(asset?.name || '')}">${esc(asset?.name || '当前为材质底色 / 程序纹理')}</span><input type="file" data-texture-file accept="image/png,image/jpeg,image/webp" hidden></div>
      <label class="tp-resource"><span>图像资源</span><select data-texture-resource><option value="">无图片</option>${project.assets.map(a => `<option value="${esc(a.id)}" ${a.id === assetId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
      <form class="tp-transform" data-texture-form><div class="tp-controls">${input('缩放 X %', 'scaleX', 100 / placement.scale[0], .1, 10000, 1)}${input('缩放 Y %', 'scaleY', 100 / placement.scale[1], .1, 10000, 1)}${input('横向偏移 %', 'offsetX', placement.offset[0] * 100, -10000, 10000, 1)}${input('纵向偏移 %', 'offsetY', placement.offset[1] * 100, -10000, 10000, 1)}${input('旋转 °', 'rotation', placement.rotation, -3600, 3600, 1)}</div><div class="tp-actions"><button type="button" data-texture-action="cover">铺满纸片</button><button type="button" data-texture-action="reset">重置位置</button><button type="button" data-texture-action="clear">移除图片</button></div></form>
      <form class="tp-filters" data-texture-filters><div class="tp-filter-heading"><span>贴图滤镜</span><button type="button" data-texture-action="reset-filters">重置滤镜</button></div>${filterInput('亮度', 'brightness')}${filterInput('对比度', 'contrast')}${filterInput('饱和度', 'saturation')}<div class="tp-note">100% 为原始效果。拖动预览，松开应用；仅调整当前面，原图保留。${back && !asset ? ' 当前背面没有印刷图，导入后滤镜生效。' : ''}</div></form>
      ${part!.flipPrint ? '<div class="tp-note">此纸片已对调印刷正反面。</div>' : ''}<div class="tp-status" role="status"></div>`;
    host.dataset.textureSide = session.side; status(); void refreshPreview();
  }
  async function changeControls() {
    const value = (name: string) => Number(host.querySelector<HTMLInputElement>(`[data-texture-control="${name}"]`)!.value);
    const scale: Vec2 = [100 / value('scaleX'), 100 / value('scaleY')], offset: Vec2 = [value('offsetX') / 100, value('offsetY') / 100], rotation = value('rotation');
    if (![...scale, ...offset, rotation].every(Number.isFinite) || scale.some(v => v <= 0)) throw new Error('请填写有效缩放、偏移和旋转值');
    await applyChanges(placementPatch(scale, offset, rotation, sourceBack(part!, session.side)), sourceBack(part!, session.side));
  }
  function filterValues(): TextureFilters {
    const values = {} as TextureFilters;
    for (const name of ['brightness', 'contrast', 'saturation'] as const) {
      const input = host.querySelector<HTMLInputElement>(`input[type="number"][data-texture-filter="${name}"]`)!;
      if (!input.value.trim() || !input.checkValidity()) throw new Error('滤镜参数须为 0–300% 的有效数值');
      values[name] = Number(input.value) / 100;
      if (!Number.isFinite(values[name])) throw new Error('滤镜参数须为有效数值');
    }
    return values;
  }
  async function changeFilters() {
    window.clearTimeout(filterPreviewTimer);
    const back = sourceBack(part!, session.side);
    await applyChanges({ [back ? 'backTextureFilters' : 'textureFilters']: filterValues() }, back);
  }
  host.addEventListener('input', event => {
    const input = event.target as HTMLInputElement, key = input.dataset.textureFilter;
    if (!key || session.busy || part!.locked) return;
    for (const control of host.querySelectorAll<HTMLInputElement>(`[data-texture-filter="${key}"]`)) if (control !== input) control.value = input.value;
    window.clearTimeout(filterPreviewTimer);
    filterPreviewTimer = window.setTimeout(() => {
      if (disposed || session.busy) return;
      try {
        const back = sourceBack(part!, session.side), adjusted = { ...material!, [back ? 'backTextureFilters' : 'textureFilters']: filterValues() };
        void refreshPreview({ ...project, materials: project.materials.map(m => m.id === adjusted.id ? adjusted : m) });
      } catch { /* An incomplete number is reported on commit, without interrupting typing. */ }
    }, 120);
  }, { signal });
  host.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button'); if (!button || button.disabled) return;
    if (button.dataset.textureSide) { session.side = button.dataset.textureSide as Side; render(); return; }
    const action = button.dataset.textureAction;
    if (action === 'import') { host.querySelector<HTMLInputElement>('[data-texture-file]')?.click(); return; }
    if (action === 'preview') {
      void work(async () => { const latest = await current(), side = session.side, canvas = await renderClippedTexture(latest.project, latest.part, side, 1600); const url = canvas.toDataURL('image/png'); canvas.width = canvas.height = 1; showPreview(`${part!.code} · ${side === 'front' ? '正面' : '背面'}贴图`, `<div class="tp-large-preview"><img src="${url}" alt="${esc(part!.name)}贴图裁切预览"></div><p class="tp-large-caption">按纸片轮廓和孔洞裁切，与三维和生产印刷共用贴图。</p>`); }); return;
    }
    if (action === 'clear') { const back = sourceBack(part!, session.side); void work(() => applyChanges({ [back ? 'backTextureAssetId' : 'textureAssetId']: null }, back)); }
    if (action === 'reset-filters') { window.clearTimeout(filterPreviewTimer); const back = sourceBack(part!, session.side); void work(() => applyChanges({ [back ? 'backTextureFilters' : 'textureFilters']: { ...DEFAULT_TEXTURE_FILTERS } }, back)); }
    if (action === 'reset') { const back = sourceBack(part!, session.side); void work(() => applyChanges(placementPatch([1, 1], [0, 0], 0, back), back)); }
    if (action === 'cover') void work(async () => {
      const latest = await current(), back = sourceBack(latest.part, session.side), id = back ? latest.material.backTextureAssetId : latest.material.textureAssetId, asset = latest.project.assets.find(a => a.id === id);
      if (!asset) throw new Error('请先为当前面选择图片');
      const image = await loadImage(asset.dataUrl), b = bounds2(latest.part), imageRatio = image.naturalWidth / image.naturalHeight, paperRatio = b.width / b.height;
      const scale: Vec2 = imageRatio > paperRatio ? [paperRatio / imageRatio, 1] : [1, imageRatio / paperRatio];
      await applyChanges(placementPatch(scale, [0, 0], 0, back), back);
    });
  }, { signal });
  host.addEventListener('change', event => {
    const target = event.target as HTMLInputElement;
    if (target.matches('[data-texture-file]') && target.files?.[0]) { const file = target.files[0], side = session.side; void work(() => importFile(file, side)); }
    else if (target.matches('[data-texture-resource]')) { const back = sourceBack(part!, session.side); void work(() => applyChanges({ [back ? 'backTextureAssetId' : 'textureAssetId']: target.value || null }, back)); }
    else if (target.matches('[data-texture-control]')) void work(changeControls);
    else if (target.matches('[data-texture-filter]')) void work(changeFilters);
  }, { signal });
  host.addEventListener('submit', event => { if ((event.target as Element).matches('[data-texture-form]')) { event.preventDefault(); event.stopPropagation(); void work(changeControls); } }, { signal });
  host.addEventListener('submit', event => { if ((event.target as Element).matches('[data-texture-filters]')) { event.preventDefault(); event.stopPropagation(); void work(changeFilters); } }, { signal });
  host.addEventListener('dragover', event => { event.preventDefault(); event.stopPropagation(); host.classList.add('is-drag-over'); }, { signal });
  host.addEventListener('dragleave', event => { if (!host.contains(event.relatedTarget as Node)) host.classList.remove('is-drag-over'); }, { signal });
  host.addEventListener('drop', event => {
    event.preventDefault(); event.stopPropagation(); host.classList.remove('is-drag-over'); const files = event.dataTransfer?.files;
    if (!files?.length) return;
    const side = session.side; void work(async () => { if (files.length !== 1) throw new Error('每次请给当前面拖入一张图片'); await importFile(files[0], side); });
  }, { signal });
  render();
  return () => { disposed = true; previewGeneration++; window.clearTimeout(filterPreviewTimer); events.abort(); session.listeners.delete(status); host.querySelectorAll('canvas').forEach(canvas => { canvas.width = canvas.height = 1; }); host.replaceChildren(); };
}
