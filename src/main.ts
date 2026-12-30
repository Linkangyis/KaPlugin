import './editor/style.css';
import {
  initializeNativePanels,
  desktopPanelsEnabled,
  panelDocument,
  panelElement,
  focusPanel,
  releasePanel,
  flushNativePanels,
  closeNativePanels,
  type PanelKind,
} from './editor/native-panels';
import appIcon from '../assets/branding/kaplugin-icon.ico?url';
import './editor/timeline-layout.css';
import { physicsSettingsHTML, physicsReportHTML } from './editor/physics-panel';
import { mountTaskProgress } from './editor/task-progress';
import { preflightPanelHTML, preflightPartIds, type PreflightView } from './editor/preflight-panel';
import { getPhysicsSettings, validatePhysicsSettings, type PhysicsReport } from './physics/types';
import { mountTexturePanel, applyTextureFileToPart } from './editor/texture-panel';
import { mountMaterialLibrary } from './editor/material-library';
import { applyTextureFilesAsLayers } from './editor/texture-layer-import';
import { openProjection, linkRows } from './projection/panel';
import type { ProjectionRequest } from './projection/types';
import { installEditorIcons, updateDocumentIcons, updatePlayIcon } from './editor/icons';
import { createFolderTree } from './editor/folder-tree';
import { installEditorShortcuts } from './editor/editor-shortcuts';
import {
  createLocalToolsPanel,
  localToolsConfiguration,
  LOCAL_TOOLS_DIALOG_WIDTH,
  type LocalToolsPanel,
  type LocalToolsConnection,
} from './editor/local-tools-panel';
import { confirmSave } from './editor/save-confirmation';
import { installMenus } from './editor/menus';
import { installFloatingDialog, showFloatingDialog } from './editor/floating-dialogs';
import { bindWindowDrag, setWindowState, WINDOW_ICONS } from './editor/window-controls';
import { summarizeMcpResult } from './bridge/result-summary';
import { EditorEngine, type TransientChange } from './core/engine';
import { latestFrameUpdate } from './editor/latest-frame-update';
import { createPlaybackClock } from './editor/playback-clock';
import { createMechanismPlayback } from './editor/mechanism-playback';
import { mountMechanismTimeline, type MechanismTimeline } from './editor/mechanism-timeline';
import {
  mountMechanismGraphPanel,
  buildMechanismGraphData,
  type MechanismGraphPanel,
} from './editor/mechanism-graph-panel';
import { renderMechanismTree, rememberMechanismTreeTarget } from './editor/mechanism-tree';
import { isImmediateControlTool } from './bridge/control-tools';
import { mountMechanicsPanel, type MechanicsPanelController } from './editor/mechanics-panel';
import {
  mountG2MechanicsPanel,
  type G2MechanicsPanelController,
  type G2MechanicsKind,
} from './editor/g2-mechanics-panel';
import { mechanismConstructionHTML } from './editor/mechanics-report';
import { mechanismPhysicsHTML } from './editor/mechanics-physics-report';
import { createGearMechanismDemo } from './io/gear-demo';
import { createG2MechanismDemo, type G2DemoKind } from './io/g2-demo';
import {
  prepareIsolatedUnifiedMechanismRuntime as prepareIsolatedMechanismRuntime,
  invalidateUnifiedMechanismRuntimeCache as invalidateMechanismRuntimeCache,
} from './mechanics/unified-runtime';
import { mechanismVideoDefaultRange } from './io/mechanism-media';
import type { WorkspaceState, Project, Vec3 } from './core/types';
import { EditorViewport } from './render/viewport';
import { FlatEditor } from './editor/flat-editor';
import { initializeHost, nativeHost, DesktopBridge, chooseNativeSave, hostRequest } from './bridge/desktop';
import { applicationPaths, loadPaths, pickInput } from './bridge/application-paths';
import { showSettings } from './editor/settings-window';
import {
  defaults,
  initPreferences,
  keyBindings,
  preferences,
  pref,
  seedBlankProject,
  section,
  startupView,
  type Values,
} from './editor/preferences';
import { safeName } from './io/project';
import { createToolService } from './io/service';
import { showImageExportDialog } from './editor/image-export-dialog';
import { APP_VERSION, BUILD_ID } from './build-info';
import { subscribeExportActivity } from './io/export-progress';
import { initializeDiagnostics, logDiagnostic, flushDiagnosticLogs } from './diagnostics/client-log';
import { createDiagnosticPanel } from './editor/diagnostic-panel';
import {
  getManufacturing,
  getPrintLabels,
  validateManufacturing,
  box,
  sheetSVG,
} from './manufacturing/model';
import {
  getStockManufacturing,
  getPartStockId,
  getSheetManufacturing,
  getSheetStockId,
} from './manufacturing/stocks';
import { stockManagerHTML, stockOptions, stockLabel } from './editor/stock-panel';

const $ = (id: string) => (document.getElementById(id) ?? panelElement(id))!;
const esc = (v: unknown) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

document.querySelector('#app')!.innerHTML = `<div class="editor-app">
<nav class="menu-bar"><span class="app-mark">K</span><div class="window-drag"></div><span id="menu-project">卡纸结构编辑器</span><div class="native-controls" hidden><button data-window="minimize" aria-label="最小化">─</button><button data-window="maximize" aria-label="最大化">□</button><button data-window="close" aria-label="关闭">×</button></div><div class="panel-resize-top"></div></nav>
<header class="document-bar"><img class="brand-mark" src="${appIcon}" width="26" height="26" alt="" draggable="false"><b>KaPlugin Editor</b><div class="document-tabs" id="project-tabs"></div><span class="document-status" id="dirty-status">就绪</span>
  <button data-action="undo" aria-label="撤销" title="撤销 (Ctrl+Z)" aria-keyshortcuts="Control+Z"><i data-lucide="undo-2" aria-hidden="true"></i></button>
  <button data-action="redo" aria-label="重做" title="重做 (Ctrl+Shift+Z)" aria-keyshortcuts="Control+Shift+Z"><i data-lucide="redo-2" aria-hidden="true"></i></button>
  <button data-action="save" aria-label="保存工程包" title="保存工程包 (Ctrl+S)" aria-keyshortcuts="Control+S"><i data-lucide="save" aria-hidden="true"></i></button>
  <button class="primary" data-action="production-export" aria-label="导出生产包" title="导出生产包"><i data-lucide="package" aria-hidden="true"></i></button>
</header>
<div class="options-bar"><span id="tool-label">选择工具</span><span class="divider"></span><button data-tool="select" class="active">选择 Q</button><button data-tool="translate">移动 W</button><button data-tool="rotate">旋转 E</button><button data-tool="scale">缩放 R</button><span class="divider"></span><label class="option-check"><input type="checkbox" id="auto-select" checked> 自动选择</label><label class="option-check"><input type="checkbox" id="show-transform" checked> 显示变换控件</label><span class="options-label">坐标</span><button class="option-chip" data-space="world">世界</button><button class="option-chip" data-space="local">局部</button><label class="option-check snap-option"><input type="checkbox" id="snap-toggle" checked> 吸附</label><span class="option-hint">左键拖动旋转 · 右键平移 · 滚轮缩放 · Shift 多选 · F 聚焦</span><button data-action="fit">聚焦</button></div>
<div class="workspace"><aside class="tool-rail"><button data-tool="select" title="选择">↖</button><button data-tool="translate" title="移动">✥</button><button data-tool="rotate" title="旋转">↻</button><button data-tool="scale" title="缩放">↗</button><hr><button data-action="add-rectangle" title="矩形卡纸">▭</button><button data-action="draw-polygon" title="绘制多边形">⬡</button><button data-action="add-hole" title="孔洞">◉</button><button data-action="projection" title="插舌与开槽" aria-label="插舌与开槽"></button><hr><button data-action="pack" title="生产拼板">▦</button><button data-action="global-settings" class="rail-help" title="应用配置 (Ctrl+,)" aria-label="应用配置"></button><button data-action="help" title="帮助">?</button></aside>
<aside class="left-panel"><div class="panel-tabs"><button data-left="parts" class="active">层级</button><button data-left="modules">模块</button><button data-left="assets">资源</button></div><div class="left-actions"><input id="part-search" placeholder="搜索名称 / 编号"><div class="folder-tools" id="folder-tools"><button data-fold-all hidden type="button"></button><button data-new-folder data-action="folder-create" title="新建文件夹 (Ctrl+Shift+N)" aria-label="新建文件夹"></button><span class="folder-root-hint" data-folder-root>移到根目录</span></div><button data-action="add-rectangle" title="新建零件">＋</button></div><div id="left-content" class="panel-scroll"></div><div class="left-foot"><span id="part-total">0 零件</span><button data-action="import-svg">导入轮廓</button></div></aside>
<div class="dock-resizer" id="left-resizer" role="separator" aria-label="调整左面板"></div><section class="center-panel"><div class="viewport-header"><span id="active-title">未命名工程</span><div><button data-action="view-3d" class="active" id="mode-3d">三维装配</button><button data-action="view-2d" id="mode-2d">二维刀模</button><button data-action="view-split" id="mode-split">并排</button></div></div><div class="canvas-pair"><div id="viewport"></div><div id="flat-viewport" hidden></div><div class="empty-overlay" id="empty-overlay"><div class="empty-symbol">⌑</div><h2>从一片卡纸，做成一套玩具</h2><p>创建轮廓、设计插接、印刷拼版，输出整套生产资料。</p><div><button class="primary" data-action="add-rectangle">新建卡纸零件</button></div><small>从“文件 → 样例”开始体验 · 支持模切与激光切割</small></div></div><div class="viewport-bottom"><select id="material-mode"><option value="printed">印刷效果</option><option value="paper">卡纸白模</option><option value="modules">模块分色</option></select><label><input type="checkbox" id="show-grid" checked>网格</label><label><input type="checkbox" id="show-labels">编号</label><div class="explode-control"><span>爆炸</span><input type="range" id="explosion" min="0" max="1" step=".01" value="0"><output id="explosion-value">0%</output></div><select id="camera-select"><option value="">全局镜头</option></select><button data-action="camera-save">＋镜头</button></div></section>
<div class="dock-resizer" id="right-resizer" role="separator" aria-label="调整右面板"></div><aside class="right-panel"><div class="panel-tabs right-tabs">${[
  ['part', '属性'],
  ['profile', '轮廓'],
  ['module', '模块'],
  ['joint', '连接'],
  ['texture', '贴图'],
  ['material', '材质'],
  ['step', '步骤'],
  ['production', '生产'],
  ['project', '工程'],
]
  .map(
    ([id, label]) => `<button data-right="${id}" class="${id === 'part' ? 'active' : ''}">${label}</button>`,
  )
  .join('')}</div><div class="panel-scroll" id="properties"></div></aside></div>
<div class="timeline-resizer" id="timeline-resizer"></div><section class="timeline"><div class="timeline-title"><b>装配时间轴</b><span>步骤与装入动作</span><span id="step-total">0 步骤</span><div><button data-action="add-step">＋添加步骤</button><button data-action="steps-from-modules">从模块生成</button><button data-action="tutorial">生成教程</button><button data-action="export-video">导出视频</button></div></div><div class="timeline-controls"><div class="timeline-toolbar"><span id="time-readout">0.00s / 0.00s</span><button data-action="play" id="play-button">▶ 播放</button><button data-action="assemble">完整装配</button></div><div class="timeline-scrub-track"><input id="scrubber" aria-label="装配播放时间" type="range" min="0" max="1" step=".01" value="0"></div></div><div class="timeline-lanes" id="timeline-lanes"></div><div class="timeline-foot"><span id="active-step-name">当前步骤：无</span><span>拖拽步骤排序 · 点击步骤编辑 · 装入运动保持设计姿态不变</span></div></section>
<footer class="status-bar"><button data-action="local-tools" id="connection-status">本地模式</button><span id="model-status">v${APP_VERSION} · build ${BUILD_ID} · Three.js 0.180 · 毫米单位</span><span id="action-status">就绪</span><span id="selection-status">未选择</span></footer></div>
<input type="file" id="file-input" hidden multiple><dialog id="form-dialog"><form method="dialog" id="dialog-form"><header><b id="dialog-title"></b><button type="button" id="dialog-x">×</button></header><div id="dialog-fields"></div><footer><button type="button" id="dialog-cancel">取消</button><button class="primary" type="submit">确定</button></footer></form></dialog><dialog id="output-dialog"><header><b id="output-title"></b><button id="output-close">×</button></header><div id="output-body"></div></dialog><div id="toast" role="status" aria-live="polite"></div>`;

const rightTabs = document.querySelector<HTMLElement>('.right-tabs')!;
rightTabs.addEventListener(
  'wheel',
  (event) => {
    // Keep horizontal touchpad gestures and browser zoom native.
    if (
      event.ctrlKey ||
      event.metaKey ||
      event.defaultPrevented ||
      Math.abs(event.deltaX) >= Math.abs(event.deltaY)
    ) {
      return;
    }
    if (rightTabs.scrollWidth <= rightTabs.clientWidth) {
      return;
    }
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_PAGE
        ? rightTabs.clientWidth
        : event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : 1;
    event.preventDefault();
    rightTabs.scrollLeft += event.deltaY * unit;
  },
  { passive: false },
);
rightTabs
  .querySelector('[data-right="production"]')!
  .insertAdjacentHTML(
    'beforebegin',
    '<button data-right="mechanics">机构</button><button data-right="g2-mechanics">传动扩展</button>',
  );
document
  .querySelector('.left-panel .panel-tabs')!
  .insertAdjacentHTML('beforeend', '<button data-left="mechanics">轴系</button>');
document
  .querySelector('.viewport-bottom')!
  .insertAdjacentHTML(
    'beforeend',
    '<label title="青：分度；紫：基圆；橙：齿顶；灰：齿根；绿：轴线；粉：中心距与名义啮合区"><input type="checkbox" id="show-mechanism-guides">机构辅助</label><button data-action="mechanism-graph">传动图</button>',
  );
document
  .querySelector('.viewport-bottom')!
  .insertAdjacentHTML(
    'afterbegin',
    '<button data-action="mechanism-reset" id="mechanism-reset" hidden>退出运转预览</button>',
  );
import { workbench } from './extensions/workbench';
import { registry as extensions } from './extensions/registry';
let menus = installMenus(document.querySelector<HTMLElement>('.menu-bar')!);
installFloatingDialog($('form-dialog') as HTMLDialogElement);
setWindowState();
installEditorIcons();
window.addEventListener('kap-host-window-state', (event) => setWindowState((event as CustomEvent).detail));
window.__KAP_STARTUP__?.step('正在初始化编辑工具…');
const engine = new EditorEngine();
let state = engine.state;
let inspectedStock: string | null = null;
let inspectedStockProject = '';
let leftTab = 'parts';
let rightTab = 'part';
let inspectedModule = '';
let inspectedJoint = '';
let inspectedMaterial = '';
let revisionKey = '';
let propsKey = '';
let lastPhysicsReport: PhysicsReport | null = null;
let serial = Promise.resolve<any>(null);
let ioBusy = false;
let restoreReady = false;
let closePending = false;
let pendingAskCancel: (() => void) | null = null;
let textureCleanup: (() => void) | null = null;
let desktopBridge: DesktopBridge | null = null;
let localToolsPanel: LocalToolsPanel | null = null;
let bridgeConnection: LocalToolsConnection = 'connecting';
let bridgeDetail = '';
let recoveryQueue = Promise.resolve();
type ScrubSample = { projectId: string; revision: number; time: number; epoch: number };
let scrubIntent: ScrubSample | undefined;
let scrubEpoch = 0;
let playbackClock: ReturnType<typeof createPlaybackClock> | undefined;
let mechanicsPanel: MechanicsPanelController | null = null;
let mechanicsPanelProjectId = '';
let g2MechanicsPanel: G2MechanicsPanelController | null = null;
let g2MechanicsPanelProjectId = '';
let mechanicsDialogOpen = false;
function hasMechanicsDraft() {
  return mechanicsDialogOpen || !!mechanicsPanel?.hasOpenDialog() || !!g2MechanicsPanel?.hasOpenDialog();
}
function cancelMechanicsDraft() {
  mechanicsPanel?.cancelPendingDialog();
  g2MechanicsPanel?.cancelPendingDialog();
}
let mechanismPlayback: ReturnType<typeof createMechanismPlayback> | undefined;
let mechanismTimeline: MechanismTimeline | undefined;
let mechanismGraph: MechanismGraphPanel | undefined;
let recoveryWritable = true;
let buildingMechanismDemo = false;
let activeExportCount = 0;
subscribeExportActivity((jobs) => {
  activeExportCount = jobs.length;
  playbackClock?.reset();
  mechanismPlayback?.suspendClock();
});
let scrubUpdates: ReturnType<typeof latestFrameUpdate<ScrubSample>> | undefined;
function cancelScrub() {
  scrubEpoch++;
  scrubIntent = undefined;
  scrubUpdates?.cancel();
  playbackClock?.reset();
}
mountTaskProgress();
let lastPreflight: PreflightView | null = null;
const toast = (message: string) => {
  $('toast').textContent = message;
  $('toast').classList.add('visible');
  clearTimeout((window as any).toastTimer);
  (window as any).toastTimer = setTimeout(
    () => $('toast').classList.remove('visible'),
    Number(pref('ui.toast')) * 1000,
  );
};
const project = () => state.projects.find((p) => p.id === state.activeProjectId) || null;
const selected = () => project()?.parts.find((p) => p.id === state.selection[0]) || null;
const viewport = new EditorViewport($('viewport'), {
  onMechanismInputStart: () => mechanismPlayback?.pause(),
  onMechanismInput: (angle) => {
    const controller = mechanismPlayback;
    if (!controller) {
      return angle;
    }
    const previous = controller.state.inputAngleDeltaRad;
    if (hasMechanicsDraft() || ioBusy || closePending) {
      return previous;
    }
    const range = controller.state.inputWorkingRangeRad;
    try {
      controller.seekAngle(range ? Math.max(range[0], Math.min(range[1], angle)) : angle);
      return controller.state.inputAngleDeltaRad;
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error));
      return previous;
    }
  },
  onSelect: (ids) => {
    const p = project();
    void run('kap_selection_set', { partIds: ids })
      .then(() => {
        if (!p || project()?.id !== p.id || !ids.length || leftTab !== 'parts') {
          return;
        }
        const key = '[data-part="' + CSS.escape(ids.at(-1)!) + '"]';
        if (!$('left-content').querySelector(key)) {
          folderTree.revealSelection(p, ids);
          ($('part-search') as HTMLInputElement).value = '';
          renderLeft();
        }
        $('left-content').querySelector(key)?.scrollIntoView({ block: 'nearest' });
      })
      .catch(reportError);
  },
  onTransform: (id, position, rotation, scale) => {
    const p = project();
    const part = p?.parts.find((x) => x.id === id);
    if (!p || !part) {
      return;
    }
    const commands: any[] = [{ name: 'kap_part_transform', args: { partId: id, position, rotation } }];
    if (scale && scale.some((v) => Math.abs(v - 1) > 0.0001)) {
      const b = box(part);
      commands.push({
        name: 'kap_part_resize',
        args: {
          partId: id,
          width: b.w * Math.abs(scale[0]),
          height: b.h * Math.abs(scale[1]),
          thickness: part.thickness * Math.abs(scale[2]),
        },
      });
    }
    void run('kap_batch', { commands });
  },
});
const flat = new FlatEditor($('flat-viewport'), (name, args) => run(name, args));
const reportError = (error: unknown) => toast(error instanceof Error ? error.message : String(error));
const interactionBlocked = () =>
  closePending || operationBusy() || hasMechanicsDraft() || !!pendingAskCancel || buildingMechanismDemo;
