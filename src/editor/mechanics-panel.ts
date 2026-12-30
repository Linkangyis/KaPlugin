import './mechanics-panel.css';
import { G2_COLLECTIONS, G2_MEMBER_FIELDS } from '../mechanics/g2-model';
import { getDriveVelocityGainPerSec, type MechanismRecord } from '../mechanics/model';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Part, Project, Vec2, Vec3 } from '../core/types';
import { makePartGeometry } from '../render/geometry';
import { worldToLocal, partQuaternion } from '../core/geometry';
import { getStockManufacturing } from '../manufacturing/stocks';
import { inspectorDialog, dialogHeader } from '../ui/dialog';
import { escapeHtml as esc, option, fieldLabel } from '../ui/fields';

type Args = Record<string, any>;
export interface MechanicsPanelOptions {
  getProject: () => Project | null;
  getSelection: () => string[];
  execute: (name: string, args: Args) => Promise<any>;
  onError?: (error: unknown) => void;
  onFocus?: (partIds: string[]) => void;
  onPlaybackAction?: (action: 'start' | 'pause' | 'reset', mechanismId: string) => void | Promise<void>;
  onDialogStateChange?: (open: boolean) => void;
}
export interface MechanicsPanelController {
  refresh(): void;
  openGear(gearId?: string): void;
  openBoardModule(generatedModuleId?: string): void;
  hasOpenDialog(): boolean;
  cancelPendingDialog(): void;
  dispose(): void;
}
type Field = {
  key: string;
  label: string;
  value?: any;
  type?: 'text' | 'number' | 'select' | 'textarea' | 'checkbox';
  options?: { id: string; label: string }[];
  min?: number;
  step?: number;
  wide?: boolean;
  disabled?: boolean;
};
const fmt = (n: number, digits = 2) => (Number.isFinite(n) ? n.toFixed(digits) : '—');
const recipeLabels: Record<string, string> = {
  'shaft-stack': '叠片圆轴与挡圈',
  'bearing-support': '双孔座支撑架',
  ring: '轮毂 / 垫片 / 挡圈',
  'square-pin': '方芯圆套销轴',
  crank: '板制曲柄',
  'connecting-rod': '双孔连杆',
  'slider-guide': '滑块与防抬导轨',
};
const recipeFields: Record<string, [string, string][]> = {
  'shaft-stack': [
    ['diameterMm', '轴径 mm'],
    ['discCount', '轴段板片数量'],
    ['collarDiameterMm', '挡圈外径 mm'],
  ],
  'bearing-support': [
    ['widthMm', '孔座宽 mm'],
    ['heightMm', '孔座高 mm'],
    ['boreDiameterMm', '承轴孔径 mm'],
    ['shaftLengthMm', '轴段长度 mm'],
    ['radialClearanceMm', '径向游隙 mm'],
    ['axialClearanceMm', '轴向游隙 mm'],
    ['baseWidthMm', '底座宽 mm'],
    ['baseDepthMm', '底座深 mm'],
  ],
  ring: [
    ['outerDiameterMm', '外径 mm'],
    ['boreDiameterMm', '轴孔直径 mm'],
    ['discCount', '叠片数量'],
  ],
  'square-pin': [
    ['widthMm', '方芯宽 mm'],
    ['journalDiameterMm', '圆轴套直径 mm'],
    ['discCount', '销轴层数'],
    ['collarDiameterMm', '挡圈外径 mm'],
  ],
  crank: [
    ['radiusMm', '曲柄半径 mm'],
    ['armWidthMm', '臂宽 mm'],
    ['hubBoreDiameterMm', '轮毂孔径 mm · 0 为实心'],
    ['pinHoleDiameterMm', '销孔直径 mm'],
  ],
  'connecting-rod': [
    ['pinDistanceMm', '两销孔中心距 mm'],
    ['widthMm', '连杆宽 mm'],
    ['pinHoleDiameterMm', '销孔直径 mm'],
  ],
  'slider-guide': [
    ['travelMm', '滑动行程 mm'],
    ['initialPositionMm', '滑块初始位置 mm · 相对导轨中心'],
    ['sliderWidthMm', '滑块宽 mm'],
    ['sliderLengthMm', '滑块长 mm'],
    ['railWidthMm', '防抬压条宽 mm'],
    ['clearanceMm', '每侧游隙 mm'],
    ['verticalClearanceMm', '竖向游隙 mm'],
    ['pinHoleDiameterMm', '销孔直径 mm'],
    ['stopWidthMm', '端限位宽 mm'],
  ],
};
function inputFor(f: Field) {
  const name = esc(f.key);
  const disabled = f.disabled ? 'disabled' : '';
  if (f.type === 'select') {
    const choices = (f.options ?? []).map((o) => option(o.id, o.label, String(f.value ?? '') === o.id));
    return `<select name="${name}" ${disabled}>${choices.join('')}</select>`;
  }
  if (f.type === 'textarea') {
    return `<textarea name="${name}" ${disabled}>${esc(f.value)}</textarea>`;
  }
  const value = f.type === 'checkbox' ? (f.value ? 'checked' : '') : `value="${esc(f.value)}"`;
  const min = f.min !== undefined ? `min="${f.min}"` : '';
  const step = f.type === 'number' ? `step="${f.step === 1 ? 1 : 'any'}"` : '';
  return `<input name="${name}" type="${f.type ?? 'text'}" ${value} ${min} ${step} ${disabled}>`;
}

function fieldsHTML(fields: Field[]) {
  return fields.map((f) => fieldLabel(f.label, inputFor(f), f.wide ? 'mc-field wide' : 'mc-field')).join('');
}

