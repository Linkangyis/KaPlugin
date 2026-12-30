import test from 'node:test';
import assert from 'node:assert/strict';
import { gearContactFixture } from '../scripts/mechanism-gear-contact-probe';
import { planarPartMassProperties, runPlanarContactProbe } from '../src/mechanics/planar-contact';
import { inspectSolidIntersections } from '../src/manufacturing/solid-inspection';
import { localToWorld, pointInRing } from '../src/core/geometry';
import type { Part } from '../src/core/types';
import { runPlanarBoardProbe } from '../scripts/mechanism-planar-board-probe';
import { inspectFixedAxisFrameEnvelopes } from '../src/mechanics/rotation-envelope';

test('planar contact takes every actual laminated shaft, collar and glued gear board into rotational inertia', () => {
  const fixture = gearContactFixture();
  const all = fixture.flatMap((item) => [...item.rotor.parts, ...item.frame.parts]);
  assert.equal(all.length, 32);
  assert.equal(inspectSolidIntersections({ parts: all }).status, 'passed');
  const before = JSON.stringify(fixture);
  for (const setup of fixture) {
    for (const joint of [...setup.rotor.glueJoints, ...setup.frame.glueJoints]) {
      const a = all.find((part) => part.id === joint.partA)!;
      const b = all.find((part) => part.id === joint.partB)!;
      assert.equal(joint.type, 'glue');
      assert.ok(
        Math.hypot(
          ...localToWorld(a, joint.anchorA).map((value, i) => value - localToWorld(b, joint.anchorB)[i]),
        ) < 1e-7,
      );
      for (const [part, anchor] of [
        [a, joint.anchorA],
        [b, joint.anchorB],
      ] as const) {
        assert.ok(pointInRing([anchor[0], anchor[1]], part.outline) >= 0);
        assert.ok(part.holes.every((hole) => pointInRing([anchor[0], anchor[1]], hole) <= 0));
      }
    }
  }
  const result = runPlanarContactProbe({
    rotors: [
      { id: 'input-board-rotor', axisWorldMm: [0, 70], parts: fixture[0].rotor.parts },
      { id: 'output-board-rotor', axisWorldMm: [60, 70], parts: fixture[1].rotor.parts },
    ],
    motor: {
      rotorId: 'input-board-rotor',
      targetAngularVelocityRadPerSec: 2 * Math.PI,
      velocityGainPerSec: 40,
      torqueLimitNmm: 2,
    },
    durationSec: 0.06,
  });
  result.inertiaKgMm2.forEach((actual, index) => {
    // All member origins are coaxial in this manufactured fixture. Their layer Z
    // offsets affect transverse inertia but do not affect inertia about world Z.
    const expected = fixture[index].rotor.parts.reduce(
      (sum, part) => sum + planarPartMassProperties(part).inertiaKgMm2,
      0,
    );
    assert.ok(Math.abs(actual - expected) < 1e-10);
    assert.ok(actual > planarPartMassProperties(fixture[index].gear).inertiaKgMm2);
    assert.deepEqual(
      result.partIds[index],
      fixture[index].rotor.parts.map((part) => part.id),
    );
  });
  assert.equal(result.maximumAcceptedOverlapDepthMm, 0);
  assert.equal(JSON.stringify(fixture), before, 'physical poses must not change board manufacturing data');
  if (result.status === 'passed') {
    assert.equal(result.certifiedTrajectorySegments, result.steps);
  } else {
    assert.equal(result.trajectoryCertification, 'incomplete');
  }
});

test('rotor member references and nonparallel board planes cannot silently drop manufactured mass', () => {
  const fixture = gearContactFixture();
  const base = {
    motor: {
      rotorId: 'A',
      targetAngularVelocityRadPerSec: 2 * Math.PI,
      velocityGainPerSec: 40,
      torqueLimitNmm: 2,
    },
    durationSec: 0.01,
  };
  const a = fixture[0].rotor.parts;
  const b = fixture[1].rotor.parts;
  assert.throws(
    () =>
      runPlanarContactProbe({
        ...base,
        rotors: [
          { id: 'A', axisWorldMm: [0, 70], parts: a },
          { id: 'B', axisWorldMm: [60, 70], parts: [...b, a[0]] },
        ],
      }),
    /exactly one rotor/,
  );
  const tilted: Part = { ...a[0], rotation: [10, 0, 0] };
  assert.throws(
    () =>
      runPlanarContactProbe({
        ...base,
        rotors: [
          { id: 'A', axisWorldMm: [0, 70], parts: [tilted, ...a.slice(1)] },
          { id: 'B', axisWorldMm: [60, 70], parts: b },
        ],
      }),
    /parallel to XY/,
  );
});

