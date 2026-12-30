import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../src/core/defaults';
import { localToWorld } from '../src/core/geometry';
import type { Vec3 } from '../src/core/types';
import { generateBearingFrame, generateLaminatedShaft } from '../src/mechanics/board-components';
import {
  assembleFloatingMass,
  constrainedFloatingKick,
  projectFloatingStickingPosition,
  solveFloatingMass,
  solveFloatingPositionConstraints,
  spatialBoardMass,
  type FloatingBodyKinematics,
} from '../src/mechanics/floating-base-physics';

// Independent test-only frozen-geometry oracle. This is not a production
// contact operator: feasibility still requires every real contact's compression
// and friction cone, plus the nonlinear geometry/trajectory/energy checks.
const dot = (a: readonly number[], b: readonly number[]) =>
  a.reduce((sum, value, i) => sum + value * b[i], 0);
const zero = (): Vec3 => [0, 0, 0];
function boardFixture(narrow = false) {
  const project = createProject('RATTLE actual-board audit');
  const context = {
    prefix: 'audit-frame',
    materialId: project.materials[0].id,
    stockId: null,
    thicknessMm: 3,
    center: [0, 30, 0] as Vec3,
  };
  const frame = generateBearingFrame(context, {
    shaftDiameterMm: 12,
    radialClearanceMm: 0.2,
    shaftLengthMm: 30,
    axialClearanceMm: 0.2,
    supportWidthMm: narrow ? 24 : 40,
    supportHeightMm: 54,
    baseWidthMm: narrow ? 24 : 80,
    baseDepthMm: 70,
  });
  const rotor = generateLaminatedShaft(
    { ...context, prefix: 'audit-rotor' },
    { diameterMm: 12, layerCount: 10, collarDiameterMm: 20 },
  );
  const frameMass = spatialBoardMass(frame.parts);
  const rotorMass = spatialBoardMass(rotor.parts);
  const origin = frameMass.centerMm;
  const body = (
    id: string,
    mass: ReturnType<typeof spatialBoardMass>,
    spinning: boolean,
  ): FloatingBodyKinematics => ({
    id,
    partIds: mass.partIds,
    massKg: mass.massKg,
    centerFrameMm: mass.centerMm.map((value, i) => value - origin[i]) as Vec3,
    inertiaAtCenterFrameKgMm2: mass.inertiaAtCenterKgMm2,
    linearJacobianFrameMmPerRad: [zero()],
    linearJacobianDerivativeFrameMmPerRad2: [[zero()]],
    angularJacobianFramePerRad: [spinning ? [0, 0, 1] : zero()],
    angularJacobianDerivativeFramePerRad2: [[zero()]],
  });
  const system = assembleFloatingMass(
    [body('actual-frame', frameMass, false), body('actual-shaft', rotorMass, true)],
    [0, 0, 0, 1],
    Array<number>(7).fill(0),
  );
  const base = frame.parts.find((part) => part.id === frame.basePartId)!;
  const contacts = base.outline.map((point, i) => {
    const world = localToWorld(base, [point[0], point[1], -base.thickness / 2]);
    const r = world.map((value, j) => value - origin[j]);
    return {
      id: `real-ground-${i}`,
      sourcePartIds: [base.id],
      kind: 'ground' as const,
      frictionCoefficient: 0.3,
      normalJacobian: [0, 1, 0, -r[2], 0, r[0], 0],
      tangentJacobianPair: [
        [1, 0, 0, 0, r[2], -r[1], 0],
        [0, 0, 1, r[1], -r[0], 0, 0],
      ] as [number[], number[]],
    };
  });
  return { system, contacts };
}

function conditionalCorrection(matrix: number[][], rows: number[][], internalRow: number[], gapMm: number) {
  // Select a basis only from actual point rows, not a [base DOFs] mask.
  const inverseRows = rows.map((row) => solveFloatingMass(matrix, row));
  const basis: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    const diagonal = dot(rows[i], inverseRows[i]);
    const column = basis.map((j) => dot(rows[j], inverseRows[i]));
    const gram = basis.map((j) => basis.map((k) => dot(rows[j], inverseRows[k])));
    const residual = diagonal - (basis.length ? dot(column, solveFloatingMass(gram, column)) : 0);
    if (residual > diagonal * 1e-10) {
      basis.push(i);
    }
  }
  const gram = basis.map((j) => basis.map((k) => dot(rows[j], inverseRows[k])));
  const inverseInternal = solveFloatingMass(matrix, internalRow);
  const supportMultiplier = solveFloatingMass(
    gram,
    basis.map((j) => -dot(rows[j], inverseInternal)),
  );
  const direction = inverseInternal.map(
    (value, i) => value + basis.reduce((sum, j, k) => sum + inverseRows[j][i] * supportMultiplier[k], 0),
  );
  const effectiveInverseMass = dot(internalRow, direction);
  const internalMultiplier = -gapMm / effectiveInverseMass;
  assert.ok(effectiveInverseMass > 0);
  const delta = direction.map((value) => value * internalMultiplier);
  const impulse = internalRow.map(
    (value, i) =>
      value * internalMultiplier +
      basis.reduce((sum, j, k) => sum + rows[j][i] * supportMultiplier[k] * internalMultiplier, 0),
  );
  return { delta, impulse, internalMultiplier, rank: basis.length };
}

