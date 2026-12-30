import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import fs from 'node:fs/promises';
import { createProject } from '../src/core/defaults';
import { localToWorld, rectangle } from '../src/core/geometry';
import type { Part, Vec3 } from '../src/core/types';
import { generateBearingFrame, generateLaminatedShaft } from '../src/mechanics/board-components';
import { generateBoardMechanismModule } from '../src/mechanics/board-modules';
import { EditorEngine } from '../src/core/engine';
import { createGearMechanismDemo } from '../src/io/gear-demo';
import { planarPartMassProperties } from '../src/mechanics/planar-contact';
import { planarSliderCrankLoadState } from '../src/mechanics/planar-train-physics';
import {
  acceptedFloatingProjectionEnergy,
  assembleFloatingMass,
  certifyFloatingGroundInterval,
  constrainedFloatingKick,
  constrainedFloatingNormalKick,
  createFloatingBoardStepper,
  floatingDriveForce,
  floatingEnergyAcceptance,
  floatingMechanismSurfaces,
  floatingNormalImpulse,
  floatingSurfacePointState,
  prepareFloatingBoardMechanism,
  projectFloatingStaticConfiguration,
  projectFloatingStickingPosition,
  solveFloatingContacts,
  solveFloatingMass,
  solveFloatingNormalContacts,
  solveFloatingPositionConstraints,
  spatialBoardMass,
  type FloatingBodyKinematics,
} from '../src/mechanics/floating-base-physics';

const zero = (): Vec3 => [0, 0, 0];
const dot = (a: readonly number[], b: readonly number[]) =>
  a.reduce((sum, value, i) => sum + value * b[i], 0);
function fixture(narrow = false) {
  const project = createProject('all-board floating mass pilot');
  const context = {
    prefix: 'real-frame',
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
    { ...context, prefix: 'real-rotor' },
    { diameterMm: 12, layerCount: 10, collarDiameterMm: 20 },
  );
  const frameMass = spatialBoardMass(frame.parts);
  const rotorMass = spatialBoardMass(rotor.parts);
  const origin = frameMass.centerMm;
  const kinematics = (
    id: string,
    mass: ReturnType<typeof spatialBoardMass>,
    rotating: boolean,
  ): FloatingBodyKinematics => ({
    id,
    partIds: mass.partIds,
    massKg: mass.massKg,
    centerFrameMm: mass.centerMm.map((value, i) => value - origin[i]) as Vec3,
    inertiaAtCenterFrameKgMm2: mass.inertiaAtCenterKgMm2,
    linearJacobianFrameMmPerRad: [zero()],
    linearJacobianDerivativeFrameMmPerRad2: [[zero()]],
    angularJacobianFramePerRad: [rotating ? [0, 0, 1] : zero()],
    angularJacobianDerivativeFramePerRad2: [[zero()]],
  });
  const bodies = [
    kinematics('actual-frame-body', frameMass, false),
    kinematics('actual-rotor-body', rotorMass, true),
  ];
  const system = assembleFloatingMass(bodies, [0, 0, 0, 1], Array<number>(7).fill(0));
  const base = frame.parts.find((part) => part.id === frame.basePartId)!;
  const contacts = base.outline.map((point) => localToWorld(base, [point[0], point[1], -base.thickness / 2]));
  const rows = contacts.map((point) => {
    const r = point.map((value, i) => value - origin[i]);
    return [0, 1, 0, -r[2], 0, r[0], 0];
  });
  return { project, frame, rotor, frameMass, rotorMass, bodies, origin, system, contacts, rows };
}
function realGroundContacts(
  f: ReturnType<typeof fixture>,
  frictionCoefficient: number,
  indices = f.contacts.map((_, i) => i),
) {
  return indices.map((i) => {
    const r = f.contacts[i].map((value, j) => value - f.origin[j]);
    return {
      id: `actual-ground-${i}`,
      kind: 'ground' as const,
      sourcePartIds: [f.frame.basePartId],
      normalJacobian: f.rows[i],
      tangentJacobianPair: [
        [1, 0, 0, 0, r[2], -r[1], 0],
        [0, 0, 1, r[1], -r[0], 0, 0],
      ] as [number[], number[]],
      frictionCoefficient,
    };
  });
}

