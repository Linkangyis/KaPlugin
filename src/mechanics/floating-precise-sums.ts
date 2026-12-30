/** Error-free transforms retain low product/sum terms until the complete
 * physical sum is known. This is floating arithmetic, not a magnitude floor:
 * small real residuals survive cancellation. No simulated coordinate changes.
 * Nonrepresentable intermediate products are rejected, never silently zeroed. */
const SPLITTER = 134217729;
function sumPair(a: number, b: number): [number, number] {
  const sum = a + b;
  const bv = sum - a;
  const error = a - (sum - bv) + (b - bv);
  if (!Number.isFinite(sum) || !Number.isFinite(error)) {
    throw new Error('Physical sum is outside finite floating range.');
  }
  return [error, sum];
}
function split(a: number): [number, number] {
  const scaled = Math.abs(a) > 1e280;
  const a0 = scaled ? a * 2 ** -28 : a;
  const c = SPLITTER * a0;
  const high = c - (c - a0);
  const low = a0 - high;
  return scaled ? [high * 2 ** 28, low * 2 ** 28] : [high, low];
}
function productPair(a: number, b: number): [number, number] {
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    throw new Error('Physical product factors must be finite.');
  }
  if (a === 0 || b === 0) {
    return [0, 0];
  }
  const product = a * b;
  if (!Number.isFinite(product) || product === 0) {
    throw new Error('Physical product is outside representable floating range.');
  }
  const [ah, al] = split(a);
  const [bh, bl] = split(b);
  const error = al * bl - (product - ah * bh - al * bh - ah * bl);
  if (!Number.isFinite(error)) {
    throw new Error('Physical product residual is outside finite floating range.');
  }
  return [error, product];
}
function grow(expansion: readonly number[], value: number): number[] {
  if (!Number.isFinite(value)) {
    throw new Error('Physical sum term must be finite.');
  }
  const next: number[] = [];
  let q = value;
  for (const component of expansion) {
    const [error, sum] = sumPair(q, component);
    if (error !== 0) {
      next.push(error);
    }
    q = sum;
  }
  if (q !== 0 || !next.length) {
    next.push(q);
  }
  return next;
}
export function createPreciseSum() {
  let expansion: number[] = [];
  return {
    add(value: number) {
      expansion = grow(expansion, value);
    },
    addProduct(...factors: number[]) {
      if (factors.some((value) => !Number.isFinite(value))) {
        throw new Error('Physical product factors must be finite.');
      }
      if (factors.some((value) => value === 0)) {
        return;
      }
      let product: number[] = [1];
      for (const factor of factors) {
        let next: number[] = [];
        for (const value of product) {
          const [error, high] = productPair(value, factor);
          if (error !== 0) {
            next = grow(next, error);
          }
          next = grow(next, high);
        }
        product = next;
      }
      for (const value of product) {
        expansion = grow(expansion, value);
      }
    },
    value() {
      return expansion.reduce((sum, value) => sum + value, 0);
    },
  };
}
export function preciseSumProducts(terms: Iterable<readonly number[]>): number {
  const sum = createPreciseSum();
  for (const term of terms) {
    sum.addProduct(...term);
  }
  return sum.value();
}
export function preciseSum(values: Iterable<number>): number {
  const sum = createPreciseSum();
  for (const value of values) {
    sum.add(value);
  }
  return sum.value();
}
