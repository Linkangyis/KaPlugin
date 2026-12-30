import test from 'node:test';
import assert from 'node:assert/strict';
import { composedProject } from './fixtures/composed-project';
import {
  prepareIsolatedComposedRuntime,
  prepareComposedRuntime,
  invalidateComposedRuntimeCache,
  composedInputRange,
  composedInputRepeat,
  inspectComposedMechanism,
} from '../src/mechanics/composed-runtime';
import { profilePart } from './fixtures/g2-projects';
const near = (a: number, b: number, e = 1e-8) => assert.ok(Math.abs(a - b) <= e, `${a} != ${b}`);
test('exact composed range/period uses signed rational boundary and never invents a finite rack repeat', () => {
  assert.deepEqual(composedInputRange([-0.5, 0.5], { numerator: '-1', denominator: '2' }), [-1, 1]);
  assert.deepEqual(composedInputRange([-20, 0], { numerator: '-1', denominator: '6' }), [-0, 120]);
  assert.equal(composedInputRepeat('6', '1', { numerator: '-1', denominator: '6' }), '6');
  assert.equal(composedInputRepeat('1', '1', { numerator: '2', denominator: '1' }), '1');
});
test(
  'whole original composed world proves both driving directions and the finite rack domain continuously',
  {},
  async () => {
    for (const kind of ['cam', 'rack', 'four-bar'] as const) {
      const p = await composedProject(kind);
      const report = await inspectComposedMechanism(p, p.mechanics!.mechanisms[0].id);
      assert.equal(report.status, 'passed', report.reason);
      assert.equal(report.checkedPairs, report.consideredPairs);
      assert.equal(report.completeWorkingRangeCertified, true);
      assert.equal(report.proofs.unresolved, 0);
      assert.equal(report.proofs['verified-affine-mesh-cycle'], 1);
      assert.equal(report.completeCycleCertified, kind === 'four-bar');
      assert.equal(report.completeDriveCycleCertified, kind === 'cam');
    }
  },
);
test(
  'real rear reducer drives cam/rack/fourbar through one actual shared shaft with immutable full board pose maps',
  {},
  async () => {
    for (const kind of ['cam', 'rack', 'four-bar'] as const) {
      const p = await composedProject(kind);
      const id = p.mechanics!.mechanisms[0].id;
      const before = JSON.stringify(p);
      const runtime = await prepareIsolatedComposedRuntime(p, id);
      try {
        assert.equal(p.mechanics!.drives.length, 1);
        assert.deepEqual(runtime.definition.boundary.exactRatioToSourceDrive, {
          numerator: '-1',
          denominator: '2',
        });
        assert.deepEqual(runtime.definition.boundary.pathMeshIds, ['COMPOSED-20-40-MESH']);
        assert.throws(() => {
          runtime.describeMotion()[0].maximumPointSpeedMmPerInputRad = 0;
        });
        assert.throws(() => {
          runtime.definition.boundary.pathMeshIds.push('FORGED-PATH');
        });
        const zero = runtime.reset();
        if (kind === 'rack') {
          assert.deepEqual(zero.inputWorkingRangeRad, [-1, 1]);
          assert.equal(zero.fullPoseRepeatInputTurns, null);
        } else if (kind === 'cam') {
          assert.equal(zero.fullPoseRepeatInputTurns, null);
          assert.equal(zero.driveCycleInputTurns, '2');
        } else {
          assert.equal(zero.fullPoseRepeatInputTurns, '2');
        }
        for (const sign of [-1, 1]) {
          for (let i = 0; i <= 120; i++) {
            const input = (sign * (kind === 'rack' ? 1 : 4 * Math.PI) * i) / 120;
            const sample = runtime.sampleAtInputAngle(input, sign * 2 * Math.PI);
            assert.equal(sample.poses.size, p.parts.length);
            near(
              sample.shafts.find((s) => s.id === runtime.definition.boundary.targetShaftId)!
                .angularVelocityRadPerSec,
              -sign * Math.PI,
            );
            for (const part of p.parts) {
              near(sample.poses.get(part.id)!.position[2], part.position[2]);
            }
          }
        }
        assert.equal(JSON.stringify(p), before);
      } finally {
        runtime.dispose();
      }
    }
  },
);
test('composed source holes, phase, unique drive and bounded target domain remain actual constraints', async () => {
  const p = await composedProject('cam');
  const id = p.mechanics!.mechanisms[0].id;
  const hole = structuredClone(p);
  hole.parts.find((p) => p.id.startsWith('COMPOSED-INPUT-SEAT') && p.holes.length)!.holes = [];
  await assert.rejects(() => prepareIsolatedComposedRuntime(hole, id), { code: 'COMPOSED_BOARD_UNVERIFIED' });
  const phase = structuredClone(p);
  phase.mechanics!.meshes[0].phaseSumRad += 0.1;
  await assert.rejects(() => prepareIsolatedComposedRuntime(phase, id), {
    code: 'COMPOSED_GEAR_CONSTRUCTION_UNVERIFIED',
  });
  const dual = structuredClone(p);
  dual.mechanics!.drives.push({ ...dual.mechanics!.drives[0], id: 'SECOND-ACTUAL-DRIVE' });
  dual.mechanics!.mechanisms[0].driveIds.push('SECOND-ACTUAL-DRIVE');
  await assert.rejects(() => prepareIsolatedComposedRuntime(dual, id), { code: 'COMPOSED_DOF_UNSUPPORTED' });
  const finite = await composedProject('four-bar');
  finite.mechanics!.g2!.fourBars![0].inputAngleRangeRad = [0.2, 0.8];
  const runtime = await prepareIsolatedComposedRuntime(finite, finite.mechanics!.mechanisms[0].id);
  try {
    assert.equal(runtime.reset().fullPoseRepeatInputTurns, null);
    near(runtime.inputWorkingRangeRad![0], -1.2);
    near(runtime.inputWorkingRangeRad![1], 0);
    assert.throws(() => runtime.sampleAtInputAngle(0.01), { code: 'COMPOSED_WORKING_RANGE' });
    assert.equal(runtime.certifyAngularLimits(0, 0.1).status, 'incomplete');
  } finally {
    runtime.dispose();
  }
});
test('a real obstruction in the middle of the cam lift fails the composed world while source and endpoint poses remain valid', async () => {
  const p = await composedProject('cam');
  const obstacle = profilePart(
    'COMPOSED-REAL-MIDLIFT-OBSTRUCTION',
    [
      [-0.025, -0.025],
      [0.025, -0.025],
      [0.025, 0.025],
      [-0.025, 0.025],
    ],
    [],
    [0, 119.371, 25.5],
  );
  obstacle.thickness = 0.1;
  p.parts.push(obstacle);
  const report = await inspectComposedMechanism(p, p.mechanics!.mechanisms[0].id);
  assert.equal(report.status, 'failed', report.reason);
  assert.equal(report.completeWorkingRangeCertified, false);
  assert.ok(report.affectedPartIds.includes(obstacle.id));
  assert.ok(
    report.pairs.some(
      (pair) =>
        pair.partIds.includes(obstacle.id) &&
        pair.inputAngleRad !== undefined &&
        Math.abs(pair.inputAngleRad) > 0,
    ),
  );
});
test('composed prepare is reused per exact source while isolated snapshots keep independent lifetimes', async () => {
  const p = await composedProject('cam');
  const id = p.mechanics!.mechanisms[0].id;
  const runtime = await prepareComposedRuntime(p, id);
  const isolated = await prepareIsolatedComposedRuntime(structuredClone(p), id);
  assert.equal(await prepareComposedRuntime(p, id), runtime);
  invalidateComposedRuntimeCache(p.id);
  assert.equal(runtime.disposed, true);
  assert.equal(isolated.disposed, false);
  isolated.sample(0.1);
  isolated.dispose();
  const before = await prepareComposedRuntime(p, id);
  p.stocks![0].manufacturing.minBridge += 0.0001;
  await assert.rejects(() => prepareComposedRuntime(p, id));
  assert.equal(before.disposed, true);
  invalidateComposedRuntimeCache();
});
