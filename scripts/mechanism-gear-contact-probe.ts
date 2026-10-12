import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type {Joint, Part, Vec3} from '../src/core/types';
import {localToWorld, partArea, partQuaternion, pointInRing, worldToLocal} from '../src/core/geometry';
import {generateBearingFrame, generateLaminatedShaft} from '../src/mechanics/board-components';
import {generateSpurGear} from '../src/mechanics/gear-profile';
import {convexPrisms} from '../src/physics/colliders';
import {inspectSolidIntersections} from '../src/manufacturing/solid-inspection';

const DENSITY = 700 / 1000 ** 3;
let initialization: Promise<void> | undefined;
export interface GearContactProbeOptions {
  stepSec?: number;
  durationSec?: number;
  inputRpm?: number;
  separated?: boolean;
  contactFrequencyHz?: number;
  materialSampleStride?: number;
  friction?: number;
  motorGain?: number;
}

export function gearContactFixture(separated = false, wrongPhase = false) {
  const setups = [{prefix: 'CONTACT-A', teeth: 20, center: [0, 70, 0] as Vec3, phase: 0},
    {prefix: 'CONTACT-B', teeth: 40, center: [separated ? 70 : 60, 70, 0] as Vec3, phase: Math.PI + (wrongPhase ? 0 : Math.PI / 40)}];
  return setups.map(setup => {
    const context = {...setup, stockId: 'g0-wood-3mm', materialId: 'g0-wood', thicknessMm: 3};
    const rotor = generateLaminatedShaft(context, {diameterMm: 12, layerCount: 10, collarDiameterMm: 20});
    const frame = generateBearingFrame({...context, prefix: setup.prefix + '-FRAME'}, {shaftDiameterMm: 12, radialClearanceMm: .2,
      shaftLengthMm: 30, axialClearanceMm: .2, supportWidthMm: 40, supportHeightMm: setup.teeth === 40 ? 96 : 54, baseWidthMm: 40, baseDepthMm: 70});
    const profile = generateSpurGear({teeth: setup.teeth, moduleMm: 2, boreDiameterMm: 12.4, backlashMm: .12});
    const gear: Part = {id: setup.prefix + '-GEAR', code: setup.prefix + '-GEAR', name: `${setup.teeth} tooth manufactured gear`,
      outline: profile.outline, holes: profile.holes, thickness: 3, stockId: context.stockId, materialId: context.materialId,
      position: [setup.center[0], setup.center[1], 19.5], rotation: [0, 0, setup.phase * 180 / Math.PI],
      moduleId: null, visible: true, locked: false, notes: 'Nominal generated tooth profile; not an ideal gear ratio constraint.'};
    const collar = rotor.parts.find(part => part.id === rotor.collarPartIds[1])!;
    const glueWorld = localToWorld(gear, [8, 0, -1.5]);
    const glue: Joint = {id: setup.prefix + '-GEAR-GLUE', name: 'explicit gear annular face glue', type: 'glue',
      partA: collar.id, partB: gear.id, anchorA: worldToLocal(collar, glueWorld), anchorB: [8, 0, -1.5], clearance: 0,
      notes: 'Only the real collar/gear annulus is glued; no bearing or other gear is fixed.'};
    rotor.parts.push(gear); rotor.glueJoints.push(glue);
    return {...setup, rotor, frame, gear};
  });
}

function verifyGlue(parts: Part[], joints: Joint[]) {
  const byId = new Map(parts.map(part => [part.id, part])), parents = new Map(parts.map(part => [part.id, part.id]));
  const root = (id: string): string => parents.get(id) === id ? id : root(parents.get(id)!);
  for (const joint of joints) {
    assert.equal(joint.type, 'glue');
    const a = byId.get(joint.partA), b = byId.get(joint.partB); assert.ok(a && b);
    const wa = localToWorld(a, joint.anchorA), wb = localToWorld(b, joint.anchorB);
    assert.ok(Math.hypot(...wa.map((value, axis) => value - wb[axis])) < 1e-7);
    for (const [part, anchor] of [[a, joint.anchorA], [b, joint.anchorB]] as const) {
      assert.ok(Math.abs(anchor[2]) <= part.thickness / 2 + 1e-7);
      assert.ok(pointInRing([anchor[0], anchor[1]], part.outline) >= 0);
      assert.ok(part.holes.every(hole => pointInRing([anchor[0], anchor[1]], hole) <= 0));
    }
    parents.set(root(a.id), root(b.id));
  }
  assert.equal(new Set(parts.map(part => root(part.id))).size, 1, 'the actual glue graph, not a name heuristic, defines each fixed component');
}

