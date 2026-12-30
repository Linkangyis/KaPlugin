import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../src/core/defaults';
import { rectangle } from '../src/core/geometry';
import type { Part, Project, Vec3 } from '../src/core/types';
import { makePhysicsInput, DEFAULT_PHYSICS } from '../src/physics/types';
import { simulateGravity, convexPrisms } from '../src/physics/simulate';
import { EditorEngine } from '../src/core/engine';
import { manufacturingExecute } from '../src/manufacturing/tools';
import { convexPolygons } from '../src/physics/colliders';
import polygonClipping from 'polygon-clipping';

test('convex merging preserves exactly the solid union, without filling holes/notches or overlapping cells', () => {
  const p = createProject('碰撞体等效验证');
  const frame = part(p, 'frame', [0, 0, 0]);
  frame.holes = [rectangle(-12, -10, 24, 20)];
  const notch = part(p, 'notch', [0, 0, 0]);
  notch.outline = [
    [0, 0],
    [80, 0],
    [80, 70],
    [50, 70],
    [50, 30],
    [30, 30],
    [30, 70],
    [0, 70],
  ];
  notch.holes = [rectangle(6, 8, 12, 10), rectangle(62, 8, 12, 10)];
  const dense = part(p, 'dense', [0, 0, 0]);
  dense.outline = Array.from({ length: 64 }, (_, i) => [
    50 * Math.cos((i * Math.PI) / 32),
    50 * Math.sin((i * Math.PI) / 32),
  ]);
  const collinear = part(p, 'collinear', [0, 0, 0]);
  collinear.outline = [
    ...Array.from({ length: 64 }, (_, i) => [i, 0] as [number, number]),
    [63, 30],
    [0, 30],
  ];
  const multiArea = (multi: any[]) =>
    multi.reduce(
      (sum, polygon) =>
        sum +
        polygon.reduce(
          (n: number, ring: number[][], index: number) =>
            n +
            (index ? -1 : 1) *
              Math.abs(
                ring.reduce((s, a, i) => {
                  const b = ring[(i + 1) % ring.length];
                  return s + a[0] * b[1] - a[1] * b[0];
                }, 0) / 2,
              ),
          0,
        ),
      0,
    );
  for (const shape of [frame, notch, dense, collinear]) {
    const cells = convexPolygons(shape);
    const actual = polygonClipping.union(...(cells.map((c) => [c]) as [any, ...any[]]));
    const expected: any = [shape.outline, ...shape.holes];
    assert.ok(multiArea(polygonClipping.xor(actual, expected)) < 1e-6);
    for (let i = 0; i < cells.length; i++) {
      for (let j = i + 1; j < cells.length; j++) {
        assert.ok(multiArea(polygonClipping.intersection([cells[i]], [cells[j]])) < 1e-6);
      }
    }
  }
  assert.equal(
    convexPolygons(frame).length,
    4,
    'rectangular ring should use four exact convex regions instead of eight triangles',
  );
});

