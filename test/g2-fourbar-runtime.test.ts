import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { fourBarProject } from './fixtures/fourbar-project';
import { prepareIsolatedG2Runtime } from '../src/mechanics/g2-runtime';
import { inspectG2Mechanism } from '../src/mechanics/g2-inspection';
import { localToWorld } from '../src/core/geometry';
import { profilePart } from './fixtures/g2-projects';
const near = (a: number, b: number, e = 1e-8) => assert.ok(Math.abs(a - b) <= e, `${a} != ${b}`);
test('56 real four-bar boards close every true layered pin over signed complete revolutions without source or geometry writes', async () => {
  const p = await fourBarProject();
  const id = p.mechanics!.mechanisms[0].id;
  const before = JSON.stringify(p);
  const runtime = await prepareIsolatedG2Runtime(p, id);
  const outlines = p.parts.map((part) => part.outline);
  try {
    assert.equal(runtime.kind, 'four-bar');
    assert.equal(runtime.boardSourceReport.status, 'passed');
    assert.equal(runtime.reset().fullPoseRepeatInputTurns, '1');
    for (const sign of [-1, 1]) {
      for (let i = 0; i <= 720; i++) {
        const input = (sign * 2 * Math.PI * i) / 720;
        const sample = runtime.sampleAtInputAngle(input, sign * 2 * Math.PI);
        for (const joint of p.mechanics!.motionJoints) {
          if (joint.type === 'revolute') {
            const point = (bodyId: string, anchor: [number, number, number]) => {
              const body = p.mechanics!.bodies.find((body) => body.id === bodyId)!;
              const ref = p.parts.find((part) => part.id === body.referencePartId)!;
              const pose = sample.poses.get(ref.id)!;
              return new THREE.Vector3(...anchor)
                .applyQuaternion(new THREE.Quaternion(...pose.quaternion))
                .add(new THREE.Vector3(...pose.position));
            };
            near(point(joint.bodyAId, joint.anchorAmm).distanceTo(point(joint.bodyBId, joint.anchorBmm)), 0);
          }
        }
        for (const part of p.parts) {
          near(sample.poses.get(part.id)!.position[2], part.position[2]);
        }
      }
    }
    assert.ok(runtime.describeMotion().some((m) => m.kind === 'floating-link'));
    assert.ok(runtime.describeMotion().some((m) => m.kind === 'nonlinear-axis'));
    assert.ok(runtime.describePivots().filter((p) => p.proof === 'four-bar-pin-closure').length === 2);
    runtime.reset();
    assert.equal(JSON.stringify(p), before);
    p.parts.forEach((part, i) => assert.equal(part.outline, outlines[i]));
  } finally {
    runtime.dispose();
  }
});
test(
  'actual four-bar world continuously proves its complete signed cycles and detects an interior input-arm obstruction',
  {},
  async () => {
    const p = await fourBarProject();
    const id = p.mechanics!.mechanisms[0].id;
    const positive = await inspectG2Mechanism(p, id);
    assert.equal(positive.status, 'passed', positive.reason);
    assert.equal(positive.completeCycleCertified, true);
    assert.equal(positive.checkedPairs, positive.consideredPairs);
    assert.equal(positive.proofs.unresolved, 0);
    const record = p.mechanics!.g2!.fourBars![0];
    const joint = p.mechanics!.motionJoints.find((j) => j.id === record.inputCouplerJointId)!;
    const body = p.mechanics!.bodies.find((body) => body.id === joint.bodyBId)!;
    const ref = p.parts.find((part) => part.id === body.referencePartId)!;
    const runtime = await prepareIsolatedG2Runtime(p, id);
    const sample = runtime.sampleAtInputAngle(0.731);
    const pose = sample.poses.get(ref.id)!;
    const anchor = localToWorld(
      { ...ref, position: pose.position, rotation: pose.rotation },
      joint.anchorBmm,
    );
    runtime.dispose();
    const block = profilePart(
      'ACTUAL-FOURBAR-MID-OBSTACLE',
      [
        [-0.025, -0.025],
        [0.025, -0.025],
        [0.025, 0.025],
        [-0.025, 0.025],
      ],
      [],
      anchor,
    );
    block.thickness = 0.1;
    p.parts.push(block);
    const negative = await inspectG2Mechanism(p, id);
    assert.equal(negative.status, 'failed', negative.reason);
    assert.equal(negative.completeCycleCertified, false);
    assert.ok(negative.affectedPartIds.includes(block.id));
  },
);
test('four-bar actual branch, declared length, extra DOF and finite pin limits cannot bypass the whole-motion gate', async () => {
  const p = await fourBarProject();
  const id = p.mechanics!.mechanisms[0].id;
  const branch = structuredClone(p);
  branch.mechanics!.g2!.fourBars![0].branch = 'negative';
  await assert.rejects(() => prepareIsolatedG2Runtime(branch, id), { code: 'G2_FOURBAR_BRANCH_MISMATCH' });
  const length = structuredClone(p);
  length.mechanics!.g2!.fourBars![0].couplerLengthMm += 0.0001;
  await assert.rejects(() => prepareIsolatedG2Runtime(length, id), { code: 'G2_FOURBAR_LENGTH_MISMATCH' });
  const limited = structuredClone(p);
  const joint = limited.mechanics!.motionJoints.find(
    (j) => j.id === limited.mechanics!.g2!.fourBars![0].inputFrameJointId,
  )!;
  assert.equal(joint.type, 'revolute');
  if (joint.type === 'revolute') {
    joint.limitsRad = [-1, 1];
  }
  const runtime = await prepareIsolatedG2Runtime(limited, id);
  assert.equal(runtime.certifyAngularLimits(-2 * Math.PI, 2 * Math.PI).status, 'incomplete');
  assert.throws(() => runtime.sampleAtInputAngle(2));
  runtime.dispose();
  const report = await inspectG2Mechanism(limited, id);
  assert.equal(report.status, 'incomplete');
  assert.equal(report.completeCycleCertified, false);
});