const folderTree = createFolderTree($('left-content'), $('folder-tools'), {
  project,
  selection: () => state.selection,
  refresh: renderLeft,
  busy: interactionBlocked,
  run,
  error: reportError,
});
const shortcuts = installEditorShortcuts({
  focusShortcut: () => String(pref('keys.fit')).toUpperCase(),
  project,
  state: () => state,
  busy: interactionBlocked,
  draft: propertyDraft,
  tab: () => leftTab,
  right: () => rightTab,
  setTab,
  showParts: () => {
    leftTab = 'parts';
    ($('part-search') as HTMLInputElement).value = '';
    renderLeft();
  },
  closeMenus: () => menus.closeAll(),
  run,
  action,
  closeProject,
  save: saveUI,
  ask,
  field,
  select,
  error: reportError,
  tree: folderTree,
  flat,
  viewport,
});
mechanismPlayback = createMechanismPlayback({
  getProject: project,
  blocked: () =>
    ioBusy ||
    activeExportCount > 0 ||
    closePending ||
    imageExportPending ||
    videoExportPending ||
    hasMechanicsDraft() ||
    state.view.mode === '2d' ||
    document.visibilityState !== 'visible',
  beforeStart: async () => {
    cancelScrub();
    const p = project()!;
    await engine.execute('kap_playback_set', { projectId: p.id, changes: { playing: false } });
    await engine.execute('kap_view_set', { projectId: p.id, changes: { mode: '3d', explosion: 0 } });
  },
  present: (sample) => {
    if (!sample || mechanismTimeline?.mode !== 'assembly') {
      viewport.setMechanismSample(sample);
    }
  },
  changed: (preview) => {
    mechanismTimeline?.update(preview);
    mechanismGraph?.update(preview);
    if (['preparing', 'playing'].includes(preview.status) && mechanismTimeline?.mode === 'assembly') {
      void mechanismTimeline.setMode('mechanism').catch((error) => toast(error.message));
    }
    $('mechanism-reset').hidden = preview.status === 'idle' || mechanismTimeline?.mode === 'assembly';
  },
  onError: (error) => toast(error instanceof Error ? error.message : String(error)),
});
const timelineDock = document.querySelector<HTMLElement>('.timeline')!;
const assemblyTimelineSections = [...timelineDock.children] as HTMLElement[];
timelineDock.insertAdjacentHTML('afterbegin', '<div id="mechanism-timeline-dock"></div>');
mechanismTimeline = mountMechanismTimeline($('mechanism-timeline-dock'), {
  getProject: project,
  getPlaybackController: () => mechanismPlayback ?? null,
  onError: (error) => toast(error instanceof Error ? error.message : String(error)),
  onModeChange: async (mode) => {
    cancelScrub();
    playbackClock?.reset();
    timelineDock.dataset.timelineMode = mode;
    for (const section of assemblyTimelineSections) {
      section.hidden = mode === 'mechanism';
    }
    $('mechanism-timeline-dock').style.flex = mode === 'mechanism' ? '1 1 auto' : '0 0 auto';
    $('mechanism-reset').hidden = mode === 'assembly' || mechanismPlayback?.state.status === 'idle';
    if (mode === 'assembly') {
      viewport.setMechanismSample(null);
    } else {
      const p = project();
      if (p) {
        await engine.execute('kap_playback_set', { projectId: p.id, changes: { playing: false } });
      }
      const sample = mechanismPlayback?.state.sample;
      if (sample && sample.projectId === p?.id && sample.sourceRevision === p?.revision) {
        viewport.setMechanismSample(sample);
      }
    }
    playbackClock?.sync();
  },
});
initializeDiagnostics({
  send: (events, signal) =>
    nativeHost()?.logDir
      ? hostRequest('/__kap/diagnostics/events', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ events }),
          signal,
        })
      : Promise.resolve(false),
  sample: () => ({
    projectId: project()?.id,
    revision: project()?.revision,
    partCount: project()?.parts.length,
    assetCount: project()?.assets.length,
    geometries: viewport.renderer.info.memory.geometries,
    textures: viewport.renderer.info.memory.textures,
    programs: viewport.renderer.info.programs?.length,
  }),
});
let lastProgressLog = 0;
const service = createToolService(engine, () => viewport, {
  getMechanismPlayback: () => mechanismPlayback,
  progress: (message) => {
    $('action-status').textContent = message;
    if (performance.now() - lastProgressLog > 1000) {
      lastProgressLog = performance.now();
      logDiagnostic({
        category: 'task',
        event: 'progress',
        message,
        context: { projectId: project()?.id, revision: project()?.revision },
      });
    }
  },
  tutorialReady: (html) =>
    showOutput(
      '装配教程',
      `<iframe class="tutorial-frame" sandbox="allow-same-origin" srcdoc="${esc(html)}"></iframe>`,
      1050,
      'tutorial',
    ),
});
function execute(
  name: string,
  args: Record<string, any> = {},
  source = 'ui',
  guard?: () => boolean,
): Promise<any> {
  // Video control must remain available while the serial command lane is
  // rendering or writing. The shared service still validates these arguments.
  if (isImmediateControlTool(name)) {
    return service.execute(name, structuredClone(args));
  }
  if (
    [
      'kap_project_create',
      'kap_project_activate',
      'kap_project_close',
      'kap_project_import_data',
      'kap_project_open',
      'kap_load_example',
    ].includes(name) ||
    (name === 'kap_playback_set' && !['scrub', 'clock'].includes(source))
  ) {
    cancelScrub();
  }
  const captured = structuredClone(args);
  const task = serial.then(async () => {
    if (guard && !guard()) {
      return { skipped: true };
    }
    if (
      name === 'kap_playback_set' &&
      !['clock', 'scrub'].includes(source) &&
      mechanismTimeline?.mode === 'mechanism'
    ) {
      await mechanismTimeline.setMode('assembly');
    }
    if (
      [
        'kap_mechanism_playback_start',
        'kap_mechanism_playback_seek',
        'kap_mechanism_playback_step',
        'kap_mechanism_playback_reverse',
      ].includes(name) &&
      mechanismTimeline?.mode !== 'mechanism'
    ) {
      await mechanismTimeline?.setMode('mechanism');
    }
    if (buildingMechanismDemo) {
      throw Object.assign(new Error('正在分阶段建立齿轮样件，请等待完成'), { code: 'EDITOR_BUSY' });
    }
    if (
      hasMechanicsDraft() &&
      [
        'kap_project_create',
        'kap_project_activate',
        'kap_project_close',
        'kap_project_import_data',
        'kap_project_open',
        'kap_load_example',
      ].includes(name)
    ) {
      throw Object.assign(new Error('请先确认或关闭机构参数窗口'), { code: 'EDITOR_BUSY' });
    }
    if (source === 'mcp' && closePending) {
      throw Object.assign(new Error('正在确认关闭，请先完成窗口中的操作'), { code: 'EDITOR_BUSY' });
    }
    const logged =
      !['clock', 'scrub'].includes(source) &&
      (source === 'mcp' || !['kap_playback_set', 'kap_view_set', 'kap_selection_set'].includes(name));
    const started = performance.now();
    const logContext = {
      toolName: name,
      projectId:
        typeof captured.projectId === 'string' ? captured.projectId : state.activeProjectId || undefined,
      source,
      operationId: logged ? crypto.randomUUID() : undefined,
    };
    if (logged) {
      logDiagnostic({ category: 'command', event: 'started', context: logContext });
    }
    try {
      ioBusy = service.isExternal(name);
      if (ioBusy) {
        playbackClock?.reset();
        $('action-status').textContent = '正在处理…';
      }
      const beforeRevision = state.projects.find((p) => p.id === captured.projectId)?.revision;
      if (name === 'kap_edit_stage') {
        $('action-status').textContent = '正在制作 · ' + captured.label;
      }
      const eventName =
        (
          {
            kap_project_save: 'SaveProject',
            kap_project_close: 'CloseProject',
            kap_project_import_data: 'OpenProject',
            kap_project_create: 'OpenProject',
            kap_load_example: 'OpenProject',
            kap_physics_check: 'Physics',
          } as Record<string, string>
        )[name] ||
        (name.startsWith('kap_export_') && !name.endsWith('_status') && !name.endsWith('_cancel')
          ? 'Export'
          : '');
      const event = { command: name, projectId: captured.projectId, revision: beforeRevision };
      const observe =
        extensions.installed.size > 0 &&
        logged &&
        !name.startsWith('kap_ext') &&
        !name.startsWith('kap_export_formats');
      if (observe) {
        await extensions.emit('onWillCommand', event);
        if (eventName && eventName !== 'Export') {
          await extensions.emit('onWill' + eventName, event);
        }
      }
      const result = await service.execute(name, captured);
      const current = project();
      if (observe) {
        const change = {
          ...event,
          projectId: result?.projectId || captured.projectId,
          revision: result?.revision,
        };
        void extensions.emit('onDidCommand', change);
        if (eventName && eventName !== 'Export') {
          void extensions.emit(
            'onDid' + eventName,
            eventName === 'Physics' ? { ...change, physics: result.physics } : change,
          );
        }
        if (/mechanism|gear|shaft/.test(name)) {
          void extensions.emit('onDidChangeMechanism', change);
        }
      }
      if (name === 'kap_project_close' && typeof captured.projectId === 'string') {
        invalidateMechanismRuntimeCache(captured.projectId);
        folderTree.forget(captured.projectId);
      }
      const changed = typeof result?.revision === 'number' && result.revision !== beforeRevision;
      if (
        source === 'mcp' &&
        !service.catalog.find((tool) => tool.name === name)?.annotations?.readOnlyHint &&
        current &&
        current.id === result?.projectId &&
        (changed || name === 'kap_project_activate')
      ) {
        try {
          const stageIds: string[] | undefined =
            name === 'kap_edit_stage'
              ? result.changedPartIds || result.createdPartIds
              : name === 'kap_module_transform'
                ? result.changedPartIds
                : name === 'kap_part_create'
                  ? [result.id]
                  : name.startsWith('kap_texture_layer_') && result.partId
                    ? [result.partId]
                    : name === 'kap_material_preset_apply'
                      ? result.partIds
                      : undefined;
          if (stageIds?.length) {
            await engine.execute('kap_selection_set', {
              projectId: current.id,
              partIds: stageIds.filter((id) => current.parts.some((part) => part.id === id)),
            });
          }
          await viewport.presentChanges(undefined, name === 'kap_edit_stage' || name === 'kap_part_create');
          result.presentation = {
            status: 'presented',
            projectId: current.id,
            revision: current.revision,
            partCount: current.parts.length,
            documentVisible: document.visibilityState === 'visible',
          };
        } catch (error) {
          result.presentation = {
            status: 'failed',
            committed: true,
            message: error instanceof Error ? error.message : String(error),
          };
        }
      }
      $('action-status').textContent =
        name === 'kap_edit_stage'
          ? '已完成阶段 · ' + captured.label
          : source === 'mcp'
            ? 'AI 操作已完成'
            : '就绪';
      if (logged) {
        logDiagnostic({
          category: 'command',
          event: 'completed',
          context: {
            ...logContext,
            projectId: current?.id || logContext.projectId,
            revision: current?.revision,
            partCount: current?.parts.length,
            assetCount: current?.assets.length,
            durationMs: performance.now() - started,
            success: true,
          },
        });
      }
      return source === 'mcp' ? summarizeMcpResult(result) : result;
    } catch (error: any) {
      logDiagnostic({
        level: 'error',
        category: 'command',
        event: 'failed',
        message: error?.message || String(error),
        context: {
          ...logContext,
          durationMs: performance.now() - started,
          success: false,
          errorCode: error?.code,
          stack: error?.stack,
        },
      });
      $('action-status').textContent = error.code ? '操作未完成 · ' + error.code : '操作未完成';
      throw error;
    } finally {
      ioBusy = false;
      playbackClock?.sync();
      mechanismPlayback?.sync();
    }
  });
  serial = task.catch(() => {});
  return task;
}
async function run(name: string, args: Record<string, any> = {}) {
  try {
    return await execute(name, { ...(project() ? { projectId: project()!.id } : {}), ...args });
  } catch (e: any) {
    toast(e.message || String(e));
    $('action-status').textContent = e.code || '操作失败';
    if (e.details?.preflight) {
      lastPreflight = e.details.preflight;
      lastPhysicsReport = e.details.preflight.physics;
      showOutput('生产预检未通过', preflightPanelHTML(e.details.preflight), 1050);
    } else if (e.details?.physics) {
      lastPhysicsReport = e.details.physics;
      showOutput('物理模拟不通过', physicsReportHTML(e.details.physics), 1050);
    }
    throw e;
  }
}
function field(label: string, name: string, value: unknown, type = 'number', extra = '') {
  return `<label class="field"><span>${label}</span><input name="${name}" type="${type}" value="${esc(value)}" ${type === 'number' ? 'step="any"' : ''} ${extra}></label>`;
}
function select(label: string, name: string, value: unknown, items: Array<[string, string]>) {
  return `<label class="field"><span>${label}</span><select name="${name}">${items.map(([v, t]) => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
}
function textarea(label: string, name: string, value: unknown) {
  return `<label class="field full"><span>${label}</span><textarea name="${name}" rows="3">${esc(value)}</textarea></label>`;
}
const vector = (label: string, prefix: string, v: Vec3) =>
  `<div class="field full"><span>${label}</span><div class="vector-fields">${['X', 'Y', 'Z'].map((axis, i) => field(axis, prefix + i, v[i])).join('')}</div></div>`;
const read = (form: HTMLFormElement) => Object.fromEntries(new FormData(form).entries());
const nums = (a: Record<string, any>, prefix: string): Vec3 =>
  [0, 1, 2].map((i) => Number(a[prefix + i])) as Vec3;
function selectedStock(p: Project): string | null {
  if (inspectedStockProject !== p.id) {
    inspectedStockProject = p.id;
    inspectedStock = null;
  }
  if (inspectedStock !== null && !p.stocks?.some((stock) => stock.id === inspectedStock)) {
    inspectedStock = null;
  }
  return inspectedStock;
}
function setTab(tab: string) {
  if (rightTab !== tab && hasMechanicsDraft()) {
    toast('请先确认或关闭机构参数窗口');
    return;
  }
  rightTab = tab;
  propsKey = '';
  render(state);
  rightTabs
    .querySelector<HTMLElement>('button.active')
    ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
const formDialog = $('form-dialog') as HTMLDialogElement;
const outputDialog = $('output-dialog') as HTMLDialogElement;
const outputs = new Map<PanelKind, HTMLDialogElement>();
const panelElements = (selector: string) =>
  (panelDocument('report') ?? document).querySelectorAll<HTMLElement>(selector);
async function ask(
  title: string,
  html: string,
  mode: 'normal' | 'message' = 'normal',
): Promise<Record<string, any> | null> {
  if (closePending) {
    return null;
  }
  if (pendingAskCancel && desktopPanelsEnabled()) {
    if (focusPanel('form') || focusPanel('small-form') || focusPanel('video')) {
      throw new Error('请先确认或取消已打开的输入窗口');
    }
  }
  pendingAskCancel?.();
  const dialog = formDialog;
  const source = project();
  const revision = source?.revision;
  const form = dialog.querySelector<HTMLFormElement>('#dialog-form')!;
  dialog.dataset.panelKind = title.endsWith('视频 MP4') ? 'video' : 'form';
  dialog.querySelector('#dialog-title')!.textContent = title;
  dialog.querySelector('#dialog-fields')!.innerHTML = html;
  return new Promise((resolve) => {
    let settled = false;
    const done = (value: Record<string, any> | null) => {
      if (settled) {
        return;
      }
      settled = true;
      pendingAskCancel = null;
      if (
        value &&
        title !== '新建卡纸玩具工程' &&
        (source?.id !== project()?.id || revision !== project()?.revision)
      ) {
        toast('工程已修改或切换，请重新打开此窗口。');
        value = null;
      }
      dialog.close();
      releasePanel(dialog);
      resolve(value);
    };
    pendingAskCancel = () => done(null);
    form.onsubmit = (e) => {
      e.preventDefault();
      done(read(form));
    };
    for (const button of dialog.querySelectorAll<HTMLButtonElement>('#dialog-cancel,#dialog-x')) {
      button.onclick = () => done(null);
    }
    dialog.oncancel = (event) => {
      event.preventDefault();
      done(null);
    };
    showFloatingDialog(dialog, mode);
  });
}

function showOutput(title: string, content: string | HTMLElement, width = 1050, kind: PanelKind = 'report') {
  menus.closeAll();
  const detached = desktopPanelsEnabled();
  const key = detached ? kind : 'report';
  let dialog = outputs.get(key);
  if (!dialog) {
    dialog = detached ? (outputDialog.cloneNode(true) as HTMLDialogElement) : outputDialog;
    dialog.removeAttribute('open');
    if (detached) {
      document.body.append(dialog);
    }
    outputs.set(key, dialog);
    const current = dialog;
    const dispose = installFloatingDialog(current);
    current.querySelector<HTMLButtonElement>('#output-close')!.onclick = () => current.close();
    current.addEventListener('close', () => {
      if (current.open) {
        return;
      }
      if (current.dataset.panelKind === 'graph') {
        mechanismGraph?.dispose();
        mechanismGraph = undefined;
      }
      if (current.dataset.panelKind === 'tools') {
        localToolsPanel?.dispose();
        localToolsPanel = null;
      }
      if (detached) {
        dispose();
        current.remove();
        outputs.delete(key);
      }
    });
    if (detached) {
      current.addEventListener('click', (event) => {
        if (current.ownerDocument === document) {
          return;
        }
        const button = (event.target as Element).closest('[data-action],[data-mechanism-focus]');
        if (!button || button.closest('.kap-local-tools')) {
          return;
        }
        if (current.dataset.sourceId && project()?.id !== current.dataset.sourceId) {
          toast('请先切回这个窗口对应的工程');
          window.focus();
          return;
        }
        if (closePending) {
          return;
        }
        handleEditorClick(event);
      });
    }
  }
  if (!detached || kind === 'graph') {
    mechanismGraph?.dispose();
    mechanismGraph = undefined;
  }
  if (!detached && localToolsPanel && content !== localToolsPanel.element) {
    localToolsPanel.dispose();
    localToolsPanel = null;
  }
  dialog.dataset.panelKind = kind;
  dialog.dataset.sourceId = ['report', 'layout', 'preview', 'tutorial'].includes(kind)
    ? (project()?.id ?? '')
    : '';
  dialog.querySelector('#output-title')!.textContent = title;
  const body = dialog.querySelector<HTMLElement>('#output-body')!;
  body.classList.toggle('local-tools-body', kind === 'tools');
  if (typeof content === 'string') {
    body.innerHTML = content;
  } else {
    body.replaceChildren(content);
  }
  body.scrollTop = 0;
  dialog.style.width = width + 'px';
  showFloatingDialog(dialog);
  shortcuts.attach(dialog.ownerDocument);
}
function closePreview() {
  outputs.get(desktopPanelsEnabled() ? 'preview' : 'report')?.close();
}
function localToolsState() {
  const host = nativeHost();
  return {
    mode: host ? ('desktop' as const) : ('browser' as const),
    connection: bridgeConnection,
    detail: bridgeDetail,
    toolCount: service.catalog.length,
    executablePath: applicationPaths()?.effective.executable || host?.executablePath,
    dataDir: applicationPaths()?.customRoot ? applicationPaths()?.dataDir : undefined,
    exportDir: host?.exportDir,
  };
}
async function applyPreferences(previous?: Values) {
  const data = preferences();
  const changed = (key: string) => !previous || data[key] !== previous[key];
  const root = document.documentElement;
  root.toggleAttribute('data-workspace-font', data['ui.font'] !== 12);
  root.style.setProperty('--workspace-font', data['ui.font'] + 'px');
  root.dataset.rowDensity = String(data['ui.density']);
  root.classList.toggle('hide-editor-tips', !data['ui.tips']);
  for (const [key, css] of [
    ['ui.left', '--left-width'],
    ['ui.right', '--right-width'],
    ['ui.timeline', '--timeline-height'],
  ]) {
    if (previous ? changed(key) : data[key] !== defaults[key]) {
      if (data[key] === defaults[key]) {
        root.style.removeProperty(css);
      } else {
        root.style.setProperty(css, data[key] + 'px');
      }
    }
  }
  if (changed('timeline.mechanismRate') || changed('timeline.mechanismStep')) {
    mechanismTimeline?.setDefaults(
      Number(data['timeline.mechanismStep']),
      Number(data['timeline.mechanismRate']),
    );
  }
  if (changed('timeline.visible')) {
    document.querySelector('.editor-app')!.classList.toggle('hide-timeline', !data['timeline.visible']);
  }
  for (const [id, label] of keyBindings) {
    const key = String(data['keys.' + id]).toUpperCase();
    const tool = document.querySelector<HTMLElement>('.options-bar [data-tool="' + id + '"]');
    if (tool) {
      tool.textContent = label.replace('工具', '') + ' ' + key;
    }
    const rail = document.querySelector<HTMLElement>('.tool-rail [data-tool="' + id + '"]');
    if (rail) {
      rail.title = label + ' (' + key + ')';
    }
  }
  document
    .querySelectorAll<HTMLElement>('.kap-menubar-items [data-action=fit] kbd')
    .forEach((k) => (k.textContent = String(data['keys.fit']).toUpperCase()));
  const hint = document.querySelector<HTMLElement>('.option-hint');
  if (hint) {
    hint.textContent =
      '左键拖动旋转 · 右键平移 · 滚轮缩放 · Shift 多选 · ' + String(data['keys.fit']).toUpperCase() + ' 聚焦';
  }
  engine.setUndoLimit(Number(data['file.undo']));
  viewport.configure(section(data, 'orbit'));
  flat.configure(section(data, 'flat'));
  if (previous) {
    const changes = Object.fromEntries(
      Object.entries(startupView()).filter(([key]) => changed('view.' + key)),
    );
    const viewChanged = Object.keys(changes).length > 0;
    if (viewChanged && project()) {
      await execute('kap_view_set', { projectId: project()!.id, changes });
    }
    // View commands are transient. Save an explicit preference change once, never on each orbit or scrub.
    if (viewChanged || changed('file.recovery') || changed('file.delay')) {
      clearTimeout((window as any).persistTimer);
      if (data['file.recovery']) {
        await flushRecovery();
      }
    }
    playbackClock?.reset();
  }
}
function openPathSettings() {
  openGlobalSettings('paths');
}
function openGlobalSettings(initial = 'common') {
  showSettings({
    initial,
    project,
    changed: applyPreferences,
    action,
    observe: (fn) => engine.subscribeRevision(fn),
    commit: async (projectId, expectedRevision, commands) => {
      if (interactionBlocked()) {
        throw Error('请先结束当前操作');
      }
      if (propertyDraft()) {
        throw Error('请先应用右侧属性面板未提交的内容，再重新读取工程设置。');
      }
      await execute('kap_batch', { projectId, expectedRevision, commands });
    },
    pathsUpdated: () => {
      localToolsPanel?.update(localToolsState());
      panelDocument('diagnostics')?.querySelector<HTMLButtonElement>('[data-log-refresh]')?.click();
      const sample = panelDocument('help')?.querySelector('pre');
      if (sample) {
        sample.textContent = localToolsConfiguration(localToolsState());
      }
    },
  });
}
$('show-mechanism-guides').onchange = (e) => {
  void run('kap_view_set', { changes: { mechanismGuides: (e.target as HTMLInputElement).checked } });
};

function render(next: WorkspaceState, persist = true) {
  state = next;
  const p = project();
  mechanismPlayback?.sync();
  if (scrubIntent && (scrubIntent.projectId !== p?.id || scrubIntent.revision !== p?.revision)) {
    cancelScrub();
  }
  const sel = selected();
  $('project-tabs').innerHTML =
    state.projects
      .map(
        (item) =>
          `<div class="document-tab ${p?.id === item.id ? 'active' : ''}"><button class="document-tab-select" data-project="${item.id}" title="${esc(item.name)}.kaproj${engine.isDirty(item.id) ? ' · 未保存' : ''}"><span class="document-file-icon" aria-hidden="true">◇</span><span class="document-tab-name">${esc(item.name)}.kaproj${engine.isDirty(item.id) ? ' *' : ''}</span></button><button class="document-tab-close" data-close-project="${item.id}" aria-label="关闭 ${esc(item.name)}" title="关闭工程">${WINDOW_ICONS.close}</button></div>`,
      )
      .join('') +
    '<button class="document-tab-add" data-action="new" aria-label="新建工程" title="新建工程">＋</button>';
  $('active-title').textContent = p?.name || '没有打开的工程';
  $('menu-project').textContent = p?.name || '卡纸结构编辑器';
  $('dirty-status').textContent = p && engine.isDirty(p.id) ? '● 未保存' : '已保存';
  $('part-total').textContent = `${p?.parts.length || 0} 零件`;
  $('empty-overlay').hidden = !!p?.parts.length;
  $('tool-label').textContent = {
    select: '选择工具',
    translate: '移动工具',
    rotate: '旋转工具',
    scale: '缩放工具',
  }[state.view.tool];
  $('selection-status').textContent = state.selection.length
    ? `已选择 ${state.selection.length} 件 · ${sel?.code || ''}`
    : '未选择';
  $('model-status').textContent =
    `v${APP_VERSION} · build ${BUILD_ID} · Three.js 0.180 · ${p?.parts.length || 0} 零件 / ${p?.modules.length || 0} 模块 · mm`;
  const key = (p?.id || '') + ':' + (p?.revision || 0);
  if (revisionKey !== key) {
    shortcuts.close();
    revisionKey = key;
    viewport.setProject(p);
  }
  if (!recoveryWritable) {
    $('dirty-status').textContent += ' · 恢复暂停';
    $('dirty-status').title = '旧恢复数据暂不能读取，已保留原文。当前工作请手动保存工程文件。';
  } else {
    $('dirty-status').removeAttribute('title');
  }
  viewport.setSelection(state.selection);
  viewport.setViewState(state.view);
  viewport.setPlayback(state.playback);
  const mode = state.view.mode;
  $('viewport').hidden = mode === '2d';
  $('flat-viewport').hidden = mode === '3d';
  document.querySelector('.canvas-pair')!.classList.toggle('split', mode === 'split');
  ['3d', '2d', 'split'].forEach((m) => $('mode-' + m).classList.toggle('active', m === mode));
  viewport.resize();
  flat.setPart(sel, p);
  document
    .querySelectorAll('[data-tool]')
    .forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.tool === state.view.tool));
  document.querySelectorAll('[data-space]').forEach((b) => {
    b.classList.toggle('active', (b as HTMLElement).dataset.space === state.view.space);
    b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.space === state.view.space));
  });
  ($('auto-select') as HTMLInputElement).checked = state.view.autoSelect !== false;
  ($('show-transform') as HTMLInputElement).checked = state.view.showTransform !== false;
  ($('snap-toggle') as HTMLInputElement).checked = p?.settings.snap ?? true;
  ($('show-grid') as HTMLInputElement).checked = state.view.grid;
  ($('show-labels') as HTMLInputElement).checked = state.view.labels;
  ($('material-mode') as HTMLSelectElement).value = state.view.materialMode;
  ($('explosion') as HTMLInputElement).value = String(state.view.explosion);
  $('explosion-value').textContent = Math.round(state.view.explosion * 100) + '%';
  const pk =
    key +
    ':' +
    state.selection.join(',') +
    ':' +
    rightTab +
    ':' +
    inspectedJoint +
    ':' +
    inspectedModule +
    ':' +
    inspectedMaterial +
    ':' +
    (p ? selectedStock(p) : '');
  if (propsKey !== pk) {
    propsKey = pk;
    renderLeft();
    renderProperties();
    $('camera-select').innerHTML =
      '<option value="">全局镜头</option>' +
      (p?.cameras || []).map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  }
  ($('show-mechanism-guides') as HTMLInputElement).checked = state.view.mechanismGuides === true;
  ($('camera-select') as HTMLSelectElement).value = state.view.cameraId || '';
  renderTimeline();
  mechanismTimeline?.refresh();
  mechanismGraph?.refresh();
  updateDocumentIcons();
  panelElements('[data-physics-report-project]').forEach((el) => {
    const stale = el.querySelector<HTMLElement>('.physics-stale');
    if (stale) {
      stale.hidden =
        !!p &&
        el.dataset.physicsReportProject === p.id &&
        Number(el.dataset.physicsReportRevision) === p.revision;
    }
  });
  panelElements('[data-production-report-project]').forEach((el) => {
    const stale = el.querySelector<HTMLElement>('.preflight-stale');
    if (stale) {
      stale.hidden =
        !!p &&
        el.dataset.productionReportProject === p.id &&
        Number(el.dataset.productionReportRevision) === p.revision;
    }
  });
  panelElements('[data-mechanism-report-project]').forEach((el) => {
    const stale = el.querySelector<HTMLElement>('.mechanics-stale');
    if (stale) {
      stale.hidden =
        !!p && el.dataset.mechanismReportProject === p.id && Number(el.dataset.revision) === p.revision;
    }
  });
  playbackClock?.sync();
  if (restoreReady && persist && recoveryWritable && pref('file.recovery')) {
    clearTimeout((window as any).persistTimer);
    (window as any).persistTimer = setTimeout(
      () => {
        void flushRecovery().catch(() => {
          $('action-status').textContent = '自动恢复保存失败，请手动保存工程';
        });
      },
      Number(pref('file.delay')),
    );
  }
}
function renderLeft() {
  const p = project();
  const query = ($('part-search') as HTMLInputElement).value.toLowerCase();
  document
    .querySelectorAll('[data-left]')
    .forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.left === leftTab));
  $('folder-tools').hidden = leftTab !== 'parts' || !p;
  if (!p) {
    $('left-content').innerHTML = '<div class="empty-panel">新建或打开一个工程</div>';
    return;
  }
  if (leftTab === 'mechanics') {
    renderMechanismTree(
      $('left-content'),
      p.id,
      (p.mechanics?.mechanisms ?? []).map((m) => buildMechanismGraphData(p, m.id).tree),
      state.selection,
      query,
    );
    return;
  }
  if (leftTab === 'parts') {
    folderTree.render(p, state.selection, query);
  }
  if (leftTab === 'modules') {
    $('left-content').innerHTML =
      p.modules
        .map(
          (m) =>
            `<button class="module-row" data-module="${m.id}"><span style="background:${esc(m.color)}"></span><div>${esc(m.name)}<small>${m.partIds.length} 个零件</small></div></button>`,
        )
        .join('') + '<button class="add-row" data-action="add-module">＋ 新建模块</button>';
  }
  if (leftTab === 'assets') {
    $('left-content').innerHTML =
      `<div class="panel-section-title">印刷图像 <button data-action="import-image">＋</button></div><div class="asset-grid">${p.assets.map((a) => `<button data-asset="${a.id}"><img src="${esc(a.dataUrl)}" alt="${esc(a.name)}"><span>${esc(a.name)}</span></button>`).join('')}</div><div class="panel-section-title">材质 <button data-action="add-material">＋</button></div>${p.materials.map((m) => `<button class="material-row" data-material="${m.id}"><i style="background:${esc(m.color)}"></i><span>${esc(m.name)}</span><small>${m.type}</small></button>`).join('')}`;
  }
}
function renderProperties() {
  textureCleanup?.();
  textureCleanup = null;
  const p = project();
  const part = selected();
  if (rightTab === 'g2-mechanics' && p) {
    mechanicsPanel?.dispose();
    mechanicsPanel = null;
    mechanicsPanelProjectId = '';
    document
      .querySelectorAll('[data-right]')
      .forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.right === rightTab));
    if (g2MechanicsPanel && g2MechanicsPanelProjectId === p.id) {
      g2MechanicsPanel.refresh();
      return;
    }
    g2MechanicsPanel?.dispose();
    g2MechanicsPanelProjectId = p.id;
    g2MechanicsPanel = mountG2MechanicsPanel($('properties'), {
      getProject: project,
      getSelection: () => state.selection,
      execute: (name, args) => run(name, args),
      onError: (error) => toast(error instanceof Error ? error.message : String(error)),
      onFocus: (ids) => {
        void run('kap_selection_set', { partIds: ids }).then(() => viewport.fit(ids));
      },
      onDialogStateChange: (open) => {
        mechanicsDialogOpen = open;
        mechanismPlayback?.suspendClock();
      },
    });
    return;
  }
  g2MechanicsPanel?.dispose();
  g2MechanicsPanel = null;
  g2MechanicsPanelProjectId = '';
  if (rightTab === 'mechanics' && p) {
    document
      .querySelectorAll('[data-right]')
      .forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.right === rightTab));
    if (mechanicsPanel && mechanicsPanelProjectId === p.id) {
      mechanicsPanel.refresh();
      return;
    }
    mechanicsPanel?.dispose();
    mechanicsPanelProjectId = p.id;
    mechanicsPanel = mountMechanicsPanel($('properties'), {
      getProject: project,
      getSelection: () => state.selection,
      execute: (name, args) => run(name, args),
      onError: (error) => toast(error instanceof Error ? error.message : String(error)),
      onFocus: (ids) => {
        void run('kap_selection_set', { partIds: ids }).then(() => viewport.fit(ids));
      },
      onDialogStateChange: (open) => {
        mechanicsDialogOpen = open;
        mechanismPlayback?.suspendClock();
      },
      onPlaybackAction: async (action, id) => {
        if (action === 'start') {
          await mechanismPlayback!.start(id);
        } else if (action === 'pause') {
          mechanismPlayback!.pause();
        } else {
          mechanismPlayback!.reset();
        }
      },
    });
    return;
  }
  mechanicsPanel?.dispose();
  mechanicsPanel = null;
  mechanicsPanelProjectId = '';
  document
    .querySelectorAll('[data-right]')
    .forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.right === rightTab));
  if (!p) {
    $('properties').innerHTML = '<p class="empty-panel">先新建一个工程</p>';
    return;
  }
  let html = '';
  if (rightTab === 'part') {
    if (!part) {
      html =
        '<div class="empty-panel">选择零件后调整位置、尺寸与板厚。<br><button data-action="add-rectangle">＋ 新建零件</button></div>';
    } else {
      const b = box(part);
      html = `<h3>${esc(part.code)} <small>卡纸零件</small></h3><form data-form="part"><div class="form-grid">${field('名称', 'name', part.name, 'text')}${field('零件编号', 'code', part.code, 'text')}${field('宽度 mm', 'width', b.w)}${field('高度 mm', 'height', b.h)}${field('板厚 mm', 'thickness', part.thickness)}${select('生产板材', 'stockId', getPartStockId(part) || '', stockOptions(p))}${select('所属模块', 'moduleId', part.moduleId || '', [['', '未分组'], ...p.modules.map((m) => [m.id, m.name] as [string, string])])}${vector('位置 / mm', 'p', part.position)}${vector('旋转 / °', 'r', part.rotation)}${textarea('制作备注', 'notes', part.notes)}</div><div class="form-actions"><button class="primary" type="submit">应用属性</button><button type="button" data-action="open-texture">编辑贴图</button><button type="button" data-action="duplicate">复制</button><button type="button" data-action="delete" class="danger">删除</button></div></form><div class="inline-note">${part.locked ? '此零件已锁定，请先在层级中解锁。' : '缩放修改真实轮廓尺寸，板厚单独控制。'}</div>`;
    }
  }
  if (rightTab === 'profile') {
    html = part
      ? `<h3>${esc(part.code)} · 刀模轮廓</h3><div class="form-actions"><button data-action="view-2d">二维编辑</button><button data-action="view-split">并排观察</button></div><div class="inline-note">拖动顶点；双击边插入点；Shift 单击点删除。非法轮廓会拒绝并保留原数据。</div><div class="form-actions"><button data-action="add-hole">＋孔</button><button data-action="projection">插舌与开槽</button></div><form data-form="profile">${textarea('外轮廓 [[x,y],…]', 'outline', JSON.stringify(part.outline))}${textarea('内孔 [[[x,y],…],…]', 'holes', JSON.stringify(part.holes))}<button class="primary" type="submit">应用刀模</button></form><h4>贯穿孔 ${part.holes.length}</h4>${part.holes.map((h, i) => `<div class="list-row"><span>孔 ${i + 1} · ${h.length} 点</span><button data-hole-delete="${i}">删除</button></div>`).join('')}`
      : '<div class="empty-panel">先选择一个零件</div>';
  }
  if (rightTab === 'module') {
    const m = p.modules.find((m) => m.id === (inspectedModule || part?.moduleId)) || p.modules[0];
    html =
      `<h3>结构模块 <button data-action="add-module">＋</button></h3><select id="module-inspect">${p.modules.map((x) => `<option value="${x.id}" ${x.id === m?.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` +
      (m
        ? `<form data-form="module" data-id="${m.id}"><div class="form-grid">${field('名称', 'name', m.name, 'text')}${field('模块色', 'color', m.color, 'color')}${textarea('模块说明', 'notes', m.notes)}</div><p class="muted">${m.partIds.length} 个零件</p><div class="form-actions"><button class="primary" type="submit">应用模块</button><button type="button" data-action="assign-module" data-id="${m.id}">加入所选</button><button type="button" data-action="duplicate-module" data-id="${m.id}">复制模块</button><button type="button" data-action="delete-module" data-id="${m.id}">删除模块</button></div></form><form data-form="module-stock" class="stock-module-form" data-id="${m.id}">${select('当前成员的生产板材', 'stockId', part?.moduleId === m.id ? getPartStockId(part) || '' : '', stockOptions(p))}<button type="submit">分配到模块全部 ${m.partIds.length} 个零件</button><p class="inline-note">只影响已有成员，默认同步板厚；以后添加的零件单独选择板材。</p></form>`
        : '<div class="empty-panel">按产品结构建立模块</div>');
  }
  if (rightTab === 'joint') {
    const j = p.joints.find((j) => j.id === inspectedJoint) || p.joints[0];
    const projectionLink = p.projections?.find((l) => l.jointIds.includes(j?.id));
    html =
      `<h3>连接与配合</h3><div class="form-actions"><button data-action="projection" class="primary">插舌与开槽</button><button data-action="add-joint">记录连接</button></div>${linkRows(p)}<select id="joint-inspect">${p.joints.map((x) => `<option value="${x.id}" ${x.id === j?.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` +
      (j && projectionLink
        ? `<form data-form="projection-label" data-id="${esc(j.id)}"><div class="form-grid">${field('连接名称', 'name', j.name, 'text')}${textarea('连接备注', 'notes', j.notes)}</div><p class="inline-note">投影插接 · 总间隙 ${j.clearance} mm。孔位、角度和间隙由关联的插舌组管理。</p><div class="form-actions"><button type="submit">保存说明</button><button type="button" data-action="projection" data-id="${esc(projectionLink.id)}">查看与更新</button><button type="button" data-action="check-joint" data-id="${esc(j.id)}">检查</button></div></form>`
        : j
          ? `<form data-form="joint" data-id="${j.id}"><div class="form-grid">${field('连接名称', 'name', j.name, 'text')}${select(
              '连接方式',
              'type',
              j.type,
              [
                ['tab-slot', '插舌 / 槽'],
                ['cross-lap', '半槽互锁'],
                ['glue', '粘接'],
              ],
            )}${select(
              '零件 A',
              'partA',
              j.partA,
              p.parts.map((x) => [x.id, x.code + ' ' + x.name]),
            )}${select(
              '零件 B',
              'partB',
              j.partB,
              p.parts.map((x) => [x.id, x.code + ' ' + x.name]),
            )}${vector('A 本地锚点 mm', 'a', j.anchorA)}${vector('B 本地锚点 mm', 'b', j.anchorB)}${field('间隙 mm', 'clearance', j.clearance)}${textarea('连接备注', 'notes', j.notes)}</div><div class="form-actions"><button class="primary" type="submit">应用连接</button><button type="button" data-action="align-joint" data-id="${j.id}">对齐 B</button><button type="button" data-action="check-joint" data-id="${j.id}">检查</button><button type="button" data-action="delete-joint" data-id="${j.id}">删除</button></div></form>`
          : '<div class="inline-note">可新建插舌或使用已有插舌开槽。确认配合后可同时建立连接。</div>');
  }
  if (rightTab === 'texture') {
    html = '<div id="texture-panel-host"></div>';
  }
  if (rightTab === 'material') {
    const m = p.materials.find((m) => m.id === (inspectedMaterial || part?.materialId)) || p.materials[0];
    html =
      `<div id="material-library-host"></div><h3>正反面与切边</h3><select id="material-inspect">${p.materials.map((x) => `<option value="${x.id}" ${x.id === m?.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` +
      (m
        ? `<form data-form="material" data-id="${m.id}"><div class="form-grid">${field('材质名称', 'name', m.name, 'text')}${select(
            '纹理类型',
            'type',
            m.type,
            [
              ['paper', '纯色卡纸'],
              ['wood', '木纹'],
              ['brick', '砖墙'],
              ['plaster', '灰泥'],
              ['stone', '铺石'],
              ['roof', '屋架'],
              ['tile', '屋瓦'],
              ['image', '印刷图片'],
            ],
          )}${field('正面基色', 'color', m.color, 'color')}${field('背面纸色', 'backColor', m.backColor, 'color')}${field('切边颜色', 'edgeColor', m.edgeColor, 'color')}${field('正面粗糙度', 'roughness', m.roughness)}${field('正面金属度', 'metalness', m.metalness ?? 0)}${field('背面粗糙度', 'backRoughness', m.backRoughness ?? m.roughness)}${field('背面金属度', 'backMetalness', m.backMetalness ?? m.metalness ?? 0)}${select('正面印刷图', 'textureAssetId', m.textureAssetId || '', [['', '无'], ...p.assets.map((a) => [a.id, a.name] as [string, string])])}${select('背面印刷图', 'backTextureAssetId', m.backTextureAssetId || '', [['', '无'], ...p.assets.map((a) => [a.id, a.name] as [string, string])])}${field('UV X 倍率', 'u', m.textureScale[0])}${field('UV Y 倍率', 'v', m.textureScale[1])}${field('UV 旋转 °', 'textureRotation', m.textureRotation)}</div><div class="form-actions"><button class="primary" type="submit">应用材质</button><button type="button" data-action="assign-material" data-id="${m.id}">赋予所选</button><button type="button" data-action="import-image">导入图片</button><button type="button" data-action="delete-material" data-id="${m.id}">删除材质</button></div></form>`
        : '');
  }
  if (rightTab === 'step') {
    const s = p.steps.find((s) => s.id === state.playback.stepId) || p.steps[0];
    html =
      `<h3>装配步骤 <button data-action="add-step">＋</button></h3>` +
      (s
        ? `<form data-form="step" data-id="${s.id}"><div class="form-grid">${field('步骤名称', 'name', s.name, 'text')}${field('时长 s', 'duration', s.duration)}${vector('装入前偏移方向', 'd', s.direction)}${field('移开距离 mm', 'distance', s.distance)}${select('教程镜头', 'cameraId', s.cameraId || '', [['', '自动镜头'], ...p.cameras.map((c) => [c.id, c.name] as [string, string])])}${textarea('装配说明', 'notes', s.notes)}</div><h4>本步新增零件</h4><div class="check-list">${p.parts.map((part) => `<label><input type="checkbox" name="parts" value="${part.id}" ${s.partIds.includes(part.id) ? 'checked' : ''}>${esc(part.code)} ${esc(part.name)}</label>`).join('')}</div><div class="form-actions"><button class="primary" type="submit">应用步骤</button><button type="button" data-action="delete-step" data-id="${s.id}">删除步骤</button></div></form>`
        : '<div class="empty-panel">将模块或零件组织成装配顺序</div>');
  }
  if (rightTab === 'production') {
    const stockId = selectedStock(p);
    const m = getStockManufacturing(p, stockId);
    html = `<h3>生产板材</h3>${stockManagerHTML(p, stockId, state.selection.length)}<h4>当前板材的制造参数</h4><form data-form="production" data-stock-id="${esc(stockId ?? '')}"><div class="form-grid">${select(
      '工艺',
      'process',
      m.process,
      [
        ['die-cut', '印刷裱板 + 模切'],
        ['laser', '印刷板材 / 木板 + 激光'],
      ],
    )}${field('板材名称', 'materialName', m.materialName, 'text')}${field('实测板厚 mm', 'materialThickness', m.materialThickness)}${field('配合间隙 mm', 'fitClearance', m.fitClearance)}${field('板材宽 mm', 'sheetWidth', m.sheetWidth)}${field('板材高 mm', 'sheetHeight', m.sheetHeight)}${field('安全边距 mm', 'margin', m.margin)}${field('零件间距 mm', 'spacing', m.spacing)}${field('印刷出血 mm', 'bleed', m.bleed)}${field('激光刀缝 mm', 'kerf', m.kerf)}${field('最小特征 mm', 'minFeature', m.minFeature)}${field('最小桥宽 mm', 'minBridge', m.minBridge)}${field('印刷 DPI', 'printDpi', m.printDpi)}${field('旁注编号字号 mm', 'labelFontSizeMm', m.labelFontSizeMm ?? 2.5)}${select(
      '双面翻转',
      'duplexFlip',
      m.duplexFlip,
      [
        ['long-edge', '长边翻转'],
        ['short-edge', '短边翻转'],
      ],
    )}</div><div class="checkbox-row"><label><input name="registrationMarks" type="checkbox" ${m.registrationMarks ? 'checked' : ''}>套准标记</label><label><input name="allowRotation" type="checkbox" ${m.allowRotation ? 'checked' : ''}>允许旋转拼板</label><label><input name="partLabels" type="checkbox" ${m.partLabels !== false ? 'checked' : ''}>印刷旁注编号</label></div><p class="inline-note">编号印在零件旁的留白处，与说明书一致。正反面均标注，不覆盖图案；自动拼板会预留编号空间。</p><button class="primary" type="submit">应用板材参数并同步板厚</button></form><h4>工厂文件</h4><div class="form-actions"><button data-action="pack">自动拼板</button><button data-action="layout-preview">查看拼板</button><button data-action="layout-edit">调整位置</button><button data-action="preflight">生产前检查</button><button data-action="calibration">试插条</button><button data-action="export-sheet">导出单板刀线…</button></div><p class="inline-note">${p.layout ? `${p.layout.sheetCount} 张板材 / ${p.layout.placements.length} 个零件` : '尚未拼板'}。按板材 ID 分目录输出正反 PDF；每板附 ${extensions
      .formats(false, 'sheet')
      .map((v) => esc(v.id.toUpperCase()))
      .join(
        '/',
      )} 刀线及正反 TIFF，另有 BOM，另附整套说明书。</p><button class="primary full" data-action="production-export">导出整套生产 ZIP</button>${physicsSettingsHTML(p)}`;
  }
  if (rightTab === 'project') {
    html = `<h3>工程设置</h3><form data-form="project"><div class="form-grid">${field('工程名称', 'name', p.name, 'text')}${field('默认板厚 mm', 'defaultThickness', p.settings.defaultThickness)}${field('默认间隙 mm', 'clearance', p.settings.clearance)}${field('网格步长 mm', 'gridSize', p.settings.gridSize)}${field('背景颜色', 'background', p.settings.background, 'color')}</div><div class="form-actions"><button class="primary" type="submit">应用设置</button><button type="button" data-action="validate">校验工程</button></div></form><p class="inline-note">工程 ID ${esc(p.id)}<br>版本 ${p.revision}<br>${p.parts.length} 零件 / ${p.modules.length} 模块 / ${p.steps.length} 步骤<br>默认参数仅影响随后创建的零件。</p><div class="form-actions"><button data-action="save">保存工程包</button><button data-action="save-json">导出 JSON</button></div>`;
  }
  $('properties').innerHTML = html;
  if (rightTab === 'texture') {
    textureCleanup = mountTexturePanel($('texture-panel-host'), {
      project: p,
      part,
      execute: (name, args) => run(name, args),
      showPreview: (title, html) => showOutput(title, html, 820, 'preview'),
    });
  }
  if (rightTab === 'material') {
    textureCleanup = mountMaterialLibrary($('material-library-host'), {
      project: p,
      partIds: state.selection,
      side: 'both',
      execute: (name, args) => {
        if (name === 'kap_material_preset_apply') {
          inspectedMaterial = '';
        }
        return run(name, args);
      },
    });
  }
}
let timelineKey = '';
let renderedPlaying: boolean | undefined;
let timelineRows: HTMLElement[] = [];
function renderTimeline() {
  const p = project();
  const steps = p?.steps || [];
  const total = steps.reduce((sum, step) => sum + step.duration, 0);
  const key = JSON.stringify([
    p?.id,
    steps.map((step) => [step.id, step.name, step.duration, step.partIds.length]),
  ]);
  if (key !== timelineKey) {
    timelineKey = key;
    $('step-total').textContent = steps.length + ' 步骤';
    let time = 0;
    $('timeline-lanes').innerHTML =
      steps
        .map((step, index) => {
          const start = time;
          time += step.duration;
          return `<div class="step-lane" draggable="true" data-step="${esc(step.id)}" data-time="${start}"><div class="step-label"><b>${String(index + 1).padStart(2, '0')}</b><span>${esc(step.name)}</span><small>${step.partIds.length} 件</small></div><div class="step-track"><div class="step-block" style="left:${total ? (start / total) * 100 : 0}%;width:${total ? (step.duration / total) * 100 : 0}%"><i>◆</i><span>${step.duration}s</span><i>◆</i></div><div class="playhead" style="left:var(--timeline-playhead,0%)"></div></div></div>`;
        })
        .join('') || '<div class="empty-timeline">添加装配步骤，安排每个零件如何装入产品</div>';
    timelineRows = [...$('timeline-lanes').querySelectorAll<HTMLElement>('.step-lane')];
  }
  renderTimelinePlayback();
}
function renderTimelinePlayback() {
  const p = project();
  const steps = p?.steps || [];
  const total = steps.reduce((sum, step) => sum + step.duration, 0);
  const playback =
    scrubIntent && scrubIntent.projectId === p?.id
      ? { time: scrubIntent.time, playing: false, stepId: null }
      : state.playback;
  const text = `${playback.time.toFixed(2)}s / ${total.toFixed(2)}s`;
  if ($('time-readout').textContent !== text) {
    $('time-readout').textContent = text;
  }
  const slider = $('scrubber') as HTMLInputElement;
  if (slider.max !== String(total || 1)) {
    slider.max = String(total || 1);
  }
  if (Number(slider.value) !== playback.time) {
    slider.value = String(playback.time);
  }
  $('timeline-lanes').style.setProperty(
    '--timeline-playhead',
    `${total ? Math.min(100, (playback.time / total) * 100) : 0}%`,
  );
  const name = '当前步骤：' + (steps.find((step) => step.id === playback.stepId)?.name || '完整装配');
  if ($('active-step-name').textContent !== name) {
    $('active-step-name').textContent = name;
  }
  for (const row of timelineRows) {
    row.classList.toggle('active', row.dataset.step === playback.stepId);
  }
  if (renderedPlaying !== playback.playing) {
    renderedPlaying = playback.playing;
    updatePlayIcon(playback.playing);
  }
}
function renderTransient(change: TransientChange) {
  const previous = state.playback;
  state = { ...state, selection: change.selection, view: change.view, playback: change.playback };
  if (change.command === 'kap_playback_set') {
    viewport.setPlayback(change.playback);
    renderTimelinePlayback();
    if (previous.stepId !== change.playback.stepId && rightTab === 'step' && !propertyDraft()) {
      renderProperties();
    }
  } else {
    render(state, false);
  }
  playbackClock?.sync();
}
scrubUpdates = latestFrameUpdate<ScrubSample>(
  async (sample) => {
    try {
      await execute(
        'kap_playback_set',
        {
          projectId: sample.projectId,
          expectedRevision: sample.revision,
          changes: { time: sample.time, stepId: null, playing: false },
        },
        'scrub',
        () =>
          sample.epoch === scrubEpoch &&
          state.activeProjectId === sample.projectId &&
          project()?.revision === sample.revision,
      );
    } finally {
      if (scrubIntent === sample) {
        scrubIntent = undefined;
        renderTimelinePlayback();
      }
    }
  },
  (error) => toast(error instanceof Error ? error.message : String(error)),
);
function scrubTime(time: number) {
  const p = project();
  if (!p) {
    return;
  }
  const total = p.steps.reduce((sum, step) => sum + step.duration, 0);
  scrubIntent = {
    projectId: p.id,
    revision: p.revision,
    time: Math.max(0, Math.min(total, time)),
    epoch: scrubEpoch,
  };
  scrubUpdates!.schedule(scrubIntent);
  renderTimelinePlayback();
}

function readPaths() {
  try {
    return new Map<string, string>(JSON.parse(localStorage.getItem('kap-editor-file-paths') || '[]'));
  } catch {
    return new Map<string, string>();
  }
}
const savedPaths = readPaths();
let productionExportPending = false;
let videoExportPending = false;
let imageExportPending = false;
let sheetExportPending = false;
function flushRecovery() {
  if (!recoveryWritable) {
    return Promise.resolve();
  }
  const current = engine.state;
  const workspace = { ...current, playback: { ...current.playback, playing: false } };
  const snapshot = {
    version: 1,
    workspace,
    filePaths: [...savedPaths],
    savedProjects: workspace.projects
      .filter((p) => !engine.isDirty(p.id))
      .map((p) => ({ id: p.id, revision: p.revision })),
  };
  const task = recoveryQueue.then(async () => {
    if (nativeHost()) {
      await hostRequest('/__kap/recovery', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshot }),
      });
    } else {
      localStorage.setItem('kap-editor-workspace-v1', JSON.stringify(workspace));
      localStorage.setItem('kap-editor-file-paths', JSON.stringify(snapshot.filePaths));
    }
  });
  recoveryQueue = task.catch(() => {});
  return task;
}
async function saveUI(projectId: string, saveAs = false) {
  const p = engine.getProject(projectId);
  let outputPath = savedPaths.get(projectId);
  if (nativeHost() && window.kapHostChooseSave && (saveAs || !outputPath)) {
    const chosen = await chooseNativeSave(safeName(p.name) + '.kaproj');
    if (!chosen) {
      return false;
    }
    outputPath = chosen;
  }
  const result = await execute('kap_project_save', {
    projectId,
    format: 'kaproj',
    ...(outputPath ? { outputPath, overwrite: true } : {}),
  });
  if (result.path) {
    savedPaths.set(projectId, result.path);
    if (!nativeHost()) {
      localStorage.setItem('kap-editor-file-paths', JSON.stringify([...savedPaths]));
    }
  }
  return true;
}
function setClosePending(value: boolean) {
  closePending = value;
  document.documentElement.classList.toggle('close-pending', value);
  if (value) {
    menus.closeAll();
    shortcuts.close();
  }
  playbackClock?.reset();
  mechanismPlayback?.suspendClock();
}
function propertyDraft() {
  return document.querySelector<HTMLFormElement>('#properties form[data-form][data-dirty=true]');
}
function operationBusy() {
  return (
    productionExportPending ||
    videoExportPending ||
    imageExportPending ||
    sheetExportPending ||
    activeExportCount > 0 ||
    ioBusy ||
    !!document.querySelector('[data-texture-busy=true]') ||
    document.documentElement.classList.contains('ai-busy')
  );
}
async function closeProject(projectId: string) {
  if (closePending || operationBusy()) {
    toast('请先完成当前操作');
    return;
  }
  const draft = project()?.id === projectId ? propertyDraft() : null;
  const windowDraft = project()?.id === projectId && !!hasMechanicsDraft();
  const target = engine.getProject(projectId);
  if (!engine.isDirty(projectId) && !draft && !windowDraft) {
    await execute('kap_project_close', { projectId });
    return;
  }
  const confirmed = await confirmSave({
    title: '关闭工程',
    message: windowDraft
      ? '机构参数窗口还有未完成的输入。请继续编辑并确认，或放弃窗口输入后关闭工程。'
      : '“' + target.name + '”的修改尚未保存到工程文件。关闭后会从恢复工作区移除此工程。',
    saveLabel: '保存并关闭',
    discardLabel: '不保存并关闭',
    saveEnabled: !windowDraft,
    onPending: setClosePending,
    save: async (progress) => {
      progress('正在保存 ' + target.name + '…');
      if (draft) {
        await submitProperties(draft);
      }
      if (!(await saveUI(projectId))) {
        return false;
      }
      if (engine.isDirty(projectId)) {
        throw new Error('保存期间工程有新的修改');
      }
      await execute('kap_project_close', { projectId });
      return true;
    },
    discard: async () => {
      if (windowDraft) {
        cancelMechanicsDraft();
      }
      await execute('kap_project_close', { projectId });
    },
  });
  if (confirmed) {
    pendingAskCancel?.();
  }
}
function projection(request: ProjectionRequest = {}) {
  openProjection(
    {
      project,
      attach: (doc) => shortcuts.attach(doc),
      selection: () => state.selection,
      execute,
      watch: (fn) => engine.subscribeRevision(fn),
      highlight: (ids) => viewport.highlightProjection(ids),
      blocked: () => interactionBlocked() || !!propertyDraft(),
      notify: toast,
    },
    request,
  );
}
async function action(name: string, id?: string) {
  const p = project();
  const part = selected();
  menus.closeAll();
  if (name.startsWith('ext-') || name.startsWith('ext:')) {
    await extUI.invoke(name);
    return;
  }
  if (name === 'projection-locate') {
    const link = p?.projections?.find((l) => l.id === id);
    if (!p || !link) {
      return;
    }
    const partIds = [link.partA, link.partB];
    await execute('kap_selection_set', { projectId: p.id, partIds });
    viewport.fit(partIds);
    return;
  }
  if (name === 'projection') {
    projection(id ? { projectionId: id } : {});
    return;
  }
  if (name === 'app-paths' || name === 'global-settings') {
    openGlobalSettings();
    return;
  }
  if (
    pendingAskCancel &&
    desktopPanelsEnabled() &&
    !['diagnostic-logs', 'local-tools', 'help', 'mechanism-graph'].includes(name)
  ) {
    if (focusPanel('form') || focusPanel('small-form') || focusPanel('video')) {
      return;
    }
  }
  if (name === 'folder-create') {
    if (p) {
      await shortcuts.create();
    }
    return;
  }
  if (name === 'folder-group') {
    if (!state.selection.length) {
      toast('请先选择要编组的零件');
      return;
    }
    await shortcuts.group(state.selection);
    return;
  }
  if (name === 'rename-part') {
    if (p && part && state.selection.length === 1) {
      await shortcuts.rename(p, 'part', part.id, part.name);
    }
    return;
  }
  if (name === 'clear-selection') {
    if (p) {
      await run('kap_selection_set', { partIds: [] });
    }
    return;
  }
  if (name === 'toggle-timeline') {
    shortcuts.toggleTimeline();
    return;
  }
  if (name === 'mechanism-reset') {
    mechanismPlayback?.reset();
    return;
  }
  if (name === 'mechanics-panel' || name === 'new-gear' || name === 'new-board-mechanism') {
    setTab('mechanics');
    if (name === 'new-gear') {
      mechanicsPanel?.openGear();
    }
    if (name === 'new-board-mechanism') {
      mechanicsPanel?.openBoardModule();
    }
    return;
  }
  if (name === 'mechanism-graph') {
    if (!p?.mechanics?.mechanisms.length) {
      toast('先建立一个实际机构');
      return;
    }
    const host = document.createElement('div');
    showOutput('传动关系与实际轴系', host, 1160, 'graph');
    mechanismGraph = mountMechanismGraphPanel(host, {
      getProject: project,
      initialMechanismId: id ?? mechanismPlayback?.state.mechanismId ?? undefined,
      onFocus: async (target) => {
        await run('kap_selection_set', { partIds: target.partIds });
        viewport.fit(target.partIds);
      },
      onMechanismChange: (mechanismId) => {
        if (mechanismPlayback?.state.mechanismId !== mechanismId) {
          mechanismPlayback?.reset();
        }
        viewport.setMechanismGuidesVisible(
          ($('show-mechanism-guides') as HTMLInputElement).checked,
          mechanismId,
        );
      },
      onError: (error) => toast(error instanceof Error ? error.message : String(error)),
    });
    if (mechanismPlayback) {
      mechanismGraph.update(mechanismPlayback.state);
    }
    if (id) {
      mechanismGraph.selectMechanism(id);
    }
    return;
  }
  if (name === 'g2-mechanics-panel' || name.startsWith('new-g2-')) {
    setTab('g2-mechanics');
    if (rightTab === 'g2-mechanics' && name.startsWith('new-g2-')) {
      g2MechanicsPanel?.open(name.slice(7) as G2MechanicsKind);
    }
    return;
  }
  if (name.startsWith('g2-demo-')) {
    if (operationBusy() || hasMechanicsDraft()) {
      throw new Error('请先完成当前操作');
    }
    ioBusy = true;
    buildingMechanismDemo = true;
    mechanismPlayback?.reset();
    try {
      await createG2MechanismDemo(engine, name.slice(8) as G2DemoKind, (message) => {
        $('action-status').textContent = message;
      });
      setTab('mechanics');
      viewport.fit();
      toast('真实板件与装配路径已建立；运转与生产仍须专用检查');
    } finally {
      ioBusy = false;
      buildingMechanismDemo = false;
      mechanismPlayback?.sync();
    }
    return;
  }
  if (name === 'gear-demo') {
    if (operationBusy() || hasMechanicsDraft()) {
      throw new Error('请先完成当前操作');
    }
    ioBusy = true;
    buildingMechanismDemo = true;
    mechanismPlayback?.reset();
    try {
      await createGearMechanismDemo(engine, (message) => {
        $('action-status').textContent = message;
      });
      setTab('mechanics');
      viewport.fit();
      toast('已建立全板件样件；请完成运动和生产检查后打样');
    } finally {
      ioBusy = false;
      buildingMechanismDemo = false;
      mechanismPlayback?.sync();
    }
    return;
  }
  if (name === 'diagnostic-logs') {
    if (!focusPanel('diagnostics')) {
      showOutput('诊断日志', createDiagnosticPanel(String(pref('logs.filter'))), 940, 'diagnostics');
    }
    return;
  }
  if (name === 'new') {
    const f = await ask('新建卡纸玩具工程', field('工程名称', 'name', '未命名玩具', 'text'));
    if (f) {
      await execute('kap_project_create', { name: f.name });
    }
    return;
  }
  if (['open', 'import-svg', 'import-image'].includes(name)) {
    const input = $('file-input') as HTMLInputElement;
    input.accept =
      name === 'open'
        ? '.kaproj,.zip,.json'
        : name === 'import-svg'
          ? '.svg'
          : 'image/png,image/jpeg,image/webp';
    input.dataset.kind = name;
    input.value = '';
    await pickInput(
      input,
      name === 'open' ? 'project' : name === 'import-svg' ? 'svg' : 'image',
      () =>
        input.dataset.kind === name &&
        (name === 'open' || (p?.id === project()?.id && part?.id === selected()?.id)),
    );
    return;
  }
  if (name === 'projection-example') {
    await execute('kap_load_example', { preset: 'projection' });
    viewport.fit();
    const sample = project()!;
    await execute('kap_selection_set', { projectId: sample.id, partIds: sample.parts.map((v) => v.id) });
    setTab('joint');
    projection();
    return;
  }
  if (name === 'example' || name === 'validated-example') {
    await execute('kap_load_example', name === 'validated-example' ? { preset: 'validated-house' } : {});
    viewport.fit();
    if (name === 'example') {
      toast('旧结构参考未通过当前完整预检，请先检查后修改');
    }
    return;
  }
  if (name === 'local-tools') {
    if (focusPanel('tools')) {
      return;
    }
    localToolsPanel?.dispose();
    localToolsPanel = createLocalToolsPanel({
      state: localToolsState(),
      onPaths: openPathSettings,
      onCopyConfig: (text) =>
        (panelDocument('tools')?.defaultView ?? window).navigator.clipboard.writeText(text),
      onReconnect: async () => {
        if (!desktopBridge) {
          throw new Error('请打开桌面客户端');
        }
        await desktopBridge.reconnect();
      },
    });
    showOutput('本地工具连接与配置', localToolsPanel.element, LOCAL_TOOLS_DIALOG_WIDTH, 'tools');
    return;
  }
  if (name === 'help') {
    if (focusPanel('help')) {
      return;
    }
    const host = nativeHost();
    showOutput(
      '操作说明与 MCP',
      `<div class="help-copy"><h2>KaPlugin Editor · 卡纸玩具生产编辑器</h2><p>从卡纸轮廓开始，建立模块与插接关系，再做印刷拼板和装配步骤。</p><ol><li>创建矩形、圆形或多边形；二维刀模视图可直接拖动顶点。</li><li>设计板厚与插接公差，成对生成插舌和承接槽。</li><li>分配印刷材质，配置模切或激光工艺，自动拼板。</li><li>通过生产前检查后，按板材分别导出 已启用格式的刀线、TIFF/PDF 印刷、BOM 和教程。</li></ol><h3>本次交付与使用入口</h3><p>文件 → 样例：打开板件小屋、齿轮滑块及扩展机构。生产 → 检查：集中检查工程、装配、稳定性和机构。导出整套生产包时先选择保存路径，进度显示在右下角。</p><p>齿轮、齿条、内齿、行星、凸轮和连杆支持板件设计与理想运转预览。机构受载为实验功能，部分类型及完整工作周期仍在验证；未完成或失败的检查不会作为生产通过。当前无实物强度或耐久通过结论。</p><p>应用内计算没有固定时长截止；长任务可查看进度并主动取消。MCP 使用后台任务和 status/cancel 跟踪。</p><h3>快捷键</h3><p>Q 选择，W 移动，E 旋转，R 缩放，F 聚焦，Ctrl+D 复制，Delete 删除；Ctrl+Z/Shift+Z 撤销/重做，Ctrl+S 保存。</p><h3>MCP 本地连接</h3><p>${host ? '已连接本机容器，MCP 可控制当前工程。' : '在桌面客户端中启用本机文件与 MCP。浏览器版支持下载工程和导出。'}</p><pre>${esc(localToolsConfiguration(localToolsState()))}</pre><p>先打开编辑器。AI 使用稳定 ID 操作，共用同一命令和撤销记录。支持 ${service.catalog.length} 个工具。</p><h3>开源许可与源码</h3><p>KaPlugin Editor 自有代码使用 MIT。CDR 转换器由独立扩展提供，采用 AGPL-3.0-or-later。解压目录的 LICENSING.md 说明许可范围，source/KaPluginEditor-source.zip 提供对应源码。</p></div>`,
      770,
      'help',
    );
    return;
  }
  if (!p) {
    toast('请先新建工程');
    return;
  }
  if (name === 'mechanism-load-check' || (name === 'physics-check' && p.mechanics?.mechanisms.length)) {
    if (propertyDraft()) {
      await submitProperties(propertyDraft()!);
    }
    const target = engine.getProject(p.id);
    const mechanisms = target.mechanics?.mechanisms ?? [];
    if (!mechanisms.length) {
      throw new Error('请先建立机构成员');
    }
    mechanismPlayback?.pause();
    const f = await ask(
      '机构受载检查（实验）',
      select(
        '实际机构',
        'mechanismId',
        id ?? mechanisms[0].id,
        mechanisms.map((m) => [m.id, m.name]),
      ) +
        select('支撑模式', 'mode', 'free-ground', [
          ['free-ground', '自由机架与实际地面'],
          ['supported-frame', '理想外部固定机架'],
        ]) +
        select('自由机架驱动反力', 'driveReaction', 'frame', [
          ['frame', '输入与实际机架之间'],
          ['external-world', '外部手摇力矩'],
        ]) +
        select('方向', 'direction', 'both', [
          ['both', '正反两向'],
          ['forward', '正向'],
          ['reverse', '反向'],
        ]) +
        '<p class="inline-note">自由机架保留六个自由度，地面高度、摩擦、密度及稳定性门槛取工程重力参数。当前受载后端覆盖平行轴外齿、曲柄滑块、双转轴内齿对及真实板销四杆；实际是否通过以本次完整结果为准。默认按工程设置每向模拟 1 秒；时长留空时改按完整周期计算，无时长上限，可取消。理想孔轴/导轨、木料及胶水强度仍须实物标定。</p>' +
        field('每向至少输入圈数（留空仅检查所填时长）', 'minimumInputTurns', '', 'number', 'min="0.001"') +
        field(
          '每向时长 / 秒（留空检查完整周期）',
          'durationSec',
          getPhysicsSettings(target).mechanismLoadMode === 'full-cycle'
            ? ''
            : (getPhysicsSettings(target).mechanismDurationSec ?? 1),
          'number',
          'min="0.001" step="any"',
        ),
    );
    if (!f) {
      return;
    }
    const result = await run('kap_mechanism_physics_check', {
      projectId: target.id,
      mechanismId: f.mechanismId,
      expectedRevision: target.revision,
      mode: f.mode,
      ...(f.mode === 'free-ground' ? { driveReaction: f.driveReaction } : {}),
      direction: f.direction,
      background: false,
      ...(f.minimumInputTurns !== '' ? { minimumInputTurns: +f.minimumInputTurns } : {}),
      ...(f.durationSec !== '' ? { durationSec: +f.durationSec } : {}),
    });
    if (result.report) {
      showOutput('生产 · 机构受载与稳定性', mechanismPhysicsHTML(result.report, target));
    } else {
      toast(result.message);
    }
    return;
  }
  if (name === 'mechanism-check' || name === 'mechanism-cycle-check') {
    const mechanisms = p.mechanics?.mechanisms ?? [];
    if (!mechanisms.length) {
      throw new Error('请先建立机构成员');
    }
    let mechanismId = id ?? mechanisms[0].id;
    if (!id && mechanisms.length > 1) {
      const values = await ask(
        '选择要核验的机构',
        select(
          '机构',
          'mechanismId',
          mechanismId,
          mechanisms.map((m) => [m.id, m.name]),
        ),
      );
      if (!values) {
        return;
      }
      mechanismId = values.mechanismId;
    }
    const result = await run('kap_mechanism_check', {
      mechanismId,
      expectedRevision: p.revision,
      background: false,
      stage: name === 'mechanism-check' ? 'construction' : 'full-cycle',
    });
    if (result.report) {
      showOutput(
        name === 'mechanism-check' ? '生产 · 机构构造与连接' : '生产 · 机构完整周期与有限行程',
        mechanismConstructionHTML(result.report),
      );
    } else {
      toast(result.message);
    }
    return;
  }
  if (name === 'space-world' || name === 'space-local') {
    await run('kap_view_set', { changes: { space: name.slice(6) } });
    return;
  }
  if (name === 'show-transform') {
    await run('kap_view_set', { changes: { showTransform: state.view.showTransform === false } });
    return;
  }
  if (name.startsWith('view-')) {
    await run('kap_view_set', { changes: { mode: name.slice(5) } });
    return;
  }
  if (name === 'open-texture') {
    setTab('texture');
    return;
  }
  if (name === 'fit') {
    viewport.fit(state.selection);
    return;
  }
  if (name === 'save' || name === 'save-as') {
    const draft = propertyDraft();
    if (draft) {
      await submitProperties(draft);
    }
    if (await saveUI(p.id, name === 'save-as')) {
      toast('工程已保存');
    }
    return;
  }
  if (name === 'save-json') {
    const draft = propertyDraft();
    if (draft) {
      await submitProperties(draft);
    }
    await run('kap_project_save', { format: 'json' });
    toast('JSON 工程已导出');
    return;
  }
  if (name === 'undo' || name === 'redo') {
    await run('kap_history_' + name);
    return;
  }
  if (name === 'close-project') {
    await closeProject(p.id);
    return;
  }
  if (name === 'select-all') {
    await run('kap_selection_set', { partIds: p.parts.map((x) => x.id) });
    return;
  }
  if (name === 'add-rectangle' || name === 'add-circle') {
    const circle = name === 'add-circle';
    const f = await ask(
      circle ? '新建圆形卡纸' : '新建矩形卡纸',
      `<div class="form-grid">${field('零件名称', 'name', circle ? '圆形零件' : '矩形零件', 'text')}${circle ? field('半径 mm', 'radius', 30) : field('宽 mm', 'width', 100) + field('高 mm', 'height', 80)}${field('板厚 mm', 'thickness', p.settings.defaultThickness)}</div>`,
    );
    if (f) {
      const r = await run('kap_part_create', {
        name: f.name,
        shape: circle ? 'circle' : 'rectangle',
        ...(circle ? { radius: +f.radius } : { width: +f.width, height: +f.height }),
        thickness: +f.thickness,
      });
      await run('kap_selection_set', { partIds: [r.id] });
      viewport.fit();
    }
    return;
  }
  if (name === 'draw-polygon') {
    await run('kap_view_set', { changes: { mode: '2d' } });
    flat.beginPolygon((points) => {
      void run('kap_part_create', { shape: 'polygon', name: '绘制零件', outline: points }).then((r) =>
        run('kap_selection_set', { partIds: [r.id] }),
      );
    });
    return;
  }
  if (name === 'duplicate' || name === 'delete') {
    if (!part) {
      return;
    }
    await run('kap_batch', {
      commands: state.selection.map((partId) => ({
        name: name === 'duplicate' ? 'kap_part_duplicate' : 'kap_part_delete',
        args: { partId, ...(name === 'duplicate' ? { offset: [15, 0, 15] } : {}) },
      })),
    });
    return;
  }
  if (name === 'add-hole') {
    if (!part) {
      toast('请先选择一个零件');
      return;
    }
    const f = await ask(
      '添加矩形孔',
      `<div class="form-grid">${field('中心 X mm', 'x', 0)}${field('中心 Y mm', 'y', 10)}${field('宽 mm', 'width', 20)}${field('高 mm', 'depth', 20)}</div>`,
    );
    if (f) {
      const x = +f.x;
      const y = +f.y;
      const w = +f.width / 2;
      const h = +f.depth / 2;
      await run('kap_profile_hole_add', {
        partId: part.id,
        outline: [
          [x - w, y - h],
          [x + w, y - h],
          [x + w, y + h],
          [x - w, y + h],
        ],
      });
      setTab('profile');
    }
    return;
  }
  if (name === 'add-module' || name === 'module-from-selection') {
    const f = await ask(
      '新建模块',
      field('模块名称', 'name', '结构模块', 'text') + field('模块色', 'color', '#bd9258', 'color'),
    );
    if (f) {
      const r = await run('kap_module_create', {
        name: f.name,
        color: f.color,
        partIds: name === 'module-from-selection' ? state.selection : [],
      });
      inspectedModule = r.id;
      setTab('module');
    }
    return;
  }
  if (name === 'assign-module') {
    await run('kap_module_assign', { moduleId: id, partIds: state.selection });
    return;
  }
  if (name === 'duplicate-module') {
    const moduleId = id || inspectedModule || part?.moduleId || p.modules[0]?.id;
    if (moduleId) {
      await run('kap_module_duplicate', { moduleId, offset: [30, 0, 30] });
    }
    return;
  }
  if (name === 'delete-module') {
    await run('kap_module_delete', { moduleId: id });
    return;
  }
  if (name === 'add-material') {
    const f = await ask(
      '新建材质',
      field('材质名称', 'name', '新卡纸材质', 'text') + field('正面颜色', 'color', '#b9a47d', 'color'),
    );
    if (f) {
      const r = await run('kap_material_create', { name: f.name, color: f.color, type: 'paper' });
      inspectedMaterial = r.id;
      setTab('material');
    }
    return;
  }
  if (name === 'assign-material') {
    await run('kap_material_assign', { materialId: id, partIds: state.selection });
    return;
  }
  if (name === 'delete-material') {
    await run('kap_material_delete', { materialId: id });
    inspectedMaterial = '';
    propsKey = '';
    render(state);
    return;
  }
  if (name === 'asset-preview') {
    const a = p.assets.find((a) => a.id === id);
    if (a) {
      showOutput(
        a.name,
        '<img class="asset-preview-image" src="' +
          esc(a.dataUrl) +
          '" alt="' +
          esc(a.name) +
          '"><div class="form-actions"><button data-action="apply-image" data-id="' +
          a.id +
          '">创建印刷材质并赋予所选</button><button data-action="delete-asset" data-id="' +
          a.id +
          '">删除资源</button></div>',
        900,
        'preview',
      );
    }
    return;
  }
  if (name === 'apply-image') {
    const a = p.assets.find((a) => a.id === id);
    if (!a) {
      return;
    }
    const r = await run('kap_material_create', { name: a.name, type: 'image', textureAssetId: a.id });
    if (state.selection.length) {
      await run('kap_material_assign', { materialId: r.id, partIds: state.selection });
    }
    inspectedMaterial = r.id;
    closePreview();
    setTab('texture');
    return;
  }
  if (name === 'delete-asset') {
    await run('kap_asset_delete', { assetId: id });
    closePreview();
    return;
  }
  if (name === 'add-joint') {
    if (p.parts.length < 2) {
      toast('至少需要两个零件');
      return;
    }
    const list = p.parts.map((x) => [x.id, x.code + ' ' + x.name] as [string, string]);
    const first = state.selection[0] || p.parts[0].id;
    const f = await ask(
      '记录连接',
      `<div class="form-grid">${select('零件 A', 'partA', first, list)}${select('零件 B', 'partB', state.selection[1] || p.parts.find((x) => x.id !== first)!.id, list)}${field('名称', 'name', '插接连接', 'text')}${field('间隙 mm', 'clearance', getManufacturing(p).fitClearance)}${field('A 锚点 X', 'x', 0)}${field('A 锚点 Y', 'y', 0)}</div><p class="inline-note">只记录连接，不修改板件轮廓。制作实体插舌和槽孔请使用「插舌与开槽」。</p>`,
    );
    if (f) {
      await run('kap_joint_create', {
        name: f.name,
        type: 'tab-slot',
        partA: f.partA,
        partB: f.partB,
        anchorA: [+f.x, +f.y, 0],
        anchorB: [0, 0, 0],
        clearance: +f.clearance,
      });
      setTab('joint');
    }
    return;
  }
  if (name === 'align-joint') {
    await run('kap_joint_align', { jointId: id, movingPart: 'B' });
    return;
  }
  if (name === 'delete-joint') {
    await run('kap_joint_delete', { jointId: id });
    return;
  }
  if (name === 'check-joint') {
    const result = await run('kap_joint_check', { jointId: id });
    showOutput('连接检查', `<pre>${esc(JSON.stringify(result, null, 2))}</pre>`);
    return;
  }
  if (name === 'add-step') {
    const f = await ask(
      '新增装配步骤',
      field('步骤名称', 'name', '装入零件', 'text') + field('时长 s', 'duration', pref('timeline.duration')),
    );
    if (f) {
      const r = await run('kap_step_create', {
        name: f.name,
        partIds: state.selection,
        direction: [0, 1, 0],
        distance: Number(pref('timeline.distance')),
        duration: +f.duration,
      });
      await run('kap_playback_set', {
        changes: { stepId: r.id, time: p.steps.reduce((t, s) => t + s.duration, 0), playing: false },
      });
      setTab('step');
    }
    return;
  }
  if (name === 'steps-from-modules') {
    if (!p.modules.length) {
      toast('请先建立模块');
      return;
    }
    await run('kap_batch', {
      commands: p.modules.map((m) => ({
        name: 'kap_step_create',
        args: {
          name: m.name,
          partIds: m.partIds,
          notes: m.notes,
          duration: Number(pref('timeline.duration')),
          direction: [0, 1, 0],
          distance: Number(pref('timeline.distance')),
        },
      })),
    });
    return;
  }
  if (name === 'delete-step') {
    await run('kap_step_delete', { stepId: id });
    return;
  }
  if (name === 'assemble') {
    await run('kap_playback_set', { changes: { playing: false, stepId: null, time: 0 } });
    await run('kap_view_set', { changes: { explosion: 0 } });
    return;
  }
  if (name === 'play') {
    await scrubUpdates!.flush();
    if (project()?.id !== p.id) {
      return;
    }
    if (!p.steps.length) {
      toast('先添加装配步骤');
      return;
    }
    const total = p.steps.reduce((t, s) => t + s.duration, 0);
    await run('kap_playback_set', {
      changes: {
        playing: !state.playback.playing,
        stepId: null,
        time: state.playback.time >= total ? 0 : state.playback.time,
      },
    });
    return;
  }
  if (name === 'camera-save') {
    const f = await ask('保存当前镜头', field('镜头名称', 'name', '镜头 ' + (p.cameras.length + 1), 'text'));
    if (f) {
      const c = viewport.getCamera();
      await run('kap_camera_create', {
        name: f.name,
        position: c.position,
        target: c.target,
        projection: c.projection,
        zoom: c.zoom,
      });
    }
    return;
  }
  if (name === 'production-panel' || name === 'stock-manage') {
    setTab('production');
    return;
  }
  if (
    ['stock-create', 'stock-copy', 'stock-delete', 'stock-assign-selected', 'stock-assign-module'].includes(
      name,
    )
  ) {
    const stockId = selectedStock(p);
    const moduleId = ($('properties').querySelector('#stock-module-target') as HTMLSelectElement | null)
      ?.value;
    const partIds = [...state.selection];
    const draft = propertyDraft();
    if (draft) {
      await submitProperties(draft);
    }
    const current = engine.getProject(p.id);
    const manufacturing = getStockManufacturing(current, stockId);
    if (name === 'stock-create' || name === 'stock-copy') {
      const f = await ask(
        name === 'stock-copy' ? '复制生产板材' : '新增生产板材',
        '<div class="form-grid">' +
          field(
            '板材名称',
            'name',
            name === 'stock-copy' ? manufacturing.materialName + ' 副本' : '新板材',
            'text',
          ) +
          select('工艺', 'process', manufacturing.process, [
            ['die-cut', '印刷裱板 + 模切'],
            ['laser', '印刷板材 / 木板 + 激光'],
          ]) +
          field('实测板厚 mm', 'materialThickness', manufacturing.materialThickness, 'number', 'min="0.01"') +
          field('板材宽 mm', 'sheetWidth', manufacturing.sheetWidth) +
          field('板材高 mm', 'sheetHeight', manufacturing.sheetHeight) +
          '</div><p class="inline-note">其他制造参数从当前板材复制，之后独立编辑。创建后可分配给零件或模块。</p>',
      );
      if (!f) {
        return;
      }
      const values = {
        ...manufacturing,
        process: f.process,
        materialThickness: +f.materialThickness,
        sheetWidth: +f.sheetWidth,
        sheetHeight: +f.sheetHeight,
        materialName: f.name,
        kerf: f.process === 'die-cut' ? 0 : manufacturing.kerf,
      };
      validateManufacturing(values);
      const created = await run('kap_stock_create', {
        projectId: current.id,
        expectedRevision: current.revision,
        name: f.name,
        manufacturing: values,
      });
      inspectedStock = created.id;
      inspectedStockProject = current.id;
      setTab('production');
      toast('已新增独立板材，可分配给零件或模块');
      return;
    }
    if (name === 'stock-delete') {
      if (stockId === null) {
        toast('默认板材不能删除');
        return;
      }
      const count = current.parts.filter((part) => getPartStockId(part) === stockId).length;
      const f = await ask(
        '删除生产板材',
        `<p>删除“${esc(manufacturing.materialName)}”？${count ? `当前 ${count} 个零件必须改用另一款板材；板厚会同步，孔槽需要重检。` : '当前没有零件使用这款板材。'}</p>` +
          (count
            ? select('替换为', 'replacementStockId', '__choose__', [
                ['__choose__', '请选择替换板材'],
                ...stockOptions(current).filter(([value]) => value !== stockId),
              ])
            : ''),
        'message',
      );
      if (!f) {
        return;
      }
      if (count && f.replacementStockId === '__choose__') {
        throw new Error('未选择替换板材，原板材和零件均未修改');
      }
      await run('kap_stock_delete', {
        projectId: current.id,
        expectedRevision: current.revision,
        stockId,
        ...(count ? { replacementStockId: f.replacementStockId || null } : {}),
      });
      inspectedStock = null;
      setTab('production');
      toast('已删除板材，请重新拼板并检查孔槽');
      return;
    }
    if (name === 'stock-assign-selected' && !partIds.length) {
      toast('请先选择零件');
      return;
    }
    if (name === 'stock-assign-module' && !moduleId) {
      toast('请先选择模块');
      return;
    }
    await run('kap_stock_assign', {
      projectId: current.id,
      expectedRevision: current.revision,
      stockId,
      ...(name === 'stock-assign-module' ? { moduleId } : { partIds }),
    });
    toast('板材和厚度已分配，请重新拼板并检查孔槽');
    return;
  }
  if (name === 'pack') {
    const draft = propertyDraft();
    if (draft) {
      await submitProperties(draft);
    }
    await run('kap_layout_pack');
    setTab('production');
    await action('layout-preview');
    return;
  }
  if (name === 'layout-preview') {
    const layout = p.layout;
    if (!layout) {
      toast('请先自动拼板');
      return;
    }
    const labelIssues = getPrintLabels(p, layout).diagnostics;
    showOutput(
      '生产拼板 · mm',
      `${labelIssues.length ? `<div role="alert" class="danger">${labelIssues.map((d) => `<p>${esc(d.message)}</p>`).join('')}</div>` : ''}<div class="layout-preview">${Array.from(
        { length: layout.sheetCount },
        (_, i) => {
          const m = getSheetManufacturing(p, layout, i);
          const stockId = getSheetStockId(layout, i);
          return `<figure><figcaption>板 ${i + 1} / ${layout.sheetCount} · ${esc(m.materialName)} · ${m.materialThickness} mm<br>${m.process === 'laser' ? '激光切割' : '模切'} · ${m.sheetWidth} × ${m.sheetHeight} mm<span class="stock-page-id">板材 ID：${esc(stockId ?? 'default')}</span></figcaption>${sheetSVG(p, layout, i, true)}</figure>`;
        },
      ).join('')}</div>`,
      1050,
      'layout',
    );
    return;
  }
  if (name === 'preflight' || name === 'assembly-check') {
    if (propertyDraft()) {
      await submitProperties(propertyDraft()!);
    }
    const result = await run(name === 'preflight' ? 'kap_production_preflight' : 'kap_assembly_check');
    lastPreflight = result;
    lastPhysicsReport = result.physics || null;
    showOutput(name === 'preflight' ? '生产前完整检查' : '结构与装配检查', preflightPanelHTML(result));
    return;
  }
  if (name === 'preflight-focus') {
    if (!lastPreflight || lastPreflight.projectId !== p.id) {
      toast('请先切回检查时的工程');
      return;
    }
    const ids = preflightPartIds(lastPreflight, Number(id), p);
    if (ids.length) {
      folderTree.revealSelection(p, ids);
      leftTab = 'parts';
      ($('part-search') as HTMLInputElement).value = '';
      await run('kap_selection_set', { partIds: ids });
      await run('kap_view_set', { changes: { mode: '3d' } });
      renderLeft();
      $('left-content')
        .querySelector('[data-part="' + CSS.escape(ids[0]) + '"]')
        ?.scrollIntoView({ block: 'nearest' });
      viewport.fit(ids);
    } else {
      toast('相关零件不存在，请重新检查');
    }
    return;
  }
  if (name === 'preflight' || name === 'validate' || name === 'physics-check') {
    if (name !== 'validate' && propertyDraft()) {
      await submitProperties(propertyDraft()!);
    }
    const result = await run(
      name === 'validate'
        ? 'kap_project_validate'
        : name === 'physics-check'
          ? 'kap_physics_check'
          : 'kap_production_preflight',
    );
    const issues = (result.diagnostics || result.issues || []).filter(
      (d: any) => !result.physics || !d.code.startsWith('PHYSICS_'),
    );
    if (result.physics) {
      lastPhysicsReport = result.physics;
    }
    const other =
      name === 'physics-check'
        ? ''
        : `<div class="check-results ${result.physics ? 'physics-other-checks' : ''}"><h3>${issues.some((d: any) => d.severity === 'error') ? '检查存在需要修复的问题' : result.physics ? '其他检查结果' : '工程检查完成'}</h3>${issues.map((d: any) => `<div class="diagnostic ${d.severity}"><b>${esc(d.code)}</b><p>${esc(d.message)}</p></div>`).join('') || '<p>未发现其他检查问题。</p>'}</div>`;
    showOutput(
      name === 'validate' ? '工程检查' : name === 'physics-check' ? '物理稳定性检查' : '生产前检查',
      `${result.physics ? physicsReportHTML(result.physics) : ''}${other}`,
    );
    return;
  }
  if (name === 'physics-focus') {
    const r = lastPhysicsReport;
    if (!r || r.projectId !== p.id) {
      toast('请先切回检查时的工程');
      return;
    }
    const ids =
      id === 'all'
        ? r.parts.filter((x) => x.failed).map((x) => x.partId)
        : id?.startsWith('module:')
          ? r.modules.find((x) => (x.moduleId || '') === id.slice(7))?.movedPartIds || []
          : id?.startsWith('part:')
            ? [id.slice(5)]
            : [];
    const valid = ids.filter((partId) => p.parts.some((part) => part.id === partId));
    if (valid.length) {
      folderTree.revealSelection(p, valid);
      leftTab = 'parts';
      ($('part-search') as HTMLInputElement).value = '';
      await run('kap_selection_set', { partIds: valid });
      renderLeft();
      document.querySelector(`[data-part="${CSS.escape(valid[0])}"]`)?.scrollIntoView({ block: 'nearest' });
      viewport.fit(valid);
      if (valid.every((partId) => !p.parts.find((part) => part.id === partId)?.visible)) {
        toast('已在左侧选中异常零件；这些零件目前处于隐藏状态');
      }
    } else {
      toast('报告中的零件已被删除，请重新检查');
    }
    return;
  }
  if (name === 'production-export') {
    if (operationBusy()) {
      toast('请先完成当前操作');
      return;
    }
    productionExportPending = true;
    try {
      let outputPath: string | undefined;
      if (nativeHost()) {
        if (!window.kapHostChooseSave) {
          throw Object.assign(new Error('保存路径对话框不可用，请重新打开桌面客户端。'), {
            code: 'SAVE_DIALOG_UNAVAILABLE',
          });
        }
        const chosen = await chooseNativeSave(safeName(p.name) + '-production.zip');
        if (!chosen) {
          return;
        }
        if (!/\.zip$/i.test(chosen)) {
          throw new Error('生产包应保存为 .zip 文件，请重新选择文件名。');
        }
        outputPath = chosen;
      }
      const draft = propertyDraft();
      if (draft) {
        await submitProperties(draft);
      }
      const current = engine.getProject(p.id);
      const target = { projectId: p.id };
      if (!current.layout) {
        await run('kap_layout_pack', target);
      } else if (current.layout.sourceRevision !== current.revision) {
        await run('kap_layout_set', {
          ...target,
          placements: current.layout.placements,
          sheetCount: current.layout.sheetCount,
          ...(current.layout.sheetStockIds ? { sheetStockIds: current.layout.sheetStockIds } : {}),
        });
      }
      const saved = await run('kap_export_production', {
        ...target,
        ...(outputPath ? { outputPath, overwrite: true } : {}),
      });
      const missing = saved.manifest?.cutting?.missing?.map((v: any) => v.id.toUpperCase()).join('、');
      toast(
        (saved.path ? '生产包已保存：' + saved.path : '整套生产资料已导出') +
          (missing ? ' · 未生成 ' + missing + '，请在扩展中心启用' : ''),
      );
    } finally {
      productionExportPending = false;
    }
    return;
  }
  if (name === 'export-sheet') {
    if (operationBusy()) {
      toast('请先完成当前操作');
      return;
    }
    if (!p.layout?.sheetCount) {
      toast('请先自动拼板，再选择要导出的单板');
      return;
    }
    sheetExportPending = true;
    playbackClock?.reset();
    try {
      const current = engine.getProject(p.id);
      const layout = current.layout!;
      const sheets: Array<[string, string]> = Array.from({ length: layout.sheetCount }, (_, sheet) => {
        const m = getSheetManufacturing(current, layout, sheet);
        const stockId = getSheetStockId(layout, sheet) ?? 'default';
        return [
          String(sheet),
          `板 ${sheet + 1} · ${m.materialName} · ID ${stockId} · ${m.sheetWidth} × ${m.sheetHeight} mm`,
        ];
      });
      const formats = extensions.formats(false, 'sheet');
      const f = await ask(
        '导出单板刀线',
        '<div class="form-grid">' +
          select('生产板号 / 板材', 'sheet', '0', sheets) +
          select(
            '文件格式',
            'format',
            formats.find((v) => v.id === id)?.id || (formats.some((v) => v.id === 'cdr') ? 'cdr' : 'svg'),
            formats.map((v) => [v.id, v.label || v.id.toUpperCase() + ' 刀线']),
          ) +
          '</div><p class="inline-note">按真实板幅导出，激光刀线已包含刀缝补偿。可在扩展中心安装其他输出格式。</p>',
      );
      if (!f) {
        return;
      }
      const sheet = Number(f.sheet);
      const format = String(f.format);
      if (
        !Number.isInteger(sheet) ||
        sheet < 0 ||
        sheet >= layout.sheetCount ||
        !formats.some((v) => v.id === format)
      ) {
        throw new Error('请选择有效的板号和刀线格式。');
      }
      let outputPath: string | undefined;
      if (nativeHost()) {
        if (!window.kapHostChooseSave) {
          throw Object.assign(new Error('保存路径对话框不可用，请重新打开桌面客户端。'), {
            code: 'SAVE_DIALOG_UNAVAILABLE',
          });
        }
        const chosen = await chooseNativeSave(`${safeName(current.name)}-sheet-${sheet + 1}.${format}`);
        if (!chosen) {
          return;
        }
        if (!chosen.toLowerCase().endsWith('.' + format)) {
          throw new Error(`刀线应保存为 .${format} 文件，请重新选择文件名。`);
        }
        outputPath = chosen;
      }
      if (project()?.id !== current.id || engine.getProject(current.id).revision !== current.revision) {
        throw new Error('选择文件期间工程已发生变化，请重新选择生产板号。');
      }
      const draft = propertyDraft();
      if (draft) {
        await submitProperties(draft);
      }
      const updated = engine.getProject(current.id);
      const target = { projectId: current.id };
      // Keep the chosen sheet's identity when a stock draft invalidates the
      // cached layout. The shared layout validator rejects placements that no
      // longer fit; silently repacking here could export a different board.
      const selectedLayout = updated.layout ?? layout;
      if (!updated.layout || updated.layout.sourceRevision !== updated.revision) {
        await run('kap_layout_set', {
          ...target,
          expectedRevision: updated.revision,
          placements: selectedLayout.placements,
          sheetCount: selectedLayout.sheetCount,
          ...(selectedLayout.sheetStockIds ? { sheetStockIds: selectedLayout.sheetStockIds } : {}),
        });
      }
      const ready = engine.getProject(current.id);
      const saved = await run('kap_export_sheet', {
        ...target,
        expectedRevision: ready.revision,
        sheet,
        format,
        ...(outputPath ? { outputPath, overwrite: true } : {}),
      });
      toast(saved.path ? '单板刀线已保存：' + saved.path : '单板刀线已导出');
    } finally {
      sheetExportPending = false;
      playbackClock?.reset();
    }
    return;
  }
  if (name === 'layout-edit') {
    const layout = p.layout;
    if (!layout || !layout.placements.length) {
      toast('请先生成拼板');
      return;
    }
    const current = layout.placements.find((pl) => pl.partId === part?.id) || layout.placements[0];
    const sheetOptions = (partId: string): Array<[string, string]> => {
      const target = p.parts.find((item) => item.id === partId)!;
      return Array.from({ length: layout.sheetCount }, (_, sheet) => sheet)
        .filter((sheet) => getSheetStockId(layout, sheet) === getPartStockId(target))
        .map((sheet) => [
          String(sheet),
          `板 ${sheet + 1} · ${stockLabel(p, getSheetStockId(layout, sheet))}`,
        ]);
    };
    const answer = ask(
      '调整生产拼板位置',
      '<div class="form-grid">' +
        select(
          '零件',
          'partId',
          current.partId,
          p.parts.map((x) => [x.id, x.code + ' ' + x.name]),
        ) +
        select('同款板材的版面', 'sheet', String(current.sheet), sheetOptions(current.partId)) +
        field('X / mm', 'x', current.x) +
        field('Y / mm', 'y', current.y) +
        select('旋转', 'rotation', String(current.rotation), [
          ['0', '0°'],
          ['90', '90°'],
        ]) +
        '</div><p class="inline-note">坐标为零件名义包围盒左上角，只能移到同一板材 ID 的版面，软件检查出血与板材边界。</p>',
    );
    $('dialog-fields')
      .querySelector<HTMLSelectElement>('[name="partId"]')!
      .addEventListener('change', (event) => {
        const partId = (event.target as HTMLSelectElement).value;
        const placed = layout.placements.find((item) => item.partId === partId)!;
        const sheets = $('dialog-fields').querySelector<HTMLSelectElement>('[name="sheet"]')!;
        sheets.innerHTML = sheetOptions(partId)
          .map(([value, label]) => `<option value="${value}">${esc(label)}</option>`)
          .join('');
        sheets.value = String(placed.sheet);
        for (const key of ['x', 'y', 'rotation'] as const) {
          (
            $('dialog-fields').querySelector(`[name="${key}"]`) as HTMLInputElement | HTMLSelectElement
          ).value = String(placed[key]);
        }
      });
    const f = await answer;
    if (f) {
      const placements = layout.placements.map((pl) =>
        pl.partId === f.partId ? { ...pl, sheet: +f.sheet, x: +f.x, y: +f.y, rotation: +f.rotation } : pl,
      );
      await run('kap_layout_set', {
        projectId: p.id,
        expectedRevision: p.revision,
        placements,
        sheetCount: layout.sheetCount,
        ...(layout.sheetStockIds ? { sheetStockIds: layout.sheetStockIds } : {}),
      });
      await action('layout-preview');
    }
    return;
  }
  if (name === 'calibration') {
    const stockId = selectedStock(p);
    const draft = propertyDraft();
    if (draft) {
      await submitProperties(draft);
    }
    await run('kap_export_calibration', { stockId });
    return;
  }
  if (name === 'export-png' || name === 'export-image') {
    if (operationBusy()) {
      toast('请先完成当前操作');
      return;
    }
    if (!p.parts.some((part) => part.visible)) {
      toast('先添加或显示零件，再导出图片');
      return;
    }
    imageExportPending = true;
    playbackClock?.reset();
    mechanismPlayback?.suspendClock();
    try {
      const current = engine.getProject(p.id);
      const host = $('viewport');
      const request = await showImageExportDialog({
        defaults: preferences(),
        project: current,
        selection: [...state.selection],
        viewportSize: { width: host.clientWidth, height: host.clientHeight },
        currentTime: state.playback.time,
        currentMechanism: viewport.getMechanismPreview() ?? undefined,
        playback: { ...state.playback },
        camera: viewport.getCamera(),
        preview: (args) => run('kap_preview_image', { projectId: current.id, ...args }),
      });
      if (!request) {
        return;
      }
      const extension = request.format === 'jpeg' ? 'jpg' : request.format || 'png';
      let outputPath: string | undefined;
      if (nativeHost()) {
        if (!window.kapHostChooseSave) {
          throw Object.assign(new Error('保存路径对话框不可用，请重新打开桌面客户端。'), {
            code: 'SAVE_DIALOG_UNAVAILABLE',
          });
        }
        const chosen = await chooseNativeSave(safeName(current.name) + '.' + extension);
        if (!chosen) {
          return;
        }
        outputPath = chosen;
      }
      const saved = await run('kap_export_image', {
        projectId: current.id,
        ...request,
        ...(outputPath ? { outputPath, overwrite: true } : {}),
      });
      toast(saved.path ? '图片已保存：' + saved.path : '图片已导出');
    } finally {
      imageExportPending = false;
      playbackClock?.reset();
      mechanismPlayback?.suspendClock();
    }
    return;
  }
  if (name === 'export-video') {
    if (operationBusy()) {
      toast('请先完成当前操作');
      return;
    }
    if (!p.parts.length || (!p.steps.length && !p.mechanics?.mechanisms.length)) {
      toast('先添加零件与装配步骤或可运行机构，再导出视频');
      return;
    }
    videoExportPending = true;
    playbackClock?.reset();
    mechanismPlayback?.suspendClock();
    try {
      const current = engine.getProject(p.id);
      const duration = current.steps.reduce((sum, step) => sum + step.duration, 0);
      const mechanisms = current.mechanics?.mechanisms ?? [];
      const currentPreview = viewport.getMechanismPreview();
      let selectedDuration = duration;
      let selectedMinimum = 0;
      let rangePending = false;
      let rangeEpoch = 0;
      const contents: Array<[string, string]> = [
        ...(duration ? [['assembly', '装配步骤视频'] as [string, string]] : []),
        ...mechanisms.map((m) => ['mechanism:' + m.id, '机构运转 · ' + m.name] as [string, string]),
      ];
      const initialContent = currentPreview ? 'mechanism:' + currentPreview.mechanismId : contents[0][0];
      const sizeKey = pref('video.width') + 'x' + pref('video.height');
      const fields =
        '<div class="form-grid">' +
        select('视频内容', 'content', initialContent, contents) +
        select('画面尺寸', 'resolution', ['1280x720', '1920x1080'].includes(sizeKey) ? sizeKey : 'custom', [
          ['1280x720', '720p · 1280 × 720'],
          ['1920x1080', '1080p · 1920 × 1080'],
          ['custom', '自定义尺寸'],
        ]) +
        select('帧率', 'fps', String(pref('video.fps')), [
          ['30', '30 帧 / 秒'],
          ['60', '60 帧 / 秒'],
        ]) +
        field('宽度 / px', 'width', pref('video.width'), 'number', 'min="256" max="3840" disabled') +
        field('高度 / px', 'height', pref('video.height'), 'number', 'min="256" max="2160" disabled') +
        field('视频码率 / Mbps', 'bitrateMbps', pref('video.bitrate'), 'number', 'min="1" max="50"') +
        select('镜头', 'cameraId', '', [
          ['', '自动全景'],
          ['current', '当前视角'],
          ...current.cameras.map((camera) => [camera.id, camera.name] as [string, string]),
        ]) +
        field('开始时间 / 秒', 'startTime', 0, 'number', `min="0" max="${duration}"`) +
        field('结束时间 / 秒', 'endTime', duration, 'number', `min="0" max="${duration}"`) +
        '</div><p class="inline-note">按固定帧率逐帧渲染为 MP4，导出速度不影响视频帧率。镜头会覆盖装配运动范围；自定义宽高须为偶数。可在右下角查看进度或取消。</p>';
      const answer = ask(mechanisms.length ? '导出视频 MP4' : '导出装配视频 MP4', fields);
      const resolution = $('dialog-fields').querySelector<HTMLSelectElement>('[name="resolution"]')!;
      resolution.addEventListener('change', () => {
        const custom = resolution.value === 'custom';
        const size = resolution.value.split('x');
        for (const [index, key] of ['width', 'height'].entries()) {
          const input = $('dialog-fields').querySelector<HTMLInputElement>(`[name="${key}"]`)!;
          input.disabled = !custom;
          if (!custom) {
            input.value = size[index];
          }
        }
      });
      resolution.dispatchEvent(new Event('change'));
      const content = $('dialog-fields').querySelector<HTMLSelectElement>('[name="content"]')!;
      const begin = $('dialog-fields').querySelector<HTMLInputElement>('[name="startTime"]')!;
      const end = $('dialog-fields').querySelector<HTMLInputElement>('[name="endTime"]')!;
      const submit = $('dialog-form').querySelector<HTMLButtonElement>('[type="submit"]')!;
      const updateRange = async () => {
        const token = ++rangeEpoch;
        rangePending = true;
        submit.disabled = true;
        begin.value = '0';
        end.value = '';
        try {
          let range: [number, number] = [0, duration];
          if (content.value.startsWith('mechanism:')) {
            const id = content.value.slice(10);
            const runtime = await prepareIsolatedMechanismRuntime(current, id);
            try {
              range = mechanismVideoDefaultRange(current, id, runtime.sample(0));
            } finally {
              runtime.dispose();
            }
          }
          if (token !== rangeEpoch || !($('form-dialog') as HTMLDialogElement).open) {
            return;
          }
          selectedMinimum = range[0];
          selectedDuration = range[1];
          begin.min = end.min = String(range[0]);
          begin.max = end.max = String(range[1]);
          begin.value = String(range[0]);
          end.value = String(range[1]);
          rangePending = false;
          submit.disabled = false;
        } catch (error: any) {
          if (token === rangeEpoch) {
            rangePending = false;
            submit.disabled = true;
            toast(error.message || String(error));
          }
        }
      };
      content.addEventListener('change', () => {
        void updateRange();
      });
      void updateRange();
      const f = await answer;
      rangeEpoch++;
      if (!f) {
        return;
      }
      if (rangePending) {
        throw new Error('视频周期仍在核验，请稍后重试');
      }
      const poseMode = f.content.startsWith('mechanism:') ? 'mechanism' : 'assembly';
      const mechanismId = poseMode === 'mechanism' ? f.content.slice(10) : undefined;
      const size =
        f.resolution === 'custom' ? [+f.width, +f.height] : String(f.resolution).split('x').map(Number);
      const [width, height] = size;
      const startTime = +f.startTime;
      const endTime = +f.endTime;
      if (
        !Number.isInteger(width) ||
        width % 2 ||
        width < 256 ||
        width > 3840 ||
        !Number.isInteger(height) ||
        height % 2 ||
        height < 256 ||
        height > 2160
      ) {
        throw new Error('视频宽高必须是偶数，宽度 256–3840 px，高度 256–2160 px。');
      }
      if (
        !Number.isFinite(startTime) ||
        !Number.isFinite(endTime) ||
        startTime < selectedMinimum ||
        endTime > selectedDuration ||
        endTime <= startTime
      ) {
        throw new Error('请选择所选视频内容的有效时间范围，结束时间须大于开始时间。');
      }
      let outputPath: string | undefined;
      if (nativeHost()) {
        if (!window.kapHostChooseSave) {
          throw Object.assign(new Error('保存路径对话框不可用，请重新打开桌面客户端。'), {
            code: 'SAVE_DIALOG_UNAVAILABLE',
          });
        }
        const chosen = await chooseNativeSave(
          safeName(current.name) + (poseMode === 'mechanism' ? '-mechanism.mp4' : '-assembly.mp4'),
        );
        if (!chosen) {
          return;
        }
        if (!/\.mp4$/i.test(chosen)) {
          throw new Error('视频应保存为 .mp4 文件，请重新选择文件名。');
        }
        outputPath = chosen;
      }
      const draft = project()?.id === current.id ? propertyDraft() : null;
      if (draft) {
        await submitProperties(draft);
      }
      const target = engine.getProject(current.id);
      const saved = await run('kap_export_video', {
        projectId: target.id,
        expectedRevision: target.revision,
        width,
        height,
        fps: +f.fps,
        bitrateMbps: +f.bitrateMbps,
        startTime,
        endTime,
        poseMode,
        ...(mechanismId ? { mechanismId } : {}),
        ...(f.cameraId ? { cameraId: f.cameraId } : {}),
        ...(outputPath ? { outputPath, overwrite: true } : {}),
      });
      const label = poseMode === 'mechanism' ? '机构视频' : '装配视频';
      toast(saved.path ? label + '已保存：' + saved.path : label + '已导出');
    } finally {
      videoExportPending = false;
      playbackClock?.reset();
      mechanismPlayback?.suspendClock();
    }
    return;
  }
  if (name === 'tutorial') {
    await run('kap_export_tutorial', { format: pref('output.guide'), preview: true });
    return;
  }
  const outputTools: Record<string, string> = {
    'export-svg': 'kap_export_cut_svg',
    'export-bom': 'kap_export_bom',
    'export-glb': 'kap_export_glb',
  };
  if (outputTools[name]) {
    await run(outputTools[name]);
    toast('导出完成');
  }
}

document.addEventListener('click', handleEditorClick);
function handleEditorClick(e: MouseEvent) {
  const target = e.target as HTMLElement;
  if (
    target.closest(
      '.pj-dialog,.kap-local-tools,.kap-texture-panel,.tp-panel,.mechanics-panel,.mechanics-dialog',
    )
  ) {
    return;
  }
  const treeFocus = target.closest<HTMLElement>('[data-mechanism-tree]');
  if (treeFocus) {
    e.preventDefault();
    const item = JSON.parse(treeFocus.dataset.mechanismTree!);
    if (item.projectId !== project()?.id) {
      return;
    }
    const ids = item.partIds.filter((id: string) => project()!.parts.some((part) => part.id === id));
    if (!ids.length) {
      toast('此记录没有可定位的实际板件');
      return;
    }
    rememberMechanismTreeTarget($('left-content'), item.mechanismId);
    void run('kap_selection_set', { partIds: ids })
      .then(() => viewport.fit(ids))
      .catch((error) => toast(error.message));
    return;
  }
  const mechanicFocus = target.closest<HTMLElement>('[data-mechanism-focus]');
  if (mechanicFocus) {
    const ids = JSON.parse(mechanicFocus.dataset.mechanismFocus!);
    void execute('kap_project_activate', { projectId: mechanicFocus.dataset.project })
      .then(() => run('kap_selection_set', { partIds: ids }))
      .then(() => viewport.fit(ids))
      .catch((error) => toast(error.message));
    return;
  }
  const button = target.closest<HTMLElement>('[data-action]');
  if (button) {
    void action(button.dataset.action!, button.dataset.id).catch((e) => toast(e.message));
    return;
  }
  const tool = target.closest<HTMLElement>('[data-tool]');
  if (tool) {
    void run('kap_view_set', { changes: { tool: tool.dataset.tool } }).catch(() => {});
    return;
  }
  const coordinate = target.closest<HTMLElement>('[data-space]');
  if (coordinate) {
    void run('kap_view_set', { changes: { space: coordinate.dataset.space } });
    return;
  }
  const left = target.closest<HTMLElement>('[data-left]');
  if (left) {
    leftTab = left.dataset.left!;
    renderLeft();
    return;
  }
  const right = target.closest<HTMLElement>('[data-right]');
  if (right) {
    setTab(right.dataset.right!);
    return;
  }
  const closeTab = target.closest<HTMLElement>('[data-close-project]');
  if (closeTab) {
    void closeProject(closeTab.dataset.closeProject!).catch((e) => toast(e.message));
    return;
  }
  const projectButton = target.closest<HTMLElement>('[data-project]');
  if (projectButton) {
    void execute('kap_project_activate', { projectId: projectButton.dataset.project });
    return;
  }
  const visibility = target.closest<HTMLElement>('[data-visible]');
  if (visibility) {
    const p = project()?.parts.find((p) => p.id === visibility.dataset.visible);
    if (p) {
      void run('kap_part_update', { partId: p.id, changes: { visible: !p.visible } }).catch(() => {});
    }
    return;
  }
  const lock = target.closest<HTMLElement>('[data-lock]');
  if (lock) {
    const p = project()?.parts.find((p) => p.id === lock.dataset.lock);
    if (p) {
      void run('kap_part_update', { partId: p.id, changes: { locked: !p.locked } }).catch(() => {});
    }
    return;
  }
  const row = target.closest<HTMLElement>('[data-part]');
  if (row) {
    const id = row.dataset.part!;
    const ids =
      e.shiftKey || e.ctrlKey || e.metaKey
        ? state.selection.includes(id)
          ? state.selection.filter((x) => x !== id)
          : [...state.selection, id]
        : [id];
    void run('kap_selection_set', { partIds: ids });
    return;
  }
  const m = target.closest<HTMLElement>('[data-module]');
  if (m) {
    inspectedModule = m.dataset.module!;
    const module = project()?.modules.find((m) => m.id === inspectedModule);
    if (module) {
      void run('kap_selection_set', { partIds: module.partIds });
    }
    setTab('module');
    return;
  }
  const mat = target.closest<HTMLElement>('[data-material]');
  if (mat) {
    inspectedMaterial = mat.dataset.material!;
    setTab('material');
    return;
  }
  const asset = target.closest<HTMLElement>('[data-asset]');
  if (asset) {
    void action('asset-preview', asset.dataset.asset).catch((e) => toast(e.message));
    return;
  }
  const step = target.closest<HTMLElement>('[data-step]');
  if (step) {
    void run('kap_playback_set', {
      changes: { stepId: step.dataset.step, time: +step.dataset.time!, playing: false },
    });
    setTab('step');
    return;
  }
  const hd = target.closest<HTMLElement>('[data-hole-delete]');
  if (hd && selected()) {
    void run('kap_profile_hole_delete', { partId: selected()!.id, holeIndex: +hd.dataset.holeDelete! });
  }
  const native = target.closest<HTMLElement>('[data-window]');
  if (native) {
    void window.kapHostWindowCommand?.(native.dataset.window!);
  }
}
document.addEventListener('submit', (e) => {
  const form = e.target as HTMLFormElement;
  if (!form.matches('[data-form]')) {
    return;
  }
  e.preventDefault();
  void submitProperties(form).catch((e) => toast(e.message));
});
async function submitProperties(form: HTMLFormElement) {
  const f = read(form);
  const p = project()!;
  const part = selected();
  const id = form.dataset.id;
  // Both production forms share a panel: validate and commit all pending settings atomically before a rerender.
  if (form.dataset.form === 'physics' || form.dataset.form === 'production') {
    const commands: any[] = [];
    const pending = new Set([
      form,
      ...document.querySelectorAll<HTMLFormElement>('#properties form[data-form][data-dirty=true]'),
    ]);
    for (const entry of pending) {
      const values = read(entry);
      if (entry.dataset.form === 'physics') {
        const physics: any = Object.fromEntries(
          Object.entries(getPhysicsSettings(p)).map(([key, value]) => [
            key,
            typeof value === 'number' ? Number(values[key]) : values[key],
          ]),
        );
        validatePhysicsSettings(physics);
        commands.push({ name: 'kap_project_update', args: { changes: { physics } } });
      }
      if (entry.dataset.form === 'production') {
        const stockId = entry.dataset.stockId || null;
        const current = getStockManufacturing(p, stockId);
        const manufacturing: any = {};
        for (const key of Object.keys(current)) {
          const value = values[key];
          manufacturing[key] =
            typeof (current as any)[key] === 'number'
              ? Number(value)
              : typeof (current as any)[key] === 'boolean'
                ? value === 'on'
                : value;
        }
        if (manufacturing.process === 'die-cut') {
          manufacturing.kerf = 0;
        }
        validateManufacturing(manufacturing);
        commands.push({
          name: 'kap_stock_update',
          args: { stockId, changes: { name: manufacturing.materialName, manufacturing } },
        });
      }
    }
    await run('kap_batch', { expectedRevision: p.revision, commands });
    toast(
      commands.some((command) => command.name === 'kap_stock_update')
        ? '板材参数已应用，请重新拼板并检查孔槽'
        : '已应用',
    );
    return;
  }
  if (form.dataset.form === 'part' && part) {
    await run('kap_batch', {
      commands: [
        {
          name: 'kap_part_resize',
          args: { partId: part.id, width: +f.width, height: +f.height, thickness: +f.thickness },
        },
        {
          name: 'kap_part_update',
          args: {
            partId: part.id,
            changes: {
              name: f.name,
              code: f.code,
              notes: f.notes,
              stockId: f.stockId || null,
              thickness: +f.thickness,
            },
          },
        },
        {
          name: 'kap_part_transform',
          args: { partId: part.id, position: nums(f, 'p'), rotation: nums(f, 'r') },
        },
        { name: 'kap_module_assign', args: { partIds: [part.id], moduleId: f.moduleId || null } },
      ],
    });
  }
  if (form.dataset.form === 'profile' && part) {
    await run('kap_profile_set', {
      partId: part.id,
      outline: JSON.parse(f.outline as string),
      holes: JSON.parse(f.holes as string),
    });
  }
  if (form.dataset.form === 'module') {
    await run('kap_module_update', {
      moduleId: id,
      changes: { name: f.name, color: f.color, notes: f.notes },
    });
  }
  if (form.dataset.form === 'module-stock') {
    await run('kap_stock_assign', { moduleId: id, stockId: f.stockId || null });
    toast('模块现有成员已分配板材，请重新拼板并检查孔槽');
    return;
  }
  if (form.dataset.form === 'projection-label') {
    await run('kap_joint_update', { jointId: id, changes: { name: f.name, notes: f.notes } });
  }
  if (form.dataset.form === 'joint') {
    await run('kap_joint_update', {
      jointId: id,
      changes: {
        name: f.name,
        type: f.type,
        partA: f.partA,
        partB: f.partB,
        anchorA: nums(f, 'a'),
        anchorB: nums(f, 'b'),
        clearance: +f.clearance,
        notes: f.notes,
      },
    });
  }
  if (form.dataset.form === 'material') {
    await run('kap_material_update', {
      materialId: id,
      changes: {
        ...(p.materials.find((item) => item.id === id)?.type !== f.type
          ? { presetId: null, backPresetId: null }
          : {}),
        name: f.name,
        type: f.type,
        color: f.color,
        backColor: f.backColor,
        edgeColor: f.edgeColor,
        roughness: +f.roughness,
        metalness: +f.metalness,
        backRoughness: +f.backRoughness,
        backMetalness: +f.backMetalness,
        textureAssetId: f.textureAssetId || null,
        backTextureAssetId: f.backTextureAssetId || null,
        textureScale: [+f.u, +f.v],
        textureRotation: +f.textureRotation,
      },
    });
  }
  if (form.dataset.form === 'step') {
    await run('kap_step_update', {
      stepId: id,
      changes: {
        name: f.name,
        partIds: new FormData(form).getAll('parts'),
        direction: nums(f, 'd'),
        distance: +f.distance,
        duration: +f.duration,
        notes: f.notes,
        cameraId: f.cameraId || null,
      },
    });
  }
  if (form.dataset.form === 'project') {
    await run('kap_batch', {
      commands: [
        { name: 'kap_project_update', args: { changes: { name: f.name } } },
        {
          name: 'kap_settings_update',
          args: {
            changes: {
              defaultThickness: +f.defaultThickness,
              clearance: +f.clearance,
              gridSize: +f.gridSize,
              background: f.background,
            },
          },
        },
      ],
    });
  }
  toast('已应用');
}
$('properties').addEventListener('change', (e) => {
  const target = e.target as HTMLSelectElement;
  if (target.id === 'stock-inspect') {
    const next = target.value || null;
    const p = project()!;
    const previous = selectedStock(p);
    const draft = propertyDraft();
    void (async () => {
      try {
        if (draft) {
          await submitProperties(draft);
        }
        if (project()?.id !== p.id) {
          return;
        }
        inspectedStock = next;
        setTab('production');
      } catch (error: any) {
        const selector = $('properties').querySelector<HTMLSelectElement>('#stock-inspect');
        if (selector) {
          selector.value = previous ?? '';
        }
        toast(error.message);
      }
    })();
  }
  if (target.name === 'stockId' && target.closest('[data-form="part"]')) {
    const form = target.closest<HTMLFormElement>('form')!;
    (form.elements.namedItem('thickness') as HTMLInputElement).value = String(
      getStockManufacturing(project()!, target.value || null).materialThickness,
    );
    form.dataset.dirty = 'true';
  }
  if (target.id === 'module-inspect') {
    inspectedModule = target.value;
    setTab('module');
  }
  if (target.id === 'joint-inspect') {
    inspectedJoint = target.value;
    setTab('joint');
  }
  if (target.id === 'material-inspect') {
    inspectedMaterial = target.value;
    setTab('material');
  }
});
$('part-search').oninput = () => renderLeft();
$('auto-select').onchange = (e) => {
  void run('kap_view_set', { changes: { autoSelect: (e.target as HTMLInputElement).checked } });
};
$('show-transform').onchange = (e) => {
  void run('kap_view_set', { changes: { showTransform: (e.target as HTMLInputElement).checked } });
};
$('material-mode').onchange = (e) => {
  void run('kap_view_set', { changes: { materialMode: (e.target as HTMLSelectElement).value } });
};
$('snap-toggle').onchange = (e) => {
  void run('kap_settings_update', { changes: { snap: (e.target as HTMLInputElement).checked } });
};
$('show-grid').onchange = (e) => {
  void run('kap_view_set', { changes: { grid: (e.target as HTMLInputElement).checked } });
};
$('show-labels').onchange = (e) => {
  void run('kap_view_set', { changes: { labels: (e.target as HTMLInputElement).checked } });
};
$('explosion').oninput = (e) => {
  void run('kap_view_set', { changes: { explosion: +(e.target as HTMLInputElement).value } });
};
$('scrubber').oninput = (e) => scrubTime(+(e.target as HTMLInputElement).value);
$('scrubber').onchange = (e) => {
  const time = +(e.target as HTMLInputElement).value;
  if (scrubIntent?.time !== time && state.playback.time !== time) {
    scrubTime(time);
  }
  void scrubUpdates!.flush();
};
$('scrubber').addEventListener('pointerup', () => {
  void scrubUpdates!.flush();
});
$('scrubber').addEventListener('blur', () => {
  void scrubUpdates!.flush();
});
$('camera-select').onchange = (e) => {
  void run('kap_view_set', { changes: { cameraId: (e.target as HTMLSelectElement).value || null } });
};
let draggedStep = '';
$('timeline-lanes').addEventListener('dragstart', (e) => {
  draggedStep = (e.target as HTMLElement).closest<HTMLElement>('[data-step]')?.dataset.step || '';
});
$('timeline-lanes').addEventListener('dragover', (e) => e.preventDefault());
$('timeline-lanes').addEventListener('drop', (e) => {
  e.preventDefault();
  const target = (e.target as HTMLElement).closest<HTMLElement>('[data-step]')?.dataset.step;
  if (!target || !draggedStep || target === draggedStep) {
    return;
  }
  const ids = project()!
    .steps.map((s) => s.id)
    .filter((id) => id !== draggedStep);
  ids.splice(ids.indexOf(target), 0, draggedStep);
  void run('kap_step_reorder', { stepIds: ids });
});
$('timeline-lanes').addEventListener('dragend', () => {
  draggedStep = '';
});
function resizeDock(id: string, variable: string, direction: number, min: number, max: number) {
  $(id).onpointerdown = (e) => {
    if (e.button !== 0) {
      return;
    }
    const initial = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(variable));
    const start = variable === '--timeline-height' ? e.clientY : e.clientX;
    const move = (event: PointerEvent) => {
      const pos = variable === '--timeline-height' ? event.clientY : event.clientX;
      document.documentElement.style.setProperty(
        variable,
        Math.max(min, Math.min(max, initial + (pos - start) * direction)) + 'px',
      );
      viewport.resize();
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  };
}
resizeDock('left-resizer', '--left-width', 1, 180, 430);
resizeDock('right-resizer', '--right-width', -1, 270, 480);
resizeDock('timeline-resizer', '--timeline-height', -1, 140, 420);
async function applyPaperImage(file: File, side: 'front' | 'back' = 'front') {
  const p = project();
  const part = selected();
  if (!p || !part) {
    throw new Error('请先选择一张纸片');
  }
  await applyTextureFileToPart(p.id, part.id, file, side, (name, args) => run(name, args));
  setTab('texture');
  toast('图片已应用到 ' + part.code + ' ' + (side === 'front' ? '正面' : '背面'));
}
($('file-input') as HTMLInputElement).onchange = async (e) => {
  const input = e.target as HTMLInputElement;
  const files = [...(input.files || [])];
  if (input.dataset.kind === 'import-image' && selected() && files.length === 1) {
    try {
      await applyPaperImage(files[0]);
    } catch (error: any) {
      toast(error.message);
    }
    return;
  }
  for (const file of files) {
    try {
      await service.openFile(file);
      if (file.type.startsWith('image/')) {
        leftTab = 'assets';
        renderLeft();
        toast('图片已加入印刷资源');
      } else {
        viewport.fit();
      }
    } catch (error: any) {
      toast(error.message);
    }
  }
};
document.addEventListener('dragover', (e) => {
  if (e.dataTransfer?.types.includes('Files')) {
    e.preventDefault();
  }
});
document.addEventListener('drop', (e) => {
  if (!e.dataTransfer?.files.length) {
    return;
  }
  e.preventDefault();
  const files = [...e.dataTransfer.files];
  const onCanvas = (e.target as Element).closest('.canvas-pair');
  if (
    onCanvas &&
    selected() &&
    files.every((file) => file.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(file.name))
  ) {
    const side =
      document.querySelector<HTMLElement>('[data-texture-panel]')?.dataset.textureSide === 'back'
        ? 'back'
        : 'front';
    const target = project()!;
    const paper = selected()!;
    void applyTextureFilesAsLayers(target.id, paper.id, files, side, (name, args) => run(name, args))
      .then(() => {
        setTab('texture');
        toast(`已添加 ${files.length} 个独立图片图层`);
      })
      .catch((error) => toast(error.message));
    return;
  }
  for (const file of files) {
    void service
      .openFile(file)
      .then(() => {
        if (file.type.startsWith('image/')) {
          leftTab = 'assets';
          renderLeft();
        } else {
          viewport.fit();
        }
      })
      .catch((err) => toast(err.message));
  }
});
document.addEventListener('keydown', (e) => {
  const target = e.target as Element;
  const ctrl = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  if (e.defaultPrevented || document.querySelector('.kap-context-menu')) {
    return;
  }
  if (ctrl && e.shiftKey && key === 'n') {
    e.preventDefault();
    if (target.closest('input,textarea,select,dialog[open]')) {
      return;
    }
    void action('folder-create').catch(reportError);
    return;
  }
  const fileActions: Record<string, string> = {
    ',': 'app-paths',
    s: e.shiftKey ? 'save-as' : 'save',
    o: 'open',
    n: 'new',
    w: 'close-project',
  };
  if (ctrl && fileActions[key]) {
    e.preventDefault();
    if (closePending || target.closest('dialog[open]')) {
      return;
    }
    void action(fileActions[key]).catch((err) => toast(err.message));
    return;
  }
  if (closePending || target.closest('input,textarea,select,dialog[open]')) {
    return;
  }
  let a = '';
  if (ctrl && key === 'g') {
    a = 'folder-group';
  } else if (e.key === 'F2') {
    a = 'rename-part';
  } else if (e.key === 'Escape') {
    a = 'clear-selection';
  } else if (ctrl && key === 'd') {
    a = 'duplicate';
  } else if (ctrl && key === 'z') {
    a = e.shiftKey ? 'redo' : 'undo';
  } else if (ctrl && key === 'a') {
    a = 'select-all';
  } else if (e.key === 'Delete') {
    a = 'delete';
  } else if (!ctrl && !e.altKey && key === pref('keys.fit')) {
    a = 'fit';
  } else if (e.code === 'Space') {
    a = 'play';
  }
  if (a) {
    e.preventDefault();
    void action(a).catch((err) => toast(err.message));
  }
  const tool = keyBindings.find(([id]) => id !== 'fit' && pref('keys.' + id) === key);
  if (!ctrl && !e.altKey && tool) {
    void run('kap_view_set', { changes: { tool: tool[0] } });
  }
});
document.addEventListener('input', (event) => {
  const form = (event.target as HTMLElement).closest<HTMLFormElement>('#properties form[data-form]');
  if (form) {
    form.dataset.dirty = 'true';
  }
});
document.querySelector('#project-tabs')!.addEventListener('auxclick', (event) => {
  if ((event as MouseEvent).button !== 1) {
    return;
  }
  const tab = (event.target as HTMLElement).closest<HTMLElement>('[data-project]');
  if (tab) {
    event.preventDefault();
    void closeProject(tab.dataset.project!).catch((error) => toast(error.message));
  }
});
playbackClock = createPlaybackClock({
  speed: () => Number(pref('timeline.speed')),
  read: () => {
    const p = project();
    return p &&
      state.playback.playing &&
      mechanismTimeline?.mode !== 'mechanism' &&
      !scrubIntent &&
      !ioBusy &&
      !activeExportCount &&
      !videoExportPending &&
      !imageExportPending &&
      !closePending &&
      document.visibilityState === 'visible'
      ? {
          key: `${p.id}:${p.revision}:${scrubEpoch}`,
          time: state.playback.time,
          duration: p.steps.reduce((sum, step) => sum + step.duration, 0),
        }
      : null;
  },
  commit: (sample, current) => {
    const p = project()!;
    return execute(
      'kap_playback_set',
      {
        projectId: p.id,
        expectedRevision: p.revision,
        changes: { time: sample.time, playing: sample.playing, stepId: null },
      },
      'clock',
      current,
    );
  },
  onError: (error) => toast(error instanceof Error ? error.message : String(error)),
});
document.addEventListener('visibilitychange', () => {
  playbackClock?.reset();
  mechanismPlayback?.suspendClock();
});
window.addEventListener('pagehide', () => {
  for (const e of extensions.installed.values()) {
    e.kill();
  }
  closeNativePanels();
  playbackClock?.reset();
  mechanismTimeline?.dispose();
  mechanismGraph?.dispose();
  mechanismPlayback?.dispose();
  mechanicsPanel?.dispose();
  g2MechanicsPanel?.dispose();
  service.dispose();
});
engine.subscribe(render, { transient: false });
engine.subscribeTransient(renderTransient);
const extUI = workbench({
  engine,
  viewport,
  projection,
  open: showOutput,
  state: () => state,
  notify: toast,
  paths: openPathSettings,
  menus: (api) => {
    menus = api;
    const key = document.querySelector<HTMLElement>('.kap-menubar-items [data-action=fit] kbd');
    if (key) {
      key.textContent = String(pref('keys.fit')).toUpperCase();
    }
  },
  busy: operationBusy,
  action,
});
async function initialize() {
  window.__KAP_STARTUP__?.step('正在恢复工作区…');
  let host = null;
  let recovered = false;
  try {
    host = await initializeHost();
    if (host) {
      await initializeNativePanels();
      if (window.kapHostChoosePaths) {
        try {
          const paths = await loadPaths();
          if (paths.warning) {
            toast(paths.warning);
          }
        } catch (error) {
          toast('无法读取应用路径配置');
        }
      }
      const recovery = await hostRequest('/__kap/recovery');
      if (recovery.snapshot?.workspace) {
        engine.hydrate(recovery.snapshot.workspace);
        for (const marker of recovery.snapshot.savedProjects || []) {
          if (engine.state.projects.some((p) => p.id === marker.id && p.revision === marker.revision)) {
            engine.markSaved(marker.id, marker.revision);
          }
        }
        savedPaths.clear();
        for (const [id, path] of recovery.snapshot.filePaths || []) {
          if (typeof id === 'string' && typeof path === 'string') {
            savedPaths.set(id, path);
          }
        }
        recovered = true;
      }
    }
  } catch (e: any) {
    recoveryWritable = false;
    toast('自动恢复未载入，原数据已保留：' + e.message);
    logDiagnostic({ level: 'error', category: 'recovery', event: 'hydrate-rejected', message: e.message });
  }
  if (!recovered && !host) {
    try {
      const stored = localStorage.getItem('kap-editor-workspace-v1');
      if (stored) {
        engine.hydrate(JSON.parse(stored));
      }
    } catch {
      recoveryWritable = false;
      toast('恢复数据暂不能读取，原数据已保留；当前工作请手动保存工程文件');
    }
  }
  try {
    await initPreferences();
  } catch (e) {
    toast('用户偏好暂时无法读取，使用默认值');
  }
  await applyPreferences();
  if (!engine.activeProjectId) {
    await engine.createBlank('未命名玩具', seedBlankProject, startupView());
  }
  window.__KAP_STARTUP__?.step('正在准备三维画布…');
  restoreReady = true;
  render(engine.state);
  try {
    await extUI.start();
  } catch (e) {
    reportError(e);
    extUI.refresh();
  }
  try {
    if (host) {
      const bridge = new DesktopBridge(execute, (text, busy) => {
        $('connection-status').textContent = text;
        bridgeDetail = text;
        bridgeConnection = busy
          ? 'busy'
          : text.includes('断开')
            ? 'offline'
            : text.includes('连接中')
              ? 'connecting'
              : 'ready';
        localToolsPanel?.update(localToolsState());
        document.documentElement.classList.toggle('ai-busy', !!busy);
      });
      desktopBridge = bridge;
      await bridge.start();
    }
  } catch (e: any) {
    toast(e.message);
    $('connection-status').textContent = '本地工具 · 连接失败';
  }
  viewport.fit();
  await viewport.whenReady();
  window.__KAP_STARTUP__?.ready();
  if (applicationPaths()?.offline) {
    openGlobalSettings('data');
  }
}
window.addEventListener('kap-host-close-request', async () => {
  await window.kapHostCloseHandled?.();
  if (closePending && focusPanel('confirm')) {
    return;
  }
  if (closePending || operationBusy()) {
    toast('请等待当前操作完成后退出');
    return;
  }
  const dirty = state.projects.filter((p) => engine.isDirty(p.id));
  const draft = propertyDraft();
  const hasWindowDraft = !!pendingAskCancel || !!hasMechanicsDraft();
  const approve = async () => {
    pendingAskCancel?.();
    cancelMechanicsDraft();
    if (restoreReady) {
      await flushRecovery();
    }
    await flushNativePanels();
    await Promise.race([flushDiagnosticLogs(), new Promise((resolve) => setTimeout(resolve, 300))]);
    closeNativePanels();
    await window.kapHostCloseApproved?.();
  };
  if (!dirty.length && !draft && !hasWindowDraft) {
    await approve();
    return;
  }
  await confirmSave({
    title: '退出编辑器',
    message: hasWindowDraft
      ? '编辑窗口还有未完成的输入。请继续编辑并确认，或不保存文件并退出；已有工程恢复数据会保留。'
      : dirty.length +
        ' 个工程尚未保存到文件。保存全部会同时应用当前属性输入；不保存文件仍会保留已应用的自动恢复工作区。',
    saveLabel: '保存全部并退出',
    discardLabel: '不保存文件并退出',
    saveEnabled: !hasWindowDraft,
    onPending: setClosePending,
    save: async (progress) => {
      if (draft) {
        await submitProperties(draft);
      }
      for (const p of state.projects.filter((p) => engine.isDirty(p.id))) {
        progress('正在保存 ' + p.name + '…');
        if (!(await saveUI(p.id))) {
          return false;
        }
      }
      if (state.projects.some((p) => engine.isDirty(p.id))) {
        throw new Error('仍有未保存的工程，请继续编辑后再保存');
      }
      await approve();
      return true;
    },
    discard: approve,
  });
});
if (window.kapHostWindowCommand) {
  const caption = document.querySelector<HTMLElement>('.editor-app > .menu-bar')!;
  caption.querySelector<HTMLElement>('.native-controls')!.hidden = false;
  document.documentElement.classList.add('desktop-host');
  bindWindowDrag(caption, (action) => {
    void window.kapHostWindowCommand?.(action);
  });
  void window
    .kapHostWindowCommand('ready')
    .then((state) => setWindowState(state as { maximized?: boolean }, caption))
    .catch(reportError);
}
(window as any).kapEditor = {
  engine,
  execute,
  get state() {
    return engine.state;
  },
  get catalog() {
    return [...service.catalog, ...extensions.dynamicTools()];
  },
  viewport,
  flat,
  service,
  get mechanismPlayback() {
    return mechanismPlayback;
  },
  get mechanismTimeline() {
    return mechanismTimeline;
  },
};
window.addEventListener('unhandledrejection', (event) => {
  event.preventDefault();
  toast(event.reason?.message || String(event.reason));
});
void initialize().catch((error) => {
  window.__KAP_STARTUP__?.fail(error.message || '初始化失败');
  toast(error.message);
});
