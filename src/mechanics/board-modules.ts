import * as THREE from 'three';
import { EditorError, type Joint, type Part, type Vec2, type Vec3 } from '../core/types';
import { localToWorld, normalizeProfile, partQuaternion, rectangle, worldToLocal } from '../core/geometry';
import {
  circularCutProfile,
  generateBearingFrame,
  generateLaminatedShaft,
  type BoardComponentContext,
} from './board-components';

export interface BoardModuleContext extends Omit<BoardComponentContext, 'stockId'> {
  stockId: string | null;
  /** Manufacturing bridge requirement; affects rejection, never kerf offsets. */
  minimumBridgeMm?: number;
}
interface StockRecipe {
  stockId: string | null;
  chordToleranceMm: number;
}
export type BoardModuleRecipe =
  | (StockRecipe & { type: 'shaft-stack'; diameterMm: number; discCount: number; collarDiameterMm: number })
  | (StockRecipe & {
      type: 'bearing-support';
      widthMm: number;
      heightMm: number;
      boreDiameterMm: number;
      shaftLengthMm: number;
      radialClearanceMm: number;
      axialClearanceMm: number;
      baseWidthMm: number;
      baseDepthMm: number;
    })
  | (StockRecipe & {
      type: 'ring';
      purpose: 'hub' | 'washer' | 'collar';
      outerDiameterMm: number;
      boreDiameterMm: number;
      discCount: number;
    })
  | (StockRecipe & {
      type: 'square-pin';
      widthMm: number;
      journalDiameterMm: number;
      discCount: number;
      collarDiameterMm: number;
    })
  | (StockRecipe & {
      type: 'crank';
      radiusMm: number;
      armWidthMm: number;
      hubBoreDiameterMm: number;
      pinHoleDiameterMm: number;
    })
  | (StockRecipe & {
      type: 'connecting-rod';
      pinDistanceMm: number;
      widthMm: number;
      pinHoleDiameterMm: number;
    })
  | (StockRecipe & {
      type: 'slider-guide';
      travelMm: number;
      sliderWidthMm: number;
      sliderLengthMm: number;
      railWidthMm: number;
      clearanceMm: number;
      verticalClearanceMm: number;
      pinHoleDiameterMm: number;
      stopWidthMm: number;
      initialPositionMm: number;
    });
type PartialRecipe<T> = T extends { type: infer K } ? { type: K } & Partial<Omit<T, 'type'>> : never;
export type BoardModuleRecipeInput = PartialRecipe<BoardModuleRecipe>;

export interface BoardRigidGroup {
  key: string;
  role: 'frame' | 'rotor' | 'link' | 'slider';
  partIds: string[];
  referencePartId: string;
  fixedSourceJointIds: string[];
}
interface InterfaceBase {
  id: string;
  anchorWorldMm: Vec3;
  axisWorldUnit: Vec3;
}
export type BoardConnectionInterface =
  | (InterfaceBase & {
      type: 'journal';
      journalPartIds: string[];
      corePartIds: string[];
      collarPartIds: string[];
      diameterMm: number;
      lengthMm: number;
    })
  | (InterfaceBase & {
      type: 'bearing-hole' | 'pin-hole';
      partId: string;
      holeIndex: number;
      anchorLocalMm: Vec3;
      boreDiameterMm: number;
      radialClearanceMm: number | null;
    })
  | (InterfaceBase & {
      type: 'axial-stop';
      partId: string;
      end: 'negative' | 'positive';
      restrainsTranslation: 'negative' | 'positive';
    })
  | (InterfaceBase & {
      type: 'glue-mount';
      partId: string;
      anchorLocalMm: Vec3;
      requiresActualMatingPart: true;
    })
  | (InterfaceBase & {
      type: 'sliding-guide';
      guidePartIds: string[];
      movingPartIds: string[];
      negativeStopPartId: string;
      positiveStopPartId: string;
      limitsMm: [number, number];
      runningClearanceMm: number;
      verticalClearanceMm: number;
    });

export interface GeneratedBoardModuleGeometry {
  recipe: BoardModuleRecipe;
  parts: Part[];
  glueJoints: Joint[];
  rigidGroups: BoardRigidGroup[];
  interfaces: BoardConnectionInterface[];
  referencePartId: string;
  generatorVersion: 'board-modules/1';
  metrics: Record<string, number | string | number[]>;
  scope: string;
}

