import { EditorError, type Joint, type Part, type Vec2, type Vec3 } from '../core/types';
import { localToWorld, normalizeProfile, rectangle } from '../core/geometry';

export interface BoardComponentContext {
  /** Stable namespace: regeneration must preserve the identity of existing layers. */
  prefix: string;
  materialId: string;
  /** null is the existing project's explicit default production stock. */
  stockId: string | null;
  thicknessMm: number;
  center: Vec3;
  rotation?: Vec3;
  moduleId?: string | null;
  chordToleranceMm?: number;
}
export interface BoardComponent {
  parts: Part[];
  glueJoints: Joint[];
  generatorVersion: 'board-components/1';
}

function positive(value: number, label: string) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new EditorError('INVALID_BOARD_COMPONENT', `${label}必须为正数`);
  }
}
function contextCheck(context: BoardComponentContext) {
  positive(context.thicknessMm, '板厚');
  if (
    !context.prefix ||
    !context.materialId ||
    (context.stockId !== null && (typeof context.stockId !== 'string' || !context.stockId))
  ) {
    throw new EditorError('INVALID_BOARD_COMPONENT', '板件必须有稳定 ID、外观和生产板材');
  }
  if (![...context.center, ...(context.rotation ?? [0, 0, 0])].every(Number.isFinite)) {
    throw new EditorError('INVALID_BOARD_COMPONENT', '板件坐标必须为有限数值');
  }
}

/** Cut polygon, not a graphics cylinder. Sagitta is bounded by the requested millimetres. */
export function circularCutProfile(radiusMm: number, chordToleranceMm = 0.01): Vec2[] {
  positive(radiusMm, '圆半径');
  positive(chordToleranceMm, '轮廓误差');
  const step = 2 * Math.acos(1 - Math.min(chordToleranceMm / radiusMm, 0.5));
  const count = Math.max(16, Math.ceil((2 * Math.PI) / step));
  // A resource guard on one pathological recipe, not a limit on project part counts.
  if (count > 100000) {
    throw new EditorError('INVALID_BOARD_COMPONENT', '圆轮廓误差过小，请使用可制造的毫米精度');
  }
  return Array.from({ length: count }, (_, i) => [
    radiusMm * Math.cos((i * 2 * Math.PI) / count),
    radiusMm * Math.sin((i * 2 * Math.PI) / count),
  ]);
}

function board(
  context: BoardComponentContext,
  suffix: string,
  name: string,
  outline: Vec2[],
  holes: Vec2[][],
  offset: Vec3,
  rotation = context.rotation ?? ([0, 0, 0] as Vec3),
): Part {
  const profile = normalizeProfile({ outline, holes });
  return {
    id: `${context.prefix}-${suffix}`,
    code: `${context.prefix}-${suffix}`,
    name,
    ...profile,
    thickness: context.thicknessMm,
    position: localToWorld({ position: context.center, rotation: context.rotation ?? [0, 0, 0] }, offset),
    rotation: [...rotation],
    materialId: context.materialId,
    stockId: context.stockId,
    moduleId: context.moduleId ?? null,
    visible: true,
    locked: false,
    notes: '由二维轮廓切割的真实板件；尺寸单位 mm。',
  };
}

function faceGlue(context: BoardComponentContext, a: Part, b: Part, atZSide: 1 | -1): Joint {
  return {
    id: `${context.prefix}-glue-${a.id}-${b.id}`,
    name: `${a.code} 与 ${b.code} 面胶接`,
    type: 'glue',
    partA: a.id,
    partB: b.id,
    anchorA: [0, 0, (atZSide * context.thicknessMm) / 2],
    anchorB: [0, 0, (-atZSide * context.thicknessMm) / 2],
    clearance: 0,
    notes: '明确面胶接成一个转子；不胶接轴承孔座，不推断胶水强度。',
  };
}

export interface LaminatedShaftParameters {
  diameterMm: number;
  /** Exact count of stock layers; no thick synthetic shaft is added to the BOM. */
  layerCount: number;
  collarDiameterMm: number;
}
export interface LaminatedShaft extends BoardComponent {
  shaftPartIds: string[];
  collarPartIds: [string, string];
  axis: { center: Vec3; direction: Vec3 };
  metrics: {
    shaftDiameterMm: number;
    shaftLengthMm: number;
    collarInnerZMm: [number, number];
    collarOuterZMm: [number, number];
  };
}

