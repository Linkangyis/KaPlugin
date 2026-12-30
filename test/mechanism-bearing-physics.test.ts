import test from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { Joint, Part, Vec3 } from '../src/core/types';
import { localToWorld, partArea, partQuaternion, pointInRing } from '../src/core/geometry';
import { generateBearingFrame, generateLaminatedShaft } from '../src/mechanics/board-components';
import { convexPrisms } from '../src/physics/colliders';
import { inspectSolidIntersections } from '../src/manufacturing/solid-inspection';

// G0 fixture only: the manufactured frame is held in a declared rigid bench clamp.
// This does not prove the free-standing toy, adhesive strength or bearing wear.
const CENTER: Vec3 = [0, 30, 0];
const DENSITY_KG_MM3 = 700 / 1000 ** 3;
const DT = 1 / 480;
let initialized: Promise<void> | undefined;

function fixture() {
  const common = { stockId: 'g0-wood-3mm', materialId: 'g0-wood', thicknessMm: 3, center: CENTER };
  const rotor = generateLaminatedShaft(
    { ...common, prefix: 'G0-R' },
    { diameterMm: 12, layerCount: 10, collarDiameterMm: 20 },
  );
  const frame = generateBearingFrame(
    { ...common, prefix: 'G0-F' },
    {
      shaftDiameterMm: 12,
      radialClearanceMm: 0.2,
      shaftLengthMm: 30,
      axialClearanceMm: 0.2,
      supportWidthMm: 40,
      supportHeightMm: 54,
      baseWidthMm: 80,
      baseDepthMm: 70,
    },
  );
  return { rotor, frame };
}

/** Only explicitly authored, coincident material glue anchors are accepted. */
function assertExplicitGlueAssembly(parts: Part[], glue: Joint[]) {
  const byId = new Map(parts.map((part) => [part.id, part]));
  const reached = new Set<string>([parts[0].id]);
  for (const joint of glue) {
    assert.equal(joint.type, 'glue');
    const a = byId.get(joint.partA);
    const b = byId.get(joint.partB);
    assert.ok(a && b, 'glue must refer to real board members');
    for (const [part, anchor] of [
      [a, joint.anchorA],
      [b, joint.anchorB],
    ] as const) {
      assert.ok(Math.abs(anchor[2]) <= part.thickness / 2 + 1e-7);
      assert.ok(pointInRing([anchor[0], anchor[1]], part.outline) >= 0);
      assert.ok(
        part.holes.every((hole) => pointInRing([anchor[0], anchor[1]], hole) <= 0),
        'glue may not join through a hole',
      );
    }
    const wa = localToWorld(a, joint.anchorA);
    const wb = localToWorld(b, joint.anchorB);
    assert.ok(
      Math.hypot(...wa.map((value, axis) => value - wb[axis])) < 1e-7,
      'board glue faces must actually meet',
    );
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const joint of glue) {
      if (reached.has(joint.partA) !== reached.has(joint.partB)) {
        reached.add(joint.partA);
        reached.add(joint.partB);
        changed = true;
      }
    }
  }
  assert.equal(reached.size, parts.length, 'every member requires an explicit glue path');
}

function addBoards(world: RAPIER.World, parts: Part[], fixed: boolean) {
  const desc = fixed
    ? RAPIER.RigidBodyDesc.fixed()
    : RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setCcdEnabled(true);
  const body = world.createRigidBody(desc.setTranslation(...CENTER));
  let convexCellCount = 0;
  for (const part of parts) {
    const prisms = convexPrisms(part, 1);
    const cells = prisms.map((vertices) => {
      const cell = RAPIER.ColliderDesc.convexHull(vertices);
      assert.ok(cell, `${part.code} must have a real extruded board collider`);
      return cell.shape;
    });
    assert.ok(cells.length > 0);
    convexCellCount += cells.length;
    const collider =
      cells.length === 1
        ? new RAPIER.ColliderDesc(cells[0])
        : RAPIER.ColliderDesc.compound(
            cells,
            cells.map(() => ({ x: 0, y: 0, z: 0 })),
            cells.map(() => ({ x: 0, y: 0, z: 0, w: 1 })),
          );
    world.createCollider(
      collider
        .setTranslation(...(part.position.map((value, axis) => value - CENTER[axis]) as Vec3))
        .setRotation(partQuaternion(part))
        .setDensity(DENSITY_KG_MM3)
        .setFriction(0.3)
        .setRestitution(0)
        .setContactSkin(0),
      body,
    );
  }
  body.recomputeMassPropertiesFromColliders();
  return { body, convexCellCount };
}

