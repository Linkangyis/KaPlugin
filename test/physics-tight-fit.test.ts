import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../src/core/defaults';
import { jointCheck, localToWorld, rectangle } from '../src/core/geometry';
import { inspectConnections } from '../src/manufacturing/connection-inspection';
import { inspectSolidIntersections } from '../src/manufacturing/solid-inspection';
import { simulateGravity } from '../src/physics/simulate';
import { makePhysicsInput } from '../src/physics/types';
import { tightFitProject, rebasePartOrigins, finalPhysicsProject } from './fixtures/tight-fit';

test('1.5 mm tongues support a removable beam in 1.55 mm closed slots without artificial welds', async () => {
  const p = tightFitProject();
  const before = JSON.stringify(p);
  assert.equal(inspectSolidIntersections(p).status, 'passed');
  const connections = inspectConnections(p);
  assert.equal(connections.invalidJoints.length, 0, JSON.stringify(connections.diagnostics));
  assert.ok(p.joints.every((j) => jointCheck(p, j).aligned));
  const report = await simulateGravity(makePhysicsInput(p));
  const beam = report.parts.find((a) => a.partId === 'beam')!;
  assert.equal(report.passed, true, JSON.stringify(report.parts));
  assert.equal(report.fixedGlueCount, 3);
  assert.equal(report.contactConnectionCount, 3);
  assert.equal(report.rigidBodyCount, 2);
  assert.equal(beam.motionKind, 'individual');
  assert.ok(beam.maxDisplacementMm < 0.5, JSON.stringify(beam));
  assert.equal(report.steps, 360);
  assert.equal(report.stepSeconds, 1 / 120);
  assert.equal(report.simulatedSeconds, 3);
  const final = inspectSolidIntersections(finalPhysicsProject(p, report));
  assert.ok(Math.max(0, ...final.pairs.map((a) => a.penetrationMm)) < 0.02, JSON.stringify(final.pairs));
  assert.equal(JSON.stringify(p), before);
});

test('a different local origin preserves the same tight-fit support and world-space motion', async () => {
  const p = tightFitProject();
  const rebased = rebasePartOrigins(p);
  for (const [i, part] of p.parts.entries()) {
    for (const [v, point] of part.outline.entries()) {
      const a = localToWorld(part, [...point, 0]);
      const b = localToWorld(rebased.parts[i], [...rebased.parts[i].outline[v], 0]);
      assert.ok(Math.hypot(...a.map((x, k) => x - b[k])) < 1e-9);
    }
  }
  const normal = await simulateGravity(makePhysicsInput(p));
  const shifted = await simulateGravity(makePhysicsInput(rebased));
  assert.equal(normal.passed, true, JSON.stringify(normal.parts));
  assert.equal(shifted.passed, true, JSON.stringify(shifted.parts));
  const a = finalPhysicsProject(p, normal);
  const b = finalPhysicsProject(rebased, shifted);
  for (const [i, part] of a.parts.entries()) {
    for (const [v, point] of part.outline.entries()) {
      const wa = localToWorld(part, [...point, 0]);
      const wb = localToWorld(b.parts[i], [...b.parts[i].outline[v], 0]);
      assert.ok(
        Math.hypot(...wa.map((x, k) => x - wb[k])) < 0.1,
        `local-origin-dependent final motion: ${part.code}`,
      );
    }
  }
  const final = inspectSolidIntersections(b);
  assert.ok(Math.max(0, ...final.pairs.map((a) => a.penetrationMm)) < 0.02, JSON.stringify(final.pairs));
});

test('a physically withdrawn beam falls even when its old tab-slot records remain', async () => {
  const p = tightFitProject();
  p.parts.find((a) => a.id === 'beam')!.position[2] -= 3;
  assert.ok(p.joints.filter((j) => j.type === 'tab-slot').every((j) => !jointCheck(p, j).aligned));
  const report = await simulateGravity(makePhysicsInput(p));
  const beam = report.parts.find((a) => a.partId === 'beam')!;
  assert.equal(report.passed, false);
  assert.equal(beam.failed, true);
  assert.ok(beam.maxDropMm > 20, JSON.stringify(beam));
  assert.equal(report.fixedGlueCount, 3);
  assert.equal(report.rigidBodyCount, 2);
  assert.equal(beam.motionKind, 'individual');
});

test('millimetre-scale solving keeps real gravity: an unsupported plate falls about 1.226 m in half a second', async () => {
  const p = createProject('自由落体单位基准');
  p.parts.push({
    id: 'free',
    code: 'free',
    name: 'free',
    outline: rectangle(-10, -10, 20, 20),
    holes: [],
    thickness: 1.5,
    position: [0, 2000, 0],
    rotation: [-90, 0, 0],
    moduleId: null,
    materialId: p.materials[0].id,
    visible: true,
    locked: false,
    notes: '',
  });
  const report = await simulateGravity(makePhysicsInput(p, { durationSec: 0.5 }));
  const body = report.parts[0];
  const analyticDrop = 0.5 * 9810 * 0.5 ** 2;
  assert.equal(report.passed, false);
  assert.equal(body.failed, true);
  assert.ok(Math.abs(body.maxDropMm - analyticDrop) < analyticDrop * 0.01, JSON.stringify(body));
  assert.ok(body.finalPosition[1] > 700);
  assert.equal(report.fixedGlueCount, 0);
});
