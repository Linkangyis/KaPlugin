import test from 'node:test';
import { checkPhysics, clearPhysicsCache } from '../src/physics/check';
import type { PhysicsReport } from '../src/physics/types';
import { tightFitProject } from './fixtures/tight-fit';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createProject } from '../src/core/defaults';
import { rectangle } from '../src/core/geometry';
import type { Part, Vec3 } from '../src/core/types';
import { inspectSolidIntersections } from '../src/manufacturing/solid-inspection';
import { simulateGravity } from '../src/physics/simulate';
import { makePhysicsInput } from '../src/physics/types';

function stack(ids = ['b', 'c', 'a'], offset = 0, gap = 0) {
  const p = createProject('水平叠板');
  p.parts = ids.map((id, i): Part => ({
    id,
    code: 'P' + (i + 1),
    name: id,
    position: [i * offset, 2.5 + i * (5 + gap), 0],
    rotation: [-90, 0, 0],
    thickness: 5,
    outline: rectangle(-28, -28, 56, 56),
    holes: [],
    materialId: p.materials[0].id,
    moduleId: null,
    visible: true,
    locked: false,
    notes: '',
  }));
  return p;
}
async function checkStack(p: ReturnType<typeof stack>, boxes: number) {
  const original = structuredClone(p);
  const result = await simulateGravity(
    makePhysicsInput(p, { durationSec: 3, friction: 0.6, densityKgM3: 700 }),
  );
  assert.deepEqual(p, original);
  assert.equal(result.status, 'passed', JSON.stringify(result.diagnostics));
  assert.equal(result.numerics?.boxCount, boxes);
  assert.equal(result.rigidBodyCount, p.parts.length);
  assert.equal(result.fixedGlueCount, 0);
  assert.equal(result.numerics?.integrationSteps, 1440);
  assert.ok(result.maxDisplacementMm < 0.08, JSON.stringify(result.parts));
  assert.equal(result.contactQuality?.toleranceMm, 0.02);
  assert.ok(result.contactQuality!.maxGroundPenetrationMm < 0.02);
  const finalParts = p.parts.map((part, i) => {
    const movement = result.parts.find((x) => x.partId === part.id)!;
    const euler = new THREE.Euler().setFromQuaternion(
      new THREE.Quaternion(...movement.finalRotationQuaternion).normalize(),
      'XYZ',
    );
    const rotation = [euler.x, euler.y, euler.z].map(THREE.MathUtils.radToDeg) as Vec3;
    assert.ok(Math.abs(movement.finalPosition[1] - (2.5 + 5 * i)) < 0.02, JSON.stringify(movement));
    return { ...part, position: movement.finalPosition, rotation };
  });
  // Recheck without the broad-phase reporting threshold. A swap must not
  // disappear merely because the final pair is separated again.
  const report = inspectSolidIntersections({ parts: finalParts }, undefined, { toleranceMm: 0 });
  assert.notEqual(report.status, 'error');
  assert.ok(report.maxPenetrationMm! < 0.02, JSON.stringify(report.pairs));
}
test('free 56 × 56 × 5 mm stacks keep their order for every solver ID permutation, gaps and offsets', async () => {
  for (const ids of ['bca', 'abc', 'acb', 'bac', 'cab', 'cba']) {
    await checkStack(stack(ids.split('')), 3);
  }
  await checkStack(stack(undefined, 1), 3);
  await checkStack(stack(undefined, 0, 0.01), 3);
});

function physicalData(r: PhysicsReport) {
  const c = structuredClone(r);
  delete c.cache;
  c.elapsedMs = 0;
  if (c.contactQuality) {
    c.contactQuality.elapsedMs = 0;
  }
  return c;
}
test('re-evaluating limits replays exact peak crossings, module and glue failures in both directions', async () => {
  for (const p of [stack(), tightFitProject()]) {
    clearPhysicsCache();
    for (const part of p.parts) {
      part.position[1] += 16;
    }
    const limits = {
      durationSec: 0.5,
      dropThresholdMm: 40,
      displacementThresholdMm: 40,
      rotationThresholdDeg: 65,
    };
    const initial = await checkPhysics(p, { settings: limits });
    assert.equal(initial.status, 'passed', JSON.stringify(initial.diagnostics));
    if (p.parts.length === 3) {
      for (const part of initial.parts) {
        assert.ok(Math.abs(part.maxDropMm - 16) < 0.1);
        assert.ok(Math.abs(part.finalPosition[1] - (2.5 + 5 * (Number(part.code.slice(1)) - 1))) < 0.02);
      }
    }
    for (const threshold of [4, 9, 50, 1, 40]) {
      const settings = { ...limits, dropThresholdMm: threshold, displacementThresholdMm: threshold + 2 };
      p.revision++;
      const reused = await checkPhysics(p, { settings });
      assert.equal(reused.cache?.trajectoryReused, true);
      const direct = await simulateGravity(makePhysicsInput(p, settings));
      assert.deepEqual(physicalData(reused), physicalData(direct));
      reused.parts[0].failed = !reused.parts[0].failed;
    }
    const changed = await checkPhysics(p, { settings: { ...limits, friction: 0.56 } });
    assert.equal(changed.cache?.hit, false);
    assert.ok(!changed.cache?.trajectoryReused);
  }
  clearPhysicsCache();
});
test('coincident checks share a single trajectory while cancellation and returned data remain independent', async () => {
  clearPhysicsCache();
  const p = stack();
  const controller = new AbortController();
  const first = checkPhysics(p, { signal: controller.signal });
  const second = checkPhysics(p);
  const third = checkPhysics(p);
  controller.abort();
  const [cancelled, a, b] = await Promise.all([first, second, third]);
  assert.equal(cancelled.error?.code, 'PHYSICS_CANCELLED');
  assert.equal(a.cache?.shared, true);
  assert.equal(b.cache?.shared, true);
  assert.equal(a.passed, true);
  assert.deepEqual(physicalData(a), physicalData(b));
  a.parts.length = 0;
  assert.equal(b.parts.length, 3);
  assert.equal((await checkPhysics(p)).parts.length, 3);
  clearPhysicsCache();
});
test('rotation, displaced local origins and matching perforations keep support and holes', async () => {
  const p = stack();
  for (const part of p.parts) {
    part.outline = rectangle(-18, -33, 56, 56);
    part.position[0] = -10;
    part.position[2] = -5;
  }
  await checkStack(p, 3);
  const turned = stack();
  for (const part of turned.parts) {
    part.outline = part.outline.map(([x, y]) => [(x - y) * Math.SQRT1_2, (x + y) * Math.SQRT1_2]);
  }
  await checkStack(turned, 3);
  const perforated = stack();
  for (const part of perforated.parts) {
    part.holes = [rectangle(-4, -4, 8, 8)];
  }
  await checkStack(perforated, 0);
});
test('an unsupported plate next to a stable stack must fall, even with a valid final contact', async () => {
  const p = stack();
  p.parts[2].position = [72, 42.5, 0];
  const r = await simulateGravity(makePhysicsInput(p, { durationSec: 0.5 }));
  assert.equal(r.passed, false);
  const dropped = r.parts.find((m) => m.code === 'P3')!;
  assert.ok(dropped.failed && dropped.maxDropMm > 39);
  assert.ok(r.parts.filter((m) => m.code !== 'P3').every((m) => !m.failed));
});
