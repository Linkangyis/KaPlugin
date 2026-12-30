import test from 'node:test';
import assert from 'node:assert/strict';
import type { Part } from '../src/core/types';
import { generateSpurGear } from '../src/mechanics/gear-profile';
import {
  planarNormalImpulse,
  planarPartMassProperties,
  runPlanarContactProbe,
} from '../src/mechanics/planar-contact';

function part(
  id: string,
  outline: [number, number][],
  x = 0,
  phase = 0,
  holes: [number, number][][] = [],
): Part {
  return {
    id,
    code: id,
    name: id,
    outline,
    holes,
    thickness: 3,
    position: [x, 0, 0],
    rotation: [0, 0, (phase * 180) / Math.PI],
    moduleId: null,
    materialId: 'wood',
    stockId: 'wood3',
    visible: true,
    locked: false,
    notes: '',
  };
}
function gearPair(separated = false, wrongPhase = false): [Part, Part] {
  const a = generateSpurGear({ teeth: 20, moduleMm: 2, boreDiameterMm: 12.4, backlashMm: 0.12 });
  const b = generateSpurGear({ teeth: 40, moduleMm: 2, boreDiameterMm: 12.4, backlashMm: 0.12 });
  return [
    part('A', a.outline, 0, 0, a.holes),
    part('B', b.outline, separated ? 70 : 60, Math.PI + (wrongPhase ? 0 : Math.PI / 40), b.holes),
  ];
}
function probe(parts: [Part, Part], durationSec: number, targetRpm = 60, signal?: AbortSignal) {
  return runPlanarContactProbe({
    rotors: [
      { id: 'A', axisWorldMm: [parts[0].position[0], 0], parts: [parts[0]] },
      { id: 'B', axisWorldMm: [parts[1].position[0], 0], parts: [parts[1]] },
    ],
    motor: {
      rotorId: 'A',
      targetAngularVelocityRadPerSec: (targetRpm * 2 * Math.PI) / 60,
      velocityGainPerSec: 40,
      torqueLimitNmm: 2,
    },
    durationSec,
    signal,
  });
}

test('board polar inertia subtracts holes and respects the parallel-axis theorem', () => {
  const outline: [number, number][] = [
    [-5, -3],
    [5, -3],
    [5, 3],
    [-5, 3],
  ];
  const hole: [number, number][] = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  const board = part('mass', outline, 0, 0, [hole]);
  const properties = planarPartMassProperties(board);
  const expectedJ = (60 * (10 ** 2 + 6 ** 2)) / 12 - (4 * (2 ** 2 + 2 ** 2)) / 12;
  assert.ok(Math.abs(properties.polarAreaMomentMm4 - expectedJ) < 1e-10);
  assert.equal(properties.areaMm2, 56);
  const offset = planarPartMassProperties(board, [7, 0]);
  assert.ok(Math.abs(offset.inertiaKgMm2 - properties.inertiaKgMm2 - properties.massKg * 49) < 1e-10);
});

test('true normal impulse follows the Jacobian and cannot add kinetic energy', () => {
  const result = planarNormalImpulse(2, 0, 3, 7, [10, 0], [-20, 0], [0, 1]);
  assert.equal(result.jacobianAmm, -10);
  assert.equal(result.jacobianBmm, -20);
  assert.ok(result.impulseKgMmPerSec > 0);
  assert.ok(result.omegaB < 0);
  const before = 0.5 * 3 * 2 ** 2;
  const after = 0.5 * 3 * result.omegaA ** 2 + 0.5 * 7 * result.omegaB ** 2;
  assert.ok(Math.abs(after - before - result.kineticEnergyChangeKgMm2PerSec2) < 1e-12);
  assert.ok(after <= before);
  for (const omega of [0, -1]) {
    assert.equal(planarNormalImpulse(omega, 0, 3, 7, [10, 0], [-20, 0], [0, 1]).impulseKgMmPerSec, 0);
  }
});

