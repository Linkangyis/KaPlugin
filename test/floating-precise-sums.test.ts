import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createPreciseSum, preciseSum, preciseSumProducts } from '../src/mechanics/floating-precise-sums';
import { assembleBoardCoordinateMass } from '../src/mechanics/board-motion-chain';

// Independent exact integer representation of input IEEE doubles. Test-only:
// no BigInt arithmetic occurs in the simulation implementation.
function dyadic(value: number) {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);
  const field = Number((bits >> 52n) & 2047n);
  const fraction = bits & ((1n << 52n) - 1n);
  return {
    n: (bits >> 63n ? -1n : 1n) * (fraction + (field ? 1n << 52n : 0n)),
    e: field ? field - 1023 - 52 : -1074,
  };
}
function exactProducts(terms: number[][]) {
  const products = terms.map((term) =>
    term.reduce(
      (p, value) => {
        const v = dyadic(value);
        return { n: p.n * v.n, e: p.e + v.e };
      },
      { n: 1n, e: 0 },
    ),
  );
  const exponent = Math.min(...products.map((p) => p.e));
  let n = products.reduce((sum, p) => sum + (p.n << BigInt(p.e - exponent)), 0n);
  if (!n) {
    return 0;
  }
  const sign = n < 0n ? -1 : 1;
  if (n < 0n) {
    n = -n;
  }
  const shift = Math.max(0, n.toString(2).length - 53);
  let head = n >> BigInt(shift);
  if (shift) {
    const remainder = n - (head << BigInt(shift));
    const half = 1n << BigInt(shift - 1);
    if (remainder > half || (remainder === half && head & 1n)) {
      head++;
    }
  }
  return sign * Number(head) * 2 ** (exponent + shift);
}

test('physical product expansions preserve exact cancellation residual and are independent of body order', () => {
  assert.equal(preciseSum([1e16, 1, -1e16]), 1);
  const terms = [[1 + 2 ** -27, 1 - 2 ** -27], [-1]];
  assert.equal(preciseSumProducts(terms), -(2 ** -54));
  const sum = createPreciseSum();
  sum.addProduct(1e20, 0.1, 0.1);
  sum.addProduct(-1e20, 0.01);
  sum.addProduct(1e-20, 3);
  assert.equal(
    sum.value(),
    exactProducts([
      [1e20, 0.1, 0.1],
      [-1e20, 0.01],
      [1e-20, 3],
    ]),
  );
  for (let i = 1; i <= 80; i++) {
    const a = 1 + i * 0.1;
    const b = Math.sin(i);
    const c = 9810;
    const m = 0.01 + i * 0.0003;
    const entries = [
      [m, a, b, c],
      [-m, a, b, c],
      [m, a, b, 1e-20],
      [i / 7, -0.001],
      [1e-18, 3],
    ];
    const exact = exactProducts(entries);
    assert.ok(Math.abs(preciseSumProducts(entries) - exact) <= Math.abs(exact) * Number.EPSILON);
    assert.ok(
      Math.abs(preciseSumProducts([...entries].reverse()) - exact) <= Math.abs(exact) * Number.EPSILON,
    );
  }
  assert.throws(() => preciseSumProducts([[Infinity, 1]]), /finite/);
  assert.throws(() => preciseSumProducts([[1e308, 2]]), /representable/);
  assert.throws(() => preciseSumProducts([[Number.MIN_VALUE, 0.25]]), /representable/);
});

test('actual71 planetary gravity sums the same body masses and Jacobians as the independent exact ledger', async () => {
  const fixture = JSON.parse(await readFile('test/fixtures/planetary-static-force.json', 'utf8'));
  const bodies = fixture.bodies;
  const system = assembleBoardCoordinateMass(bodies, [0, 0, 0, 1], fixture.velocity);
  assert.equal(fixture.sourcePartIds.length, 71);
  assert.equal(bodies.length, 6);
  assert.equal(system.matrix.length, 11);
  for (let coordinate = 0; coordinate < 5; coordinate++) {
    const terms = bodies.map((body: any) => [
      body.massKg,
      body.linearJacobianFrameMmPerCoordinate[coordinate][1],
      -9810,
    ]);
    const exact = exactProducts(terms);
    assert.ok(
      Math.abs(system.gravityForce[6 + coordinate] - exact) <= Number.EPSILON * Math.abs(exact),
      'exact actual gravity column ' + coordinate,
    );
  }
  assert.ok(system.gravityForce[7] > 0 && system.gravityForce[7] < 1e-11, 'tiny real residual is retained');
  assert.ok(
    Math.abs(system.gravityForce[7] - fixture.system.gravityForce[7]) >
      0.1 * Math.abs(system.gravityForce[7]),
    'regression captures actual naive cancellation, not an invented test threshold',
  );
  const reverse = assembleBoardCoordinateMass([...bodies].reverse(), [0, 0, 0, 1], fixture.velocity);
  assert.deepEqual(reverse.gravityForce, system.gravityForce, 'body ordering must not alter gravity');
});
