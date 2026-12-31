import type {
  Project,
  ViewState,
  ManufacturingSettings,
  PhysicsSettings,
  ProjectSettings,
} from '../core/types';
import { DEFAULT_MANUFACTURING, getStockManufacturing } from '../manufacturing/stocks';
import { validateManufacturing } from '../manufacturing/model';
import { DEFAULT_PHYSICS, getPhysicsSettings, validatePhysicsSettings } from '../physics/types';
import { getState, setState } from '../extensions/packages';

export type Value = string | number | boolean;
export type Values = Record<string, Value>;
export type Spec = {
  key: string;
  group: string;
  title: string;
  help: string;
  initial: Value;
  options?: ReadonlyArray<readonly [string, string]>;
  min?: number;
  max?: number;
  unit?: string;
  integer?: boolean;
  color?: boolean;
  common?: boolean;
};
const fields: Spec[] = [];
const add = (
  key: string,
  group: string,
  title: string,
  help: string,
  initial: Value,
  extra: Partial<Spec> = {},
) => fields.push({ key, group, title, help, initial, ...extra });
const pick = (
  key: string,
  group: string,
  title: string,
  help: string,
  initial: string,
  options: Spec['options'],
  common = false,
) => add(key, group, title, help, initial, { options, common });
const num = (
  key: string,
  group: string,
  title: string,
  help: string,
  initial: number,
  min: number,
  max: number | undefined,
  unit = '',
  common = false,
  integer = false,
) => add(key, group, title, help, initial, { min, max, unit, common, integer });
export const fieldsForPreferences = fields;
export const userCategories = [
  ['common', '常用设置'],
  ['workbench', '工作台'],
  ['files', '文件与恢复'],
  ['viewport', '三维视图'],
  ['drawing', '二维刀模'],
  ['timeline', '装配与播放'],
  ['image', '图片导出'],
  ['video', '视频导出'],
  ['output', '生产包与教程'],
  ['diagnostics', '诊断与 MCP'],
] as const;
export const projectCategories = [
  ['design', '网格与吸附'],
  ['stock', '板材与工艺'],
  ['printing', '拼板与印刷'],
  ['physics', '物理检查'],
  ['mechanism', '机构受载'],
] as const;
const m = DEFAULT_MANUFACTURING;
const ph = DEFAULT_PHYSICS;

