import { preciseSumProducts } from './floating-precise-sums';

/** Same diagonally-scaled SPD Cholesky admission as solveFloatingMass, with
 * one retained factorization and three fixed accurate-residual corrections.
 * This solves one frozen linear system more accurately. It does not change
 * simulation time steps, contact tolerances, budgets, or rerun trajectories. */
export function factorRefinedFloatingMass(input: readonly (readonly number[])[]) {
  const n = input.length;
  const matrix = input.map((row) => [...row]);
  if (!n || matrix.some((row) => row.length !== n || !Array.from(row).every(Number.isFinite))) {
    throw new Error('Generalized mass matrix must be finite and square.');
  }
  const diagonal = matrix.map((row, i) => {
    if (!(row[i] > 0)) {
      throw new Error('Generalized mass must be positive definite.');
    }
    return Math.sqrt(row[i]);
  });
  const l = Array.from({ length: n }, () => Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      if (
        Math.abs(matrix[i][j] - matrix[j][i]) >
        1e-12 * Math.max(Math.abs(matrix[i][j]), Math.abs(matrix[j][i]), diagonal[i] * diagonal[j])
      ) {
        throw new Error('Generalized mass must be symmetric.');
      }
      let value = matrix[i][j] / diagonal[i] / diagonal[j];
      for (let k = 0; k < j; k++) {
        value -= l[i][k] * l[j][k];
      }
      if (i === j) {
        if (!(value > Number.EPSILON * 64 * n)) {
          throw new Error(
            'Generalized mass is singular or outside the declared numerical conditioning range.',
          );
        }
        l[i][j] = Math.sqrt(value);
      } else {
        l[i][j] = value / l[j][j];
      }
    }
  }
  const triangular = (rhs: readonly number[]) => {
    const y = Array<number>(n).fill(0);
    const x = Array<number>(n).fill(0);
    for (let i = 0; i < n; i++) {
      let value = rhs[i] / diagonal[i];
      for (let j = 0; j < i; j++) {
        value -= l[i][j] * y[j];
      }
      y[i] = value / l[i][i];
    }
    for (let i = n - 1; i >= 0; i--) {
      let value = y[i];
      for (let j = i + 1; j < n; j++) {
        value -= l[j][i] * x[j];
      }
      x[i] = value / l[i][i];
    }
    return x.map((value, i) => value / diagonal[i]);
  };
  return (rhs: readonly number[]) => {
    if (rhs.length !== n || !Array.from(rhs).every(Number.isFinite)) {
      throw new Error('Mass right-hand side must be finite and dimensionally complete.');
    }
    const x = triangular(rhs);
    for (let pass = 0; pass < 3; pass++) {
      const residual = matrix.map((row, i) =>
        preciseSumProducts([[rhs[i]], ...row.map((value, j) => [-value, x[j]])]),
      );
      const delta = triangular(residual);
      for (let i = 0; i < n; i++) {
        x[i] += delta[i];
      }
    }
    if (!x.every(Number.isFinite)) {
      throw new Error('Refined mass solution is not finite.');
    }
    return x;
  };
}
