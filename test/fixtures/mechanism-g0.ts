import { createProject } from '../../src/core/defaults';
import type { Part } from '../../src/core/types';
import { generateBearingFrame, generateLaminatedShaft } from '../../src/mechanics/board-components';
import { generateSpurGear } from '../../src/mechanics/gear-profile';
import { DEFAULT_MANUFACTURING, packSheets } from '../../src/manufacturing/model';

/** Cuttable G0 construction coupon, not the completed 6:1 reference toy. */
export function mechanismG0Fixture() {
  const project = createProject('G0 · 全板件转轴与真实渐开线轮廓');
  project.materials[0].type = 'wood';
  project.materials[0].name = '板件桦木外观';
  const manufacturing = {
    ...DEFAULT_MANUFACTURING,
    process: 'laser' as const,
    kerf: 0.16,
    materialThickness: 3,
    materialName: '桦木胶合板 3mm',
    sheetWidth: 420,
    sheetHeight: 297,
    spacing: 4,
    bleed: 0,
    printDpi: 150,
  };
  project.manufacturing = manufacturing;
  project.stocks = [{ id: 'g0-wood-3mm', name: 'G0 桦木 3mm', manufacturing }];
  const common = {
    stockId: project.stocks[0].id,
    materialId: project.materials[0].id,
    thicknessMm: 3,
    center: [0, 30, 0] as [number, number, number],
  };
  const shaft = generateLaminatedShaft(
    { ...common, prefix: 'R' },
    { diameterMm: 12, layerCount: 10, collarDiameterMm: 20 },
  );
  const frame = generateBearingFrame(
    { ...common, prefix: 'F' },
    {
      shaftDiameterMm: 12,
      radialClearanceMm: 0.2,
      shaftLengthMm: 30,
      axialClearanceMm: 0.2,
      supportWidthMm: 40,
      supportHeightMm: 54,
      baseWidthMm: 80,
      baseDepthMm: 70,
    },
  );
  const generatedGear = generateSpurGear({
    teeth: 20,
    moduleMm: 2,
    pressureAngleDeg: 20,
    backlashMm: 0.12,
    boreDiameterMm: 12.4,
  });
  const gear: Part = {
    ...shaft.parts[0],
    id: 'G-20',
    name: '20齿渐开线板件齿轮',
    code: 'G20',
    // Generator annotations belong to the future versioned mechanism recipe, not to Part.
    outline: generatedGear.outline,
    holes: generatedGear.holes,
    position: [0, 30, 19.5],
    rotation: [0, 0, 0],
  };
  project.parts = [...frame.parts, ...shaft.parts, gear];
  project.joints = [
    ...frame.glueJoints,
    ...shaft.glueJoints,
    {
      id: 'gear-collar-face-glue',
      name: '齿轮环面胶接板件轮毂',
      type: 'glue',
      partA: shaft.collarPartIds[1],
      partB: gear.id,
      anchorA: [8, 0, 1.5],
      anchorB: [8, 0, -1.5],
      clearance: 0,
      notes: '环面胶接位置在真实材料上，孔座与转轴不胶接。',
    },
  ];
  project.steps = project.parts.map((part, i) => ({
    id: `g0-step-${i}`,
    name: `安装 ${part.code}`,
    partIds: [part.id],
    direction: [0, 0, 1],
    distance: 80,
    duration: 1,
    notes: part.name,
    cameraId: null,
  }));
  project.layout = packSheets(project);
  return {
    project,
    shaft,
    frame,
    gear,
    generatedGear,
    scope: '全板件轴承技术样片；理想转动副与台钳条件由单独物理试验声明，不代表完整玩具生产放行。',
  };
}
