import { createProject, defaultMaterial } from '../core/defaults';
import { rectangle } from '../core/geometry';
import type { Part, Vec3, MaterialType, Joint } from '../core/types';
import { DEFAULT_MANUFACTURING, packSheets } from '../manufacturing/model';
import { DEFAULT_PHYSICS } from '../physics/types';

/** Six actual 2 mm sheets with butt joints, open windows/door and no interpenetrating corners. */
export function createValidationDemo() {
  const p = createProject('胶接小屋 · 生产验证样件');
  p.id = 'validation-glued-house-v1';
  p.materials = (
    [
      ['ground', '铺石底座', 'stone', '#99998c'],
      ['wall', '木骨灰泥墙', 'plaster', '#d5c6a8'],
      ['roof', '木板屋顶', 'wood', '#88694c'],
    ] as const
  ).map(([id, name, type, color]) => ({
    ...defaultMaterial(),
    id: 'mat_' + id,
    name,
    type: type as MaterialType,
    color,
  }));
  const sheet = (
    id: string,
    code: string,
    name: string,
    w: number,
    h: number,
    position: Vec3,
    rotation: Vec3,
    materialId: string,
    moduleId: string,
  ): Part => ({
    id,
    code,
    name,
    outline: rectangle(-w / 2, -h / 2, w, h),
    holes: [],
    thickness: 2,
    position,
    rotation,
    materialId: 'mat_' + materialId,
    moduleId,
    visible: true,
    locked: false,
    notes: '2 mm 裱灰板；按100%实际尺寸制作。',
  });
  p.parts = [
    sheet('house_base', 'P01', '铺石底座', 140, 100, [0, 1, 0], [-90, 0, 0], 'ground', 'base'),
    sheet('house_back', 'P02', '后墙', 120, 60, [0, 32, -39], [0, 0, 0], 'wall', 'walls'),
    sheet('house_left', 'P03', '左侧墙', 76, 60, [-59, 32, 0], [0, 90, 0], 'wall', 'walls'),
    sheet('house_right', 'P04', '右侧墙', 76, 60, [59, 32, 0], [0, 90, 0], 'wall', 'walls'),
    sheet('house_front', 'P05', '门窗正立面', 120, 60, [0, 32, 39], [0, 0, 0], 'wall', 'walls'),
    sheet('house_roof', 'P06', '木板屋顶', 136, 96, [0, 63, 0], [-90, 0, 0], 'roof', 'roof'),
  ];
  p.parts[1].holes = [rectangle(-42, -6, 24, 22), rectangle(18, -6, 24, 22)];
  for (const index of [2, 3]) {
    p.parts[index].holes = [rectangle(-15, -6, 30, 22)];
  }
  p.parts[4].outline = [
    [-60, -30],
    [-14, -30],
    [-14, 6],
    [14, 6],
    [14, -30],
    [60, -30],
    [60, 30],
    [-60, 30],
  ];
  p.parts[4].holes = [rectangle(-46, -6, 18, 22), rectangle(28, -6, 18, 22)];
  for (const part of p.parts.slice(1, 5)) {
    const half = Math.max(...part.outline.map((v) => v[0]));
    part.printFeatures = [
      { type: 'beam', from: [-half + 3, -30], to: [-half + 3, 30], width: 4 },
      { type: 'beam', from: [half - 3, -30], to: [half - 3, 30], width: 4 },
      { type: 'beam', from: [-half, 27], to: [half, 27], width: 4 },
    ];
  }
  p.modules = [
    {
      id: 'base',
      name: 'A · 底座',
      color: '#92968b',
      partIds: ['house_base'],
      notes: '底座平放在桌面，印刷面向上。',
    },
    {
      id: 'walls',
      name: 'B · 四面墙',
      color: '#bcab8d',
      partIds: ['house_back', 'house_left', 'house_right', 'house_front'],
      notes: '侧墙夹在前后墙之间，边缘齐平；沿与底座、相邻墙的贴合边点胶，保持直角并待胶固定。',
    },
    {
      id: 'roof',
      name: 'C · 屋顶',
      color: '#927654',
      partIds: ['house_roof'],
      notes: '四面墙顶部涂胶，放置屋顶并居中；待胶完全固化后测试。',
    },
  ];
  const glue = (id: string, partA: string, partB: string, anchorA: Vec3, anchorB: Vec3): Joint => ({
    id,
    name: id,
    type: 'glue',
    partA,
    partB,
    anchorA,
    anchorB,
    clearance: 0.15,
    notes: '在实际贴合边薄涂胶，保持定位直到固化。',
  });
  p.joints = [
    glue('底座—后墙', 'house_base', 'house_back', [0, 39, 1], [0, -30, 0]),
    glue('底座—左墙', 'house_base', 'house_left', [-59, 0, 1], [0, -30, 0]),
    glue('底座—右墙', 'house_base', 'house_right', [59, 0, 1], [0, -30, 0]),
    glue('底座—前墙', 'house_base', 'house_front', [-40, -39, 1], [-40, -30, 0]),
    glue('后墙—屋顶', 'house_back', 'house_roof', [0, 30, 0], [0, 39, -1]),
    glue('左墙—屋顶', 'house_left', 'house_roof', [0, 30, 0], [-59, 0, -1]),
    glue('右墙—屋顶', 'house_right', 'house_roof', [0, 30, 0], [59, 0, -1]),
    glue('前墙—屋顶', 'house_front', 'house_roof', [-40, 30, 0], [-40, -39, -1]),
  ];
  p.steps = p.modules.map((module, i) => ({
    id: 'assembly-' + i,
    name: module.name,
    partIds: module.partIds,
    direction: [0, 1, 0],
    distance: 45,
    duration: 2,
    notes: module.notes,
    cameraId: null,
  }));
  p.cameras = [
    {
      id: 'overview',
      name: '样件总览',
      position: [190, 140, 220],
      target: [0, 29, 0],
      projection: 'perspective',
      zoom: 1,
    },
  ];
  p.manufacturing = {
    ...DEFAULT_MANUFACTURING,
    sheetWidth: 420,
    sheetHeight: 297,
    margin: 10,
    spacing: 6,
    bleed: 2,
    minBridge: 2,
    printDpi: 300,
    materialName: '2 mm 印刷裱灰板',
    materialThickness: 2,
  };
  p.physics = { ...DEFAULT_PHYSICS };
  p.layout = packSheets(p);
  return p;
}