test('actual cut voids and thickness give independent three-dimensional inertia moments under rotation', () => {
  const project = createProject('spatial moment coupon');
  const part: Part = {
    id: 'void-board',
    code: 'P01',
    name: '实际挖孔板',
    outline: rectangle(-10, -5, 20, 10),
    holes: [rectangle(3, -2, 4, 4)],
    thickness: 3,
    position: [10, 20, 30],
    rotation: [0, 0, 90],
    materialId: project.materials[0].id,
    moduleId: null,
    stockId: null,
    visible: true,
    locked: false,
    notes: '',
  };
  const mass = spatialBoardMass([part]);
  const area = 184;
  const cx = -80 / area;
  const densityScale = 3 * 700e-9;
  const xx = (200 * 20 ** 2) / 12 - 16 * (4 ** 2 / 12 + 5 ** 2) - area * cx ** 2;
  const yy = (200 * 10 ** 2) / 12 - (16 * 4 ** 2) / 12;
  const zz = (area * 3 ** 2) / 12;
  assert.ok(Math.abs(mass.massKg - area * densityScale) < 1e-12);
  assert.deepEqual(mass.partIds, ['void-board']);
  assert.ok(Math.abs(mass.centerMm[0] - 10) < 1e-12);
  assert.ok(Math.abs(mass.centerMm[1] - (20 + cx)) < 1e-12);
  assert.equal(mass.centerMm[2], 30);
  assert.ok(Math.abs(mass.inertiaAtCenterKgMm2[0][0] - densityScale * (xx + zz)) < 1e-10);
  assert.ok(Math.abs(mass.inertiaAtCenterKgMm2[1][1] - densityScale * (yy + zz)) < 1e-10);
  assert.ok(Math.abs(mass.inertiaAtCenterKgMm2[2][2] - densityScale * (xx + yy)) < 1e-10);
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.4, -0.6, 0.2));
  const rotation = new THREE.Euler().setFromQuaternion(q);
  const turned = spatialBoardMass([
    { ...part, rotation: [rotation.x, rotation.y, rotation.z].map(THREE.MathUtils.radToDeg) as Vec3 },
  ]);
  const trace = (matrix: number[][]) => matrix.reduce((sum, row, i) => sum + row[i], 0);
  assert.ok(
    Math.abs(trace(turned.inertiaAtCenterKgMm2) - trace(mass.inertiaAtCenterKgMm2)) < 1e-10,
    'orientation changes all three moments, preserving their trace',
  );
  assert.throws(() => spatialBoardMass([part, part]), /unique/);
  assert.throws(() => spatialBoardMass([{ ...part, thickness: 0 }]), /positive/);
});

test('all real frame and shaft boards fall together; the mass system contains six free base degrees of freedom', () => {
  const f = fixture();
  const acceleration = solveFloatingMass(f.system.matrix, f.system.gravityForce);
  assert.equal(f.system.coordinateCount, 1);
  assert.equal(f.system.matrix.length, 7);
  assert.equal(f.system.bodyPartIds.flat().length, f.frame.parts.length + f.rotor.parts.length);
  assert.equal(f.rotor.parts.length, 12);
  assert.ok(f.frame.glueJoints.length > 0 && f.rotor.glueJoints.length === 11);
  acceleration.forEach((value, i) =>
    assert.ok(Math.abs(value - (i === 1 ? -9810 : 0)) < 1e-8, `free body acceleration ${i}`),
  );
  assert.ok(f.system.matrix[5][6] > 0, 'rotor spin and frame spin are coupled through actual shaft inertia');
});

test('finite internal input conserves whole-machine momentum and produces the real equal-opposite frame rotation', () => {
  const f = fixture();
  const force = floatingDriveForce(1, 0, 0.2, [0, 0, 1], 'frame');
  const acceleration = solveFloatingMass(f.system.matrix, force);
  assert.equal(force[6], 200, 'N mm converts by 1000 to kg mm squared per second squared');
  assert.equal(force[5], 0);
  assert.ok(
    acceleration[5] < 0 && acceleration[6] > 0,
    'the frame is movable and receives internal drive reaction',
  );
  const after = assembleFloatingMass(
    f.bodies,
    [0, 0, 0, 1],
    acceleration.map((value) => value * 1e-5),
    [0, 0, 0],
  );
  after.linearMomentumKgMmPerSec.forEach((value) => assert.ok(Math.abs(value) < 1e-12));
  after.angularMomentumAboutBaseKgMm2PerSec.forEach((value) => assert.ok(Math.abs(value) < 1e-10));
  assert.ok(after.kineticEnergyKgMm2PerSec2 > 0);
  const external = floatingDriveForce(1, 0, 0.2, [0, 0, 1], 'external-world');
  const externalAcceleration = solveFloatingMass(f.system.matrix, external);
  const hand = assembleFloatingMass(
    f.bodies,
    [0, 0, 0, 1],
    externalAcceleration.map((value) => value * 1e-5),
    [0, 0, 0],
  );
  assert.ok(Math.abs(hand.angularMomentumAboutBaseKgMm2PerSec[2] - 0.002) < 1e-10);
  assert.throws(() => floatingDriveForce(1, 0, 0.2, [0, 0, 1], undefined as any), /explicit/);
});

test('one actual ground normal and simultaneous four-corner normals act through the complete coupled mass and dissipate impact energy', () => {
  const f = fixture();
  const falling = [0, -10, 0, 0, 0, 0, 0];
  const single = floatingNormalImpulse(f.system.matrix, falling, f.rows[0]);
  assert.ok(single.impulseKgMmPerSec > 0);
  assert.ok(Math.abs(dot(f.rows[0], single.velocity)) < 1e-10);
  assert.ok(single.kineticEnergyChangeKgMm2PerSec2 < 0);
  const contacts = solveFloatingNormalContacts(f.system.matrix, falling, f.rows);
  assert.equal(contacts.status, 'passed');
  assert.ok(contacts.kineticEnergyChangeKgMm2PerSec2 < 0);
  contacts.velocity.forEach((value) => assert.ok(Math.abs(value) < 1e-8));
  assert.ok(
    Math.abs(
      contacts.impulseKgMmPerSec.reduce((sum, value) => sum + value, 0) -
        10 * (f.frameMass.massKg + f.rotorMass.massKg),
    ) < 1e-10,
  );
  assert.match(contacts.scope, /Instantaneous/);
  assert.match(contacts.scope, /no ground trajectory/);
  const rising = solveFloatingNormalContacts(f.system.matrix, [0, 10, 0, 0, 0, 0, 0], f.rows);
  assert.deepEqual(rising.impulseKgMmPerSec, [0, 0, 0, 0]);
  assert.equal(rising.kineticEnergyChangeKgMm2PerSec2, 0);
  const unfinished = solveFloatingNormalContacts(f.system.matrix, falling, f.rows, { maximumIterations: 1 });
  assert.equal(unfinished.status, 'incomplete');
});

