import './g2-mechanics-panel.css';
import type { Part, Project, Vec2 } from '../core/types';
import { cloneData as clone } from '../core/clone-data';
import { validateToolArguments } from '../core/schema';
import { getStockManufacturing } from '../manufacturing/stocks';
import { G2_TOOLS } from '../mechanics/g2-tools-schema';
import { g2ReferencedPartIds, previewG2RelationDraft } from '../mechanics/g2-commands';
import { g2References } from '../mechanics/g2-commands';
import { inspectorDialog, dialogHeader } from '../ui/dialog';
import { escapeHtml as esc, option, fieldLabel } from '../ui/fields';
import { createMechanicsGeometryPreview } from './mechanics-panel';

type Args = Record<string, any>;
export type G2MechanicsKind =
  | 'internal_gear'
  | 'rack'
  | 'cam'
  | 'fixed_gear_binding'
  | 'internal_mesh'
  | 'rack_mesh'
  | 'planetary'
  | 'cam_follower'
  | 'four_bar';
export interface G2MechanicsPanelOptions {
  getProject(): Project | null;
  getSelection(): string[];
  execute(name: string, args: Args): Promise<any>;
  onError?(error: unknown): void;
  onFocus?(partIds: string[]): void;
  onDialogStateChange?(open: boolean): void;
  onSaved?(): void;
}
export interface G2MechanicsWindowController {
  isOpen(): boolean;
  close(): void;
}
export interface G2MechanicsPanelController {
  refresh(): void;
  open(kind: G2MechanicsKind, id?: string): void;
  hasOpenDialog(): boolean;
  cancelPendingDialog(): void;
  dispose(): void;
}
export const G2_WORKBENCH_KINDS = {
  internal_gear: { collection: 'internalGears', key: 'internalGearId', label: '内齿圈', profile: true },
  rack: { collection: 'racks', key: 'rackId', label: '齿条', profile: true },
  cam: { collection: 'cams', key: 'camId', label: '凸轮', profile: true },
  fixed_gear_binding: {
    collection: 'fixedGearBindings',
    key: 'fixedGearBindingId',
    label: '固定外齿轮绑定',
    profile: false,
  },
  internal_mesh: { collection: 'internalMeshes', key: 'internalMeshId', label: '内齿啮合', profile: false },
  rack_mesh: { collection: 'rackMeshes', key: 'rackMeshId', label: '齿条啮合', profile: false },
  planetary: { collection: 'planetaries', key: 'planetaryId', label: '行星轮架', profile: false },
  cam_follower: { collection: 'camFollowers', key: 'camFollowerId', label: '凸轮从动件', profile: false },
  four_bar: { collection: 'fourBars', key: 'fourBarId', label: '四杆机构', profile: false },
} as const;
const labels: Record<string, string> = {
  name: '名称',
  code: '板件编号（留空自动）',
  parameters: '刀模参数',
  teeth: '齿数',
  moduleMm: '模数 mm',
  pressureAngleDeg: '压力角 °',
  profileShift: '变位系数',
  backlashMm: '配对总齿侧隙 mm',
  rimWidthMm: '齿圈外环宽 mm',
  backingDepthMm: '齿条背板深 mm',
  mountingHoles: '真实安装孔',
  center: '孔中心 mm',
  diameterMm: '孔径 mm',
  minimumFeatureMm: '最小可切特征 mm',
  minimumBridgeMm: '最小材料桥宽 mm',
  chordToleranceMm: '刀模误差界 mm',
  baseRadiusMm: '基圆半径 mm',
  liftMm: '升程 mm',
  rollerRadiusMm: '滚轮半径 mm',
  riseAngleDeg: '升程角 °',
  highDwellAngleDeg: '高位停歇 °',
  returnAngleDeg: '回程角 °',
  lowDwellAngleDeg: '低位停歇 °',
  boreDiameterMm: '轴孔直径 mm',
  maximumPressureAngleDeg: '压力角上限 °',
  stockId: '实际生产板材',
  materialId: '外观材质',
  moduleId: '现有模块',
  position: '真实放置 mm',
  rotation: '真实旋转 XYZ °',
  shaftId: '绑定真实板轴',
  fixedBodyId: '固定到已有刚体',
  phaseRad: '相对轴相位 rad（留空由实体推导）',
  bodyId: '齿条刚体',
  prismaticJointId: '真实齿条滑动副',
  gearId: '现有外齿轮',
  pinionGearId: '现有小齿轮',
  internalGearId: '现有内齿圈',
  rackId: '现有齿条',
  phaseDifferenceRad: '内啮合相位不变量 rad（留空推导）',
  phaseInvariantRad: '齿条相位不变量 rad（留空推导）',
  travelSign: '转角与行程方向',
  sunGearId: '太阳轮',
  ringGearId: '内齿圈',
  carrierBodyId: '真实轮架刚体',
  carrierShaftId: '真实轮架板轴',
  carrierAxisJointId: '机架到轮架的中心轴副',
  inputMember: '输入成员',
  fixedMember: '固定成员',
  planets: '真实行星轮与孔座',
  carrierJointId: '轮架到行星的轴副',
  carrierSupportPartId: '轮架真实孔板',
  carrierHoleIndex: '实际孔索引（从 0 开始）',
  camId: '现有参数凸轮',
  followerBodyId: '真实从动件刚体',
  guideJointId: '真实从动滑轨',
  rollerBodyId: '独立板件滚轮刚体',
  rollerPartIds: '真实滚轮片件',
  rollerShaftId: '实际销轴（可为空）',
  rollerJointId: '真实滚轮转动副',
  rollerSpin: '滚轮自转模式',
  closure: '回程闭合',
  gravityDirectionWorldUnit: '实际世界重力单位方向',
  trackBodyId: '真实回程轨道刚体',
  trackPartIds: '真实捕获槽片件',
  slots: '实际捕获孔槽',
  partId: '真实槽板件',
  holeIndex: '实际孔索引（从 0 开始）',
  frameBodyId: '四杆实际地杆 / 机架',
  inputShaftId: '真实输入板轴',
  outputShaftId: '真实输出板轴',
  couplerBodyId: '真实双销连杆',
  inputFrameJointId: '机架到输入轴副',
  inputCouplerJointId: '输入杆到连杆销副',
  couplerOutputJointId: '连杆到输出杆销副',
  outputFrameJointId: '机架到输出轴副',
  groundLengthMm: '地杆两轴距 mm',
  inputLengthMm: '输入杆销距 mm',
  couplerLengthMm: '连杆销距 mm',
  outputLengthMm: '输出杆销距 mm',
  branch: '闭合交点分支',
  inputAngleRangeRad: '相对真实地杆的工作角域 rad',
  pitchDiameterMm: '节圆直径 mm',
  tipDiameterMm: '齿顶圆直径 mm',
  rootDiameterMm: '齿根圆直径 mm',
  baseDiameterMm: '基圆直径 mm',
  outerDiameterMm: '外径 mm',
  circularPitchMm: '齿距 mm',
  basePitchMm: '基齿距 mm',
  pitchToothThicknessMm: '节圆齿厚 mm',
  tipToothThicknessMm: '齿顶厚 mm',
  rootToothThicknessMm: '齿根厚 mm',
  rootSpaceWidthMm: '齿根切口宽 mm',
  rimLigamentMm: '外环材料桥 mm',
  lengthMm: '齿条长度 mm',
  pitchMm: '齿距 mm',
  rootSpaceMm: '齿根切口宽 mm',
  certifiedMaxChordErrorMm: '轮廓误差界 mm',
  thicknessMm: '实际板厚 mm',
  maximumLiftMm: '最大升程 mm',
  maximumLiftDerivativeMmPerRad: '升程斜率上界 mm/rad',
  maximumLiftAccelerationMmPerRad2: '升程曲率上界 mm/rad²',
  certifiedMaximumPressureAngleDeg: '压力角上界 °',
  minimumPitchCurvatureRadiusBoundMm: '曲率半径下界 mm',
  minimumOffsetRegularity: '轮廓偏置有效性下界',
  minimumConvexityNumeratorBoundMm2: '凸性证明下界 mm²',
  boreLigamentBoundMm: '轴孔材料桥下界 mm',
  maximumRadiusBoundMm: '轮廓半径上界 mm',
};
const enumLabels: Record<string, string> = {
  sun: '太阳轮',
  ring: '内齿圈',
  carrier: '轮架',
  positive: '正分支',
  negative: '负分支',
  free: '自由自转（尚未完整求解）',
  'ideal-no-slip': '理想无滑动（不代表物理摩擦通过）',
  unassigned: '草稿 · 尚未设计回程',
  gravity: '实际重力回程',
  'closed-track': '真实板件捕获槽回程',
  '1': '同向 +1',
  '-1': '反向 −1',
};
const tool = (kind: G2MechanicsKind, verb: string) =>
  G2_TOOLS.find((item) => item.name === `kap_${kind}_${verb}`)!;
