import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../src/core/defaults';
import { normalizeRing, partBounds, rectangle } from '../src/core/geometry';
import type { Part, Project, Vec2, Vec3 } from '../src/core/types';
import {
  inspectSolidIntersections,
  inspectSolidPair,
  sweepSolidPair,
} from '../src/manufacturing/solid-inspection';
import { inspectAssemblyPaths } from '../src/manufacturing/assembly-paths';

function part(p: Project, i: number, position: Vec3 = [0, 0, 0]): Part {
  return {
    id: `P${i}`,
    code: `P${i}`,
    name: `片${i}`,
    outline: rectangle(-1, -1, 2, 2),
    holes: [],
    position,
    rotation: [0, 0, 0],
    thickness: 1,
    moduleId: null,
    materialId: p.materials[0].id,
    visible: true,
    locked: false,
    notes: '',
  };
}

test('over 20,000 exact cells and 80,000 profile vertices complete while a final hidden/locked collision is found', () => {
  const p = createProject('超旧几何上限');
  p.parts = Array.from({ length: 20001 }, (_, i) => part(p, i, [0, i * 3, 0]));
  p.parts[20000].position = [...p.parts[19999].position];
  p.parts[20000].visible = false;
  p.parts[20000].locked = true;
  const progress: number[] = [];
  const result = inspectSolidIntersections(p, (ratio) => progress.push(ratio));
  assert.equal(result.status, 'failed');
  assert.equal(result.intersectionPairCount, 1);
  assert.equal(result.pairs[0].partA, 'P19999');
  assert.equal(result.pairs[0].partB, 'P20000');
  assert.equal(result.partCount, 20001);
  assert.equal(result.candidatePairCount, 1);
  assert.equal(result.convexPairTests, 1);
  assert.equal(progress.at(-1), 1);
});

test('a 50,001-vertex convex outline is validated and inspected without vertex limits or argument-stack overflow', () => {
  const p = createProject('高精度轮廓');
  const a = part(p, 0);
  a.outline = Array.from(
    { length: 50001 },
    (_, i) =>
      [10000 * Math.cos((i * 2 * Math.PI) / 50001), 10000 * Math.sin((i * 2 * Math.PI) / 50001)] as Vec2,
  );
  p.parts = [a];
  assert.equal(normalizeRing(a.outline).length, 50001);
  assert.ok(partBounds(a).width > 19999);
  assert.equal(inspectSolidIntersections(p).status, 'passed');
  const crossed = a.outline.slice();
  [crossed[25000], crossed[25001]] = [crossed[25001], crossed[25000]];
  assert.throws(() => normalizeRing(crossed), /自交|自接触/);
  // A dense shape still has real material and cannot skip pair/sweep detection.
  a.outline = a.outline.filter((_, i) => i % 20 === 0);
  const b = part(p, 1);
  b.position = [0, 0, 0];
  assert.equal(inspectSolidPair(a, b).intersects, true);
  assert.equal(sweepSolidPair(b, a, [0, 0, 5]).intersects, true);
  b.position = [11000, 0, 0];
  assert.equal(inspectSolidPair(a, b).intersects, false);
});

test('more than 100,000 ordered assembly pairs complete with spatial pruning and a late blocker is not skipped', () => {
  const p = createProject('大装配序列');
  p.parts = Array.from({ length: 451 }, (_, i) => part(p, i, [i * 3, 0, 0]));
  p.steps = [
    {
      id: 'step',
      name: '逐片插入',
      partIds: p.parts.map((p) => p.id),
      direction: [0, 0, 1],
      distance: 5,
      duration: 1,
      notes: '',
      cameraId: null,
    },
  ];
  const clear = inspectAssemblyPaths(p);
  assert.equal(clear.status, 'passed');
  assert.equal(clear.checkedPairs, (451 * 450) / 2);
  p.parts[450].position = [...p.parts[449].position];
  p.parts[450].position[2] = -2;
  const blocked = inspectAssemblyPaths(p);
  assert.equal(blocked.status, 'failed');
  assert.ok(blocked.blockers.some((b) => b.movingPartId === 'P450' && b.obstaclePartId === 'P449'));
});

test('diagnostic memory is bounded without truncating collision testing or silently losing affected pieces', () => {
  const p = createProject('完全重叠');
  p.parts = Array.from({ length: 70 }, (_, i) => part(p, i));
  const r = inspectSolidIntersections(p);
  assert.equal(r.status, 'failed');
  assert.equal(r.intersectionPairCount, (70 * 69) / 2);
  assert.equal(r.pairs.length, 2000);
  assert.equal(r.omittedPairCount, 415);
  assert.equal(r.affectedPartIds.length, 70);
  assert.ok(r.diagnostics.some((d) => d.code === 'SOLID_INTERSECTION_SUMMARY'));
});