num(
  'ui.font',
  'workbench',
  '界面字号',
  '设置编辑器面板、列表和表单的文字大小。',
  12,
  10,
  18,
  'px',
  true,
  true,
);
pick('ui.density', 'workbench', '层级列表密度', '调整零件行高与上下留白。', 'normal', [
  ['compact', '紧凑'],
  ['normal', '标准'],
  ['relaxed', '宽松'],
]);
add('ui.tips', 'workbench', '显示操作提示', '在顶部工具栏显示旋转、平移和选择提示。', true);
num(
  'ui.left',
  'workbench',
  '左侧面板宽度',
  '层级、资源和轴系面板的起始宽度。',
  270,
  180,
  430,
  'px',
  false,
  true,
);
num('ui.right', 'workbench', '右侧面板宽度', '属性和生产面板的起始宽度。', 326, 270, 480, 'px', false, true);
num(
  'ui.timeline',
  'workbench',
  '时间轴高度',
  '调整底部装配和运转面板的起始高度。',
  215,
  140,
  420,
  'px',
  false,
  true,
);
num('ui.toast', 'workbench', '消息停留时间', '保存结果和操作提示的显示时间。', 4.5, 1, 60, '秒');
add(
  'file.recovery',
  'files',
  '自动保存工作区快照',
  '停止编辑后自动记录已应用的更改。正常退出仍保留工作区，正式工程请按 Ctrl+S 保存。',
  true,
  { common: true },
);
num(
  'file.delay',
  'files',
  '自动恢复延迟',
  '停止编辑后等待多久再写入恢复副本。',
  800,
  100,
  60000,
  'ms',
  false,
  true,
);
num(
  'file.undo',
  'files',
  '撤销历史',
  '每个打开工程保留的操作步数。降低后在下次提交时清理最早的记录。',
  100,
  1,
  500,
  '步',
  false,
  true,
);
pick(
  'view.mode',
  'viewport',
  '工作区视图',
  '应用时切换当前视图，启动时优先恢复上次工作区。',
  '3d',
  [
    ['3d', '三维装配'],
    ['2d', '二维刀模'],
    ['split', '并排显示'],
  ],
  true,
);
pick(
  'view.space',
  'viewport',
  '变换坐标系',
  '控制移动、旋转和缩放的坐标轴。',
  'local',
  [
    ['local', '局部坐标'],
    ['world', '世界坐标'],
  ],
  true,
);
pick('view.materialMode', 'viewport', '材质显示', '调整三维视图的预览方式。', 'printed', [
  ['printed', '印刷效果'],
  ['paper', '素色板件'],
  ['modules', '模块分色'],
]);
add('view.autoSelect', 'viewport', '自动选择', '使用变换工具时，单击其他板件即可切换选择。', true);
add('view.showTransform', 'viewport', '显示变换控件', '选中可编辑的板件时显示移动、旋转或缩放手柄。', true);
add('view.grid', 'viewport', '显示三维网格', '在三维视图中显示参考网格。', true, { common: true });
add(
  'view.labels',
  'viewport',
  '显示零件编号',
  '在视口里显示 P01 等编号。印刷旁注在拼板与印刷中设置。',
  false,
);
add('view.mechanismGuides', 'viewport', '机构辅助线', '显示机构的轴线、节圆和行程参考。', false);
num('orbit.rotate', 'viewport', '旋转灵敏度', '调整鼠标拖动旋转视角的速度。', 1, 0.1, 5, '×');
num('orbit.zoom', 'viewport', '滚轮缩放速度', '调整三维视图中滚轮的缩放幅度。', 1, 0.1, 5, '×');
num('orbit.pan', 'viewport', '平移灵敏度', '调整右键平移视角的速度。', 1, 0.1, 5, '×');
num('orbit.angle', 'viewport', '旋转吸附角度', '工程启用吸附后，每次转动的角度。', 5, 0.1, 180, '°');
num('orbit.gizmo', 'viewport', '变换控件大小', '调整选中对象的三轴操作手柄。', 0.85, 0.2, 3, '×');
num(
  'orbit.pixelRatio',
  'viewport',
  '渲染像素比上限',
  '较低的值可减少显存占用。仅影响实时画面，印刷与导出分辨率独立设置。',
  2,
  0.5,
  4,
  '×',
);
add('orbit.damping', 'viewport', '平滑镜头移动', '拖动视角结束后平滑停止。', true);
add('flat.grid', 'drawing', '显示刀模网格', '刀模上的辅助线，不会写入刀线文件。', true);
add('flat.axes', 'drawing', '显示原点坐标轴', '显示水平和垂直参考轴。', true);
add('flat.hint', 'drawing', '刀模操作提示', '在刀模底部显示拖点和插入顶点的提示。', true);
add('flat.background', 'drawing', '刀模背景色', '调整二维画布颜色。', '#101820', { color: true });
num('flat.zoom', 'drawing', '刀模缩放步长', '滚动一格时放大或缩小的比例。', 15, 1, 100, '%');
add('timeline.visible', 'timeline', '启动时显示时间轴', '打开编辑器时显示底部装配与运转面板。', true);
num('timeline.speed', 'timeline', '装配播放速度', '只改变预览速度，导出仍使用工程中的步长。', 1, 0.1, 8, '×');
num(
  'timeline.duration',
  'timeline',
  '新步骤时长',
  '用于新增步骤和从模块生成的装配步骤。',
  2,
  0.01,
  undefined,
  '秒',
);
num('timeline.distance', 'timeline', '新步骤偏移距离', '新步骤中板件的起始偏移。', 60, 0, undefined, 'mm');
num(
  'timeline.mechanismStep',
  'timeline',
  '机构单步时长',
  '在理想运转时间轴上前进一步或后退一步的时间。',
  0.02,
  0.001,
  undefined,
  '秒',
);
pick('timeline.mechanismRate', 'timeline', '机构预览倍率', '下一次从设计初态播放机构时使用。', '1', [
  ['0.25', '0.25×'],
  ['0.5', '0.5×'],
  ['1', '1×'],
  ['2', '2×'],
  ['4', '4×'],
]);
pick(
  'image.format',
  'image',
  '默认图片格式',
  'PNG 无损，JPEG 和 WebP 可调压缩质量。',
  'png',
  [
    ['png', 'PNG'],
    ['jpeg', 'JPEG'],
    ['webp', 'WebP'],
  ],
  true,
);
num('image.quality', 'image', '压缩质量', '选择 JPEG 或 WebP 后可用。', 92, 1, 100, '%', false, true);
num('image.width', 'image', '图片宽度', '导出图片的初始画面宽度。', 1600, 16, 4096, 'px', false, true);
num('image.height', 'image', '图片高度', '导出图片的初始画面高度。', 1200, 16, 4096, 'px', false, true);
add('image.transparent', 'image', '透明背景', 'PNG 和 WebP 支持透明背景。', false);
add('image.background', 'image', '图片背景色', '不使用透明背景时的填充颜色。', '#ffffff', { color: true });
add('image.labels', 'image', '导出零件编号', '将可见板件的编号放入图片。', false);
pick('image.camera', 'image', '图片镜头', '保留当前构图或自动取景。', 'current', [
  ['current', '当前视角'],
  ['auto', '自动全景'],
]);
num('video.width', 'video', '视频宽度', 'MP4 输出宽度，需为偶数。', 1280, 256, 3840, 'px', false, true);
num('video.height', 'video', '视频高度', 'MP4 输出高度，需为偶数。', 720, 256, 2160, 'px', false, true);
pick('video.fps', 'video', '视频帧率', '按固定帧率渲染装配或运转视频。', '30', [
  ['30', '30 帧 / 秒'],
  ['60', '60 帧 / 秒'],
]);
num('video.bitrate', 'video', '视频码率', '输出码率越高，文件通常越大。', 12, 1, 50, 'Mbps');
add('output.tutorial', 'output', '生产包包含说明书', '整套生产包默认生成 PDF 和 HTML 装配图解。', true, {
  common: true,
});
add(
  'output.requiredFormats',
  'output',
  '生产包必需格式',
  '输入扩展格式 ID，多个用英文逗号分隔。缺失时阻止导出。',
  '',
);
pick('output.guide', 'output', '单独导出说明书格式', '用于“导出 → 装配教程”。', 'pdf', [
  ['pdf', 'PDF · 纸张由模板指定'],
  ['html', 'HTML · 离线网页'],
]);
num(
  'output.dpi',
  'output',
  '说明书分辨率',
  '控制说明书图解清晰度，数值越高占用内存越多。',
  150,
  72,
  240,
  'dpi',
  false,
  true,
);
add('output.modules', 'output', '说明书包含模块页', '包含各模块分解图和零件列表。', true);
pick('logs.filter', 'diagnostics', '诊断日志显示级别', '打开日志窗口时使用的筛选条件。', 'all', [
  ['all', '全部级别'],
  ['warn', '警告与错误'],
  ['error', '仅错误'],
]);

