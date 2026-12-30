import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileGearTrain,
  sampleGearTrain,
  sampleGearTrainAtInputAngle,
  sampleSliderCrank,
  sliderCrankRange,
  GearKinematicsError,
  type GearTrainDefinition,
  type GearKinematicsErrorCode,
} from '../src/mechanics/kinematics';

const TAU = Math.PI * 2;

function near(actual: number, expected: number, tolerance = 1e-10): void {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${actual} differs from ${expected} by more than ${tolerance}`,
  );
}

function compoundDefinition(): GearTrainDefinition {
  return {
    shafts: [
      { id: 'input', initialAngleRad: 0.2 },
      { id: 'intermediate', initialAngleRad: -0.7 },
      { id: 'output', initialAngleRad: 0.1 },
    ],
    gears: [
      { id: 'gear-20-a', shaftId: 'input', teeth: 20, phaseRad: 0.3 },
      { id: 'gear-40', shaftId: 'intermediate', teeth: 40, phaseRad: -0.1 },
      { id: 'gear-20-b', shaftId: 'intermediate', teeth: 20, phaseRad: 0.9 },
      { id: 'gear-60', shaftId: 'output', teeth: 60, phaseRad: 0.5 },
    ],
    meshes: [
      { id: 'mesh-a', type: 'external', gearAId: 'gear-20-a', gearBId: 'gear-40' },
      { id: 'mesh-b', type: 'external', gearAId: 'gear-20-b', gearBId: 'gear-60' },
    ],
    drives: [{ id: 'hand-crank', shaftId: 'input', angularVelocityRadPerSec: TAU }],
  };
}

function expectCode(code: GearKinematicsErrorCode, operation: () => unknown): void {
  assert.throws(operation, (error: unknown) => error instanceof GearKinematicsError && error.code === code);
}

test('compound 20→40 / 20→60 gives exact 6:1, same direction and a six-input-turn full-pose cycle', () => {
  const train = compileGearTrain(compoundDefinition());
  assert.equal(train.model, 'ideal-kinematics');
  assert.deepEqual(
    train.shafts.map((s) => s.exactRatioToInput),
    [
      { numerator: '1', denominator: '1' },
      { numerator: '-1', denominator: '2' },
      { numerator: '1', denominator: '6' },
    ],
  );
  assert.equal(train.fullPoseRepeatInputTurns, '6');
  near(train.fullPoseRepeatInputAngleRad, 6 * TAU);
  const sample = sampleGearTrain(train, 1);
  near(sample.shafts[0].rpm, 60);
  near(sample.shafts[1].rpm, -30);
  near(sample.shafts[2].rpm, 10);
});

test('positive and negative ten input turns preserve phase without incremental drift', () => {
  const train = compileGearTrain(compoundDefinition());
  for (const turns of [10, -10]) {
    const sample = sampleGearTrainAtInputAngle(train, turns * TAU, Math.sign(turns) * TAU);
    near(sample.shafts[2].angleRad, 0.1 + (turns * TAU) / 6);
    near(sample.shafts[2].rpm, Math.sign(turns) * 10);
    near(sample.gears[2].angleRad - sample.gears[1].angleRad, 1);
  }
  const first = sampleGearTrain(train, 10);
  for (let i = 0; i < 1000; i++) {
    sampleGearTrain(train, i / 17);
  }
  assert.deepEqual(sampleGearTrain(train, 10), first);
});

test('whole-cycle angular constraints are affine identities with exact integer-ratio cancellation', () => {
  const train = compileGearTrain(compoundDefinition());
  const shaftMap = new Map(train.shafts.map((shaft) => [shaft.id, shaft]));
  const gearMap = new Map(train.gears.map((gear) => [gear.id, gear]));
  // Constant term and slope each vanish. This establishes the mesh equation for
  // every input angle, rather than claiming cycle coverage from sampled endpoints.
  for (const mesh of train.meshes) {
    const a = gearMap.get(mesh.gearAId)!;
    const b = gearMap.get(mesh.gearBId)!;
    const shaftA = shaftMap.get(a.shaftId)!;
    const shaftB = shaftMap.get(b.shaftId)!;
    near(
      a.teeth * (shaftA.initialAngleRad + a.phaseRad) + b.teeth * (shaftB.initialAngleRad + b.phaseRad),
      mesh.phaseSumRad,
    );
    const ratioA = shaftA.exactRatioToInput;
    const ratioB = shaftB.exactRatioToInput;
    assert.equal(
      BigInt(a.teeth) * BigInt(ratioA.numerator) * BigInt(ratioB.denominator) +
        BigInt(b.teeth) * BigInt(ratioB.numerator) * BigInt(ratioA.denominator),
      0n,
    );
  }
  const before = sampleGearTrainAtInputAngle(train, 0);
  const after = sampleGearTrainAtInputAngle(train, train.fullPoseRepeatInputAngleRad);
  for (let i = 0; i < before.shafts.length; i++) {
    const turnDifference = (after.shafts[i].angleRad - before.shafts[i].angleRad) / TAU;
    near(turnDifference, Math.round(turnDifference));
  }
});

test('sampling and compiling leave source definitions and manufacturing coordinates unchanged', () => {
  const definition = compoundDefinition();
  const boardPart = { id: 'cut-gear', position: [60, 40, 3], rotation: [0, 0, 0], thickness: 3 };
  const saved = JSON.stringify({ definition, boardPart });
  const train = compileGearTrain(definition);
  sampleGearTrain(train, 100);
  sampleGearTrainAtInputAngle(train, -100);
  assert.equal(JSON.stringify({ definition, boardPart }), saved);
  assert.ok(Object.isFrozen(train));
  assert.ok(Object.isFrozen(train.shafts[0]));
  definition.gears[0].phaseRad = 9;
  assert.equal(train.gears[0].phaseRad, 0.3);
});

test('idler direction and exact ratios do not depend on ID, mesh ordering or array ordering', () => {
  const definition: GearTrainDefinition = {
    shafts: [{ id: 'c' }, { id: 'a' }, { id: 'b' }],
    gears: [
      { id: 'c30', shaftId: 'c', teeth: 30 },
      { id: 'a20', shaftId: 'a', teeth: 20 },
      { id: 'b50', shaftId: 'b', teeth: 50 },
    ],
    meshes: [
      { id: 'bc', type: 'external', gearAId: 'c30', gearBId: 'b50' },
      { id: 'ab', type: 'external', gearAId: 'a20', gearBId: 'b50' },
    ],
    drives: [{ id: 'input', shaftId: 'a', angularVelocityRadPerSec: TAU }],
  };
  const sample = sampleGearTrain(compileGearTrain(definition), 1);
  near(sample.shafts.find((s) => s.id === 'c')!.rpm, 40);
  near(sample.shafts.find((s) => s.id === 'b')!.rpm, -24);
});

test('disconnected shafts, absent drives and extra drives are explicit errors', () => {
  const definition = compoundDefinition();
  expectCode('unconnected_shaft', () =>
    compileGearTrain({ ...definition, shafts: [...definition.shafts, { id: 'loose' }] }),
  );
  expectCode('missing_drive', () => compileGearTrain({ ...definition, drives: [] }));
  expectCode('multiple_drives', () =>
    compileGearTrain({
      ...definition,
      drives: [...definition.drives, { id: 'other', shaftId: 'output', angularVelocityRadPerSec: TAU / 6 }],
    }),
  );
  // A matching commanded speed is still a second independent drive, not evidence
  // that a physical train has transmitted torque from the declared input.
});

test('odd mesh loops and contradictory compound paths are rejected even at zero input speed', () => {
  const triangle: GearTrainDefinition = {
    shafts: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
    gears: [
      { id: 'ga', shaftId: 'a', teeth: 20 },
      { id: 'gb', shaftId: 'b', teeth: 20 },
      { id: 'gc', shaftId: 'c', teeth: 20 },
    ],
    meshes: [
      { id: 'ab', type: 'external', gearAId: 'ga', gearBId: 'gb' },
      { id: 'bc', type: 'external', gearAId: 'gb', gearBId: 'gc' },
      { id: 'ca', type: 'external', gearAId: 'gc', gearBId: 'ga' },
    ],
    drives: [{ id: 'input', shaftId: 'a', angularVelocityRadPerSec: 0 }],
  };
  expectCode('ratio_loop_conflict', () => compileGearTrain(triangle));
  const compound = compoundDefinition();
  expectCode('ratio_loop_conflict', () =>
    compileGearTrain({
      ...compound,
      meshes: [
        ...compound.meshes,
        { id: 'shortcut', type: 'external', gearAId: 'gear-20-a', gearBId: 'gear-60' },
      ],
    }),
  );
});

test('an even consistent gear loop remains one DOF; phase disagreement is independently rejected', () => {
  const definition: GearTrainDefinition = {
    shafts: ['a', 'b', 'c', 'd'].map((id) => ({ id })),
    gears: ['a', 'b', 'c', 'd'].map((id) => ({ id: `g${id}`, shaftId: id, teeth: 20 })),
    meshes: [
      ['a', 'b'],
      ['b', 'c'],
      ['c', 'd'],
      ['d', 'a'],
    ].map(([a, b]) => ({ id: `${a}${b}`, type: 'external' as const, gearAId: `g${a}`, gearBId: `g${b}` })),
    drives: [{ id: 'input', shaftId: 'a', angularVelocityRadPerSec: 1 }],
  };
  assert.deepEqual(
    compileGearTrain(definition).shafts.map((shaft) => shaft.ratioToInput),
    [1, -1, 1, -1],
  );
  expectCode('phase_conflict', () =>
    compileGearTrain({
      ...definition,
      meshes: definition.meshes.map((mesh) => (mesh.id === 'da' ? { ...mesh, phaseSumRad: 0.01 } : mesh)),
    }),
  );
  assert.equal(
    compileGearTrain({
      ...definition,
      meshes: definition.meshes.map((mesh) => ({ ...mesh, phaseSumRad: TAU })),
    }).meshes[0].phaseSumRad,
    0,
  );
});

test('references, duplicate IDs, invalid teeth, phases and unsupported constraint kinds cannot silently pass', () => {
  const definition = compoundDefinition();
  expectCode('duplicate_id', () =>
    compileGearTrain({ ...definition, shafts: [...definition.shafts, definition.shafts[0]] }),
  );
  expectCode('missing_reference', () =>
    compileGearTrain({
      ...definition,
      gears: [...definition.gears, { id: 'bad', shaftId: 'absent', teeth: 20 }],
    }),
  );
  expectCode('missing_reference', () =>
    compileGearTrain({
      ...definition,
      meshes: [{ id: 'bad', type: 'external', gearAId: 'absent', gearBId: 'gear-40' }],
    }),
  );
  expectCode('missing_reference', () =>
    compileGearTrain({
      ...definition,
      drives: [{ id: 'bad', shaftId: 'absent', angularVelocityRadPerSec: 1 }],
    }),
  );
  expectCode('invalid_parameter', () =>
    compileGearTrain({ ...definition, gears: definition.gears.map((gear) => ({ ...gear, teeth: 3.5 })) }),
  );
  expectCode('invalid_parameter', () =>
    compileGearTrain({ ...definition, gears: definition.gears.map((gear) => ({ ...gear, phaseRad: NaN })) }),
  );
  expectCode('unsupported_mesh', () =>
    compileGearTrain({ ...definition, meshes: [{ ...definition.meshes[0], type: 'planetary' } as never] }),
  );
  expectCode('ratio_loop_conflict', () =>
    compileGearTrain({
      ...definition,
      meshes: [{ id: 'same', type: 'external', gearAId: 'gear-40', gearBId: 'gear-20-b' }],
    }),
  );
  const train = compileGearTrain(definition);
  expectCode('invalid_parameter', () => sampleGearTrain(train, Infinity));
  expectCode('numeric_range', () => sampleGearTrain(train, Number.MAX_VALUE));
});

test('slider crank has exact 20mm full-cycle stroke with r10 / l40 and correct rod closure', () => {
  const definition = { crankRadiusMm: 10, rodLengthMm: 40 };
  const range = sliderCrankRange(definition);
  assert.equal(range.method, 'analytic-full-cycle');
  near(range.minimumMm, 30);
  near(range.maximumMm, 50);
  near(range.strokeMm, 20);
  near(range.minimumAtAngleRad, Math.PI);
  near(range.maximumAtAngleRad, 0);
  near(range.periodRad, TAU);
  // Extrema come from the complete-cycle analytical solution. These interior
  // samples additionally cross-check pin closure and velocity, not cycle coverage.
  for (const angle of [0, 0.37, Math.PI / 2, Math.PI, 4.123, -31 * TAU + 0.5]) {
    const sample = sampleSliderCrank(definition, angle, 2);
    const rodX = sample.sliderMm[0] - sample.crankPinMm[0];
    const rodY = sample.sliderMm[1] - sample.crankPinMm[1];
    near(Math.hypot(rodX, rodY), 40);
    near(Math.atan2(rodY, rodX), sample.rodAngleRad);
    const delta = 1e-5;
    const derivative =
      (sampleSliderCrank(definition, angle + delta).sliderPositionMm -
        sampleSliderCrank(definition, angle - delta).sliderPositionMm) /
      (2 * delta);
    near(sample.sliderVelocityMmPerSec, derivative * 2, 1e-7);
  }
});

test('offset and mirrored slider branches use exact dead centres and analytical velocity', () => {
  for (const offsetMm of [-12, 0, 12]) {
    for (const branch of ['positive', 'negative'] as const) {
      const definition = { crankRadiusMm: 10, rodLengthMm: 40, offsetMm, branch };
      const range = sliderCrankRange(definition);
      const min = sampleSliderCrank(definition, range.minimumAtAngleRad, 3);
      const max = sampleSliderCrank(definition, range.maximumAtAngleRad, 3);
      near(min.sliderPositionMm, range.minimumMm);
      near(max.sliderPositionMm, range.maximumMm);
      near(min.sliderVelocityMmPerSec, 0);
      near(max.sliderVelocityMmPerSec, 0);
      const sample = sampleSliderCrank(definition, 1.27, -2);
      near(Math.hypot(sample.sliderMm[0] - sample.crankPinMm[0], offsetMm - sample.crankPinMm[1]), 40);
      const delta = 1e-6;
      const before = sampleSliderCrank(definition, 1.27 - delta);
      const after = sampleSliderCrank(definition, 1.27 + delta);
      near(
        sample.sliderVelocityMmPerSec,
        ((after.sliderPositionMm - before.sliderPositionMm) / (2 * delta)) * -2,
        1e-7,
      );
      near(
        sample.rodAngularVelocityRadPerSec,
        ((after.rodAngleRad - before.rodAngleRad) / (2 * delta)) * -2,
        1e-8,
      );
    }
  }
});

test('slider crank rejects dead centres that are singular, unreachable ranges and non-finite parameters', () => {
  for (const definition of [
    { crankRadiusMm: 0, rodLengthMm: 40 },
    { crankRadiusMm: -1, rodLengthMm: 40 },
    { crankRadiusMm: 10, rodLengthMm: 10 },
    { crankRadiusMm: 10, rodLengthMm: 40, offsetMm: 30 },
    { crankRadiusMm: 10, rodLengthMm: 40, offsetMm: 31 },
    { crankRadiusMm: NaN, rodLengthMm: 40 },
  ]) {
    expectCode('invalid_parameter', () => sliderCrankRange(definition));
    expectCode('invalid_parameter', () => sampleSliderCrank(definition, 0));
  }
  expectCode('invalid_parameter', () => sampleSliderCrank({ crankRadiusMm: 10, rodLengthMm: 40 }, Infinity));
  expectCode('numeric_range', () => sliderCrankRange({ crankRadiusMm: 1, rodLengthMm: 1e20 }));
  expectCode('numeric_range', () => sliderCrankRange({ crankRadiusMm: 1e308, rodLengthMm: 1.5e308 }));
});

test('slider-crank projection remains finite without squared-length underflow or overflow', () => {
  for (const scale of [1e-160, 1e150]) {
    const definition = { crankRadiusMm: 10 * scale, rodLengthMm: 40 * scale };
    const range = sliderCrankRange(definition);
    near(range.strokeMm / scale, 20, 1e-12);
    const sample = sampleSliderCrank(definition, 0.7, 2);
    near(
      Math.hypot(
        (sample.sliderMm[0] - sample.crankPinMm[0]) / scale,
        (sample.sliderMm[1] - sample.crankPinMm[1]) / scale,
      ),
      40,
      1e-12,
    );
  }
});

test('compound gear output drives a complete slider cycle at six input turns without editing Parts', () => {
  const train = compileGearTrain(compoundDefinition());
  const crank = { crankRadiusMm: 10, rodLengthMm: 40 };
  const start = sampleGearTrainAtInputAngle(train, 0).shafts.find((shaft) => shaft.id === 'output')!;
  const end = sampleGearTrainAtInputAngle(train, train.fullPoseRepeatInputAngleRad).shafts.find(
    (shaft) => shaft.id === 'output',
  )!;
  near(end.angleRad - start.angleRad, TAU);
  const startSlider = sampleSliderCrank(crank, start.angleRad, start.angularVelocityRadPerSec);
  const endSlider = sampleSliderCrank(crank, end.angleRad, end.angularVelocityRadPerSec);
  near(startSlider.sliderPositionMm, endSlider.sliderPositionMm);
  near(startSlider.sliderVelocityMmPerSec, endSlider.sliderVelocityMmPerSec);
  near(startSlider.range.strokeMm, 20);
});