test('real point-conditioned mobility differs from unilateral gap projection without inventing a fixed base', () => {
  const { system, contacts } = boardFixture();
  const internal = [0, 0, 0, 0, 0, 0, 1];
  const unilateral = solveFloatingPositionConstraints(system.matrix, [
    { jacobian: internal, gapMm: -0.001, toleranceMm: 1e-10 },
    ...contacts.map((contact) => ({ jacobian: contact.normalJacobian, gapMm: 0, toleranceMm: 1e-10 })),
  ]);
  assert.equal(unilateral.status, 'passed');
  assert.ok(
    contacts.some((contact) => dot(contact.normalJacobian, unilateral.delta) > 1e-5),
    'legal unilateral repair opens an actual support point',
  );
  const rows = contacts.flatMap((contact) => [contact.normalJacobian, ...contact.tangentJacobianPair]);
  const conditional = conditionalCorrection(system.matrix, rows, internal, -0.001);
  assert.equal(conditional.rank, 6, 'rank derives from four actual three-direction foot rows');
  rows.forEach((row) => assert.ok(Math.abs(dot(row, conditional.delta)) < 1e-12));
  assert.ok(Math.abs(conditional.delta[6] - 0.001) < 1e-12);
  assert.ok(
    system.matrix[5][6] > 0,
    'actual board inertia coupling was retained, not replaced by a diagonal matrix',
  );
});

test('the same conditional calculation at one actual point retains free pivot rotation', () => {
  const { system, contacts } = boardFixture();
  const internal = [0, 0, 0, 0, 0, 0, 1];
  const rows = [contacts[0].normalJacobian, ...contacts[0].tangentJacobianPair];
  const conditional = conditionalCorrection(system.matrix, rows, internal, -0.001);
  assert.equal(conditional.rank, 3);
  rows.forEach((row) => assert.ok(Math.abs(dot(row, conditional.delta)) < 1e-12));
  assert.ok(
    Math.hypot(...conditional.delta.slice(3, 6)) > 1e-8,
    'a real point support cannot masquerade as six locked world coordinates',
  );
});

test('a position correction requires its consistent delta-over-h velocity and actual reaction impulse ledger', () => {
  const { system, contacts } = boardFixture();
  const h = 0.0005;
  const internal = [0, 0, 0, 0, 0, 0, 1];
  const conditional = conditionalCorrection(
    system.matrix,
    contacts.flatMap((contact) => [contact.normalJacobian, ...contact.tangentJacobianPair]),
    internal,
    -1e-7,
  );
  const deltaVelocity = conditional.delta.map((value) => value / h);
  const impulse = conditional.impulse.map((value) => value / h);
  const recovered = solveFloatingMass(system.matrix, impulse);
  recovered.forEach((value, i) => assert.ok(Math.abs(value - deltaVelocity[i]) < 1e-12));
  const oldVelocity = [0, 0, 0, 0, 0, 0, 0.2];
  const updated = oldVelocity.map((value, i) => value + deltaVelocity[i]);
  const kinetic = (v: number[]) =>
    0.5 *
    dot(
      v,
      system.matrix.map((row) => dot(row, v)),
    );
  const midpoint = oldVelocity.map((value, i) => 0.5 * (value + updated[i]));
  assert.ok(Math.abs(kinetic(updated) - kinetic(oldVelocity) - dot(impulse, midpoint)) < 1e-12);
  assert.ok(
    kinetic(updated) > kinetic(oldVelocity),
    'projection can add energy and must remain visible to the unchanged acceptance budget',
  );
  assert.ok(
    Math.hypot(...deltaVelocity) > 0,
    'leaving velocity unchanged discards a nonzero generalized reaction',
  );
});

test('actual ground force feasibility is necessary: a broad base supports modest reaction but a narrow footprint releases under excessive torque', () => {
  const broad = boardFixture();
  const modest = Array<number>(7).fill(0);
  modest[6] = 100;
  const supported = constrainedFloatingKick(
    broad.system,
    Array<number>(7).fill(0),
    modest,
    broad.contacts,
    0.0005,
  );
  assert.equal(supported.status, 'passed', supported.reason);
  assert.ok(supported.groundStickingBlocks > 0);
  assert.ok(supported.contacts.every((contact) => contact.valid && contact.impulseKgMmPerSec[0] >= 0));
  const narrow = boardFixture(true);
  const excessive = Array<number>(7).fill(0);
  excessive[5] = 100000;
  const tip = constrainedFloatingKick(
    narrow.system,
    Array<number>(7).fill(0),
    excessive,
    narrow.contacts,
    0.0005,
  );
  assert.equal(
    tip.groundStickingBlocks,
    0,
    'normal/tangent rank alone must not authorize a rigid-world constraint',
  );
  assert.ok(Math.hypot(...tip.velocity.slice(3, 6)) > 0.01);
  assert.ok(tip.contacts.some((contact) => contact.impulseKgMmPerSec[0] === 0));
});