test('separated actual gears keep the unpowered output still and preserve all Part data', (t) => {
  const parts = gearPair(true);
  const snapshot = JSON.stringify(parts);
  const result = probe(parts, 0.1);
  assert.equal(result.status, 'passed', JSON.stringify(result));
  assert.equal(result.trajectoryCertification, 'complete');
  assert.ok(result.angleDeltaRad[0] > 0.1);
  assert.equal(result.angleDeltaRad[1], 0);
  assert.equal(result.contactImpulses, 0);
  assert.equal(JSON.stringify(parts), snapshot);
  t.diagnostic(JSON.stringify(result));
});

test('wrong tooth phase is actual material overlap and cannot be rephased into a pass', () => {
  const result = probe(gearPair(false, true), 0.1);
  assert.equal(result.status, 'failed');
  assert.equal(result.problem?.code, 'INITIAL_MATERIAL_OVERLAP');
  assert.equal(result.simulatedSeconds, 0);
});

test('paired actual gears expose hard-contact/trajectory results truthfully without ideal ratio input', (t) => {
  const result = probe(gearPair(), 0.12);
  assert.ok(Number.isFinite(result.angleDeltaRad[0]) && Number.isFinite(result.angleDeltaRad[1]));
  assert.equal(result.maximumAcceptedOverlapDepthMm, 0);
  if (result.status === 'passed') {
    assert.equal(result.trajectoryCertification, 'complete');
    assert.equal(result.certifiedTrajectorySegments, result.steps);
    assert.ok(result.angleDeltaRad[1] < 0);
    // Teeth are permitted only in the independent acceptance expectation. The
    // simulation accepts actual board profiles and never receives this ratio.
    assert.ok(Math.abs(result.angleDeltaRad[1] + result.angleDeltaRad[0] / 2) < 0.03, JSON.stringify(result));
  } else {
    assert.equal(result.trajectoryCertification, 'incomplete');
    assert.ok(result.problem);
    assert.ok(result.simulatedSeconds < result.requestedSeconds);
  }
  t.diagnostic(JSON.stringify(result));
});

test('positive hard-contact gate covers both actual gear full rotations with bounded work and projection error', (t) => {
  const parts = gearPair();
  const snapshot = JSON.stringify(parts);
  let maximumPhaseError = 0;
  const result = runPlanarContactProbe({
    rotors: [
      { id: 'A', axisWorldMm: [0, 0], parts: [parts[0]] },
      { id: 'B', axisWorldMm: [60, 0], parts: [parts[1]] },
    ],
    motor: {
      rotorId: 'A',
      targetAngularVelocityRadPerSec: 2 * Math.PI,
      velocityGainPerSec: 40,
      torqueLimitNmm: 2,
    },
    durationSec: 2.3,
    onStep: (sample) => {
      maximumPhaseError = Math.max(
        maximumPhaseError,
        Math.abs(sample.angleDeltaRad[1] + sample.angleDeltaRad[0] / 2),
      );
    },
  });
  assert.equal(result.status, 'passed', JSON.stringify(result));
  assert.equal(result.steps, 4600);
  assert.equal(result.certifiedTrajectorySegments, result.steps);
  assert.equal(result.acceptedMaterialChecks, result.steps);
  assert.ok(result.angleDeltaRad[0] > 4 * Math.PI && result.angleDeltaRad[1] < -2 * Math.PI);
  assert.ok(maximumPhaseError < (0.1 * Math.PI) / 180, String(maximumPhaseError));
  assert.ok(Math.abs(result.energyBalanceResidualKgMm2PerSec2) < 1e-9);
  assert.ok(result.relativeWorkDiscrepancy < result.energyBudgets.maximumRelativeWorkDiscrepancy);
  assert.ok(result.relativeProjectionEnergyAdded < result.energyBudgets.maximumRelativeProjectionEnergyAdded);
  assert.equal(result.maximumAcceptedOverlapDepthMm, 0);
  assert.equal(JSON.stringify(parts), snapshot);
  t.diagnostic(JSON.stringify({ maximumPhaseError, ...result }));
});

