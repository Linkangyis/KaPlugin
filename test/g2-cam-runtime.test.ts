import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { camProject } from './fixtures/cam-project';
import { prepareIsolatedG2Runtime } from '../src/mechanics/g2-runtime';
import { inspectG2Mechanism } from '../src/mechanics/g2-inspection';
const near = (a: number, b: number, e = 1e-8) => assert.ok(Math.abs(a - b) <= e, `${a} != ${b}`);
test('real cam and follower-owned board pin preserve all layers and explicit rolling phase instead of freezing the free wheel', async () => {
  const p = await camProject();
  const before = JSON.stringify(p);
  const runtime = await prepareIsolatedG2Runtime(p, 'actual-cam');
  try {
    assert.equal(runtime.kind, 'inline-roller-cam-follower');
    assert.equal(runtime.boardSourceReport.status, 'passed');
    assert.equal(runtime.reset().fullPoseRepeatInputTurns, null);
    assert.equal(runtime.reset().driveCycleInputTurns, '1');
    assert.equal(runtime.inputWorkingRangeRad, null);
    assert.equal(runtime.reset().camFollower!.rollerSpinErrorBoundRad, 0);
    for (const sign of [-1, 1]) {
      for (let i = 0; i <= 360; i++) {
        const sample = runtime.sampleAtInputAngle((sign * 2 * Math.PI * i) / 360, sign * 2 * Math.PI);
        for (const part of p.parts) {
          near(sample.poses.get(part.id)!.position[2], part.position[2]);
        }
        const pin = p.mechanics!.motionJoints.find((j) => j.id === 'CAM-REAL-WHEEL-PIN')!;
        const anchor = (bodyId: string, a: [number, number, number]) => {
          const body = p.mechanics!.bodies.find((body) => body.id === bodyId)!;
          const pose = sample.poses.get(body.referencePartId)!;
          return new THREE.Vector3(...a)
            .applyQuaternion(new THREE.Quaternion(...pose.quaternion))
            .add(new THREE.Vector3(...pose.position));
        };
        near(anchor(pin.bodyAId, pin.anchorAmm).distanceTo(anchor(pin.bodyBId, pin.anchorBmm)), 0);
        assert.ok(sample.camFollower!.rollerSpinErrorBoundRad < 1e-6);
      }
    }
    const turn = runtime.sampleAtInputAngle(2 * Math.PI);
    assert.ok(Math.abs(turn.poses.get('CAM-FREE-WHEEL')!.quaternion[2]) > 0.01);
    near(turn.camFollower!.liftMm, 0);
    assert.equal(JSON.stringify(p), before);
  } finally {
    runtime.dispose();
  }
});
test(
  'whole cam drive cycle has true material/contact proofs without asserting a full-board pose repeat',
  {},
  async () => {
    const p = await camProject();
    const report = await inspectG2Mechanism(p, 'actual-cam');
    assert.equal(report.status, 'passed', report.reason);
    assert.equal(report.completeCycleCertified, false);
    assert.equal(report.completeDriveCycleCertified, true);
    assert.equal(report.completeWorkingRangeCertified, true);
    assert.equal(report.repeatInputTurns, null);
    assert.equal(report.driveCycleInputTurns, '1');
    assert.equal(report.checkedPairs, report.consideredPairs);
    assert.equal(report.proofs.unresolved, 0);
    assert.equal(report.proofs['convex-cam-contact'], 1);
  },
);
test('unresolved free spin, false gravity, missing closure and edited cam source cannot pass by silent freezing', async () => {
  const p = await camProject();
  const free = structuredClone(p);
  free.mechanics!.g2!.camFollowers![0].rollerSpin = 'free';
  await assert.rejects(() => prepareIsolatedG2Runtime(free, 'actual-cam'), {
    code: 'G2_UNSOLVED_ROLLER_DEGREE',
  });
  const unassigned = structuredClone(p);
  unassigned.mechanics!.g2!.camFollowers![0].closure = { type: 'unassigned' };
  await assert.rejects(() => prepareIsolatedG2Runtime(unassigned, 'actual-cam'), {
    code: 'G2_CAM_CLOSURE_UNSUPPORTED',
  });
  const gravity = structuredClone(p);
  gravity.mechanics!.g2!.camFollowers![0].closure = { type: 'gravity', gravityDirectionWorldUnit: [0, 1, 0] };
  await assert.rejects(() => prepareIsolatedG2Runtime(gravity, 'actual-cam'), {
    code: 'G2_CAM_GRAVITY_MISMATCH',
  });
  const hash = structuredClone(p);
  hash.mechanics!.g2!.cams[0].generation.geometryDigest = '0'.repeat(64);
  await assert.rejects(() => prepareIsolatedG2Runtime(hash, 'actual-cam'), {
    code: 'GENERATED_PROFILE_MISMATCH',
  });
});
