import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileInternalGearPair,
  compileRackPinion,
  compileStandardPlanetary,
  sampleInternalGearPair,
  sampleRackPinion,
  sampleStandardPlanetary,
  certifyRackPinionRange,
  type StandardPlanetaryDefinition,
  type PlanetaryMember,
  type G2Gear,
  type G2ExactRatio,
} from '../src/mechanics/g2-kinematics';
const TAU = 2 * Math.PI;
const near = (a: number, b: number, tolerance = 1e-9) =>
  assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b}`);
const value = (ratio: G2ExactRatio) => Number(ratio.numerator) / Number(ratio.denominator);
const phaseError = (phase: number, wanted: number) =>
  Math.abs(Math.atan2(Math.sin(phase - wanted), Math.cos(phase - wanted)));
const g = (id: string, teeth: number, initialAngleRad = 0): G2Gear => ({
  id,
  teeth,
  moduleMm: 2,
  pressureAngleDeg: 20,
  initialAngleRad,
});
function planetary(
  fixed: PlanetaryMember = 'ring',
  drive: PlanetaryMember = 'sun',
): StandardPlanetaryDefinition {
  return {
    sun: g('sun-part-body', 20),
    ring: g('ring-part-body', 60),
    planet: { teeth: 20, moduleMm: 2, pressureAngleDeg: 20 },
    carrier: { id: 'real-board-carrier' },
    planets: Array.from({ length: 4 }, (_, i) => ({ id: `real-planet-body-${i}` })),
    fixedMembers: [fixed],
    drives: [{ id: 'single-hand-input', member: drive }],
  };
}

test('rack angular travel uses pitch radius in true mm with explicit sign, finite limits and no fake repeat period', () => {
  const definition = {
    pinion: g('pinion', 20),
    rackId: 'rack-board',
    initialRackPositionMm: 7,
    guideLimitsMm: [-2000, 2000] as [number, number],
    rotationToTranslationSign: 1 as const,
  };
  const before = JSON.stringify(definition);
  const compiled = compileRackPinion(definition);
  assert.equal(compiled.pitchRadiusMm, 20);
  near(compiled.circularPitchMm, 2 * Math.PI);
  assert.equal(compiled.fullPoseRepeatInputTurns, null);
  for (const sign of [-1, 1]) {
    for (let i = 0; i <= 720; i++) {
      const theta = (sign * 10 * TAU * i) / 720;
      const state = sampleRackPinion(compiled, theta, sign * TAU);
      near(state.rackPositionMm, 7 + 20 * theta);
      near(state.rackVelocityMmPerSec, sign * 40 * Math.PI);
      near(state.pinion.rpm, sign * 60);
      assert.ok(
        phaseError(20 * state.pinion.angleRad - state.rackPositionMm, compiled.pitchPhaseRad) < 1e-10,
      );
    }
  }
  const opposite = compileRackPinion({ ...definition, rotationToTranslationSign: -1 });
  near(sampleRackPinion(opposite, Math.PI).rackDisplacementMm, -20 * Math.PI);
  assert.equal(JSON.stringify(definition), before);
  assert.equal(Object.isFrozen(compiled.guideLimitsMm), true);
});

test('rack limits cover every intermediate position analytically and reject unreachable samples/phase mismatches', () => {
  const compiled = compileRackPinion({
    pinion: g('pinion', 20),
    rackId: 'rack',
    initialRackPositionMm: 0,
    guideLimitsMm: [-10, 10],
    rotationToTranslationSign: 1,
  });
  assert.deepEqual(certifyRackPinionRange(compiled, -0.5, 0.5), {
    status: 'passed',
    boundedPositionMm: [-10, 10],
  });
  assert.equal(certifyRackPinionRange(compiled, -0.6, 0.6).status, 'failed');
  assert.throws(() => sampleRackPinion(compiled, 1), { code: 'travel_limit' });
  assert.throws(
    () =>
      compileRackPinion({
        pinion: g('p', 20),
        rackId: 'r',
        initialRackPositionMm: 0,
        guideLimitsMm: [-10, 10],
        rotationToTranslationSign: 1,
        pitchPhaseRad: 1,
      }),
    { code: 'phase_conflict' },
  );
});

test('returning a normal phased input to zero tolerates a sub-ULP pointer residue without hiding a lost meaningful large-angle increment', () => {
  const rack = compileRackPinion({
    pinion: g('phased-input', 20, Math.PI / 6),
    rackId: 'actual-rack',
    initialRackPositionMm: 0,
    guideLimitsMm: [-10, 10],
    rotationToTranslationSign: 1,
  });
  for (const delta of [-1e-18, 0, 1e-18]) {
    const sample = sampleRackPinion(rack, delta);
    near(sample.pinion.angleRad, Math.PI / 6, Number.EPSILON);
    near(sample.rackDisplacementMm, 0, 1e-15);
  }
  const huge = compileRackPinion({
    pinion: g('huge-phase', 20, 1e30),
    rackId: 'actual-rack',
    initialRackPositionMm: 0,
    guideLimitsMm: [-10, 10],
    rotationToTranslationSign: 1,
  });
  assert.throws(() => sampleRackPinion(huge, 0.01), { code: 'numeric_range' });
});

test('internal pair turns in the same direction, keeps truly fixed centres and exact labelled repeat ratios', () => {
  for (const drive of ['pinion', 'ring'] as const) {
    const compiled = compileInternalGearPair({
      pinion: g('pinion', 20, Math.PI / 20),
      ring: g('ring', 80),
      drive,
    });
    assert.equal(compiled.centerDistanceMm, 60);
    assert.equal(compiled.fullPoseRepeatInputTurns, drive === 'pinion' ? '4' : '1');
    assert.deepEqual(
      compiled.ratiosToInput.pinion,
      drive === 'pinion' ? { numerator: '1', denominator: '1' } : { numerator: '4', denominator: '1' },
    );
    for (const sign of [-1, 1]) {
      for (let i = 0; i <= 720; i++) {
        const state = sampleInternalGearPair(compiled, (sign * 10 * TAU * i) / 720, sign * TAU);
        near(state.pinion.angularVelocityRadPerSec / state.ring.angularVelocityRadPerSec, 4);
        assert.ok(state.pinion.rpm * state.ring.rpm > 0);
        assert.deepEqual(state.pinionCenterWorldMm, [60, 0, 0]);
        assert.deepEqual(state.ringCenterWorldMm, [0, 0, 0]);
        assert.ok(phaseError(80 * state.ring.angleRad - 20 * state.pinion.angleRad, Math.PI) < 1e-9);
      }
    }
  }
});

test('internal and planetary tooth phase cannot be silently repaired and mismatched geometry is rejected', () => {
  assert.throws(() => compileInternalGearPair({ pinion: g('p', 20), ring: g('r', 80), drive: 'pinion' }), {
    code: 'phase_conflict',
  });
  assert.throws(() => compileInternalGearPair({ pinion: g('p', 80), ring: g('r', 20), drive: 'pinion' }), {
    code: 'invalid_parameter',
  });
  assert.throws(
    () =>
      compileInternalGearPair({
        pinion: g('p', 20, Math.PI / 20),
        ring: { ...g('r', 80), moduleMm: 2.01 },
        drive: 'pinion',
      }),
    { code: 'invalid_parameter' },
  );
  const definition = planetary();
  definition.planets[0].initialAngleRad = 0;
  assert.throws(() => compileStandardPlanetary(definition), { code: 'phase_conflict' });
  assert.throws(() => compileStandardPlanetary({ ...planetary(), ring: g('r', 61) }), {
    code: 'planet_assembly_conflict',
  });
  assert.throws(
    () => compileStandardPlanetary({ ...planetary(), sun: { ...g('s', 20), profileShift: 0.1 } }),
    { code: 'unsupported_configuration' },
  );
});

test('all six fixed/drive configurations satisfy Willis and both moving-centre meshes in both directions', () => {
  for (const fixed of ['sun', 'ring', 'carrier'] as const) {
    for (const drive of ['sun', 'ring', 'carrier'] as const) {
      if (drive === fixed) {
        continue;
      }
      const definition = planetary(fixed, drive);
      const before = JSON.stringify(definition);
      const compiled = compileStandardPlanetary(definition);
      for (const sign of [-1, 1]) {
        for (let i = 0; i <= 720; i++) {
          const theta = (sign * 10 * TAU * i) / 720;
          const state = sampleStandardPlanetary(compiled, theta, sign * TAU);
          near(
            20 * (state.sun.angularVelocityRadPerSec - state.carrier.angularVelocityRadPerSec) +
              60 * (state.ring.angularVelocityRadPerSec - state.carrier.angularVelocityRadPerSec),
            0,
            1e-8,
          );
          near(state[fixed].angleDeltaRad, 0);
          near(state[drive].angleDeltaRad, theta);
          near(state[drive].rpm, sign * 60);
          for (const planet of state.planets) {
            near(
              planet.relativeAngularVelocityRadPerSec,
              planet.angularVelocityRadPerSec - state.carrier.angularVelocityRadPerSec,
            );
            near(
              20 * (state.sun.angularVelocityRadPerSec - state.carrier.angularVelocityRadPerSec) +
                20 * (planet.angularVelocityRadPerSec - state.carrier.angularVelocityRadPerSec),
              0,
              1e-8,
            );
            near(
              60 * (state.ring.angularVelocityRadPerSec - state.carrier.angularVelocityRadPerSec) -
                20 * (planet.angularVelocityRadPerSec - state.carrier.angularVelocityRadPerSec),
              0,
              1e-8,
            );
            near(Math.hypot(...planet.centerWorldMm), 40);
            assert.ok(
              phaseError(
                20 * state.sun.angleRad + 20 * planet.angleRad - 40 * planet.orbitAngleRad,
                21 * Math.PI,
              ) < 1e-8,
            );
            assert.ok(
              phaseError(
                60 * state.ring.angleRad - 20 * planet.angleRad - 40 * planet.orbitAngleRad,
                Math.PI,
              ) < 1e-8,
            );
          }
        }
      }
      assert.equal(JSON.stringify(definition), before);
    }
  }
});

test('ring-fixed20/20/60 is4:1 carrier reduction and planet absolute spin is -1/2, not its relative -3/4', () => {
  const compiled = compileStandardPlanetary(planetary());
  assert.deepEqual(compiled.ratiosToInput.carrier, { numerator: '1', denominator: '4' });
  assert.deepEqual(compiled.ratiosToInput.planetAbsolute, { numerator: '-1', denominator: '2' });
  assert.deepEqual(compiled.ratiosToInput.planetRelativeToCarrier, { numerator: '-3', denominator: '4' });
  assert.equal(compiled.fullPoseRepeatInputTurns, '4');
  const state = sampleStandardPlanetary(compiled, TAU, TAU);
  near(state.carrier.rpm, 15);
  near(state.planets[0].rpm, -30);
  near(state.planets[0].centerWorldMm[0], 0);
  near(state.planets[0].centerWorldMm[1], 40);
  // One input turn repeats the sun profile but does not restore labelled pins,
  // board carrier or planet absolute angular pose.
  assert.ok(Math.hypot(state.planets[0].centerWorldMm[0] - 40, state.planets[0].centerWorldMm[1]) > 40);
  const repeated = sampleStandardPlanetary(compiled, compiled.fullPoseRepeatInputAngleRad);
  near(repeated.planets[0].centerWorldMm[0], 40);
  near(repeated.planets[0].centerWorldMm[1], 0);
  near(phaseError(repeated.planets[0].angleDeltaRad, 0), 0);
});

test('carrier-fixed planetary still explicitly models the carrier DOF instead of confusing internal/external signs', () => {
  const compiled = compileStandardPlanetary(planetary('carrier', 'sun'));
  assert.deepEqual(compiled.ratiosToInput.ring, { numerator: '-1', denominator: '3' });
  assert.deepEqual(compiled.ratiosToInput.planetAbsolute, { numerator: '-1', denominator: '1' });
  assert.equal(compiled.fullPoseRepeatInputTurns, '3');
  const state = sampleStandardPlanetary(compiled, Math.PI, TAU);
  assert.deepEqual(state.planets[0].centerWorldMm, [40, 0, 0]);
  near(state.ring.rpm, -20);
  near(state.planets[0].rpm, -60);
});

test('true arbitrary planar frame transports the orbit and velocity while retaining absolute spin once', () => {
  const definition = planetary();
  definition.frame = { centerWorldMm: [10, 20, 30], axisUnit: [0, 1, 0], zeroDirectionUnit: [0, 0, 1] };
  const compiled = compileStandardPlanetary(definition);
  const state = sampleStandardPlanetary(compiled, TAU, TAU);
  near(state.planets[0].centerWorldMm[0], 50);
  near(state.planets[0].centerWorldMm[1], 20);
  near(state.planets[0].centerWorldMm[2], 30);
  near(state.planets[0].centerVelocityWorldMmPerSec[0], 0);
  near(state.planets[0].centerVelocityWorldMmPerSec[1], 0);
  near(state.planets[0].centerVelocityWorldMmPerSec[2], -20 * Math.PI);
  near(state.planets[0].angleDeltaRad, -Math.PI);
  near(state.planets[0].relativeSpinAngleDeltaRad, -1.5 * Math.PI);
});

test('equidistant assembly requires integer combined tooth steps and actual initial phase, including odd planet parity', () => {
  const count3 = planetary();
  count3.planets = count3.planets.slice(0, 3);
  assert.throws(() => compileStandardPlanetary(count3), { code: 'planet_assembly_conflict' });
  const odd = planetary();
  odd.planet.teeth = 21;
  odd.ring.teeth = 62;
  odd.planets = odd.planets.slice(0, 2);
  assert.throws(() => compileStandardPlanetary(odd), { code: 'phase_conflict' });
  odd.ring.initialAngleRad = Math.PI / 62;
  const compiled = compileStandardPlanetary(odd);
  assert.equal(compiled.planets.length, 2);
  const state = sampleStandardPlanetary(compiled, 0);
  for (const p of state.planets) {
    assert.ok(
      phaseError(20 * state.sun.angleRad + 21 * p.angleRad - 41 * p.orbitAngleRad, 22 * Math.PI) < 1e-9,
    );
    assert.ok(phaseError(62 * state.ring.angleRad - 21 * p.angleRad - 41 * p.orbitAngleRad, Math.PI) < 1e-9);
  }
});

test('unfixed, overfixed, duplicated, driven-fixed and multiple-independent-drive systems fail explicitly', () => {
  assert.throws(() => compileStandardPlanetary({ ...planetary(), fixedMembers: [] }), {
    code: 'underconstrained',
  });
  assert.throws(() => compileStandardPlanetary({ ...planetary(), fixedMembers: ['ring', 'sun'] }), {
    code: 'overconstrained',
  });
  assert.throws(() => compileStandardPlanetary({ ...planetary(), fixedMembers: ['ring', 'ring'] }), {
    code: 'invalid_parameter',
  });
  assert.throws(() => compileStandardPlanetary(planetary('ring', 'ring')), { code: 'fixed_drive_conflict' });
  assert.throws(() => compileStandardPlanetary({ ...planetary(), drives: [] }), { code: 'missing_drive' });
  assert.throws(
    () =>
      compileStandardPlanetary({
        ...planetary(),
        drives: [
          { id: 'a', member: 'sun' },
          { id: 'b', member: 'carrier' },
        ],
      }),
    { code: 'multiple_drives' },
  );
  const duplicate = planetary();
  duplicate.planets[0].id = duplicate.sun.id;
  assert.throws(() => compileStandardPlanetary(duplicate), { code: 'duplicate_id' });
});

test('adjacent planet tip envelopes are diagnostic geometry data, never silently claimed to pass material clearance', () => {
  const crowded = planetary();
  crowded.planets = Array.from({ length: 8 }, (_, i) => ({ id: `planet-${i}` }));
  const compiled = compileStandardPlanetary(crowded);
  assert.ok(compiled.nominalAdjacentTipEnvelopeGapMm! < 0);
  assert.match(compiled.scope, /actual board\/carrier production proof remain unsupported/);
  // The pure Willis solution is correct, but this is not a constructible-product
  // approval. The actual-profile stage must check neighbour material clearance.
  near(value(compiled.ratiosToInput.carrier), 0.25);
});

test('safe integer ratios and labelled full-repeat period remain exact for a nontrivial21/19/59 two-planet train', () => {
  const d = planetary();
  d.sun.teeth = 21;
  d.planet.teeth = 19;
  d.ring.teeth = 59;
  d.ring.initialAngleRad = Math.PI / 59;
  d.planets = d.planets.slice(0, 2);
  const c = compileStandardPlanetary(d);
  assert.deepEqual(c.ratiosToInput.carrier, { numerator: '21', denominator: '80' });
  assert.deepEqual(c.ratiosToInput.planetAbsolute, { numerator: '-21', denominator: '38' });
  assert.equal(c.fullPoseRepeatInputTurns, '1520');
  const state = sampleStandardPlanetary(c, c.fullPoseRepeatInputAngleRad);
  near(state.carrier.angleDeltaRad / TAU, 399, 1e-10);
  near(state.planets[0].angleDeltaRad / TAU, -840, 1e-10);
});

test('numeric overflow, malformed vectors, unsupported shifts and nonfinite samples reject instead of serializing fake null values', () => {
  assert.throws(
    () =>
      compileStandardPlanetary({
        ...planetary(),
        frame: { centerWorldMm: [0, 0] as any, axisUnit: [0, 0, 1], zeroDirectionUnit: [1, 0, 0] },
      }),
    { code: 'invalid_parameter' },
  );
  assert.throws(
    () =>
      compileStandardPlanetary({
        ...planetary(),
        frame: { centerWorldMm: [0, 0, 0], axisUnit: [0, 0, 2], zeroDirectionUnit: [1, 0, 0] },
      }),
    { code: 'invalid_parameter' },
  );
  const compiled = compileStandardPlanetary(planetary());
  assert.throws(() => sampleStandardPlanetary(compiled, Infinity), { code: 'invalid_parameter' });
  assert.throws(() => sampleStandardPlanetary(compiled, 0, Number.MAX_VALUE), { code: 'numeric_range' });
  const huge = planetary();
  huge.sun.initialAngleRad = 1e30;
  huge.ring.initialAngleRad = (20 * Math.atan2(Math.sin(1e30), Math.cos(1e30))) / -60;
  const proposed = compileStandardPlanetary(huge);
  assert.throws(() => sampleStandardPlanetary(proposed, 0.01), { code: 'numeric_range' });
});
