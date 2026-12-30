import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import type { Part, Vec3 } from '../src/core/types';
import { rectangle } from '../src/core/geometry';
import {
  boardMotionPoint,
  compileBoardMotionBody,
  evaluateBoardMotionBody,
  assembleBoardCoordinateMass,
  type BoardMotionOperation,
  type BoardCoordinateUnit,
} from '../src/mechanics/board-motion-chain';
import { solveFloatingMass } from '../src/mechanics/floating-base-physics';

const part = (id: string, position: Vec3, holes: Part['holes'] = []): Part => ({
  id,
  code: id,
  name: id,
  outline: rectangle(-3, -2, 6, 4),
  holes,
  position,
  rotation: [0, 0, 0],
  thickness: 3,
  stockId: 'wood-3mm',
  materialId: 'wood',
  moduleId: null,
  visible: true,
  locked: false,
  notes: 'Raw motion algebra fixture, not a construction certificate',
});
const close = (actual: number, expected: number, tolerance = 1e-7) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} versus ${expected}`);

test('real point serial orbit, local spin and linear travel have independent analytic mixed-unit Jacobian and Hessian', () => {
  const units: BoardCoordinateUnit[] = ['rad', 'mm', 'rad'];
  const operations: BoardMotionOperation[] = [
    { kind: 'rotate-z', coordinate: 2, axisFrameMm: [15, 1, 2], direction: -1 },
    { kind: 'translate', coordinate: 1, axisFrameUnit: [0, 1, 0] },
    { kind: 'rotate-z', coordinate: 0, axisFrameMm: [2, -3, 1], direction: 1 },
  ];
  const point: Vec3 = [18, 3, 4];
  const q = [0.43, 2.7, -0.92];
  const actual = boardMotionPoint(units, operations, point, q);
  for (let i = 0; i < 3; i++) {
    const h = 1e-5;
    const plus = [...q];
    const minus = [...q];
    plus[i] += h;
    minus[i] -= h;
    const a = boardMotionPoint(units, operations, point, plus);
    const b = boardMotionPoint(units, operations, point, minus);
    for (let axis = 0; axis < 3; axis++) {
      close(
        actual.jacobianFrameMmPerCoordinate[i][axis],
        (a.pointFrameMm[axis] - b.pointFrameMm[axis]) / (2 * h),
        3e-9,
      );
      for (let j = 0; j < 3; j++) {
        close(
          actual.hessianFrameMmPerCoordinates2[j][i][axis],
          (a.jacobianFrameMmPerCoordinate[j][axis] - b.jacobianFrameMmPerCoordinate[j][axis]) / (2 * h),
          3e-9,
        );
        close(
          actual.hessianFrameMmPerCoordinates2[j][i][axis],
          actual.hessianFrameMmPerCoordinates2[i][j][axis],
          1e-12,
        );
      }
    }
  }
  // Independent reference uses native rigid transforms, not the derivative helper.
  const z = new THREE.Vector3(0, 0, 1);
  const expected = new THREE.Vector3(...point)
    .sub(new THREE.Vector3(15, 1, 2))
    .applyAxisAngle(z, -q[2])
    .add(new THREE.Vector3(15, 1, 2));
  expected.y += q[1];
  expected
    .sub(new THREE.Vector3(2, -3, 1))
    .applyAxisAngle(z, q[0])
    .add(new THREE.Vector3(2, -3, 1));
  actual.pointFrameMm.forEach((value, i) => close(value, expected.getComponent(i), 1e-12));
  assert.deepEqual(actual.angularJacobianFramePerCoordinate, [
    [0, 0, 1],
    [0, 0, 0],
    [0, 0, -1],
  ]);
});

test('cam roller pin travels in mm while its genuine board independently spins in rad, retaining holes and source geometry', () => {
  const units: BoardCoordinateUnit[] = ['rad', 'mm', 'rad'];
  const source = part('roller', [0, 36, 3], [rectangle(-1, -1, 2, 2)]);
  const before = JSON.stringify(source);
  const body = compileBoardMotionBody(
    'roller-body',
    [source],
    units,
    [
      { kind: 'rotate-z', coordinate: 2, axisFrameMm: [0, 36, 3], direction: 1 },
      { kind: 'translate', coordinate: 1, axisFrameUnit: [0, 1, 0] },
    ],
    700,
  );
  const pose = evaluateBoardMotionBody(body, [123, 0.7, 8]);
  close(body.mass.massKg, ((24 - 4) * 3 * 700) / 1e9, 1e-16);
  assert.equal(body.physicalPassed, false);
  assert.equal(JSON.stringify(source), before);
  pose.centerFrameMm.forEach((value, i) => close(value, [0, 36.7, 3][i], 1e-12));
  pose.linearJacobianFrameMmPerCoordinate.flat().forEach((value, i) => close(value, i === 4 ? 1 : 0, 1e-12));
  assert.deepEqual(pose.angularJacobianFramePerCoordinate, [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 1],
  ]);
  assert.deepEqual(pose.partIds, ['roller']);
  assert.notDeepEqual(
    pose.rotationDeltaFrame,
    evaluateBoardMotionBody(body, [123, 0.7, 0]).rotationDeltaFrame,
  );
  assert.ok(Object.isFrozen(body.mass.inertiaAtCenterKgMm2));
});

test('full board mass assembly preserves independent angle, travel and free-wheel coordinates, energy and uniform free fall', () => {
  const units: BoardCoordinateUnit[] = ['rad', 'mm', 'rad'];
  const bodies = [
    compileBoardMotionBody('frame', [part('frame', [0, 0, 0])], units, []),
    compileBoardMotionBody('cam', [part('cam', [2, 10, 3])], units, [
      { kind: 'rotate-z', coordinate: 0, axisFrameMm: [0, 10, 3], direction: 1 },
    ]),
    compileBoardMotionBody('slider', [part('slider', [0, 20, 6])], units, [
      { kind: 'translate', coordinate: 1, axisFrameUnit: [0, 1, 0] },
    ]),
    compileBoardMotionBody('wheel', [part('wheel', [1, 20, 3])], units, [
      { kind: 'rotate-z', coordinate: 2, axisFrameMm: [0, 20, 3], direction: 1 },
      { kind: 'translate', coordinate: 1, axisFrameUnit: [0, 1, 0] },
    ]),
  ];
  const q = [0.8, 2.3, -0.2];
  const rate = [0.6, 3.2, -1.1];
  const velocity = [0, 0, 0, 0, 0, 0, ...rate];
  const rotation: [number, number, number, number] = [0, 0, 0, 1];
  const sample = (coords: number[], v = velocity) =>
    assembleBoardCoordinateMass(
      bodies.map((b) => evaluateBoardMotionBody(b, coords)),
      rotation,
      v,
    );
  const actual = sample(q);
  assert.equal(actual.matrix.length, 9);
  assert.deepEqual(actual.velocityUnits.slice(6), ['rad/s', 'mm/s', 'rad/s']);
  assert.equal(actual.physicalPassed, false);
  close(
    actual.kineticEnergyKgMm2PerSec2,
    0.5 *
      velocity.reduce(
        (sum, v, i) => sum + v * actual.matrix[i].reduce((s, m, j) => s + m * velocity[j], 0),
        0,
      ),
    1e-12,
  );
  const h = 1e-5;
  const partial = q.map((_, k) => {
    const plus = [...q];
    const minus = [...q];
    plus[k] += h;
    minus[k] -= h;
    const a = sample(plus).matrix;
    const b = sample(minus).matrix;
    return a.map((row, i) => row.map((v, j) => (v - b[i][j]) / (2 * h)));
  });
  for (let i = 0; i < 3; i++) {
    let expected = 0;
    for (let j = 0; j < 3; j++) {
      for (let k = 0; k < 3; k++) {
        expected += (partial[k][6 + i][6 + j] - 0.5 * partial[i][6 + j][6 + k]) * rate[j] * rate[k];
      }
    }
    close(actual.biasForce[6 + i], expected, 2e-9);
  }
  const rest = sample(q, Array(9).fill(0));
  const fall = solveFloatingMass(rest.matrix, rest.gravityForce);
  fall.forEach((a, i) => close(a, i === 1 ? -9810 : 0, 2e-8));
  assert.deepEqual(actual.bodyPartIds.flat().sort(), ['cam', 'frame', 'slider', 'wheel']);
});

test('wrong coordinate units, fictitious scale ratios, duplicate board mass and missing coordinates are rejected', () => {
  assert.throws(
    () =>
      compileBoardMotionBody(
        'bad',
        [part('a', [0, 0, 0])],
        ['mm'],
        [{ kind: 'rotate-z', coordinate: 0, axisFrameMm: [0, 0, 0], direction: 1 }],
      ),
    /radians/,
  );
  assert.throws(
    () =>
      boardMotionPoint(
        ['rad'],
        [{ kind: 'rotate-z', coordinate: 0, axisFrameMm: [0, 0, 0], direction: 2 as 1 }],
        [1, 0, 0],
        [0],
      ),
    /gear ratio/,
  );
  assert.throws(
    () =>
      compileBoardMotionBody(
        'bad',
        [part('a', [0, 0, 0])],
        ['rad'],
        [{ kind: 'translate', coordinate: 0, axisFrameUnit: [1, 0, 0] }],
      ),
    /millimetres/,
  );
  assert.throws(() => boardMotionPoint(['rad'], [], [0, 0, 0], []), /finite/);
  assert.throws(
    () => compileBoardMotionBody('bad', [part('a', [0, 0, 0]), part('a', [0, 0, 3])], ['rad'], []),
    /unique/,
  );
});