export const keyBindings = [
  ['select', '选择工具', 'q'],
  ['translate', '移动工具', 'w'],
  ['rotate', '旋转工具', 'e'],
  ['scale', '缩放工具', 'r'],
  ['fit', '聚焦所选', 'f'],
] as const;
const singleKeys = Array.from(
  'abcdefghijklmnopqrstuvwxyz',
  (letter) => [letter, letter.toUpperCase()] as const,
);
for (const [id, label, key] of keyBindings) {
  pick('keys.' + id, 'keyboard', label, '单键快捷方式。输入文字时不会触发。', key, singleKeys);
}

num(
  'settings.gridSize',
  'design',
  '网格步长',
  '二维刀模和三维移动共用的吸附间距。',
  5,
  0.001,
  undefined,
  'mm',
  true,
);
add('settings.snap', 'design', '启用位置与角度吸附', '移动板件或拖动刀模顶点时对齐网格。', true, {
  common: true,
});
add('settings.background', 'design', '三维背景色', '调整三维装配画布的背景颜色。', '#282b31', {
  color: true,
});
pick('stock.process', 'stock', '生产工艺', '激光模式按刀缝自动补偿，模切模式将刀缝设为 0。', m.process, [
  ['die-cut', '印刷裱板 + 模切'],
  ['laser', '激光切割'],
]);
add('stock.materialName', 'stock', '板材名称', '用于板材列表、生产索引和物料清单。', m.materialName);
num(
  'stock.materialThickness',
  'stock',
  '板材厚度',
  '设置默认板厚，改动已有板件后需检查孔槽。',
  m.materialThickness,
  0.001,
  undefined,
  'mm',
  true,
);
num(
  'stock.fitClearance',
  'stock',
  '配合间隙',
  '新建插接结构的名义配合间隙。',
  m.fitClearance,
  0,
  undefined,
  'mm',
);
num('stock.kerf', 'stock', '激光刀缝', '根据试切实测值设置，避免二次补偿。', m.kerf, 0, undefined, 'mm');
num(
  'stock.minFeature',
  'stock',
  '最小特征',
  '小于该值的细节需在生产前复核。',
  m.minFeature,
  0,
  undefined,
  'mm',
);
num(
  'stock.minBridge',
  'stock',
  '最小连桥',
  '孔洞与外边界之间保留的最小宽度。',
  m.minBridge,
  0,
  undefined,
  'mm',
);
num('stock.sheetWidth', 'printing', '板幅宽度', '单张板材的实际宽度。', m.sheetWidth, 0.001, 3000, 'mm');
num('stock.sheetHeight', 'printing', '板幅高度', '单张板材的实际高度。', m.sheetHeight, 0.001, 3000, 'mm');
num('stock.margin', 'printing', '板材边距', '避免切割路径靠近边缘。', m.margin, 0, undefined, 'mm');
num('stock.spacing', 'printing', '零件间距', '自动拼板时相邻零件之间的留白。', m.spacing, 0, undefined, 'mm');
num('stock.bleed', 'printing', '印刷出血', '裁切轮廓外额外印刷的宽度。', m.bleed, 0, undefined, 'mm');
num(
  'stock.printDpi',
  'printing',
  '印刷分辨率',
  '适用于正式 PDF 和 TIFF 印刷文件。',
  m.printDpi,
  72,
  600,
  'dpi',
  true,
  true,
);
pick('stock.duplexFlip', 'printing', '双面翻转', '与实际双面印刷的翻纸方向保持一致。', m.duplexFlip, [
  ['long-edge', '长边翻转'],
  ['short-edge', '短边翻转'],
]);
add(
  'stock.registrationMarks',
  'printing',
  '套准标记',
  '在印刷文件和独立的套准图层中显示。',
  m.registrationMarks,
);
add('stock.allowRotation', 'printing', '允许旋转拼板', '允许板件旋转 90° 排入板材。', m.allowRotation);
add('stock.partLabels', 'printing', '零件旁注编号', '把编号印在裁切留白中，避开图案和出血。', true);
num('stock.labelFontSizeMm', 'printing', '编号字号', '设置印刷旁注的实际高度。', 2.5, 1.5, 8, 'mm');
num(
  'physics.durationSec',
  'physics',
  '重力模拟时长',
  '模拟场景中的经过时间，实际计算可以持续更久。',
  ph.durationSec,
  0.5,
  10,
  '秒',
);
num(
  'physics.displacementThresholdMm',
  'physics',
  '大幅位移阈值',
  '任一板件移动超过此值时提示异常。',
  ph.displacementThresholdMm,
  0.1,
  100,
  'mm',
);
num(
  'physics.dropThresholdMm',
  'physics',
  '掉落阈值',
  '向下位移超过此值时提示异常。',
  ph.dropThresholdMm,
  0.1,
  100,
  'mm',
);
num(
  'physics.rotationThresholdDeg',
  'physics',
  '转动阈值',
  '任一板件转角超过此值时提示异常。',
  ph.rotationThresholdDeg,
  1,
  180,
  '°',
);
num(
  'physics.groundYmm',
  'physics',
  '地面高度',
  '重力模拟的支承平面 Y 坐标。',
  ph.groundYmm,
  -100000,
  100000,
  'mm',
);
num('physics.friction', 'physics', '接触摩擦系数', '板件与地面、板件间的摩擦。', ph.friction, 0, 2);
num(
  'physics.densityKgM3',
  'physics',
  '板材密度',
  '按真实体积估算刚体质量。',
  ph.densityKgM3,
  50,
  3000,
  'kg/m³',
);
pick(
  'physics.mechanismLoadMode',
  'mechanism',
  '机构受载范围',
  '分别检验正反传动。完整周期根据传动比计算。',
  'duration',
  [
    ['duration', '按设定时长'],
    ['full-cycle', '完整输入周期'],
  ],
);
num(
  'physics.mechanismDurationSec',
  'mechanism',
  '机构每向时长',
  '正向与反向各自模拟的秒数，不限制计算耗时。',
  1,
  Number.MIN_VALUE,
  undefined,
  '秒',
);
export const defaults: Values = Object.fromEntries(fields.map((s) => [s.key, s.initial]));
let values: Values = { ...defaults };
export const preferences = () => ({ ...values });
export const pref = (key: string) => values[key];
export const section = <T>(data: Values, group: string): T =>
  Object.fromEntries(
    Object.entries(data)
      .filter(([k]) => k.startsWith(group + '.'))
      .map(([k, v]) => [k.slice(group.length + 1), v]),
  ) as T;
