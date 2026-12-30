import {
  constrainedFloatingKick,
  type FloatingMassSystem,
  type FloatingContactConstraint,
} from './floating-base-physics';
import { closeHomogeneousContactRows } from './floating-nullspace';
import { factorRefinedFloatingMass } from './floating-refined-mass';
import { preciseSum, preciseSumProducts } from './floating-precise-sums';

const dot = (a: readonly number[], b: readonly number[]) =>
  preciseSumProducts(a.map((value, i) => [value, b[i]]));
const multiply = (matrix: readonly number[][], v: readonly number[]) => matrix.map((row) => dot(row, v));

/** Continuous force on actual, already closed frictionless internal normals,
 * with the ORIGINAL coupled Coulomb solve acting on real ground rows in their
 * nullspace. No coordinate number, body name, gear ratio or unit is special.
 * This is only a frozen operator: the caller owns source/geometry admission,
 * opening-contact event times and complete material/ground interval proofs.
 * A new closing impact must not enter this continuing-force branch. */
export function constrainedNormalSubspaceForce(
  system: FloatingMassSystem,
  velocity: readonly number[],
  motorForce: readonly number[],
  contacts: readonly FloatingContactConstraint[],
  durationSec: number,
  diagnostic?: { reason?: string; details?: unknown },
) {
  const reject = (reason: string, details?: unknown) => {
    if (diagnostic) {
      diagnostic.reason = reason;
      diagnostic.details = details;
    }
    return undefined;
  };
  const n = system.matrix.length;
  const matrix = system.matrix;
  const tolerance = 1e-9;
  if (
    !n ||
    velocity.length !== n ||
    motorForce.length !== n ||
    ![...velocity, ...motorForce, durationSec].every(Number.isFinite) ||
    !(durationSec > 0)
  ) {
    throw new Error('Normal-subspace force needs finite complete actual coordinates.');
  }
  if (
    new Set(contacts.map((c) => c.id)).size !== contacts.length ||
    contacts.some(
      (c) =>
        !c.sourcePartIds.length ||
        c.normalJacobian.length !== n ||
        !Array.from(c.normalJacobian).every(Number.isFinite),
    )
  ) {
    throw new Error('Actual contact identities/normal rows must be complete.');
  }
  const internal = contacts.filter((c) => c.kind === 'internal');
  const ground = contacts.filter((c) => c.kind === 'ground');
  if (!internal.length || internal.some((c) => c.frictionCoefficient !== 0)) {
    return reject('no-frictionless-internal-subspace');
  }
  if (
    ground.some(
      (c) =>
        !c.tangentJacobianPair ||
        c.tangentJacobianPair.some((row) => row.length !== n || !Array.from(row).every(Number.isFinite)),
    )
  ) {
    throw new Error('Actual ground needs both full tangent rows.');
  }
  if (contacts.some((c) => Math.abs(dot(c.normalJacobian, velocity)) > tolerance)) {
    return reject(
      'not-a-continuing-normal',
      'An opening or new closing contact needs its own geometry/event chronology.',
    );
  }
  const solveMass = factorRefinedFloatingMass(matrix);
  const external = motorForce.map(
    (value, i) => durationSec * (value + system.gravityForce[i] - system.biasForce[i]),
  );
  let active = internal.map((_, i) => i);
  for (let attempt = 0; attempt <= internal.length; attempt++) {
    if (!active.length) {
      return reject('all-internal-normals-released');
    }
    const rows = active.map((index) => internal[index].normalJacobian);
    const structure = closeHomogeneousContactRows(rows, Array(n).fill(0));
    if (!structure.rank || !structure.freeCoordinates.length) {
      return reject('no-free-contact-subspace');
    }
    const columns = structure.freeCoordinates.map((index) => {
      const e = Array(n).fill(0);
      e[index] = 1;
      return closeHomogeneousContactRows(rows, e).value;
    });
    const project = (row: readonly number[]) => columns.map((column) => dot(row, column));
    const reducedMass = columns.map((a) => columns.map((b) => dot(a, multiply(matrix, b))));
    const solveReduced = factorRefinedFloatingMass(reducedMass);
    const initialReduced = solveReduced(project(multiply(matrix, velocity)));
    const reducedGround = ground.map((c) => ({
      ...c,
      normalJacobian: project(c.normalJacobian),
      tangentJacobianPair: c.tangentJacobianPair!.map(project) as [number[], number[]],
    }));
    if (reducedGround.some((c) => c.normalJacobian.every((value) => value === 0))) {
      return reject('degenerate-reduced-ground');
    }
    // These shared LOW-LEVEL functions read matrix/force arrays and n only;
    // they never use the full-body metadata or a six-coordinate base mask.
    // Source metadata remain the original actual bodies, never fake rotors.
    const reducedSystem = {
      ...system,
      matrix: reducedMass,
      gravityForce: project(system.gravityForce),
      biasForce: project(system.biasForce),
      kineticEnergyKgMm2PerSec2: 0.5 * dot(initialReduced, multiply(reducedMass, initialReduced)),
    };
    const reducedMotor = project(motorForce);
    const freeReduced = () =>
      solveReduced(project(multiply(matrix, velocity).map((value, i) => value + external[i])));
    const response = reducedGround.length
      ? constrainedFloatingKick(reducedSystem, initialReduced, reducedMotor, reducedGround, durationSec)
      : undefined;
    if (response && response.status !== 'passed') {
      return reject('reduced-coulomb-unresolved', response);
    }
    const reducedVelocity = response?.velocity ?? freeReduced();
    const result = Array.from({ length: n }, (_, i) =>
      dot(
        columns.map((column) => column[i]),
        reducedVelocity,
      ),
    );
    const delta = result.map((value, i) => value - velocity[i]);
    const groundStates = response?.contacts ?? [];
    const groundById = new Map(groundStates.map((state) => [state.id, state]));
    const groundImpulse = Array.from({ length: n }, (_, i) =>
      preciseSumProducts(
        ground.flatMap((contact) => {
          const lambda = groundById.get(contact.id)?.impulseKgMmPerSec ?? [0, 0, 0];
          return [contact.normalJacobian, ...contact.tangentJacobianPair!].map((row, j) => [
            row[i],
            lambda[j],
          ]);
        }),
      ),
    );
    const reaction = multiply(matrix, delta).map((value, i) =>
      preciseSum([value, -external[i], -groundImpulse[i]]),
    );
    const coefficients = rows.map((row) => structure.pivotCoordinates.map((i) => row[i]));
    const distribution = structure.pivotCoordinates.map((_, i) =>
      structure.pivotCoordinates.map((__, j) =>
        dot(
          coefficients.map((row) => row[i]),
          coefficients.map((row) => row[j]),
        ),
      ),
    );
    const solveDistribution = factorRefinedFloatingMass(distribution);
    const weights = solveDistribution(structure.pivotCoordinates.map((i) => reaction[i]));
    const multipliers = coefficients.map((row) => dot(row, weights));
    const reconstructInternal = () =>
      Array.from({ length: n }, (_, i) =>
        dot(
          rows.map((row) => row[i]),
          multipliers,
        ),
      );
    let internalImpulse = reconstructInternal();
    for (let pass = 0; pass < 2; pass++) {
      const missing = structure.pivotCoordinates.map((i) => reaction[i] - internalImpulse[i]);
      const weights = solveDistribution(missing);
      multipliers.forEach((_, i) => (multipliers[i] += dot(coefficients[i], weights)));
      internalImpulse = reconstructInternal();
    }
    const tensile = active
      .map((index, i) => ({ index, lambda: multipliers[i] }))
      .filter((entry) => entry.lambda < 0)
      .sort((a, b) => a.lambda - b.lambda);
    if (tensile.length) {
      active = active.filter((index) => index !== tensile[0].index);
      continue;
    }
    const internalById = new Map(active.map((index, i) => [internal[index].id, multipliers[i]]));
    const states = contacts.map((contact) => {
      const lambda =
        contact.kind === 'ground'
          ? (groundById.get(contact.id)?.impulseKgMmPerSec ?? [0, 0, 0])
          : [internalById.get(contact.id) ?? 0, 0, 0];
      const contactRows = [
        contact.normalJacobian,
        ...(contact.tangentJacobianPair ?? [Array(n).fill(0), Array(n).fill(0)]),
      ];
      const v = contactRows.map((row) => dot(row, result));
      const tangent = Math.hypot(v[1], v[2]);
      const cap = contact.frictionCoefficient * lambda[0];
      const coneBound =
        128 * Number.EPSILON * Math.max(Math.abs(lambda[0]), Math.hypot(...lambda), Number.MIN_VALUE);
      let valid =
        lambda[0] >= 0 &&
        v[0] >= -tolerance &&
        (lambda[0] === 0 || Math.abs(v[0]) <= tolerance) &&
        Math.hypot(lambda[1], lambda[2]) <= cap + coneBound;
      if (contact.frictionCoefficient > 0 && tangent > tolerance && lambda[0] > 0) {
        valid &&=
          Math.abs(Math.hypot(lambda[1], lambda[2]) - cap) <= coneBound &&
          Math.hypot(lambda[1] + (cap * v[1]) / tangent, lambda[2] + (cap * v[2]) / tangent) <=
            2048 * Number.EPSILON * Math.max(1, Math.abs(cap));
      }
      return {
        id: contact.id,
        kind: contact.kind,
        sourcePartIds: [...contact.sourcePartIds],
        impulseKgMmPerSec: lambda as [number, number, number],
        actualContactVelocityMmPerSec: v as [number, number, number],
        frictionCoefficient: contact.frictionCoefficient,
        valid,
      };
    });
    if (states.some((state) => !state.valid)) {
      return reject('actual-full-contact-law', states);
    }
    const impulse = groundImpulse.map((value, i) => value + internalImpulse[i]);
    const freeDelta = solveMass(external);
    const trial = velocity.map((value, i) => value + freeDelta[i]);
    const reactionDelta = solveMass(impulse);
    const allRows = contacts.flatMap((c) => [
      c.normalJacobian,
      ...(c.tangentJacobianPair ?? [Array(n).fill(0), Array(n).fill(0)]),
    ]);
    const allLambda = states.flatMap((state) => state.impulseKgMmPerSec);
    const inverseRows = allRows.map((row) => solveMass(row));
    const reconstruction = result.map((value, i) => value - trial[i] - reactionDelta[i]);
    const roundoff = result.map(
      (_, i) =>
        Number.EPSILON *
        128 *
        n *
        Math.max(
          Math.abs(trial[i]) +
            Math.abs(reactionDelta[i]) +
            inverseRows.reduce((sum, column, j) => sum + Math.abs(column[i] * allLambda[j]), 0),
          Number.MIN_VALUE,
        ),
    );
    if (reconstruction.some((value, i) => Math.abs(value) > roundoff[i])) {
      return reject('actual-full-velocity-reconstruction', {
        reconstruction,
        roundoff,
        result,
        trial,
        reactionDelta,
      });
    }
    const midpoint = velocity.map((value, i) => (value + result[i]) / 2);
    const workOf = (force: readonly number[]) =>
      preciseSumProducts(force.map((value, i) => [durationSec, value, midpoint[i]]));
    const gravityWork = workOf(system.gravityForce);
    const motorWork = workOf(motorForce);
    const biasWork = -workOf(system.biasForce);
    const pointWork = preciseSumProducts(allRows.map((row, i) => [allLambda[i], dot(row, midpoint)]));
    const generalizedWork = dot(impulse, midpoint);
    const kineticChange = dot(delta, multiply(matrix, midpoint));
    const residual = preciseSum([kineticChange, -gravityWork, -motorWork, -biasWork, -pointWork]);
    const scale = Math.max(
      Math.abs(kineticChange),
      Math.abs(gravityWork),
      Math.abs(motorWork),
      Math.abs(biasWork),
      Math.abs(pointWork),
      Number.MIN_VALUE,
    );
    if (
      ![
        ...result,
        ...impulse,
        gravityWork,
        motorWork,
        biasWork,
        pointWork,
        generalizedWork,
        kineticChange,
        residual,
      ].every(Number.isFinite) ||
      Math.abs(residual) > scale * 1e-9
    ) {
      return reject('actual-full-force-work', {
        gravityWork,
        motorWork,
        biasWork,
        pointWork,
        generalizedWork,
        kineticChange,
        residual,
        scale,
      });
    }
    const trialResponse = dot(
      result.map((value, i) => value - trial[i]),
      multiply(
        matrix,
        result.map((value, i) => (value + trial[i]) / 2),
      ),
    );
    return {
      status: 'passed' as const,
      reason: undefined,
      velocity: result,
      contacts: states,
      generalizedImpulseKgMm: impulse,
      groundStickingBlocks: response?.groundStickingBlocks ?? 0,
      kineticEnergyChangeKgMm2PerSec2: trialResponse,
      gravityWorkKgMm2PerSec2: gravityWork,
      motorWorkKgMm2PerSec2: motorWork,
      biasWorkKgMm2PerSec2: biasWork,
      contactWorkKgMm2PerSec2: pointWork,
      generalizedContactWorkKgMm2PerSec2: generalizedWork,
      completeKineticEnergyChangeKgMm2PerSec2: kineticChange,
      completeEnergyLedgerResidualKgMm2PerSec2: residual,
      velocityReconstructionResidual: reconstruction,
      velocityReconstructionRoundoffBound: roundoff,
      releasedContactIds: internal
        .filter((contact) => !internalById.has(contact.id))
        .map((contact) => contact.id),
      activeNormalRank: structure.rank,
      reducedCoordinateCount: columns.length,
      scope:
        'Actual continuing frictionless normal-row subspace; original reduced simultaneous ground Coulomb operator; recovered compressive full-space reactions, original reconstruction and actual point-work ledger. No new impact chronology, geometry/source certificate or production pass.',
    };
  }
  return reject('internal-active-set-unresolved');
}
