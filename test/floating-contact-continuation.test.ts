import test from 'node:test';
import assert from 'node:assert/strict';
import fixture from './fixtures/inner-actual-contact-continuation.json';
import slidingFixture from './fixtures/inner-actual-sliding-contact.json';
import {
  evaluateFloatingContactContinuation,
  type FloatingContactContinuationInput,
} from '../src/mechanics/floating-contact-continuation';
import { constrainedFloatingKick, type FloatingMassSystem } from '../src/mechanics/floating-base-physics';

// Read-only captured real 35-board internal-gear interval, AA34 step 11, dt
// .0005. This is a geometry/operator fixture, not whole-product acceptance.
const actual = () => structuredClone(fixture) as FloatingContactContinuationInput;

test('actual sliding vertex stays on the real finite face even when the two old particles separate tangentially', () => {
  const input = structuredClone(slidingFixture) as FloatingContactContinuationInput;
  const decision = evaluateFloatingContactContinuation(input);
  assert.equal(decision.status, 'continued', JSON.stringify(decision));
  if (decision.status !== 'continued') {
    return;
  }
  assert.ok(
    decision.particleGapUpperBound > 0.003003,
    'the old two-particle certificate is actually insufficient',
  );
  assert.equal(decision.intervalB?.key, '1:555');
  assert.ok(decision.intervalB!.normalLowerBound >= 0 && decision.intervalB!.normalUpperBound <= 0.003003);
  assert.ok(
    decision.intervalB!.tangentLowerBound > 0 &&
      decision.intervalB!.tangentUpperBound < decision.intervalB!.length,
  );
});

test('a rotating material point cannot leave the skin mid-interval or borrow the infinite extension of a finite face', () => {
  // Geometry-lemma counterexample only: both endpoint gaps fit the original
  // skin, but the intervening circular arc rises out of it. No force/trajectory
  // acceptance is inferred from these synthetic boundary witnesses.
  const start = [-Math.sin(0.04), Math.cos(0.04) - 0.9965] as [number, number];
  const turn = (p: [number, number]): [number, number] => {
    const x = p[0];
    const y = p[1] + 0.9965;
    return [x * Math.cos(-0.08) - y * Math.sin(-0.08), x * Math.sin(-0.08) + y * Math.cos(-0.08) - 0.9965];
  };
  const end = turn(start);
  const edgeA = { key: 'real-horizontal', a: [-1, 0] as [number, number], b: [1, 0] as [number, number] };
  const edgeB = { key: 'real-rotating', a: start, b: [start[0], start[1] + 0.1] as [number, number] };
  const input: FloatingContactContinuationInput = {
    previous: {
      partA: 'face',
      partB: 'rotating-board',
      a: 0,
      b: 1,
      gap: start[1],
      pa: [start[0], 0],
      pb: start,
      normal: [0, 1],
      edgesA: [edgeA],
      edgesB: [edgeB],
    },
    current: {
      partA: 'face',
      partB: 'rotating-board',
      a: 0,
      b: 1,
      gap: end[1],
      pa: [end[0], 0],
      pb: end,
      normal: [0, 1],
      edgesA: [structuredClone(edgeA)],
      edgesB: [{ ...edgeB, a: turn(edgeB.a), b: turn(edgeB.b) }],
    },
    axisA: [0, 0],
    axisB: [0, -0.9965],
    deltaA: 0,
    deltaB: -0.08,
    previousImpulse: 1,
    impulseRoundoff: 1e-14,
    previousNormalVelocity: 0,
    currentNormalVelocity: 0,
    freeNormalVelocity: -1,
  };
  assert.ok(start[1] < 0.003003 && end[1] < 0.003003 && 1 - 0.9965 > 0.003003);
  assert.equal(
    evaluateFloatingContactContinuation(input).status,
    'rejected',
    'whole interval, not endpoint-only admission',
  );

  const sliding = structuredClone(slidingFixture) as FloatingContactContinuationInput;
  // Keep both true transported endpoints, but shorten the physical face to
  // 1% of its previous length. A continued infinite line is not material.
  for (const witness of [sliding.previous, sliding.current]) {
    for (const edge of witness.edgesB) {
      edge.b = [edge.a[0] + 0.01 * (edge.b[0] - edge.a[0]), edge.a[1] + 0.01 * (edge.b[1] - edge.a[1])];
    }
  }
  const finiteFace = evaluateFloatingContactContinuation(sliding);
  assert.equal(finiteFace.status, 'rejected');
  if (finiteFace.status === 'rejected') {
    assert.match(finiteFace.reason, /finite-face interval/);
  }
});