export function getProjectValues(p: Project, id: string | null): Values {
  const sources: Record<string, any> = {
    settings: p.settings,
    stock: getStockManufacturing(p, id),
    physics: getPhysicsSettings(p),
  };
  return Object.fromEntries(
    fields
      .filter((f) => isProjectKey(f.key))
      .map((f) => {
        const [k, v] = f.key.split('.');
        return [f.key, sources[k][v] ?? f.initial];
      }),
  );
}
export const isProjectKey = (key: string) => /^(stock|physics|settings)\./.test(key);
export function validate(data: Values) {
  for (const s of fields) {
    const v = data[s.key];
    if (
      typeof v !== typeof s.initial ||
      (s.options && !s.options.some(([value]) => value === v)) ||
      (s.color && !/^#[0-9a-f]{6}$/i.test(String(v))) ||
      (typeof v === 'number' &&
        (!Number.isFinite(v) ||
          (s.min !== undefined && v < s.min) ||
          (s.max !== undefined && v > s.max) ||
          (s.integer && !Number.isInteger(v)))) ||
      (typeof v === 'string' && ((!v.trim() && s.initial !== '') || v.length > 256))
    ) {
      throw invalid(s.key, s.title + ' 的值无效');
    }
  }
  const requested = String(data['output.requiredFormats'] ?? '')
    .split(/[,，\s]+/)
    .filter(Boolean);
  if (requested.some((name) => !/^[a-z][a-z0-9]{0,15}$/i.test(name))) {
    throw invalid('output.requiredFormats', '请填写有效的格式 ID，多项用逗号分隔。');
  }
  const assigned = new Set<Value>();
  for (const [id, title] of keyBindings) {
    const key = data['keys.' + id];
    if (assigned.has(key)) {
      throw invalid('keys.' + id, title + ' 与其他工具的快捷键重复，请选择另一个按键。');
    }
    assigned.add(key);
  }
  for (const key of ['video.width', 'video.height']) {
    if (Number(data[key]) % 2) {
      throw invalid(key, '视频宽度和高度必须为偶数');
    }
  }
  try {
    validateManufacturing(section(data, 'stock'));
  } catch (e) {
    throw invalid('stock.margin', (e as Error).message);
  }
  validatePhysicsSettings(section(data, 'physics'));
}
export const invalid = (field: string, message: string) => Object.assign(new Error(message), { field });
export const storageKey = 'editor.preferences.v1';
export function decodePreferences(raw: unknown): Values {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw Error('设置内容无效');
  }
  const output = { ...defaults };
  for (const [k, v] of Object.entries(raw)) {
    if (Object.hasOwn(defaults, k)) {
      output[k] = v;
    }
  }
  validate(output);
  return output;
}
export async function initPreferences() {
  values = decodePreferences(await getState<Values>(storageKey, {}));
}
export async function savePreferences(next: Values) {
  const safe = decodePreferences(next);
  await setState(storageKey, safe);
  values = safe;
}
export function seedBlankProject(p: Project) {
  const stock = section<ManufacturingSettings>(values, 'stock');
  const settings = section<Partial<ProjectSettings>>(values, 'settings');
  Object.assign(p.settings, settings, {
    defaultThickness: stock.materialThickness,
    clearance: stock.fitClearance,
  });
  if (fields.some((s) => s.key.startsWith('stock.') && values[s.key] !== s.initial)) {
    p.manufacturing = stock;
  }
  if (fields.some((s) => s.key.startsWith('physics.') && values[s.key] !== s.initial)) {
    p.physics = section<PhysicsSettings>(values, 'physics');
  }
}
export function startupView(): Partial<ViewState> {
  return section(values, 'view');
}
export function guideOptions() {
  return { dpi: Number(pref('output.dpi')), includeModules: !!pref('output.modules') };
}
