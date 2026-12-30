import appIcon from '../../assets/branding/kaplugin-icon.ico?url';
import { APP_VERSION, BUILD_ID } from '../build-info';
import { formDialogMarkup } from '../ui/form-dialog';
import { outputDialogMarkup } from '../ui/output-dialog';

const tabs = [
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
  .join('');

const menuBar = [
  '<nav class="menu-bar">',
  '<span class="app-mark">K</span>',
  '<div class="window-drag"></div>',
  '<span id="menu-project">卡纸结构编辑器</span>',
  '<div class="native-controls" hidden>',
  '<button data-window="minimize" aria-label="最小化">─</button>',
  '<button data-window="maximize" aria-label="最大化">□</button>',
  '<button data-window="close" aria-label="关闭">×</button></div>',
  '<div class="panel-resize-top"></div></nav>',
].join('');

const documentBar = [
  '<header class="document-bar">',
  `<img class="brand-mark" src="${appIcon}" width="26" height="26" alt="" draggable="false">`,
  '<b>KaPlugin Editor</b>',
  '<div class="document-tabs" id="project-tabs"></div>',
  '<span class="document-status" id="dirty-status">就绪</span>',
  '\n',
  '  <button data-action="undo" aria-label="撤销" title="撤销 (Ctrl+Z)" aria-keyshortcuts="Control+Z">',
  '<i data-lucide="undo-2" aria-hidden="true"></i></button>',
  '\n',
  '  <button data-action="redo" aria-label="重做" title="重做 (Ctrl+Shift+Z)" aria-keyshortcuts="Control+Shift+Z">',
  '<i data-lucide="redo-2" aria-hidden="true"></i></button>',
  '\n',
  '  <button data-action="save" aria-label="保存工程包" title="保存工程包 (Ctrl+S)" aria-keyshortcuts="Control+S">',
  '<i data-lucide="save" aria-hidden="true"></i></button>',
  '\n',
  '  <button class="primary" data-action="production-export" aria-label="导出生产包" title="导出生产包">',
  '<i data-lucide="package" aria-hidden="true"></i></button>',
  '\n',
  '</header>',
].join('');

const optionsBar = [
  '<div class="options-bar">',
  '<span id="tool-label">选择工具</span>',
  '<span class="divider"></span>',
  '<button data-tool="select" class="active">选择 Q</button>',
  '<button data-tool="translate">移动 W</button>',
  '<button data-tool="rotate">旋转 E</button>',
  '<button data-tool="scale">缩放 R</button>',
  '<span class="divider"></span>',
  '<label class="option-check">',
  '<input type="checkbox" id="auto-select" checked> 自动选择</label>',
  '<label class="option-check">',
  '<input type="checkbox" id="show-transform" checked> 显示变换控件</label>',
  '<span class="options-label">坐标</span>',
  '<button class="option-chip" data-space="world">世界</button>',
  '<button class="option-chip" data-space="local">局部</button>',
  '<label class="option-check snap-option">',
  '<input type="checkbox" id="snap-toggle" checked> 吸附</label>',
  '<span class="option-hint">左键拖动旋转 · 右键平移 · 滚轮缩放 · Shift 多选 · F 聚焦</span>',
  '<button data-action="fit">聚焦</button></div>',
].join('');

const toolRail = [
  '<aside class="tool-rail">',
  '<button data-tool="select" title="选择">↖</button>',
  '<button data-tool="translate" title="移动">✥</button>',
  '<button data-tool="rotate" title="旋转">↻</button>',
  '<button data-tool="scale" title="缩放">↗</button>',
  '<hr>',
  '<button data-action="add-rectangle" title="矩形卡纸">▭</button>',
  '<button data-action="draw-polygon" title="绘制多边形">⬡</button>',
  '<button data-action="add-hole" title="孔洞">◉</button>',
  '<button data-action="projection" title="插舌与开槽" aria-label="插舌与开槽"></button>',
  '<hr>',
  '<button data-action="pack" title="生产拼板">▦</button>',
  '<button data-action="global-settings" class="rail-help" title="应用配置 (Ctrl+,)" aria-label="应用配置"></button>',
  '<button data-action="help" title="帮助">?</button></aside>',
].join('');

const leftPanel = [
  '<aside class="left-panel">',
  '<div class="panel-tabs">',
  '<button data-left="parts" class="active">层级</button>',
  '<button data-left="modules">模块</button>',
  '<button data-left="assets">资源</button></div>',
  '<div class="left-actions">',
  '<input id="part-search" placeholder="搜索名称 / 编号">',
  '<div class="folder-tools" id="folder-tools">',
  '<button data-fold-all hidden type="button"></button>',
  '<button data-new-folder data-action="folder-create" title="新建文件夹 (Ctrl+Shift+N)" aria-label="新建文件夹"></button>',
  '<span class="folder-root-hint" data-folder-root>移到根目录</span></div>',
  '<button data-action="add-rectangle" title="新建零件">＋</button></div>',
  '<div id="left-content" class="panel-scroll"></div>',
  '<div class="left-foot">',
  '<span id="part-total">0 零件</span>',
  '<button data-action="import-svg">导入轮廓</button></div></aside>',
].join('');

const workspaceViews = [
  '<div class="dock-resizer" id="left-resizer" role="separator" aria-label="调整左面板"></div>',
  '<section class="center-panel">',
  '<div class="viewport-header">',
  '<span id="active-title">未命名工程</span>',
  '<div>',
  '<button data-action="view-3d" class="active" id="mode-3d">三维装配</button>',
  '<button data-action="view-2d" id="mode-2d">二维刀模</button>',
  '<button data-action="view-split" id="mode-split">并排</button></div></div>',
  '<div class="canvas-pair">',
  '<div id="viewport"></div>',
  '<div id="flat-viewport" hidden></div>',
  '<div class="empty-overlay" id="empty-overlay">',
  '<div class="empty-symbol">⌑</div>',
  '<h2>从一片卡纸，做成一套玩具</h2>',
  '<p>创建轮廓、设计插接、印刷拼版，输出整套生产资料。</p>',
  '<div>',
  '<button class="primary" data-action="add-rectangle">新建卡纸零件</button></div>',
  '<small>从“文件 → 样例”开始体验 · 支持模切与激光切割</small></div></div>',
  '<div class="viewport-bottom">',
  '<select id="material-mode">',
  '<option value="printed">印刷效果</option>',
  '<option value="paper">卡纸白模</option>',
  '<option value="modules">模块分色</option></select>',
  '<label>',
  '<input type="checkbox" id="show-grid" checked>网格</label>',
  '<label>',
  '<input type="checkbox" id="show-labels">编号</label>',
  '<div class="explode-control">',
  '<span>爆炸</span>',
  '<input type="range" id="explosion" min="0" max="1" step=".01" value="0">',
  '<output id="explosion-value">0%</output></div>',
  '<select id="camera-select">',
  '<option value="">全局镜头</option></select>',
  '<button data-action="camera-save">＋镜头</button></div></section>',
].join('');

const rightPanel = [
  '<div class="dock-resizer" id="right-resizer" role="separator" aria-label="调整右面板"></div>',
  '<aside class="right-panel">',
  `<div class="panel-tabs right-tabs">${tabs}</div>`,
  '<div class="panel-scroll" id="properties"></div></aside>',
].join('');

const timeline = [
  '<div class="timeline-resizer" id="timeline-resizer"></div>',
  '<section class="timeline">',
  '<div class="timeline-title">',
  '<b>装配时间轴</b>',
  '<span>步骤与装入动作</span>',
  '<span id="step-total">0 步骤</span>',
  '<div>',
  '<button data-action="add-step">＋添加步骤</button>',
  '<button data-action="steps-from-modules">从模块生成</button>',
  '<button data-action="tutorial">生成教程</button>',
  '<button data-action="export-video">导出视频</button></div></div>',
  '<div class="timeline-controls">',
  '<div class="timeline-toolbar">',
  '<span id="time-readout">0.00s / 0.00s</span>',
  '<button data-action="play" id="play-button">▶ 播放</button>',
  '<button data-action="assemble">完整装配</button></div>',
  '<div class="timeline-scrub-track">',
  '<input id="scrubber" aria-label="装配播放时间" type="range" min="0" max="1" step=".01" value="0"></div></div>',
  '<div class="timeline-lanes" id="timeline-lanes"></div>',
  '<div class="timeline-foot">',
  '<span id="active-step-name">当前步骤：无</span>',
  '<span>拖拽步骤排序 · 点击步骤编辑 · 装入运动保持设计姿态不变</span></div></section>',
].join('');

const statusBar = [
  '<footer class="status-bar">',
  '<button data-action="local-tools" id="connection-status">本地模式</button>',
  `<span id="model-status">v${APP_VERSION} · build ${BUILD_ID} · Three.js 0.180 · 毫米单位</span>`,
  '<span id="action-status">就绪</span>',
  '<span id="selection-status">未选择</span></footer>',
].join('');

export function editorShell() {
  return [
    '<div class="editor-app">',
    menuBar,
    documentBar,
    optionsBar,
    '<div class="workspace">' + toolRail,
    leftPanel,
    workspaceViews,
    rightPanel + '</div>',
    timeline,
    statusBar + '</div>',
    '<input type="file" id="file-input" hidden multiple>' +
      formDialogMarkup +
      outputDialogMarkup +
      '<div id="toast" role="status" aria-live="polite"></div>',
  ].join('\n');
}