test('a real narrow base permits lift and tip under excessive applied torque; contact is never converted to a hidden weld', () => {
  const f = fixture(true);
  const force = [...f.system.gravityForce];
  force[5] += 100 * 1000;
  const trial = solveFloatingMass(f.system.matrix, force).map((value) => value * 0.0005);
  const solved = solveFloatingNormalContacts(f.system.matrix, trial, f.rows);
  assert.equal(
    solved.status,
    'passed',
    'instantaneous unilateral velocity constraints can resolve while the frame tips',
  );
  assert.ok(solved.normalVelocityMmPerSec.some((value) => value > 1));
  assert.ok(Math.abs(solved.velocity[5]) > 0.01);
  assert.ok(
    solved.impulseKgMmPerSec.some((value) => value === 0),
    'a lifting ground point supplies no tensile normal impulse',
  );
  assert.ok(solved.kineticEnergyChangeKgMm2PerSec2 <= 0);
});

test('static supported gravity and actual normal reactions do zero complete-operator work, with no invented impact efficiency', () => {
  const f = fixture();
  const result = constrainedFloatingNormalKick(
    f.system,
    Array<number>(7).fill(0),
    f.system.gravityForce,
    f.rows,
    0.0005,
  );
  assert.equal(result.status, 'passed');
  result.velocity.forEach((value) => assert.ok(Math.abs(value) < 1e-8));
  assert.ok(result.impulseKgMmPerSec.some((value) => value > 0));
  assert.ok(Math.abs(result.externalWorkKgMm2PerSec2) < 1e-9);
  assert.ok(Math.abs(result.normalWorkKgMm2PerSec2) < 1e-9);
  assert.ok(Math.abs(result.kineticEnergyChangeKgMm2PerSec2) < 1e-16);
  assert.ok(Math.abs(result.energyLedgerResidualKgMm2PerSec2) < 1e-12);
  assert.match(result.scope, /no consumed pose interval/);
});

test('simultaneous real four-corner Coulomb contacts share one coupled movable frame and keep the true disk law', () => {
  const f = fixture();
  const contactRows = f.contacts.map((point, i) => {
    const r = point.map((value, index) => value - f.origin[index]);
    return {
      id: `real-ground-${i}`,
      kind: 'ground' as const,
      sourcePartIds: [f.frame.basePartId],
      normalJacobian: f.rows[i],
      tangentJacobianPair: [
        [1, 0, 0, 0, r[2], -r[1], 0],
        [0, 0, 1, r[1], -r[0], 0, 0],
      ] as [number[], number[]],
      frictionCoefficient: 0.3,
    };
  });
  const velocity = [5, -10, 3, 0, 0, 0, 0];
  const solved = solveFloatingContacts(f.system.matrix, velocity, contactRows);
  assert.equal(solved.status, 'passed', solved.reason);
  assert.ok(solved.contacts.every((contact) => contact.valid));
  assert.ok(solved.kineticEnergyChangeKgMm2PerSec2 < 0);
  assert.ok(Math.hypot(solved.velocity[0], solved.velocity[2]) < Math.hypot(velocity[0], velocity[2]));
  for (const contact of solved.contacts) {
    assert.ok(contact.impulseKgMmPerSec[0] >= 0);
    assert.ok(
      Math.hypot(contact.impulseKgMmPerSec[1], contact.impulseKgMmPerSec[2]) <=
        0.3 * contact.impulseKgMmPerSec[0] + 1e-10,
    );
    assert.ok(contact.actualContactVelocityMmPerSec[0] >= -1e-9);
  }
  assert.match(solved.scope, /No consumed pose/);
  const unfinished = solveFloatingContacts(f.system.matrix, velocity, contactRows, { maximumIterations: 1 });
  assert.equal(unfinished.status, 'incomplete');
  const normalOnly = solveFloatingContacts(
    f.system.matrix,
    [0, -10, 0, 0, 0, 0, 0],
    contactRows.map((contact) => ({ ...contact, frictionCoefficient: 0 })),
  );
  assert.equal(normalOnly.status, 'passed', normalOnly.reason);
  normalOnly.velocity.forEach((value) => assert.ok(Math.abs(value) < 1e-8));
});

test('whole-ground sticking is an actual feasible reaction: complete force/reaction work vanishes at rest, while insufficient friction slides or stays unverified', () => {
  const f = fixture();
  const weight = -f.system.gravityForce[1];
  const force = Array<number>(7).fill(0);
  force[0] = 0.1 * weight;
  const supported = constrainedFloatingKick(
    f.system,
    Array<number>(7).fill(0),
    force,
    realGroundContacts(f, 0.3),
    0.0005,
  );
  assert.equal(supported.status, 'passed', supported.reason);
  assert.ok(supported.groundStickingBlocks > 0);
  supported.velocity.forEach((value) => assert.ok(Math.abs(value) < 1e-10));
  assert.ok(supported.contacts.every((contact) => contact.valid));
  assert.ok(Math.abs(supported.gravityWorkKgMm2PerSec2) < 1e-12);
  assert.ok(Math.abs(supported.motorWorkKgMm2PerSec2) < 1e-12);
  assert.ok(Math.abs(supported.contactWorkKgMm2PerSec2) < 1e-12);
  assert.ok(Math.abs(supported.completeEnergyLedgerResidualKgMm2PerSec2) < 1e-12);
  force[0] = 2 * weight;
  for (const mu of [0, 0.1]) {
    const slipping = constrainedFloatingKick(
      f.system,
      Array<number>(7).fill(0),
      force,
      realGroundContacts(f, mu),
      0.0005,
    );
    assert.ok(
      slipping.status === 'incomplete' || Math.abs(slipping.velocity[0]) > 1,
      'a contact block cannot supply more tangential reaction than actual friction allows',
    );
    assert.equal(slipping.groundStickingBlocks, 0);
    assert.ok(Math.abs(slipping.velocity[0]) > 1);
    for (const contact of slipping.contacts) {
      assert.ok(
        Math.hypot(contact.impulseKgMmPerSec[1], contact.impulseKgMmPerSec[2]) <=
          mu * contact.impulseKgMmPerSec[0] + 1e-12,
      );
    }
  }
});