test('physics settings persist, undo and reject stale or invalid updates; check overrides remain read-only', async () => {
  const engine = new EditorEngine();
  const projectId = (await engine.execute('kap_project_create', { name: '物理设置' })).id;
  const run = (name: string, args: Record<string, unknown> = {}) =>
    manufacturingExecute(engine, name, { projectId, ...args }, () => {});
  assert.deepEqual((await run('kap_physics_settings_get')).physics, DEFAULT_PHYSICS);
  const revision = engine.getProject(projectId).revision;
  await run('kap_physics_settings_set', {
    expectedRevision: revision,
    changes: { durationSec: 1, groundYmm: -2 },
  });
  const saved = engine.getProject(projectId);
  assert.equal(saved.physics!.groundYmm, -2);
  const restored = new EditorEngine();
  await restored.execute('kap_project_import_data', { project: JSON.parse(JSON.stringify(saved)) });
  assert.deepEqual(restored.getProject(projectId).physics, saved.physics);
  await assert.rejects(
    run('kap_physics_settings_set', { expectedRevision: revision, changes: { friction: 0.4 } }),
    /版本/,
  );
  await assert.rejects(run('kap_physics_settings_set', { changes: { durationSec: 0 } }), /物理参数/);
  await assert.rejects(
    engine.execute('kap_project_update', {
      projectId,
      changes: { physics: { ...saved.physics, rotationThresholdDeg: 0 } },
    }),
  );
  assert.deepEqual(engine.getProject(projectId), saved);
  await engine.execute('kap_history_undo', { projectId });
  assert.equal(engine.getProject(projectId).physics, undefined);
  const p = createProject('阈值覆盖');
  p.parts = [part(p, 'fall', [0, 11, 0])];
  const strict = await simulateGravity(makePhysicsInput(p, { durationSec: 1 }));
  const relaxed = await simulateGravity(
    makePhysicsInput(p, { durationSec: 1, displacementThresholdMm: 20, dropThresholdMm: 20 }),
  );
  assert.equal(strict.passed, false);
  assert.equal(relaxed.passed, true);
  assert.equal(p.physics, undefined);
});
function part(
  p: Project,
  id: string,
  position: Vec3,
  rotation: Vec3 = [-90, 0, 0],
  w = 100,
  h = 80,
  thickness = 2,
): Part {
  return {
    id,
    name: id,
    code: id,
    outline: rectangle(-w / 2, -h / 2, w, h),
    holes: [],
    thickness,
    position,
    rotation,
    moduleId: null,
    materialId: p.materials[0].id,
    visible: true,
    locked: false,
    notes: '',
  };
}
test('real gravity keeps a resting sheet stable without pinning it', async () => {
  const p = createProject('稳定平板');
  p.parts = [part(p, 'base', [0, 1, 0])];
  const before = JSON.stringify(p);
  const r = await simulateGravity(makePhysicsInput(p, { durationSec: 1 }));
  assert.equal(r.passed, true, JSON.stringify(r.parts));
  assert.equal(r.bodyCount, 1);
  assert.equal(r.colliderCount, 1);
  assert.ok(r.maxDisplacementMm < 0.5);
  assert.equal(JSON.stringify(p), before);
});
test('all hidden/locked parts fall and failed parts are attributed to their actual modules', async () => {
  const p = createProject('悬空模块');
  p.modules = [{ id: 'roof', name: '屋顶模块', color: '#888888', notes: '', partIds: ['floating'] }];
  const f = part(p, 'floating', [0, 101, 0]);
  f.moduleId = 'roof';
  f.visible = false;
  f.locked = true;
  p.parts = [part(p, 'base', [200, 1, 0]), f];
  const r = await simulateGravity(makePhysicsInput(p, { durationSec: 1 }));
  assert.equal(r.passed, false);
  assert.equal(r.checkedHiddenParts, 1);
  assert.equal(r.checkedLockedParts, 1);
  assert.ok(r.parts.find((x) => x.partId === 'floating')!.maxDropMm > 95);
  assert.equal(r.modules.find((m) => m.moduleId === 'roof')!.failed, true);
  assert.deepEqual(r.modules.find((m) => m.moduleId === 'roof')!.movedPartIds, ['floating']);
  assert.ok(r.diagnostics.some((d) => d.code === 'PHYSICS_FAILED'));
});
test('compound convex geometry keeps true holes open to falling bodies', async () => {
  const p = createProject('穿孔检验');
  const frame = part(p, 'frame', [0, 10, 0], [-90, 0, 0], 100, 100, 20);
  frame.holes = [rectangle(-18, -18, 36, 36)];
  p.parts = [frame, part(p, 'drop', [0, 80, 0], [-90, 0, 0], 15, 15, 2)];
  assert.ok(convexPrisms(frame).length > 1);
  const r = await simulateGravity(makePhysicsInput(p, { durationSec: 1 }));
  const dropped = r.parts.find((x) => x.partId === 'drop')!;
  assert.ok(
    dropped.finalPosition[1] < 3,
    `hole was filled or sheet failed to pass: y=${dropped.finalPosition[1]}`,
  );
  assert.ok(dropped.maxDropMm > 75);
});
test('rotation displacement is measured at all outer vertices, even when the part origin hardly moves', async () => {
  const p = createProject('转动位移检验');
  const standing = part(p, 'wall', [0, 0.3, 0], [0, 0, 3], 10, 100);
  standing.outline = rectangle(-5, 0, 10, 100);
  p.parts = [standing];
  const r = await simulateGravity(makePhysicsInput(p, { durationSec: 2 }));
  assert.equal(r.passed, false);
  assert.ok(r.maxDisplacementMm > 5);
  assert.ok(Math.hypot(...r.parts[0].finalPosition) < 1, JSON.stringify(r.parts));
});
function gluedProject() {
  const p = createProject('胶接检验');
  const base = part(p, 'base', [0, 1, 0], [-90, 0, 0], 140, 100);
  const column = part(p, 'column', [0, 2, 0], [0, 0, 0], 20, 50);
  const roof = part(p, 'roof', [30, 53, 0], [-90, 0, 0], 80, 70);
  column.outline = rectangle(-10, 0, 20, 50);
  p.parts = [base, column, roof];
  p.joints = [
    {
      id: 'glue1',
      name: '底座胶接',
      type: 'glue',
      partA: 'base',
      partB: 'column',
      anchorA: [0, 0, 1],
      anchorB: [0, 0, 0],
      clearance: 0.15,
      notes: '',
    },
    {
      id: 'glue2',
      name: '屋顶胶接',
      type: 'glue',
      partA: 'column',
      partB: 'roof',
      anchorA: [0, 50, 0],
      anchorB: [-30, 0, -1],
      clearance: 0.15,
      notes: '',
    },
  ];
  return p;
}
test('explicit valid glue fixes relative poses while tab metadata never welds separate pieces', async () => {
  const p = gluedProject();
  const r = await simulateGravity(makePhysicsInput(p, { durationSec: 1 }));
  assert.equal(r.fixedGlueCount, 2);
  assert.equal(r.passed, true, JSON.stringify(r.parts));
  p.joints[1].type = 'tab-slot';
  const loose = await simulateGravity(makePhysicsInput(p, { durationSec: 2 }));
  assert.equal(loose.fixedGlueCount, 1);
  assert.ok(loose.parts.find((x) => x.partId === 'roof')!.failed);
});
test('invalid remote glue anchors do not freeze a floating sheet', async () => {
  const p = createProject('无效胶接');
  p.parts = [part(p, 'base', [0, 1, 0]), part(p, 'floating', [0, 100, 0])];
  p.joints = [
    {
      id: 'bad',
      name: '隔空胶水',
      type: 'glue',
      partA: 'base',
      partB: 'floating',
      anchorA: [500, 500, 0],
      anchorB: [500, 500, 0],
      clearance: 0.1,
      notes: '',
    },
  ];
  const r = await simulateGravity(makePhysicsInput(p, { durationSec: 1 }));
  assert.equal(r.fixedGlueCount, 0);
  assert.equal(r.passed, false);
  assert.ok(r.diagnostics.some((d) => d.code === 'PHYSICS_GLUE_NOT_APPLIED'));
});
test('invalid settings still fail and more than 1000 physical bodies are simulated without a count gate', async () => {
  const p = createProject('参数检验');
  p.parts = [part(p, 'base', [0, 1, 0])];
  await assert.rejects(() => simulateGravity(makePhysicsInput(p, { durationSec: 0 })), /物理参数/);
  p.parts = Array.from({ length: 1001 }, (_, i) =>
    part(p, `P${i}`, [(i % 32) * 10, 1, Math.floor(i / 32) * 10], [-90, 0, 0], 5, 5),
  );
  p.parts[1000].position[1] = 11;
  p.parts[1000].visible = false;
  p.parts[1000].locked = true;
  const result = await simulateGravity(makePhysicsInput(p, { durationSec: 0.5 }));
  assert.equal(result.bodyCount, 1001);
  assert.equal(result.passed, false);
  assert.ok(result.parts.find((p) => p.partId === 'P1000')!.maxDropMm > 5);
  assert.equal(result.checkedHiddenParts, 1);
  assert.equal(result.checkedLockedParts, 1);
  assert.equal(DEFAULT_PHYSICS.displacementThresholdMm, 5);
});

