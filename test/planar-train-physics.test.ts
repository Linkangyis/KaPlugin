import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorEngine } from '../src/core/engine';
import { createGearMechanismDemo } from '../src/io/gear-demo';
import type { Project } from '../src/core/types';
import { planarNormalImpulse, planarPartMassProperties } from '../src/mechanics/planar-contact';
import {
  acceptedProjectionEnergy,
  createPlanarTrainStepper,
  inspectMechanismLoadedDynamics,
  planarRigidBoardMass,
  planarSliderCrankLoadState,
  prepareMechanismTrainPhysics,
  runPlanarTrainPhysics,
  type MechanismTrainPreparation,
} from '../src/mechanics/planar-train-physics';
import { rectangle } from '../src/core/geometry';
import { createProject } from '../src/core/defaults';

let fixture: Promise<{ project: Project; preparation: MechanismTrainPreparation }> | undefined;
async function realTrain() {
  fixture ??= (async () => {
    const engine = new EditorEngine();
    const demo = await createGearMechanismDemo(engine);
    const project = engine.getProject(demo.projectId);
    return { project, preparation: await prepareMechanismTrainPhysics(project, demo.mechanismId) };
  })();
  return fixture;
}

test('the full 107-board mechanism is explicitly incomplete in a fixed-axis train-only physical backend', async () => {
  const { project, preparation } = await realTrain();
  assert.equal(project.parts.length, 107);
  assert.equal(preparation.construction.status, 'passed');
  assert.equal(preparation.status, 'incomplete');
  assert.equal(preparation.rotors.length, 3);
  assert.equal(preparation.unsupportedBodyIds.length, 2);
  assert.ok(preparation.unsupportedBodyIds.includes(project.mechanics!.sliderCranks[0].rodBodyId));
  assert.ok(preparation.unsupportedBodyIds.includes(project.mechanics!.sliderCranks[0].sliderBodyId));
  assert.match(preparation.scope, /cannot be omitted/);
  assert.ok(preparation.rotors.every((rotor) => rotor.parts.length > 12));
});

test('every real board contributes train inertia; same solver handles simultaneous two-stage boundary contacts', async (t) => {
  const { preparation } = await realTrain();
  const snapshot = JSON.stringify(preparation);
  const report = runPlanarTrainPhysics({
    rotors: preparation.rotors,
    motor: preparation.motor!,
    durationSec: 0.15,
  });
  assert.equal(report.status, 'passed', JSON.stringify(report.problem));
  assert.equal(report.trajectoryCertification, 'complete');
  assert.equal(report.contactPairs.length, 3);
  assert.equal(report.acceptedMaterialChecks, report.steps);
  assert.ok(report.contactPairs.every((pair) => pair.certifiedTrajectorySegments === report.steps));
  report.inertiaKgMm2.forEach((actual, index) => {
    const rotor = preparation.rotors[index];
    const expected = rotor.parts.reduce((sum, part) => {
      const angle = (part.rotation[2] * Math.PI) / 180;
      const dx = rotor.axisWorldMm[0] - part.position[0];
      const dy = rotor.axisWorldMm[1] - part.position[1];
      return (
        sum +
        planarPartMassProperties(
          part,
          [dx * Math.cos(angle) + dy * Math.sin(angle), -dx * Math.sin(angle) + dy * Math.cos(angle)],
          rotor.densityKgM3,
        ).inertiaKgMm2
      );
    }, 0);
    assert.ok(Math.abs(actual - expected) < 1e-10);
  });
  assert.ok(report.contactPairs.filter((pair) => pair.impulses > 0).length >= 2);
  assert.equal(report.maximumAcceptedOverlapDepthMm, 0);
  assert.equal(JSON.stringify(preparation), snapshot);
  t.diagnostic(
    JSON.stringify({
      angles: report.angleDeltaRad,
      velocities: report.angularVelocityRadPerSec,
      pairs: report.contactPairs,
      energy: report.relativeWorkDiscrepancy,
    }),
  );
});

