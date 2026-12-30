import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { constrainedNormalSubspaceForce } from '../src/mechanics/floating-normal-subspace-force';
import type { FloatingMassSystem, FloatingContactConstraint } from '../src/mechanics/floating-base-physics';
import { preciseSumProducts } from '../src/mechanics/floating-precise-sums';
const dot = (a: readonly number[], b: readonly number[]) =>
  preciseSumProducts(a.map((value, i) => [value, b[i]]));
function abstractCase() {
  // Four algebraic coordinates deliberately disprove any six-base-column
  // assumption. This raw operator fixture claims no manufacturable source.
  const system: FloatingMassSystem = {
    matrix: [
      [2, 0, 0, 0.4],
      [0, 2, 0, 0],
      [0, 0, 2, 0],
      [0.4, 0, 0, 1],
    ],
    gravityForce: [0, -20, 0, 0],
    biasForce: [0, 0, 0, 0],
    coordinateCount: 0,
    kineticEnergyKgMm2PerSec2: 9,
    linearMomentumKgMmPerSec: [6, 0, 0],
    angularMomentumAboutBaseKgMm2PerSec: [0, 0, 0],
    bodyPartIds: [['algebra-ground-body', 'algebra-stop-body']],
  };
  const contacts: FloatingContactConstraint[] = [
    {
      id: 'surface-ground',
      kind: 'ground',
      sourcePartIds: ['algebra-ground-body'],
      frictionCoefficient: 0.6,
      normalJacobian: [0, 1, 0, 0],
      tangentJacobianPair: [
        [1, 0, 0, 0],
        [0, 0, 1, 0],
      ],
    },
    {
      id: 'surface-stop',
      kind: 'internal',
      sourcePartIds: ['algebra-stop-body'],
      frictionCoefficient: 0,
      normalJacobian: [0, 0, 0, -1],
    },
  ];
  return { system, contacts, velocity: [3, 0, 0, 0], motor: [0, 0, 0, 5], duration: 0.01 };
}
test('arbitrary-column real-normal subspace keeps ground sliding and reconstructs both true reactions', () => {
  const p = abstractCase();
  const diagnostic: { reason?: string; details?: unknown } = {};
  const r = constrainedNormalSubspaceForce(
    p.system,
    p.velocity,
    p.motor,
    p.contacts,
    p.duration,
    diagnostic,
  )!;
  assert.equal(r?.status, 'passed', JSON.stringify(diagnostic));
  assert.equal(r.activeNormalRank, 1);
  assert.equal(r.reducedCoordinateCount, 3);
  assert.equal(r.velocity[3], 0);
  assert.ok(Math.abs(r.velocity[0] - 2.94) < 1e-12);
  assert.ok(r.velocity[0] > 0);
  assert.ok(r.contacts.every((c) => c.valid));
  const ground = r.contacts.find((c) => c.kind === 'ground')!;
  const stop = r.contacts.find((c) => c.kind === 'internal')!;
  assert.ok(Math.abs(ground.impulseKgMmPerSec[0] - 0.2) < 1e-12);
  assert.ok(Math.abs(ground.impulseKgMmPerSec[1] + 0.12) < 1e-12);
  assert.ok(Math.abs(stop.impulseKgMmPerSec[0] - 0.074) < 1e-12);
  assert.ok(Math.abs(r.contactWorkKgMm2PerSec2 + 0.3564) < 1e-12);
  assert.ok(Math.abs(r.generalizedContactWorkKgMm2PerSec2 - r.contactWorkKgMm2PerSec2) < 1e-14);
  assert.ok(
    r.velocityReconstructionResidual.every((v, i) => Math.abs(v) <= r.velocityReconstructionRoundoffBound[i]),
  );
});
test('unit scaling and coordinate permutation do not choose a different physical support', () => {
  const p = abstractCase();
  const baseline = constrainedNormalSubspaceForce(p.system, p.velocity, p.motor, p.contacts, p.duration)!;
  const order = [3, 1, 0, 2];
  const units = [1000, 0.001, 1, 10];
  const transform = (v: readonly number[]) => order.map((old, i) => v[old] * units[i]);
  const system = {
    ...p.system,
    matrix: order.map((old, i) => order.map((old2, j) => p.system.matrix[old][old2] * units[i] * units[j])),
    gravityForce: transform(p.system.gravityForce),
    biasForce: transform(p.system.biasForce),
  };
  const contacts = p.contacts.map((c) => ({
    ...c,
    normalJacobian: transform(c.normalJacobian),
    ...(c.tangentJacobianPair
      ? { tangentJacobianPair: c.tangentJacobianPair.map(transform) as [number[], number[]] }
      : {}),
  }));
  const diagnostic: { reason?: string; details?: unknown } = {};
  const changed = constrainedNormalSubspaceForce(
    system,
    order.map((old, i) => p.velocity[old] / units[i]),
    transform(p.motor),
    contacts,
    p.duration,
    diagnostic,
  )!;
  assert.equal(changed?.status, 'passed', JSON.stringify(diagnostic));
  order.forEach((old, i) =>
    assert.ok(Math.abs(changed.velocity[i] * units[i] - baseline.velocity[old]) < 1e-11),
  );
  assert.equal(changed.velocity[0], 0);
  assert.ok(Math.abs(changed.contactWorkKgMm2PerSec2 - baseline.contactWorkKgMm2PerSec2) < 1e-11);
});
test('a coupled material normal constrains relative velocity while both coordinates remain free to move', () => {
  const p = abstractCase();
  p.system.matrix = [
    [2, 0, 0, 0],
    [0, 2, 0, 0],
    [0, 0, 2, 0],
    [0, 0, 0, 1],
  ];
  p.contacts[1].normalJacobian = [0, 0, 1, -1];
  const diagnostic: { reason?: string; details?: unknown } = {};
  const r = constrainedNormalSubspaceForce(
    p.system,
    p.velocity,
    p.motor,
    p.contacts,
    p.duration,
    diagnostic,
  )!;
  assert.equal(r?.status, 'passed', JSON.stringify(diagnostic));
  assert.ok(r.velocity[2] > 0);
  assert.equal(r.velocity[2], r.velocity[3]);
  assert.ok(r.velocity[0] > 2.9);
  assert.ok(r.contacts.find((c) => c.kind === 'internal')!.impulseKgMmPerSec[0] > 0);
  assert.equal(r.contacts.find((c) => c.kind === 'internal')!.actualContactVelocityMmPerSec[0], 0);
});
test('tension releases and a new impact or opening normal cannot masquerade as continuing force', () => {
  const p = abstractCase();
  const diagnostic: { reason?: string; details?: unknown } = {};
  assert.equal(
    constrainedNormalSubspaceForce(p.system, p.velocity, [0, 0, 0, -5], p.contacts, p.duration, diagnostic),
    undefined,
  );
  assert.equal(diagnostic.reason, 'all-internal-normals-released');
  for (const qv of [-0.1, 0.1]) {
    assert.equal(
      constrainedNormalSubspaceForce(p.system, [3, 0, 0, qv], p.motor, p.contacts, p.duration, diagnostic),
      undefined,
    );
    assert.equal(diagnostic.reason, 'not-a-continuing-normal');
  }
  assert.equal(
    constrainedNormalSubspaceForce(
      p.system,
      p.velocity,
      p.motor,
      p.contacts.filter((c) => c.kind === 'ground'),
      p.duration,
      diagnostic,
    ),
    undefined,
  );
  assert.equal(diagnostic.reason, 'no-frictionless-internal-subspace');
});
test('actual frozen 30-board stop matrix permits ground slip, releases the tooth and exactly satisfies its compressed stop', async () => {
  const fixture = JSON.parse(await readFile('test/fixtures/rack-sliding-stop-force.json', 'utf8'));
  const p = fixture.input as {
    system: FloatingMassSystem;
    velocity: number[];
    motorForce: number[];
    contacts: FloatingContactConstraint[];
    durationSec: number;
  };
  assert.equal(fixture.sourcePartIds.length, 30);
  const opening = p.contacts.filter((c) => dot(c.normalJacobian, p.velocity) > 1e-9);
  const continuing = p.contacts.filter((c) => !opening.includes(c));
  const diagnostic: { reason?: string; details?: unknown } = {};
  assert.equal(opening.length, 2);
  assert.equal(
    constrainedNormalSubspaceForce(p.system, p.velocity, p.motorForce, p.contacts, p.durationSec, diagnostic),
    undefined,
    'All candidate geometry cannot be called a continuous-force contact set',
  );
  const r = constrainedNormalSubspaceForce(
    p.system,
    p.velocity,
    p.motorForce,
    continuing,
    p.durationSec,
    diagnostic,
  )!;
  assert.equal(r?.status, 'passed', JSON.stringify(diagnostic));
  assert.equal(r.velocity[7], 0);
  assert.ok(r.velocity[0] > 3);
  assert.ok(r.velocity[6] < 0, 'The input is free to reverse when its tooth separates');
  assert.ok(r.releasedContactIds.some((id) => id.startsWith('tooth:')));
  assert.ok(r.contacts.find((c) => c.id.startsWith('stop:'))!.impulseKgMmPerSec[0] > 0);
  assert.ok(r.contacts.every((c) => c.valid));
  assert.ok(Math.abs(r.completeEnergyLedgerResidualKgMm2PerSec2) < 1e-12);
  assert.ok(
    r.velocityReconstructionResidual.every((v, i) => Math.abs(v) <= r.velocityReconstructionRoundoffBound[i]),
  );
  assert.ok(
    opening.some((c) => dot(c.normalJacobian, r.velocity) < 0),
    'A later actual ground recontact still requires its own event; this operator cannot certify that trajectory',
  );
});