const pathFor = (ring: Vec2[]) => ring.map(([x, y], i) => `${i ? 'L' : 'M'}${x},${y}`).join(' ') + ' Z';
function cutSVG(parts: Part[]) {
  const unique = new Map<string, { part: Part; count: number }>();
  for (const part of parts) {
    const key = JSON.stringify([part.outline, part.holes, part.thickness, part.stockId ?? null]);
    const existing = unique.get(key);
    if (existing) {
      existing.count++;
    } else {
      unique.set(key, { part, count: 1 });
    }
  }
  return [
    `<div class="mc-cut-types">`,
    [...unique.values()]
      .map(({ part, count }) => {
        if (!part.outline.length) {
          return '';
        }
        const box = part.outline.reduce(
          (b, [x, y]) => ({
            minX: Math.min(b.minX, x),
            minY: Math.min(b.minY, y),
            maxX: Math.max(b.maxX, x),
            maxY: Math.max(b.maxY, y),
          }),
          { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
        );
        const pad = Math.max(box.maxX - box.minX, box.maxY - box.minY) * 0.07 + 1;
        return [
          `<figure data-cut-part-id="${esc(part.id)}" data-cut-count="${count}">`,
          `<svg viewBox="${box.minX - pad} ${-box.maxY - pad} ${box.maxX - box.minX + 2 * pad} ${box.maxY - box.minY + 2 * pad}" role="img" aria-label="`,
          esc(part.name),
          `实际刀模"><g transform="scale(1,-1)">`,
          `<path d="${[part.outline, ...part.holes].map(pathFor).join(' ')}" fill="#bfa985" fill-rule="evenodd" stroke="#8dd5f0" stroke-width=".6" vector-effect="non-scaling-stroke"/></g></svg>`,
          `<figcaption title="${esc(part.name)}">${esc(part.name)}<span>${fmt(part.thickness)} mm · ${count} 片</span></figcaption></figure>`,
        ].join('');
      })
      .join(''),
    `</div>`,
  ].join('');
}
export const renderBoardModuleCutPreview = cutSVG;

/** One short-lived renderer per open parameter dialog. No animation loop or textures. */
export function createMechanicsGeometryPreview(host: HTMLElement) {
  let disposed = false;
  let width = 0;
  let height = 0;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.setClearColor('#182027');
  host.replaceChildren(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 10000);
  const group = new THREE.Group();
  scene.add(group, new THREE.HemisphereLight('#f8f2e9', '#59606a', 2));
  const light = new THREE.DirectionalLight('#fff3dc', 2.6);
  light.position.set(70, 90, 100);
  scene.add(light);
  const material = new THREE.MeshStandardMaterial({ color: '#c7ad82', roughness: 0.8 });
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = false;
  controls.enablePan = true;
  const render = () => {
    if (!disposed) {
      renderer.render(scene, camera);
    }
  };
  const resize = () => {
    if (disposed) {
      return;
    }
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    if (w === width && h === height) {
      return;
    }
    width = w;
    height = h;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    render();
  };
  const clear = () => {
    group.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose();
      }
    });
    group.clear();
  };
  controls.addEventListener('change', render);
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  return {
    update(parts: Part[]) {
      if (disposed) {
        return;
      }
      clear();
      for (const p of parts) {
        const mesh = new THREE.Mesh(makePartGeometry(p), material);
        mesh.position.set(...p.position);
        mesh.rotation.set(...(p.rotation.map(THREE.MathUtils.degToRad) as Vec3));
        group.add(mesh);
      }
      const box = new THREE.Box3().setFromObject(group);
      const center = box.getCenter(new THREE.Vector3());
      const size = Math.max(...box.getSize(new THREE.Vector3()).toArray(), 1);
      camera.position.copy(center).add(new THREE.Vector3(0.75 * size, -0.7 * size, 1.5 * size));
      camera.near = Math.max(0.001, size / 10000);
      camera.far = size * 100 + 100;
      controls.target.copy(center);
      camera.lookAt(center);
      camera.updateProjectionMatrix();
      controls.update();
      resize();
      render();
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      observer.disconnect();
      controls.removeEventListener('change', render);
      controls.dispose();
      clear();
      material.dispose();
      renderer.renderLists.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      host.replaceChildren();
    },
  };
}
const preview3D = createMechanicsGeometryPreview;