test('an undriven non-engaged train output stays stationary; static wrong phase and insufficient coverage never pass', async () => {
  const { preparation } = await realTrain();
  const rotors = structuredClone(preparation.rotors);
  rotors[2].parts.forEach((part) => (part.position[0] += 500));
  rotors[2].axisWorldMm[0] += 500;
  const separated = runPlanarTrainPhysics({ rotors, motor: preparation.motor!, durationSec: 0.15 });
  assert.equal(separated.status, 'passed', JSON.stringify(separated.problem));
  assert.equal(separated.angleDeltaRad[2], 0);
  assert.equal(separated.angularVelocityRadPerSec[2], 0);
  const wrong = structuredClone(preparation.rotors);
  const stageGear = wrong[1].parts.find((part) => part.position[2] === 19.5 && part.outline.length > 100)!;
  stageGear.rotation[2] += 2;
  const bad = runPlanarTrainPhysics({ rotors: wrong, motor: preparation.motor!, durationSec: 0.01 });
  assert.equal(bad.status, 'failed');
  assert.equal(bad.problem?.code, 'INITIAL_MATERIAL_OVERLAP');
  assert.equal(bad.steps, 0);
  assert.equal(bad.simulatedSeconds, 0);
  const short = runPlanarTrainPhysics({
    rotors: preparation.rotors,
    motor: preparation.motor!,
    durationSec: 0.15,
    minimumInputTurns: 6,
  });
  assert.equal(short.status, 'failed');
  assert.equal(short.problem?.code, 'INPUT_CYCLE_UNFINISHED');
});

test('cancelled or rejected train intervals never consume fake physical time or mutate source Parts', async () => {
  const { preparation } = await realTrain();
  const snapshot = JSON.stringify(preparation);
  const controller = new AbortController();
  const cancelled = runPlanarTrainPhysics({
    rotors: preparation.rotors,
    motor: preparation.motor!,
    durationSec: 0.0005,
    signal: controller.signal,
    onStep: () => controller.abort(),
  });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.trajectoryCertification, 'incomplete');
  assert.equal(cancelled.steps, 1);
  const rejected = runPlanarTrainPhysics({
    rotors: preparation.rotors,
    motor: { ...preparation.motor!, targetAngularVelocityRadPerSec: 100000, torqueLimitNmm: 10000000 },
    durationSec: 1,
    stepSec: 1,
  });
  assert.equal(rejected.status, 'failed');
  assert.equal(rejected.steps, 0);
  assert.equal(rejected.simulatedSeconds, 0);
  assert.equal(rejected.motorKickEnergyInputKgMm2PerSec2, 0);
  assert.equal(rejected.contactImpulses, 0);
  assert.deepEqual(rejected.angleDeltaRad, [0, 0, 0]);
  assert.equal(JSON.stringify(preparation), snapshot);
});

test('true off-centre voids remove mass and shift the centroid; rotated composite inertia uses real plate thickness', async () => {
  const { project } = await realTrain();
  const plate = {
    ...project.parts[0],
    id: 'centroid-coupon',
    outline: rectangle(-10, -5, 20, 10),
    holes: [rectangle(3, -2, 4, 4)],
    thickness: 3,
    position: [10, 20, 0] as [number, number, number],
    rotation: [0, 0, 90] as [number, number, number],
  };
  const result = planarRigidBoardMass([plate], 700);
  const area = 200 - 16;
  const cx = (-16 * 5) / area;
  assert.ok(Math.abs(result.massKg - area * 3 * 700e-9) < 1e-12);
  assert.ok(Math.abs(result.centerWorldMm[0] - 10) < 1e-12);
  assert.ok(Math.abs(result.centerWorldMm[1] - (20 + cx)) < 1e-12);
  const polar = (200 * (20 ** 2 + 10 ** 2)) / 12 - 16 * ((4 ** 2 + 4 ** 2) / 12 + 5 ** 2) - area * cx ** 2;
  assert.ok(Math.abs(result.inertiaAtCenterKgMm2 - polar * 3 * 700e-9) < 1e-12);
  const thin = {
    ...plate,
    id: 'thin-coupon',
    holes: [],
    thickness: 1,
    position: [40, 20, 0] as [number, number, number],
    rotation: [0, 0, 0] as [number, number, number],
  };
  const body = planarRigidBoardMass([plate, thin], 700);
  assert.ok(body.massKg > result.massKg);
  assert.ok(body.centerWorldMm[0] > result.centerWorldMm[0]);
  assert.ok(body.inertiaAtCenterKgMm2 > result.inertiaAtCenterKgMm2);
});