function movedBoards(parts: Part[], body: RAPIER.RigidBody): Part[] {
  const translation = body.translation();
  const rotation = body.rotation();
  const q = new THREE.Quaternion(rotation.x, rotation.y, rotation.z, rotation.w);
  return parts.map((part) => {
    const position = new THREE.Vector3(...part.position)
      .sub(new THREE.Vector3(...CENTER))
      .applyQuaternion(q)
      .add(new THREE.Vector3(translation.x, translation.y, translation.z));
    const orientation = new THREE.Euler().setFromQuaternion(q.clone().multiply(partQuaternion(part)), 'XYZ');
    return {
      ...part,
      position: position.toArray() as Vec3,
      rotation: [orientation.x, orientation.y, orientation.z].map(THREE.MathUtils.radToDeg) as Vec3,
    };
  });
}

interface ProbeOptions {
  hinge?: boolean;
  motor?: boolean;
  velocity?: Vec3;
  durationSec?: number;
  removeLeftCollar?: boolean;
  rename?: boolean;
}
async function probe(options: ProbeOptions = {}) {
  await (initialized ??= RAPIER.init());
  const { rotor, frame } = fixture();
  if (options.removeLeftCollar) {
    rotor.parts = rotor.parts.filter((part) => part.id !== rotor.collarPartIds[0]);
    rotor.glueJoints = rotor.glueJoints.filter(
      (joint) => joint.partA !== rotor.collarPartIds[0] && joint.partB !== rotor.collarPartIds[0],
    );
  }
  if (options.rename) {
    for (const part of [...rotor.parts, ...frame.parts]) {
      part.name = '贯穿 承力插接 任意名称';
      part.notes = '名称不得决定物理自由度';
    }
    for (const joint of [...rotor.glueJoints, ...frame.glueJoints]) {
      joint.name = '完全无关的备注';
      joint.notes = '';
    }
  }
  assertExplicitGlueAssembly(rotor.parts, rotor.glueJoints);
  assertExplicitGlueAssembly(frame.parts, frame.glueJoints);
  const before = JSON.stringify({ rotor, frame });
  assert.equal(
    inspectSolidIntersections({ parts: [...rotor.parts, ...frame.parts] }).status,
    'passed',
    'the nominal all-board fixture must not overlap',
  );
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  try {
    const ip = world.integrationParameters;
    ip.dt = DT;
    ip.lengthUnit = 1000;
    ip.numSolverIterations = 12;
    ip.numInternalPgsIterations = 2;
    ip.normalizedAllowedLinearError = 0.00001;
    ip.normalizedPredictionDistance = 0.0002;
    ip.contact_natural_frequency = 240;
    ip.maxCcdSubsteps = 8;
    const stationary = addBoards(world, frame.parts, true);
    const rotating = addBoards(world, rotor.parts, false);
    assert.equal(
      world.bodies.len(),
      2,
      'one explicit frame and one glued rotor, never a welded whole mechanism',
    );
    assert.equal(
      world.colliders.len(),
      rotor.parts.length + frame.parts.length,
      'every manufactured board contributes a collider',
    );
    const expectedMass = rotor.parts.reduce(
      (sum, part) => sum + partArea(part) * part.thickness * DENSITY_KG_MM3,
      0,
    );
    assert.ok(
      Math.abs(rotating.body.mass() - expectedMass) < expectedMass * 1e-5,
      'mass must come from the actual board material volume',
    );
    let joint: RAPIER.RevoluteImpulseJoint | undefined;
    if (options.hinge) {
      joint = world.createImpulseJoint(
        RAPIER.JointData.revolute({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }),
        stationary.body,
        rotating.body,
        true,
      ) as RAPIER.RevoluteImpulseJoint;
      joint.setContactsEnabled(true);
      assert.equal(joint.contactsEnabled(), true, 'joint must not hide rotor/frame collision');
      // Declared virtual bench input, not a claim about a real wooden toy's motor torque.
      if (options.motor) {
        joint.configureMotorVelocity(2 * Math.PI, 100);
        joint.setMotorMaxForce(1000);
      }
    }
    if (options.velocity) {
      rotating.body.setLinvel(
        { x: options.velocity[0], y: options.velocity[1], z: options.velocity[2] },
        true,
      );
    }
    const durationSec = options.durationSec ?? 1;
    const steps = Math.ceil(durationSec / DT);
    let angleRad = 0;
    let previousAngle = 0;
    let maxTranslationMm = 0;
    let maxAxialMm = 0;
    let maxRadialMm = 0;
    let maxTiltRad = 0;
    for (let step = 0; step < steps; step++) {
      world.step();
      const p = rotating.body.translation();
      const q = rotating.body.rotation();
      assert.ok([p.x, p.y, p.z, q.x, q.y, q.z, q.w].every(Number.isFinite));
      const current = 2 * Math.atan2(q.z, q.w);
      const delta = current - previousAngle;
      angleRad += Math.atan2(Math.sin(delta), Math.cos(delta));
      previousAngle = current;
      const radial = Math.hypot(p.x - CENTER[0], p.y - CENTER[1]);
      const axial = Math.abs(p.z - CENTER[2]);
      maxTranslationMm = Math.max(maxTranslationMm, Math.hypot(radial, axial));
      maxRadialMm = Math.max(maxRadialMm, radial);
      maxAxialMm = Math.max(maxAxialMm, axial);
      maxTiltRad = Math.max(maxTiltRad, 2 * Math.asin(Math.min(1, Math.hypot(q.x, q.y))));
    }
    const finalParts = [...frame.parts, ...movedBoards(rotor.parts, rotating.body)];
    const finalSolids = inspectSolidIntersections({ parts: finalParts });
    assert.notEqual(finalSolids.status, 'error', 'contact quality must actually complete');
    const finalPosition = rotating.body.translation();
    const angularVelocity = rotating.body.angvel();
    assert.equal(JSON.stringify({ rotor, frame }), before, 'runtime poses may not rewrite design parts');
    return {
      assumption:
        'rigid bench-clamped frame; zero gravity isolates bearing DOFs and actual wall/collar contact',
      boardCount: finalParts.length,
      colliderCount: world.colliders.len(),
      bodyCount: world.bodies.len(),
      convexCellCount: stationary.convexCellCount + rotating.convexCellCount,
      steps,
      stepSec: DT,
      angleRad,
      maxTranslationMm,
      maxRadialMm,
      maxAxialMm,
      maxTiltRad,
      finalPosition: [finalPosition.x, finalPosition.y, finalPosition.z],
      angularVelocityZ: angularVelocity.z,
      maxFinalPenetrationMm: finalSolids.maxPenetrationMm ?? 0,
    };
  } finally {
    world.free();
  }
}