/** Glue-aligned circular layers and two end collars, all the same production stock. */
export function generateLaminatedShaft(
  context: BoardComponentContext,
  parameters: LaminatedShaftParameters,
): LaminatedShaft {
  contextCheck(context);
  positive(parameters.diameterMm, '轴径');
  positive(parameters.collarDiameterMm, '挡圈外径');
  if (
    !Number.isSafeInteger(parameters.layerCount) ||
    parameters.layerCount < 1 ||
    parameters.layerCount > 10000
  ) {
    throw new EditorError('INVALID_BOARD_COMPONENT', '叠片轴层数必须是 1–10000 的整数');
  }
  if (parameters.collarDiameterMm <= parameters.diameterMm) {
    throw new EditorError('INVALID_BOARD_COMPONENT', '挡圈必须比轴径大');
  }
  const tolerance = context.chordToleranceMm ?? 0.01;
  const t = context.thicknessMm;
  const length = t * parameters.layerCount;
  const parts = Array.from({ length: parameters.layerCount }, (_, i) =>
    board(
      context,
      `shaft-${String(i + 1).padStart(3, '0')}`,
      `叠片轴第 ${i + 1} 层`,
      circularCutProfile(parameters.diameterMm / 2, tolerance),
      [],
      [0, 0, (i + 0.5) * t - length / 2],
    ),
  );
  const glueJoints = parts.slice(1).map((part, i) => faceGlue(context, parts[i], part, 1));
  const shaftPartIds = parts.map((part) => part.id);
  const left = board(
    context,
    'collar-left',
    '左端板件挡圈',
    circularCutProfile(parameters.collarDiameterMm / 2, tolerance),
    [],
    [0, 0, -length / 2 - t / 2],
  );
  const right = board(
    context,
    'collar-right',
    '右端板件挡圈',
    circularCutProfile(parameters.collarDiameterMm / 2, tolerance),
    [],
    [0, 0, length / 2 + t / 2],
  );
  glueJoints.push(faceGlue(context, parts[0], left, -1), faceGlue(context, parts.at(-1)!, right, 1));
  parts.push(left, right);
  const axisEnd = localToWorld(
    { position: context.center, rotation: context.rotation ?? [0, 0, 0] },
    [0, 0, 1],
  );
  return {
    parts,
    glueJoints,
    generatorVersion: 'board-components/1',
    shaftPartIds,
    collarPartIds: [left.id, right.id],
    axis: {
      center: [...context.center],
      direction: axisEnd.map((value, i) => value - context.center[i]) as Vec3,
    },
    metrics: {
      shaftDiameterMm: parameters.diameterMm,
      shaftLengthMm: length,
      collarInnerZMm: [-length / 2, length / 2],
      collarOuterZMm: [-length / 2 - t, length / 2 + t],
    },
  };
}

export interface BearingFrameParameters {
  shaftDiameterMm: number;
  radialClearanceMm: number;
  shaftLengthMm: number;
  axialClearanceMm: number;
  supportWidthMm: number;
  supportHeightMm: number;
  baseWidthMm: number;
  baseDepthMm: number;
}
export interface BearingFrame extends BoardComponent {
  basePartId: string;
  supportPartIds: [string, string];
  metrics: {
    holeDiameterMm: number;
    radialClearanceMm: number;
    axialClearanceMm: number;
    supportCentersZMm: [number, number];
  };
}

/** XY bearing-hole boards glued onto an XZ base; shaft axis is world Z for this recipe. */
export function generateBearingFrame(
  context: BoardComponentContext,
  parameters: BearingFrameParameters,
): BearingFrame {
  contextCheck(context);
  if ((context.rotation ?? [0, 0, 0]).some((value) => value !== 0)) {
    throw new EditorError('INVALID_BOARD_COMPONENT', '孔座模板暂以世界 Z 为轴；请在生成后整体旋转组件');
  }
  for (const [key, value] of Object.entries(parameters)) {
    if (key === 'radialClearanceMm' || key === 'axialClearanceMm') {
      if (!Number.isFinite(value) || value < 0) {
        throw new EditorError('INVALID_BOARD_COMPONENT', `${key}不能为负数`);
      }
    } else {
      positive(value, key);
    }
  }
  const t = context.thicknessMm;
  const supportZ = parameters.shaftLengthMm / 2 - parameters.axialClearanceMm - t / 2;
  if (supportZ <= t / 2 || parameters.baseDepthMm < 2 * supportZ + t) {
    throw new EditorError('INVALID_BOARD_COMPONENT', '轴长、孔座或底座深度不足');
  }
  const radius = parameters.shaftDiameterMm / 2 + parameters.radialClearanceMm;
  if (
    parameters.supportWidthMm <= 2 * radius + 2 * t ||
    parameters.supportHeightMm <= 2 * radius + 2 * t ||
    parameters.baseWidthMm < parameters.supportWidthMm
  ) {
    throw new EditorError('INVALID_BOARD_COMPONENT', '孔座周围必须保留真实板材桥接宽度');
  }
  const baseY = -parameters.supportHeightMm / 2 - t / 2;
  const base = board(
    context,
    'base',
    '板件轴承底座',
    rectangle(
      -parameters.baseWidthMm / 2,
      -parameters.baseDepthMm / 2,
      parameters.baseWidthMm,
      parameters.baseDepthMm,
    ),
    [],
    [0, baseY, 0],
    [-90, 0, 0],
  );
  const supports = ([-supportZ, supportZ] as const).map((z, i) =>
    board(
      context,
      `bearing-${i + 1}`,
      `${i ? '后' : '前'}轴承孔座`,
      rectangle(
        -parameters.supportWidthMm / 2,
        -parameters.supportHeightMm / 2,
        parameters.supportWidthMm,
        parameters.supportHeightMm,
      ),
      [circularCutProfile(radius, context.chordToleranceMm ?? 0.01)],
      [0, 0, z],
    ),
  );
  const glueJoints: Joint[] = supports.map((part) => ({
    id: `${context.prefix}-glue-base-${part.id}`,
    name: '孔座底边胶接底座',
    type: 'glue',
    partA: base.id,
    partB: part.id,
    anchorA: [0, -(part.position[2] - context.center[2]), t / 2],
    anchorB: [0, -parameters.supportHeightMm / 2, 0],
    clearance: 0,
    notes: '仅固定机架。孔座与转轴之间保留转动自由度。',
  }));
  return {
    parts: [base, ...supports],
    glueJoints,
    generatorVersion: 'board-components/1',
    basePartId: base.id,
    supportPartIds: [supports[0].id, supports[1].id],
    metrics: {
      holeDiameterMm: 2 * radius,
      radialClearanceMm: parameters.radialClearanceMm,
      axialClearanceMm: parameters.axialClearanceMm,
      supportCentersZMm: [-supportZ, supportZ],
    },
  };
}
