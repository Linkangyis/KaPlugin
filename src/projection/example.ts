import { createProject, newId } from '../core/defaults';
import type { Part, Vec2, Project } from '../core/types';

/** An intentionally uncut receiver. The five shoulders are at y=36 mm. */
export function projectionExample(): Project {
  const p = createProject('五舌插接 · 投影开孔练习');
  const wall: Vec2[] = [
    [-63, 0],
    [63, 0],
    [63, 36],
  ];
  for (const [x, w] of [
    [49, 12],
    [22, 8],
    [2, 10],
    [-20, 14],
    [-48, 9],
  ]) {
    wall.push([x + w / 2, 36], [x + w / 2, 44], [x - w / 2, 44], [x - w / 2, 36]);
  }
  wall.push([-63, 36]);
  const plain: Part = {
    id: newId('part'),
    code: 'P01',
    name: '五舌立板',
    outline: wall,
    holes: [],
    thickness: 2,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    visible: true,
    locked: false,
    materialId: p.materials[0].id,
    moduleId: null,
    notes: '先选此板作为 A。',
  };
  const top: Part = {
    ...plain,
    holes: [],
    id: newId('part'),
    code: 'P02',
    name: '承接板 · 待开孔',
    position: [0, 37, 0],
    rotation: [-90, 0, 0],
    outline: [
      [-76, -35],
      [76, -35],
      [76, 35],
      [-76, 35],
    ],
    notes: '投影开孔时勾选建立连接，再重新拼板。',
  };
  p.parts.push(plain, top);
  for (const part of p.parts) {
    p.steps.push({
      id: newId('step'),
      name: part === plain ? '立起五舌板' : '从上方落入五个孔位',
      partIds: [part.id],
      direction: [0, 1, 0],
      distance: 56,
      duration: 2,
      cameraId: null,
      notes: '',
    });
  }
  return p;
}