const fail = (message: string): never => {
  throw new EditorError('INVALID_BOARD_MODULE', message);
};
const positive = (v: number, name: string) => {
  if (!Number.isFinite(v) || v <= 0) {
    fail(`${name}必须为有限正数`);
  }
};
const nonnegative = (v: number, name: string) => {
  if (!Number.isFinite(v) || v < 0) {
    fail(`${name}必须为有限非负数`);
  }
};
const count = (v: number) => {
  if (!Number.isSafeInteger(v) || v < 1 || v > 10000) {
    fail('单个叠片配方必须为1–10000整数层；不会自动改薄板厚度');
  }
};
const vector = (v: number[], size: number, name: string) => {
  if (!Array.isArray(v) || v.length !== size || !v.every(Number.isFinite)) {
    fail(`${name}必须有${size}个有限坐标`);
  }
};
function validateContext(context: BoardModuleContext) {
  positive(context.thicknessMm, '实际板厚');
  if (
    !context.prefix ||
    !context.materialId ||
    (context.stockId !== null && (typeof context.stockId !== 'string' || !context.stockId.trim()))
  ) {
    fail('构件必须有稳定前缀、外观材质及明确板材（null为默认板）');
  }
  vector(context.center, 3, '构件中心');
  vector(context.rotation ?? [0, 0, 0], 3, '构件转角');
  positive(context.chordToleranceMm ?? 0.01, '轮廓误差');
  nonnegative(context.minimumBridgeMm ?? context.thicknessMm / 2, '最小材料桥');
}