const records = (project: Project, kind: G2MechanicsKind): Args[] =>
  (project.mechanics?.g2?.[G2_WORKBENCH_KINDS[kind].collection] ?? []) as Args[];
const currentRecord = (project: Project, kind: G2MechanicsKind, id?: string) =>
  id ? records(project, kind).find((record) => record.id === id) : undefined;
const jsonEqual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const setPath = (value: Args, path: string, next: unknown) => {
  const keys = path.split('.');
  let cursor: any = value;
  for (const key of keys.slice(0, -1)) {
    cursor = cursor[key] ??= {};
  }
  if (next === undefined) {
    delete cursor[keys.at(-1)!];
  } else {
    cursor[keys.at(-1)!] = next;
  }
};
const getPath = (value: any, path: string) => path.split('.').reduce((cursor, key) => cursor?.[key], value);
const pathLabel = (path: string) => {
  const fields = path.split('.');
  const last = fields.at(-1)!;
  if (/^\d+$/.test(last)) {
    const parent = fields.at(-2);
    return parent === 'inputAngleRangeRad'
      ? ['下限', '上限'][Number(last)]
      : (['X', 'Y', 'Z'][Number(last)] ?? last);
  }
  return labels[last] ?? path;
};

function referenceOptions(project: Project, key: string): { id: string; label: string }[] {
  const m = project.mechanics;
  const g = m?.g2;
  let list: { id: string; name: string }[] = [];
  if (key === 'stockId') {
    return [
      { id: '', label: `默认板材 · ${getStockManufacturing(project).materialThickness} mm` },
      ...(project.stocks ?? []).map((stock) => ({
        id: stock.id,
        label: `${stock.name} · ${stock.manufacturing.materialThickness} mm`,
      })),
    ];
  }
  if (key === 'materialId') {
    list = project.materials;
  } else if (key === 'moduleId') {
    list = project.modules;
  } else if (/PartIds?$/.test(key) || key === 'partId') {
    return project.parts.map((part) => ({
      id: part.id,
      label: `${part.code} · ${part.name} · ${part.thickness} mm`,
    }));
  } else if (/ShaftId$/.test(key) || key === 'shaftId') {
    list = m?.shafts ?? [];
  } else if (/JointId$/.test(key)) {
    list = m?.motionJoints ?? [];
  } else if (/BodyId$/.test(key) || key === 'bodyId') {
    list = m?.bodies ?? [];
  } else if (['gearId', 'pinionGearId', 'sunGearId'].includes(key)) {
    list = m?.gears ?? [];
  } else if (['internalGearId', 'ringGearId'].includes(key)) {
    list = g?.internalGears ?? [];
  } else if (key === 'rackId') {
    list = g?.racks ?? [];
  } else if (key === 'camId') {
    list = g?.cams ?? [];
  }
  return list.map((item) => ({ id: item.id, label: item.name }));
}
function schemaBase(schema: Args): { schema: Args; nullable: boolean } {
  const nullable = !!schema.anyOf?.some((item: Args) => item.type === 'null');
  return { schema: nullable ? schema.anyOf.find((item: Args) => item.type !== 'null') : schema, nullable };
}
function defaults(schema: Args, key = ''): any {
  if (schema.const !== undefined) {
    return schema.const;
  }
  const base = schemaBase(schema);
  schema = base.schema;
  if (base.nullable) {
    return null;
  }
  if (schema.oneOf) {
    return defaults(schema.oneOf[0], key);
  }
  if (schema.enum) {
    return schema.enum[0];
  }
  if (schema.type === 'object') {
    return Object.fromEntries(
      Object.entries(schema.properties)
        .filter(([field]) => field === 'type' || schema.required?.includes(field))
        .map(([field, child]) => [field, defaults(child as Args, field)]),
    );
  }
  if (schema.type === 'array') {
    if (schema.items?.type === 'number') {
      return key === 'gravityDirectionWorldUnit'
        ? [0, -1, 0]
        : key === 'inputAngleRangeRad'
          ? [0, 2 * Math.PI]
          : Array.from({ length: schema.minItems ?? 0 }, () => 0);
    }
    return Array.from({ length: schema.minItems ?? 0 }, () => defaults(schema.items));
  }
  if (schema.type === 'number' || schema.type === 'integer') {
    return schema.minimum ?? (schema.exclusiveMinimum !== undefined ? schema.exclusiveMinimum + 1 : 0);
  }
  return schema.type === 'boolean' ? false : '';
}
function editableProperties(kind: G2MechanicsKind, editing: boolean): Args {
  const schema = tool(kind, editing ? 'update' : 'create').inputSchema as Args;
  return editing
    ? schema.properties.changes.properties
    : Object.fromEntries(
        Object.entries(schema.properties).filter(
          ([key]) => !['projectId', 'expectedRevision', 'type'].includes(key),
        ),
      );
}
function baseFields(project: Project, kind: G2MechanicsKind, record?: Args): Args {
  const spec = G2_WORKBENCH_KINDS[kind];
  const properties = editableProperties(kind, !!record);
  const result: Args = {};
  if (record) {
    for (const key of Object.keys(properties)) {
      if (record[key] !== undefined) {
        result[key] = clone(record[key]);
      }
    }
  } else {
    for (const key of (tool(kind, 'create').inputSchema as Args).required) {
      if (properties[key]) {
        result[key] = defaults(properties[key], key);
      }
    }
    result.name = spec.label;
    if (spec.profile) {
      const stock = getStockManufacturing(project);
      const dimensions = {
        moduleMm: 2,
        pressureAngleDeg: 20,
        profileShift: 0,
        backlashMm: 0.12,
        minimumBridgeMm: Math.max(stock.minBridge, 1e-7),
        minimumFeatureMm: Math.max(stock.minFeature, 1e-7),
        chordToleranceMm: 0.01,
      };
      result.parameters =
        kind === 'internal_gear'
          ? { ...dimensions, teeth: 60, rimWidthMm: 6 }
          : kind === 'rack'
            ? { ...dimensions, teeth: 14, backingDepthMm: 8, mountingHoles: [] }
            : {
                baseRadiusMm: 40,
                liftMm: 5,
                rollerRadiusMm: 3,
                riseAngleDeg: 120,
                highDwellAngleDeg: 60,
                returnAngleDeg: 120,
                lowDwellAngleDeg: 60,
                boreDiameterMm: 12.4,
                maximumPressureAngleDeg: 30,
                minimumBridgeMm: dimensions.minimumBridgeMm,
                chordToleranceMm: 0.01,
              };
      result.stockId = null;
      result.position = [0, 0, 0];
      result.rotation = [0, 0, 0];
      if (kind === 'rack') {
        result.bodyId = null;
        result.prismaticJointId = null;
      } else {
        result.shaftId = null;
        result.fixedBodyId = null;
      }
    }
    if (kind === 'rack_mesh') {
      result.travelSign = 1;
    }
    if (kind === 'planetary') {
      result.carrierShaftId = null;
      result.carrierAxisJointId = null;
      result.inputMember = 'sun';
      result.fixedMember = 'ring';
    }
    if (kind === 'cam_follower') {
      result.rollerShaftId = null;
      result.rollerSpin = 'free';
      result.closure = { type: 'unassigned' };
    }
    if (kind === 'four_bar') {
      Object.assign(result, {
        groundLengthMm: 50,
        inputLengthMm: 10,
        couplerLengthMm: 40,
        outputLengthMm: 30,
        branch: 'positive',
        inputAngleRangeRad: [0, 2 * Math.PI],
      });
    }
  }
  if (record && spec.profile) {
    const part = project.parts.find((part) => part.id === record.partId)!;
    result.stockId = record.stockId;
    result.materialId = part.materialId;
    result.position = clone(part.position);
    result.rotation = clone(part.rotation);
  }
  return result;
}

