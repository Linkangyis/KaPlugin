import { closeHomogeneousContactRows } from './floating-nullspace';
import type { FloatingMassSystem, FloatingContactConstraint } from './floating-base-physics';
import { factorRefinedFloatingMass } from './floating-refined-mass';
import { constrainedNormalSubspaceForce } from './floating-normal-subspace-force';

const dot = (a: readonly number[], b: readonly number[]) =>
  a.reduce((sum, value, i) => sum + value * b[i], 0);
const multiply = (a: readonly number[][], x: readonly number[]) => a.map((row) => dot(row, x));

/** Continuous force in the actual contact-row nullspace. Ground contributes a
 * normal and two sticking tangents; a frictionless real internal surface only
 * contributes its normal. This is a frozen-mass FORCE operator, not impact
 * chronology, contact discovery, or a geometry/trajectory certificate.
 *
 * Use Mv+hF directly, avoiding the cancellation M(v+M^-1 hF). Tensile contact
 * candidates are released and their normal velocities rechecked. If a sticking
 * cone or complementarity cannot be proved this returns undefined for the
 * caller's original coupled unilateral/Coulomb operator. No frame coordinate,
 * mechanism coordinate, or tiny angular speed is hard-coded to zero. */
function constrainedStickingBoardContactForce(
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
  const matrix = system.matrix;
  const n = matrix.length;
  if (
    !n ||
    velocity.length !== n ||
    motorForce.length !== n ||
    ![...velocity, ...motorForce, durationSec].every(Number.isFinite) ||
    durationSec <= 0
  ) {
    throw new Error('Actual contact-force inputs must be finite and dimensionally complete.');
  }
  if (
    !contacts.length ||
    contacts.some((c) => (c.kind === 'ground' ? !c.tangentJacobianPair : c.frictionCoefficient !== 0))
  ) {
    return undefined;
  }
  const solveMass = factorRefinedFloatingMass(matrix);
  const blocks = contacts.map((contact) => ({
    contact,
    rows:
      contact.kind === 'ground'
        ? [contact.normalJacobian, ...contact.tangentJacobianPair!]
        : [contact.normalJacobian],
  }));
  if (
    blocks.some((block) =>
      block.rows.some((row) => row.length !== n || !Array.from(row).every(Number.isFinite)),
    )
  ) {
    throw new Error('Every actual contact row must retain every independent coordinate.');
  }
  if (blocks.some((block) => dot(block.rows[0], velocity) < -1e-9)) {
    return undefined;
  } // A real closing impact needs the impulse/event operator.
  if (
    blocks.some(
      (block) =>
        Math.abs(dot(block.rows[0], velocity)) <= 1e-9 &&
        block.rows.slice(1).some((row) => Math.abs(dot(row, velocity)) > 1e-9),
    )
  ) {
    return undefined;
  }
  const externalImpulse = motorForce.map(
    (value, i) => durationSec * (value + system.gravityForce[i] - system.biasForce[i]),
  );
  const momentum = multiply(matrix, velocity).map((value, i) => value + externalImpulse[i]);
  let active = blocks.flatMap((block, i) => (Math.abs(dot(block.rows[0], velocity)) <= 1e-9 ? [i] : []));
  // At most one contact block is released per pass. This is not an integrator
  // retry and never changes dt or a physical acceptance threshold.
  for (let attempt = 0; attempt <= blocks.length; attempt++) {
    if (!active.length) {
      return undefined;
    }
    const rows = active.flatMap((i) => blocks[i].rows);
    const structure = closeHomogeneousContactRows(rows, Array(n).fill(0));
    if (!structure.rank) {
      return undefined;
    }
    const columns = structure.freeCoordinates.map((index) => {
      const value = Array(n).fill(0);
      value[index] = 1;
      return closeHomogeneousContactRows(rows, value).value;
    });
    const reduced = columns.map((a) => columns.map((b) => dot(a, multiply(matrix, b))));
    const freeVelocity = columns.length
      ? factorRefinedFloatingMass(reduced)(columns.map((column) => dot(column, momentum)))
      : [];
    const result = Array.from({ length: n }, (_, i) =>
      columns.reduce((sum, column, j) => sum + column[i] * freeVelocity[j], 0),
    );
    const delta = result.map((value, i) => value - velocity[i]);
    const reaction = multiply(matrix, delta).map((value, i) => value - externalImpulse[i]);
    const coefficients = rows.map((row) => structure.pivotCoordinates.map((i) => row[i]));
    const distribution = structure.pivotCoordinates.map((_, i) =>
      structure.pivotCoordinates.map((__, j) => coefficients.reduce((sum, row) => sum + row[i] * row[j], 0)),
    );
    const wanted = structure.pivotCoordinates.map((i) => reaction[i]);
    const solveDistribution = factorRefinedFloatingMass(distribution);
    const weights = solveDistribution(wanted);
    const multipliers = coefficients.map((row) => dot(row, weights));
    const reconstruct = () =>
      Array.from({ length: n }, (_, i) => rows.reduce((sum, row, j) => sum + row[i] * multipliers[j], 0));
    let impulse = reconstruct();
    for (let pass = 0; pass < 2; pass++) {
      const residual = structure.pivotCoordinates.map((i) => reaction[i] - impulse[i]);
      const correction = solveDistribution(residual);
      multipliers.forEach((_, i) => (multipliers[i] += dot(coefficients[i], correction)));
      impulse = reconstruct();
    }
    let offset = 0;
    const lambdaByIndex = new Map<number, [number, number, number]>();
    for (const index of active) {
      const count = blocks[index].rows.length;
      const lambda = multipliers.slice(offset, offset + count);
      lambdaByIndex.set(index, [lambda[0], lambda[1] ?? 0, lambda[2] ?? 0]);
      offset += count;
    }
    const tensile = active
      .filter((index) => lambdaByIndex.get(index)![0] < 0)
      .sort((a, b) => lambdaByIndex.get(a)![0] - lambdaByIndex.get(b)![0]);
    if (tensile.length) {
      active = active.filter((index) => index !== tensile[0]);
      continue;
    }
    const states = blocks.map(({ contact, rows: pointRows }, index) => {
      const lambda = lambdaByIndex.get(index) ?? ([0, 0, 0] as [number, number, number]);
      const v = pointRows.map((row) => dot(row, result));
      const pointVelocity: [number, number, number] = [v[0], v[1] ?? 0, v[2] ?? 0];
      const present = lambdaByIndex.has(index);
      const coneRoundoff = 128 * Number.EPSILON * Math.max(Math.hypot(...lambda), Number.MIN_VALUE);
      const valid = present
        ? pointVelocity.every((value) => Math.abs(value) <= 1e-9) &&
          lambda[0] >= 0 &&
          Math.hypot(lambda[1], lambda[2]) <= contact.frictionCoefficient * lambda[0] + coneRoundoff
        : pointVelocity[0] >= -1e-9;
      return {
        id: contact.id,
        kind: contact.kind,
        sourcePartIds: [...contact.sourcePartIds],
        impulseKgMmPerSec: lambda,
        actualContactVelocityMmPerSec: pointVelocity,
        frictionCoefficient: contact.frictionCoefficient,
        valid,
      };
    });
    if (states.some((state) => !state.valid)) {
      return reject('contact-cone-or-release', states);
    }
    // Keep the direct momentum residual for auditing. Acceptance uses the
    // original inverse-row reconstruction below: a separate component force
    // bound based only on already-cancelled terms would omit the conditioning
    // of redundant reaction distribution and is not an independent certificate.
    const momentumResidual = multiply(matrix, delta).map(
      (value, i) => value - externalImpulse[i] - impulse[i],
    );
    const inverseForce = solveMass(externalImpulse);
    const inverseReaction = solveMass(impulse);
    const trial = velocity.map((value, i) => value + inverseForce[i]);
    const inverseRows = rows.map((row) => solveMass(row));
    // Retain the original component reconstruction allowance. Accurate linear
    // residual correction removes cross-coordinate cancellation in the inverse
    // solves themselves; no larger velocity tolerance is introduced.
    const reconstruction = result.map((value, i) => value - trial[i] - inverseReaction[i]);
    const roundoff = result.map(
      (_, i) =>
        Number.EPSILON *
        128 *
        n *
        Math.max(
          Math.abs(trial[i]) +
            Math.abs(inverseReaction[i]) +
            inverseRows.reduce((sum, column, j) => sum + Math.abs(column[i] * multipliers[j]), 0),
          Number.MIN_VALUE,
        ),
    );
    if (reconstruction.some((value, i) => Math.abs(value) > roundoff[i])) {
      return reject('velocity-reconstruction', { reconstruction, roundoff });
    }
    const midpoint = velocity.map((value, i) => (value + result[i]) / 2);
    const gravityWork = durationSec * dot(system.gravityForce, midpoint);
    const motorWork = durationSec * dot(motorForce, midpoint);
    const biasWork = -durationSec * dot(system.biasForce, midpoint);
    const contactWork = dot(impulse, midpoint);
    const kineticChange = dot(delta, multiply(matrix, midpoint));
    const residual = kineticChange - gravityWork - motorWork - biasWork - contactWork;
    const scale = Math.max(
      Math.abs(kineticChange),
      Math.abs(gravityWork),
      Math.abs(motorWork),
      Math.abs(biasWork),
      Math.abs(contactWork),
      Number.MIN_VALUE,
    );
    if (
      ![
        ...result,
        ...impulse,
        gravityWork,
        motorWork,
        biasWork,
        contactWork,
        kineticChange,
        residual,
        ...roundoff,
      ].every(Number.isFinite) ||
      Math.abs(residual) > scale * 1e-9
    ) {
      return reject('force-work-ledger', {
        gravityWork,
        motorWork,
        biasWork,
        contactWork,
        kineticChange,
        residual,
        scale,
        result,
        delta,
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
      groundStickingBlocks: active.some((index) => contacts[index].kind === 'ground') ? 1 : 0,
      kineticEnergyChangeKgMm2PerSec2: trialResponse,
      gravityWorkKgMm2PerSec2: gravityWork,
      motorWorkKgMm2PerSec2: motorWork,
      biasWorkKgMm2PerSec2: biasWork,
      contactWorkKgMm2PerSec2: contactWork,
      completeKineticEnergyChangeKgMm2PerSec2: kineticChange,
      completeEnergyLedgerResidualKgMm2PerSec2: residual,
      velocityReconstructionResidual: reconstruction,
      velocityReconstructionRoundoffBound: roundoff,
      momentumResidual,
      releasedContactIds: contacts.filter((_, index) => !active.includes(index)).map((contact) => contact.id),
      scope:
        'Direct external momentum in actual ground/normal contact nullspace, compressive reactions and Coulomb cones, accurate-residual mass solves with original component reconstruction and frozen-mass work gates. Continuous force only; not an impact or whole-trajectory certificate.',
    };
  }
  return undefined;
}

/** One shared continuous-force entry point. Real sticking contacts use direct
 * full-space momentum; a sliding ground may use the real continuing internal
 * normal subspace. New impacts/opening-ground chronology stay with the caller. */
export function constrainedBoardContactForce(
  system: FloatingMassSystem,
  velocity: readonly number[],
  motorForce: readonly number[],
  contacts: readonly FloatingContactConstraint[],
  durationSec: number,
  diagnostic?: { reason?: string; details?: unknown },
) {
  const stickingDiagnostic: { reason?: string; details?: unknown } = {};
  const sticking = constrainedStickingBoardContactForce(
    system,
    velocity,
    motorForce,
    contacts,
    durationSec,
    stickingDiagnostic,
  );
  if (sticking) {
    if (diagnostic) {
      delete diagnostic.reason;
      delete diagnostic.details;
    }
    return sticking;
  }
  const subspaceDiagnostic: { reason?: string; details?: unknown } = {};
  const subspace = constrainedNormalSubspaceForce(
    system,
    velocity,
    motorForce,
    contacts,
    durationSec,
    subspaceDiagnostic,
  );
  if (subspace) {
    if (diagnostic) {
      delete diagnostic.reason;
      delete diagnostic.details;
    }
    return subspace;
  }
  if (diagnostic) {
    diagnostic.reason = 'continuous-contact-force-unresolved';
    diagnostic.details = { sticking: stickingDiagnostic, normalSubspace: subspaceDiagnostic };
  }
  return undefined;
}