test('a narrow actual footprint cannot support an outside centre of pressure; single-point and duplicated-point support leave actual free rotations', () => {
  const f = fixture(true);
  const force = Array<number>(7).fill(0);
  force[5] = 100 * 1000;
  const tipping = constrainedFloatingKick(
    f.system,
    Array<number>(7).fill(0),
    force,
    realGroundContacts(f, 0.3),
    0.0005,
  );
  assert.equal(tipping.groundStickingBlocks, 0);
  assert.ok(
    Math.abs(tipping.velocity[5]) > 0.01,
    'normal compression feasibility rejects the apparent frame lock',
  );
  if (tipping.status === 'passed') {
    assert.ok(tipping.contacts.every((contact) => contact.valid));
    assert.ok(tipping.contacts.some((contact) => contact.actualContactVelocityMmPerSec[0] > 1));
    assert.ok(tipping.contacts.some((contact) => contact.impulseKgMmPerSec[0] === 0));
  }
  const one = realGroundContacts(f, 1000, [0]);
  const falling = [0, -10, 0, 0, 0, 0, 0];
  for (const contacts of [one, [...one, { ...one[0], id: 'same-actual-point-second-row' }]]) {
    const pivot = solveFloatingContacts(f.system.matrix, falling, contacts);
    assert.equal(pivot.status, 'passed', pivot.reason);
    assert.ok(pivot.groundStickingBlocks > 0);
    assert.ok(
      Math.hypot(...pivot.velocity.slice(3, 6)) > 0.01,
      'the three physical point rows retain the free pivot rotations',
    );
    assert.ok(Math.hypot(...pivot.velocity.slice(0, 6)) > 1);
    assert.ok(pivot.contacts.every((contact) => contact.valid));
  }
});

test('simultaneous actual position normals retain all corner nonpenetration and independent relative rotation without a tangent lock', () => {
  const f = fixture();
  const relative = [0, 0, 0, 0, 0, 0, 1];
  const rows = [relative, ...f.rows];
  const gaps = [-0.001, 0, 0, 0, 0];
  const singleDelta = solveFloatingMass(f.system.matrix, relative);
  const factor = 0.001 / dot(relative, singleDelta);
  assert.ok(
    f.rows.some((row) => dot(row, singleDelta) * factor < -1e-7),
    'an isolated relative-body correction would cross a real supporting corner',
  );
  const corrected = solveFloatingPositionConstraints(
    f.system.matrix,
    rows.map((jacobian, i) => ({ jacobian, gapMm: gaps[i], toleranceMm: 1e-10 })),
  );
  assert.equal(corrected.status, 'passed');
  assert.ok(corrected.nonnegativeMetricMultipliers.every((value) => value >= 0));
  for (let i = 0; i < rows.length; i++) {
    assert.ok(
      gaps[i] + dot(rows[i], corrected.delta) >= -1e-10,
      'independent direct row/returned-delta oracle',
    );
  }
  assert.ok(Math.abs(corrected.delta[6] - 0.001) < 1e-10);
  assert.ok(
    Math.abs(corrected.delta[5]) > 1e-9,
    'normal-only projection retains actual lift/rotation freedom',
  );
  assert.equal(
    solveFloatingPositionConstraints(
      f.system.matrix,
      rows.map((jacobian, i) => ({ jacobian, gapMm: gaps[i], toleranceMm: 1e-10 })),
      1,
    ).status,
    'incomplete',
  );
});