/** One reviewable atomic Engine command. Geometry is regenerated only when a
 * profile/stock changed or the designer explicitly selected regeneration. */
export function buildG2WorkbenchCommand(
  project: Project,
  kind: G2MechanicsKind,
  draft: Args,
  id?: string,
  regenerate = false,
): { name: string; args: Args } {
  const source = currentRecord(project, kind, id);
  if (id && !source) {
    throw new Error('对象已被删除，请刷新并重新打开');
  }
  const inspect = (value: any, path = '') => {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new Error(`${pathLabel(path)}必须填写有限数值`);
    }
    if (value && typeof value === 'object') {
      Object.entries(value).forEach(([key, item]) => inspect(item, path ? `${path}.${key}` : key));
    }
  };
  inspect(draft);
  const values = clone(draft);
  const spec = G2_WORKBENCH_KINDS[kind];
  if (values.code === '') {
    delete values.code;
  }
  if (!source) {
    return { name: `kap_${kind}_create`, args: values };
  }
  const original = baseFields(project, kind, source);
  const changes: Args = {};
  for (const key of Object.keys(editableProperties(kind, true))) {
    if (values[key] !== undefined && !jsonEqual(values[key], original[key])) {
      changes[key] = clone(values[key]);
    }
  }
  return {
    name: `kap_${kind}_update`,
    args: { [spec.key]: source.id, changes, ...(spec.profile ? { regenerate } : {}) },
  };
}
function cutSVG(part: Part): string {
  if (!part.outline.length) {
    return '';
  }
  const bounds = part.outline.reduce(
    (box, [x, y]) => ({
      xmin: Math.min(box.xmin, x),
      ymin: Math.min(box.ymin, y),
      xmax: Math.max(box.xmax, x),
      ymax: Math.max(box.ymax, y),
    }),
    { xmin: Infinity, ymin: Infinity, xmax: -Infinity, ymax: -Infinity },
  );
  const pad = Math.max(bounds.xmax - bounds.xmin, bounds.ymax - bounds.ymin) * 0.06 + 1;
  const path = (ring: Vec2[]) =>
    ring.map(([x, y], index) => `${index ? 'L' : 'M'}${x},${y}`).join(' ') + ' Z';
  return [
    `<figure>`,
    `<svg role="img" aria-label="`,
    esc(part.name),
    `真实刀模" viewBox="${bounds.xmin - pad} ${-bounds.ymax - pad} ${bounds.xmax - bounds.xmin + 2 * pad} ${bounds.ymax - bounds.ymin + 2 * pad}"><g transform="scale(1,-1)">`,
    `<path d="${[part.outline, ...part.holes].map(path).join(' ')}" fill="#c8ad85" fill-rule="evenodd" stroke="#85cbe3" stroke-width=".5" vector-effect="non-scaling-stroke"/></g></svg>`,
    `<figcaption>${esc(part.code || part.name)} · ${part.thickness} mm</figcaption></figure>`,
  ].join('');
}
export function renderG2MechanicsPanel(project: Project | null, selection: string[] = []): string {
  if (!project) {
    return '<p class="mc-empty">新建或打开工程后编辑板件传动机构。</p>';
  }
  const groups = Object.entries(G2_WORKBENCH_KINDS) as [
    G2MechanicsKind,
    (typeof G2_WORKBENCH_KINDS)[G2MechanicsKind],
  ][];
  return [
    `<div class="mc-heading">`,
    `<strong>板件传动工作台</strong>`,
    `<span>设计草稿</span></div><p class="mc-note">参数刀模、板材与实际片件使用同一份几何。构造、运动范围和受载检查统一在“生产 → 检查 → 生产前完整检查”。</p>\n`,
    `    <div class="g2-new-actions">`,
    groups
      .filter(([, spec]) => spec.profile)
      .map(([kind, spec]) => `<button data-g2-action="new" data-g2-kind="${kind}">＋ ${spec.label}</button>`)
      .join(''),
    `</div>\n`,
    `    <details class="mc-details">`,
    `<summary>建立真实连接 / 运动机构</summary>`,
    `<div class="g2-new-actions">`,
    `${groups
      .filter(([, spec]) => !spec.profile)
      .map(([kind, spec]) => `<button data-g2-action="new" data-g2-kind="${kind}">${spec.label}</button>`)
      .join('')}`,
    `</div><p>先建立真实刚体、板轴与轴副，再选择它们的引用。分组或名称不会成为固定证据。</p></details>\n    `,
    selection.length
      ? `<p class="mc-selection-hint">选中 ${selection.length} 片真实板件，可在参数窗选择已有引用。</p>`
      : '',
    `\n    `,
    groups
      .map(([kind, spec]) => {
        const list = records(project, kind);
        return [
          `<section class="mc-section">`,
          `<div class="mc-section-heading">`,
          `<strong>${spec.label}</strong>`,
          `<span>${list.length}</span></div>`,
          `${
            list.length
              ? [
                  `<div class="mc-list">`,
                  list
                    .map((record) =>
                      [
                        `<article class="mc-item">`,
                        `<div class="mc-item-main">`,
                        `<strong>${esc(record.name)}</strong>`,
                        record.generation
                          ? `<span class="mc-badge ${record.generation.attachment === 'detached' ? 'detached' : ''}">${record.generation.attachment === 'detached' ? '已解除关联' : '参数关联'}</span>`
                          : '',
                        `</div>`,
                        `<small>`,
                        esc(
                          record.partId
                            ? (project.parts.find((part) => part.id === record.partId)?.code ?? record.partId)
                            : '引用已有真实板件与运动副',
                        ),
                        `</small>`,
                        `<div class="mc-item-actions">`,
                        `<button data-g2-action="edit" data-g2-kind="${kind}" data-g2-id="${esc(record.id)}">编辑</button>`,
                        `<button data-g2-action="focus" data-g2-kind="${kind}" data-g2-id="${esc(record.id)}">定位片件</button>`,
                        spec.profile
                          ? `<button data-g2-action="detach" data-g2-kind="${kind}" data-g2-id="${esc(record.id)}">解除参数关联</button>`
                          : '',
                        `<button data-g2-action="delete" data-g2-kind="${kind}" data-g2-id="${esc(record.id)}">删除关系</button></div></article>`,
                      ].join(''),
                    )
                    .join(''),
                  `</div>`,
                ].join('')
              : '<p class="mc-empty">尚未建立</p>'
          }`,
          `</section>`,
        ].join('');
      })
      .join(''),
    `<div class="mc-status" role="status"></div>`,
  ].join('');
}

