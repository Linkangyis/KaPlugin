import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../src/core/defaults';
import { rectangle } from '../src/core/geometry';
import type { Part, Project, Vec3 } from '../src/core/types';
import { convexPrisms, simulateGravity } from '../src/physics/simulate';
import { makePhysicsInput } from '../src/physics/types';

function sheet(
  project: Project,
  id: string,
  position: Vec3,
  width: number,
  height: number,
  thickness: number,
): Part {
  return {
    id,
    code: id,
    name: id,
    outline: rectangle(-width / 2, -height / 2, width, height),
    holes: [],
    thickness,
    position,
    rotation: [-90, 0, 0],
    moduleId: null,
    materialId: project.materials[0].id,
    visible: true,
    locked: false,
    notes: '',
  };
}

test('dense perforated plates keep their true holes and support surfaces with one collider per part', async () => {
  const project = createProject('多孔层板物理回归');
  const lower = sheet(project, 'lower', [0, 4, 0], 104, 104, 8);
  const upper = sheet(project, 'upper', [0, 12, 0], 104, 104, 8);
  for (let row = 0; row < 12; row++) {
    for (let col = 0; col < 12; col++) {
      lower.holes.push(rectangle(-46 + col * 8, -46 + row * 8, 4, 4));
    }
  }
  upper.holes = structuredClone(lower.holes);
  const throughHole = sheet(project, 'through-hole', [-44, 70, 44], 2, 2, 2);
  const ontoBridge = sheet(project, 'onto-bridge', [0, 70, 0], 12, 12, 2);
  project.parts = [lower, upper, throughHole, ontoBridge];
  project.joints = [
    {
      id: 'layer-glue',
      name: '层板贴合',
      type: 'glue',
      partA: lower.id,
      partB: upper.id,
      anchorA: [48, 48, 4],
      anchorB: [48, 48, -4],
      clearance: 0.15,
      notes: '',
    },
  ];
  const cellCount = convexPrisms(lower).length + convexPrisms(upper).length;
  assert.ok(
    cellCount > 200,
    'fixture needs many convex cells that previously became separate world colliders',
  );
  const before = JSON.stringify(project);
  const report = await simulateGravity(makePhysicsInput(project, { durationSec: 0.5 }));
  assert.notEqual(report.status, 'error');
  assert.equal(report.colliderCount, 4, 'convex decomposition stays inside each part collider');
  assert.equal(
    report.convexCellCount,
    cellCount + 2,
    'all convex cells are retained, including both falling sheets',
  );
  assert.equal(report.bodyCount, 4);
  assert.equal(report.rigidBodyCount, 3);
  assert.ok(report.parts.every((part) => part.finalPosition.every(Number.isFinite)));
  const dropped = report.parts.find((part) => part.partId === 'through-hole')!;
  const supported = report.parts.find((part) => part.partId === 'onto-bridge')!;
  assert.ok(
    dropped.finalPosition[1] < 3,
    `a convex hull must not fill the two aligned holes: ${dropped.finalPosition[1]}`,
  );
  assert.ok(dropped.maxDropMm > 60);
  assert.ok(
    supported.finalPosition[1] > 15 && supported.finalPosition[1] < 19,
    `the solid bridge must still support the sheet: ${JSON.stringify(report.parts.map((p) => ({ id: p.partId, position: p.finalPosition, rotation: p.finalRotationQuaternion })))}`,
  );
  assert.equal(JSON.stringify(project), before);
});
