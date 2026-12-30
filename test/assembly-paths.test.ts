import test from 'node:test';
import assert from 'node:assert/strict';
import { createValidationDemo } from '../src/io/validation-demo';
import { inspectAssemblyPaths } from '../src/manufacturing/assembly-paths';
import { inspectAssembly } from '../src/manufacturing/assembly-inspection';

test('complete house has no interference and its prescribed assembly route is clear without editing the design', () => {
  const p = createValidationDemo();
  const before = JSON.stringify(p);
  const r = inspectAssembly(p);
  assert.equal(r.passed, true, JSON.stringify(r.diagnostics));
  assert.ok(r.paths!.checkedPairs > 0);
  assert.equal(JSON.stringify(p), before);
});
test('installing the roof before the walls blocks their continuous route even with a tiny animation offset', () => {
  const p = createValidationDemo();
  p.steps = [p.steps[0], p.steps[2], p.steps[1]];
  p.steps[2].distance = 0.00001;
  const r = inspectAssemblyPaths(p);
  assert.equal(r.status, 'failed');
  assert.ok(r.blockers.some((b) => b.obstaclePartId === 'house_roof'));
  assert.ok(r.blockers.every((b) => b.checkedDistanceMm > 20));
});
test('wrong insertion direction is blocked by the base and an unchecked part cannot be silently accepted', () => {
  const p = createValidationDemo();
  p.steps[1].direction = [0, -1, 0];
  const r = inspectAssemblyPaths(p);
  assert.equal(r.status, 'failed');
  assert.ok(r.blockers.some((b) => b.obstaclePartId === 'house_base'));
  p.steps = p.steps.slice(0, 1);
  const missing = inspectAssemblyPaths(p);
  assert.ok(missing.diagnostics.some((d) => d.code === 'ASSEMBLY_PATH_PART_UNCHECKED'));
});

test('grouping the entire product into one step cannot bypass roof-before-wall obstruction checks', () => {
  const p = createValidationDemo();
  const wallIds = [...p.steps[1].partIds];
  p.steps = [{ ...p.steps[0], partIds: ['house_base', 'house_roof', ...wallIds], distance: 0.00001 }];
  const before = JSON.stringify(p);
  const paths = inspectAssemblyPaths(p);
  assert.equal(paths.status, 'failed');
  assert.equal(paths.checkedPairs, 15);
  assert.ok(
    paths.blockers.some((b) => b.obstaclePartId === 'house_roof' && wallIds.includes(b.movingPartId)),
  );
  assert.ok(paths.blockers.every((b) => b.checkedDistanceMm > 20));
  const report = inspectAssembly(p);
  assert.equal(report.passed, false);
  assert.ok(report.diagnostics.some((d) => d.code === 'ASSEMBLY_PATH_BLOCKED'));
  assert.equal(JSON.stringify(p), before);
  p.steps[0].partIds = ['house_base', ...wallIds, 'house_roof'];
  const ordered = inspectAssembly(p);
  assert.equal(ordered.passed, true, JSON.stringify(ordered.diagnostics));
  assert.equal(ordered.paths!.checkedPairs, 15);
});

test('unknown step references fail even when every actual part has a complete clear path', () => {
  const p = createValidationDemo();
  p.steps[1].partIds.push('missing_part');
  const paths = inspectAssemblyPaths(p);
  assert.equal(paths.status, 'failed');
  assert.ok(
    paths.diagnostics.some((d) => d.code === 'ASSEMBLY_STEP_REFERENCE' && d.stepId === p.steps[1].id),
  );
  assert.equal(paths.blockers.length, 0);
  const report = inspectAssembly(p);
  assert.equal(report.passed, false);
  assert.ok(report.diagnostics.some((d) => d.code === 'ASSEMBLY_STEP_REFERENCE'));
});

test('repeating a part within a step or in a later step cannot imply a second unverified installation', () => {
  for (const sameStep of [true, false]) {
    const p = createValidationDemo();
    const duplicate = p.steps[1].partIds[0];
    const step = sameStep ? p.steps[1] : p.steps[2];
    step.partIds.push(duplicate);
    const paths = inspectAssemblyPaths(p);
    assert.equal(paths.status, 'failed');
    assert.ok(
      paths.diagnostics.some(
        (d) => d.code === 'PART_REPEATED_ASSEMBLY' && d.partId === duplicate && d.stepId === step.id,
      ),
    );
    assert.equal(inspectAssembly(p).passed, false);
  }
});