test('large cyclic glue graphs stay one moving compound body and cannot numerically explode', async () => {
  const p = createProject('大规模胶接闭环');
  const base = part(p, 'base', [0, 1, 0], [-90, 0, 0], 200, 130);
  const roof = part(p, 'roof', [0, 33, 0], [-90, 0, 0], 180, 110);
  p.parts = [base, roof];
  for (let i = 0; i < 80; i++) {
    const x = ((i % 10) - 4.5) * 16;
    const z = (Math.floor(i / 10) - 3.5) * 12;
    const id = 'column' + i;
    const c = part(p, id, [x, 2, z], [0, 0, 0], 0.3, 30);
    c.outline = rectangle(-0.15, 0, 0.3, 30);
    p.parts.push(c);
    p.joints.push(
      {
        id: 'b' + i,
        name: '底部胶接',
        type: 'glue',
        partA: 'base',
        partB: id,
        anchorA: [x, -z, 1],
        anchorB: [0, 0, 0],
        clearance: 0.15,
        notes: '',
      },
      {
        id: 'r' + i,
        name: '顶部胶接',
        type: 'glue',
        partA: id,
        partB: 'roof',
        anchorA: [0, 30, 0],
        anchorB: [x, -z, -1],
        clearance: 0.15,
        notes: '',
      },
    );
  }
  const before = JSON.stringify(p);
  const r = await simulateGravity(makePhysicsInput(p, { durationSec: 3 }));
  assert.equal(r.fixedGlueCount, 160);
  assert.equal(r.rigidBodyCount, 1);
  assert.equal(r.assemblies.length, 1);
  assert.equal(r.passed, true);
  assert.ok(r.maxDisplacementMm < 0.5, JSON.stringify(r.assemblies));
  assert.equal(JSON.stringify(p), before);
  const initialDistance = Math.hypot(...base.position.map((v, i) => v - roof.position[i]));
  const a = r.parts.find((p) => p.partId === 'base')!;
  const b = r.parts.find((p) => p.partId === 'roof')!;
  assert.ok(
    Math.abs(Math.hypot(...a.finalPosition.map((v, i) => v - b.finalPosition[i])) - initialDistance) < 0.0001,
  );
});
test('unsupported glued assembly falls as a whole, while raising its supporting ground preserves stability', async () => {
  const p = gluedProject();
  for (const part of p.parts) {
    part.position[1] += 100;
  }
  const falling = await simulateGravity(makePhysicsInput(p, { durationSec: 1 }));
  assert.equal(falling.rigidBodyCount, 1);
  assert.equal(falling.passed, false);
  assert.ok(falling.maxDropMm > 95);
  assert.ok(falling.parts.every((p) => p.motionKind === 'rigid-assembly'));
  assert.ok(falling.diagnostics.some((d) => d.code === 'PHYSICS_INITIAL_FLOATING'));
  assert.ok(falling.diagnostics.some((d) => d.code === 'PHYSICS_ASSEMBLY_MOVED'));
  const supported = await simulateGravity(makePhysicsInput(p, { durationSec: 1, groundYmm: 100 }));
  assert.equal(supported.passed, true);
  assert.ok(supported.maxDisplacementMm < 0.5);
});
test('initial ground penetration is an invalid setup, and large fit clearance cannot weld remote pieces', async () => {
  const p = createProject('初始条件');
  p.parts = [part(p, 'base', [0, 0, 0])];
  await assert.rejects(
    simulateGravity(makePhysicsInput(p)),
    (e: any) => e.code === 'PHYSICS_GROUND_INTERSECTION',
  );
  p.parts[0].position[1] = 1;
  p.parts.push(part(p, 'remote', [0, 40, 0]));
  p.joints = [
    {
      id: 'remote',
      name: '远距离错误胶接',
      type: 'glue',
      partA: 'base',
      partB: 'remote',
      anchorA: [0, 0, 1],
      anchorB: [0, 0, -1],
      clearance: 1000,
      notes: '',
    },
  ];
  const r = await simulateGravity(makePhysicsInput(p, { durationSec: 1 }));
  assert.equal(r.fixedGlueCount, 0);
  assert.equal(r.rigidBodyCount, 2);
  assert.ok(r.parts.find((p) => p.partId === 'remote')!.failed);
});

test('wall-clock time beyond sixty seconds does not terminate a physics run', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(performance, 'now');
  const realNow = performance.now.bind(performance);
  let elapsed = 0;
  Object.defineProperty(performance, 'now', {
    configurable: true,
    value: () => realNow() + (elapsed += 5000),
  });
  try {
    const p = createProject('无强制墙钟超时');
    p.parts = [part(p, 'resting', [0, 1, 0])];
    const r = await simulateGravity(makePhysicsInput(p, { durationSec: 3 }));
    assert.equal(r.passed, true);
    assert.equal(r.steps, 360);
    assert.ok(r.elapsedMs > 60000);
  } finally {
    if (descriptor) {
      Object.defineProperty(performance, 'now', descriptor);
    } else {
      delete (performance as any).now;
    }
  }
});