test('accepted total-energy gain is independent of arbitrary Newton subdivisions and cannot cancel a later accepted loss', () => {
  const one = acceptedProjectionEnergy(10, 1, 9.5, 1.7, [0.2]);
  const subdivided = acceptedProjectionEnergy(10, 1, 9.5, 1.7, [0.6, -0.4]);
  assert.ok(Math.abs(one.acceptedPositive - 0.2) < 1e-12);
  assert.equal(one.acceptedPositive, subdivided.acceptedPositive);
  assert.ok(
    subdivided.iterationPositive > one.iterationPositive,
    'gross iteration energy is diagnostic and depends on the unconsumed guesses',
  );
  const next = acceptedProjectionEnergy(9.5, 1.7, 8, 2, [-1.2]);
  assert.equal(next.acceptedPositive, 0);
  assert.ok(
    one.acceptedPositive + next.acceptedPositive > 0,
    'later damping cannot erase the earlier accepted numerical energy addition',
  );
  assert.throws(() => acceptedProjectionEnergy(1, 0, Infinity, 0, []), /finite/);
});

test('single and simultaneously shared normal contacts cannot create kinetic energy or actuate a separating pair', () => {
  const inertia = [2, 3, 4];
  const velocity = [1, 0, 0];
  const energy = () => inertia.reduce((sum, mass, i) => sum + (mass * velocity[i] ** 2) / 2, 0);
  const initial = energy();
  let measuredChange = 0;
  for (let iteration = 0; iteration < 6; iteration++) {
    for (const [a, b, normal, leverB] of [
      [0, 1, [3 / 5, 4 / 5], [-40, 0]],
      [1, 2, [3 / 5, -4 / 5], [-60, 0]],
    ] as const) {
      const before = energy();
      const impulse = planarNormalImpulse(
        velocity[a],
        velocity[b],
        inertia[a],
        inertia[b],
        [20, 0],
        [...leverB],
        [...normal],
      );
      velocity[a] = impulse.omegaA;
      velocity[b] = impulse.omegaB;
      measuredChange += impulse.kineticEnergyChangeKgMm2PerSec2;
      assert.ok(impulse.impulseKgMmPerSec >= 0);
      assert.ok(impulse.kineticEnergyChangeKgMm2PerSec2 <= 1e-12);
      assert.ok(energy() <= before + 1e-12);
    }
  }
  assert.ok(
    velocity[1] < 0 && velocity[2] > 0,
    'two real normal-Jacobian constraints transfer motion without output motors',
  );
  assert.ok(Math.abs(energy() - initial - measuredChange) < 1e-12);
  const separated = planarNormalImpulse(-1, 0, 2, 3, [20, 0], [-40, 0], [3 / 5, 4 / 5]);
  assert.equal(separated.impulseKgMmPerSec, 0);
  assert.equal(separated.omegaB, 0);
  assert.equal(separated.kineticEnergyChangeKgMm2PerSec2, 0);
});

test('an actually accepted position repair that lifts undriven board weight is rejected by the unchanged positive-energy gate', () => {
  const project = createProject('standoff energy counterexample');
  const board = {
    ...project.parts[0],
    id: 'a',
    code: 'A',
    name: '真实偏心板',
    outline: rectangle(-5, -1, 10, 2),
    holes: [],
    thickness: 3,
    position: [0, -10, 0] as [number, number, number],
    rotation: [0, 0, 0] as [number, number, number],
    materialId: project.materials[0].id,
    stockId: null,
    moduleId: null,
    visible: true,
    locked: false,
    notes: '',
  };
  const report = runPlanarTrainPhysics({
    rotors: [
      { id: 'a', axisWorldMm: [0, 0], parts: [board] },
      {
        id: 'b',
        axisWorldMm: [10.002, 0],
        parts: [{ ...board, id: 'b', code: 'B', position: [10.002, -10, 0] }],
      },
    ],
    motor: { rotorId: 'a', targetAngularVelocityRadPerSec: 0, velocityGainPerSec: 0, torqueLimitNmm: 1 },
    gravityAccelerationMmPerSec2: [0, -9810],
    durationSec: 0.0005,
  });
  assert.equal(report.steps, 1);
  assert.equal(report.maximumAcceptedOverlapDepthMm, 0);
  assert.equal(report.motorDisplacementWorkKgMm2PerSec2, 0);
  assert.ok(report.projectionAcceptedEnergyAddedKgMm2PerSec2 > 0);
  assert.ok(report.positionProjectionPositiveEnergyKgMm2PerSec2 > 0);
  assert.equal(report.status, 'failed');
  assert.equal(report.problem?.code, 'PROJECTION_ENERGY_GAIN');
});

