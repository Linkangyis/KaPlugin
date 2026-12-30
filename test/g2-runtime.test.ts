import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import type { Project } from '../src/core/types';
import { partQuaternion } from '../src/core/geometry';
import {
  prepareG2Runtime,
  prepareIsolatedG2Runtime,
  invalidateG2RuntimeCache,
} from '../src/mechanics/g2-runtime';
import { inspectG2Mechanism } from '../src/mechanics/g2-inspection';

const near = (a: number, b: number, eps = 1e-8) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);
import { internalProject, planetaryProject, profilePart, rackProject } from './fixtures/g2-projects';

test.afterEach(() => invalidateG2RuntimeCache());
test('selected scope rejects global-ID collisions, duplicate ownership and ignored gear members without blocking unrelated design drafts', async () => {
  const p = await internalProject();
  const duplicate = structuredClone(p);
  duplicate.materials[0].id = 'RING';
  await assert.rejects(() => prepareIsolatedG2Runtime(duplicate, 'actual-inner'), {
    code: 'G2_INVALID_REFERENCE',
  });
  const ownership = structuredClone(p);
  ownership.mechanics!.bodies.push({
    id: 'OTHER-DRAFT-BODY',
    name: 'draft',
    role: 'rotor',
    referencePartId: p.parts[0].id,
    partIds: [p.parts[0].id],
    fixedSourceJointIds: [],
  });
  await assert.rejects(() => prepareIsolatedG2Runtime(ownership, 'actual-inner'), {
    code: 'G2_PART_OWNERSHIP',
  });
  const extra = structuredClone(p);
  extra.mechanics!.gears.push({ ...extra.mechanics!.gears[0], id: 'IGNORED-GEAR' });
  extra.mechanics!.mechanisms[0].gearIds.push('IGNORED-GEAR');
  await assert.rejects(() => prepareIsolatedG2Runtime(extra, 'actual-inner'), {
    code: 'G2_COMPOSITE_UNSUPPORTED',
  });
  const draft = structuredClone(p);
  draft.mechanics!.g2!.internalMeshes.push({
    id: 'UNRELATED-DRAFT',
    name: 'unbound design',
    type: 'internal',
    pinionGearId: 'missing',
    internalGearId: 'missing-ring',
    phaseDifferenceRad: 0,
  });
  const runtime = await prepareIsolatedG2Runtime(draft, 'actual-inner');
  assert.equal(runtime.reset().poses.size, p.parts.length);
  runtime.dispose();
  const carrier = await planetaryProject();
  carrier.mechanics!.g2!.planetaries[0].carrierShaftId = 'SUN-SHAFT';
  await assert.rejects(() => prepareIsolatedG2Runtime(carrier, 'actual-planetary'), {
    code: 'G2_CARRIER_AXIS_MISMATCH',
  });
  const repeated = structuredClone(p);
  repeated.mechanics!.mechanisms[0].internalGearIds!.push('RING');
  await assert.rejects(() => prepareIsolatedG2Runtime(repeated, 'actual-inner'), {
    code: 'G2_INVALID_REFERENCE',
  });
  const fixedBinding = structuredClone(p);
  fixedBinding.mechanics!.g2!.fixedGearBindings.push({
    id: 'IGNORED-FIXED-BINDING',
    name: 'contradictory source',
    type: 'fixed-external-gear',
    gearId: 'PINION',
    fixedBodyId: 'frame0',
  });
  fixedBinding.mechanics!.mechanisms[0].fixedGearBindingIds = ['IGNORED-FIXED-BINDING'];
  await assert.rejects(() => prepareIsolatedG2Runtime(fixedBinding, 'actual-inner'), {
    code: 'G2_FIXED_GEAR_UNBOUND',
  });
});
test('actual board rack keeps real guide range and all layers; finite travel is certified without inventing a repeat', async () => {
  const p = await rackProject();
  const before = JSON.stringify(p);
  const runtime = await prepareIsolatedG2Runtime(p, 'actual-rack');
  try {
    assert.equal(runtime.kind, 'rack-pinion');
    assert.equal(runtime.boardSourceReport.status, 'passed');
    assert.deepEqual(runtime.reset().inputWorkingRangeRad, [-0.5, 0.5]);
    for (let i = 0; i <= 128; i++) {
      const input = -0.5 + i / 128;
      const sample = runtime.sampleAtInputAngle(input, 2 * Math.PI);
      assert.equal(sample.fullPoseRepeatInputTurns, null);
      near(sample.rack!.displacementMm, 20 * input);
      near(sample.poses.get('ACTUAL-RACK')!.position[0], 20 * input);
      near(sample.poses.get('ACTUAL-RACK')!.position[2], 9);
    }
    assert.throws(() => runtime.sampleAtInputAngle(0.5001));
    assert.equal(runtime.certifyAngularLimits(-0.5, 0.5).status, 'passed');
    assert.equal(runtime.certifyAngularLimits(-0.51, 0.5).status, 'incomplete');
  } finally {
    runtime.dispose();
  }
  const report = await inspectG2Mechanism(p, 'actual-rack');
  assert.equal(report.status, 'passed', report.reason);
  assert.equal(report.completeWorkingRangeCertified, true);
  assert.equal(report.completeCycleCertified, false);
  assert.equal(report.repeatInputTurns, null);
  assert.equal(report.checkedPairs, report.consideredPairs);
  assert.equal(JSON.stringify(p), before);
  const short = await rackProject(5);
  await assert.rejects(() => prepareIsolatedG2Runtime(short, 'actual-rack'), {
    code: 'G2_RACK_TOOTH_COVERAGE',
  });
});
test('actual backing, front pinion shaft, real bearings and glue drive every board by the same-direction exact internal ratio', async () => {
  const p = await internalProject();
  const before = JSON.stringify(p);
  const runtime = await prepareG2Runtime(p, 'actual-inner');
  assert.equal(runtime.boardSourceReport.status, 'passed');
  assert.equal(runtime.kind, 'fixed-centre-internal-pair');
  for (const sign of [-1, 1]) {
    for (let i = 0; i <= 240; i++) {
      const input = (sign * 8 * Math.PI * i) / 240;
      const sample = runtime.sampleAtInputAngle(input, sign * 2 * Math.PI);
      near(sample.shafts.find((s) => s.id === 'shaft0')!.rpm, sign * 60);
      near(sample.shafts.find((s) => s.id === 'shaft1')!.rpm, sign * 15);
      assert.equal(sample.fullPoseRepeatInputTurns, '4');
      assert.equal(sample.poses.size, p.parts.length);
      for (const part of p.parts) {
        const pose = sample.poses.get(part.id)!;
        near(pose.position[2], part.position[2]);
      }
      const expected = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), input / 4);
      const actual = new THREE.Quaternion(...sample.poses.get('RING-PART')!.quaternion);
      near(Math.abs(actual.dot(expected)), 1);
      assert.equal(
        sample.poses.get('REAL-RING-BACK')!.quaternion[2],
        sample.poses.get('RING-PART')!.quaternion[2],
      );
    }
  }
  runtime.reset();
  assert.equal(JSON.stringify(p), before);
});