function addAssembly(world: RAPIER.World, center: Vec3, parts: Part[], joints: Joint[], fixed: boolean, friction: number) {
  verifyGlue(parts, joints);
  const body = world.createRigidBody((fixed ? RAPIER.RigidBodyDesc.fixed() : RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setCcdEnabled(true)).setTranslation(...center));
  const colliders = new Map<string, RAPIER.Collider>(); let convexCellCount = 0;
  for (const part of parts) {
    const cells = convexPrisms(part, 1).map(vertices => {
      const desc = RAPIER.ColliderDesc.convexHull(vertices); assert.ok(desc); return desc.shape;
    });
    convexCellCount += cells.length;
    const collider = cells.length === 1 ? new RAPIER.ColliderDesc(cells[0]) : RAPIER.ColliderDesc.compound(cells,
      cells.map(() => ({x: 0, y: 0, z: 0})), cells.map(() => ({x: 0, y: 0, z: 0, w: 1})));
    colliders.set(part.id, world.createCollider(collider.setTranslation(...part.position.map((value, axis) => value - center[axis]) as Vec3)
      .setRotation(partQuaternion(part)).setDensity(DENSITY).setFriction(friction).setRestitution(0).setContactSkin(0), body));
  }
  body.recomputeMassPropertiesFromColliders();
  const nominalMass = parts.reduce((sum, part) => sum + partArea(part) * part.thickness * DENSITY, 0);
  const relativeMassError = fixed ? 0 : Math.abs(body.mass() - nominalMass) / nominalMass;
  if (!fixed) assert.ok(relativeMassError < .001, JSON.stringify({mass: body.mass(), nominalMass, relativeMassError}));
  return {body, colliders, convexCellCount, nominalMass, relativeMassError};
}

function rotatedPart(part: Part, center: Vec3, body: RAPIER.RigidBody): Part {
  const rotation = body.rotation(), translation = body.translation(), q = new THREE.Quaternion(rotation.x, rotation.y, rotation.z, rotation.w);
  const position = new THREE.Vector3(...part.position).sub(new THREE.Vector3(...center)).applyQuaternion(q)
    .add(new THREE.Vector3(translation.x, translation.y, translation.z));
  const angles = new THREE.Euler().setFromQuaternion(q.multiply(partQuaternion(part)), 'XYZ');
  return {...part, position: position.toArray() as Vec3, rotation: [angles.x, angles.y, angles.z].map(THREE.MathUtils.radToDeg) as Vec3};
}

export function exactPrismFaces(vertices: Float32Array) {
  const count = vertices.length / 6, faces: number[] = [];
  for (let i = 1; i < count - 1; i++) faces.push(0, i + 1, i, count, count + i, count + i + 1);
  for (let i = 0; i < count; i++) {const j = (i + 1) % count; faces.push(i, j, count + j, i, count + j, count + i);}
  return new Uint32Array(faces);
}

/** Volume-only isolate: same convex prisms, hull computation versus explicit faces. */
export async function compareGearPrismVolumes() {
  await (initialization ??= RAPIER.init());
  const results = [];
  for (const setup of gearContactFixture()) {
    const nominalVolumeMm3 = partArea(setup.gear) * setup.gear.thickness, prisms = convexPrisms(setup.gear, 1);
    const volumes = {hull: 0, mesh: 0};
    for (const kind of ['hull', 'mesh'] as const) {
      const world = new RAPIER.World({x: 0, y: 0, z: 0});
      try {
        const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic());
        for (const vertices of prisms) {
          const desc = kind === 'hull' ? RAPIER.ColliderDesc.convexHull(vertices) : RAPIER.ColliderDesc.convexMesh(vertices, exactPrismFaces(vertices));
          assert.ok(desc, `${kind} must accept the actual convex prism`);
          volumes[kind] += world.createCollider(desc.setDensity(DENSITY), body).volume();
        }
      } finally {world.free();}
    }
    results.push({teeth: setup.teeth, convexCellCount: prisms.length, nominalVolumeMm3, hullVolumeMm3: volumes.hull, meshVolumeMm3: volumes.mesh,
      hullRelativeError: Math.abs(volumes.hull - nominalVolumeMm3) / nominalVolumeMm3,
      meshRelativeError: Math.abs(volumes.mesh - nominalVolumeMm3) / nominalVolumeMm3});
  }
  return results;
}

