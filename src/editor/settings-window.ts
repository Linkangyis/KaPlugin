import {
  Search,
  SlidersHorizontal,
  Monitor,
  MousePointer2,
  Ruler,
  FileOutput,
  Database,
  Info,
  Image,
  Clapperboard,
  Play,
  Settings2,
  FileBox,
  Blocks,
  Layers3,
  FileText,
  Cog,
  Boxes,
  ChevronRight,
  RotateCcw,
  FolderOpen,
  Download,
  Upload,
  Filter,
  X,
  History,
  Keyboard,
  HardDrive,
  User,
  Wrench,
} from 'lucide';
import type { Project, ManufacturingSettings, PhysicsSettings } from '../core/types';
import {
  applicationPaths,
  choosePaths,
  loadPaths,
  type Paths,
  type PathKey,
} from '../bridge/application-paths';
import { chooseNativeSave, nativeHost, writeOutput } from '../bridge/desktop';
import { dialogElement, mountDialog } from '../ui/dialog';
import { element as dom, icon as svg, button as btn, iconButton as iconBtn } from '../ui/controls';
import { focusPanel } from './native-panels';
import { DEFAULT_SOURCE, registry } from '../extensions/registry';
import { getState, setState } from '../extensions/packages';
import { APP_VERSION, BUILD_ID } from '../build-info';
import { getStockManufacturing } from '../manufacturing/stocks';
import { common, outputs, storage } from './path-settings';
import {
  preferences,
  savePreferences,
  decodePreferences,
  validate,
  fieldsForPreferences as specs,
  userCategories,
  projectCategories,
  getProjectValues,
  isProjectKey,
  section,
  type Value,
  type Values,
  type Spec,
} from './preferences';
import { tutorialSettings } from './tutorial-settings';
import { isDefaultTutorial, type TutorialSettings } from '../core/tutorial-settings';
import './settings-window.css';

type Scope = 'user' | 'project';
type Icon = typeof Search;
type Field = Spec & {
  path?: PathKey;
  plugin?: string;
  item?: string;
  multiline?: boolean;
  readonly?: boolean;
};
type Category = {
  id: string;
  label: string;
  icon: Icon;
  items: Field[];
  actions?: Array<[string, string, string]>;
};
type Options = {
  project: () => Project | null;
  commit: (id: string, revision: number, commands: unknown[]) => Promise<void>;
  changed: (previous: Values) => Promise<void>;
  pathsUpdated: () => void;
  action: (name: string) => Promise<unknown>;
  observe?: (fn: () => void) => () => void;
  initial?: string;
  previewGuide?: (project: Project, settings: TutorialSettings) => Promise<void>;
};
const icons: Record<string, Icon> = {
  common: SlidersHorizontal,
  workbench: Monitor,
  files: History,
  viewport: MousePointer2,
  drawing: Ruler,
  timeline: Play,
  image: Image,
  video: Clapperboard,
  output: FileOutput,
  diagnostics: Wrench,
  design: Settings2,
  stock: Layers3,
  printing: FileText,
  physics: Boxes,
  mechanism: Cog,
};
const labels = new Map<string, string>([...userCategories, ...projectCategories]);
const pathGroups = [
  ['paths', '常用路径', HardDrive, common],
  ['exports', '分类导出', FileOutput, outputs],
  ['data', '本地数据', Database, storage],
] as const;
function same(a: Values, b: Values) {
  return (
    Object.keys(a).every((k) => Object.is(a[k], b[k])) && Object.keys(b).length === Object.keys(a).length
  );
}
const sourceKey = 'extensions.sources';
const splitSources = (value: Value) =>
  String(value)
    .split(/\r?\n/)
    .map((v) => v.trim())
    .filter(Boolean);
const oldIDs = ['paths', 'exports', 'data', 'environment'];
const pluginKey = (provider: string, id: string) => 'plugin:' + provider + ':' + id;
const keyText = (s: string) => s.toLocaleLowerCase().replace(/[\s._·-]/g, '');
const keywords: Record<string, string> = {
  'file.recovery': '自动保存 autosave 自动恢复 撤销 异常退出',
  'file.delay': '自动保存延时 autosave delay',
  'ui.font': '文字大小 字体 font size',
  'stock.materialThickness': '纸厚 板厚 木板 厚度',
  'stock.fitClearance': '插槽 插接 缝隙 公差',
  'stock.printDpi': '打印分辨率 印刷精度 DPI',
  'stock.kerf': '刀模补偿 激光切割',
  'output.tutorial': '说明书 拼装图解',
  'physics.durationSec': '时间 重力模拟 检测',
  'physics.mechanismDurationSec': '机构模拟时长 物理模拟时间',
  'view.space': '坐标模式 世界 局部',
  'view.labels': '编号 标签 P01',
  'image.quality': '压缩精度 jpg',
  'image.format': 'jpg PNG jpeg',
  'stock.partLabels': 'Px 印刷编号 旁注',
  'orbit.pixelRatio': '性能 画质 GPU 像素比',
  'keys.fit': '快捷键 聚焦 F',
};
let live: { dialog: HTMLDialogElement; jump: (target: string) => void } | undefined;

