import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { OBB } from 'three/addons/math/OBB.js';
import { createProject } from '../src/core/defaults';
import { rectangle } from '../src/core/geometry';
import type { Part, Project, Vec3 } from '../src/core/types';
import {
  inspectSolidIntersections,
  inspectSolidPair,
  sweepSolidPair,
  SOLID_TOLERANCE_MM,
} from '../src/manufacturing/solid-inspection';

function part(
  p: Project,
  id: string,
  position: Vec3 = [0, 0, 0],
  rotation: Vec3 = [0, 0, 0],
  width = 20,
  height = 20,
  thickness = 2,
): Part {
  return {
    id,
    name: id,
    code: id,
    outline: rectangle(-width / 2, -height / 2, width, height),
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
const near = (a: number, b: number, epsilon = 1e-7) => assert.ok(Math.abs(a - b) < epsilon, `${a} != ${b}`);

test('static inspection distinguishes material contact, 0.02 mm penetration, complete coincidence and containment', () => {
  const p = createProject('静态精度');
  const a = part(p, 'A');
  const b = part(p, 'B', [0, 0, 2]);
  p.parts = [a, b];
  assert.equal(inspectSolidIntersections(p).status, 'passed');
  near(inspectSolidPair(a, b).distanceMm, 0);
  b.position[2] = 1.98;
  let r = inspectSolidIntersections(p);
  assert.equal(r.status, 'failed');
  near(r.pairs[0].penetrationMm, 0.02);
  assert.equal(r.pairs[0].partB, 'B');
  b.position[2] = 0;
  r = inspectSolidIntersections(p);
  near(r.pairs[0].penetrationMm, 2);
  b.outline = rectangle(-2, -2, 4, 4);
  b.thickness = 0.5;
  const contained = inspectSolidPair(a, b);
  assert.equal(contained.intersects, true);
  near(contained.penetrationMm, 1.25);
  assert.equal(SOLID_TOLERANCE_MM, 0.001);
});

test('orthogonal and tilted thick sheets intersect, independent of visibility, locks and glue groups', () => {
  const p = createProject('三维厚度');
  const a = part(p, 'A');
  const b = part(p, 'B', [0, 0, 0], [0, 90, 0]);
  a.visible = false;
  b.locked = true;
  a.moduleId = b.moduleId = 'glued';
  p.parts = [a, b];
  p.modules = [{ id: 'glued', name: '胶接组', color: '#aaa', partIds: ['A', 'B'], notes: '' }];
  p.joints = [
    {
      id: 'J',
      name: '胶接',
      type: 'glue',
      partA: 'A',
      partB: 'B',
      anchorA: [0, 0, 0],
      anchorB: [0, 0, 0],
      clearance: 0,
      notes: '',
    },
  ];
  let report = inspectSolidIntersections(p);
  assert.equal(report.pairs.length, 1);
  assert.equal(report.pairs[0].moduleA, 'glued');
  assert.ok(report.pairs[0].penetrationMm > 1);
  b.rotation = [24, 39, 18];
  report = inspectSolidIntersections(p);
  assert.equal(report.status, 'failed');
  assert.ok(report.pairs[0].penetrationMm > 1);
});

test('overlapping world AABBs alone do not produce a collision', () => {
  const p = createProject('SAT消除误报');
  const a = part(p, 'A', [0, 0, 0], [0, 0, 45], 30, 2);
  const b = part(p, 'B', [-2.2, 2.2, 0], [0, 0, 45], 30, 2);
  p.parts = [a, b];
  const report = inspectSolidIntersections(p);
  assert.equal(report.candidatePairCount, 1);
  assert.equal(report.status, 'passed');
  near(inspectSolidPair(a, b).distanceMm, Math.sqrt(2) * 2.2 - 2);
});

test('true hole allows an orthogonal tab with 0.15 mm clearance, and undersized hole is rejected', () => {
  const p = createProject('真实插孔');
  const host = part(p, 'host');
  const tab = part(p, 'tab', [0, 0, 0], [0, 90, 0], 20, 10);
  host.holes = [rectangle(-1.075, -5.075, 2.15, 10.15)];
  p.parts = [host, tab];
  assert.equal(inspectSolidIntersections(p).status, 'passed');
  const pair = inspectSolidPair(host, tab);
  assert.equal(pair.intersects, false);
  near(pair.distanceMm, 0.075);
  assert.equal(pair.contact, true);
  assert.equal(
    sweepSolidPair(tab, host, [0, 0, 30]).intersects,
    false,
    'tab insertion must remain inside the real hole for the complete continuous path',
  );
  host.holes = [rectangle(-0.98, -5.075, 1.96, 10.15)];
  assert.equal(inspectSolidIntersections(p).status, 'failed');
  assert.equal(sweepSolidPair(tab, host, [0, 0, 30]).intersects, true);
});

test('a concave edge notch remains empty and catches a plate shifted into its shoulder', () => {
  const p = createProject('真实开槽');
  const host = part(p, 'host');
  const insert = part(p, 'insert', [0, 6, 0], [0, 0, 0], 3, 7);
  host.outline = [
    [-10, -10],
    [10, -10],
    [10, 10],
    [2, 10],
    [2, 0],
    [-2, 0],
    [-2, 10],
    [-10, 10],
  ];
  p.parts = [host, insert];
  assert.equal(inspectSolidIntersections(p).status, 'passed');
  near(inspectSolidPair(host, insert).distanceMm, 0.5);
  insert.position[0] = 0.52;
  assert.equal(inspectSolidIntersections(p).status, 'failed');
  near(inspectSolidPair(host, insert).penetrationMm, 0.02);
});

test('distance query gives actual Euclidean corner distance and respects contact tolerance', () => {
  const p = createProject('距离');
  const a = part(p, 'A', [0, 0, 0], [0, 0, 0], 2, 2, 2);
  const b = part(p, 'B', [5, 6, 2], [0, 0, 0], 2, 2, 2);
  let r = inspectSolidPair(a, b, { contactToleranceMm: 4.99 });
  near(r.distanceMm, 5);
  assert.equal(r.contact, false);
  assert.equal(inspectSolidPair(a, b, { contactToleranceMm: 5 }).contact, true);
  b.position = [0, 0, 2.02];
  r = inspectSolidPair(a, b);
  near(r.distanceMm, 0.02);
  assert.equal(r.intersects, false);
});

test('continuous swept SAT detects a thin obstruction between endpoints, while ending in contact is allowed', () => {
  const p = createProject('连续扫掠');
  const obstacle = part(p, 'obstacle', [0, 0, 0], [0, 0, 0], 20, 20, 0.1);
  const moving = part(p, 'moving', [0, 0, -100], [0, 0, 0], 2, 2, 0.1);
  assert.equal(inspectSolidPair(moving, obstacle).intersects, false);
  const sweep = sweepSolidPair(moving, obstacle, [0, 0, 200]);
  assert.equal(sweep.intersects, true);
  assert.ok(sweep.firstT! > 0.49 && sweep.firstT! < 0.5);
  assert.ok(sweep.lastT! > 0.5 && sweep.lastT! < 0.51);
  moving.position[2] = 0.1;
  assert.equal(sweepSolidPair(moving, obstacle, [0, 0, 100]).intersects, false);
  moving.position[2] = 0.08;
  assert.equal(sweepSolidPair(moving, obstacle, [0, 0, 100]).intersects, true);
});

test('swept detection handles a tilted obstruction and separates non-contiguous collision intervals', () => {
  const p = createProject('扫掠孔槽');
  const frame = part(p, 'frame', [0, 0, 0], [0, 0, 0], 20, 20, 2);
  const moving = part(p, 'moving', [15, 0, 0], [0, 0, 0], 1, 1, 1);
  frame.holes = [rectangle(-5, -5, 10, 10)];
  const sweep = sweepSolidPair(moving, frame, [-30, 0, 0]);
  assert.equal(sweep.intersects, true);
  assert.equal(sweep.intervals.length, 2);
  frame.rotation = [0, 35, 0];
  assert.equal(
    sweepSolidPair(moving, frame, [-30, 0, 0]).intersects,
    false,
    'a thin moving plate can thread the tilted opening',
  );
  moving.thickness = 12;
  assert.equal(sweepSolidPair(moving, frame, [-30, 0, 0]).intersects, true);
});

test('cached geometry invalidates for changes and inspections never modify the source project', () => {
  const p = createProject('缓存');
  const a = part(p, 'A');
  const b = part(p, 'B', [0, 0, 2.1]);
  p.parts = [a, b];
  const before = JSON.stringify(p);
  inspectSolidIntersections(p);
  inspectSolidPair(a, b);
  sweepSolidPair(b, a, [0, 0, 30]);
  assert.equal(JSON.stringify(p), before);
  b.position[2] = 1.98;
  assert.equal(inspectSolidPair(a, b).intersects, true);
  b.position[2] = 2.1;
  assert.equal(inspectSolidPair(a, b).intersects, false);
  b.thickness = 2.4;
  assert.equal(inspectSolidIntersections(p).status, 'failed');
});

test('invalid profiles remain errors while more than 1000 parts and dense tilted contours complete exact checks', () => {
  const p = createProject('错误');
  const a = part(p, 'A');
  p.parts = [a];
  a.holes = [rectangle(-50, -50, 100, 100)];
  assert.equal(inspectSolidIntersections(p).status, 'error');
  a.holes = [];
  p.parts = Array.from({ length: 1001 }, (_, i) => ({ ...a, id: `p${i}`, position: [0, i * 25, 0] as Vec3 }));
  p.parts[1000].position = [...p.parts[999].position];
  const large = inspectSolidIntersections(p);
  assert.equal(large.status, 'failed');
  assert.equal(large.pairs.length, 1);
  assert.ok(large.pairs[0].partB === 'p1000' || large.pairs[0].partA === 'p1000');
  const dense = Array.from(
    { length: 512 },
    (_, i) => [20 * Math.cos((i * Math.PI) / 256), 20 * Math.sin((i * Math.PI) / 256)] as [number, number],
  );
  const b = part(p, 'B', [0, 0, 0], [24, 39, 18]);
  a.outline = dense;
  b.outline = dense;
  p.parts = [a, b];
  const denseResult = inspectSolidIntersections(p);
  assert.equal(denseResult.status, 'failed');
  assert.equal(denseResult.pairs.length, 1);
});

test('147 separated plates use broad-phase pruning without dropping any colliding pair', () => {
  const p = createProject('规模');
  p.parts = Array.from({ length: 147 }, (_, i) =>
    part(p, `P${i}`, [(i % 21) * 25, Math.floor(i / 21) * 25, 0]),
  );
  let r = inspectSolidIntersections(p);
  assert.equal(r.status, 'passed');
  assert.equal(r.convexPairTests, 0);
  p.parts[146].position = [...p.parts[145].position];
  r = inspectSolidIntersections(p);
  assert.equal(r.status, 'failed');
  assert.equal(r.pairs.length, 1);
  assert.ok(r.elapsedMs < 1000, `147 part check took ${r.elapsedMs}ms`);
});

test('rectangular solids agree with independent Three OBB tests across 200 deterministic arbitrary orientations', () => {
  const p = createProject('旋转实体核对');
  let seed = 78127;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 200; i++) {
    const a = part(
      p,
      'A',
      Array.from({ length: 3 }, () => random() * 12 - 6) as Vec3,
      Array.from({ length: 3 }, () => random() * 180) as Vec3,
      20,
      3,
      2,
    );
    const b = part(
      p,
      'B',
      Array.from({ length: 3 }, () => random() * 12 - 6) as Vec3,
      Array.from({ length: 3 }, () => random() * 180) as Vec3,
      20,
      3,
      2,
    );
    const obb = (v: Part) =>
      new OBB(
        new THREE.Vector3(...v.position),
        new THREE.Vector3(10, 1.5, 1),
        new THREE.Matrix3().setFromMatrix4(
          new THREE.Matrix4().makeRotationFromEuler(
            new THREE.Euler(...(v.rotation.map(THREE.MathUtils.degToRad) as Vec3)),
          ),
        ),
      );
    const result = inspectSolidPair(a, b);
    if (result.penetrationMm > SOLID_TOLERANCE_MM || result.distanceMm > SOLID_TOLERANCE_MM) {
      assert.equal(result.intersects, obb(a).intersectsOBB(obb(b), 1e-12), `pair ${i}`);
    }
  }
});

test('rotated contact at distant scene coordinates stays accurate to 0.02 mm and collinear contour vertices do not corrupt distance', () => {
  const p = createProject('数值稳定');
  const a = part(p, 'A', [1000000, -2000000, 3000000], [36, 72, 18]);
  const b = part(p, 'B', [0, 0, 0], [36, 72, 18]);
  const normal = new THREE.Vector3(0, 0, 1).applyEuler(
    new THREE.Euler(...(a.rotation.map(THREE.MathUtils.degToRad) as Vec3)),
  );
  b.position = new THREE.Vector3(...a.position).addScaledVector(normal, 1.98).toArray() as Vec3;
  near(inspectSolidPair(a, b).penetrationMm, 0.02, 1e-7);
  b.position = new THREE.Vector3(...a.position).addScaledVector(normal, 2.02).toArray() as Vec3;
  near(inspectSolidPair(a, b).distanceMm, 0.02, 1e-7);
  a.position = [0, 0, 0];
  a.rotation = [0, 0, 0];
  a.outline = [
    [-10, -10],
    [0, -10],
    [10, -10],
    [10, 10],
    [-10, 10],
  ];
  b.position = [0, 0, 3];
  b.rotation = [0, 0, 0];
  near(inspectSolidPair(a, b).distanceMm, 1);
});
