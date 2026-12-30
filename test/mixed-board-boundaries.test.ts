import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import type { Part, Vec3 } from '../src/core/types';
import { rectangle } from '../src/core/geometry';
import {
  compileMovingBoardBoundary,
  certifyMovingBoardInterval,
  movingBoundaryNormalJacobian,
  type MixedBoundaryPose,
} from '../src/mechanics/mixed-board-boundaries';
const part = (
  id: string,
  outline = rectangle(-1, -1, 2, 2),
  position: Vec3 = [0, 0, 0],
  holes: Part['holes'] = [],
): Part => ({
  id,
  code: id,
  name: id,
  outline,
  holes,
  position,
  rotation: [0, 0, 0],
  thickness: 3,
  materialId: 'wood',
  stockId: 'wood3',
  moduleId: null,
  visible: true,
  locked: false,
  notes: '',
});
const slider = (p: Part, bodyId = p.id) =>
  compileMovingBoardBoundary(bodyId, p, {
    kind: 'translation',
    coordinateIndex: 1,
    unit: 'mm',
    axisFrameUnit: [1, 0, 0],
  });
const fixed = (p: Part, bodyId = p.id) => compileMovingBoardBoundary(bodyId, p, { kind: 'fixed' });

test('mixed rad/mm true material-point normal Jacobian agrees with all eight independent finite differences', () => {
  const a = compileMovingBoardBoundary('rotor', part('a'), {
    kind: 'rotation',
    unit: 'rad',
    coordinateIndex: 0,
    axisFrameMm: [0.2, 0.3, 1],
  });
  const b = slider(part('b'));
  const pa = { bodyId: 'rotor', partId: 'a', pointInitialFrameMm: [3, 1, 1.5] as Vec3 };
  const pb = { bodyId: 'b', partId: 'b', pointInitialFrameMm: [6, -1, -1.5] as Vec3 };
  const n = new THREE.Vector3(1, 2, 3).normalize().toArray() as Vec3;
  const pose: MixedBoundaryPose = {
    positionWorldMm: [3, 4, 5],
    rotationWorld: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, 0.3, -0.4)).toArray(),
    coordinates: [0.7, 2],
  };
  const baseline = movingBoundaryNormalJacobian(a, pa, b, pb, pose, n);
  const h = 1e-6;
  for (let k = 0; k < 8; k++) {
    const sample = (sign: number) => {
      const p = structuredClone(pose);
      if (k < 3) {
        p.positionWorldMm[k] += sign * h;
      } else if (k < 6) {
        const axis = new THREE.Vector3();
        axis.setComponent(k - 3, 1);
        p.rotationWorld = new THREE.Quaternion()
          .setFromAxisAngle(axis, sign * h)
          .multiply(new THREE.Quaternion(...p.rotationWorld))
          .toArray();
      } else {
        p.coordinates = p.coordinates.map((v, i) => v + (i === k - 6 ? sign * h : 0));
      }
      return movingBoundaryNormalJacobian(a, pa, b, pb, p, n).signedPointGapMm;
    };
    assert.ok(
      Math.abs((sample(1) - sample(-1)) / (2 * h) - baseline.normalJacobian[k]) < 2e-8,
      'column ' + k,
    );
  }
  assert.deepEqual(baseline.normalJacobian.slice(0, 3), [0, 0, 0]);
  assert.notEqual(baseline.normalJacobian[6], baseline.normalJacobian[7]);
});

test('whole simultaneous path catches midpoint tunnelling despite clear endpoints', () => {
  const bar = compileMovingBoardBoundary('rotor', part('bar', rectangle(1, -0.1, 3, 0.2)), {
    kind: 'rotation',
    unit: 'rad',
    coordinateIndex: 0,
    axisFrameMm: [0, 0, 0],
  });
  const obstacle = fixed(part('obstacle', rectangle(-0.2, -0.2, 0.4, 0.4), [0, 2.5, 0]));
  assert.equal(certifyMovingBoardInterval([bar, obstacle], [0, 0], [0, 0]).status, 'passed');
  assert.equal(certifyMovingBoardInterval([bar, obstacle], [Math.PI, 0], [Math.PI, 0]).status, 'passed');
  const swept = certifyMovingBoardInterval([bar, obstacle], [0, 0], [Math.PI, 0]);
  assert.equal(swept.status, 'failed');
  assert.equal(swept.code, 'ACTUAL_MATERIAL_OVERLAP');
  assert.ok(swept.atFraction! > 0 && swept.atFraction! < 1);
  assert.equal(swept.physicalPassed, false);
});