test('resumable tick batches preserve exact state and last-tick cancellation cannot become a completed report', () => {
  const p = createProject('batch invariant');
  const board = {
    id: 'a',
    code: 'A',
    name: '实际板件',
    outline: rectangle(-5, -1, 10, 2),
    holes: [],
    thickness: 3,
    position: [0, -10, 0] as [number, number, number],
    rotation: [0, 0, 0] as [number, number, number],
    materialId: p.materials[0].id,
    stockId: null,
    moduleId: null,
    visible: true,
    locked: false,
    notes: '',
  };
  const options = {
    rotors: [
      { id: 'a', axisWorldMm: [0, 0] as [number, number], parts: [board] },
      {
        id: 'b',
        axisWorldMm: [100, 0] as [number, number],
        parts: [{ ...board, id: 'b', position: [100, -10, 0] as [number, number, number] }],
      },
    ],
    motor: { rotorId: 'a', targetAngularVelocityRadPerSec: 1, velocityGainPerSec: 1, torqueLimitNmm: 1 },
    durationSec: 0.005,
  };
  const sync = runPlanarTrainPhysics(options);
  const stepper = createPlanarTrainStepper(options);
  let batch = stepper.advance(1);
  assert.equal(batch.done, false);
  assert.equal(batch.report, undefined);
  assert.equal(batch.consumedTicks, 1);
  while (!batch.done) {
    batch = stepper.advance(3);
  }
  assert.deepEqual(batch.report!.angleDeltaRad, sync.angleDeltaRad);
  assert.deepEqual(batch.report!.angularVelocityRadPerSec, sync.angularVelocityRadPerSec);
  assert.equal(batch.report!.motorKickEnergyInputKgMm2PerSec2, sync.motorKickEnergyInputKgMm2PerSec2);
  assert.equal(batch.report!.steps, sync.steps);
  const controller = new AbortController();
  const cancelled = createPlanarTrainStepper({ ...options, durationSec: 0.0005, signal: controller.signal });
  assert.equal(cancelled.advance(1).done, false);
  controller.abort();
  assert.equal(cancelled.advance(1).report!.status, 'cancelled');
});