test('point-conditioned RATTLE correction updates velocity and requires feasible total real contact reactions; missing compression releases it', () => {
  const f = fixture();
  const ground = realGroundContacts(f, 0.3);
  const kick = constrainedFloatingKick(
    f.system,
    Array<number>(7).fill(0),
    floatingDriveForce(1, 0, 0.1, [0, 0, 1], 'frame'),
    ground,
    0.0005,
  );
  assert.equal(kick.status, 'passed', kick.reason);
  const known = ground.map((contact, i) => ({
    contact,
    impulseKgMmPerSec: kick.contacts[i].impulseKgMmPerSec,
  }));
  const internal = [{ jacobian: [0, 0, 0, 0, 0, 0, 1], gapMm: -1e-7, toleranceMm: 1e-10 }];
  const corrected = projectFloatingStickingPosition(f.system.matrix, kick.velocity, known, internal, 0.0005);
  assert.ok(corrected);
  assert.equal(corrected.rank, 6);
  ground
    .flatMap((contact) => [contact.normalJacobian, ...contact.tangentJacobianPair])
    .forEach((row) => assert.ok(Math.abs(dot(row, corrected.delta)) < 1e-12));
  corrected.velocity.forEach((value, i) =>
    assert.ok(Math.abs(value - kick.velocity[i] - corrected.delta[i] / 0.0005) < 1e-12),
  );
  assert.ok(
    corrected.totalGroundImpulsesKgMmPerSec.every(
      (impulse, i) =>
        impulse[0] >= 0 &&
        Math.hypot(impulse[1], impulse[2]) <= ground[i].frictionCoefficient * impulse[0] + 1e-12,
    ),
  );
  assert.equal(
    projectFloatingStickingPosition(
      f.system.matrix,
      kick.velocity,
      known.map((entry) => ({ ...entry, impulseKgMmPerSec: [0, 0, 0] })),
      internal,
      0.0005,
    ),
    undefined,
  );
  assert.equal(
    projectFloatingStickingPosition(
      f.system.matrix,
      kick.velocity,
      known,
      [{ ...internal[0], gapMm: -0.1 }],
      0.0005,
    ),
    undefined,
    'large correction needs tensile ground reaction and must release',
  );
  const point = projectFloatingStickingPosition(
    f.system.matrix,
    Array<number>(7).fill(0),
    [{ contact: { ...ground[0], frictionCoefficient: 1000 }, impulseKgMmPerSec: [100, 0, 0] }],
    internal,
    0.0005,
  );
  assert.ok(point);
  assert.equal(point.rank, 3);
  assert.ok(Math.hypot(...point.delta.slice(3, 6)) > 1e-12);
});

test('split configuration stabilization retains real velocity and actual support impulses while exposing only virtual metric corrections', () => {
  const f = fixture();
  const contacts = realGroundContacts(f, 0.3);
  const input = Array<number>(7).fill(0);
  const kick = constrainedFloatingKick(
    f.system,
    input,
    floatingDriveForce(1, 0, 0.1, [0, 0, 1], 'frame'),
    contacts,
    0.0005,
  );
  assert.equal(kick.status, 'passed', kick.reason);
  const ground = contacts.map((contact, i) => ({
    contact,
    impulseKgMmPerSec: kick.contacts[i].impulseKgMmPerSec,
  }));
  const before = structuredClone(ground);
  const row = { jacobian: [0, 0, 0, 0, 0, 0, 1], gapMm: -0.001, toleranceMm: 1e-10 };
  const correction = projectFloatingStaticConfiguration(f.system.matrix, kick.velocity, ground, [row]);
  assert.ok(correction);
  assert.equal(correction.rank, 6);
  assert.deepEqual(correction.retainedVelocity, kick.velocity);
  assert.deepEqual(
    correction.actualPriorGroundImpulsesKgMmPerSec,
    ground.map((entry) => entry.impulseKgMmPerSec),
  );
  assert.deepEqual(ground, before);
  correction.delta.slice(0, 6).forEach((value) => assert.equal(Math.abs(value), 0));
  assert.ok(Math.abs(correction.delta[6] - 0.001) < 1e-10);
  assert.ok(correction.virtualGeneralizedMetric.some((value) => value !== 0));
  assert.equal(
    projectFloatingStaticConfiguration(
      f.system.matrix,
      kick.velocity,
      ground.map((entry) => ({ ...entry, impulseKgMmPerSec: [0, 0, 0] })),
      [row],
    ),
    undefined,
  );
  const moving = [...kick.velocity];
  moving[0] = 1;
  assert.equal(
    projectFloatingStaticConfiguration(f.system.matrix, moving, ground, [row]),
    undefined,
    'a sliding point is not silently turned into a static configuration constraint',
  );
});

test('early tiny input work cannot hide the energy gained by lifting actual material during repair', () => {
  const f = fixture();
  const mass = spatialBoardMass([...f.frame.parts, ...f.rotor.parts]);
  const liftMm = 0.001;
  const actualPotentialGain = mass.massKg * 9810 * liftMm;
  const actualInputWork = 0.1 * 1000 * 1e-8;
  const decision = floatingEnergyAcceptance(
    {
      initialKineticEnergy: 0,
      finalKineticEnergy: 0,
      potentialChange: actualPotentialGain,
      motorWork: actualInputWork,
      gravityWork: 0,
      contactWork: 0,
      positionEnergyChange: actualPotentialGain,
      acceptedProjectionPositiveEnergy: actualPotentialGain,
    },
    { work: 0.02, projectionGain: 0.0005 },
  );
  assert.equal(decision.status, 'projection-failed');
  assert.ok(decision.relativePhysicalEnergyResidual < 0.02);
  assert.equal(decision.relativeProjectionPositiveEnergy, 1);
});

test('a bare gravity trial kinetic loss cannot erase repair energy when actual complete ground reaction work is zero', () => {
  const f = fixture();
  const contact = constrainedFloatingKick(
    f.system,
    Array<number>(7).fill(0),
    Array<number>(7).fill(0),
    realGroundContacts(f, 0.3),
    0.0005,
  );
  assert.equal(contact.status, 'passed', contact.reason);
  assert.ok(Math.abs(contact.contactWorkKgMm2PerSec2) < 1e-12);
  const actualBoardPotentialGain = (f.frameMass.massKg + f.rotorMass.massKg) * 9810 * 1e-6;
  assert.ok(
    contact.kineticEnergyChangeKgMm2PerSec2 < -actualBoardPotentialGain,
    'the cancelled trial fall is a real, much larger negative intermediate Delta K',
  );
  assert.equal(
    Math.max(0, actualBoardPotentialGain + contact.kineticEnergyChangeKgMm2PerSec2),
    0,
    'the intermediate trial subtraction would wrongly conceal the positive repair',
  );
  const gain = acceptedFloatingProjectionEnergy(actualBoardPotentialGain, contact.contactWorkKgMm2PerSec2);
  assert.ok(gain > actualBoardPotentialGain * 0.999999);
  const decision = floatingEnergyAcceptance(
    {
      initialKineticEnergy: 0,
      finalKineticEnergy: 0,
      potentialChange: actualBoardPotentialGain,
      motorWork: 0,
      gravityWork: 0,
      contactWork: 0,
      positionEnergyChange: actualBoardPotentialGain,
      acceptedProjectionPositiveEnergy: gain,
    },
    { work: 0.02, projectionGain: 0.0005 },
  );
  assert.equal(decision.status, 'projection-failed');
});