for (const direction of [1, -1]) {
  test(`32 real boards transfer ${direction > 0 ? 'forward' : 'reverse'} input through a full output revolution with every interval certified`, (t) => {
    const result = runPlanarBoardProbe(2.2, direction * 60);
    const physical = result.physical;
    assert.equal(physical.status, 'passed', JSON.stringify(physical.problem));
    assert.equal(physical.simulatedSeconds, 2.2);
    assert.equal(physical.trajectoryCertification, 'complete');
    assert.equal(physical.certifiedTrajectorySegments, physical.steps);
    assert.equal(result.actualBoardCount, 32);
    assert.equal(result.rotatingBoardCount, 26);
    assert.equal(result.frameEnvelope.status, 'passed');
    assert.equal(result.frameEnvelope.checkedPairs, 156);
    assert.ok(result.frameEnvelope.pairs.every((pair) => pair.guaranteedGapMm! > 0));
    assert.ok(
      direction * physical.angleDeltaRad[0] > 4 * Math.PI,
      'input must complete at least two revolutions',
    );
    assert.ok(
      -direction * physical.angleDeltaRad[1] > 2 * Math.PI,
      'output must complete one real revolution, not merely one tooth contact',
    );
    assert.ok(Math.abs(result.independentExpectation.actualRatio! + 0.5) < 0.001);
    assert.ok(Math.abs(physical.angularVelocityRadPerSec[0] - direction * 2 * Math.PI) < 0.05);
    assert.ok(Math.abs(physical.angularVelocityRadPerSec[1] + direction * Math.PI) < 0.05);
    assert.equal(physical.maximumAcceptedOverlapDepthMm, 0);
    assert.equal(result.maximumSampledMaterialPenetrationMm, 0);
    assert.ok(result.independentlySampledStates >= 40);
    assert.ok(physical.maximumCorrectionMm < 0.003);
    assert.ok(physical.projectionEnergyAddedKgMm2PerSec2 < 0.001 * physical.motorWorkKgMm2PerSec2);
    t.diagnostic(
      JSON.stringify({
        direction,
        seconds: physical.simulatedSeconds,
        steps: physical.steps,
        angles: physical.angleDeltaRad,
        velocity: physical.angularVelocityRadPerSec,
        correctionMm: physical.maximumCorrectionMm,
        intervals: physical.certifiedTrajectorySegments,
        independentSamples: result.independentlySampledStates,
        penetrationMm: result.maximumSampledMaterialPenetrationMm,
      }),
    );
  });
}

test('full-turn frame proof uses actual holes and rejects an obstruction that sparse poses could overlook', () => {
  const setup = gearContactFixture();
  const rotors = setup.map((item) => ({
    id: item.prefix,
    axisWorldMm: [item.center[0], item.center[1]] as [number, number],
    parts: item.rotor.parts,
  }));
  const frames = setup.flatMap((item) => item.frame.parts);
  const clear = inspectFixedAxisFrameEnvelopes(rotors, frames);
  assert.equal(clear.status, 'passed');
  assert.equal(clear.checkedPairs, 156);
  assert.ok(clear.pairs.some((pair) => pair.proof === 'inside-real-hole'));
  assert.ok(clear.pairs.some((pair) => pair.proof === 'outside-frame-xy-envelope'));
  const filled = frames.map((part) =>
    part.id === setup[0].frame.supportPartIds[0] ? { ...part, holes: [] } : part,
  );
  const noHole = inspectFixedAxisFrameEnvelopes(rotors, filled);
  assert.equal(noHole.status, 'incomplete');
  assert.ok(
    noHole.pairs.some(
      (pair) => pair.framePartId === setup[0].frame.supportPartIds[0] && pair.proof === 'unresolved',
    ),
  );
  const peg: Part = {
    ...setup[0].gear,
    id: 'fixed-obstruction',
    outline: [
      [-0.01, -0.01],
      [0.01, -0.01],
      [0.01, 0.01],
      [-0.01, 0.01],
    ],
    holes: [],
    position: [21, 70, 19.5],
    rotation: [0, 0, 0],
  };
  assert.equal(
    inspectFixedAxisFrameEnvelopes([rotors[0]], [peg]).status,
    'incomplete',
    'an unresolved full-turn obstacle cannot get a green certificate',
  );
});
