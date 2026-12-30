import test from 'node:test';
import assert from 'node:assert/strict';
import { closeHomogeneousContactRows } from '../src/mechanics/floating-nullspace';
const pointRows = (x: number, y: number, z: number) => [
  [1, 0, 0, 0, z, -y, 0, 0, 0],
  [0, 1, 0, -z, 0, x, 0, 0, 0],
  [0, 0, 1, y, -x, 0, 0, 0, 0],
];

test('four actual noncollinear sticking points remove only the constrained roundoff coordinates and retain independent shafts', () => {
  const rows = [
    [-20, -30, -40],
    [20, -30, -40],
    [-20, -30, 40],
    [20, -30, 40],
  ].flatMap(([x, y, z]) => pointRows(x, y, z));
  const original = [1e-14, -2e-14, 3e-15, -1e-16, 2e-16, -3e-16, 0.002, -0.001, 0.0003];
  const result = closeHomogeneousContactRows(rows, original);
  assert.equal(result.rank, 6);
  assert.deepEqual(result.freeCoordinates, [6, 7, 8]);
  result.value.slice(0, 6).forEach((value) => assert.equal(Math.abs(value), 0));
  assert.deepEqual(result.value.slice(6), original.slice(6));
  result.residuals.forEach((value) => assert.equal(Math.abs(value), 0));
  assert.equal(original[0], 1e-14);
});

test('one actual point and repeated copies retain their genuine free pivot rotations', () => {
  const rows = pointRows(3, -7, 11);
  const vector = [0, 0, 0, 0.2, -0.3, 0.4, 0.8, -0.5, 0.1];
  for (const actual of [rows, [...rows, ...rows]]) {
    const result = closeHomogeneousContactRows(actual, vector);
    assert.equal(result.rank, 3);
    assert.deepEqual(result.value.slice(3), vector.slice(3));
    assert.ok(Math.hypot(...result.value.slice(3, 6)) > 0.1);
    result.residuals.forEach((value) => assert.ok(Math.abs(value) < 1e-14));
  }
});

test('arbitrary coordinate order and row scaling derive the same physical nullspace rather than a base coordinate mask', () => {
  const rows = [
    [-20, -30, -40],
    [20, -30, -40],
    [-20, -30, 40],
    [20, -30, 40],
  ].flatMap(([x, y, z]) => pointRows(x, y, z));
  const vector = [1e-14, -2e-14, 3e-15, -1e-16, 2e-16, -3e-16, 0.002, -0.001, 0.0003];
  const permutation = [8, 3, 6, 0, 4, 7, 1, 5, 2];
  const result = closeHomogeneousContactRows(rows, vector);
  const shuffledRows = rows.map((row, j) => permutation.map((i) => row[i] * (j % 2 ? -1e6 : 1e-6)));
  const shuffled = closeHomogeneousContactRows(
    shuffledRows,
    permutation.map((i) => vector[i]),
  );
  assert.equal(result.rank, 6);
  assert.equal(shuffled.rank, 6);
  shuffled.value.forEach((value, i) => assert.ok(Math.abs(value - result.value[permutation[i]]) < 1e-14));
  assert.throws(() => closeHomogeneousContactRows([[1, NaN]], [0, 0]), /finite/);
});

test('normal-only ground rows leave tangential translation and yaw free, while collinear sticking points leave their line pivot free', () => {
  const vector = [2, 1e-14, -3, 1e-16, 0.4, -2e-16, 0.002, -0.001, 0.0003];
  const corners = [
    [-20, -30, -40],
    [20, -30, -40],
    [-20, -30, 40],
    [20, -30, 40],
  ];
  const normal = closeHomogeneousContactRows(
    corners.map(([x, y, z]) => pointRows(x, y, z)[1]),
    vector,
  );
  assert.equal(normal.rank, 3);
  assert.equal(normal.value[0], 2);
  assert.equal(normal.value[2], -3);
  assert.equal(normal.value[4], 0.4);
  const line = closeHomogeneousContactRows(
    [pointRows(-10, 0, 0), pointRows(0, 0, 0), pointRows(10, 0, 0)].flat(),
    [0, 0, 0, 0.2, 0, 0, 0.002, 0, 0],
  );
  assert.equal(line.rank, 5);
  assert.equal(line.value[3], 0.2);
  assert.equal(line.value[6], 0.002);
});