test('true holes remain void through continuous linear travel; filled holes and positive material overlap fail', () => {
  const moving = slider(part('slider'));
  const wall = fixed(part('wall', rectangle(-5, -5, 10, 10), [0, 0, 0], [rectangle(-3, -3, 6, 6)]));
  assert.equal(certifyMovingBoardInterval([moving, wall], [0.7, -1.9], [-0.4, 1.9]).status, 'passed');
  assert.equal(certifyMovingBoardInterval([moving, wall], [0, 0], [0, 2.001]).status, 'failed');
  assert.equal(
    certifyMovingBoardInterval([moving, fixed({ ...wall.part, holes: [] })], [0, 0], [0, 0]).status,
    'failed',
  );
  // Contact at x=2 is permitted without material overlap, not clamped.
  assert.equal(certifyMovingBoardInterval([moving, wall], [0, 0], [0, 2]).status, 'passed');
});

test('finite board thickness, perpendicular frames and same-body material are not omitted', () => {
  const a = slider(part('a'));
  const b = fixed(part('b', rectangle(-2, -2, 4, 4), [0, 0, 3]));
  assert.equal(certifyMovingBoardInterval([a, b], [0, 0], [0, 0.2]).status, 'passed');
  assert.equal(
    certifyMovingBoardInterval([a, fixed({ ...b.part, position: [0, 0, 2.999] })], [0, 0], [0, 0]).status,
    'failed',
  );
  const cross = fixed({ ...part('cross', rectangle(-2, -2, 4, 4)), rotation: [90, 0, 0] });
  assert.equal(certifyMovingBoardInterval([a, cross], [0, 0], [0, 0]).status, 'failed');
  assert.equal(
    certifyMovingBoardInterval([fixed(part('g1'), 'glued'), fixed(part('g2'), 'glued')], [0, 0], [0, 0])
      .status,
    'failed',
  );
  assert.throws(
    () =>
      certifyMovingBoardInterval(
        [fixed(part('g1'), 'invalid'), slider(part('g2'), 'invalid')],
        [0, 0],
        [0, 1],
      ),
    /same actual motion/,
  );
});

test('exhausted proof budget and cancellation are incomplete, never a material or dynamics pass', () => {
  const a = slider(part('a'));
  const b = fixed(part('wall', rectangle(-5, -5, 10, 10), [0, 0, 0], [rectangle(-3, -3, 6, 6)]));
  const budget = certifyMovingBoardInterval([a, b], [0, 0], [0, 1], { maximumCellIntervals: 1 });
  assert.equal(budget.status, 'incomplete');
  assert.equal(budget.code, 'MATERIAL_PROOF_BUDGET_EXHAUSTED');
  const cancel = certifyMovingBoardInterval([a, b], [0, 0], [0, 1], { cancelled: () => true });
  assert.equal(cancel.status, 'incomplete');
  assert.equal(cancel.code, 'MATERIAL_PROOF_CANCELLED');
  assert.throws(() => certifyMovingBoardInterval([a, a], [0, 0], [0, 1]), /exactly once/);
  assert.throws(
    () =>
      compileMovingBoardBoundary('bad', part('bad'), {
        kind: 'translation',
        unit: 'rad',
        coordinateIndex: 1,
        axisFrameUnit: [1, 0, 0],
      } as any),
    /rad\/mm units/,
  );
  const conflicting = compileMovingBoardBoundary('rotor', part('rotor'), {
    kind: 'rotation',
    unit: 'rad',
    coordinateIndex: 1,
    axisFrameMm: [0, 0, 0],
  });
  assert.throws(() => certifyMovingBoardInterval([a, conflicting], [0, 0], [0, 1]), /both rad and mm/);
});

test('cached rigid-board material proof retains full pair coverage and cannot admit changed board geometry', () => {
  const a = slider(part('a'), 'real-glued-body');
  const b = slider(part('b', rectangle(-1, -1, 2, 2), [2, 0, 0]), 'real-glued-body');
  const first = certifyMovingBoardInterval([a, b], [0, 0], [0, 1]);
  assert.equal(first.status, 'passed');
  assert.equal(first.cachedRigidBoardPairs, 0);
  assert.equal(first.checkedBoardPairs, 1);
  const cached = certifyMovingBoardInterval([a, b], [0, -2], [0, 2]);
  assert.equal(cached.status, 'passed');
  assert.equal(cached.cachedRigidBoardPairs, 1);
  assert.equal(cached.checkedBoardPairs, 1);
  assert.equal(cached.sourcePartIds.length, 2);
  const changed = slider(part('b', rectangle(-1, -1, 2, 2), [1.9, 0, 0]), 'real-glued-body');
  const failed = certifyMovingBoardInterval([a, changed], [0, 0], [0, 1]);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.cachedRigidBoardPairs, 0);
});