export function showSettings(opts: Options) {
  if (live) {
    if (!focusPanel('paths')) {
      live.dialog.focus();
    }
    if (opts.initial && opts.initial !== 'common') {
      live.jump(opts.initial);
    }
    return;
  }
  const dialog = dialogElement({
    className: 'path-settings settings-shell application-settings',
    panel: 'paths',
    width: 1080,
  });
  const caption = dom('header');
  const search = dom('input');
  const scopeBar = dom('div', 'settings-tabs global-scope');
  const layout = dom('div', 'settings-layout global-layout');
  const nav = dom('nav', 'global-tree');
  const body = dom('div', 'settings-content global-content');
  const foot = dom('footer');
  const status = dom('div');
  const queryBar = dom('div', 'settings-search');
  const queryRow = dom('div', 'settings-search-row');
  const stockSelect = dom('select', 'settings-input global-stock');
  const targetLabel = dom('span', 'scope-target');
  const resetAll = btn('全部恢复默认', () => resetCurrent());
  const cancel = btn('取消', () => close());
  const apply = btn('应用', () => void submit(), undefined, 'primary');
  const applyScope = btn('用户', () => switchScope('user'), User);
  const applyProject = btn('当前工程', () => switchScope('project'), FileBox);
  const clear = iconBtn(
    '清空搜索',
    () => {
      search.value = '';
      search.focus();
      filterList();
    },
    X,
  );
  const modified = iconBtn(
    '仅显示已修改',
    () => {
      onlyModified = !onlyModified;
      filterList();
    },
    Filter,
  );
  const backup = btn('备份设置', () => void download(), Download);
  const restore = btn('导入设置', () => importSettings(), Upload);
  const topTools = dom('div', 'setting-backup');
  const inputList = dom('datalist');
  inputList.id = 'setting-history';
  let scope: Scope = 'user';
  let active = opts.initial || 'common';
  let onlyModified = false;
  let busy = false;
  let disposed = false;
  let current = opts.project();
  let stockId: string | null = null;
  const expanded = new Set<string>([
    '基础设置',
    '工作区',
    '制作与导出',
    '路径与存储',
    '扩展与服务',
    '工程参数',
  ]);
  const basePreferences = preferences();
  const user: Values = { ...basePreferences };
  let userOriginal: Values = {};
  let project: Values = {};
  let projectOriginal: Values = {};
  const savedGuide = (): TutorialSettings => current?.settings.tutorial ?? { templateId: 'builtin' };
  let guide = structuredClone(savedGuide());
  const guideDirty = () => JSON.stringify(guide) !== JSON.stringify(savedGuide());
  let guidePanel: ReturnType<typeof tutorialSettings> | undefined;
  let lastSource = registry.sources.join('\n');
  const pathFields: Field[] = [];
  const pathSnapshot = applicationPaths();
  for (const [group, , , entries] of pathGroups) {
    for (const [path, title, help] of entries) {
      const key = 'paths.' + path;
      pathFields.push({ key, group, title, help, initial: '', path });
      user[key] = pathSnapshot?.overrides[path] || '';
    }
  }
  user[sourceKey] = lastSource;
  const extFields: Field[] = [];
  const providers = new Map(registry.installed);
  for (const ext of providers.values()) {
    for (const cfg of ext.manifest.contributes.configuration || []) {
      // Only the extension center's file picker can validate and replace a binary setting.
      if (cfg.type === 'file') {
        continue;
      }
      const key = pluginKey(ext.id, cfg.id!);
      const fallback = cfg.type === 'boolean' ? false : cfg.type === 'number' ? 0 : '';
      const initial = typeof cfg.default === typeof fallback ? (cfg.default as Value) : fallback;
      const value = ext.info.settings[cfg.id!];
      user[key] = typeof value === typeof initial ? (value as Value) : initial;
      extFields.push({
        plugin: ext.id,
        item: cfg.id,
        key,
        group: 'extensions',
        title: ext.manifest.name + ' · ' + (cfg.title || cfg.id),
        help: cfg.description || '扩展提供的用户偏好。',
        initial,
      });
    }
  }
  const source: Field = {
    key: sourceKey,
    title: '扩展目录地址',
    help: '每行一个 HTTPS 索引或本机测试地址。仅在扩展中心刷新或下载时联网。',
    group: 'extensions',
    multiline: true,
    initial: DEFAULT_SOURCE,
  };
  userOriginal = { ...user };
  const userExtra: Field[] = [source, ...extFields, ...pathFields];
  const desktop = !!nativeHost() && !!pathSnapshot;
  let searchHistory: string[] = [];
  let narrow = false;
  let dataRevision = pathSnapshot?.revision;
  const titleBar = dom('div', 'setting-heading');
  const entries = dom('div', 'setting-entries');
  const activeGroup = () => (scope === 'user' ? user : project);
  const baseline = () => (scope === 'user' ? userOriginal : projectOriginal);
  const dirty = (s: Scope) =>
    s === 'user' ? !same(user, userOriginal) : !same(project, projectOriginal) || guideDirty();
  const initialValue = (s: Field): Value =>
    scope === 'project' ? (userOriginal[s.key] ?? s.initial) : s.initial;
  const changed = (s: Field) => !Object.is(activeGroup()[s.key], initialValue(s));
  const feedback = (message = '', error = false) => {
    status.textContent = message;
    status.title = message;
    status.classList.toggle('error', error);
  };
  const failed = (e: unknown) => feedback(e instanceof Error ? e.message : String(e), true);
  const uiState = () => {
    apply.disabled =
      busy ||
      (!dirty(scope) && !(scope === 'user' && (applicationPaths()?.offline || applicationPaths()?.warning)));
    resetAll.disabled =
      busy ||
      (!allFields().some((s) => changed(s) && !s.readonly) &&
        !(scope === 'project' && !isDefaultTutorial(guide)));
    applyScope.classList.toggle('active', scope === 'user');
    applyProject.classList.toggle('active', scope === 'project');
    applyScope.setAttribute('aria-pressed', String(scope === 'user'));
    applyProject.setAttribute('aria-pressed', String(scope === 'project'));
    applyProject.disabled = busy || !current;
    applyProject.title = current?.name || '没有打开的工程';
    stockSelect.hidden = scope !== 'project' || !current?.stocks?.length;
    topTools.hidden = scope === 'project';
    targetLabel.textContent = scope === 'user' ? '当前设备 · 所有工程' : current?.name || '';
    targetLabel.title = targetLabel.textContent;
    modified.classList.toggle('active', onlyModified);
    modified.setAttribute('aria-pressed', String(onlyModified));
    clear.hidden = !search.value;
    backup.disabled = busy || dirty('user');
    backup.title = dirty('user') ? '请先应用用户更改' : '导出用户偏好，不含路径和扩展授权';
    restore.disabled = busy;
    cancel.disabled = busy;
    for (const b of [applyScope, stockSelect, modified, clear, search]) {
      b.disabled = busy;
    }
    layout.inert = busy;
  };
  const indicate = () => {
    const hasStockChanges =
      scope === 'project' &&
      Object.keys(project).some((k) => k.startsWith('stock.') && project[k] !== projectOriginal[k]);
    const profileChange =
      scope === 'user' &&
      ['profile', 'extensions'].some((k) => user['paths.' + k] !== userOriginal['paths.' + k]);
    const n =
      Object.keys(activeGroup()).filter((k) => activeGroup()[k] !== baseline()[k]).length +
      Number(scope === 'project' && guideDirty());
    feedback(
      n
        ? hasStockChanges
          ? '将更新所选板材并清除旧拼板，请回到生产面板复查孔槽。'
          : profileChange
            ? '应用后需重启才能完整切换目录。'
            : n + ' 项更改尚未应用'
        : (scope === 'user' && pathSnapshot?.warning) || '',
    );
    uiState();
  };
  const allFields = (): Field[] =>
    scope === 'user' ? [...specs, ...userExtra] : specs.filter((s) => isProjectKey(s.key));
  const cats = (): Category[] => {
    const all = allFields();
    const make = (
      id: string,
      label: string,
      shape: Icon,
      items = all.filter((f) => f.group === id),
    ): Category => ({ id, label, icon: shape, items });
    const result: Category[] = [
      make(
        'common',
        '常用设置',
        SlidersHorizontal,
        all.filter((s) => s.common),
      ),
    ];
    if (scope === 'user') {
      for (const [id, name] of userCategories.slice(1)) {
        result.push(make(id, name, icons[id]));
      }
      for (const [id, name, shape] of pathGroups) {
        result.push(make(id, name, shape));
      }
      result.push(make('environment', '当前环境', Info), make('extensions', '扩展与安全', Blocks));
      result.find((c) => c.id === 'extensions')!.actions = [
        ['ext-center', '扩展中心', '管理安装、更新、版本回退、开发模式和工程必检。'],
        ['ext-safe', '安全模式', '暂停扩展，排查第三方工具运行异常。'],
      ];
      result.find((c) => c.id === 'diagnostics')!.actions = [
        ['local-tools', '本地工具连接与配置', '查看 MCP 状态、复制启动配置并重新连接。'],
        ['diagnostic-logs', '诊断日志', '检查运行记录并导出诊断文件。'],
      ];
      const keyboard = make('keyboard', '键盘快捷键', Keyboard);
      keyboard.actions = [['ext-palette', '命令面板', '查找内置命令和扩展命令。']];
      result.push(keyboard);
    }
    if (scope === 'project') {
      result.push(make('tutorial', '说明书', FileText));
    }
    for (const [id, name] of projectCategories) {
      result.push(make(id, name, icons[id]));
    }
    return result;
  };
  const groups = () =>
    scope === 'user'
      ? [
          ['基础设置', 'workbench', 'files', 'keyboard'],
          ['工作区', 'viewport', 'drawing', 'timeline'],
          ['制作与导出', 'image', 'video', 'output'],
          ['新工程默认值', 'design', 'stock', 'printing', 'physics', 'mechanism'],
          ['路径与存储', 'paths', 'exports', 'data', 'environment'],
          ['扩展与服务', 'diagnostics', 'extensions'],
        ]
      : [['工程参数', 'design', 'stock', 'printing', 'tutorial', 'physics', 'mechanism']];
  const expandActive = () => {
    for (const [group, ...ids] of groups()) {
      if (ids.includes(active)) {
        expanded.add(group);
      }
    }
  };
  const isDefault = (spec: Field) => scope === 'user' && isProjectKey(spec.key);
  const currentFields = new Map<
    string,
    {
      row: HTMLElement;
      input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
      reset: HTMLButtonElement;
      field: Field;
    }
  >();
  const history = () => {
    const term = search.value.trim();
    if (!term || searchHistory[0] === term) {
      return;
    }
    searchHistory = [term, ...searchHistory.filter((v) => v !== term)].slice(0, 12);
    updateHistory();
    void setState('editor.settings.search', searchHistory).catch(() => {});
  };
  function updateHistory() {
    inputList.replaceChildren(
      ...searchHistory.map((v) => {
        const o = dom('option');
        o.value = v;
        return o;
      }),
    );
  }
  function selectCategory(id: string) {
    if (busy) {
      return;
    }
    active = id;
    search.value = '';
    onlyModified = false;
    expandActive();
    render();
  }
  function filterList() {
    if (!search.value.trim()) {
      expandActive();
    }
    render();
  }
  function switchScope(next: Scope) {
    if (next === scope || busy) {
      return;
    }
    reload.hidden = true;
    if (dirty(scope)) {
      feedback('请先应用当前范围的更改，或点取消放弃修改。', true);
      return;
    }
    if (next === 'project') {
      if (!opts.project()) {
        return;
      }
      captureProject();
    }
    scope = next;
    active = 'common';
    expandActive();
    render();
    indicate();
  }
  function captureProject() {
    current = opts.project();
    guide = structuredClone(savedGuide());
    stockId = null;
    stockSelect.replaceChildren();
    if (!current) {
      projectOriginal = {};
      project = {};
      return;
    }
    const stocks = [
      { id: '', name: '默认板材 · ' + getStockManufacturing(current, null).materialName },
      ...(current.stocks || []),
    ];
    for (const stock of stocks) {
      const o = dom('option', '', stock.name);
      o.value = stock.id;
      stockSelect.append(o);
    }
    projectOriginal = getProjectValues(current, stockId);
    project = { ...projectOriginal };
  }
  function freshProject() {
    const p = opts.project();
    if (!p || p.id !== current?.id || p.revision !== current.revision) {
      feedback('工程已切换或更新。请重新读取工程参数后再应用。', true);
      reload.hidden = false;
      return false;
    }
    return true;
  }
  const reload = btn(
    '重新读取工程',
    () => {
      captureProject();
      reload.hidden = true;
      if (!current) {
        scope = 'user';
      }
      render();
      indicate();
    },
    RotateCcw,
  );
  reload.hidden = true;
  stockSelect.onchange = () => {
    if (!current || !freshProject() || dirty('project')) {
      stockSelect.value = stockId || '';
      if (dirty('project')) {
        feedback('请先应用更改再切换板材。', true);
      }
      return;
    }
    stockId = stockSelect.value || null;
    projectOriginal = getProjectValues(current, stockId);
    project = { ...projectOriginal };
    render();
    indicate();
  };
  const disabled = (s: Field) => {
    const v = activeGroup();
    return (
      !!s.readonly ||
      (!!s.path && !desktop) ||
      (s.key === 'stock.kerf' && v['stock.process'] !== 'laser') ||
      (s.key === 'stock.labelFontSizeMm' && !v['stock.partLabels']) ||
      (s.key === 'physics.mechanismDurationSec' && v['physics.mechanismLoadMode'] === 'full-cycle') ||
      (s.key === 'file.delay' && !v['file.recovery']) ||
      (s.key === 'image.quality' && v['image.format'] === 'png') ||
      (s.key === 'image.transparent' && v['image.format'] === 'jpeg') ||
      (s.key === 'image.background' && !!v['image.transparent'] && v['image.format'] !== 'jpeg')
    );
  };
  function refreshInputs() {
    for (const { input, field, row, reset } of currentFields.values()) {
      input.disabled = disabled(field);
      row.classList.toggle('setting-disabled', input.disabled);
      row.classList.toggle('modified', changed(field));
      row.classList.toggle('pending', activeGroup()[field.key] !== baseline()[field.key]);
      reset.disabled = !changed(field) || (!!field.path && !desktop);
      if (field.path && pathSnapshot) {
        const key = field.path;
        const hint =
          applicationPaths()?.defaults[key] ||
          (key === 'import'
            ? '使用系统最近位置'
            : String(user['paths.export'] || pathSnapshot.defaults.export));
        input.setAttribute('placeholder', hint);
        input.title = input.value || hint;
      }
    }
    indicate();
  }
  function update(field: Field, value: Value) {
    activeGroup()[field.key] = value;
    if (field.key === 'stock.process' && value === 'die-cut') {
      activeGroup()['stock.kerf'] = 0;
      const kerf = currentFields.get('stock.kerf');
      if (kerf) {
        kerf.input.value = '0';
      }
    }
    if (field.key === 'image.format' && value === 'jpeg') {
      user['image.transparent'] = false;
      const control = currentFields.get('image.transparent')?.input;
      if (control) {
        (control as HTMLInputElement).checked = false;
      }
    }
    refreshInputs();
  }
  function makeRow(field: Field) {
    const id = field.key;
    const row = dom('div', 'setting-row');
    const text = dom('div', 'setting-name');
    const caption = dom('label');
    const help = dom('div', 'setting-help', field.help);
    row.dataset.setting = id;
    const name = field.path || id;
    const inputID = 'global-' + id;
    caption.htmlFor = inputID;
    caption.title = field.key;
    const group =
      labels.get(field.group) ||
      (
        {
          paths: '常用路径',
          exports: '分类导出',
          data: '本地数据',
          extensions: '扩展与安全',
          keyboard: '键盘快捷键',
        } as Record<string, string>
      )[field.group] ||
      '';
    if ((search.value || onlyModified || active === 'common') && group) {
      caption.append(dom('span', 'setting-prefix', group + ' / '));
    }
    caption.append(document.createTextNode(field.title));
    if (isDefault(field)) {
      caption.append(dom('span', 'setting-default-tag', '新工程'));
    }
    help.id = inputID + '-help';
    const value = activeGroup()[id];
    const line = dom('div', 'setting-controls');
    const reset = iconBtn(
      '恢复默认 · ' + field.title,
      () => {
        const def = initialValue(field);
        if (typeof field.initial === 'boolean') {
          (input as HTMLInputElement).checked = !!def;
        } else {
          input.value = String(def);
        }
        input.removeAttribute('aria-invalid');
        update(field, def);
        if (onlyModified || search.value.includes('@modified')) {
          render();
        }
      },
      RotateCcw,
    );
    if (field.path) {
      reset.dataset.reset = field.path;
    }
    reset.classList.add('setting-reset');
    const number = typeof field.initial === 'number';
    const flag = typeof field.initial === 'boolean';
    const input = field.options
      ? dom('select', 'settings-input')
      : field.multiline
        ? dom('textarea', 'settings-input')
        : dom('input', 'settings-input');
    if (field.options) {
      for (const [value, title] of field.options) {
        const o = dom('option', '', title);
        o.value = value;
        input.append(o);
      }
    } else if (field.multiline) {
      (input as HTMLTextAreaElement).rows = 3;
      input.spellcheck = false;
    } else {
      const control = input as HTMLInputElement;
      control.type = flag ? 'checkbox' : field.color ? 'color' : number ? 'number' : 'text';
      if (number) {
        control.step = field.integer ? '1' : 'any';
        if (field.min !== undefined) {
          control.min = String(field.min);
        }
        if (field.max !== undefined) {
          control.max = String(field.max);
        }
      }
      if (flag) {
        control.checked = Boolean(value);
        control.className = '';
      }
      if (!field.path && !field.multiline && !number && !flag && !field.color) {
        control.maxLength = 256;
      }
    }
    input.name = name;
    input.id = inputID;
    input.setAttribute('aria-describedby', help.id);
    if (!flag) {
      input.value = typeof value === 'number' && Number.isNaN(value) ? '' : String(value);
    }
    const read = () => {
      input.removeAttribute('aria-invalid');
      const next = flag
        ? (input as HTMLInputElement).checked
        : number
          ? input.value === ''
            ? NaN
            : Number(input.value)
          : field.path
            ? input.value.trim()
            : input.value;
      update(field, next);
    };
    input.oninput = read;
    input.onchange = read;
    const tag = dom('span', 'setting-modified', '已修改');
    if (flag) {
      text.append(input, caption, tag, reset);
      row.append(text, help);
      row.classList.add('setting-flag');
    } else {
      text.append(caption, tag, reset);
      line.append(input);
      if (field.unit) {
        line.append(dom('span', 'setting-unit', field.unit));
      }
      if (field.path) {
        const key = field.path;
        const browse = iconBtn(
          '选择' + field.title,
          async () => {
            if (busy) {
              return;
            }
            busy = true;
            uiState();
            try {
              const [picked] = await choosePaths({
                kind: key === 'executable' ? 'executable' : 'directory',
                initial:
                  input.value.trim() || (key === 'import' ? '' : input.getAttribute('placeholder') || ''),
                panel: dialog.ownerDocument.location.hash.slice(1),
              });
              if (picked) {
                input.value = picked;
                read();
              }
            } catch (e) {
              failed(e);
            } finally {
              busy = false;
              uiState();
            }
          },
          FolderOpen,
        );
        browse.disabled = !desktop;
        browse.dataset.browse = key;
        line.append(browse);
      }
      if (field.path || field.multiline) {
        line.classList.add('setting-wide');
      }
      row.append(text, help, line);
    }
    currentFields.set(id, { row, input, reset, field });
    return row;
  }
  function render() {
    const sections = cats();
    const query = search.value.trim().toLowerCase();
    const tokens = query
      .split(/\s+/)
      .filter((t) => t && t !== '@modified')
      .map(keyText);
    const changedOnly = onlyModified || query.includes('@modified');
    const filtering = !!query || changedOnly;
    const matches = (text: string) => tokens.every((t) => keyText(text).includes(t));
    const fields = allFields();
    const showField = (s: Field) =>
      matches(
        [
          s.key,
          s.title,
          s.help,
          s.unit,
          keywords[s.key],
          s.path ? '路径 文件夹 目录' : '',
          sections.find((c) => c.id === s.group)?.label,
          ...(s.options || []).map((v) => v[1]),
        ].join(' '),
      ) &&
      (!changedOnly || changed(s));
    const results = filtering ? fields.filter(showField) : [];
    const category = sections.find((c) => c.id === active) ?? sections[0];
    const matchingActions =
      filtering && !changedOnly
        ? sections.flatMap((c) => c.actions || []).filter((a) => matches(a.join(' ')))
        : [];
    nav.replaceChildren();
    entries.replaceChildren();
    currentFields.clear();
    const categoryButton = (id: string) => {
      const c = sections.find((c) => c.id === id)!;
      const b = btn(c.label, () => selectCategory(c.id), c.icon);
      b.dataset.section = id;
      if (oldIDs.includes(id)) {
        b.dataset.category = String(oldIDs.indexOf(id));
      }
      b.classList.toggle('active', !filtering && active === id);
      b.setAttribute('aria-pressed', String(!filtering && active === id));
      if (filtering && id !== 'common') {
        const count = c.items.filter(showField).length;
        if (count) {
          b.append(dom('small', 'setting-count', String(count)));
        }
      }
      return b;
    };
    nav.append(categoryButton('common'));
    for (const [group, ...ids] of groups()) {
      const open = expanded.has(group) || filtering || narrow;
      const head = btn(
        group,
        () => {
          if (filtering) {
            return;
          }
          if (open) {
            expanded.delete(group);
          } else {
            expanded.add(group);
          }
          const previous = nav.scrollTop;
          render();
          nav.scrollTop = previous;
        },
        ChevronRight,
        'settings-branch',
      );
      head.setAttribute('aria-expanded', String(open));
      nav.append(head);
      if (open) {
        for (const id of ids) {
          nav.append(categoryButton(id));
        }
      }
    }
    if (active && !filtering) {
      const selected = nav.querySelector<HTMLElement>('button.active');
      if (selected && selected.offsetTop + selected.offsetHeight > nav.scrollTop + nav.clientHeight) {
        selected.scrollIntoView({ block: 'nearest' });
      }
    }
    const heading = filtering ? (changedOnly ? '已修改的设置' : '搜索结果') : category.label;
    titleBar.replaceChildren(dom('h2', '', heading));
    const meta = filtering
      ? '0 项'
      : scope === 'project'
        ? '当前工程 · 更改后可使用 Ctrl+Z 撤销'
        : category.items.some((s) => isProjectKey(s.key)) && category.id !== 'common'
          ? '用于以后新建的空白工程，现有工程保持原值。'
          : '';
    if (meta) {
      titleBar.append(dom('span', '', meta));
    }
    const visible = filtering ? results : category.items;
    if (!desktop && visible.some((s) => s.path)) {
      entries.append(dom('p', 'settings-callout', '本机路径仅在 Windows 桌面版中可用。'));
    }
    if (scope === 'project' && visible.some((s) => s.key.startsWith('stock.'))) {
      entries.append(
        dom(
          'p',
          'settings-callout',
          '工艺参数作用于所选板材。更改厚度会同步板件，原有孔槽不变。应用后需重新拼板。',
        ),
      );
    }
    for (const s of visible) {
      entries.append(makeRow(s));
    }
    guidePanel = undefined;
    if (
      scope === 'project' &&
      current &&
      (!changedOnly || !isDefaultTutorial(guide)) &&
      (filtering
        ? matches(
            [
              '说明书 装配教程 模板 预览 纸张 规格 尺寸 宽度 高度 横版 竖版 横向 竖向 template tutorial paper PDF HTML',
              ...registry
                .tutorialTemplates()
                .flatMap((t) => [
                  t.id,
                  t.title,
                  ...t.papers.map((p) => p.title),
                  ...t.parameters.map((f) => f.title),
                ]),
            ].join(' '),
          )
        : category.id === 'tutorial')
    ) {
      const container = dom('div', 'setting-row');
      container.dataset.setting = 'settings.tutorial';
      entries.append(container);
      guidePanel = tutorialSettings(container, {
        projectId: current.id,
        value: guide,
        change: (value) => {
          guide = value;
          indicate();
        },
        preview: async (value) => {
          if (!current || !freshProject()) {
            return;
          }
          if (!opts.previewGuide) {
            throw Error('说明书预览不可用');
          }
          await opts.previewGuide(current, value);
        },
        extensions: () => opts.action('ext-center'),
      });
    }
    const actions = filtering ? matchingActions : category.actions || [];
    for (const [name, title, hint] of actions) {
      const row = dom('div', 'setting-row setting-action');
      const info = dom('div');
      info.append(dom('strong', '', title), dom('div', 'setting-help', hint));
      row.append(
        info,
        btn('打开', () => void opts.action(name).catch(failed)),
      );
      entries.append(row);
    }
    if (scope === 'user' && !changedOnly) {
      const paths = applicationPaths();
      if (
        (!filtering && category.id === 'environment') ||
        (filtering && matches('当前环境 程序版本 build 运行目录 WebView2 数据库'))
      ) {
        const rows = [
          ['version', '软件版本', 'KaPlugin Editor v' + APP_VERSION + ' · ' + BUILD_ID],
          ['program', '当前运行程序', paths?.defaults.executable],
          ['db', '工作区数据库', paths?.database],
          ['config', '路径配置数据库', paths?.dataDir && paths.dataDir + '\\settings.sqlite3'],
          ['profile', '当前 WebView2 数据', paths?.activeProfile],
          ['static', '内置资源目录', paths?.staticDir],
        ];
        for (const [key, title, value] of rows) {
          if (!value) {
            continue;
          }
          const row = dom('div', 'setting-row path-readout');
          const code = dom('code', '', value);
          code.dataset.current = key;
          row.append(dom('label', '', title), code);
          entries.append(row);
        }
      }
      if ((!filtering && category.id === 'keyboard') || (filtering && matches('键盘快捷键 快捷操作 Ctrl'))) {
        for (const [key, title] of [
          ['Ctrl+,', '应用配置'],
          ['Ctrl+Shift+X', '扩展中心'],
          ['Ctrl+Shift+P', '命令面板'],
          ['Ctrl+N / Ctrl+O', '新建 / 打开工程'],
          ['Ctrl+S / Ctrl+Shift+S', '保存 / 另存工程包'],
          ['Ctrl+Z / Ctrl+Shift+Z', '撤销 / 重做'],
          ['Ctrl+G', '将所选零件编组'],
          ['空格', '播放或暂停'],
          ['F2 / Delete', '重命名 / 删除'],
          ['Esc', '关闭菜单或退出工具'],
        ]) {
          const row = dom('div', 'setting-hotkey');
          row.append(dom('span', '', title), dom('kbd', '', key));
          entries.append(row);
        }
      }
    }
    if (filtering) {
      titleBar.querySelector('span')!.textContent =
        entries.querySelectorAll('.setting-row,.setting-hotkey').length + ' 项';
    }
    if (!entries.childElementCount) {
      const empty = dom('div', 'setting-empty');
      empty.append(
        svg(Search),
        dom('h3', '', changedOnly ? '没有匹配的修改项' : '未找到匹配设置'),
        dom('p', '', '试试“网格”“刀缝”“视频”或设置 ID。'),
        btn('清除筛选', () => selectCategory('common')),
      );
      entries.append(empty);
    }
    body.scrollTop = 0;
    refreshInputs();
  }
  function revealError(key: string, message: string) {
    const field = allFields().find((f) => f.key === key);
    if (field) {
      selectCategory(field.group);
      const control = currentFields.get(key)?.input;
      control?.setAttribute('aria-invalid', 'true');
      control?.focus();
      control?.scrollIntoView({ block: 'center' });
    }
    feedback(message, true);
  }
  function resetCurrent() {
    if (busy) {
      return;
    }
    if (scope === 'project') {
      guide = { templateId: 'builtin' };
    }
    for (const spec of allFields()) {
      if (!spec.readonly && (!spec.path || desktop)) {
        activeGroup()[spec.key] = initialValue(spec);
      }
    }
    render();
    feedback(
      scope === 'user'
        ? '用户偏好、默认参数和路径已还原，点击应用后保存。'
        : '当前板材及工程参数将使用用户默认值，点击应用后保存。',
    );
  }
  async function commitProject() {
    if (!current || !freshProject()) {
      return false;
    }
    const next = { ...userOriginal, ...project };
    validate(next);
    const commands: unknown[] = [];
    const diff = (group: string) =>
      Object.fromEntries(
        Object.entries(project)
          .filter(([k, v]) => k.startsWith(group + '.') && projectOriginal[k] !== v)
          .map(([k, v]) => [k.slice(group.length + 1), v]),
      );
    const settings = diff('settings');
    if (guideDirty()) {
      Object.assign(settings, { tutorial: registry.resolveTutorial(guide).settings });
    }
    const stock = diff('stock');
    const physics = diff('physics');
    if (Object.keys(settings).length) {
      commands.push({ name: 'kap_settings_update', args: { changes: settings } });
    }
    if (Object.keys(stock).length) {
      if (stock.materialThickness !== undefined) {
        const count = current.parts.filter(
          (p) => (p.stockId ?? null) === stockId && p.thickness !== stock.materialThickness,
        ).length;
        if (
          count &&
          !dialog.ownerDocument.defaultView!.confirm(
            '将把 ' +
              count +
              ' 个板件同步到 ' +
              stock.materialThickness +
              ' mm。现有孔槽不会自动改变，继续应用？',
          )
        ) {
          return false;
        }
      }
      commands.push({
        name: 'kap_stock_update',
        args: {
          stockId,
          changes: { manufacturing: section<ManufacturingSettings>(project, 'stock') },
          syncThickness: stock.materialThickness !== undefined,
        },
      });
    }
    if (Object.keys(physics).length) {
      commands.push({
        name: 'kap_project_update',
        args: { changes: { physics: section<PhysicsSettings>(project, 'physics') } },
      });
    }
    if (commands.length) {
      await opts.commit(current.id, current.revision, commands);
    }
    const selected = stockId;
    captureProject();
    reload.hidden = true;
    if (current && selected && current.stocks?.some((s) => s.id === selected)) {
      stockId = selected;
      stockSelect.value = selected;
      projectOriginal = getProjectValues(current, selected);
      project = { ...projectOriginal };
    }
    render();
    feedback(Object.keys(stock).length ? '已应用板材设置，请重新拼板并复查连接。' : '已应用到当前工程');
    return true;
  }
  async function commitUser() {
    const next = decodePreferences(user);
    const urls = splitSources(user[sourceKey]);
    for (const addr of urls) {
      try {
        const u = new URL(addr);
        if (
          u.username ||
          u.password ||
          u.hash ||
          !(
            u.protocol === 'https:' ||
            (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))
          )
        ) {
          throw Error();
        }
      } catch {
        throw Object.assign(Error('扩展源需要 HTTPS 或本机测试地址'), { field: sourceKey });
      }
    }
    const nextPaths = Object.fromEntries(pathFields.map((s) => [s.path, user[s.key]])) as Paths;
    const pathChanged = desktop && pathFields.some((s) => user[s.key] !== userOriginal[s.key]);
    if (pathChanged) {
      const bad = pathFields.find((s) => user[s.key] && !/^[A-Za-z]:[\\/]/.test(String(user[s.key])));
      if (bad) {
        throw Object.assign(Error(bad.title + '需要本机绝对路径，例如 D:\\KaPlugin'), { field: bad.key });
      }
    }
    const edited = extFields.filter((s) => user[s.key] !== userOriginal[s.key]);
    for (const f of edited) {
      const ext = registry.installed.get(f.plugin!);
      if (
        !ext ||
        ext !== providers.get(f.plugin!) ||
        !Object.is(ext.info.settings[f.item!] ?? f.initial, userOriginal[f.key])
      ) {
        throw Error('插件设置已变更，请重新打开配置窗口。');
      }
      if (typeof f.initial === 'number' && !Number.isFinite(user[f.key])) {
        throw Object.assign(Error('请输入有效数值'), { field: f.key });
      }
    }
    const sourceChanged = user[sourceKey] !== userOriginal[sourceKey];
    if (sourceChanged && registry.sources.join('\n') !== lastSource) {
      throw Error('扩展源已在其他窗口修改，请重新打开配置窗口。');
    }
    let notice = '';
    const oldPaths = applicationPaths();
    if (desktop && (pathChanged || oldPaths?.offline || oldPaths?.warning)) {
      if (dataRevision !== oldPaths?.revision) {
        throw Error('本机路径已在其他窗口更新，请重新打开配置。');
      }
      const updated = await loadPaths(nextPaths);
      dataRevision = updated.revision;
      for (const field of pathFields) {
        userOriginal[field.key] = user[field.key] = updated.overrides[field.path!] || '';
      }
      opts.pathsUpdated();
      if (
        updated.activeProfile !== updated.effective.profile ||
        updated.effective.extensions !== oldPaths?.effective.extensions
      ) {
        notice = '，重启后切换本地数据目录';
      } else if (updated.effective.executable !== oldPaths?.effective.executable) {
        notice = '，请更新 MCP 客户端配置';
      }
    }
    if (sourceChanged) {
      await setState('sources', urls);
      registry.sources = urls;
      lastSource = urls.join('\n');
      userOriginal[sourceKey] = user[sourceKey] = lastSource;
    }
    if (edited.length) {
      for (const f of edited) {
        providers.get(f.plugin!)!.info.settings[f.item!] = user[f.key];
      }
      try {
        await registry.refresh();
      } catch (e) {
        for (const f of edited) {
          providers.get(f.plugin!)!.info.settings[f.item!] = userOriginal[f.key];
        }
        throw e;
      }
      for (const f of edited) {
        userOriginal[f.key] = user[f.key];
        await registry.emit('onDidChangeConfiguration', { key: f.item }, undefined, providers.get(f.plugin!));
      }
    }
    const previous = preferences();
    if (!same(next, previous)) {
      await savePreferences(next);
      Object.assign(userOriginal, next);
      await opts.changed(previous);
    }
    userOriginal = { ...user };
    render();
    feedback('已应用' + notice);
  }
  async function submit() {
    if (busy || apply.disabled) {
      return;
    }
    history();
    busy = true;
    uiState();
    feedback('正在应用设置…');
    try {
      if (scope === 'project') {
        await commitProject();
      } else {
        await commitUser();
      }
    } catch (e: any) {
      busy = false;
      const path = pathFields.find((v) => e.message?.includes(v.title));
      if (e.field || path) {
        revealError(e.field || path?.key, e.message);
      } else {
        failed(e);
      }
    } finally {
      busy = false;
      uiState();
    }
  }
  async function download() {
    if (busy || dirty('user')) {
      return;
    }
    busy = true;
    uiState();
    try {
      const filename = 'KaPlugin-settings.json';
      const path = nativeHost() ? await chooseNativeSave(filename) : undefined;
      if (path === null) {
        return;
      }
      const data = JSON.stringify(
        { format: 'kaplugin-preferences', version: 1, values: preferences() },
        null,
        2,
      );
      const output = await writeOutput(
        new Blob([data], { type: 'application/json' }),
        filename,
        path ? { outputPath: path, overwrite: true } : {},
      );
      feedback('已备份用户偏好 ' + ('path' in output ? output.path : filename));
    } catch (e) {
      failed(e);
    } finally {
      busy = false;
      uiState();
    }
  }
  function importSettings() {
    const input = dialog.ownerDocument.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) {
        return;
      }
      try {
        const data = JSON.parse(await file.text());
        if (data?.format !== 'kaplugin-preferences' || data.version !== 1) {
          throw Error('请选择 KaPlugin 用户偏好备份。');
        }
        Object.assign(user, decodePreferences(data.values));
        selectCategory('common');
        feedback('已载入用户偏好，请检查后点击应用。');
      } catch (e) {
        failed(e);
      }
    };
    input.click();
  }
  const refreshTemplates = () => guidePanel?.refresh();
  window.addEventListener('kap-extension-ui-change', refreshTemplates);
  function close() {
    if (busy || disposed) {
      return;
    }
    history();
    disposed = true;
    live = undefined;
    unsubscribe();
    window.removeEventListener('kap-extension-ui-change', refreshTemplates);
    resizeObserver.disconnect();
    windowUI.dispose();
  }
  const jump = (target: string) => {
    if (dirty('project')) {
      feedback('请先应用当前工程的设置。', true);
      return;
    }
    scope = 'user';
    reload.hidden = true;
    selectCategory(target);
  };
  live = { dialog, jump };
  const unsubscribe =
    opts.observe?.(() => {
      if (busy || disposed) {
        return;
      }
      const active = opts.project();
      if (scope === 'project' && dirty('project')) {
        freshProject();
        return;
      }
      if (active?.id === current?.id && active?.revision === current?.revision) {
        return;
      }
      captureProject();
      if (scope === 'project') {
        if (!current) {
          scope = 'user';
        }
        render();
      } else {
        uiState();
      }
    }) ?? (() => {});
  const x = btn('×', close);
  x.setAttribute('aria-label', '关闭');
  caption.append(dom('b', '', '应用配置'), x);
  search.type = 'text';
  search.placeholder = '搜索设置（按名称、说明或 ID）';
  search.autocomplete = 'off';
  search.setAttribute('aria-label', '搜索设置');
  search.setAttribute('list', inputList.id);
  search.oninput = () => {
    if (!busy) {
      filterList();
    }
  };
  search.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      history();
    }
    if (e.key === 'Escape' && search.value) {
      e.preventDefault();
      e.stopPropagation();
      search.value = '';
      filterList();
    }
  };
  queryBar.append(svg(Search), search, inputList, clear, modified);
  queryRow.append(queryBar);
  topTools.append(backup, restore);
  scopeBar.append(applyScope, applyProject, targetLabel, stockSelect, topTools);
  stockSelect.setAttribute('aria-label', '生产板材');
  nav.setAttribute('aria-label', '设置分类');
  layout.append(nav, body);
  body.append(titleBar, entries);
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  resetAll.dataset.resetAll = '';
  cancel.dataset.cancel = '';
  apply.dataset.save = '';
  foot.append(status, reload, resetAll, cancel, apply);
  dialog.append(caption, queryRow, scopeBar, layout, foot);
  dialog.oncancel = (e) => {
    e.preventDefault();
    close();
  };
  dialog.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      search.focus();
      search.select();
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      void submit();
    }
  });
  const windowUI = mountDialog(dialog);
  captureProject();
  expandActive();
  render();
  windowUI.show();
  const resizeObserver = new ResizeObserver(() => {
    const next = dialog.clientWidth <= 570;
    if (narrow !== next) {
      narrow = next;
      render();
    }
  });
  resizeObserver.observe(dialog);
  void getState<string[]>('editor.settings.search', [])
    .then((data) => {
      if (!disposed && Array.isArray(data)) {
        searchHistory = data.filter((v) => typeof v === 'string');
        updateHistory();
      }
    })
    .catch(() => {});
}