test('G0 all-board shaft revolves under one ideal input motor while bearing material contacts remain enabled', async (t) => {
  const result = await probe({ hinge: true, motor: true });
  assert.ok(result.angleRad > 5.5 && result.angleRad < 6.5, JSON.stringify(result));
  assert.ok(result.maxTranslationMm < 0.02, JSON.stringify(result));
  assert.ok(result.maxTiltRad < 0.001, JSON.stringify(result));
  assert.ok(Math.abs(result.angularVelocityZ - 2 * Math.PI) < 0.05, JSON.stringify(result));
  assert.ok(result.maxFinalPenetrationMm < 0.02, JSON.stringify(result));
  t.diagnostic(JSON.stringify(result));
});

test('G0 board and glue names never change the rotation or clamp constraint', async () => {
  const normal = await probe({ hinge: true, motor: true });
  const renamed = await probe({ hinge: true, motor: true, rename: true });
  assert.deepEqual(renamed, normal);
});

test('G0 without an ideal hinge actual board hole walls retain a lateral perturbation', async (t) => {
  const result = await probe({ velocity: [5, 0, 0], durationSec: 0.5 });
  assert.ok(result.maxRadialMm > 0.15 && result.maxRadialMm < 0.24, JSON.stringify(result));
  assert.ok(result.maxFinalPenetrationMm < 0.02, JSON.stringify(result));
  t.diagnostic(JSON.stringify(result));
});

test('G0 without an ideal hinge actual board collars retain an axial perturbation', async (t) => {
  const result = await probe({ velocity: [0, 0, 5], durationSec: 0.5 });
  assert.ok(result.maxAxialMm > 0.15 && result.maxAxialMm < 0.24, JSON.stringify(result));
  assert.ok(result.maxFinalPenetrationMm < 0.02, JSON.stringify(result));
  t.diagnostic(JSON.stringify(result));
});

test('G0 a missing left collar permits physical axial escape; a hinge cannot be used to hide this construction error', async (t) => {
  const result = await probe({ removeLeftCollar: true, velocity: [0, 0, 20], durationSec: 0.5 });
  assert.ok(
    result.maxAxialMm > 1,
    'missing collar must exceed the real 0.2 mm retention gap: ' + JSON.stringify(result),
  );
  t.diagnostic(JSON.stringify(result));
});

test('G0 filling the bearing holes is rejected as actual material overlap before simulation', () => {
  const { rotor, frame } = fixture();
  const supportIds = new Set(frame.supportPartIds);
  const solidFrame = frame.parts.map((part) => (supportIds.has(part.id) ? { ...part, holes: [] } : part));
  const report = inspectSolidIntersections({ parts: [...rotor.parts, ...solidFrame] });
  assert.equal(report.status, 'failed');
  assert.ok(report.pairs.some((pair) => supportIds.has(pair.partA) || supportIds.has(pair.partB)));
  assert.ok((report.maxPenetrationMm ?? 0) > 1);
});
