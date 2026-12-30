/** Remove only roundoff from an already solved homogeneous contact constraint.
 * The rows, their rank and the retained free coordinates determine the result;
 * no frame / translation / rotation coordinate is designated as fixed.
 * Callers must separately prove real contact feasibility and bound the change
 * against their original mass/impulse reconstruction roundoff allowance.
 */
export function closeHomogeneousContactRows(rows: readonly (readonly number[])[], vector: readonly number[]) {
  const n = vector.length;
  if (!n || !rows.length || vector.some((value) => !Number.isFinite(value))) {
    throw new Error('Contact nullspace needs finite coordinates and actual rows.');
  }
  const matrix = rows.map((row) => {
    if (row.length !== n || row.some((value) => !Number.isFinite(value))) {
      throw new Error('Actual contact row dimensions must match finite coordinates.');
    }
    const scale = Math.max(...row.map(Math.abs));
    return scale > 0 ? row.map((value) => value / scale) : Array<number>(n).fill(0);
  });
  const pivots: number[] = [];
  const rankTolerance = Number.EPSILON * 256 * n;
  for (let column = 0; column < n && pivots.length < matrix.length; column++) {
    const next = pivots.length;
    let selected = next;
    for (let row = next + 1; row < matrix.length; row++) {
      if (Math.abs(matrix[row][column]) > Math.abs(matrix[selected][column])) {
        selected = row;
      }
    }
    if (Math.abs(matrix[selected][column]) <= rankTolerance) {
      continue;
    }
    [matrix[next], matrix[selected]] = [matrix[selected], matrix[next]];
    const pivot = matrix[next][column];
    matrix[next] = matrix[next].map((value) => value / pivot);
    matrix[next][column] = 1;
    for (let row = 0; row < matrix.length; row++) {
      if (row === next) {
        continue;
      }
      const factor = matrix[row][column];
      if (factor !== 0) {
        matrix[row] = matrix[row].map((value, i) => value - factor * matrix[next][i]);
      }
      matrix[row][column] = 0;
    }
    pivots.push(column);
  }
  const pivotSet = new Set(pivots);
  const free = Array.from({ length: n }, (_, i) => i).filter((i) => !pivotSet.has(i));
  const result = [...vector];
  pivots.forEach((column, row) => {
    result[column] = -free.reduce((sum, i) => sum + matrix[row][i] * result[i], 0);
  });
  if (result.some((value) => !Number.isFinite(value))) {
    throw new Error('Derived contact nullspace is not finite.');
  }
  return {
    value: result,
    delta: result.map((value, i) => value - vector[i]),
    rank: pivots.length,
    pivotCoordinates: pivots,
    freeCoordinates: free,
    residuals: rows.map((row) => row.reduce((sum, value, i) => sum + value * result[i], 0)),
  };
}