/** Real contact-only output: no gear-ratio joint and no output position/velocity writes. */
export async function runGearContactProbe(options: GearContactProbeOptions = {}) {
  const started = performance.now(); await (initialization ??= RAPIER.init());
  const setups = gearContactFixture(options.separated), snapshot = JSON.stringify(setups);
  const nominal = inspectSolidIntersections({parts: setups.flatMap(setup => [...setup.rotor.parts, ...setup.frame.parts])});
  assert.equal(nominal.status, 'passed', JSON.stringify(nominal.diagnostics));
  const world = new RAPIER.World({x: 0, y: 0, z: 0});
  try {
    const stepSec = options.stepSec ?? 1 / 480, durationSec = options.durationSec ?? 2.2, inputRpm = options.inputRpm ?? 60;
    const friction = options.friction ?? .3;
    const ip = world.integrationParameters;
    ip.dt = stepSec; ip.lengthUnit = 1000; ip.numSolverIterations = 12; ip.numInternalPgsIterations = 2;
    ip.normalizedAllowedLinearError = .00001; ip.normalizedPredictionDistance = .0002;
    const contactFrequencyHz = options.contactFrequencyHz ?? 240;
    ip.contact_natural_frequency = contactFrequencyHz; ip.maxCcdSubsteps = 8;
    const records = setups.map(setup => {
      const frame = addAssembly(world, setup.center, setup.frame.parts, setup.frame.glueJoints, true, friction);
      const rotor = addAssembly(world, setup.center, setup.rotor.parts, setup.rotor.glueJoints, false, friction);
      const joint = world.createImpulseJoint(RAPIER.JointData.revolute({x: 0, y: 0, z: 0}, {x: 0, y: 0, z: 0}, {x: 0, y: 0, z: 1}), frame.body, rotor.body, true) as RAPIER.RevoluteImpulseJoint;
      joint.setContactsEnabled(true); assert.ok(joint.contactsEnabled());
      return {setup, frame, rotor, joint, angleRad: 0, previousAngle: 0, maxTranslationMm: 0, maxTiltRad: 0,
        pose: {translation: [...setup.center] as number[], rotation: [0, 0, 0, 1]}};
    });
    const motorGain = options.motorGain ?? 100;
    records[0].joint.configureMotorVelocity(inputRpm * 2 * Math.PI / 60, motorGain);
    records[0].joint.setMotorMaxForce(1000);
    assert.equal(world.bodies.len(), 4); assert.equal(world.colliders.len(), 32);
    const steps = Math.ceil(durationSec / stepSec);
    let maxContactPenetrationMm = 0, deepestContactTimeSec = 0, deepestContactPair: string[] = [], deepestContactSubshapes: number[] = [], gearContactSteps = 0, maxPhaseErrorRad = 0;
    let deepestContact: null | {normal: number[];localPoint1: number[] | null;localPoint2: number[] | null;featureId1: number;featureId2: number;flipped: boolean;bodyStates: {partId: string;angleRad: number;translation: number[];rotation: number[]}[]} = null;
    let maxSampledMaterialPenetrationMm = 0, independentMaterialSamples = 0, firstNonFiniteStep: number | null = null;
    const gears = records.map(record => record.rotor.colliders.get(record.setup.gear.id)!);
    const allColliders = records.flatMap(record => [...record.frame.colliders.values(), ...record.rotor.colliders.values()]);
    const colliderIds = new Map(records.flatMap(record => [...record.frame.colliders.entries(), ...record.rotor.colliders.entries()]).map(([id, collider]) => [collider.handle, id]));
    for (let step = 1; step <= steps; step++) {
      world.step();
      for (const record of records) {
        const p = record.rotor.body.translation(), q = record.rotor.body.rotation();
        if (![p.x, p.y, p.z, q.x, q.y, q.z, q.w].every(Number.isFinite)) {firstNonFiniteStep = step; break;}
        const current = 2 * Math.atan2(q.z, q.w), delta = current - record.previousAngle;
        record.angleRad += Math.atan2(Math.sin(delta), Math.cos(delta)); record.previousAngle = current;
        record.pose = {translation: [p.x, p.y, p.z], rotation: [q.x, q.y, q.z, q.w]};
        record.maxTranslationMm = Math.max(record.maxTranslationMm, Math.hypot(...record.setup.center.map((value, axis) => [p.x, p.y, p.z][axis] - value)));
        record.maxTiltRad = Math.max(record.maxTiltRad, 2 * Math.asin(Math.min(1, Math.hypot(q.x, q.y))));
      }
      if (firstNonFiniteStep !== null) break;
      if (!options.separated) maxPhaseErrorRad = Math.max(maxPhaseErrorRad, Math.abs(records[1].angleRad + records[0].angleRad / 2));
      let contactThisStep = false;
      world.contactPair(gears[0], gears[1], manifold => {if (manifold.numContacts() > 0) contactThisStep = true;});
      if (contactThisStep) gearContactSteps++;
      // Every reported external contact at every integration step is measured.
      // No mutating world call occurs while a WASM manifold is borrowed.
      const contactPairs: Array<[RAPIER.Collider, RAPIER.Collider]> = [];
      for (const collider of allColliders) world.contactPairsWith(collider, other => {if (other.handle > collider.handle) contactPairs.push([collider, other]);});
      // Finish the narrow-phase callback before making another WASM query.
      for (const [collider, other] of contactPairs) world.contactPair(collider, other, (manifold, flipped) => {
          for (let contact = 0; contact < manifold.numContacts(); contact++) {
            const penetration = Math.max(0, -manifold.contactDist(contact));
            if (penetration > maxContactPenetrationMm) {
              maxContactPenetrationMm = penetration; deepestContactTimeSec = step * stepSec;
              deepestContactPair = [colliderIds.get(collider.handle)!, colliderIds.get(other.handle)!];
              deepestContactSubshapes = [manifold.subshape1(), manifold.subshape2()];
              const normal = manifold.normal(), point1 = manifold.localContactPoint1(contact), point2 = manifold.localContactPoint2(contact);
              deepestContact = {normal: [normal.x, normal.y, normal.z], localPoint1: point1 ? [point1.x, point1.y, point1.z] : null,
                localPoint2: point2 ? [point2.x, point2.y, point2.z] : null, featureId1: manifold.contactFid1(contact), featureId2: manifold.contactFid2(contact), flipped,
                bodyStates: records.map(record => ({partId: record.setup.gear.id, angleRad: record.angleRad,
                  translation: [...record.pose.translation], rotation: [...record.pose.rotation]}))};
            }
          }
      });
      // Independent checks are deliberately labeled sampled, not continuous certification.
      // Root's separate sweep gate provides whole-cycle geometry certification.
      if (step % (options.materialSampleStride ?? 24) === 0 || step === steps) {
        const materials = records.map(record => rotatedPart(record.setup.gear, record.setup.center, record.rotor.body));
        const inspection = inspectSolidIntersections({parts: materials});
        assert.notEqual(inspection.status, 'error'); independentMaterialSamples++;
        maxSampledMaterialPenetrationMm = Math.max(maxSampledMaterialPenetrationMm, inspection.maxPenetrationMm ?? 0);
      }
    }
    assert.equal(JSON.stringify(setups), snapshot);
    const [input, output] = records, outputVelocity = output.rotor.body.angvel(), inputVelocity = input.rotor.body.angvel();
    const final = inspectSolidIntersections({parts: records.flatMap(record => [...record.setup.frame.parts,
      ...record.setup.rotor.parts.map(part => rotatedPart(part, record.setup.center, record.rotor.body))])});
    assert.notEqual(final.status, 'error');
    const expectedInputAngleRad = inputRpm * 2 * Math.PI / 60 * steps * stepSec;
    const problems: string[] = [];
    if (firstNonFiniteStep !== null) problems.push('NON_FINITE_BODY_STATE');
    if (maxContactPenetrationMm > .02) problems.push('CONTACT_PENETRATION');
    if (maxSampledMaterialPenetrationMm > .02 || (final.maxPenetrationMm ?? 0) > .02) problems.push('MATERIAL_PENETRATION');
    if (Math.max(...records.map(record => record.maxTranslationMm)) > .02 || Math.max(...records.map(record => record.maxTiltRad)) > .001) problems.push('BEARING_CONSTRAINT_DRIFT');
    if (!options.separated && gearContactSteps === 0) problems.push('NO_ACTUAL_GEAR_CONTACT');
    return {assumptions: 'Two manufactured frames bench-clamped; zero gravity; one finite virtual input motor; output exclusively material contact',
      physicsReliability: problems.length ? 'failed' as const : 'passed' as const, problems,
      acceptance: 'diagnostic only; sampled independent materials and reported contact distances do not certify continuous motion or practical manufacture',
      engineVersion: RAPIER.version(), stepSec, contactFrequencyHz, friction, motorGain, durationSec: steps * stepSec, steps, inputRpm, separated: !!options.separated,
      boardCount: allColliders.length, bodyCount: world.bodies.len(), colliderCount: world.colliders.len(),
      convexCellCount: records.reduce((sum, record) => sum + record.frame.convexCellCount + record.rotor.convexCellCount, 0),
      maxRotorMassRelativeError: Math.max(...records.map(record => record.rotor.relativeMassError)),
      inputAngleRad: input.angleRad, expectedInputAngleRad, outputAngleRad: output.angleRad, actualRatio: output.angleRad / input.angleRad,
      expectedRatio: options.separated ? null : -.5, outputAngularVelocity: outputVelocity.z, maxPhaseErrorRad,
      inputAngularVelocity: inputVelocity.z,
      motorTracking: {targetAngularVelocity: inputRpm * 2 * Math.PI / 60, finalAngularVelocity: inputVelocity.z,
        achievedFraction: Math.abs(inputVelocity.z / (inputRpm * 2 * Math.PI / 60)),
        startupIncluded: true, constantSpeedTravelFraction: Math.abs(input.angleRad / expectedInputAngleRad),
        note: 'Finite motor acceleration is reported separately; ideal target-speed travel is not a physical transmission reliability requirement.'},
      maxConstraintTranslationMm: Math.max(...records.map(record => record.maxTranslationMm)),
      maxConstraintTiltRad: Math.max(...records.map(record => record.maxTiltRad)),
      gearContactSteps, maxContactPenetrationMm, deepestContactTimeSec, deepestContactPair, deepestContactSubshapes, deepestContact, independentMaterialSamples,
      maxSampledMaterialPenetrationMm, finalMaterialPenetrationMm: final.maxPenetrationMm ?? 0,
      firstNonFiniteStep, elapsedMs: performance.now() - started};
  } finally {world.free();}
}

if (process.argv[1]?.replaceAll('\\', '/').endsWith('/mechanism-gear-contact-probe.ts')) {
  if (process.argv.includes('--volume')) console.log(JSON.stringify(await compareGearPrismVolumes(), null, 2));
  else {
    const stepSec = Number(process.argv[2]) || 1 / 480, durationSec = Number(process.argv[3]) || 2.2;
    const contactFrequencyHz = Number(process.argv[4]) || 240;
    const inputRpm = Number(process.argv[5]) || 60;
    const friction = process.argv[6] === undefined ? .3 : Number(process.argv[6]);
    const motorGain = process.argv[7] === undefined ? 100 : Number(process.argv[7]);
    console.log(JSON.stringify(await runGearContactProbe({stepSec, durationSec, contactFrequencyHz, inputRpm, friction, motorGain, separated: process.argv.includes('--separated')}), null, 2));
  }
}
