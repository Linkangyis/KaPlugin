import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { constrainedBoardContactForce } from '../src/mechanics/floating-contact-force';
import type { FloatingMassSystem, FloatingContactConstraint } from '../src/mechanics/floating-base-physics';
import { assembleBoardCoordinateMass } from '../src/mechanics/board-motion-chain';
const dot = (a: readonly number[], b: readonly number[]) =>
  a.reduce((sum, value, i) => sum + value * b[i], 0);

for (const name of ['positive', 'negative', 'free-roller']) {
  test(
    'actual cam ' + name + ' uses real combined ground/stop/surface force rows without clamping a coordinate',
    async () => {
      const fixture = JSON.parse(await readFile('test/fixtures/cam-' + name + '-force.json', 'utf8'));
      const input = fixture.operator;
      const before = JSON.stringify(input);
      const diagnostic: { reason?: string; details?: unknown } = {};
      const result = constrainedBoardContactForce(
        input.system,
        input.velocity,
        input.force,
        input.contacts,
        input.durationSec,
        diagnostic,
      );
      assert.ok(result, JSON.stringify(diagnostic));
      assert.equal(result.status, 'passed');
      assert.equal(result.velocity.length, 9);
      assert.equal(JSON.stringify(input), before);
      assert.ok(result.contacts.every((contact) => contact.valid && contact.impulseKgMmPerSec[0] >= 0));
      assert.ok(result.velocity[7] >= 0, 'the actual lower stop blocks downward lift, not an x clamp');
      const h = input.durationSec;
      const mid = input.velocity.map((v: number, i: number) => (v + result.velocity[i]) / 2);
      const delta = result.velocity.map((v, i) => v - input.velocity[i]);
      const kineticChange = dot(
        delta,
        input.system.matrix.map((row: number[]) => dot(row, mid)),
      );
      const work =
        h * dot(input.force, mid) +
        h * dot(input.system.gravityForce, mid) -
        h * dot(input.system.biasForce, mid) +
        dot(result.generalizedImpulseKgMm, mid);
      assert.ok(
        Math.abs(kineticChange - work) <=
          Math.max(Math.abs(kineticChange), Math.abs(work), Number.MIN_VALUE) * 1e-9,
      );
      if ('momentumResidual' in result) {
        assert.ok(result.momentumResidual.every(Number.isFinite));
      }
      assert.ok(
        result.velocityReconstructionResidual.every(
          (r, i) => Math.abs(r) <= result.velocityReconstructionRoundoffBound[i],
        ),
      );
      if (name === 'positive') {
        assert.ok(result.velocity[6] > 0);
      }
      if (name === 'negative') {
        assert.ok(result.velocity[6] < 0);
      }
      if (name === 'free-roller') {
        assert.ok(Math.abs(result.velocity[8]) > 0.5, 'independent roller spin must survive actual support');
      }
    },
  );
}

test('one-way internal contact releases under separating force and retains free coordinates down to physical tiny forcing', () => {
  const system = {
    matrix: [
      [2, 0.1, 0],
      [0.1, 3, 0],
      [0, 0, 5],
    ],
    gravityForce: [-2, 0, 0],
    biasForce: [0, 0, 0],
  } as FloatingMassSystem;
  const contact: FloatingContactConstraint = {
    id: 'real-stop',
    sourcePartIds: ['a', 'b'],
    kind: 'internal',
    frictionCoefficient: 0,
    normalJacobian: [1, 0, 0],
  };
  const supported = constrainedBoardContactForce(system, [0, 0, 0], [0, 0, 1e-28], [contact], 0.25)!;
  assert.equal(supported.status, 'passed');
  assert.equal(supported.velocity[0], 0);
  assert.ok(supported.velocity[2] > 0);
  assert.ok(Math.abs(supported.velocity[2] - 5e-30) < 1e-44);
  assert.ok(supported.contacts[0].impulseKgMmPerSec[0] > 0);
  assert.equal(
    constrainedBoardContactForce(system, [0, 0, 0], [4, 0, 0], [contact], 0.25),
    undefined,
    'no tensile source reaction may hold the body down',
  );
  assert.equal(
    constrainedBoardContactForce(system, [-1, 0, 0], [0, 0, 0], [contact], 0.25),
    undefined,
    'force operator cannot conceal a real impact',
  );
});

test('actual contact force is invariant under coordinate reorder and millimetre/metre rescaling', async () => {
  const input = JSON.parse(await readFile('test/fixtures/cam-negative-force.json', 'utf8')).operator;
  const original = constrainedBoardContactForce(
    input.system,
    input.velocity,
    input.force,
    input.contacts,
    input.durationSec,
  )!;
  assert.ok(original);
  const order = [7, 8, 6, 0, 2, 1, 5, 3, 4];
  const units = [1000, 1, 1, 1000, 1000, 1000, 1, 1, 1];
  const vector = (v: number[]) => order.map((i, j) => v[i] * units[j]);
  const system = {
    ...input.system,
    matrix: order.map((i, a) => order.map((j, b) => input.system.matrix[i][j] * units[a] * units[b])),
    gravityForce: vector(input.system.gravityForce),
    biasForce: vector(input.system.biasForce),
  };
  const contacts = input.contacts.map((contact: FloatingContactConstraint) => ({
    ...contact,
    normalJacobian: vector(contact.normalJacobian),
    tangentJacobianPair: contact.tangentJacobianPair?.map(vector),
  }));
  const result = constrainedBoardContactForce(
    system,
    order.map((i, j) => input.velocity[i] / units[j]),
    vector(input.force),
    contacts,
    input.durationSec,
  )!;
  assert.ok(result);
  order.forEach((i, j) =>
    assert.ok(
      Math.abs(result.velocity[j] * units[j] - original.velocity[i]) <=
        1e-11 * Math.max(Math.abs(original.velocity[i]), Math.abs(result.velocity[j] * units[j]), 1e-30),
      'independent physical coordinate ' + i,
    ),
  );
});