test('real recipe/stock/glue/phase errors reject; cached and isolated snapshots respect independent lifetimes', async () => {
  const p = await internalProject();
  const runtime = await prepareG2Runtime(p, 'actual-inner');
  assert.equal(await prepareG2Runtime(JSON.parse(JSON.stringify(p)), 'actual-inner'), runtime);
  const isolated = await prepareIsolatedG2Runtime(JSON.parse(JSON.stringify(p)), 'actual-inner');
  invalidateG2RuntimeCache(p.id);
  assert.equal(runtime.disposed, true);
  assert.equal(isolated.disposed, false);
  isolated.sample(1);
  isolated.dispose();
  const phase = JSON.parse(JSON.stringify(p)) as Project;
  phase.mechanics!.g2!.internalMeshes[0].phaseDifferenceRad = 0;
  await assert.rejects(() => prepareIsolatedG2Runtime(phase, 'actual-inner'), {
    code: 'G2_INTERNAL_PHASE_RECORD',
  });
  const hash = JSON.parse(JSON.stringify(p)) as Project;
  hash.mechanics!.g2!.internalGears[0].generation.geometryDigest = '0'.repeat(64);
  await assert.rejects(() => prepareIsolatedG2Runtime(hash, 'actual-inner'), {
    code: 'GENERATED_PROFILE_MISMATCH',
  });
  const stock = JSON.parse(JSON.stringify(p)) as Project;
  stock.mechanics!.g2!.internalGears[0].stockId = null;
  await assert.rejects(() => prepareIsolatedG2Runtime(stock, 'actual-inner'), { code: 'G2_STOCK_MISMATCH' });
  const broken = JSON.parse(JSON.stringify(p)) as Project;
  broken.joints.find((j) => j.id === 'rim-spacer-upper')!.anchorB[0] += 5;
  await assert.rejects(() => prepareIsolatedG2Runtime(broken, 'actual-inner'), {
    code: 'G2_BOARD_CONSTRUCTION_UNVERIFIED',
  });
});

