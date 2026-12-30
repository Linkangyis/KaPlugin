import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addTrajectoryWork,
  assessFloatingTrajectoryEnergy,
  emptyTrajectoryWork,
  trajectoryWorkSummary,
} from '../src/mechanics/floating-energy';
const budgets = { work: 0.02, repairGain: 0.0005 };
const base = () => ({
  initialKineticEnergy: 0,
  finalKineticEnergy: 0,
  potentialChange: 0,
  contactWork: 0,
  positionEnergyChange: 0,
  acceptedPositiveRepairEnergy: 0,
  work: emptyTrajectoryWork(),
});

test('a real accelerate/brake cycle retains its measured throughput when its net source work is zero', () => {
  const work = addTrajectoryWork(addTrajectoryWork(emptyTrajectoryWork(), 10, 0), -10, 0);
  assert.deepEqual(trajectoryWorkSummary(work.motor), {
    positive: 10,
    negative: 10,
    signed: 0,
    absolute: 20,
  });
  const decision = assessFloatingTrajectoryEnergy(
    {
      ...base(),
      work,
      finalKineticEnergy: 0.002,
      positionEnergyChange: 0.002,
      acceptedPositiveRepairEnergy: 0.002,
    },
    budgets,
  );
  assert.equal(decision.status, 'passed');
  assert.equal(decision.scale, 20);
  assert.equal(decision.relativePositiveRepairEnergy, 0.0001);
  assert.equal(decision.physicalEnergyResidual, 0);
});

test('repeating the same actual load cycle preserves its cumulative error fraction, while a larger energy pump fails', () => {
  let work = emptyTrajectoryWork();
  for (let cycles = 1; cycles <= 8; cycles++) {
    work = addTrajectoryWork(addTrajectoryWork(work, 10, 0), -10, 0);
    const gain = cycles * 0.002;
    const decision = assessFloatingTrajectoryEnergy(
      {
        ...base(),
        work,
        finalKineticEnergy: gain,
        positionEnergyChange: gain,
        acceptedPositiveRepairEnergy: gain,
      },
      budgets,
    );
    assert.equal(decision.status, 'passed');
    assert.equal(decision.relativePositiveRepairEnergy, 0.0001);
    const excess = cycles * 0.02;
    assert.equal(
      assessFloatingTrajectoryEnergy(
        {
          ...base(),
          work,
          finalKineticEnergy: excess,
          positionEnergyChange: excess,
          acceptedPositiveRepairEnergy: excess,
        },
        budgets,
      ).status,
      'repair-failed',
    );
  }
});

test('a closed material-height cycle uses only the actual gravity work; no absolute PE gauge enters the reference', () => {
  const massKg = 0.02;
  const riseMm = 10;
  const transfer = massKg * 9810 * riseMm;
  const work = addTrajectoryWork(
    addTrajectoryWork(emptyTrajectoryWork(), transfer, -transfer),
    -transfer,
    transfer,
  );
  const decision = assessFloatingTrajectoryEnergy({ ...base(), work }, budgets);
  assert.equal(decision.scale, 2 * transfer, 'the motor-to-gravity exchange is not double counted');
  for (const gaugeMm of [-1e6, 0, 1e6]) {
    const absoluteInitialPE = massKg * 9810 * (40 - gaugeMm);
    const absoluteFinalPE = massKg * 9810 * (40 - gaugeMm);
    assert.equal(absoluteFinalPE - absoluteInitialPE, 0);
    assert.deepEqual(
      assessFloatingTrajectoryEnergy({ ...base(), work, potentialChange: 0 }, budgets),
      decision,
    );
  }
});

test('without initial kinetic energy or actual displacement work, even tiny unexplained or repaired energy is rejected', () => {
  const idle = assessFloatingTrajectoryEnergy(base(), budgets);
  assert.equal(idle.status, 'passed');
  assert.equal(idle.scale, 0);
  assert.equal(idle.relativePhysicalEnergyResidual, 0);
  const unexplained = assessFloatingTrajectoryEnergy({ ...base(), finalKineticEnergy: 1e-12 }, budgets);
  assert.equal(unexplained.status, 'work-failed');
  assert.equal(unexplained.relativePhysicalEnergyResidual, null);
  const repaired = assessFloatingTrajectoryEnergy(
    { ...base(), potentialChange: 1e-12, positionEnergyChange: 1e-12, acceptedPositiveRepairEnergy: 1e-12 },
    budgets,
  );
  assert.equal(repaired.status, 'repair-failed');
  assert.equal(repaired.relativePositiveRepairEnergy, null);
});

test('a rejected candidate does not mutate or inflate the preceding real work history', () => {
  const previous = addTrajectoryWork(emptyTrajectoryWork(), 0.001, 0);
  const before = structuredClone(previous);
  const candidate = addTrajectoryWork(previous, 10, -10);
  assert.deepEqual(previous, before);
  assert.notDeepEqual(candidate, previous);
  assert.equal(
    assessFloatingTrajectoryEnergy(
      {
        ...base(),
        work: previous,
        finalKineticEnergy: 0.001,
        potentialChange: 0.001,
        positionEnergyChange: 0.001,
        acceptedPositiveRepairEnergy: 0.001,
      },
      budgets,
    ).status,
    'repair-failed',
  );
  assert.throws(() => addTrajectoryWork(previous, Infinity, 0), /finite/);
  assert.throws(() => trajectoryWorkSummary({ positive: -1, negative: 0 }), /nonnegative/);
});

test('the same unchanged budget on the individual step rejects an energy pump that a long cumulative history could hide', () => {
  const longWork = addTrajectoryWork(addTrajectoryWork(emptyTrajectoryWork(), 5000, 0), -5000, 0);
  const cumulative = assessFloatingTrajectoryEnergy(
    {
      ...base(),
      work: longWork,
      initialKineticEnergy: 1,
      finalKineticEnergy: 1.001,
      positionEnergyChange: 0.001,
      acceptedPositiveRepairEnergy: 0.001,
    },
    budgets,
  );
  assert.equal(cumulative.status, 'passed', 'a cumulative budget alone is insufficient');
  const currentStep = assessFloatingTrajectoryEnergy(
    {
      ...base(),
      initialKineticEnergy: 1,
      finalKineticEnergy: 1.001,
      positionEnergyChange: 0.001,
      acceptedPositiveRepairEnergy: 0.001,
    },
    budgets,
  );
  assert.equal(currentStep.status, 'repair-failed');
  assert.equal(currentStep.scale, 1);
});