test('a stricter force-work error budget rejects the discrete approximation even with a complete clear trajectory', () => {
  const parts = gearPair();
  const result = runPlanarContactProbe({
    rotors: [
      { id: 'A', axisWorldMm: [0, 0], parts: [parts[0]] },
      { id: 'B', axisWorldMm: [60, 0], parts: [parts[1]] },
    ],
    motor: {
      rotorId: 'A',
      targetAngularVelocityRadPerSec: 2 * Math.PI,
      velocityGainPerSec: 40,
      torqueLimitNmm: 2,
    },
    durationSec: 0.12,
    maximumRelativeWorkDiscrepancy: 1e-6,
  });
  assert.equal(result.status, 'failed');
  assert.equal(result.problem?.code, 'MOTOR_WORK_DISCREPANCY');
  assert.equal(result.trajectoryCertification, 'complete');
  assert.equal(result.simulatedSeconds, result.requestedSeconds);
});

test('abort reports the actually consumed duration, never a full-cycle pass', () => {
  const controller = new AbortController();
  controller.abort();
  const result = probe(gearPair(), 0.1, 60, controller.signal);
  assert.equal(result.status, 'cancelled');
  assert.equal(result.simulatedSeconds, 0);
  assert.equal(result.trajectoryCertification, 'incomplete');
});

test('cancellation at the final accepted callback cannot be relabelled as a successful run', () => {
  const controller = new AbortController();
  const parts = gearPair(true);
  const result = runPlanarContactProbe({
    rotors: [
      { id: 'A', axisWorldMm: [0, 0], parts: [parts[0]] },
      { id: 'B', axisWorldMm: [70, 0], parts: [parts[1]] },
    ],
    motor: {
      rotorId: 'A',
      targetAngularVelocityRadPerSec: 2 * Math.PI,
      velocityGainPerSec: 40,
      torqueLimitNmm: 2,
    },
    durationSec: 0.0005,
    signal: controller.signal,
    onStep: () => {
      controller.abort();
    },
  });
  assert.equal(result.status, 'cancelled');
  assert.equal(result.problem?.code, 'CANCELLED');
  assert.equal(result.simulatedSeconds, 0.0005);
  assert.equal(result.trajectoryCertification, 'incomplete');
});

test('runtime coordinate tuples must be complete, finite and cannot silently discard extra components', () => {
  const parts = gearPair(true);
  for (const position of [
    [0, 0],
    [0, 0, NaN],
    [0, 0, 0, 1],
  ]) {
    assert.throws(() => probe([{ ...parts[0], position: position as never }, parts[1]], 0.001), /position/);
  }
  for (const axis of [[0], [0, 0, 0]]) {
    assert.throws(() => planarPartMassProperties(parts[0], axis as never), /Local axis/);
    assert.throws(
      () =>
        runPlanarContactProbe({
          rotors: [
            { id: 'A', axisWorldMm: axis as never, parts: [parts[0]] },
            { id: 'B', axisWorldMm: [70, 0], parts: [parts[1]] },
          ],
          motor: {
            rotorId: 'A',
            targetAngularVelocityRadPerSec: 1,
            velocityGainPerSec: 1,
            torqueLimitNmm: 1,
          },
          durationSec: 0.001,
        }),
      /World axis/,
    );
  }
});

test('finite input values cannot bypass the audit when derived dynamics overflows', () => {
  const parts = gearPair(true);
  assert.throws(
    () =>
      runPlanarContactProbe({
        rotors: [
          { id: 'A', axisWorldMm: [0, 0], parts: [parts[0]] },
          { id: 'B', axisWorldMm: [70, 0], parts: [parts[1]], initialAngularVelocityRadPerSec: 1e250 },
        ],
        motor: { rotorId: 'A', targetAngularVelocityRadPerSec: 0, velocityGainPerSec: 40, torqueLimitNmm: 2 },
        durationSec: 0.0005,
      }),
    /kinetic energy must be finite/,
  );
  assert.throws(
    () => planarNormalImpulse(1e250, 0, 3, 7, [10, 0], [-20, 0], [0, 1]),
    /Derived contact impulse must be finite/,
  );
});