test('the actual backed internal product proves every moving-world pair over both complete four-turn cycles', async () => {
  const p = await internalProject();
  const before = JSON.stringify(p);
  const report = await inspectG2Mechanism(p, 'actual-inner');
  assert.equal(report.status, 'passed', report.reason);
  assert.equal(report.completeCycleCertified, true);
  assert.equal(report.completeWorkingRangeCertified, true);
  assert.equal(report.repeatInputTurns, '4');
  assert.equal(report.checkedPairs, report.consideredPairs);
  assert.equal(report.proofs.unresolved, 0);
  assert.ok(report.gearMaterial?.completeGearCycleCertified);
  assert.ok(report.proofs['actual-pivot-hole'] > 0);
  assert.equal(JSON.stringify(p), before);
});

test('actual carrier holes and board pins orbit with the carrier while gear plates spin absolutely once and retain all axial layers', async () => {
  const p = await planetaryProject();
  const before = JSON.stringify(p);
  const runtime = await prepareIsolatedG2Runtime(p, 'actual-planetary');
  try {
    assert.equal(runtime.kind, 'standard-coaxial-planetary');
    assert.equal(runtime.boardSourceReport.status, 'passed');
    for (const sign of [-1, 1]) {
      for (let i = 0; i <= 120; i++) {
        const input = (sign * 6 * Math.PI * i) / 120;
        const sample = runtime.sampleAtInputAngle(input, sign * 2 * Math.PI);
        assert.equal(sample.fullPoseRepeatInputTurns, '3');
        near(sample.shafts.find((s) => s.id === 'CARRIER-SHAFT')!.rpm, sign * 20);
        near(sample.shafts.find((s) => s.id === 'PLANET-SHAFT-0')!.rpm, -sign * 60);
        const pin = sample.poses.get('PLANET-0-shaft-001')!;
        near(pin.position[0], 60 * Math.cos(input / 3));
        near(pin.position[1], 123 + 60 * Math.sin(input / 3));
        for (const part of p.parts) {
          near(sample.poses.get(part.id)!.position[2], part.position[2]);
        }
        const body = p.mechanics!.bodies.find((b) => b.id === 'PLANET-BODY-0')!;
        const gear = p.parts.find(
          (part) => part.id === p.mechanics!.gears.find((g) => g.id === 'PLANET-GEAR-0')!.partId,
        )!;
        const expected = new THREE.Quaternion()
          .setFromAxisAngle(new THREE.Vector3(0, 0, 1), -input)
          .multiply(partQuaternion(gear));
        near(Math.abs(expected.dot(new THREE.Quaternion(...sample.poses.get(gear.id)!.quaternion))), 1);
        assert.ok(body.partIds.every((id) => sample.poses.has(id)));
      }
    }
    assert.equal(runtime.describePivots().filter((p) => p.proof === 'planet-carrier-pin-closure').length, 3);
    assert.equal(JSON.stringify(p), before);
  } finally {
    runtime.dispose();
  }
});

test('the complete all-board planetary world is certified and a real mid-orbit obstacle fails despite a valid gear-only certificate', async () => {
  const p = await planetaryProject();
  const before = JSON.stringify(p);
  const positive = await inspectG2Mechanism(p, 'actual-planetary');
  assert.equal(positive.status, 'passed', positive.reason);
  assert.equal(positive.completeCycleCertified, true);
  assert.equal(positive.repeatInputTurns, '3');
  assert.equal(positive.checkedPairs, positive.consideredPairs);
  assert.ok(positive.proofs['actual-pivot-hole'] > 0);
  assert.equal(positive.proofs.unresolved, 0);
  assert.equal(JSON.stringify(p), before);
  const theta = 0.43123 * 2 * Math.PI;
  const block = profilePart(
    'REAL-THIN-ORBIT-OBSTACLE',
    [
      [-0.025, -0.025],
      [0.025, -0.025],
      [0.025, 0.025],
      [-0.025, 0.025],
    ],
    [],
    [60 * Math.cos(theta), 123 + 60 * Math.sin(theta), 34.5],
  );
  block.thickness = 0.1;
  p.parts.push(block);
  const negative = await inspectG2Mechanism(p, 'actual-planetary');
  assert.equal(negative.gearMaterial!.status, 'passed');
  assert.equal(negative.status, 'failed', negative.reason);
  assert.equal(negative.completeCycleCertified, false);
  assert.ok(
    negative.pairs.some(
      (pair) =>
        pair.partIds.includes(block.id) &&
        pair.inputAngleRad !== undefined &&
        Math.abs(pair.inputAngleRad) > 0,
    ),
  );
});
