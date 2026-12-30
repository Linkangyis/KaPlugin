/** Energy accounting for actual accepted trajectories, in kg mm^2 / s^2.
 * A coordinate repair is not external work. Callers must measure motor work
 * from applied torque and the real drift displacement, and gravity work from
 * the change of material height during that drift, before any position repair.
 */
export interface SignedTrajectoryWork {
  positive: number;
  /** Magnitude of negative work (braking / energy returned to the source). */
  negative: number;
}
export interface FloatingTrajectoryWork {
  motor: SignedTrajectoryWork;
  gravity: SignedTrajectoryWork;
}
const finite = (value: number, label: string) => {
  if (!Number.isFinite(value)) {
    throw new Error(`${label} must be finite.`);
  }
  return value;
};
const nonnegative = (value: number, label: string) => {
  finite(value, label);
  if (value < 0) {
    throw new Error(`${label} must be nonnegative.`);
  }
  return value;
};

export function emptyTrajectoryWork(): FloatingTrajectoryWork {
  return { motor: { positive: 0, negative: 0 }, gravity: { positive: 0, negative: 0 } };
}
export function trajectoryWorkSummary(record: SignedTrajectoryWork) {
  nonnegative(record.positive, 'Positive actual work');
  nonnegative(record.negative, 'Negative actual work magnitude');
  return {
    positive: record.positive,
    negative: record.negative,
    signed: finite(record.positive - record.negative, 'Signed actual work'),
    absolute: finite(record.positive + record.negative, 'Actual work throughput'),
  };
}
/** Immutable candidate: a rejected step cannot spend or inflate the budget. */
export function addTrajectoryWork(
  previous: FloatingTrajectoryWork,
  motorIncrement: number,
  gravityIncrement: number,
): FloatingTrajectoryWork {
  finite(motorIncrement, 'Actual motor displacement work');
  finite(gravityIncrement, 'Actual gravity displacement work');
  const add = (record: SignedTrajectoryWork, increment: number): SignedTrajectoryWork => {
    trajectoryWorkSummary(record);
    return {
      positive: finite(record.positive + Math.max(increment, 0), 'Accumulated positive actual work'),
      negative: finite(
        record.negative + Math.max(-increment, 0),
        'Accumulated negative actual work magnitude',
      ),
    };
  };
  return { motor: add(previous.motor, motorIncrement), gravity: add(previous.gravity, gravityIncrement) };
}

export interface FloatingTrajectoryEnergyAccount {
  initialKineticEnergy: number;
  finalKineticEnergy: number;
  /** A difference of actual material heights; never absolute gravitational PE. */
  potentialChange: number;
  contactWork: number;
  positionEnergyChange: number;
  /** Sum of accepted positive numerical repair / constrained-response changes. */
  acceptedPositiveRepairEnergy: number;
  work: FloatingTrajectoryWork;
}
/** Compare cumulative positive numerical error to cumulative real energy
 * exchange. Signed braking can cancel the net input, but cannot erase an
 * already traversed physical load cycle from the error reference. The maximum
 * of motor and gravity throughputs avoids counting the same transfer twice.
 * This does not certify contacts or motion; those require separate independent
 * geometry, complementarity, force-work and passive-contact checks. The solver
 * must assess both the cumulative run and the individual proposed step (whose
 * initial kinetic energy is that step's real initial energy). A long prior
 * history must not grant a later isolated repair an unbounded energy allowance.
 */
export function assessFloatingTrajectoryEnergy(
  account: FloatingTrajectoryEnergyAccount,
  budgets: { work: number; repairGain: number },
) {
  nonnegative(account.initialKineticEnergy, 'Initial kinetic energy');
  nonnegative(account.finalKineticEnergy, 'Final kinetic energy');
  nonnegative(account.acceptedPositiveRepairEnergy, 'Accumulated positive repair energy');
  nonnegative(budgets.work, 'Relative force-work budget');
  nonnegative(budgets.repairGain, 'Relative repair-gain budget');
  finite(account.potentialChange, 'Actual potential change');
  finite(account.contactWork, 'Actual contact work');
  finite(account.positionEnergyChange, 'Actual repair energy change');
  const motor = trajectoryWorkSummary(account.work.motor);
  const gravity = trajectoryWorkSummary(account.work.gravity);
  const scale = Math.max(account.initialKineticEnergy, motor.absolute, gravity.absolute);
  const residual = finite(
    account.finalKineticEnergy -
      account.initialKineticEnergy +
      account.potentialChange -
      motor.signed -
      account.contactWork -
      account.positionEnergyChange,
    'Independent trajectory energy residual',
  );
  const status =
    Math.abs(residual) > scale * budgets.work
      ? ('work-failed' as const)
      : account.acceptedPositiveRepairEnergy > scale * budgets.repairGain
        ? ('repair-failed' as const)
        : ('passed' as const);
  // A zero-energy stationary system has no arbitrary reference floor. A
  // nonzero error there is rejected; null means the relative value is undefined.
  const relative = (value: number) => (scale > 0 ? value / scale : value === 0 ? 0 : null);
  return {
    status,
    normalization: 'absolute-actual-trajectory-work-throughput' as const,
    scale,
    physicalEnergyResidual: residual,
    relativePhysicalEnergyResidual: relative(Math.abs(residual)),
    relativePositiveRepairEnergy: relative(account.acceptedPositiveRepairEnergy),
    motor,
    gravity,
  };
}