export function mountMechanicsPanel(
  container: HTMLElement,
  options: MechanicsPanelOptions,
): MechanicsPanelController {
  const events = new AbortController();
  let disposed = false;
  let busy = false;
  let dialogCleanup: (() => void) | undefined;
  container.classList.add('mechanics-panel');
  container.dataset.mechanicsPanel = 'true';
  const report = (error: unknown, status?: HTMLElement) => {
    const message = error instanceof Error ? error.message : String(error);
    if (status) {
      status.textContent = message;
      status.classList.add('is-error');
    }
    options.onError?.(error);
  };
  function current() {
    const p = options.getProject();
    if (!p) {
      throw new Error('请先新建或打开工程');
    }
    return p;
  }
  const partCodes = (p: Project, ids: string[]) =>
    ids.map((id) => p.parts.find((part) => part.id === id)?.code ?? id).join(', ');
  const stocks = (p: Project) => [
    { id: '', label: `默认板材 · ${getStockManufacturing(p, null).materialThickness} mm` },
    ...(p.stocks ?? []).map((s) => ({
      id: s.id,
      label: `${s.name} · ${s.manufacturing.materialThickness} mm`,
    })),
  ];
  const entityOptions = (list: { id: string; name: string }[]) =>
    list.map((e) => ({ id: e.id, label: e.name }));
  function dialog(title: string, source: Project, wide = false) {
    dialogCleanup?.();
    let previewCleanup: (() => void) | undefined;
    const panel = inspectorDialog({
      className: wide ? 'mechanics-dialog' : 'mechanics-dialog mc-relational-dialog',
      html:
        dialogHeader(title, '关闭机构窗口', 'data-close', 'strong') + '<div class="mc-dialog-body"></div>',
      onOpenChange: options.onDialogStateChange,
      onDispose() {
        previewCleanup?.();
        if (dialogCleanup === panel.close) {
          dialogCleanup = undefined;
        }
      },
    });
    const { element, signal } = panel;
    element.dataset.mechanicsDialog = 'true';
    const body = element.querySelector<HTMLElement>('.mc-dialog-body')!;
    dialogCleanup = panel.close;
    panel.show();
    const sourceRevision = source.revision;
    const sourceId = source.id;
    return {
      element,
      body,
      signal,
      alive: () => panel.isOpen() && !disposed,
      onDispose(fn: () => void) {
        previewCleanup = fn;
      },
      close: () => element.close(),
      async write(name: string, args: Args) {
        if (current().id !== sourceId) {
          throw new Error('工程已经切换，请关闭此窗口后重新打开');
        }
        return options.execute(name, { ...args, projectId: sourceId, expectedRevision: sourceRevision });
      },
    };
  }
  function bindSubmit(window: ReturnType<typeof dialog>, execute: () => Promise<any>) {
    const form = window.body.querySelector('form')!;
    const status = window.body.querySelector<HTMLElement>('.mc-status')!;
    form.addEventListener(
      'submit',
      (event) => {
        event.preventDefault();
        const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
        if (submit.disabled) {
          return;
        }
        submit.disabled = true;
        void execute()
          .then(() => {
            if (window.alive()) {
              window.close();
              refresh();
            }
          })
          .catch((error) => {
            if (window.alive()) {
              report(error, status);
            }
          })
          .finally(() => {
            if (window.alive()) {
              submit.disabled = false;
            }
          });
      },
      { signal: window.signal },
    );
    window.body
      .querySelector('[data-cancel]')
      ?.addEventListener('click', window.close, { signal: window.signal });
  }
  const footer = (verb = '创建真实板件') =>
    [
      `<div class="mc-status" role="status"></div>`,
      `<footer class="mc-dialog-footer"><p class="mc-note">保存为设计草稿。运行与生产须另行检查。</p>`,
      `<button type="button" data-cancel>取消</button>`,
      `<button type="submit" class="primary">${verb}</button></footer>`,
    ].join('');
  const readField = (host: HTMLElement, name: string) =>
    host.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(`[name="${name}"]`)!.value;
  const numeric = (host: HTMLElement, key: string) => {
    const value = readField(host, key);
    if (!value.trim() || !Number.isFinite(Number(value))) {
      throw new Error(`${key} 必须是有限数值`);
    }
    return Number(value);
  };
  function addGeometryPreview(
    window: ReturnType<typeof dialog>,
    fetchPreview: () => Promise<{ parts: Part[]; readout: string; normalized?: Args }>,
    normalized?: (recipe: Args) => void,
  ) {
    const cut = window.body.querySelector<HTMLElement>('.mc-cut-preview')!;
    const threeHost = window.body.querySelector<HTMLElement>('.mc-3d-preview')!;
    const readouts = window.body.querySelector<HTMLElement>('.mc-readouts')!;
    const status = window.body.querySelector<HTMLElement>('.mc-status')!;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let renderer: ReturnType<typeof preview3D> | undefined;
    let completedSignature = '';
    const signature = () =>
      JSON.stringify(
        [
          ...window.body.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
            'input,select,textarea',
          ),
        ].map((input) => [
          input.name,
          input.value,
          'checked' in input && input.type === 'checkbox' ? input.checked : false,
        ]),
      );
    const run = async () => {
      const token = ++generation;
      const submit = window.body.querySelector<HTMLButtonElement>('[type=submit]')!;
      submit.disabled = true;
      try {
        const preview = await fetchPreview();
        if (!window.alive() || token !== generation) {
          return;
        }
        if (preview.normalized) {
          normalized?.(preview.normalized);
        }
        cut.innerHTML = cutSVG(preview.parts);
        readouts.innerHTML = preview.readout;
        if (!renderer) {
          try {
            renderer = preview3D(threeHost);
          } catch {
            threeHost.innerHTML = '<p class="mc-note">此设备暂时无法显示 3D，二维刀模仍可预览。</p>';
          }
        }
        renderer?.update(preview.parts);
        completedSignature = signature();
        status.textContent = '几何预览已更新 · 未修改工程';
        status.classList.remove('is-error');
        submit.disabled = false;
      } catch (error) {
        if (window.alive() && token === generation) {
          report(error, status);
          readouts.textContent = '参数尚未有效，请修正后再创建。';
        }
      }
    };
    const schedule = () => {
      if (signature() === completedSignature) {
        return;
      }
      generation++;
      if (timer) {
        clearTimeout(timer);
      }
      const submit = window.body.querySelector<HTMLButtonElement>('[type=submit]')!;
      submit.disabled = true;
      timer = setTimeout(() => {
        timer = undefined;
        void run();
      }, 140);
    };
    window.body.querySelector('form')!.addEventListener('input', schedule, { signal: window.signal });
    window.body.querySelector('form')!.addEventListener('change', schedule, { signal: window.signal });
    window.onDispose(() => {
      generation++;
      if (timer) {
        clearTimeout(timer);
      }
      renderer?.dispose();
    });
    void run();
  }
  function openGear(gearId?: string) {
    try {
      const p = current();
      const gear = p.mechanics?.gears.find((g) => g.id === gearId);
      const actual = gear ? p.parts.find((part) => part.id === gear.partId) : undefined;
      if (gearId && !gear) {
        throw new Error('齿轮不存在，请刷新列表');
      }
      const window = dialog(gear ? `编辑齿轮 · ${gear.name}` : '新建外直齿轮', p, true);
      const params = gear?.parameters ?? {
        teeth: 20,
        moduleMm: 2,
        pressureAngleDeg: 20,
        profileShift: 0,
        backlashMm: 0.12,
        boreDiameterMm: 12.4,
        chordToleranceMm: 0.01,
      };
      const fields: Field[] = [
        { key: 'name', label: '名称', value: gear?.name ?? '外直齿轮', wide: true },
        ...(
          [
            ['teeth', '齿数', 3, 1],
            ['moduleMm', '模数 mm', 0.01, 0.1],
            ['pressureAngleDeg', '压力角 °', 14.5, 0.5],
            ['boreDiameterMm', '真实轴孔直径 mm', 0, 0.1],
            ['backlashMm', '配对总齿侧隙 mm', 0, 0.01],
            ['profileShift', '变位系数', -0.5, 0.05],
            ['chordToleranceMm', '刀模几何误差目标 mm', 0.0001, 0.001],
          ] as const
        ).map(([key, label, min, step]) => ({
          key,
          label,
          min,
          step,
          type: 'number' as const,
          value: params[key],
        })),
        {
          key: 'stockId',
          label: '生产板材 · 厚度随实际板材',
          type: 'select',
          options: stocks(p),
          value: actual?.stockId ?? '',
          wide: true,
        },
        {
          key: 'shaftId',
          label: '轴绑定',
          type: 'select',
          options: [{ id: '', label: '草稿 · 尚未绑定' }, ...entityOptions(p.mechanics?.shafts ?? [])],
          value: gear?.shaftId ?? '',
          wide: true,
        },
        {
          key: 'phaseRad',
          label: '相对轴零位的固定相位 rad',
          type: 'number',
          step: 0.001,
          value: gear?.phaseRad ?? 0,
          wide: true,
        },
        ...['x', 'y', 'z'].map((axis, index) => ({
          key: `position_${axis}`,
          label: `放置 ${axis.toUpperCase()} / mm`,
          type: 'number' as const,
          value: actual?.position[index] ?? 0,
        })),
        ...(gear
          ? [
              {
                key: 'regenerate',
                label: '明确重新生成，覆盖手改刀模或修复摘要',
                type: 'checkbox' as const,
                value: false,
                wide: true,
              },
            ]
          : []),
      ];
      window.body.innerHTML = [
        `<form>`,
        `<div class="mc-dialog-columns">`,
        `<div>`,
        `<div class="mc-fields">`,
        fieldsHTML(fields),
        `</div><p class="mc-note">齿侧隙、轴孔游隙和刀缝是不同参数。低齿数根切及过薄齿顶会明确提示。</p></div>`,
        `<div class="mc-preview-column">`,
        `<span class="mc-preview-label">2D · 实际板件轮廓与轴孔</span>`,
        `<div class="mc-cut-preview"></div>`,
        `<span class="mc-preview-label">3D · 真实板厚挤出，拖动查看</span>`,
        `<div class="mc-3d-preview"></div>`,
        `<div class="mc-readouts"></div></div></div>`,
        footer(gear ? '应用配方与板件' : undefined),
        `</form>`,
      ].join('');
      const parameters = () =>
        Object.fromEntries(Object.keys(params).map((key) => [key, numeric(window.body, key)]));
      addGeometryPreview(window, async () => {
        const preview = await options.execute('kap_gear_preview', {
          projectId: p.id,
          parameters: parameters(),
          stockId: readField(window.body, 'stockId') || null,
          includeGeometry: true,
        });
        const physical: Part = {
          id: 'preview-gear',
          name: '齿轮刀模预览',
          code: '',
          outline: preview.outline,
          holes: preview.holes,
          thickness: preview.thicknessMm,
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          moduleId: null,
          materialId: p.materials[0].id,
          visible: true,
          locked: false,
          notes: '',
        };
        return {
          parts: [physical],
          readout: [
            `<span>分度圆 <strong>${fmt(preview.metrics.pitchDiameterMm)} mm</strong></span>`,
            `<span>齿顶圆 <strong>${fmt(preview.metrics.outerDiameterMm)} mm</strong></span>`,
            `<span>齿根圆 <strong>${fmt(preview.metrics.rootDiameterMm)} mm</strong></span>`,
            `<span>实际板厚 <strong>${fmt(preview.thicknessMm)} mm</strong></span>`,
            `<span>齿顶厚 <strong>${fmt(preview.metrics.tipToothThicknessMm)} mm</strong></span>`,
            `<span>轮廓误差界 <strong>${fmt(preview.metrics.certifiedMaxChordErrorMm, 4)} mm</strong></span>`,
          ].join(''),
        };
      });
      bindSubmit(window, async () => {
        const values = {
          name: readField(window.body, 'name'),
          parameters: parameters(),
          stockId: readField(window.body, 'stockId') || null,
          shaftId: readField(window.body, 'shaftId') || null,
          phaseRad: numeric(window.body, 'phaseRad'),
          position: ['x', 'y', 'z'].map((axis) => numeric(window.body, `position_${axis}`)),
        };
        return gear
          ? window.write('kap_gear_update', {
              gearId: gear.id,
              changes: values,
              regenerate: window.body.querySelector<HTMLInputElement>('[name=regenerate]')!.checked,
            })
          : window.write('kap_gear_create', values);
      });
    } catch (error) {
      report(error, container.querySelector<HTMLElement>('.mc-status') ?? undefined);
    }
  }
  function openBoardModule(generatedModuleId?: string) {
    try {
      const p = current();
      const module = p.mechanics?.generatedModules.find((m) => m.id === generatedModuleId);
      if (generatedModuleId && !module) {
        throw new Error('构件不存在');
      }
      const window = dialog(module ? `编辑板件构件 · ${module.name}` : '新建全板件构件', p, true);
      window.body.innerHTML = [
        `<form>`,
        `<div class="mc-dialog-columns">`,
        `<div>`,
        `<div class="mc-fields">`,
        fieldsHTML([
          { key: 'name', label: '名称', value: module?.name ?? '全板件构件', wide: true },
          {
            key: 'recipeType',
            label: '构件模板',
            type: 'select',
            value: module?.recipe.type ?? 'shaft-stack',
            options: Object.entries(recipeLabels).map(([id, label]) => ({ id, label })),
            disabled: !!module,
            wide: true,
          },
          {
            key: 'stockId',
            label: '实际生产板材',
            type: 'select',
            value: module?.recipe.stockId ?? '',
            options: stocks(p),
            wide: true,
          },
        ]),
        `</div>`,
        `<div class="mc-fields" data-recipe-fields></div><p class="mc-note">轴、销、孔座、限位和机架均为可切板件，胶接单独列入工程。${module ? '应用时保持构件当前整体放置。' : '新构件放在模型原点，可随后在场景中整体移动。'}`,
        `</p>`,
        `<div class="mc-fields">`,
        fieldsHTML(
          module
            ? [
                {
                  key: 'regenerate',
                  label: '明确重新生成，覆盖手改刀模',
                  type: 'checkbox',
                  value: false,
                  wide: true,
                },
              ]
            : [
                {
                  key: 'createBodies',
                  label: '按已生成的真实胶接建立刚体（不连接运动副）',
                  type: 'checkbox',
                  value: false,
                  wide: true,
                },
              ],
        ),
        `</div></div>`,
        `<div class="mc-preview-column">`,
        `<span class="mc-preview-label">2D · 全部刀模种类与数量</span>`,
        `<div class="mc-cut-preview"></div>`,
        `<span class="mc-preview-label">3D · 全部实际叠片及孔座</span>`,
        `<div class="mc-3d-preview"></div>`,
        `<div class="mc-readouts"></div></div></div>`,
        footer(module ? '应用构件配方' : undefined),
        `</form>`,
      ].join('');
      function renderRecipe(values: Args = {}) {
        const type = readField(window.body, 'recipeType');
        const fields: Field[] = recipeFields[type].map(([key, label]) => ({
          key,
          label,
          type: 'number',
          value: values[key] ?? '',
          min: key === 'initialPositionMm' ? undefined : 0,
          step: key === 'discCount' ? 1 : 0.1,
        }));
        if (type === 'ring') {
          fields.unshift({
            key: 'purpose',
            label: '环片用途',
            type: 'select',
            value: values.purpose ?? 'hub',
            options: [
              { id: 'hub', label: '轮毂' },
              { id: 'washer', label: '垫片' },
              { id: 'collar', label: '挡圈' },
            ],
          });
        }
        fields.push({
          key: 'chordToleranceMm',
          label: '几何误差目标 mm',
          type: 'number',
          value: values.chordToleranceMm ?? 0.01,
          step: 0.001,
          min: 0.0001,
        });
        window.body.querySelector('[data-recipe-fields]')!.innerHTML = fieldsHTML(fields);
      }
      renderRecipe(module?.recipe);
      window.body
        .querySelector('[name=recipeType]')!
        .addEventListener('change', () => renderRecipe(), { signal: window.signal });
      const recipe = () => {
        const type = readField(window.body, 'recipeType');
        const result: Args = { type, stockId: readField(window.body, 'stockId') || null };
        for (const [key] of [...recipeFields[type], ['chordToleranceMm', '']]) {
          const raw = readField(window.body, key);
          if (raw.trim()) {
            result[key] = numeric(window.body, key);
          }
        }
        if (type === 'ring') {
          result.purpose = readField(window.body, 'purpose');
        }
        return result;
      };
      addGeometryPreview(
        window,
        async () => {
          const preview = await options.execute('kap_board_mechanism_module_preview', {
            projectId: p.id,
            recipe: recipe(),
            includeGeometry: true,
          });
          return {
            parts: preview.parts,
            normalized: preview.recipe,
            readout: [
              `<span>真实板件 <strong>${preview.partCount} 片</strong></span>`,
              `<span>明确胶接 <strong>${preview.jointCount} 处</strong></span>`,
              `<span>实际板厚 <strong>${fmt(preview.parts[0]?.thickness)} mm</strong></span>`,
              `<span>独立刚体组 <strong>${preview.rigidGroups.length}</strong></span>`,
            ].join(''),
          };
        },
        (normalized) => {
          for (const [key, value] of Object.entries(normalized)) {
            const input = window.body.querySelector<HTMLInputElement>(`[data-recipe-fields] [name="${key}"]`);
            if (input && !input.value.trim()) {
              input.value = String(value);
            }
          }
        },
      );
      bindSubmit(window, () =>
        module
          ? window.write('kap_board_mechanism_module_update', {
              generatedModuleId: module.id,
              changes: { name: readField(window.body, 'name'), recipe: recipe() },
              regenerate: window.body.querySelector<HTMLInputElement>('[name=regenerate]')!.checked,
            })
          : window.write('kap_board_mechanism_module_create', {
              name: readField(window.body, 'name'),
              recipe: recipe(),
              createBodies: window.body.querySelector<HTMLInputElement>('[name=createBodies]')!.checked,
            }),
      );
    } catch (error) {
      report(error, container.querySelector<HTMLElement>('.mc-status') ?? undefined);
    }
  }

  function resolveParts(p: Project, text: string) {
    return text
      .split(/[,，;；\s]+/)
      .filter(Boolean)
      .map((token) => {
        const found = p.parts.find((part) => part.id === token || part.code === token);
        if (!found) {
          throw new Error(`找不到板件 ${token}`);
        }
        return found.id;
      });
  }
  function openEntity(kind: 'body' | 'shaft' | 'gear_mesh' | 'drive', id?: string) {
    try {
      const p = current();
      const m = p.mechanics;
      const groups = {
        body: m?.bodies ?? [],
        shaft: m?.shafts ?? [],
        gear_mesh: m?.meshes ?? [],
        drive: m?.drives ?? [],
      };
      const entity: Args | undefined = groups[kind].find((value) => value.id === id);
      const titles = {
        body: '明确板件刚体',
        shaft: '全板件轴系',
        gear_mesh: '外齿轮配对',
        drive: '有限输入驱动',
      };
      const window = dialog(`${entity ? '编辑' : '建立'}${titles[kind]}`, p);
      const selected =
        entity?.partIds ?? options.getSelection().filter((id) => p.parts.some((part) => part.id === id));
      const fields: Field[] = [
        { key: 'name', label: '名称', value: entity?.name ?? titles[kind], wide: true },
      ];
      let bodyEvidence: string[] = [];
      let displayedRPM = 60;
      if (kind === 'body') {
        const defaultEvidence = p.joints
          .filter((j) => j.type === 'glue' && selected.includes(j.partA) && selected.includes(j.partB))
          .map((j) => j.id);
        bodyEvidence = entity?.fixedSourceJointIds ?? defaultEvidence;
        fields.push(
          {
            key: 'partCodes',
            label: '真实成员 · 板件编号，逗号分隔',
            type: 'textarea',
            value: partCodes(p, selected),
            wide: true,
          },
          {
            key: 'referenceCode',
            label: '坐标基准板件编号',
            value: partCodes(p, [entity?.referencePartId ?? selected[0]].filter(Boolean)),
            wide: true,
          },
          {
            key: 'role',
            label: '构件作用',
            type: 'select',
            value: entity?.role ?? 'rotor',
            options: [
              { id: 'rotor', label: '旋转构件' },
              { id: 'frame', label: '机架' },
              { id: 'link', label: '连杆' },
              { id: 'slider', label: '滑块' },
            ],
          },
        );
      } else if (kind === 'shaft') {
        fields.push(
          {
            key: 'bodyId',
            label: '轴所属刚体',
            type: 'select',
            value: entity?.bodyId,
            options: entityOptions(m?.bodies ?? []),
            wide: true,
          },
          {
            key: 'initialAngleRad',
            label: '初始转角 rad',
            type: 'number',
            value: entity?.initialAngleRad ?? 0,
            step: 0.001,
          },
        );
        const axis = entity?.axis ?? {
          originMm: [0, 0, 0],
          axisUnit: [0, 0, 1],
          zeroDirectionUnit: [1, 0, 0],
        };
        for (const [property, label] of [
          ['originMm', '局部轴心 mm'],
          ['axisUnit', '局部轴方向'],
          ['zeroDirectionUnit', '局部角度零方向'],
        ]) {
          for (let i = 0; i < 3; i++) {
            fields.push({
              key: `${property}_${i}`,
              label: `${label} ${'XYZ'[i]}`,
              type: 'number',
              value: axis[property][i],
              step: 0.01,
            });
          }
        }
        for (const [key, label] of [
          ['journalPartIds', '圆轴表面板片'],
          ['corePartIds', '定位板芯'],
          ['hubPartIds', '轮毂板片'],
          ['collarPartIds', '挡圈板片'],
        ]) {
          fields.push({
            key,
            label: `${label} · 板件编号，逗号分隔`,
            type: 'textarea',
            value: partCodes(p, entity?.[key] ?? []),
            wide: true,
          });
        }
      } else if (kind === 'gear_mesh') {
        const gears = (m?.gears ?? []).map((g) => ({
          id: g.id,
          label: `${g.name} · ${g.parameters.teeth}齿`,
        }));
        fields.push(
          {
            key: 'gearAId',
            label: '主动侧齿轮',
            type: 'select',
            value: entity?.gearAId ?? gears[0]?.id,
            options: gears,
            wide: true,
          },
          {
            key: 'gearBId',
            label: '另一侧齿轮',
            type: 'select',
            value: entity?.gearBId ?? gears[1]?.id,
            options: gears,
            wide: true,
          },
          {
            key: 'phaseSumRad',
            label: '初始齿相位和 rad · 留空从现有轴相位推导',
            type: 'number',
            value: entity?.phaseSumRad ?? '',
            step: 0.001,
            wide: true,
          },
        );
      } else {
        displayedRPM = entity
          ? Number(((entity.angularVelocityRadPerSec * 60) / (2 * Math.PI)).toPrecision(12))
          : 60;
        fields.push(
          {
            key: 'shaftId',
            label: '输入轴',
            type: 'select',
            value: entity?.shaftId,
            options: entityOptions(m?.shafts ?? []),
            wide: true,
          },
          {
            key: 'jointId',
            label: '该轴的明确转动副',
            type: 'select',
            value: entity?.jointId,
            options: entityOptions(m?.motionJoints.filter((j) => j.type === 'revolute') ?? []),
            wide: true,
          },
          { key: 'rpm', label: '输入转速 rpm · 负值反转', type: 'number', value: displayedRPM, step: 0.1 },
          {
            key: 'torqueLimitNmm',
            label: '输入扭矩上限 N·mm',
            type: 'number',
            value: entity?.torqueLimitNmm ?? 30,
            min: 0.01,
            step: 0.01,
          },
          {
            key: 'velocityGainPerSec',
            label: '速度响应 s⁻¹ · 默认40',
            type: 'number',
            value: entity?.velocityGainPerSec ?? 40,
            min: 0,
            wide: true,
          },
        );
      }
      const notes = {
        body: '多片成员必须由有效实体胶接连通。成员列表和名称不会形成实物固定。',
        shaft: '轴心及方向相对基准板件；轴必须由真实叠片、孔座与挡圈实现。请选择生成轴模块对应的实际板片。',
        gear_mesh: '配对关系不会移动或焊接两轮。中心距、真实齿宽和相位须在模型中对准，再进行运行检查。',
        drive:
          '仅驱动输入轴。速度响应越高，追踪目标转速越积极；实际扭矩始终受上限限制，载荷可导致降速或反转。此设置不代表木料强度或承载能力已验证。',
      };
      window.body.innerHTML = `<form><div class="mc-fields">${fieldsHTML(fields)}</div><p class="mc-note">${notes[kind]}</p>${footer(entity ? '应用关系' : '建立关系草稿')}</form>`;
      if (kind === 'body') {
        const chosen = new Set(bodyEvidence);
        const evidenceHost = document.createElement('section');
        evidenceHost.className = 'mc-membership';
        window.body.querySelector('.mc-note')!.before(evidenceHost);
        const renderEvidence = () => {
          let members: string[] = [];
          try {
            members = resolveParts(p, readField(window.body, 'partCodes'));
          } catch {
            /* Incomplete typing is not a global error. */
          }
          const joints = p.joints.filter(
            (j) => j.type === 'glue' && members.includes(j.partA) && members.includes(j.partB),
          );
          evidenceHost.innerHTML = [
            `<strong>确认成员之间的真实胶接</strong>`,
            `<div class="mc-check-list">`,
            `${
              joints
                .map((j) =>
                  [
                    `<label>`,
                    `<input type="checkbox" data-fixed-evidence value="${esc(j.id)}" ${chosen.has(j.id) ? 'checked' : ''}>`,
                    `<span>${esc(j.name)}<small>${esc(partCodes(p, [j.partA, j.partB]))}</small></span></label>`,
                  ].join(''),
                )
                .join('') ||
              '<span class="mc-empty">当前成员没有已记录胶接；单片可直接作为刚体，多片仍需补齐真实固定。</span>'
            }`,
            `</div>`,
          ].join('');
        };
        evidenceHost.addEventListener(
          'change',
          (event) => {
            const input = event.target as HTMLInputElement;
            if (input.matches('[data-fixed-evidence]')) {
              if (input.checked) {
                chosen.add(input.value);
              } else {
                chosen.delete(input.value);
              }
            }
          },
          { signal: window.signal },
        );
        window.body
          .querySelector('[name=partCodes]')!
          .addEventListener('input', renderEvidence, { signal: window.signal });
        renderEvidence();
      }
      if (kind === 'shaft' && !entity) {
        let hintToken = 0;
        const fillJournal = async () => {
          const token = ++hintToken;
          const bodyId = readField(window.body, 'bodyId');
          const body = m?.bodies.find((b) => b.id === bodyId);
          const generated = m?.generatedModules.find((module) =>
            module.recipe.type === 'shaft-stack' || module.recipe.type === 'square-pin'
              ? module.partIds.every((id) => body?.partIds.includes(id))
              : false,
          );
          if (!body || !generated) {
            return;
          }
          try {
            const result = await options.execute('kap_board_mechanism_module_get', {
              projectId: p.id,
              generatedModuleId: generated.id,
            });
            if (
              !window.alive() ||
              token !== hintToken ||
              result.association !== 'recipe-and-geometry-verified'
            ) {
              return;
            }
            const journal = result.interfaces?.find((feature: any) => feature.type === 'journal');
            const reference = p.parts.find((part) => part.id === body.referencePartId);
            if (!journal || !reference) {
              return;
            }
            const origin = worldToLocal(reference, journal.anchorWorldMm);
            const inverse = partQuaternion(reference).invert();
            const axis = new THREE.Vector3(...(journal.axisWorldUnit as Vec3))
              .applyQuaternion(inverse)
              .normalize()
              .toArray();
            const zero = new THREE.Vector3(1, 0, 0).applyQuaternion(inverse).toArray();
            for (const [key, vector] of [
              ['originMm', origin],
              ['axisUnit', axis],
              ['zeroDirectionUnit', zero],
            ] as const) {
              vector.forEach((v, i) => {
                window.body.querySelector<HTMLInputElement>(`[name=${key}_${i}]`)!.value = String(v);
              });
            }
            for (const key of ['journalPartIds', 'corePartIds', 'collarPartIds']) {
              window.body.querySelector<HTMLTextAreaElement>(`[name=${key}]`)!.value = partCodes(
                p,
                journal[key] ?? [],
              );
            }
          } catch (error) {
            if (window.alive()) {
              report(error, window.body.querySelector<HTMLElement>('.mc-status')!);
            }
          }
        };
        window.body.querySelector('[name=bodyId]')!.addEventListener(
          'change',
          () => {
            void fillJournal();
          },
          { signal: window.signal },
        );
        void fillJournal();
      }
      if (kind === 'drive') {
        const restrictJoints = () => {
          const shaft = m?.shafts.find((s) => s.id === readField(window.body, 'shaftId'));
          const select = window.body.querySelector<HTMLSelectElement>('[name=jointId]')!;
          const selected = select.value;
          const joints =
            m?.motionJoints.filter((j) => j.type === 'revolute' && j.bodyBId === shaft?.bodyId) ?? [];
          select.innerHTML = joints
            .map(
              (j) =>
                `<option value="${esc(j.id)}" ${j.id === selected ? 'selected' : ''}>${esc(j.name)}</option>`,
            )
            .join('');
          window.body.querySelector<HTMLButtonElement>('[type=submit]')!.disabled = !joints.length;
        };
        window.body
          .querySelector('[name=shaftId]')!
          .addEventListener('change', restrictJoints, { signal: window.signal });
        restrictJoints();
      }
      bindSubmit(window, async () => {
        const data: Args = { name: readField(window.body, 'name') };
        if (kind === 'body') {
          Object.assign(data, {
            partIds: resolveParts(p, readField(window.body, 'partCodes')),
            referencePartId: resolveParts(p, readField(window.body, 'referenceCode'))[0],
            role: readField(window.body, 'role'),
            fixedSourceJointIds: [
              ...window.body.querySelectorAll<HTMLInputElement>('[data-fixed-evidence]:checked'),
            ].map((input) => input.value),
          });
        } else if (kind === 'shaft') {
          Object.assign(data, {
            bodyId: readField(window.body, 'bodyId'),
            initialAngleRad: numeric(window.body, 'initialAngleRad'),
            axis: Object.fromEntries(
              ['originMm', 'axisUnit', 'zeroDirectionUnit'].map((key) => [
                key,
                [0, 1, 2].map((i) => numeric(window.body, `${key}_${i}`)),
              ]),
            ),
            ...Object.fromEntries(
              ['journalPartIds', 'corePartIds', 'hubPartIds', 'collarPartIds'].map((key) => [
                key,
                resolveParts(p, readField(window.body, key)),
              ]),
            ),
          });
        } else if (kind === 'gear_mesh') {
          Object.assign(data, {
            gearAId: readField(window.body, 'gearAId'),
            gearBId: readField(window.body, 'gearBId'),
          });
          if (readField(window.body, 'phaseSumRad').trim()) {
            data.phaseSumRad = numeric(window.body, 'phaseSumRad');
          }
        } else {
          const rpm = numeric(window.body, 'rpm');
          Object.assign(data, {
            shaftId: readField(window.body, 'shaftId'),
            jointId: readField(window.body, 'jointId'),
            angularVelocityRadPerSec:
              entity && rpm === displayedRPM ? entity.angularVelocityRadPerSec : (rpm * 2 * Math.PI) / 60,
            torqueLimitNmm: numeric(window.body, 'torqueLimitNmm'),
          });
          const gain = numeric(window.body, 'velocityGainPerSec');
          getDriveVelocityGainPerSec({ velocityGainPerSec: gain });
          if (entity?.velocityGainPerSec !== undefined || gain !== 40) {
            data.velocityGainPerSec = gain;
          }
        }
        const keys = { body: 'bodyId', shaft: 'shaftId', gear_mesh: 'meshId', drive: 'driveId' };
        return entity
          ? window.write(`kap_${kind}_update`, { [keys[kind]]: entity.id, changes: data })
          : window.write(`kap_${kind}_create`, data);
      });
    } catch (error) {
      report(error, container.querySelector<HTMLElement>('.mc-status') ?? undefined);
    }
  }

  function openMechanism(id?: string) {
    try {
      const p = current();
      const m = p.mechanics;
      const mechanism = m?.mechanisms.find((value) => value.id === id);
      const window = dialog(mechanism ? `编辑机构 · ${mechanism.name}` : '建立机构成员', p);
      const lists: Array<
        [Exclude<keyof MechanismRecord, 'id' | 'name'>, string, Array<{ id: string; name: string }>]
      > = [
        ['bodyIds', '板件刚体', m?.bodies ?? []],
        ['frameBodyIds', '实际机架（同时选入板件刚体）', m?.bodies ?? []],
        ['shaftIds', '轴系', m?.shafts ?? []],
        ['gearIds', '外齿轮', m?.gears ?? []],
        ['meshIds', '外啮合关系', m?.meshes ?? []],
        ['motionJointIds', '明确运动副', m?.motionJoints ?? []],
        ['driveIds', '输入驱动', m?.drives ?? []],
        ['sliderCrankIds', '曲柄滑块', m?.sliderCranks ?? []],
        ['generatedModuleIds', '全板件构件', m?.generatedModules ?? []],
      ];
      if (m?.g2) {
        const titles = [
          '内齿圈',
          '齿条',
          '凸轮',
          '实际固定齿轮',
          '内啮合关系',
          '齿条啮合关系',
          '行星轮架',
          '凸轮从动件',
          '四杆机构',
        ];
        for (const [i, collection] of G2_COLLECTIONS.entries()) {
          lists.push([G2_MEMBER_FIELDS[i], titles[i], m.g2[collection] ?? []]);
        }
      }
      window.body.innerHTML = [
        `<form>`,
        `<div class="mc-fields">`,
        fieldsHTML([{ key: 'name', label: '机构名称', value: mechanism?.name ?? '新机构', wide: true }]),
        `</div>`,
        lists
          .map(([key, title, list]) =>
            [
              `<section class="mc-membership">`,
              `<strong>${title}</strong>`,
              `<div class="mc-check-list">`,
              `${
                list
                  .map((entity) =>
                    [
                      `<label>`,
                      `<input type="checkbox" data-member="${key}" value="${esc(entity.id)}" ${mechanism?.[key]?.includes(entity.id) ? 'checked' : ''}>`,
                      `<span>${esc(entity.name)}</span></label>`,
                    ].join(''),
                  )
                  .join('') || '<span class="mc-empty">暂无成员，可稍后分阶段添加</span>'
              }`,
              `</div></section>`,
            ].join(''),
          )
          .join(''),
        `<p class="mc-note">选择真实构件组成一个机构，机架须同时选入板件刚体。成员选择不会固定到世界；草稿允许分阶段保存。</p>`,
        footer(mechanism ? '应用机构成员' : '建立机构草稿'),
        `</form>`,
      ].join('');
      bindSubmit(window, () => {
        const membership = Object.fromEntries(
          lists.map(([key]) => [
            key,
            [...window.body.querySelectorAll<HTMLInputElement>(`[data-member=${key}]:checked`)].map(
              (input) => input.value,
            ),
          ]),
        );
        const data = { name: readField(window.body, 'name'), ...membership };
        return mechanism
          ? window.write('kap_mechanism_update', { mechanismId: mechanism.id, changes: data })
          : window.write('kap_mechanism_create', data);
      });
    } catch (error) {
      report(error, container.querySelector<HTMLElement>('.mc-status') ?? undefined);
    }
  }
  async function showGraph(id: string) {
    const p = current();
    const window = dialog('机构关系与阶段缺项', p);
    window.body.innerHTML = '<p class="mc-status" role="status">正在读取机构关系…</p>';
    try {
      const graph = await options.execute('kap_mechanism_query_graph', { projectId: p.id, mechanismId: id });
      if (!window.alive()) {
        return;
      }
      const rows = [
        ['刚体', graph.bodies],
        ['轴系', graph.shafts],
        ['外齿轮', graph.gears],
        ['外啮合', graph.meshes],
        ['运动副', graph.motionJoints],
        ['输入驱动', graph.drives],
        ['内齿圈', graph.g2?.internalGears],
        ['齿条', graph.g2?.racks],
        ['凸轮', graph.g2?.cams],
        ['固定齿轮', graph.g2?.fixedGearBindings],
        ['内啮合', graph.g2?.internalMeshes],
        ['齿条啮合', graph.g2?.rackMeshes],
        ['行星轮架', graph.g2?.planetaries],
        ['凸轮从动件', graph.g2?.camFollowers],
        ['四杆机构', graph.g2?.fourBars],
      ] as const;
      window.body.innerHTML = [
        `<div class="mc-warnings">`,
        graph.draftIssues?.length
          ? graph.draftIssues
              .map(
                (issue: Args) =>
                  `<p class="mc-warning-line">${esc(issue.code === 'DRAFT_GEAR_UNBOUND' ? '齿轮尚未绑定实际轴系' : issue.code === 'DRAFT_NO_DRIVE' ? '尚未配置输入驱动' : issue.code)}</p>`,
              )
              .join('')
          : '已声明成员与关系，仍须核验胶接、孔座、自由度及完整运动周期。',
        `</div>`,
        `<table class="mc-graph-table">`,
        `<thead>`,
        `<tr>`,
        `<th>关系</th>`,
        `<th>实际成员</th></tr></thead>`,
        `<tbody>`,
        rows
          .map(
            ([label, list]) =>
              `<tr><td>${label}</td><td>${list?.map((entity: Args) => esc(entity.name)).join('、') || '暂无'}</td></tr>`,
          )
          .join(''),
        `</tbody></table><p class="mc-note">这是设计关系查询，不是材料强度、物理或生产验收结果。</p>`,
      ].join('');
    } catch (error) {
      if (window.alive()) {
        report(error, window.body.querySelector<HTMLElement>('.mc-status')!);
      }
    }
  }
  function refresh() {
    if (disposed) {
      return;
    }
    const p = options.getProject();
    if (!p) {
      container.innerHTML = '<p class="mc-empty">新建或打开工程后，可制作齿轮与全板件机构。</p>';
      return;
    }
    const m = p.mechanics;
    const action = (name: string, text: string, id = '', disabled = false) =>
      `<button type="button" data-mc-action="${name}" data-id="${esc(id)}" ${disabled || busy ? 'disabled' : ''}>${text}</button>`;
    const item = (name: string, detail: string, buttons: string, badge = '') =>
      [
        `<article class="mc-item">`,
        `<div class="mc-item-main">`,
        `<strong>${esc(name)}</strong>`,
        badge ? `<span class="mc-badge">${esc(badge)}</span>` : '',
        `</div>`,
        `<small>${esc(detail)}</small>`,
        `<div class="mc-item-actions">${buttons}</div></article>`,
      ].join('');
    const section = (label: string, list: string, buttons = '') =>
      [
        `<section class="mc-section">`,
        `<div class="mc-section-heading">`,
        `<strong>${label}</strong>${buttons}</div>`,
        `<div class="mc-list">`,
        `${list || '<p class="mc-empty">尚未建立，可分阶段制作</p>'}`,
        `</div></section>`,
      ].join('');
    container.innerHTML = [
      `<div class="mc-heading">`,
      `<strong>全板件运动机构</strong>`,
      `<span>mm · ${m?.gears.length ?? 0} 个齿轮</span></div><p class="mc-note">所有构造均展开为现有板件。先生成材料，再明确固定、孔座与运动副，完成后统一在“生产 → 检查 → 生产前完整检查”中验收。</p>`,
      `<div class="mc-actions">`,
      action('new-gear', '新建齿轮'),
      action('new-board', '板件模板'),
      `</div>`,
      `<div class="mc-status" role="status"></div>\n      `,
      section(
        '参数齿轮',
        (m?.gears ?? [])
          .map((g) =>
            item(
              g.name,
              `${p.parts.find((part) => part.id === g.partId)?.code ?? ''} · ${g.parameters.teeth}齿 / 模数 ${g.parameters.moduleMm} · ${g.shaftId ? '已绑定轴（待验收）' : '草稿：尚未绑定轴'}`,
              action('edit-gear', '参数', g.id) +
                action('focus-gear', '定位', g.id) +
                action('detach-gear', '解除配方', g.id),
              g.generation.attachment === 'detached' ? '已解除' : '参数关联',
            ),
          )
          .join(''),
      ),
      `\n      `,
      section(
        '全板件构件',
        (m?.generatedModules ?? [])
          .map((mod) =>
            item(
              mod.name,
              `${recipeLabels[mod.recipe.type] ?? mod.recipe.type} · ${mod.partIds.length} 片 · ${mod.attachment === 'detached' ? '来源配方，允许手改' : '关联尚需核验'}`,
              action('edit-board', '参数', mod.id) +
                action('focus-board', '定位', mod.id) +
                action('detach-board', '解除配方', mod.id),
            ),
          )
          .join(''),
      ),
      `\n      `,
      section(
        '刚体与轴系',
        (m?.bodies ?? [])
          .map((b) =>
            item(
              b.name,
              `${({ frame: '机架', rotor: '旋转构件', link: '连杆', slider: '滑块' } as Args)[b.role]} · ${b.partIds.length} 片 · ${b.fixedSourceJointIds.length} 处明确胶接`,
              action('edit-body', '成员', b.id) + action('focus-body', '定位', b.id),
            ),
          )
          .join('') +
          (m?.shafts ?? [])
            .map((s) =>
              item(
                s.name,
                `${s.journalPartIds.length} 片轴表面 · ${s.collarPartIds.length} 片挡圈 · 局部初角 ${fmt(s.initialAngleRad, 3)} rad`,
                action('edit-shaft', '轴参数', s.id),
              ),
            )
            .join(''),
        `<span>${action('new-body', '刚体')}${action('new-shaft', '轴系', '', !m?.bodies.length)}</span>`,
      ),
      `\n      `,
      section(
        '传动与输入',
        (m?.meshes ?? [])
          .map((mesh) =>
            item(
              mesh.name,
              `${m?.gears.find((g) => g.id === mesh.gearAId)?.name ?? '—'} ↔ ${m?.gears.find((g) => g.id === mesh.gearBId)?.name ?? '—'}`,
              action('edit-mesh', '配对', mesh.id),
            ),
          )
          .join('') +
          (m?.drives ?? [])
            .map((d) =>
              item(
                d.name,
                `${fmt((d.angularVelocityRadPerSec * 60) / (2 * Math.PI), 1)} rpm · 扭矩上限 ${fmt(d.torqueLimitNmm)} N·mm · 响应 ${fmt(getDriveVelocityGainPerSec(d), 1)} s⁻¹`,
                action('edit-drive', '驱动', d.id),
              ),
            )
            .join(''),
        `<span>${action('new-mesh', '配对', '', (m?.gears.length ?? 0) < 2)}${action('new-drive', '输入', '', !m?.shafts.length)}</span>`,
      ),
      `\n      `,
      section(
        '明确运动副',
        (m?.motionJoints ?? [])
          .map((j) =>
            item(
              j.name,
              `${({ fixed: '固定副：真实胶接证据', revolute: '转动副：保留旋转自由度', prismatic: '滑动副：保留平移自由度' } as Args)[j.type]}`,
              '',
            ),
          )
          .join(''),
      ),
      `\n      `,
      section(
        '机构成员',
        (m?.mechanisms ?? [])
          .map((mechanism) =>
            item(
              mechanism.name,
              `${mechanism.bodyIds.length} 刚体 · ${mechanism.shaftIds.length} 轴 · ${mechanism.gearIds.length} 齿轮 · ${mechanism.driveIds.length} 输入`,
              action('edit-mechanism', '成员', mechanism.id) +
                action('graph', '关系图', mechanism.id) +
                (options.onPlaybackAction
                  ? action('play', '理想运转', mechanism.id) +
                    action('pause', '暂停', mechanism.id) +
                    action('reset', '复位', mechanism.id)
                  : ''),
            ),
          )
          .join(''),
        action('new-mechanism', '建立'),
      ),
      `\n`,
      `      <details class="mc-details">`,
      `<summary>装配顺序与运行前提</summary><p>轴段、轮毂与挡圈只在明确胶面处固接。孔座需要真实承轴孔与轴向限位；连杆销孔和滑轨保持需要的自由度。高级连接在模型中按实际孔/槽及现有连接工具配置。</p><p>参数关联、保存或理想运转均不代表生产通过。材料穿透、孔配合、支撑、完整周期及物理条件需分别检查。</p></details>`,
    ].join('');
  }
  container.addEventListener(
    'click',
    (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>('[data-mc-action]');
      if (!button || button.disabled || busy) {
        return;
      }
      const action = button.dataset.mcAction!;
      const id = button.dataset.id!;
      if (action === 'new-gear' || action === 'edit-gear') {
        openGear(id || undefined);
        return;
      }
      if (action === 'new-board' || action === 'edit-board') {
        openBoardModule(id || undefined);
        return;
      }
      if (action === 'new-mechanism' || action === 'edit-mechanism') {
        openMechanism(id || undefined);
        return;
      }
      const entity = /^(new|edit)-(body|shaft|mesh|drive)$/.exec(action);
      if (entity) {
        openEntity(
          entity[2] === 'mesh' ? 'gear_mesh' : (entity[2] as 'body' | 'shaft' | 'drive'),
          id || undefined,
        );
        return;
      }
      void (async () => {
        const p = current();
        const m = p.mechanics;
        if (action.startsWith('focus-')) {
          const ids =
            action === 'focus-gear'
              ? [m?.gears.find((g) => g.id === id)?.partId]
              : action === 'focus-board'
                ? m?.generatedModules.find((g) => g.id === id)?.partIds
                : m?.bodies.find((b) => b.id === id)?.partIds;
          options.onFocus?.((ids ?? []).filter(Boolean) as string[]);
          return;
        }
        if (action === 'graph') {
          await showGraph(id);
          return;
        }
        if (['play', 'pause', 'reset'].includes(action)) {
          await options.onPlaybackAction?.(action === 'play' ? 'start' : (action as 'pause' | 'reset'), id);
          return;
        }
        if (action.startsWith('detach-')) {
          busy = true;
          refresh();
          const gear = action === 'detach-gear';
          await options.execute(gear ? 'kap_gear_detach' : 'kap_board_mechanism_module_detach', {
            projectId: p.id,
            expectedRevision: p.revision,
            [gear ? 'gearId' : 'generatedModuleId']: id,
          });
          busy = false;
          refresh();
        }
      })().catch((error) => {
        busy = false;
        refresh();
        report(error, container.querySelector<HTMLElement>('.mc-status') ?? undefined);
      });
    },
    { signal: events.signal },
  );
  refresh();
  return {
    refresh,
    openGear,
    openBoardModule,
    hasOpenDialog: () => !!dialogCleanup,
    cancelPendingDialog: () => dialogCleanup?.(),
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      dialogCleanup?.();
      events.abort();
      container.replaceChildren();
      container.classList.remove('mechanics-panel');
      delete container.dataset.mechanicsPanel;
    },
  };
}