test('mixed-unit mass solves preserve independent analytical values and reject singular, asymmetric or nonfinite data', () => {
  solveFloatingMass(
    [
      [2, 0],
      [0, 8],
    ],
    [4, 16],
  ).forEach((value) => assert.ok(Math.abs(value - 2) < 1e-12));
  assert.throws(
    () =>
      solveFloatingMass(
        [
          [1, 1],
          [1, 1],
        ],
        [0, 0],
      ),
    /singular/,
  );
  assert.throws(
    () =>
      solveFloatingMass(
        [
          [1, 0.1],
          [0.2, 1],
        ],
        [0, 0],
      ),
    /symmetric/,
  );
  assert.throws(() => solveFloatingMass([[Infinity]], [0]), /finite/);
  const f = fixture();
  assert.throws(
    () =>
      assembleFloatingMass(
        [f.bodies[0], { ...f.bodies[1], partIds: f.bodies[0].partIds }],
        [0, 0, 0, 1],
        Array<number>(7).fill(0),
      ),
    /unique/,
  );
  assert.throws(
    () => assembleFloatingMass(f.bodies, [0, 0, 0, 2], Array<number>(7).fill(0)),
    /unit quaternion/,
  );
});

test('moving-base Coriolis and Euler bias preserve independently differentiated kinetic energy for an actual eccentric holed crank', () => {
  const f = fixture();
  const crank = generateBoardMechanismModule(
    {
      prefix: 'eccentric-cut-crank',
      materialId: f.project.materials[0].id,
      stockId: null,
      thicknessMm: 3,
      center: [0, 30, 19.5],
    },
    { type: 'crank', radiusMm: 10, armWidthMm: 14, hubBoreDiameterMm: 0, pinHoleDiameterMm: 7.25 },
  );
  const initialParts = [...f.rotor.parts, ...crank.parts];
  const axis: Vec3 = [0, 30, 0];
  const origin = f.origin;
  const bodiesAt = (angle: number): FloatingBodyKinematics[] => {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const turned = initialParts.map((part) => {
      const x = part.position[0] - axis[0];
      const y = part.position[1] - axis[1];
      return {
        ...part,
        position: [axis[0] + c * x - s * y, axis[1] + s * x + c * y, part.position[2]] as Vec3,
        rotation: [0, 0, part.rotation[2] + THREE.MathUtils.radToDeg(angle)] as Vec3,
      };
    });
    const mass = spatialBoardMass(turned);
    const lever = mass.centerMm.map((value, i) => value - axis[i]) as Vec3;
    return [
      f.bodies[0],
      {
        ...f.bodies[1],
        partIds: mass.partIds,
        massKg: mass.massKg,
        centerFrameMm: mass.centerMm.map((value, i) => value - origin[i]) as Vec3,
        inertiaAtCenterFrameKgMm2: mass.inertiaAtCenterKgMm2,
        linearJacobianFrameMmPerRad: [[-lever[1], lever[0], 0]],
        linearJacobianDerivativeFrameMmPerRad2: [[[-lever[0], -lever[1], 0]]],
      },
    ];
  };
  const angle = 0.7;
  const velocity = [3, -2, 1, 0.4, -0.3, 0.2, 5];
  const q0 = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, -0.4, 0.3));
  const system = assembleFloatingMass(
    bodiesAt(angle),
    q0.toArray() as [number, number, number, number],
    velocity,
    [0, 0, 0],
  );
  const acceleration = solveFloatingMass(
    system.matrix,
    system.biasForce.map((value) => -value),
  );
  const h = 1e-5;
  const driftRotation = (time: number) => {
    const omega = new THREE.Vector3(...velocity.slice(3, 6));
    const speed = omega.length();
    return new THREE.Quaternion()
      .setFromAxisAngle(omega.normalize(), speed * time)
      .multiply(q0)
      .toArray() as [number, number, number, number];
  };
  const energyAt = (time: number) =>
    assembleFloatingMass(
      bodiesAt(angle + velocity[6] * time),
      driftRotation(time),
      velocity.map((value, i) => value + acceleration[i] * time),
      [0, 0, 0],
    ).kineticEnergyKgMm2PerSec2;
  const derivative = (energyAt(h) - energyAt(-h)) / (2 * h);
  assert.ok(
    Math.abs(derivative) < 1e-6,
    'independent actual pose/velocity differentiation detects wrong Coriolis factor, inertia derivative or Euler torque sign',
  );
  assert.ok(
    Math.abs(system.matrix[0][6]) + Math.abs(system.matrix[1][6]) > 1e-5,
    'real eccentric mass couples translation to relative shaft spin',
  );
});