/** Defaults are expanded for recipe stamps; no geometry-relevant value is lost. */
export function normalizeBoardModuleRecipe(
  input: BoardModuleRecipeInput,
  context: BoardModuleContext,
): BoardModuleRecipe {
  validateContext(context);
  const stockId = input.stockId === undefined ? context.stockId : input.stockId;
  const chordToleranceMm = input.chordToleranceMm ?? context.chordToleranceMm ?? 0.01;
  const defaultWeb = context.minimumBridgeMm ?? context.thicknessMm / 2;
  const withBridge = (bore: number, preferred: number) =>
    Math.max(preferred, bore + 2 * (defaultWeb + chordToleranceMm));
  const defaultPinBore = withBridge(Math.SQRT2 * Math.max(2, defaultWeb), 6) + 0.4;
  if (stockId !== context.stockId) {
    fail('配方板材与实际板厚来源不一致，请先选择配方板材再生成');
  }
  let recipe: BoardModuleRecipe;
  switch (input.type) {
    case 'shaft-stack':
      recipe = {
        type: input.type,
        stockId,
        chordToleranceMm,
        diameterMm: input.diameterMm ?? 12,
        discCount: input.discCount ?? 10,
        collarDiameterMm: input.collarDiameterMm ?? withBridge(input.diameterMm ?? 12, 20),
      };
      break;
    case 'bearing-support':
      recipe = {
        type: input.type,
        stockId,
        chordToleranceMm,
        widthMm: input.widthMm ?? 40,
        heightMm: input.heightMm ?? 96,
        boreDiameterMm: input.boreDiameterMm ?? 12.4,
        shaftLengthMm: input.shaftLengthMm ?? context.thicknessMm * 10,
        radialClearanceMm: input.radialClearanceMm ?? 0.2,
        axialClearanceMm: input.axialClearanceMm ?? 0.2,
        baseWidthMm: input.baseWidthMm ?? 80,
        baseDepthMm: input.baseDepthMm ?? 70,
      };
      break;
    case 'ring':
      recipe = {
        type: input.type,
        stockId,
        chordToleranceMm,
        purpose: input.purpose ?? 'hub',
        outerDiameterMm: input.outerDiameterMm ?? withBridge(input.boreDiameterMm ?? 12.4, 20),
        boreDiameterMm: input.boreDiameterMm ?? 12.4,
        discCount: input.discCount ?? 1,
      };
      break;
    case 'square-pin': {
      const widthMm = input.widthMm ?? Math.max(2, defaultWeb);
      const journalDiameterMm = input.journalDiameterMm ?? withBridge(Math.SQRT2 * widthMm, 6);
      recipe = {
        type: input.type,
        stockId,
        chordToleranceMm,
        widthMm,
        journalDiameterMm,
        discCount: input.discCount ?? 3,
        collarDiameterMm: input.collarDiameterMm ?? withBridge(journalDiameterMm, 10),
      };
      break;
    }
    case 'crank':
      recipe = {
        type: input.type,
        stockId,
        chordToleranceMm,
        radiusMm: input.radiusMm ?? 10,
        armWidthMm:
          input.armWidthMm ??
          withBridge(Math.max(input.hubBoreDiameterMm ?? 0, input.pinHoleDiameterMm ?? defaultPinBore), 12),
        hubBoreDiameterMm: input.hubBoreDiameterMm ?? 0,
        pinHoleDiameterMm: input.pinHoleDiameterMm ?? defaultPinBore,
      };
      break;
    case 'connecting-rod':
      recipe = {
        type: input.type,
        stockId,
        chordToleranceMm,
        pinDistanceMm: input.pinDistanceMm ?? 40,
        widthMm: input.widthMm ?? withBridge(input.pinHoleDiameterMm ?? defaultPinBore, 10),
        pinHoleDiameterMm: input.pinHoleDiameterMm ?? defaultPinBore,
      };
      break;
    case 'slider-guide':
      recipe = {
        type: input.type,
        stockId,
        chordToleranceMm,
        travelMm: input.travelMm ?? 20,
        sliderWidthMm: input.sliderWidthMm ?? 12,
        sliderLengthMm: input.sliderLengthMm ?? 16,
        railWidthMm: input.railWidthMm ?? 6,
        clearanceMm: input.clearanceMm ?? 0.2,
        verticalClearanceMm: input.verticalClearanceMm ?? 0.2,
        pinHoleDiameterMm: input.pinHoleDiameterMm ?? defaultPinBore,
        stopWidthMm: input.stopWidthMm ?? Math.max(context.thicknessMm, defaultWeb),
        initialPositionMm: input.initialPositionMm ?? 0,
      };
      break;
    default:
      return fail('尚未实现该板件构件配方');
  }
  for (const [key, value] of Object.entries(recipe)) {
    if (typeof value === 'number') {
      if (key === 'initialPositionMm') {
        if (!Number.isFinite(value)) {
          fail('滑块初始位置必须有限');
        }
      } else if (
        [
          'hubBoreDiameterMm',
          'boreDiameterMm',
          'radialClearanceMm',
          'axialClearanceMm',
          'clearanceMm',
          'verticalClearanceMm',
        ].includes(key)
      ) {
        nonnegative(value, key);
      } else {
        positive(value, key);
      }
    }
  }
  if ('discCount' in recipe) {
    count(recipe.discCount);
  }
  if (recipe.type === 'ring' && !['hub', 'washer', 'collar'].includes(recipe.purpose)) {
    fail('环片用途无效');
  }
  return recipe;
}

/** Capsule ends have an explicit whole-arc sagitta bound, not a decorative curve. */
function capsule(distance: number, width: number, tolerance: number): Vec2[] {
  const radius = width / 2;
  const halfSteps = Math.max(4, Math.ceil(Math.PI / (2 * Math.acos(1 - Math.min(tolerance / radius, 0.5)))));
  if (!Number.isFinite(halfSteps) || halfSteps > 50000) {
    return fail('胶囊轮廓精度需要过多或不可表示的点，不会自动简化刀线');
  }
  const ring: Vec2[] = [];
  for (let i = 0; i <= halfSteps; i++) {
    const angle = -Math.PI / 2 + (Math.PI * i) / halfSteps;
    ring.push([distance + radius * Math.cos(angle), radius * Math.sin(angle)]);
  }
  for (let i = 0; i <= halfSteps; i++) {
    const angle = Math.PI / 2 + (Math.PI * i) / halfSteps;
    ring.push([radius * Math.cos(angle), radius * Math.sin(angle)]);
  }
  return ring;
}

