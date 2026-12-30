import test from 'node:test';
import assert from 'node:assert/strict';
import { createValidationDemo } from '../src/io/validation-demo';
import { inspectProduction } from '../src/manufacturing/preflight';
import { exportProduction } from '../src/manufacturing/export-production';

test('complete preflight passes a manufacturable house and names every checked category', async () => {
  const p = createValidationDemo();
  const before = JSON.stringify(p);
  const report = await inspectProduction(p);
  assert.equal(report.valid, true, JSON.stringify(report.diagnostics));
  assert.equal(report.checks.length, 7);
  assert.ok(report.checks.every((c) => c.status === 'passed'));
  assert.ok(report.assembly?.paths?.checkedPairs);
  assert.equal(report.physics?.passed, true);
  assert.equal(JSON.stringify(p), before);
});
test('glue cannot conceal intersecting sheets; production export is blocked before rendering', async () => {
  const p = createValidationDemo();
  p.parts.find((p) => p.id === 'house_roof')!.position[1] -= 1;
  const report = await inspectProduction(p);
  assert.equal(report.valid, false);
  assert.ok(report.assembly!.solids!.pairs.length > 0);
  assert.equal(report.physics, null);
  assert.ok(report.checks.some((c) => c.id === 'physics' && c.status === 'skipped'));
  await assert.rejects(
    exportProduction(p, { includeTutorial: false }),
    (e: any) =>
      e.code === 'PRODUCTION_PREFLIGHT_FAILED' && e.details.preflight.assembly.solids.pairs.length > 0,
  );
});
test('missing connections, bad assembly order and lost part instructions independently block production', async () => {
  const disconnected = createValidationDemo();
  disconnected.joints = [];
  const a = await inspectProduction(disconnected);
  assert.equal(a.valid, false);
  assert.ok(a.diagnostics.some((d) => d.code === 'ASSEMBLY_DISCONNECTED'));
  const order = createValidationDemo();
  order.steps = [order.steps[0], order.steps[2], order.steps[1]];
  const b = await inspectProduction(order);
  assert.equal(b.valid, false);
  assert.ok(b.diagnostics.some((d) => d.code === 'ASSEMBLY_PATH_BLOCKED'));
  const omitted = createValidationDemo();
  omitted.steps[1].partIds = omitted.steps[1].partIds.slice(0, -1);
  const c = await inspectProduction(omitted);
  assert.equal(c.valid, false);
  assert.ok(c.diagnostics.some((d) => d.code === 'PART_WITHOUT_STEP'));
});
