import test from 'node:test';
import assert from 'node:assert/strict';
import { solveLocalCoulomb, solveFloatingCoulombContact } from '../src/mechanics/floating-friction';
import { solveFloatingMass } from '../src/mechanics/floating-base-physics';
const identity = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];
const near = (a: number, b: number, tolerance = 1e-9) =>
  assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b}`);
const dot = (a: number[], b: number[]) => a.reduce((sum, v, i) => sum + v * b[i], 0);

test('actual 107-board pilot near-stick contact removes chart roundoff within the same budget and unchanged actual law', () => {
  // Captured first gravity+motor half-kick contact; the old candidate exceeded
  // the unchanged 1024*EPS impulse-direction bound by one angular ulp.
  const w = [
    [23.303065091947495, -4.679003094302184, -4.9417220550195715],
    [-4.679003094302183, 9.612158973148006, -7.514819851183404],
    [-4.941722055019572, -7.514819851183404, 26.85595545957409],
  ];
  const rhs: [number, number, number] = [-2.828481760901377, 0.39016063018274716, 0.4940340536588757];
  const r = solveLocalCoulomb(w, rhs, 0.3);
  assert.equal(r.status, 'passed', r.reason);
  assert.equal(r.mode, 'sliding');
  assert.ok(r.iterations <= 200);
  assert.ok(r.iterations > 55);
  const [normal, t1, t2] = r.impulseKgMmPerSec;
  const post = rhs.map((value, index) => value + dot(w[index], r.impulseKgMmPerSec));
  const speed = Math.hypot(post[1], post[2]);
  assert.ok(speed > 1e-9 && speed < 0.0001);
  assert.ok(Math.abs(post[0]) <= 1e-9);
  assert.ok(
    Math.hypot(t1 + (0.3 * normal * post[1]) / speed, t2 + (0.3 * normal * post[2]) / speed) <=
      Math.max(1, 0.3 * normal) * Number.EPSILON * 1024,
  );
  assert.ok(r.kineticEnergyChangeKgMm2PerSec2 <= r.energyRoundoffBoundKgMm2PerSec2);
  const exhausted = solveLocalCoulomb(w, rhs, 0.3, { maximumIterations: 55 });
  assert.equal(exhausted.status, 'incomplete');
  assert.ok(exhausted.iterations <= 55, 'polishing must not spend extra budget');
});

test('isotropic slip is a true Coulomb disk with zero normal dilation; the associated QP counterexample is different', () => {
  const result = solveLocalCoulomb(identity, [-1, 1, 0], 0.5);
  assert.equal(result.status, 'passed', result.reason);
  assert.equal(result.mode, 'sliding');
  result.impulseKgMmPerSec.forEach((v, i) => near(v, [1, -0.5, 0][i]));
  near(result.normalVelocityMmPerSec, 0);
  near(result.tangentVelocityMmPerSec[0], 0.5);
  near(result.kineticEnergyChangeKgMm2PerSec2, -0.875);
  const associatedImpulse = [1.2, -0.6, 0];
  near(-1 + associatedImpulse[0], 0.2);
  assert.notEqual(
    result.impulseKgMmPerSec[0],
    associatedImpulse[0],
    'no cone-QP dilatancy may be substituted for vnPost=0',
  );
  assert.equal(result.coefficientSource, 'declared-unmeasured');
});
test('coupled anisotropic full W recovers independently constructed post-velocity slip and opposes post rather than pre direction', () => {
  const w = [
    [2, 0.6, -0.4],
    [0.6, 1.5, 0.3],
    [-0.4, 0.3, 2.2],
  ];
  const expected = [0.7, -0.168, -0.224];
  const post = [0, 1.2, 1.6];
  const pre = post.map((value, i) => value - dot(w[i], expected)) as [number, number, number];
  const r = solveLocalCoulomb(w, pre, 0.4);
  assert.equal(r.status, 'passed', r.reason);
  assert.equal(r.mode, 'sliding');
  r.impulseKgMmPerSec.forEach((value, i) => near(value, expected[i]));
  near(r.normalVelocityMmPerSec, 0);
  r.tangentVelocityMmPerSec.forEach((value, i) => near(value, post[i + 1]));
  assert.ok(Math.abs(pre[1] / pre[2] - 0.75) > 0.1);
  near(r.impulseKgMmPerSec[1] / r.impulseKgMmPerSec[2], 0.75);
  assert.ok(r.kineticEnergyChangeKgMm2PerSec2 < 0);
});
test('static friction resolves two tangent directions inside its actual cone and normal-only mu=0 allows a real singular tooth tangent', () => {
  const stick = solveLocalCoulomb(identity, [-2, 0.3, -0.4], 0.5);
  assert.equal(stick.status, 'passed', stick.reason);
  assert.equal(stick.mode, 'sticking');
  assert.deepEqual(stick.impulseKgMmPerSec, [2, -0.3, 0.4]);
  stick.tangentVelocityMmPerSec.forEach((v) => near(v, 0));
  const free = solveLocalCoulomb(
    [
      [2, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ],
    [-3, 0, 0],
    0,
  );
  assert.equal(free.status, 'passed');
  assert.equal(free.mode, 'frictionless');
  assert.deepEqual(free.impulseKgMmPerSec, [1.5, 0, 0]);
  near(free.normalVelocityMmPerSec, 0);
  near(free.kineticEnergyChangeKgMm2PerSec2, -2.25);
  assert.equal(
    solveLocalCoulomb(
      [
        [2, 0, 0],
        [0, 0, 0],
        [0, 0, 0],
      ],
      [-3, 1, 0],
      0.2,
    ).status,
    'incomplete',
  );
});
test('separating contact has no tensile adhesion/friction, and unresolved strong normal coupling is not regularized', () => {
  const open = solveLocalCoulomb(identity, [2, 5, -7], 0.9);
  assert.equal(open.status, 'passed');
  assert.equal(open.mode, 'open');
  assert.deepEqual(open.impulseKgMmPerSec, [0, 0, 0]);
  near(open.kineticEnergyChangeKgMm2PerSec2, 0);
  const painleve = solveLocalCoulomb(
    [
      [1, 0.9, 0],
      [0.9, 1, 0],
      [0, 0, 1],
    ],
    [-1, -10, 0],
    2,
  );
  assert.equal(painleve.status, 'incomplete');
  assert.match(painleve.reason!, /Painleve/);
  for (const w of [
    [
      [1, 2, 0],
      [2, 1, 0],
      [0, 0, 1],
    ],
    [
      [1, 0.1, 0],
      [0.2, 1, 0],
      [0, 0, 1],
    ],
    [
      [NaN, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
  ]) {
    assert.equal(solveLocalCoulomb(w, [-1, 2, 1], 0.3).status, 'incomplete');
  }
});
test('one declared root budget never changes precision or accepts an unfinished sliding equation', () => {
  const w = [
    [2, 0.6, -0.4],
    [0.6, 1.5, 0.3],
    [-0.4, 0.3, 2.2],
  ];
  const r = solveLocalCoulomb(w, [-1.3888, 1.0992, 2.4232], 0.4, { maximumIterations: 1 });
  assert.equal(r.status, 'incomplete');
  assert.match(r.reason!, /budget/);
  assert.throws(() => solveLocalCoulomb(identity, [-1, 2, 0], -0.1), /nonnegative/);
  assert.throws(
    () => solveLocalCoulomb(identity, [-1, 2, 0], 0.3, { velocityToleranceMmPerSec: 0 }),
    /positive/,
  );
});
test('complete coupled M wrapper changes the actual common velocity and independently balances kinetic energy', () => {
  const w = [
    [2, 0.6, -0.4],
    [0.6, 1.5, 0.3],
    [-0.4, 0.3, 2.2],
  ];
  const matrix = identity.map((row) => solveFloatingMass(w, row));
  const velocity = [-1.3888, 1.0992, 2.4232];
  const r = solveFloatingCoulombContact(
    matrix,
    velocity,
    [1, 0, 0],
    [
      [0, 1, 0],
      [0, 0, 1],
    ],
    0.4,
  );
  assert.equal(r.status, 'passed', r.reason);
  r.velocity.forEach((v, i) => near(v, [0, 1.2, 1.6][i]));
  near(r.observedKineticDifferenceKgMm2PerSec2, r.kineticEnergyChangeKgMm2PerSec2);
  assert.ok(r.kineticEnergyChangeKgMm2PerSec2 < 0);
  assert.deepEqual(velocity, [-1.3888, 1.0992, 2.4232]);
  const singular = solveFloatingCoulombContact([[2]], [-3], [1], [[0], [0]], 0);
  assert.equal(singular.status, 'passed');
  near(singular.velocity[0], 0);
  assert.equal(solveFloatingCoulombContact([[2]], [-3], [1], [[0], [0]], 0.4).status, 'incomplete');
});
test('rotating an orthonormal tangent basis and changing physical velocity units preserve the same disk impulse and operator energy', () => {
  const w = [
    [2, 0.6, -0.4],
    [0.6, 1.5, 0.3],
    [-0.4, 0.3, 2.2],
  ];
  const pre = [-1.3888, 1.0992, 2.4232] as [number, number, number];
  const r = solveLocalCoulomb(w, pre, 0.4);
  const c = Math.cos(0.73);
  const s = Math.sin(0.73);
  const basis = [
    [1, 0, 0],
    [0, c, s],
    [0, -s, c],
  ];
  const transpose = basis[0].map((_, i) => basis.map((row) => row[i]));
  const rotated = basis.map((row) =>
    transpose[0].map((_, j) =>
      row.reduce(
        (sum, value, i) =>
          sum +
          value *
            dot(
              w[i],
              transpose.map((line) => line[j]),
            ),
        0,
      ),
    ),
  );
  const vc = basis.map((row) => dot(row, pre)) as [number, number, number];
  const expected = basis.map((row) => dot(row, r.impulseKgMmPerSec));
  const turned = solveLocalCoulomb(rotated, vc, 0.4);
  assert.equal(turned.status, 'passed', turned.reason);
  turned.impulseKgMmPerSec.forEach((value, i) => near(value, expected[i]));
  near(turned.kineticEnergyChangeKgMm2PerSec2, r.kineticEnergyChangeKgMm2PerSec2);
  const fast = solveLocalCoulomb(w, pre.map((value) => value * 100) as [number, number, number], 0.4);
  assert.equal(fast.status, 'passed', fast.reason);
  fast.impulseKgMmPerSec.forEach((value, i) => near(value, r.impulseKgMmPerSec[i] * 100, 1e-8));
  near(fast.kineticEnergyChangeKgMm2PerSec2, r.kineticEnergyChangeKgMm2PerSec2 * 10000, 1e-8);
});
test('a W-predicted zero cannot accept actual large-common-velocity cancellation; stable operator energy is retained as a rejected candidate', () => {
  const c = Math.SQRT1_2;
  const r = solveFloatingCoulombContact(
    identity,
    [1e16, 1e16 + 2, 0],
    [c, -c, 0],
    [
      [c, c, 0],
      [0, 0, 1],
    ],
    0,
  );
  assert.equal(r.status, 'incomplete');
  assert.match(r.reason!, /returned floating velocity/);
  near(r.predictedContactVelocityMmPerSec[0], 0);
  assert.ok(r.actualContactVelocityMmPerSec[0] < 0);
  assert.ok(r.kineticEnergyChangeKgMm2PerSec2 < 0);
  assert.equal(
    r.observedKineticDifferenceKgMm2PerSec2,
    0,
    'huge energy subtraction may hide the small dissipative contact operator',
  );
});
test('all independently constructed slip directions, including half-angle chart poles, retain real normal closure and one bounded root budget', () => {
  const w = [
    [2, 0.6, -0.4],
    [0.6, 1.5, 0.3],
    [-0.4, 0.3, 2.2],
  ];
  const angles = [
    -Math.PI,
    -Math.PI + 1e-10,
    Math.PI - 1e-10,
    ...Array.from({ length: 32 }, (_, i) => (i * 2 * Math.PI) / 32),
  ];
  for (const angle of angles) {
    const direction = [Math.cos(angle), Math.sin(angle)];
    const expected = [0.7, -0.28 * direction[0], -0.28 * direction[1]];
    const post = [0, 2 * direction[0], 2 * direction[1]];
    const pre = post.map((value, i) => value - dot(w[i], expected)) as [number, number, number];
    const r = solveLocalCoulomb(w, pre, 0.4);
    assert.equal(r.status, 'passed', `${angle}: ${r.reason}`);
    assert.ok(r.iterations <= 200);
    r.impulseKgMmPerSec.forEach((value, i) => near(value, expected[i]));
    near(r.normalVelocityMmPerSec, 0);
    assert.ok(r.kineticEnergyChangeKgMm2PerSec2 <= r.energyRoundoffBoundKgMm2PerSec2);
  }
});