test('actual71 eleven-coordinate grounded forces retain original forward reconstruction bounds after accurate residual solves', async () => {
  const fixture = JSON.parse(await readFile('test/fixtures/planetary-static-force.json', 'utf8'));
  for (const system of [
    fixture.system,
    assembleBoardCoordinateMass(fixture.bodies, [0, 0, 0, 1], fixture.velocity),
  ]) {
    for (const entry of fixture.operatorCases) {
      const diagnostic: { reason?: string; details?: unknown } = {};
      const result = constrainedBoardContactForce(
        system,
        fixture.velocity,
        entry.force,
        fixture.contacts,
        fixture.durationSec,
        diagnostic,
      );
      assert.ok(result, JSON.stringify(diagnostic));
      assert.equal(result.velocity.length, 11);
      assert.ok(result.contacts.every((contact) => contact.valid));
      assert.ok(
        result.velocityReconstructionResidual.every(
          (value, i) => Math.abs(value) <= result.velocityReconstructionRoundoffBound[i],
        ),
      );
      if (entry.force[6]) {
        assert.equal(Math.sign(result.velocity[6]), Math.sign(entry.force[6]));
      }
      assert.ok(
        result.velocity.slice(7).some((value) => value !== 0),
        'independent tiny carrier/planet forcing must not be zeroed',
      );
      if ('momentumResidual' in result) {
        assert.ok(result.momentumResidual.every(Number.isFinite));
      }
    }
  }
});

test('shared continuous-force entry handles the actual sliding rack stop without a local special-case route', async () => {
  const fixture = JSON.parse(await readFile('test/fixtures/rack-sliding-stop-force.json', 'utf8'));
  const p = fixture.input;
  const continuing = p.contacts.filter(
    (contact: FloatingContactConstraint) => Math.abs(dot(contact.normalJacobian, p.velocity)) <= 1e-9,
  );
  const diagnostic: { reason?: string; details?: unknown } = {};
  const result = constrainedBoardContactForce(
    p.system,
    p.velocity,
    p.motorForce,
    continuing,
    p.durationSec,
    diagnostic,
  );
  assert.ok(result, JSON.stringify(diagnostic));
  assert.equal(result.status, 'passed');
  assert.equal(result.velocity[7], 0);
  assert.ok(result.velocity[0] > 3);
  assert.ok(result.velocity[6] < 0);
  assert.ok(result.contacts.every((contact) => contact.valid));
  assert.ok('activeNormalRank' in result);
  assert.equal(diagnostic.reason, undefined);
});

test('actual sliding rack can settle on its feasible redundant ground rows without a false extra rank', async () => {
  const p = JSON.parse(await readFile('test/fixtures/rack-settling-force.json', 'utf8'));
  const diagnostic: { reason?: string; details?: unknown } = {};
  const result = constrainedBoardContactForce(
    p.system,
    p.velocity,
    p.motorForce,
    p.contacts,
    p.durationSec,
    diagnostic,
  );
  assert.ok(result, JSON.stringify(diagnostic));
  assert.equal(result.status, 'passed');
  assert.ok(result.groundStickingBlocks > 0);
  for (const contact of result.contacts) {
    assert.equal(contact.valid, true);
    if (contact.kind === 'ground') {
      assert.ok(contact.actualContactVelocityMmPerSec.every((value) => Math.abs(value) <= 1e-9));
      assert.ok(contact.impulseKgMmPerSec[0] > 0);
      assert.ok(
        Math.hypot(...contact.impulseKgMmPerSec.slice(1)) <=
          contact.frictionCoefficient * contact.impulseKgMmPerSec[0],
      );
    }
  }
  assert.ok(
    result.velocityReconstructionResidual.every(
      (value, i) => Math.abs(value) <= result.velocityReconstructionRoundoffBound[i],
    ),
  );
  assert.ok(Math.abs(result.completeEnergyLedgerResidualKgMm2PerSec2) < 1e-12);
  const insufficient = p.contacts.map((contact: FloatingContactConstraint) => ({
    ...contact,
    frictionCoefficient: contact.kind === 'ground' ? 1e-6 : 0,
  }));
  const sliding = constrainedBoardContactForce(
    p.system,
    p.velocity,
    p.motorForce,
    insufficient,
    p.durationSec,
  );
  if (sliding) {
    assert.ok(sliding.contacts.every((contact) => contact.valid));
    assert.ok(
      sliding.contacts.some(
        (contact) =>
          contact.kind === 'ground' && Math.hypot(...contact.actualContactVelocityMmPerSec.slice(1)) > 1e-6,
      ),
      'insufficient real friction must not freeze the sliding machine',
    );
  }
});
