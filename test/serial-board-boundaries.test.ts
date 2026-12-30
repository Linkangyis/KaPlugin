import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { rectangle } from '../src/core/geometry';
import type { Part, Vec3 } from '../src/core/types';
import { boardMotionPoint } from '../src/mechanics/board-motion-chain';
import {
  boardPointFrame,
  boardBoundaryVertices,
  compileMovingBoardBoundary,
  movingBoundaryNormalJacobian,
  certifyMovingBoardInterval,
  type BoardBoundaryMotion,
  type MixedBoundaryPose,
} from '../src/mechanics/mixed-board-boundaries';

const part = (
  id: string,
  position: Vec3,
  outline = rectangle(-0.5, -0.5, 1, 1),
  holes: Part['holes'] = [],
  thickness = 2,
): Part => ({
  id,
  code: id,
  name: id,
  position,
  rotation: [0, 0, 0],
  outline,
  holes,
  thickness,
  stockId: 'stock',
  materialId: 'wood',
  moduleId: null,
  visible: true,
  locked: false,
  notes: 'Raw material boundary fixture, not an assembly or physical pass.',
});
const fixed = (p: Part) => compileMovingBoardBoundary(p.id, p, { kind: 'fixed' });
const chain: BoardBoundaryMotion = {
  kind: 'chain',
  coordinateUnits: ['rad', 'mm', 'rad'],
  operations: [
    { kind: 'rotate-z', coordinate: 2, axisFrameMm: [10, 0, 0], direction: 1 },
    { kind: 'translate', coordinate: 1, axisFrameUnit: [0, 1, 0] },
    { kind: 'rotate-z', coordinate: 0, axisFrameMm: [0, 0, 0], direction: 1 },
  ],
};
test('serial material point pose and full9-coordinate contact Jacobian agree with independent perturbations', () => {
  const a = compileMovingBoardBoundary('orbiter', part('a', [11, 0, 0]), chain);
  const b = fixed(part('b', [-4, 5, 1]));
  const pa = boardBoundaryVertices(a)[0];
  const pb = boardBoundaryVertices(b)[1];
  const normal = new THREE.Vector3(1, 2, 3).normalize().toArray() as Vec3;
  const pose: MixedBoundaryPose = {
    positionWorldMm: [1, 2, 3],
    rotationWorld: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, -0.1, 0.4)).toArray(),
    coordinates: [0.3, 1.2, -0.7],
  };
  const result = movingBoundaryNormalJacobian(a, pa, b, pb, pose, normal);
  const h = 1e-6;
  assert.deepEqual(
    boardPointFrame(chain, pa.pointInitialFrameMm, pose.coordinates),
    boardMotionPoint(chain.coordinateUnits, chain.operations, pa.pointInitialFrameMm, pose.coordinates)
      .pointFrameMm,
  );
  for (let i = 0; i < 9; i++) {
    const sample = (sign: number) => {
      const p = structuredClone(pose);
      if (i < 3) {
        p.positionWorldMm[i] += sign * h;
      } else if (i < 6) {
        const axis = new THREE.Vector3();
        axis.setComponent(i - 3, 1);
        p.rotationWorld = new THREE.Quaternion()
          .setFromAxisAngle(axis, sign * h)
          .multiply(new THREE.Quaternion(...p.rotationWorld))
          .toArray();
      } else {
        p.coordinates = p.coordinates.map((v, k) => v + (k === i - 6 ? sign * h : 0));
      }
      return movingBoundaryNormalJacobian(a, pa, b, pb, p, normal).signedPointGapMm;
    };
    const observed = (sample(1) - sample(-1)) / (2 * h);
    assert.ok(Math.abs(observed - result.normalJacobian[i]) < 2e-8, 'independent column ' + i);
  }
  assert.deepEqual(result.normalJacobian.slice(0, 3), [0, 0, 0]);
});

test('compound planet spin plus carrier orbit catches a mid-cycle obstacle even when both endpoints repeat', () => {
  const motion: BoardBoundaryMotion = {
    kind: 'chain',
    coordinateUnits: ['rad', 'rad'],
    operations: [
      { kind: 'rotate-z', coordinate: 1, axisFrameMm: [10, 0, 0], direction: 1 },
      { kind: 'rotate-z', coordinate: 0, axisFrameMm: [0, 0, 0], direction: 1 },
    ],
  };
  const moving = compileMovingBoardBoundary('moving', part('orbiter', [11, 0, 0]), motion);
  const wall = fixed(part('wall', [-9, 0, 0], rectangle(-0.1, -0.1, 0.2, 0.2)));
  const from = [0, 0];
  const to = [2 * Math.PI, 2 * Math.PI];
  assert.equal(certifyMovingBoardInterval([moving, wall], from, from).status, 'passed');
  assert.equal(certifyMovingBoardInterval([moving, wall], to, to).status, 'passed');
  const actual = certifyMovingBoardInterval([moving, wall], from, to);
  assert.equal(actual.status, 'failed');
  assert.equal(actual.code, 'ACTUAL_MATERIAL_OVERLAP');
  assert.equal(actual.atFraction, 0.5);
  assert.equal(actual.physicalPassed, false);
  assert.deepEqual(actual.sourcePartIds, ['orbiter', 'wall']);
});