test('full real-board rod/slider load has reversible dead centres and independently differentiated mass, inertia and gravity', async () => {
  const { project } = await realTrain();
  const preparation = await prepareMechanismTrainPhysics(project, project.mechanics!.mechanisms[0].id, {
    includeSliderCrankLoads: true,
  });
  assert.equal(preparation.status, 'ready', preparation.reason);
  assert.deepEqual(preparation.unsupportedBodyIds, []);
  assert.equal(preparation.loads.length, 1);
  assert.equal(preparation.loadGeometryEvidence!.status, 'passed');
  assert.deepEqual(preparation.gravityAccelerationMmPerSec2, [0, -9810]);
  const load = preparation.loads[0];
  const initial = planarSliderCrankLoadState(load, 0);
  const gravity: [number, number] = [0, -9810];
  const h = 1e-5;
  const bodyPosition = (state: ReturnType<typeof planarSliderCrankLoadState>) => {
    const beta0 = Math.atan2(
      load.initialSliderPinWorldMm[1] - load.initialCrankPinWorldMm[1],
      load.initialSliderPinWorldMm[0] - load.initialCrankPinWorldMm[0],
    );
    const phase = state.rodAngleRad - beta0;
    const c = Math.cos(phase);
    const s = Math.sin(phase);
    const lever = [
      initial.rodMass.centerWorldMm[0] - load.initialCrankPinWorldMm[0],
      initial.rodMass.centerWorldMm[1] - load.initialCrankPinWorldMm[1],
    ];
    return [
      state.crankPinWorldMm[0] + lever[0] * c - lever[1] * s,
      state.crankPinWorldMm[1] + lever[0] * s + lever[1] * c,
    ];
  };
  for (const angle of [0, 0.4, Math.PI / 2, Math.PI, 5.77]) {
    const state = planarSliderCrankLoadState(load, angle, gravity);
    const before = planarSliderCrankLoadState(load, angle - h, gravity);
    const after = planarSliderCrankLoadState(load, angle + h, gravity);
    const a = bodyPosition(before);
    const b = bodyPosition(after);
    const speed2 = ((b[0] - a[0]) / (2 * h)) ** 2 + ((b[1] - a[1]) / (2 * h)) ** 2;
    const bp =
      Math.atan2(
        Math.sin(after.rodAngleRad - before.rodAngleRad),
        Math.cos(after.rodAngleRad - before.rodAngleRad),
      ) /
      (2 * h);
    const xp = (after.sliderPinWorldMm[0] - before.sliderPinWorldMm[0]) / (2 * h);
    const expected =
      state.rodMass.massKg * speed2 +
      state.rodMass.inertiaAtCenterKgMm2 * bp ** 2 +
      state.sliderMass.massKg * xp ** 2;
    assert.ok(Math.abs(state.effectiveInertiaKgMm2 - expected) < 1e-8, `true linked mass at ${angle}`);
    assert.ok(
      Math.abs(
        state.effectiveInertiaDerivativeKgMm2PerRad -
          (after.effectiveInertiaKgMm2 - before.effectiveInertiaKgMm2) / (2 * h),
      ) < 1e-8,
    );
    assert.ok(
      Math.abs(
        state.gravityTorqueKgMm2PerSec2 +
          (after.potentialEnergyKgMm2PerSec2 - before.potentialEnergyKgMm2PerSec2) / (2 * h),
      ) < 1e-5,
    );
    assert.ok(
      Number.isFinite(state.effectiveInertiaKgMm2) && state.effectiveInertiaKgMm2 > 0,
      'x-prime=0 at dead centre never removes rotor/rod inertia',
    );
  }
  const movingIds = [
    ...preparation.rotors.flatMap((rotor) => rotor.parts.map((part) => part.id)),
    ...load.rodParts.map((part) => part.id),
    ...load.sliderParts.map((part) => part.id),
  ];
  assert.equal(new Set(movingIds).size, movingIds.length);
  assert.equal(
    movingIds.length,
    project
      .mechanics!.bodies.filter((body) => !project.mechanics!.mechanisms[0].frameBodyIds.includes(body.id))
      .flatMap((body) => body.partIds).length,
  );
  assert.throws(
    () => planarSliderCrankLoadState({ ...load, rodLengthMm: load.crankRadiusMm }, 0),
    /degenerate/,
  );
  assert.throws(
    () =>
      planarSliderCrankLoadState(
        {
          ...load,
          initialSliderPinWorldMm: [load.initialSliderPinWorldMm[0] + 1, load.initialSliderPinWorldMm[1]],
        },
        0,
      ),
    /do not close/,
  );
});

test('finite authored revolute stops cannot silently enter a load backend without stop reaction forces', async () => {
  const { project } = await realTrain();
  const bounded = structuredClone(project);
  const mechanismId = bounded.mechanics!.mechanisms[0].id;
  const bearing = bounded.mechanics!.motionJoints.find((joint) => joint.type === 'revolute')!;
  if (bearing.type !== 'revolute') {
    throw new Error('The real fixture has no rotational bearing.');
  }
  bearing.limitsRad = [-4 * Math.PI, 4 * Math.PI];
  const preparation = await prepareMechanismTrainPhysics(bounded, mechanismId, {
    includeSliderCrankLoads: true,
  });
  assert.equal(preparation.construction.status, 'passed', 'initial real pin/hole assembly remains legal');
  assert.equal(preparation.status, 'incomplete');
  assert.match(preparation.reason!, /angular-stop reaction/);
  assert.equal(preparation.rotors.length, 0, 'unrepresented limit forces are rejected before dynamics');
});

test('early cancelled or unsupported preparation preserves actual selected board IDs for diagnosis', async () => {
  const { project } = await realTrain();
  const mechanismId = project.mechanics!.mechanisms[0].id;
  const controller = new AbortController();
  controller.abort();
  const cancelled = await inspectMechanismLoadedDynamics(project, mechanismId, { signal: controller.signal });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.sourcePartIds.length, 107);
  assert.equal(cancelled.supportedFramePartIds.length, 20);
  assert.equal(cancelled.directions.length, 0);
  const failedSetup = await inspectMechanismLoadedDynamics(project, mechanismId, {
    onProgress: () => {
      throw new Error('PREPARATION_CALLBACK_UNSUPPORTED');
    },
  });
  assert.equal(failedSetup.status, 'incomplete');
  assert.equal(failedSetup.sourcePartIds.length, 107);
  assert.match(failedSetup.reason!, /PREPARATION_CALLBACK_UNSUPPORTED/);
});
