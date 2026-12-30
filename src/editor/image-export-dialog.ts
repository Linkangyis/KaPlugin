import type { Project, PlaybackState, CameraPreset } from '../core/types';
import { planImage, type ImageRequest, type ImageContext } from '../io/image-plan';
import { installFloatingDialog, showFloatingDialog } from './floating-dialogs';
import './image-export-dialog.css';
import type { Values } from './preferences';

const esc = (value: unknown) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
  );
const field = (label: string, name: string, value: unknown, type = 'number', attributes = '') =>
  `<label class="field"><span>${label}</span><input name="${name}" type="${type}" value="${esc(value)}" ${attributes}></label>`;
const select = (label: string, name: string, value: string, options: [string, string][]) =>
  `<label class="field"><span>${label}</span><select name="${name}">${options.map(([id, title]) => `<option value="${esc(id)}"${id === value ? ' selected' : ''}>${esc(title)}</option>`).join('')}</select></label>`;

/** Owns its floating dialog and preview URL; closing cannot write files or change the project. */
export interface ImageExportDialogOptions {
  defaults?: Values;
  project: Project;
  selection: string[];
  viewportSize: { width: number; height: number };
  currentTime: number;
  playback: PlaybackState;
  camera: CameraPreset;
  currentMechanism?: ImageContext['currentMechanism'];
  preview: (request: ImageRequest) => Promise<{ _mcpImage: { data: string; mimeType: string } }>;
}
export function showImageExportDialog(options: ImageExportDialogOptions) {
  const { project, selection } = options;
  const duration = project.steps.reduce((sum, step) => sum + step.duration, 0);
  const mechanisms = project.mechanics?.mechanisms ?? [];
  const initialMode = options.currentMechanism ? 'mechanism' : 'assembly';
  const dialog = document.createElement('dialog');
  dialog.className = 'image-export-dialog';
  dialog.id = 'image-export-dialog';
  dialog.innerHTML = `<form><header><b>导出图片</b><button type="button" data-close aria-label="关闭">×</button></header><div class="image-export-fields"><div class="form-grid">${select(
    '图片格式',
    'format',
    'png',
    [
      ['png', 'PNG · 无损 / 透明'],
      ['jpeg', 'JPEG · 较小文件'],
      ['webp', 'WebP · 压缩 / 透明'],
    ],
  )}${field('压缩质量 / %', 'quality', 92, 'number', 'min="1" max="100" step="1"')}${select(
    '画面尺寸',
    'resolution',
    '1600x1200',
    [
      ['1600x1200', '1600 × 1200'],
      ['1920x1080', '1920 × 1080'],
      ['2048x2048', '2048 × 2048'],
      ['3840x2160', '3840 × 2160'],
      ['viewport', '当前画布'],
      ['custom', '自定义尺寸'],
    ],
  )}${select('导出镜头', 'cameraId', 'current', [['current', '当前视角 · 保留构图'], ['auto', '自动全景 · 完整取景'], ...project.cameras.map((camera) => [camera.id, camera.name] as [string, string])])}${field('宽度 / px', 'width', 1600, 'number', 'min="16" max="4096" step="1" required')}${field('高度 / px', 'height', 1200, 'number', 'min="16" max="4096" step="1" required')}${select(
    '姿态模式',
    'poseMode',
    initialMode,
    [
      ['assembly', '装配过程 / 完整装配'],
      ['mechanism', '机构运转 / 设计初态'],
    ],
  )}${select('实际机构', 'mechanismId', options.currentMechanism?.mechanismId ?? mechanisms[0]?.id ?? '', mechanisms.length ? mechanisms.map((item) => [item.id, item.name]) : [['', '当前工程没有机构']])}${select('导出范围', 'scope', 'all', [['all', '全部可见零件 / 所选机构'], ...(selection.length ? [['selected', `选中的 ${selection.length} 个零件`] as [string, string]] : []), ...project.modules.filter((module) => module.partIds.length).map((module) => [module.id, '模块 · ' + module.name] as [string, string])])}${select(
    '零件姿态',
    'pose',
    'current',
    [
      ['current', '当前实际姿态'],
      ['assembled', '完整装配'],
      ['time', '指定时间 / 秒'],
    ],
  )}${field('时间 / 秒', 'time', options.currentMechanism?.timeSec ?? Math.min(duration, options.currentTime), 'number', 'min="0" step="any" disabled')}${field('背景颜色', 'background', '#ffffff', 'color')}</div><div class="image-export-switches"><label><input type="checkbox" name="transparent">透明背景</label><label><input type="checkbox" name="labels">显示零件编号</label></div><div class="image-export-preview"><img alt="导出图片预览" hidden><span>先预览构图，再选择保存路径</span></div><p class="inline-note" data-message role="status">预览使用较小尺寸，保存使用设置的完整分辨率。图片不包含选择框、坐标轴或编辑器控件。</p></div><footer><button type="button" data-preview>预览</button><span></span><button type="button" data-close>取消</button><button type="submit" class="primary">选择路径并导出…</button></footer></form>`;
  document.body.append(dialog);
  const disposeFloating = installFloatingDialog(dialog);
  showFloatingDialog(dialog);
  const form = dialog.querySelector<HTMLFormElement>('form')!;
  const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement;
  const message = dialog.querySelector<HTMLElement>('[data-message]')!;
  const image = dialog.querySelector<HTMLImageElement>('img')!;
  const previewButton = dialog.querySelector<HTMLButtonElement>('[data-preview]')!;
  const qualityField = input('quality').closest<HTMLElement>('.field')!;
  const qualityHint = document.createElement('small');
  qualityHint.className = 'field-hint';
  qualityField.append(qualityHint);
  let open = true;
  let previewing = false;
  let url: string | undefined;
  let settingsVersion = 0;
  const read = (): ImageRequest => {
    const scope = input('scope').value;
    const pose = input('pose').value;
    const poseMode = input('poseMode').value as ImageRequest['poseMode'];
    return {
      expectedRevision: project.revision,
      width: Number(input('width').value),
      height: Number(input('height').value),
      format: input('format').value as ImageRequest['format'],
      quality: Number(input('quality').value) / 100,
      cameraId: input('cameraId').value,
      poseMode,
      ...(poseMode === 'mechanism' ? { mechanismId: input('mechanismId').value } : {}),
      ...(pose === 'time'
        ? poseMode === 'mechanism'
          ? { timeSec: Number(input('time').value) }
          : { time: Number(input('time').value) }
        : { pose: pose as ImageRequest['pose'] }),
      ...(scope === 'selected' ? { partIds: [...selection] } : scope !== 'all' ? { moduleId: scope } : {}),
      transparent: (input('transparent') as HTMLInputElement).checked,
      background: input('background').value,
      labels: (input('labels') as HTMLInputElement).checked,
    };
  };
  const validate = () => {
    const request = read();
    planImage(project, request, {
      activeProjectId: project.id,
      camera: options.camera,
      playback: options.playback,
      poseMode: initialMode,
      currentMechanism: options.currentMechanism,
    });
    return request;
  };
  let previousMode = initialMode;
  const sync = () => {
    const format = input('format').value;
    const lossless = format === 'png';
    const jpeg = format === 'jpeg';
    input('quality').disabled = lossless;
    qualityField.classList.toggle('field-disabled', lossless);
    qualityField.setAttribute('aria-disabled', String(lossless));
    qualityHint.textContent = lossless
      ? 'PNG 为无损格式，不使用压缩质量参数。'
      : format === 'webp'
        ? 'WebP 质量越低文件越小，可能降低细节。'
        : 'JPEG 质量越低文件越小，可能产生压缩伪影。';
    input('transparent').disabled = jpeg;
    if (jpeg) {
      (input('transparent') as HTMLInputElement).checked = false;
    }
    const mode = input('poseMode').value;
    const mechanical = mode === 'mechanism';
    const pose = input('pose') as HTMLSelectElement;
    const chosen = pose.value;
    const currentAvailable = mechanical
      ? !!options.currentMechanism && options.currentMechanism.mechanismId === input('mechanismId').value
      : !options.currentMechanism;
    pose.innerHTML = [
      ...(currentAvailable ? [['current', mechanical ? '当前实际机构姿态' : '当前装配时间轴姿态']] : []),
      ['assembled', mechanical ? '机构设计初态 / 0秒' : '完整装配'],
      ...(mechanical || duration > 0
        ? [['time', mechanical ? '指定机构时间 / 秒' : '指定装配时间 / 秒']]
        : []),
    ]
      .map(([id, label]) => `<option value="${id}"${id === chosen ? ' selected' : ''}>${label}</option>`)
      .join('');
    if (![...pose.options].some((option) => option.value === chosen)) {
      pose.value = 'assembled';
    }
    input('mechanismId').disabled = !mechanical;
    input('mechanismId').closest('.field')!.classList.toggle('field-disabled', !mechanical);
    (input('poseMode') as HTMLSelectElement).querySelector<HTMLOptionElement>(
      'option[value=mechanism]',
    )!.disabled = !mechanisms.length;
    if (mode !== previousMode) {
      input('time').value = String(
        mechanical ? (options.currentMechanism?.timeSec ?? 0) : Math.min(duration, options.currentTime),
      );
      previousMode = mode;
    }
    if (mechanical) {
      input('time').removeAttribute('max');
    } else {
      input('time').setAttribute('max', String(duration));
    }
    input('time').disabled = pose.value !== 'time';
    input('time')
      .closest('.field')!
      .classList.toggle('field-disabled', pose.value !== 'time');
    input('time').closest('.field')!.querySelector('span')!.textContent = mechanical
      ? '机构时间 / 秒'
      : '装配时间 / 秒';
  };
  const defaults = options.defaults;
  if (defaults) {
    for (const key of ['format', 'quality', 'width', 'height', 'background']) {
      input(key).value = String(defaults['image.' + key]);
    }
    input('cameraId').value = String(defaults['image.camera']);
    for (const key of ['transparent', 'labels']) {
      (input(key) as HTMLInputElement).checked = !!defaults['image.' + key];
    }
    const size = input('width').value + 'x' + input('height').value;
    const resolution = input('resolution') as HTMLSelectElement;
    resolution.value = [...resolution.options].some((o) => o.value === size) ? size : 'custom';
  }
  sync();
  form.addEventListener('input', (event) => {
    settingsVersion++;
    const name = (event.target as HTMLInputElement).name;
    if (name === 'width' || name === 'height') {
      input('resolution').value = 'custom';
    }
  });
  form.addEventListener('change', (event) => {
    settingsVersion++;
    if ((event.target as HTMLSelectElement).name === 'resolution') {
      const resolution = input('resolution').value;
      const size =
        resolution === 'viewport'
          ? [options.viewportSize.width, options.viewportSize.height]
          : resolution.split('x').map(Number);
      if (resolution !== 'custom') {
        input('width').value = String(Math.max(16, Math.min(4096, Math.round(size[0]))));
        input('height').value = String(Math.max(16, Math.min(4096, Math.round(size[1]))));
      }
    }
    sync();
    if (url || previewing) {
      message.textContent = '设置已更改，请重新预览以确认构图。';
    }
  });
  previewButton.onclick = async () => {
    if (previewing) {
      return;
    }
    try {
      const request = validate();
      const version = settingsVersion;
      const scale = Math.min(1, 960 / Math.max(request.width!, request.height!));
      // The public preview limit still preserves the requested aspect ratio.
      const previewWidth = Math.max(16, Math.round(request.width! * scale));
      const previewHeight = Math.max(16, Math.round(request.height! * scale));
      if (previewWidth / request.width! > scale * 1.1 || previewHeight / request.height! > scale * 1.1) {
        throw new Error('该长宽比过大，预览最短边须不少于 16 px；请选择较接近的宽高。');
      }
      previewing = true;
      previewButton.disabled = true;
      message.textContent = '正在渲染预览…';
      const { format: _format, quality: _quality, ...previewRequest } = request;
      const result = await options.preview({ ...previewRequest, width: previewWidth, height: previewHeight });
      if (!open) {
        return;
      }
      if (version !== settingsVersion) {
        message.textContent = '预览期间设置已变化，旧结果已丢弃；请重新预览。';
        return;
      }
      const bytes = Uint8Array.from(atob(result._mcpImage.data), (char) => char.charCodeAt(0));
      const next = URL.createObjectURL(new Blob([bytes], { type: result._mcpImage.mimeType }));
      if (url) {
        URL.revokeObjectURL(url);
      }
      url = next;
      image.src = next;
      image.hidden = false;
      dialog.querySelector<HTMLElement>('.image-export-preview>span')!.hidden = true;
      message.textContent = `预览 ${previewWidth} × ${previewHeight}；最终保存 ${request.width} × ${request.height}。`;
    } catch (error) {
      if (open) {
        message.textContent = error instanceof Error ? error.message : String(error);
      }
    } finally {
      previewing = false;
      if (open) {
        previewButton.disabled = false;
      }
    }
  };
  return new Promise<ImageRequest | null>((resolve) => {
    const done = (value: ImageRequest | null) => {
      if (!open) {
        return;
      }
      open = false;
      if (url) {
        URL.revokeObjectURL(url);
      }
      image.removeAttribute('src');
      dialog.close();
      disposeFloating();
      dialog.remove();
      resolve(value);
    };
    for (const button of dialog.querySelectorAll<HTMLButtonElement>('[data-close]')) {
      button.onclick = () => done(null);
    }
    dialog.oncancel = (event) => {
      event.preventDefault();
      done(null);
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      if (previewing) {
        message.textContent = '请等待预览完成后再导出。';
        return;
      }
      try {
        done(validate());
      } catch (error) {
        message.textContent = error instanceof Error ? error.message : String(error);
      }
    };
  });
}