test('implemented sticking correction reconstructs the independent actual-point generalized reaction and RATTLE velocity', () => {
  const { system, contacts } = boardFixture();
  const h = 0.0005;
  const velocity = Array<number>(7).fill(0);
  const internal = [0, 0, 0, 0, 0, 0, 1];
  const gap = -1e-7;
  const kick = constrainedFloatingKick(system, velocity, velocity, contacts, h / 2);
  assert.equal(kick.status, 'passed', kick.reason);
  const ground = contacts.map((contact, i) => ({
    contact,
    impulseKgMmPerSec: kick.contacts[i].impulseKgMmPerSec,
  }));
  const actual = projectFloatingStickingPosition(
    system.matrix,
    kick.velocity,
    ground,
    [{ jacobian: internal, gapMm: gap, toleranceMm: 1e-12 }],
    h,
  );
  assert.ok(actual, 'a small repair with actual compressive support has a feasible candidate');
  const oracle = conditionalCorrection(
    system.matrix,
    contacts.flatMap((contact) => [contact.normalJacobian, ...contact.tangentJacobianPair]),
    internal,
    gap,
  );
  assert.equal(actual.rank, oracle.rank);
  actual.delta.forEach((value, i) => assert.ok(Math.abs(value - oracle.delta[i]) < 1e-12));
  actual.velocity.forEach((value, i) =>
    assert.ok(Math.abs(value - kick.velocity[i] - actual.delta[i] / h) < 1e-12),
  );
  const reconstructed = internal.map((value) => (value * oracle.internalMultiplier) / h);
  contacts.forEach((contact, i) =>
    [contact.normalJacobian, ...contact.tangentJacobianPair].forEach((row, j) => {
      reconstructed.forEach((_, k) => {
        reconstructed[k] +=
          row[k] * (actual.totalGroundImpulsesKgMmPerSec[i][j] - ground[i].impulseKgMmPerSec[j]);
      });
    }),
  );
  system.matrix.forEach((row, i) =>
    assert.ok(
      Math.abs(
        dot(
          row,
          actual.delta.map((value) => value / h),
        ) - reconstructed[i],
      ) < 1e-10,
    ),
  );
});

test('implemented sticking candidate releases when prior actual compression cannot support its signed repair reaction', () => {
  const { system, contacts } = boardFixture();
  const velocity = Array<number>(7).fill(0);
  const internal = [0, 0, 0, 0, 0, 0, 1];
  const ground = contacts.map((contact) => ({
    contact,
    impulseKgMmPerSec: [0, 0, 0] as [number, number, number],
  }));
  assert.equal(
    projectFloatingStickingPosition(
      system.matrix,
      velocity,
      ground,
      [{ jacobian: internal, gapMm: -0.001, toleranceMm: 1e-10 }],
      0.0005,
    ),
    undefined,
    'actual rank-six geometry alone cannot supply the negative ground normal reaction required by this candidate',
  );
});

test('sticking candidates reject nonfinite cone/tolerance and malformed actual contact metadata', () => {
  const { system, contacts } = boardFixture();
  const velocity = Array<number>(7).fill(0);
  const row = [0, 0, 0, 0, 0, 0, 1];
  const ground = contacts.map((contact) => ({
    contact,
    impulseKgMmPerSec: [1, 0, 0] as [number, number, number],
  }));
  const constraints = [{ jacobian: row, gapMm: -1e-7, toleranceMm: 1e-10 }];
  for (const coefficient of [NaN, Infinity, -1]) {
    assert.throws(() =>
      projectFloatingStickingPosition(
        system.matrix,
        velocity,
        ground.map((entry) => ({
          ...entry,
          contact: { ...entry.contact, frictionCoefficient: coefficient },
        })),
        constraints,
        0.0005,
      ),
    );
  }
  for (const tolerance of [NaN, Infinity, 0, -1]) {
    assert.throws(() =>
      projectFloatingStickingPosition(
        system.matrix,
        velocity,
        ground,
        [{ ...constraints[0], toleranceMm: tolerance }],
        0.0005,
      ),
    );
  }
  assert.throws(() =>
    projectFloatingStickingPosition(
      system.matrix,
      velocity,
      ground.map((entry) => ({ ...entry, contact: { ...entry.contact, kind: 'internal' } })),
      constraints,
      0.0005,
    ),
  );
  assert.throws(() =>
    projectFloatingStickingPosition(system.matrix, velocity, [ground[0], ground[0]], constraints, 0.0005),
  );
  assert.throws(() =>
    projectFloatingStickingPosition(
      system.matrix,
      velocity,
      [{ ...ground[0], impulseKgMmPerSec: [1, 0] as any }],
      constraints,
      0.0005,
    ),
  );
});