export function openG2MechanicsWindow(
  options: G2MechanicsPanelOptions,
  kind: G2MechanicsKind,
  id?: string,
): G2MechanicsWindowController {
  const source = options.getProject();
  if (!source) {
    throw new Error('请先新建或打开工程');
  }
  const spec = G2_WORKBENCH_KINDS[kind];
  const record = currentRecord(source, kind, id);
  if (id && !record) {
    throw new Error('对象不存在，请刷新列表');
  }
  const properties = editableProperties(kind, !!record);
  const draft = baseFields(source, kind, record);
  const sourceId = source.id;
  const revision = source.revision;
  const title = (record ? '编辑' : '新建') + spec.label + (record ? ' · ' + record.name : '');
  const note =
    kind === 'four_bar'
      ? '分支为 cross(D−B,C−B) 的正负；工作角相对实际地杆，须另外证明每个中间位置的闭合。'
      : kind === 'cam_follower'
        ? '滚轮采用实际板片与销孔；自由自转尚未完整求解。重力回程和捕获槽须另行证明完整闭合。'
        : '板件轴、孔座及胶接需要真实构造，保存参数不会自动制造支撑或固定关系。';
  const panel = inspectorDialog({
    className: 'mechanics-dialog g2-mechanics-dialog',
    closeSelector: '[data-g2-close]',
    onOpenChange: options.onDialogStateChange,
    onDispose() {
      generation++;
      if (timer) {
        clearTimeout(timer);
      }
      renderer?.dispose();
    },
    html: [
      dialogHeader(title, '关闭板件传动窗口', 'data-g2-close', 'strong'),
      '<div class="mc-dialog-body"><form novalidate><div class="g2-dialog-columns">',
      '<div><div class="g2-fields"></div>',
      record && spec.profile
        ? '<label class="g2-regenerate"><input type="checkbox" name="regenerate">明确再生并覆盖手改刀模 / 修复参数摘要</label>'
        : '',
      `<p class="mc-note">${note}</p></div>`,
      '<div class="mc-preview-column">',
      '<span class="mc-preview-label">2D · 材料外廓 / 真实孔槽</span>',
      '<div class="g2-cut-preview"></div>',
      '<span class="mc-preview-label">3D · 板厚与实体放置</span>',
      '<div class="g2-3d-preview"></div><div class="g2-readouts"></div></div></div>',
      '<div class="mc-status" role="status"></div>',
      '<footer class="mc-dialog-footer"><p class="mc-note">草稿预览未写入工程。运行与生产须另行检查。</p>',
      '<button type="button" data-g2-close>取消</button>',
      `<button type="submit" class="primary" disabled>${record ? '应用修改' : '创建真实定义'}</button>`,
      '</footer></form></div>',
    ].join(''),
  });
  const { element, signal, isOpen, close: cleanup } = panel;
  element.dataset.g2Dialog = kind;
  const form = element.querySelector<HTMLFormElement>('form')!;
  const fields = element.querySelector<HTMLElement>('.g2-fields')!;
  const status = element.querySelector<HTMLElement>('.mc-status')!;
  const apply = element.querySelector<HTMLButtonElement>('[type=submit]')!;
  let busy = false;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let renderer: ReturnType<typeof createMechanicsGeometryPreview> | undefined;
  let previewValid = false;
  let latestPreviewParts: Part[] = [];
  let showSaved = false;
  const report = (error: unknown) => {
    status.textContent = error instanceof Error ? error.message : String(error);
    status.classList.add('is-error');
    options.onError?.(error);
  };
  const checkSource = () => {
    const project = options.getProject();
    if (!project || project.id !== sourceId) {
      throw new Error('工程已切换，请重新打开此参数窗口');
    }
    return project;
  };
  const drawParts = () => {
    const actual = record?.partId ? checkSource().parts.find((part) => part.id === record.partId) : undefined;
    const visible = showSaved && actual ? [actual] : latestPreviewParts;
    element.querySelector('.g2-cut-preview')!.innerHTML = visible.map(cutSVG).join('');
    const host = element.querySelector<HTMLElement>('.g2-3d-preview')!;
    if (!renderer) {
      try {
        renderer = createMechanicsGeometryPreview(host);
      } catch {
        host.textContent = '此设备暂不可显示3D，真实二维刀模仍可查看。';
      }
    }
    renderer?.update(visible);
    element
      .querySelectorAll<HTMLButtonElement>('[data-g2-preview-view]')
      .forEach((button) =>
        button.setAttribute('aria-pressed', String((button.dataset.g2PreviewView === 'saved') === showSaved)),
      );
  };
  if (record && spec.profile) {
    const views = document.createElement('div');
    views.className = 'g2-preview-actions';
    views.innerHTML =
      '<button type="button" data-g2-preview-view="draft" aria-pressed="true">参数草稿</button><button type="button" data-g2-preview-view="saved" aria-pressed="false">已保存真实刀模</button>';
    element.querySelector('.mc-preview-column')!.prepend(views);
    views.addEventListener(
      'click',
      (event) => {
        const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-g2-preview-view]');
        if (!button) {
          return;
        }
        showSaved = button.dataset.g2PreviewView === 'saved';
        try {
          drawParts();
        } catch (error) {
          report(error);
        }
      },
      { signal },
    );
  }
  const renderField = (key: string, rawSchema: Args, value: any, required: boolean): string => {
    const title = pathLabel(key);
    const field = key.split('.').at(-1)!;
    const base = schemaBase(rawSchema);
    const schema = base.schema;
    if (schema.const !== undefined) {
      return schema.type === 'number' || typeof schema.const === 'number'
        ? `<label class="mc-field"><span>${title}</span><input value="${esc(schema.const)}" disabled></label>`
        : '';
    }
    if (schema.oneOf) {
      const type = value?.type ?? schema.oneOf[0].properties.type.const;
      const branch =
        schema.oneOf.find((item: Args) => item.properties.type.const === type) ?? schema.oneOf[0];
      return [
        `<fieldset class="g2-nested">`,
        `<legend>${title}</legend>`,
        `<label class="mc-field">`,
        `<span>闭合方式</span>`,
        `<select data-g2-variant="${key}" name="${key}.type">`,
        schema.oneOf
          .map((item: Args) =>
            [
              `<option value="${item.properties.type.const}" ${item.properties.type.const === type ? 'selected' : ''}>${enumLabels[item.properties.type.const] ?? item.properties.type.const}`,
              `</option>`,
            ].join(''),
          )
          .join(''),
        `</select></label>`,
        Object.entries(branch.properties)
          .filter(([name]) => name !== 'type')
          .map(([name, child]) =>
            renderField(`${key}.${name}`, child as Args, value?.[name], branch.required?.includes(name)),
          )
          .join(''),
        `</fieldset>`,
      ].join('');
    }
    if (schema.type === 'object') {
      return [
        `<fieldset class="g2-nested">`,
        `<legend>${title}</legend>`,
        `<div class="mc-fields">`,
        Object.entries(schema.properties)
          .map(([name, child]) =>
            renderField(`${key}.${name}`, child as Args, value?.[name], schema.required?.includes(name)),
          )
          .join(''),
        `</div></fieldset>`,
      ].join('');
    }
    if (schema.type === 'array') {
      if (schema.items.type === 'string') {
        const choices = referenceOptions(source, field);
        return [
          `<fieldset class="g2-nested">`,
          `<legend>${title}${required ? ' *' : ''}</legend>`,
          `<div class="g2-reference-checks">`,
          choices
            .map(
              (item) =>
                `<label><input type="checkbox" data-g2-ids="${key}" value="${esc(item.id)}" ${(value ?? []).includes(item.id) ? 'checked' : ''}>${esc(item.label)}</label>`,
            )
            .join('') || '<span class="mc-note">工程中尚无相应真实片件</span>',
          `</div></fieldset>`,
        ].join('');
      }
      if (schema.items.type === 'number') {
        return [
          `<fieldset class="g2-vector">`,
          `<legend>${title}</legend>`,
          Array.from({ length: schema.minItems }, (_, index) =>
            renderField(`${key}.${index}`, { ...schema.items }, value?.[index] ?? 0, true).replace(
              `<span>${key}.${index}</span>`,
              `<span>${schema.minItems === 3 ? ['X', 'Y', 'Z'][index] : ['下限 / X', '上限 / Y'][index]}</span>`,
            ),
          ).join(''),
          `</fieldset>`,
        ].join('');
      }
      return [
        `<fieldset class="g2-nested">`,
        `<legend>${title}</legend>`,
        (value ?? [])
          .map((item: any, index: number) =>
            [
              `<div class="g2-array-row">`,
              `<div class="mc-fields">`,
              `${Object.entries(schema.items.properties)
                .map(([name, child]) =>
                  renderField(
                    `${key}.${index}.${name}`,
                    child as Args,
                    item?.[name],
                    schema.items.required?.includes(name),
                  ),
                )
                .join('')}`,
              `</div>`,
              `<button type="button" data-g2-remove="${key}" data-g2-index="${index}">移除此行</button></div>`,
            ].join(''),
          )
          .join(''),
        `<button type="button" data-g2-add="${key}">＋ 添加${title}</button></fieldset>`,
      ].join('');
    }
    const path = `name="${esc(key)}" data-g2-path="${esc(key)}"`;
    if (schema.enum) {
      const selected = String(value ?? schema.enum[0]);
      const items = schema.enum.map((id: unknown) =>
        option(id, enumLabels[String(id)] ?? id, selected === String(id)),
      );
      const control = `<select ${path} data-g2-type="${typeof schema.enum[0]}">${items.join('')}</select>`;
      return fieldLabel(title, control, 'mc-field');
    }
    const label = title + (required ? ' *' : '');
    if (schema.type === 'string' && (/Id$/.test(field) || field === 'materialId')) {
      const selected = value ?? '';
      const choices = referenceOptions(source, field).map((item) =>
        option(item.id, item.label, item.id === selected),
      );
      if (field !== 'stockId') {
        choices.unshift(option('', base.nullable ? '草稿 · 暂不绑定' : '请选择已有真实对象', false));
      }
      const control = `<select ${path} data-g2-type="${base.nullable ? 'nullable' : 'string'}">${choices.join('')}</select>`;
      return fieldLabel(label, control, 'mc-field wide');
    }
    const numeric = schema.type === 'number' || schema.type === 'integer';
    const inputType = numeric ? 'number' : schema.type === 'boolean' ? 'checkbox' : 'text';
    const attrs = [
      path,
      `data-g2-type="${numeric ? 'number' : schema.type}"`,
      `data-g2-optional="${!required}"`,
      `type="${inputType}"`,
      schema.type === 'boolean' ? (value ? 'checked' : '') : `value="${esc(value)}"`,
      numeric ? `step="${schema.type === 'integer' ? 1 : 'any'}"` : '',
    ];
    return fieldLabel(
      label,
      `<input ${attrs.join(' ')}>`,
      schema.type === 'string' ? 'mc-field wide' : 'mc-field',
    );
  };
  const fieldSchema = (path: string): Args => {
    let schema: Args = { type: 'object', properties };
    const keys = path.split('.');
    for (const key of keys) {
      schema = schemaBase(schema).schema;
      if (schema.oneOf) {
        const current = getPath(draft, keys.slice(0, keys.indexOf(key)).join('.'));
        schema =
          schema.oneOf.find((item: Args) => item.properties.type.const === current?.type) ?? schema.oneOf[0];
      }
      schema = schema.type === 'array' ? schema.items : schema.properties[key];
    }
    return schema;
  };
  const renderFields = () => {
    fields.innerHTML = Object.entries(properties)
      .filter(([key]) => key !== 'type')
      .map(([key, schema]) =>
        renderField(
          key,
          schema as Args,
          draft[key],
          (tool(kind, 'create').inputSchema as Args).required.includes(key),
        ),
      )
      .join('');
  };
  const updateApply = () => {
    if (!isOpen()) {
      return;
    }
    let modified = true;
    if (record) {
      try {
        const command = buildG2WorkbenchCommand(
          checkSource(),
          kind,
          draft,
          id,
          element.querySelector<HTMLInputElement>('[name=regenerate]')?.checked,
        );
        modified = Object.keys(command.args.changes).length > 0 || command.args.regenerate === true;
      } catch {
        modified = false;
      }
    }
    apply.disabled = busy || !previewValid || !modified;
  };
  const runPreview = async () => {
    const token = ++generation;
    previewValid = false;
    updateApply();
    try {
      const p = checkSource();
      const snapshot = clone(draft);
      const command = buildG2WorkbenchCommand(
        p,
        kind,
        snapshot,
        id,
        element.querySelector<HTMLInputElement>('[name=regenerate]')?.checked,
      );
      validateToolArguments(command.name, {
        ...command.args,
        projectId: sourceId,
        expectedRevision: revision,
      });
      let parts: Part[];
      let diagnostics: any[] = [];
      let metrics: Args = {};
      if (spec.profile) {
        const preview = await options.execute(`kap_${kind}_preview`, {
          projectId: sourceId,
          parameters: snapshot.parameters,
          stockId: snapshot.stockId ?? null,
          includeGeometry: true,
        });
        parts = [
          {
            id: 'g2-dialog-preview',
            name: `${spec.label}草稿刀模`,
            code: '草稿预览',
            outline: preview.outline,
            holes: preview.holes,
            thickness: preview.thicknessMm,
            stockId: snapshot.stockId ?? null,
            position: snapshot.position ?? [0, 0, 0],
            rotation: snapshot.rotation ?? [0, 0, 0],
            materialId: source.materials[0].id,
            moduleId: null,
            visible: true,
            locked: false,
            notes: '',
          },
        ];
        diagnostics = preview.diagnostics;
        metrics = { ...preview.metrics, thicknessMm: preview.thicknessMm };
      } else {
        const preview = previewG2RelationDraft(
          p,
          kind as Exclude<G2MechanicsKind, 'internal_gear' | 'rack' | 'cam'>,
          { ...snapshot, includeGeometry: true },
          id,
        );
        parts = preview.parts;
        diagnostics = preview.diagnostics;
      }
      if (!isOpen() || token !== generation) {
        return;
      }
      latestPreviewParts = parts;
      drawParts();
      element.querySelector('.g2-readouts')!.innerHTML = [
        `<span>片件预览 <strong>${parts.length}</strong></span>`,
        Object.entries(metrics)
          .filter(([, value]) => typeof value === 'number')
          .slice(0, 8)
          .map(([key, value]) =>
            [
              `<span>`,
              esc(
                labels[key] ??
                  (
                    {
                      pitchDiameterMm: '节圆直径 mm',
                      outerDiameterMm: '外径 mm',
                      lengthMm: '齿条长度 mm',
                      certifiedMaxChordErrorMm: '已证明轮廓误差 mm',
                      thicknessMm: '实际板厚 mm',
                      maximumLiftMm: '最大升程 mm',
                    } as Args
                  )[key] ??
                  key,
              ),
              ` <strong>${Number(value).toFixed(3)}</strong></span>`,
            ].join(''),
          )
          .join(''),
        diagnostics
          .slice(0, 8)
          .map(
            (item) =>
              `<p class="g2-diagnostic ${item.severity === 'error' ? 'is-error' : ''}">${esc(item.message)}</p>`,
          )
          .join(''),
      ].join('');
      previewValid = !diagnostics.some((item) => item.severity === 'error');
      status.textContent = previewValid
        ? '草稿预览已更新 · 工程与历史未修改'
        : '引用尚未有效，请修正后再应用';
      status.classList.toggle('is-error', !previewValid);
      updateApply();
    } catch (error) {
      if (isOpen() && token === generation) {
        previewValid = false;
        report(error);
        updateApply();
      }
    }
  };
  const schedule = () => {
    generation++;
    previewValid = false;
    updateApply();
    if (timer) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = undefined;
      void runPreview();
    }, 140);
  };
  form.addEventListener(
    'input',
    (event) => {
      const target = event.target as HTMLInputElement | HTMLSelectElement;
      if (target.dataset.g2Path) {
        const path = target.dataset.g2Path;
        const type = target.dataset.g2Type;
        let value: any =
          type === 'number'
            ? target.value.trim()
              ? Number(target.value)
              : target.dataset.g2Optional === 'true'
                ? undefined
                : NaN
            : type === 'boolean'
              ? (target as HTMLInputElement).checked
              : type === 'nullable'
                ? target.value || null
                : target.value;
        if (path === 'stockId' && value === '') {
          value = null;
        }
        setPath(draft, path, value);
        if (spec.profile && kind !== 'rack') {
          if (path === 'shaftId' && value) {
            draft.fixedBodyId = null;
            renderFields();
          } else if (path === 'fixedBodyId' && value) {
            draft.shaftId = null;
            renderFields();
          }
        }
      } else if (target.dataset.g2Ids) {
        const path = target.dataset.g2Ids;
        const values = new Set<string>(getPath(draft, path) ?? []);
        if ((target as HTMLInputElement).checked) {
          values.add(target.value);
        } else {
          values.delete(target.value);
        }
        setPath(draft, path, [...values]);
      }
      schedule();
    },
    { signal },
  );
  form.addEventListener(
    'change',
    (event) => {
      const target = event.target as HTMLSelectElement;
      if (target.dataset.g2Variant) {
        const path = target.dataset.g2Variant;
        const schema = fieldSchema(path);
        const branch = schema.oneOf.find((item: Args) => item.properties.type.const === target.value);
        setPath(draft, path, defaults(branch));
        renderFields();
        schedule();
      }
    },
    { signal },
  );
  fields.addEventListener(
    'click',
    (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!button) {
        return;
      }
      if (button.dataset.g2Add) {
        const path = button.dataset.g2Add;
        const schema = fieldSchema(path);
        const array = getPath(draft, path) ?? [];
        const item = defaults(schema.items);
        if (path === 'parameters.mountingHoles') {
          item.center = [0, -1.25 * draft.parameters.moduleMm - draft.parameters.backingDepthMm / 2];
          item.diameterMm = 2;
        }
        array.push(item);
        setPath(draft, path, array);
        renderFields();
        schedule();
      } else if (button.dataset.g2Remove) {
        getPath(draft, button.dataset.g2Remove).splice(Number(button.dataset.g2Index), 1);
        renderFields();
        schedule();
      }
    },
    { signal },
  );
  form.addEventListener(
    'submit',
    (event) => {
      event.preventDefault();
      if (apply.disabled || busy) {
        return;
      }
      busy = true;
      updateApply();
      void (async () => {
        checkSource();
        const command = buildG2WorkbenchCommand(
          source,
          kind,
          draft,
          id,
          element.querySelector<HTMLInputElement>('[name=regenerate]')?.checked,
        );
        await options.execute(command.name, {
          ...command.args,
          projectId: sourceId,
          expectedRevision: revision,
        });
        if (isOpen()) {
          cleanup();
          options.onSaved?.();
        }
      })()
        .catch((error) => {
          if (isOpen()) {
            report(error);
          }
        })
        .finally(() => {
          busy = false;
          updateApply();
        });
    },
    { signal },
  );
  renderFields();
  panel.show();
  void runPreview();
  return { isOpen, close: cleanup };
}