test('rotating translated cam follower preserves actual hole voids, finite thickness and simultaneous Z motion', () => {
  const motion: BoardBoundaryMotion = {
    kind: 'chain',
    coordinateUnits: ['rad', 'mm'],
    operations: [
      { kind: 'rotate-z', coordinate: 0, axisFrameMm: [0, 0, 0], direction: 1 },
      { kind: 'translate', coordinate: 1, axisFrameUnit: [0, 1, 0] },
    ],
  };
  const moving = compileMovingBoardBoundary('wheel', part('wheel', [0, 0, 0]), motion);
  const wallPart = part('guide', [0, 0, 0], rectangle(-5, -5, 10, 10), [rectangle(-3, -3, 6, 6)]);
  const wall = fixed(wallPart);
  assert.equal(certifyMovingBoardInterval([moving, wall], [0, -1], [Math.PI / 2, 1]).status, 'passed');
  assert.equal(
    certifyMovingBoardInterval([moving, fixed({ ...wallPart, holes: [] })], [0, -1], [Math.PI / 2, 1]).status,
    'failed',
  );
  assert.equal(certifyMovingBoardInterval([moving, wall], [0, -1], [Math.PI / 2, 4]).status, 'failed');
  const zMotion: BoardBoundaryMotion = {
    kind: 'chain',
    coordinateUnits: ['rad', 'mm'],
    operations: [
      { kind: 'rotate-z', coordinate: 0, axisFrameMm: [0, 0, 0], direction: 1 },
      { kind: 'translate', coordinate: 1, axisFrameUnit: [0, 0, 1] },
    ],
  };
  const rising = compileMovingBoardBoundary('rising', part('rising', [0, 0, 0]), zMotion);
  const shelf = fixed(part('shelf', [0, 0, 4], rectangle(-2, -2, 4, 4)));
  assert.equal(certifyMovingBoardInterval([rising, shelf], [0, 0], [0, 0]).status, 'passed');
  assert.equal(certifyMovingBoardInterval([rising, shelf], [Math.PI, 8], [Math.PI, 8]).status, 'passed');
  assert.equal(certifyMovingBoardInterval([rising, shelf], [0, 0], [Math.PI, 8]).status, 'failed');
});

test('serial input units and rigid-pair cache cannot hide invalid coordinates or changed source boards', () => {
  const a = compileMovingBoardBoundary('stack', part('a', [11, 0, 0]), chain);
  const b = compileMovingBoardBoundary('stack', part('b', [11, 0, 2]), chain);
  const q = [0, 0, 0];
  assert.equal(certifyMovingBoardInterval([a, b], q, q).status, 'passed');
  const reuse = certifyMovingBoardInterval([a, b], [1, 4, 2], [2, 8, 3]);
  assert.equal(reuse.status, 'passed');
  assert.equal(reuse.cachedRigidBoardPairs, 1);
  assert.equal(reuse.checkedBoardPairs, 1);
  const changed = compileMovingBoardBoundary('stack', part('b', [11, 0, 1.9]), chain);
  assert.equal(certifyMovingBoardInterval([a, changed], q, q).status, 'failed');
  const wrong = compileMovingBoardBoundary('other', part('wrong', [0, 0, 0]), {
    kind: 'translation',
    coordinateIndex: 0,
    unit: 'mm',
    axisFrameUnit: [1, 0, 0],
  });
  assert.throws(() => certifyMovingBoardInterval([a, wrong], q, q), /both rad and mm/);
  assert.throws(() => boardPointFrame(chain, [1, 0, 0], [0, 0]), /Serial board coordinates/);
  assert.throws(() => boardPointFrame(chain, [1, 0, 0], Array(3)), /finite/);
  assert.throws(
    () =>
      compileMovingBoardBoundary('bad', part('bad', [0, 0, 0]), {
        kind: 'chain',
        coordinateUnits: ['mm'],
        operations: [{ kind: 'rotate-z', coordinate: 0, axisFrameMm: [0, 0, 0], direction: 1 }],
      }),
    /radians/,
  );
});

test('swept-cell hierarchy proves the full large Cartesian material set without exhausting the old pair budget', () => {
  const circle = (radius: number) =>
    Array.from({ length: 512 }, (_, i): [number, number] => [
      radius * Math.cos((i * 2 * Math.PI) / 512),
      radius * Math.sin((i * 2 * Math.PI) / 512),
    ]);
  const ring = fixed(part('outer-ring', [0, 0, 0], circle(100), [circle(90)]));
  const inside = compileMovingBoardBoundary(
    'inside',
    part('inner-ring', [0, 0, 0], circle(20), [circle(18)]),
    { kind: 'translation', coordinateIndex: 0, unit: 'mm', axisFrameUnit: [1, 0, 0] },
  );
  const pairs = ring.cells.length * inside.cells.length;
  assert.ok(pairs > 100000, `actual convex material pair count ${pairs}`);
  const safe = certifyMovingBoardInterval([ring, inside], [0], [0.1], { maximumCellIntervals: 500 });
  assert.equal(safe.status, 'passed');
  assert.equal(safe.checkedBoardPairs, 1);
  assert.equal(safe.hierarchyCertifiedCellPairs, pairs);
  assert.equal(safe.certifiedCellIntervals, pairs);
  assert.ok(safe.hierarchyBoxTests < 500);
  assert.equal(safe.physicalPassed, false);
  assert.equal(certifyMovingBoardInterval([ring, inside], [150], [150]).status, 'passed');
  const crossing = certifyMovingBoardInterval([ring, inside], [0], [150]);
  assert.equal(crossing.status, 'failed');
  assert.equal(crossing.code, 'ACTUAL_MATERIAL_OVERLAP');
  assert.ok(crossing.atFraction! > 0 && crossing.atFraction! < 1);
});