test('the verified actual 107-board assembly compiles full moving-base mass, all washers and exact real rod/slider loads without hidden ratio constraints', async () => {
  const engine = new EditorEngine();
  const demo = await createGearMechanismDemo(engine);
  const project = engine.getProject(demo.projectId);
  const before = JSON.stringify(project);
  const preparation = await prepareFloatingBoardMechanism(project, demo.mechanismId, {
    driveReaction: 'frame',
  });
  assert.equal(preparation.status, 'ready', preparation.reason);
  assert.equal(preparation.sourcePartIds.length, 107);
  assert.equal(new Set(preparation.sourcePartIds).size, 107);
  assert.equal(preparation.rotors.length, 3);
  assert.equal(preparation.frameParts.length, 20);
  assert.equal(preparation.loads.length, 1);
  assert.match(preparation.scope, /not a ground/);
  const density = preparation.declaredDensityKgM3;
  const expectedMass = project.parts.reduce(
    (sum, part) => sum + planarPartMassProperties(part, [0, 0], density).massKg,
    0,
  );
  for (const q of [
    [0, 0, 0],
    [0.2, 0.7, -0.3],
    [1, -2, Math.PI],
    [4, -3, 2 * Math.PI],
  ]) {
    const bodies = preparation.evaluateBodies!(q);
    const system = assembleFloatingMass(bodies, preparation.baseRotationWorld, Array<number>(9).fill(0));
    assert.equal(bodies.length, 6);
    assert.ok(Math.abs(system.matrix[0][0] - expectedMass) < 1e-12);
    assert.equal(system.bodyPartIds.flat().length, 107);
    const fall = solveFloatingMass(system.matrix, system.gravityForce);
    fall.forEach((value, i) =>
      assert.ok(
        Math.abs(value - (i === 1 ? -9810 : 0)) < 1e-7,
        'the entire actual toy falls together, including its frame',
      ),
    );
    const load = planarSliderCrankLoadState(preparation.loads[0], q[2]);
    assert.ok(
      Math.abs(
        system.matrix[8][8] -
          preparation.preparation.rotors[2].parts.reduce((sum, part) => {
            const axis = preparation.preparation.rotors[2].axisWorldMm;
            const angle = (part.rotation[2] * Math.PI) / 180;
            const x = axis[0] - part.position[0];
            const y = axis[1] - part.position[1];
            return (
              sum +
              planarPartMassProperties(
                part,
                [x * Math.cos(angle) + y * Math.sin(angle), -x * Math.sin(angle) + y * Math.cos(angle)],
                density,
              ).inertiaKgMm2
            );
          }, 0) -
          load.effectiveInertiaKgMm2,
      ) < 1e-9,
      '3D reduced linkage mass independently agrees with the earlier planar ideal-pin model',
    );
  }
  assert.equal(
    JSON.stringify(project),
    before,
    'mass preparation and evaluation never move or repair persisted boards',
  );
  const surfaces = floatingMechanismSurfaces(preparation);
  const initialBodies = preparation.evaluateBodies!([0, 0, 0]);
  assert.equal(surfaces.flatMap((surface) => surface.partIds).length, 107);
  let trueGroundYmm = Infinity;
  for (const surface of surfaces) {
    const state = initialBodies.find((body) => body.id === surface.bodyId)!;
    for (const partId of surface.partIds) {
      const source = project.parts.find((part) => part.id === partId)!;
      const expected = source.outline.flatMap((point) =>
        [-1, 1].map((sign) => localToWorld(source, [point[0], point[1], (sign * source.thickness) / 2])[1]),
      );
      trueGroundYmm = Math.min(trueGroundYmm, Math.min(...expected));
      const actual = surface.points
        .filter((point) => point.partId === partId)
        .map(
          (point) =>
            floatingSurfacePointState(
              state,
              surface,
              point,
              preparation.basePositionWorldMm,
              preparation.baseRotationWorld,
              [0, 1, 0],
            ).pointWorldMm[1],
        );
      assert.ok(
        Math.abs(Math.min(...actual) - Math.min(...expected)) < 1e-9,
        'actual ground support never fills a real hole or changes board thickness',
      );
      assert.ok(Math.abs(Math.max(...actual) - Math.max(...expected)) < 1e-9);
    }
  }
  // Independently differentiate an actual output/pin assembly vertex. Its
  // point Jacobian must include both moving CM and relative body rotation.
  const sampleQ = [0.2, 0.7, -0.3];
  const body = preparation.evaluateBodies!(sampleQ)[3];
  const surface = surfaces.find((surface) => surface.bodyId === body.id)!;
  const point = surface.points[0];
  const h = 1e-5;
  const mapped = floatingSurfacePointState(
    body,
    surface,
    point,
    preparation.basePositionWorldMm,
    preparation.baseRotationWorld,
    [0, 1, 0],
  );
  const coordinate = 2;
  const beforeQ = [...sampleQ];
  const afterQ = [...sampleQ];
  beforeQ[coordinate] -= h;
  afterQ[coordinate] += h;
  const oldPoint = floatingSurfacePointState(
    preparation.evaluateBodies!(beforeQ)[3],
    surface,
    point,
    preparation.basePositionWorldMm,
    preparation.baseRotationWorld,
    [0, 1, 0],
  );
  const newPoint = floatingSurfacePointState(
    preparation.evaluateBodies!(afterQ)[3],
    surface,
    point,
    preparation.basePositionWorldMm,
    preparation.baseRotationWorld,
    [0, 1, 0],
  );
  assert.ok(
    Math.abs(
      mapped.jacobian[6 + coordinate] - (newPoint.pointWorldMm[1] - oldPoint.pointWorldMm[1]) / (2 * h),
    ) < 1e-7,
  );
  const initialPose = {
    positionWorldMm: preparation.basePositionWorldMm,
    rotationWorld: preparation.baseRotationWorld,
    angleDeltaRad: [0, 0, 0],
  };
  const groundCertificate = certifyFloatingGroundInterval(
    preparation,
    surfaces,
    initialPose,
    initialPose,
    trueGroundYmm,
    { baseSweepAngleRad: 0 },
  );
  assert.equal(groundCertificate.status, 'passed');
  assert.equal(
    groundCertificate.certifiedPoints,
    surfaces.reduce((sum, surface) => sum + surface.points.length, 0),
  );
  const droppedPose = { ...initialPose, positionWorldMm: [...initialPose.positionWorldMm] as Vec3 };
  droppedPose.positionWorldMm[1] -= 0.01;
  const dropped = certifyFloatingGroundInterval(
    preparation,
    surfaces,
    initialPose,
    droppedPose,
    trueGroundYmm,
    { baseSweepAngleRad: 0 },
  );
  assert.equal(dropped.status, 'incomplete');
  assert.ok(dropped.minimumProvenGapMm < -0.009);
  assert.throws(
    () =>
      certifyFloatingGroundInterval(preparation, surfaces.slice(1), initialPose, initialPose, trueGroundYmm, {
        baseSweepAngleRad: 0,
      }),
    /complete immutable/,
  );
  assert.throws(
    () =>
      certifyFloatingGroundInterval(preparation, surfaces, initialPose, initialPose, trueGroundYmm, {
        baseSweepAngleRad: 2 * Math.PI,
      }),
    /sub-pi/,
  );
  assert.throws(
    () =>
      certifyFloatingGroundInterval(preparation, surfaces, initialPose, initialPose, trueGroundYmm, {
        baseSweepAngleRad: 0,
        roundoffToleranceMm: 1,
      }),
    /microscopic/,
  );
  assert.throws(
    () =>
      floatingSurfacePointState(
        body,
        surface,
        { ...point, pointInitialFrameMm: [0, 1000000, 0] },
        preparation.basePositionWorldMm,
        preparation.baseRotationWorld,
        [0, 1, 0],
      ),
    /provenance/,
  );
  const pilot = createFloatingBoardStepper(preparation, {
    durationSec: 0.0025,
    groundYmm: trueGroundYmm,
    groundFrictionCoefficient: 0.3,
  });
  let batch = pilot.advance(10);
  while (!batch.done) {
    batch = pilot.advance(10);
  }
  await fs.mkdir('tmp/floating-base-physics', { recursive: true });
  await fs.writeFile(
    'tmp/floating-base-physics/actual-107-short-pilot.json',
    JSON.stringify({ sourceProject: project, report: batch.report }, null, 2),
  );
  assert.ok(batch.report);
  assert.equal(batch.report.sourcePartIds.length, 107);
  assert.equal(batch.report.conditions.driveReaction, 'frame');
  assert.equal(batch.report.conditions.groundFrictionCoefficient, 0.3);
  assert.equal(batch.report.conditions.toothFrictionCoefficient, 0);
  assert.equal(batch.report.status, 'passed', JSON.stringify(batch.report.problem));
  assert.equal(batch.report.steps, 5);
  assert.equal(batch.report.groundCertifiedIntervals, 5);
  assert.equal(batch.report.materialCertifiedIntervals, 5);
  const gauge = createFloatingBoardStepper(preparation, {
    durationSec: 0.0025,
    groundYmm: trueGroundYmm,
    groundFrictionCoefficient: 0.3,
    potentialEnergyReferenceHeightMm: 1e6,
  });
  let shifted = gauge.advance(10);
  while (!shifted.done) {
    shifted = gauge.advance(10);
  }
  assert.equal(shifted.report!.status, batch.report.status);
  assert.deepEqual(shifted.report!.finalPose, batch.report.finalPose);
  assert.deepEqual(shifted.report!.velocity, batch.report.velocity);
  assert.equal(shifted.report!.steps, batch.report.steps);
  assert.equal(shifted.report!.relativePhysicalEnergyResidual, batch.report.relativePhysicalEnergyResidual);
  assert.equal(
    shifted.report!.relativeProjectionPositiveEnergy,
    batch.report.relativeProjectionPositiveEnergy,
  );
  assert.ok(
    Math.abs(shifted.report!.initialTotalEnergyKgMm2PerSec2 - batch.report.initialTotalEnergyKgMm2PerSec2) >
      1e8,
    'only the arbitrary PE reference changed, not geometry or physical acceptance',
  );
  const airborne = createFloatingBoardStepper(preparation, {
    durationSec: 0.0025,
    groundYmm: trueGroundYmm - 100,
    groundFrictionCoefficient: 0,
  });
  let free = airborne.advance(10);
  while (!free.done) {
    free = airborne.advance(10);
  }
  assert.equal(free.report!.status, 'passed', JSON.stringify(free.report!.problem));
  assert.ok(
    free.report!.maximumBaseDropMm > 0.03,
    'a ground plane below all actual material supplies no support',
  );
  assert.ok(
    Math.hypot(...free.report!.velocity.slice(3, 6)) > 1e-5,
    'the internal input rotates the ungrounded real frame',
  );
  await assert.rejects(
    () => prepareFloatingBoardMechanism(project, demo.mechanismId, undefined as any),
    /explicitly/,
  );
});