export function mountG2MechanicsPanel(
  container: HTMLElement,
  options: G2MechanicsPanelOptions,
): G2MechanicsPanelController {
  const abort = new AbortController();
  let disposed = false;
  let window: G2MechanicsWindowController | undefined;
  container.classList.add('mechanics-panel', 'g2-mechanics-panel');
  container.dataset.g2MechanicsPanel = 'true';
  const error = (value: unknown) => {
    const status = container.querySelector<HTMLElement>('.mc-status');
    if (status) {
      status.textContent = value instanceof Error ? value.message : String(value);
      status.classList.add('is-error');
    }
    options.onError?.(value);
  };
  const refresh = () => {
    if (!disposed) {
      container.innerHTML = renderG2MechanicsPanel(options.getProject(), options.getSelection());
    }
  };
  const open = (kind: G2MechanicsKind, id?: string) => {
    window?.close();
    try {
      window = openG2MechanicsWindow(
        {
          ...options,
          onSaved: () => {
            refresh();
            options.onSaved?.();
          },
        },
        kind,
        id,
      );
    } catch (value) {
      error(value);
    }
  };
  const deleteDialog = (project: Project, kind: G2MechanicsKind, id: string) => {
    window?.close();
    const spec = G2_WORKBENCH_KINDS[kind];
    const record = currentRecord(project, kind, id)!;
    const references = g2References(project, id)
      .map((ref) => `<li>${esc(ref.collection)} · ${esc(ref.id)}</li>`)
      .join('');
    const panel = inspectorDialog({
      className: 'mechanics-dialog g2-delete-dialog',
      mode: 'message',
      onOpenChange: options.onDialogStateChange,
      html: [
        dialogHeader('删除' + record.name, '关闭', 'data-close', 'strong'),
        '<div class="mc-dialog-body"><p class="mc-note">删除关系默认保留全部实际板件。请核对依赖后应用。</p>',
        '<ul>',
        references || '<li>没有G2逻辑依赖</li>',
        '</ul>',
        '<label class="g2-regenerate"><input type="checkbox" name="cascade">同时清理逻辑依赖 / 机构成员引用</label>',
        spec.profile
          ? '<label class="g2-regenerate"><input type="checkbox" name="deleteParts">同时删除对应实际板件</label>'
          : '',
        '<div class="mc-status" role="status"></div>',
        '<footer class="mc-dialog-footer"><button data-close>取消</button>',
        '<button data-confirm>应用删除</button></footer></div>',
      ].join(''),
    });
    const { element: dialog, close } = panel;
    window = panel;
    dialog.querySelector('[data-confirm]')!.addEventListener('click', () => {
      const button = dialog.querySelector<HTMLButtonElement>('[data-confirm]')!;
      button.disabled = true;
      void (async () => {
        if (options.getProject()?.id !== project.id) {
          throw new Error('工程已切换，请重新打开删除窗口');
        }
        await options.execute(`kap_${kind}_delete`, {
          projectId: project.id,
          expectedRevision: project.revision,
          [spec.key]: id,
          cascade: dialog.querySelector<HTMLInputElement>('[name=cascade]')!.checked,
          ...(spec.profile
            ? { deleteParts: dialog.querySelector<HTMLInputElement>('[name=deleteParts]')!.checked }
            : {}),
        });
        close();
        refresh();
      })().catch((value) => {
        dialog.querySelector('.mc-status')!.textContent =
          value instanceof Error ? value.message : String(value);
        button.disabled = false;
        options.onError?.(value);
      });
    });
    panel.show();
  };
  container.addEventListener(
    'click',
    (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-g2-action]');
      if (!button) {
        return;
      }
      const kind = button.dataset.g2Kind as G2MechanicsKind;
      const id = button.dataset.g2Id;
      const project = options.getProject();
      if (!project) {
        return;
      }
      if (button.dataset.g2Action === 'new' || button.dataset.g2Action === 'edit') {
        open(kind, id);
      } else if (button.dataset.g2Action === 'focus') {
        const record = currentRecord(project, kind, id);
        if (record) {
          options.onFocus?.(g2ReferencedPartIds(project, record));
        }
      } else if (button.dataset.g2Action === 'delete' && id) {
        deleteDialog(project, kind, id);
      } else if (button.dataset.g2Action === 'detach' && id) {
        button.disabled = true;
        void options
          .execute(`kap_${kind}_detach`, {
            projectId: project.id,
            expectedRevision: project.revision,
            [G2_WORKBENCH_KINDS[kind].key]: id,
          })
          .then(refresh)
          .catch(error)
          .finally(() => {
            button.disabled = false;
          });
      }
    },
    { signal: abort.signal },
  );
  refresh();
  return {
    refresh,
    open,
    hasOpenDialog: () => window?.isOpen() ?? false,
    cancelPendingDialog: () => window?.close(),
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      window?.close();
      abort.abort();
      container.replaceChildren();
      container.classList.remove('mechanics-panel', 'g2-mechanics-panel');
      delete container.dataset.g2MechanicsPanel;
    },
  };
}
