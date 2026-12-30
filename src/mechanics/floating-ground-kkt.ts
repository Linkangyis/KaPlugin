import { closeHomogeneousContactRows } from './floating-nullspace';

type SymmetricSolve = (matrix: readonly number[][], rhs: readonly number[]) => number[];
const dot = (a: readonly number[], b: readonly number[]) =>
  a.reduce((sum, value, i) => sum + value * b[i], 0);

/** Candidate static-contact KKT solve in the actual row nullspace.
 * It has no body names, world/base masks, friction constants or anchoring flag.
 * The caller must validate every returned normal/Coulomb reaction, every other
 * simultaneous contact, the original mass/impulse residual and energy bounds.
 * RREF pivot coordinates form a dual basis without squaring the condition
 * number of a selected nearly dependent set of original contact rows.
 */
export function compileGroundContactKkt(
  massInput: readonly number[][],
  rowsInput: readonly (readonly number[])[],
  solve: SymmetricSolve,
) {
  const n = massInput.length;
  const mass = massInput.map((row) => [...row]);
  const rows = rowsInput.map((row) => [...row]);
  if (!n || mass.some((row) => row.length !== n || row.some((value) => !Number.isFinite(value)))) {
    throw new Error('Ground KKT needs a finite square actual mass matrix.');
  }
  if (rows.some((row) => row.length !== n || row.some((value) => !Number.isFinite(value)))) {
    throw new Error('Ground KKT contact rows must match the actual coordinates.');
  }
  // Validate the actual SPD matrix through the same unregularized solver.
  solve(mass, Array<number>(n).fill(0));
  const structure = rows.length
    ? closeHomogeneousContactRows(rows, Array<number>(n).fill(0))
    : { rank: 0, pivotCoordinates: [], freeCoordinates: Array.from({ length: n }, (_, i) => i) };
  const columns = structure.freeCoordinates.map((index) => {
    const unit = Array<number>(n).fill(0);
    unit[index] = 1;
    return rows.length ? closeHomogeneousContactRows(rows, unit).value : unit;
  });
  const reducedMass = columns.map((a) =>
    columns.map((b) =>
      dot(
        a,
        mass.map((row) => dot(row, b)),
      ),
    ),
  );
  const coefficients = rows.map((row) => structure.pivotCoordinates.map((index) => row[index]));
  const distribution = structure.pivotCoordinates.map((_, i) =>
    structure.pivotCoordinates.map((__, j) => coefficients.reduce((sum, row) => sum + row[i] * row[j], 0)),
  );
  return {
    rank: structure.rank,
    freeCoordinates: Object.freeze([...structure.freeCoordinates]),
    project(input: readonly number[]) {
      if (input.length !== n || input.some((value) => !Number.isFinite(value))) {
        throw new Error('Ground KKT input velocity must be finite and complete.');
      }
      if (!structure.rank) {
        return {
          velocity: [...input],
          multipliers: rows.map(() => 0),
          generalizedImpulse: Array<number>(n).fill(0),
          momentumResidual: Array<number>(n).fill(0),
          rowVelocity: rows.map((row) => dot(row, input)),
        };
      }
      const momentum = mass.map((row) => dot(row, input));
      const freeVelocity = columns.length
        ? solve(
            reducedMass,
            columns.map((column) => dot(column, momentum)),
          )
        : [];
      const velocity = Array.from({ length: n }, (_, i) =>
        columns.reduce((sum, column, j) => sum + column[i] * freeVelocity[j], 0),
      );
      const delta = velocity.map((value, i) => value - input[i]);
      const reaction = mass.map((row) => dot(row, delta));
      const desired = structure.pivotCoordinates.map((index) => reaction[index]);
      const distributionWeights = solve(distribution, desired);
      const multipliers = coefficients.map((row) => dot(row, distributionWeights));
      const reconstruct = () =>
        Array.from({ length: n }, (_, i) => rows.reduce((sum, row, j) => sum + row[i] * multipliers[j], 0));
      let impulse = reconstruct();
      // Fixed arithmetic refinement uses the ORIGINAL actual contact rows.
      // It removes small cross-component cancellation errors (for example a
      // spurious yaw impulse in a symmetric support), without changing mass,
      // geometry, precision, time step or any physical acceptance tolerance.
      for (let pass = 0; pass < 2; pass++) {
        const missing = structure.pivotCoordinates.map((index) => reaction[index] - impulse[index]);
        const weights = solve(distribution, missing);
        multipliers.forEach((_, i) => {
          multipliers[i] += dot(coefficients[i], weights);
        });
        impulse = reconstruct();
      }
      const residual = reaction.map((value, i) => value - impulse[i]);
      if ([...velocity, ...multipliers, ...impulse, ...residual].some((value) => !Number.isFinite(value))) {
        throw new Error('Ground KKT candidate is not finite.');
      }
      return {
        velocity,
        multipliers,
        generalizedImpulse: impulse,
        momentumResidual: residual,
        rowVelocity: rows.map((row) => dot(row, velocity)),
      };
    },
  };
}
