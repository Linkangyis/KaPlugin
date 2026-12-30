import { createProject } from '../../src/core/defaults';
import { rectangle } from '../../src/core/geometry';
import { DEFAULT_MANUFACTURING, packSheets } from '../../src/manufacturing/model';
import { DEFAULT_PHYSICS } from '../../src/physics/types';
import type { Part } from '../../src/core/types';

/** Real edge-to-face glue joint: the 2 mm wall rests on a 3 mm wooden base. */
export function mixedStockFixture() {
  const project = createProject('混合板材生产验证 · 纸墙与木底座');
  project.stocks = [
    {
      id: 'paper-A4',
      name: '印刷灰板 2mm A4',
      manufacturing: {
        ...DEFAULT_MANUFACTURING,
        materialName: '印刷裱灰板',
        materialThickness: 2,
        process: 'die-cut',
        sheetWidth: 210,
        sheetHeight: 297,
        printDpi: 150,
        bleed: 2,
        margin: 8,
        duplexFlip: 'long-edge',
        labelFontSizeMm: 2.5,
      },
    },
    {
      id: 'wood-A3',
      name: '桦木 3mm A3',
      manufacturing: {
        ...DEFAULT_MANUFACTURING,
        materialName: '桦木胶合板',
        materialThickness: 3,
        process: 'laser',
        sheetWidth: 420,
        sheetHeight: 297,
        printDpi: 100,
        kerf: 0.2,
        bleed: 1,
        margin: 10,
        duplexFlip: 'long-edge',
        labelFontSizeMm: 3.5,
      },
    },
  ];
  const common: Pick<Part, 'materialId' | 'moduleId' | 'visible' | 'locked' | 'notes' | 'holes'> = {
    materialId: project.materials[0].id,
    moduleId: null,
    visible: true,
    locked: false,
    notes: '',
    holes: [],
  };
  project.materials[0].name = '共同外观：红正蓝背';
  project.materials[0].color = '#b53528';
  project.materials[0].backColor = '#295ba2';
  project.parts = [
    {
      ...common,
      id: 'wood-base',
      code: 'P01',
      name: '3mm 木底座',
      stockId: 'wood-A3',
      outline: rectangle(-50, -40, 100, 80),
      thickness: 3,
      position: [0, 1.5, 0],
      rotation: [-90, 0, 0],
    },
    {
      ...common,
      id: 'paper-wall',
      code: 'P02',
      name: '2mm 纸墙',
      stockId: 'paper-A4',
      outline: rectangle(-30, 0, 60, 40),
      thickness: 2,
      position: [0, 3, 0],
      rotation: [0, 0, 0],
    },
  ];
  project.joints = [
    {
      id: 'base-wall-glue',
      name: '纸墙底边胶接木底座顶面',
      type: 'glue',
      partA: 'wood-base',
      partB: 'paper-wall',
      anchorA: [0, 0, 1.5],
      anchorB: [0, 0, 0],
      clearance: 0.15,
      notes: '零间隙接触，不能靠胶水隐藏穿模',
    },
  ];
  project.steps = project.parts.map((part, i) => ({
    id: `step-${i + 1}`,
    name: i ? '沿竖直方向胶接纸墙' : '平放木底座',
    partIds: [part.id],
    direction: [0, 1, 0],
    distance: 60,
    duration: 2,
    notes: part.name,
    cameraId: null,
  }));
  project.physics = { ...DEFAULT_PHYSICS, durationSec: 0.5 };
  project.layout = packSheets(project);
  return project;
}