/** All helper geometry is canonical; arbitrary assembly placement is applied once at the end. */
export function generateBoardMechanismModule(
  context: BoardModuleContext,
  input: BoardModuleRecipeInput,
): GeneratedBoardModuleGeometry {
  const recipe = normalizeBoardModuleRecipe(input, context);
  const t = context.thicknessMm;
  const tolerance = recipe.chordToleranceMm;
  const web = context.minimumBridgeMm ?? t / 2;
  const prefix = context.prefix;
  const parts: Part[] = [];
  const glueJoints: Joint[] = [];
  const rigidGroups: BoardRigidGroup[] = [];
  const interfaces: BoardConnectionInterface[] = [];
  let metrics: GeneratedBoardModuleGeometry['metrics'] = {};
  const board = (
    suffix: string,
    name: string,
    outline: Vec2[],
    holes: Vec2[][] = [],
    position: Vec3 = [0, 0, 0],
    rotation: Vec3 = [0, 0, 0],
  ) => {
    const part: Part = {
      id: `${prefix}-${suffix}`,
      code: `${prefix}-${suffix}`,
      name,
      ...normalizeProfile({ outline, holes }),
      thickness: t,
      position,
      rotation,
      moduleId: context.moduleId ?? null,
      materialId: context.materialId,
      stockId: context.stockId,
      visible: true,
      locked: false,
      notes: '二维刀线为制造真源；每片按实际板材厚度制作，胶合须固化。',
    };
    parts.push(part);
    return part;
  };
  const glue = (a: Part, b: Part, point: Vec3, label = '明确贴合胶接') => {
    const joint: Joint = {
      id: `${prefix}-glue-${a.id}-${b.id}`,
      name: label,
      type: 'glue',
      partA: a.id,
      partB: b.id,
      anchorA: worldToLocal(a, point),
      anchorB: worldToLocal(b, point),
      clearance: 0,
      notes: '仅胶合这两个真实材料接触面；不胶合运动孔、轴承或滑动面。',
    };
    glueJoints.push(joint);
    return joint;
  };
  const group = (key: string, role: BoardRigidGroup['role'], members: Part[], joints: Joint[]) => {
    rigidGroups.push({
      key: `${prefix}-${key}`,
      role,
      partIds: members.map((p) => p.id),
      referencePartId: members[0].id,
      fixedSourceJointIds: joints.map((j) => j.id),
    });
  };
  const axis: Vec3 = [0, 0, 1];
  const hole = (
    part: Part,
    holeIndex: number,
    point: Vec3,
    diameter: number,
    kind: 'pin-hole' | 'bearing-hole',
    radial: number | null = null,
  ) => {
    interfaces.push({
      id: `${part.id}-${kind}-${holeIndex}`,
      type: kind,
      partId: part.id,
      holeIndex,
      anchorLocalMm: point,
      anchorWorldMm: localToWorld(part, point),
      axisWorldUnit: [...axis],
      boreDiameterMm: diameter,
      radialClearanceMm: radial,
    });
  };
  const mount = (part: Part, point: Vec3) =>
    interfaces.push({
      id: `${part.id}-mount`,
      type: 'glue-mount',
      partId: part.id,
      anchorLocalMm: point,
      anchorWorldMm: localToWorld(part, point),
      axisWorldUnit: [...axis],
      requiresActualMatingPart: true,
    });
  const collarStops = (left: Part, right: Part, length: number) => {
    interfaces.push(
      {
        id: `${left.id}-stop`,
        type: 'axial-stop',
        partId: left.id,
        end: 'negative',
        restrainsTranslation: 'positive',
        anchorWorldMm: [0, 0, -length / 2],
        axisWorldUnit: [...axis],
      },
      {
        id: `${right.id}-stop`,
        type: 'axial-stop',
        partId: right.id,
        end: 'positive',
        restrainsTranslation: 'negative',
        anchorWorldMm: [0, 0, length / 2],
        axisWorldUnit: [...axis],
      },
    );
  };
  switch (recipe.type) {
    case 'shaft-stack': {
      if (recipe.collarDiameterMm / 2 - recipe.diameterMm / 2 < web) {
        fail('挡圈必须比轴表面保留足够的真实径向肩台');
      }
      const result = generateLaminatedShaft(
        { ...context, chordToleranceMm: tolerance, center: [0, 0, 0], rotation: [0, 0, 0] },
        {
          diameterMm: recipe.diameterMm,
          layerCount: recipe.discCount,
          collarDiameterMm: recipe.collarDiameterMm,
        },
      );
      parts.push(...result.parts);
      glueJoints.push(...result.glueJoints);
      group('rotor', 'rotor', parts, glueJoints);
      interfaces.push({
        id: `${prefix}-journal`,
        type: 'journal',
        journalPartIds: result.shaftPartIds,
        corePartIds: [],
        collarPartIds: [...result.collarPartIds],
        anchorWorldMm: [0, 0, 0],
        axisWorldUnit: [...axis],
        diameterMm: recipe.diameterMm,
        lengthMm: result.metrics.shaftLengthMm,
      });
      const left = parts.find((p) => p.id === result.collarPartIds[0])!;
      const right = parts.find((p) => p.id === result.collarPartIds[1])!;
      collarStops(left, right, result.metrics.shaftLengthMm);
      mount(right, [0, 0, t / 2]);
      metrics = { ...result.metrics, stockLayerCount: recipe.discCount + 2 };
      break;
    }
    case 'bearing-support': {
      const diameter = recipe.boreDiameterMm - 2 * recipe.radialClearanceMm;
      positive(diameter, '配合轴径');
      const result = generateBearingFrame(
        { ...context, chordToleranceMm: tolerance, center: [0, 0, 0], rotation: [0, 0, 0] },
        {
          shaftDiameterMm: diameter,
          radialClearanceMm: recipe.radialClearanceMm,
          shaftLengthMm: recipe.shaftLengthMm,
          axialClearanceMm: recipe.axialClearanceMm,
          supportWidthMm: recipe.widthMm,
          supportHeightMm: recipe.heightMm,
          baseWidthMm: recipe.baseWidthMm,
          baseDepthMm: recipe.baseDepthMm,
        },
      );
      parts.push(...result.parts);
      glueJoints.push(...result.glueJoints);
      group('frame', 'frame', parts, glueJoints);
      for (const id of result.supportPartIds) {
        hole(
          parts.find((p) => p.id === id)!,
          0,
          [0, 0, 0],
          recipe.boreDiameterMm,
          'bearing-hole',
          recipe.radialClearanceMm,
        );
      }
      metrics = {
        ...result.metrics,
        expectedJournalDiameterMm: diameter,
        diametralClearanceMm: 2 * recipe.radialClearanceMm,
      };
      break;
    }
    case 'ring': {
      if ((recipe.purpose === 'washer' || recipe.purpose === 'hub') && recipe.boreDiameterMm <= 0) {
        fail('轮毂和垫片必须有真实轴孔；实心端挡圈可设孔径0');
      }
      if ((recipe.outerDiameterMm - recipe.boreDiameterMm) / 2 < web) {
        fail('环片内外径间材料桥过薄');
      }
      const members: Part[] = [];
      for (let i = 0; i < recipe.discCount; i++) {
        members.push(
          board(
            `ring-${String(i + 1).padStart(3, '0')}`,
            `${recipe.purpose}板片 ${i + 1}`,
            circularCutProfile(recipe.outerDiameterMm / 2, tolerance),
            recipe.boreDiameterMm > 0 ? [circularCutProfile(recipe.boreDiameterMm / 2, tolerance)] : [],
            [0, 0, (i + 0.5 - recipe.discCount / 2) * t],
          ),
        );
      }
      const radius = (recipe.outerDiameterMm + recipe.boreDiameterMm) / 4;
      for (let i = 1; i < members.length; i++) {
        glue(members[i - 1], members[i], [radius, 0, members[i].position[2] - t / 2]);
      }
      group('ring', 'rotor', members, glueJoints);
      if (recipe.purpose !== 'washer') {
        mount(members[0], [radius, 0, -t / 2]);
      }
      if (recipe.boreDiameterMm > 0) {
        hole(members[0], 0, [0, 0, 0], recipe.boreDiameterMm, 'bearing-hole');
      }
      metrics = {
        layerCount: recipe.discCount,
        assembledThicknessMm: recipe.discCount * t,
        radialMaterialBridgeMm: (recipe.outerDiameterMm - recipe.boreDiameterMm) / 2,
      };
      break;
    }
    case 'square-pin': {
      if (recipe.widthMm < web) {
        fail('方芯宽度小于实际材料桥要求');
      }
      if (recipe.journalDiameterMm / 2 - recipe.widthMm / Math.SQRT2 < web) {
        fail('圆轴套的方芯孔角落到外缘的材料桥过薄');
      }
      if ((recipe.collarDiameterMm - recipe.journalDiameterMm) / 2 < web) {
        fail('销轴挡圈肩台不足');
      }
      const cores: Part[] = [];
      const journals: Part[] = [];
      const length = recipe.discCount * t;
      for (let i = 0; i < recipe.discCount; i++) {
        const z = (i + 0.5) * t - length / 2;
        const suffix = String(i + 1).padStart(3, '0');
        cores.push(
          board(
            `pin-core-${suffix}`,
            `方芯叠片 ${i + 1}`,
            rectangle(-recipe.widthMm / 2, -recipe.widthMm / 2, recipe.widthMm, recipe.widthMm),
            [],
            [0, 0, z],
          ),
        );
        journals.push(
          board(
            `pin-journal-${suffix}`,
            `可切圆轴套 ${i + 1}`,
            circularCutProfile(recipe.journalDiameterMm / 2, tolerance),
            [rectangle(-recipe.widthMm / 2, -recipe.widthMm / 2, recipe.widthMm, recipe.widthMm)],
            [0, 0, z],
          ),
        );
        glue(cores[i], journals[i], [recipe.widthMm / 2, 0, z], '贴合方芯与圆轴套边缘胶接');
        if (i) {
          glue(cores[i - 1], cores[i], [0, 0, z - t / 2]);
        }
      }
      const left = board(
        'pin-collar-left',
        '左端板件止推挡圈',
        circularCutProfile(recipe.collarDiameterMm / 2, tolerance),
        [],
        [0, 0, -length / 2 - t / 2],
      );
      const right = board(
        'pin-collar-right',
        '右端板件止推挡圈',
        circularCutProfile(recipe.collarDiameterMm / 2, tolerance),
        [],
        [0, 0, length / 2 + t / 2],
      );
      glue(cores[0], left, [0, 0, -length / 2]);
      glue(cores.at(-1)!, right, [0, 0, length / 2]);
      group('pin', 'rotor', parts, glueJoints);
      interfaces.push({
        id: `${prefix}-journal`,
        type: 'journal',
        journalPartIds: journals.map((p) => p.id),
        corePartIds: cores.map((p) => p.id),
        collarPartIds: [left.id, right.id],
        anchorWorldMm: [0, 0, 0],
        axisWorldUnit: [...axis],
        diameterMm: recipe.journalDiameterMm,
        lengthMm: length,
      });
      collarStops(left, right, length);
      mount(right, [0, 0, t / 2]);
      metrics = {
        squareCoreWidthMm: recipe.widthMm,
        circularJournalDiameterMm: recipe.journalDiameterMm,
        journalLengthMm: length,
        physicalLayerCount: parts.length,
        squareKeyClearanceMm: 0,
      };
      break;
    }
    case 'crank': {
      if (recipe.armWidthMm / 2 - Math.max(recipe.hubBoreDiameterMm, recipe.pinHoleDiameterMm) / 2 < web) {
        fail('曲柄孔到外轮廓的材料桥不足');
      }
      if (
        recipe.hubBoreDiameterMm > 0 &&
        recipe.radiusMm - (recipe.hubBoreDiameterMm + recipe.pinHoleDiameterMm) / 2 < web
      ) {
        fail('曲柄中心孔与销孔间桥接过薄；可用实心曲柄胶合到轴端板');
      }
      const holes =
        recipe.hubBoreDiameterMm > 0 ? [circularCutProfile(recipe.hubBoreDiameterMm / 2, tolerance)] : [];
      holes.push(
        circularCutProfile(recipe.pinHoleDiameterMm / 2, tolerance).map(([x, y]) => [x + recipe.radiusMm, y]),
      );
      const arm = board('crank', '全板件曲柄', capsule(recipe.radiusMm, recipe.armWidthMm, tolerance), holes);
      group('crank', 'rotor', parts, []);
      if (recipe.hubBoreDiameterMm > 0) {
        hole(arm, 0, [0, 0, 0], recipe.hubBoreDiameterMm, 'bearing-hole');
      }
      hole(arm, holes.length - 1, [recipe.radiusMm, 0, 0], recipe.pinHoleDiameterMm, 'pin-hole');
      mount(arm, [
        0,
        (Math.max(recipe.hubBoreDiameterMm, recipe.pinHoleDiameterMm) + recipe.armWidthMm) / 4,
        -t / 2,
      ]);
      metrics = {
        crankRadiusMm: recipe.radiusMm,
        theoreticalSliderStrokeMm: 2 * recipe.radiusMm,
        hubLocalMm: [0, 0, 0],
        pinLocalMm: [recipe.radiusMm, 0, 0],
      };
      break;
    }
    case 'connecting-rod': {
      if (
        (recipe.widthMm - recipe.pinHoleDiameterMm) / 2 < web ||
        recipe.pinDistanceMm - recipe.pinHoleDiameterMm < web
      ) {
        fail('连杆销孔之间或到外缘的材料桥过薄');
      }
      const bore = circularCutProfile(recipe.pinHoleDiameterMm / 2, tolerance);
      const rod = board('rod', '双孔板制连杆', capsule(recipe.pinDistanceMm, recipe.widthMm, tolerance), [
        bore,
        bore.map(([x, y]) => [x + recipe.pinDistanceMm, y]),
      ]);
      group('rod', 'link', parts, []);
      hole(rod, 0, [0, 0, 0], recipe.pinHoleDiameterMm, 'pin-hole');
      hole(rod, 1, [recipe.pinDistanceMm, 0, 0], recipe.pinHoleDiameterMm, 'pin-hole');
      metrics = {
        pinDistanceMm: recipe.pinDistanceMm,
        firstPinLocalMm: [0, 0, 0],
        secondPinLocalMm: [recipe.pinDistanceMm, 0, 0],
      };
      break;
    }
    case 'slider-guide': {
      if (Math.abs(recipe.initialPositionMm) > recipe.travelMm / 2) {
        fail('滑块初始位置超出真实双向限位行程');
      }
      if (Math.min(recipe.sliderWidthMm, recipe.sliderLengthMm) / 2 - recipe.pinHoleDiameterMm / 2 < web) {
        fail('滑块销孔周围材料桥不足');
      }
      if (recipe.railWidthMm / 2 <= t / 2 + recipe.clearanceMm) {
        fail('上压条必须真实覆盖滑块边缘，不能只放在导轨旁边');
      }
      if (recipe.stopWidthMm < web) {
        fail('端限位板过薄');
      }
      const guideLength = recipe.travelMm + recipe.sliderLengthMm + 2 * recipe.stopWidthMm;
      const sideY = recipe.sliderWidthMm / 2 + recipe.clearanceMm + t / 2;
      const baseWidth = 2 * sideY + recipe.railWidthMm;
      const wallHeight = t + recipe.verticalClearanceMm;
      const base = board(
        'guide-base',
        '滑轨底板',
        rectangle(-guideLength / 2, -baseWidth / 2, guideLength, baseWidth),
        [],
        [0, 0, -t],
      );
      const frame: Part[] = [base];
      const rails: Part[] = [];
      for (const [side, sign] of [
        ['negative', -1],
        ['positive', 1],
      ] as const) {
        const rail = board(
          `guide-wall-${side}`,
          '竖置板件导轨',
          rectangle(-guideLength / 2, -wallHeight / 2, guideLength, wallHeight),
          [],
          [0, sign * sideY, recipe.verticalClearanceMm / 2],
          [90, 0, 0],
        );
        const cap = board(
          `guide-cap-${side}`,
          '板件防抬压条',
          rectangle(-guideLength / 2, -recipe.railWidthMm / 2, guideLength, recipe.railWidthMm),
          [],
          [0, sign * sideY, t + recipe.verticalClearanceMm],
        );
        frame.push(rail, cap);
        rails.push(rail);
        glue(base, rail, [0, sign * sideY, -t / 2], '导轨底边胶合底板');
        glue(rail, cap, [0, sign * sideY, t / 2 + recipe.verticalClearanceMm], '导轨顶边胶合防抬压条');
      }
      const stopX = recipe.travelMm / 2 + recipe.sliderLengthMm / 2 + recipe.stopWidthMm / 2;
      const negative = board(
        'guide-stop-negative',
        '负向板件限位',
        rectangle(
          -recipe.stopWidthMm / 2,
          -(recipe.sliderWidthMm + 2 * recipe.clearanceMm) / 2,
          recipe.stopWidthMm,
          recipe.sliderWidthMm + 2 * recipe.clearanceMm,
        ),
        [],
        [-stopX, 0, 0],
      );
      const positiveStop = board(
        'guide-stop-positive',
        '正向板件限位',
        rectangle(
          -recipe.stopWidthMm / 2,
          -(recipe.sliderWidthMm + 2 * recipe.clearanceMm) / 2,
          recipe.stopWidthMm,
          recipe.sliderWidthMm + 2 * recipe.clearanceMm,
        ),
        [],
        [stopX, 0, 0],
      );
      frame.push(negative, positiveStop);
      glue(base, negative, [-stopX, 0, -t / 2]);
      glue(base, positiveStop, [stopX, 0, -t / 2]);
      group('guide-frame', 'frame', frame, glueJoints);
      const slider = board(
        'slider',
        '带真实销孔的板件滑块',
        rectangle(
          -recipe.sliderLengthMm / 2,
          -recipe.sliderWidthMm / 2,
          recipe.sliderLengthMm,
          recipe.sliderWidthMm,
        ),
        [circularCutProfile(recipe.pinHoleDiameterMm / 2, tolerance)],
        [recipe.initialPositionMm, 0, 0],
      );
      group('slider', 'slider', [slider], []);
      hole(slider, 0, [0, 0, 0], recipe.pinHoleDiameterMm, 'pin-hole');
      interfaces.push({
        id: `${prefix}-sliding-guide`,
        type: 'sliding-guide',
        guidePartIds: frame.map((p) => p.id),
        movingPartIds: [slider.id],
        negativeStopPartId: negative.id,
        positiveStopPartId: positiveStop.id,
        anchorWorldMm: [0, 0, 0],
        axisWorldUnit: [1, 0, 0],
        limitsMm: [-recipe.travelMm / 2, recipe.travelMm / 2],
        runningClearanceMm: recipe.clearanceMm,
        verticalClearanceMm: recipe.verticalClearanceMm,
      });
      metrics = {
        travelMm: recipe.travelMm,
        negativeLimitMm: -recipe.travelMm / 2,
        positiveLimitMm: recipe.travelMm / 2,
        lateralClearancePerSideMm: recipe.clearanceMm,
        verticalClearanceMm: recipe.verticalClearanceMm,
        guideLengthMm: guideLength,
        guideWallHeightMm: wallHeight,
        antiLiftOverlapMm: recipe.railWidthMm / 2 - t / 2 - recipe.clearanceMm,
        initialPositionMm: recipe.initialPositionMm,
      };
      break;
    }
  }
  const referencePartId = parts[0].id;
  const parentQ = partQuaternion({ rotation: context.rotation ?? [0, 0, 0] });
  const placement = { position: context.center, rotation: context.rotation ?? ([0, 0, 0] as Vec3) };
  for (const part of parts) {
    part.position = localToWorld(placement, part.position);
    const euler = new THREE.Euler().setFromQuaternion(parentQ.clone().multiply(partQuaternion(part)), 'XYZ');
    part.rotation = [euler.x, euler.y, euler.z].map(THREE.MathUtils.radToDeg) as Vec3;
  }
  for (const feature of interfaces) {
    feature.anchorWorldMm = localToWorld(placement, feature.anchorWorldMm);
    feature.axisWorldUnit = new THREE.Vector3(...feature.axisWorldUnit)
      .applyQuaternion(parentQ)
      .normalize()
      .toArray() as Vec3;
  }
  return {
    recipe,
    parts,
    glueJoints,
    rigidGroups,
    interfaces,
    referencePartId,
    metrics,
    generatorVersion: 'board-modules/1',
    scope:
      '全为真实板件。rigidGroups仅列已实际生成的胶接证据；接口用于后续明确连接，不自动焊接轴承或滑块。间隙为名义配合，刀缝只在生产输出补偿；胶水强度、木料摩擦与加工误差须实测。',
  };
}