test('actual transported inner polygon face continues under compressive force without widening the original velocity/skin tolerances', () => {
  const input = actual();
  const decision = evaluateFloatingContactContinuation(input);
  assert.equal(decision.status, 'continued', JSON.stringify(decision));
  if (decision.status !== 'continued') {
    return;
  }
  assert.equal(decision.faceB?.key, '1:555');
  assert.ok(decision.gapUpperBound < 0.003003);
  assert.ok(
    decision.currentNormalVelocity > 1e-9,
    'rotating normal genuinely crossed the unchanged ordinary tangent threshold',
  );
  assert.ok(decision.faceB!.normalResidual < decision.normalRoundoff);
  assert.deepEqual(input, actual(), 'the mathematical decision must not mutate captured source');
});

test('new impact, opening, loss of load, new feature, false edge identity and unresolved geometry never gain continuity', () => {
  const cases: [string, (input: FloatingContactContinuationInput) => void][] = [
    [
      'first impact without previous reaction',
      (input) => {
        input.previousImpulse = 0;
      },
    ],
    [
      'reaction is only numerical roundoff',
      (input) => {
        input.previousImpulse = input.impulseRoundoff;
      },
    ],
    [
      'real separating drift',
      (input) => {
        input.previousNormalVelocity = 0.5;
      },
    ],
    [
      'real incoming impact',
      (input) => {
        input.previousNormalVelocity = -0.5;
      },
    ],
    [
      'force unloads the contact',
      (input) => {
        input.freeNormalVelocity = 0.5;
      },
    ],
    [
      'unchanged skin admission exceeded',
      (input) => {
        input.current.gap = 0.00300300001;
      },
    ],
    [
      'other physical polygon edge',
      (input) => {
        input.current.edgesA.forEach((edge) => {
          edge.key += '-other';
        });
      },
    ],
    [
      'same index but different actual material',
      (input) => {
        input.current.edgesB.forEach((edge) => {
          edge.a[0] += 0.001;
        });
      },
    ],
    [
      'different material board',
      (input) => {
        input.current.partB += '-other';
      },
    ],
    [
      'flipped real normal',
      (input) => {
        input.current.normal = input.current.normal.map((value) => -value) as [number, number];
      },
    ],
    [
      'unnormalized normal',
      (input) => {
        input.current.normal = [0, 0];
      },
    ],
    [
      'nonfinite edge',
      (input) => {
        input.current.edgesB[0].a[0] = NaN;
      },
    ],
    [
      'sweep cannot be certified',
      (input) => {
        input.deltaA = Math.PI;
      },
    ],
    [
      'zero gap cannot resolve normal at component roundoff',
      (input) => {
        input.current.gap = 0;
      },
    ],
  ];
  for (const [name, change] of cases) {
    const input = actual();
    change(input);
    assert.equal(evaluateFloatingContactContinuation(input).status, 'rejected', name);
  }
});

test('a geometry result or forged object cannot authorize a force-kick continuation', () => {
  const system: FloatingMassSystem = {
    matrix: [
      [1, 0],
      [0, 1],
    ],
    biasForce: [0, 0],
    gravityForce: [0, 0],
    kineticEnergyKgMm2PerSec2: 1,
    linearMomentumKgMmPerSec: [0, 0, 0],
    angularMomentumAboutBaseKgMm2PerSec: [0, 0, 0],
    coordinateCount: 0,
    bodyPartIds: [['abstract-A'], ['abstract-B']],
  };
  const contacts = [
    {
      id: 'operator-only',
      sourcePartIds: ['abstract-A', 'abstract-B'],
      kind: 'internal' as const,
      frictionCoefficient: 0,
      normalJacobian: [-1, 1],
    },
  ];
  for (const forged of [{}, evaluateFloatingContactContinuation(actual()), { selected: new Set(contacts) }]) {
    assert.throws(
      () => constrainedFloatingKick(system, [1, 1], [1, 0], contacts, 0.5, forged),
      /internally certified/,
    );
  }
  const impact = constrainedFloatingKick(system, [1, 0], [0, 0], contacts, 0.5);
  assert.equal(impact.status, 'passed');
  assert.ok(impact.contactWorkKgMm2PerSec2 < 0, 'ordinary first impact remains dissipative');
  const opening = constrainedFloatingKick(system, [0, 1], [0, 1], contacts, 0.5);
  assert.equal(opening.status, 'passed');
  assert.deepEqual(opening.velocity, [0, 1.5]);
  assert.equal(opening.contactWorkKgMm2PerSec2, 0);
  assert.equal(opening.contacts.length, 0);
});
