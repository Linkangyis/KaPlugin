import test from 'node:test';
import assert from 'node:assert/strict';
import { compileGroundContactKkt } from '../src/mechanics/floating-ground-kkt';
import { solveFloatingMass } from '../src/mechanics/floating-base-physics';
const points = [
  [-40, -30, -20],
  [40, -30, -20],
  [-40, -30, 20],
  [40, -30, 20],
];
const rowsFor = (x: number, y: number, z: number) => [
  [1, 0, 0, 0, z, -y, 0],
  [0, 1, 0, -z, 0, x, 0],
  [0, 0, 1, y, -x, 0, 0],
];
const mass = [0.2, 0.2, 0.2, 30, 40, 50, 0.3].map((value, i, diagonal) =>
  diagonal.map((_, j) => (i === j ? value : 0)),
);
mass[5][6] = mass[6][5] = 0.2;
const dot = (a: number[], b: number[]) => a.reduce((sum, v, i) => sum + v * b[i], 0);

test('actual point rows give exact static coordinates with independent shaft motion and reconstructed physical momentum', () => {
  const rows = points.flatMap(([x, y, z]) => rowsFor(x, y, z));
  const input = [0, -5, 0, 0, 0, 0, 6];
  const kkt = compileGroundContactKkt(mass, rows, solveFloatingMass);
  const result = kkt.project(input);
  assert.equal(kkt.rank, 6);
  assert.deepEqual(kkt.freeCoordinates, [6]);
  result.velocity.slice(0, 6).forEach((v) => assert.equal(v, 0));
  assert.equal(result.velocity[6], 6);
  result.rowVelocity.forEach((v) => assert.equal(v, 0));
  result.momentumResidual.forEach((v) => assert.ok(Math.abs(v) < 1e-13));
  for (let i = 0; i < 4; i++) {
    assert.ok(result.multipliers[3 * i + 1] > 0);
    assert.ok(Math.abs(result.multipliers[3 * i]) < 1e-14);
    assert.ok(Math.abs(result.multipliers[3 * i + 2]) < 1e-14);
  }
  const recovered = solveFloatingMass(mass, result.generalizedImpulse);
  recovered.forEach((v, i) => assert.ok(Math.abs(v - result.velocity[i] + input[i]) < 1e-13));
});

test('permuting real contacts gives the same physical candidate and the corresponding permuted reactions', () => {
  const rows = points.flatMap(([x, y, z]) => rowsFor(x, y, z));
  const input = [0.01, -5, 0.02, 0.003, -0.002, 0.005, 6];
  const order = [9, 4, 6, 1, 10, 11, 0, 7, 2, 3, 8, 5];
  const first = compileGroundContactKkt(mass, rows, solveFloatingMass).project(input);
  const second = compileGroundContactKkt(
    mass,
    order.map((i) => rows[i]),
    solveFloatingMass,
  ).project(input);
  second.velocity.forEach((v, i) => assert.ok(Math.abs(v - first.velocity[i]) < 1e-13));
  second.multipliers.forEach((v, i) => assert.ok(Math.abs(v - first.multipliers[order[i]]) < 1e-13));
});

test('a real point support leaves pivot rotations and an absent support leaves all motion unchanged', () => {
  const rows = rowsFor(3, -7, 11);
  const input = [1, -5, 2, 0.2, -0.3, 0.4, 6];
  const kkt = compileGroundContactKkt(mass, rows, solveFloatingMass);
  const result = kkt.project(input);
  assert.equal(kkt.rank, 3);
  assert.ok(Math.hypot(...result.velocity.slice(3, 6)) > 0.1);
  result.rowVelocity.forEach((v) => assert.ok(Math.abs(v) < 1e-14));
  result.momentumResidual.forEach((v) => assert.ok(Math.abs(v) < 1e-13));
  const free = compileGroundContactKkt(mass, [], solveFloatingMass);
  assert.equal(free.rank, 0);
  assert.deepEqual(free.project(input).velocity, input);
});

test('the candidate minimizes kinetic change in the actual mass metric but does not silently certify tensile contact reactions', () => {
  const rows = points.flatMap(([x, y, z]) => rowsFor(x, y, z));
  const upward = [0, 5, 0, 0, 0, 0, 6];
  const candidate = compileGroundContactKkt(mass, rows, solveFloatingMass).project(upward);
  assert.ok(
    candidate.multipliers.some((value, i) => i % 3 === 1 && value < 0),
    'a caller must reject the tensile candidate and release support',
  );
  const kinetic = (v: number[]) =>
    0.5 *
    dot(
      v,
      mass.map((row) => dot(row, v)),
    );
  assert.ok(kinetic(candidate.velocity) < kinetic(upward));
  assert.throws(() => compileGroundContactKkt([[0]], [[1]], solveFloatingMass), /positive/);
});
