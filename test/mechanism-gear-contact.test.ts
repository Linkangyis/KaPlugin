import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareGearPrismVolumes,
  gearContactFixture,
  runGearContactProbe,
} from '../scripts/mechanism-gear-contact-probe';
import { inspectSolidIntersections } from '../src/manufacturing/solid-inspection';

test('G0 actual paired gear fixture has explicit annular glue and no initial material overlap; wrong tooth phase fails', () => {
  const valid = gearContactFixture();
  const invalid = gearContactFixture(false, true);
  assert.equal(
    inspectSolidIntersections({ parts: valid.flatMap((item) => [...item.rotor.parts, ...item.frame.parts]) })
      .status,
    'passed',
  );
  const collisions = inspectSolidIntersections({ parts: invalid.map((item) => item.gear) });
  assert.equal(collisions.status, 'failed');
  assert.ok((collisions.maxPenetrationMm ?? 0) > 0.1);
});

test('G0 output is never independently driven: separated real gears remain still while only the input turns', async (t) => {
  const result = await runGearContactProbe({ separated: true, durationSec: 0.35 });
  assert.ok(result.inputAngleRad > 1.5, JSON.stringify(result));
  assert.ok(Math.abs(result.outputAngleRad) < 1e-8, JSON.stringify(result));
  assert.equal(result.gearContactSteps, 0);
  assert.ok(result.maxConstraintTranslationMm < 0.02);
  t.diagnostic(JSON.stringify(result));
});

test('G0 diagnostics reject tooth penetration even when the mean ratio is close, and report finite motor startup separately', async (t) => {
  // This verifies truthful fault reporting. It is NOT the positive transmission gate.
  // The current contact solver's failure must remain visible until repaired.
  const result = await runGearContactProbe({ durationSec: 0.45 });
  if (result.maxContactPenetrationMm > 0.02) {
    assert.ok(result.problems.includes('CONTACT_PENETRATION'));
  }
  if (result.maxSampledMaterialPenetrationMm > 0.02) {
    assert.ok(result.problems.includes('MATERIAL_PENETRATION'));
  }
  assert.ok(Number.isFinite(result.motorTracking.achievedFraction));
  assert.match(result.motorTracking.note, /reported separately/);
  assert.equal(result.physicsReliability, result.problems.length ? 'failed' : 'passed');
  assert.match(result.acceptance, /diagnostic only/);
  t.diagnostic(JSON.stringify(result));
});

test('G0 same manufactured prisms report actual Rapier hull/mesh volume error, without assuming explicit faces fix it', async (t) => {
  const results = await compareGearPrismVolumes();
  assert.deepEqual(
    results.map((result) => result.teeth),
    [20, 40],
  );
  for (const result of results) {
    assert.ok(result.hullRelativeError < 0.001, JSON.stringify(result));
    assert.ok(result.meshRelativeError < 0.001, JSON.stringify(result));
  }
  t.diagnostic(JSON.stringify(results));
});
