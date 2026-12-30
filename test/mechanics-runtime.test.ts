import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import type { Part, Project, Vec3 } from '../src/core/types';
import { createProject } from '../src/core/defaults';
import { localToWorld, partQuaternion, worldToLocal } from '../src/core/geometry';
import { DEFAULT_MANUFACTURING } from '../src/manufacturing/model';
import { createEmptyMechanics } from '../src/mechanics/model';
import { geometryDigest, stampGeneratedGear } from '../src/mechanics/generation-stamp';
import {
  generateBoardMechanismModule,
  type BoardModuleRecipeInput,
  type GeneratedBoardModuleGeometry,
} from '../src/mechanics/board-modules';
import {
  prepareMechanismRuntime,
  prepareIsolatedMechanismRuntime,
  invalidateMechanismRuntimeCache,
  mechanismRuntimeCacheStats,
} from '../src/mechanics/runtime';
import { gearContactFixture } from './fixtures/mechanism-contact';
import { EditorEngine } from '../src/core/engine';
import { createGearMechanismDemo } from '../src/io/gear-demo';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';
import { inspectMechanismMotion } from '../src/mechanics/motion-inspection';
import { createMechanismPlayback } from '../src/editor/mechanism-playback';

test.afterEach(() => invalidateMechanismRuntimeCache());
const v = (point: Vec3) => new THREE.Vector3(...point);
const localDirection = (part: Part, direction: THREE.Vector3): Vec3 =>
  direction.clone().applyQuaternion(partQuaternion(part).invert()).toArray() as Vec3;
const near = (actual: number, expected: number, tolerance = 1e-8) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
const sameQuaternion = (a: THREE.Quaternion, b: THREE.Quaternion) => {
  const sign = a.dot(b) >= 0 ? 1 : -1;
  for (const key of ['x', 'y', 'z', 'w'] as const) {
    near(a[key], sign * b[key], 1e-10);
  }
};

async function pairedFixture(): Promise<Project> {
  const project = createProject('verified runtime pair');
  const fixture = gearContactFixture();
  project.materials[0].id = 'g0-wood';
  project.materials[0].type = 'wood';
  project.stocks = [
    {
      id: 'g0-wood-3mm',
      name: '3mm wood',
      manufacturing: { ...DEFAULT_MANUFACTURING, materialThickness: 3, materialName: '3mm wood' },
    },
  ];
  project.parts = fixture.flatMap((item) => [...item.rotor.parts, ...item.frame.parts]);
  project.joints = fixture.flatMap((item) => [...item.rotor.glueJoints, ...item.frame.glueJoints]);
  const data = (project.mechanics = createEmptyMechanics());
  for (const [index, item] of fixture.entries()) {
    const suffix = String(index);
    const rotor = item.rotor.parts[0];
    const frame = item.frame.parts[0];
    const direction = new THREE.Vector3(0, 0, 1);
    data.bodies.push(
      {
        id: `rotor-${suffix}`,
        name: 'Actual glued rotor',
        role: 'rotor',
        partIds: item.rotor.parts.map((part) => part.id),
        referencePartId: rotor.id,
        fixedSourceJointIds: item.rotor.glueJoints.map((joint) => joint.id),
      },
      {
        id: `frame-${suffix}`,
        name: 'Actual board support',
        role: 'frame',
        partIds: item.frame.parts.map((part) => part.id),
        referencePartId: frame.id,
        fixedSourceJointIds: item.frame.glueJoints.map((joint) => joint.id),
      },
    );
    data.shafts.push({
      id: `shaft-${suffix}`,
      name: 'True shaft',
      bodyId: `rotor-${suffix}`,
      axis: {
        originMm: worldToLocal(rotor, item.center),
        axisUnit: localDirection(rotor, direction),
        zeroDirectionUnit: localDirection(rotor, new THREE.Vector3(1, 0, 0)),
      },
      journalPartIds: item.rotor.shaftPartIds,
      corePartIds: [],
      hubPartIds: [item.gear.id],
      collarPartIds: item.rotor.collarPartIds,
      initialAngleRad: 0,
    });
    data.gears.push({
      id: `gear-${suffix}`,
      name: 'Actual manufactured gear',
      type: 'external-spur',
      partId: item.gear.id,
      shaftId: `shaft-${suffix}`,
      phaseRad: item.phase,
      parameters: {
        teeth: item.teeth,
        moduleMm: 2,
        pressureAngleDeg: 20,
        profileShift: 0,
        backlashMm: 0.12,
        boreDiameterMm: 12.4,
        chordToleranceMm: 0.01,
      },
      generation: await stampGeneratedGear(item.gear, {
        teeth: item.teeth,
        moduleMm: 2,
        boreDiameterMm: 12.4,
        backlashMm: 0.12,
      }),
    });
    data.motionJoints.push({
      id: `bearing-${suffix}`,
      name: 'Explicit bearing',
      type: 'revolute',
      bodyAId: `frame-${suffix}`,
      bodyBId: `rotor-${suffix}`,
      anchorAmm: worldToLocal(frame, item.center),
      anchorBmm: worldToLocal(rotor, item.center),
      axisAUnit: localDirection(frame, direction),
      axisBUnit: localDirection(rotor, direction),
      limitsRad: null,
      bearingSeats: item.frame.supportPartIds.map((supportPartId) => ({
        supportPartId,
        holeIndex: 0,
        journalPartIds: item.rotor.shaftPartIds,
        radialClearanceMm: 0.2,
      })),
      axialStops: item.rotor.collarPartIds.map((movingPartId, stop) => ({
        direction: stop ? 'positive' : 'negative',
        movingPartId,
        supportPartId: item.frame.supportPartIds[stop],
        allowanceMm: 0.2,
      })),
    });
  }
  const output = fixture[1];
  const decal: Part = {
    ...output.gear,
    id: 'off-axis-board',
    code: 'OFF',
    name: 'Real glued off-axis board',
    outline: [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ],
    holes: [],
    position: [72, 70, 22.5],
    rotation: [0, 0, 0],
  };
  project.parts.push(decal);
  const world = localToWorld(decal, [0, 0, -1.5]);
  project.joints.push({
    id: 'off-axis-glue',
    name: 'Actual face glue',
    type: 'glue',
    partA: output.gear.id,
    partB: decal.id,
    anchorA: worldToLocal(output.gear, world),
    anchorB: [0, 0, -1.5],
    clearance: 0,
    notes: '',
  });
  data.bodies[2].partIds.push(decal.id);
  data.bodies[2].fixedSourceJointIds.push('off-axis-glue');
  data.meshes.push({
    id: 'mesh',
    name: 'Declared external mesh',
    type: 'external',
    gearAId: 'gear-0',
    gearBId: 'gear-1',
    phaseSumRad: fixture[1].teeth * fixture[1].phase,
  });
  data.drives.push({
    id: 'drive',
    name: 'Finite hand input',
    type: 'revolute-velocity',
    shaftId: 'shaft-0',
    jointId: 'bearing-0',
    angularVelocityRadPerSec: 2 * Math.PI,
    torqueLimitNmm: 2,
  });
  data.requiredFeatures = ['external-spur', 'board-shaft'];
  data.mechanisms.push({
    id: 'pair',
    name: 'Two real board gears',
    bodyIds: data.bodies.map((body) => body.id),
    shaftIds: data.shafts.map((shaft) => shaft.id),
    gearIds: data.gears.map((gear) => gear.id),
    meshIds: ['mesh'],
    motionJointIds: data.motionJoints.map((joint) => joint.id),
    driveIds: ['drive'],
    sliderCrankIds: [],
    generatedModuleIds: [],
    frameBodyIds: ['frame-0', 'frame-1'],
  });
  return project;
}

test('runtime rotates every fixed member about the actual world axis and never repeats a gear design phase', async () => {
  const project = await pairedFixture();
  const before = JSON.stringify(project);
  const runtime = await prepareMechanismRuntime(project, 'pair');
  const state = runtime.sampleAtInputAngle(Math.PI / 3);
  const outputPart = project.parts.find((part) => part.id === 'CONTACT-B-GEAR')!;
  const pose = state.poses.get(outputPart.id)!;
  const expected = new THREE.Quaternion()
    .setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 6)
    .multiply(partQuaternion(outputPart));
  sameQuaternion(new THREE.Quaternion(...pose.quaternion), expected);
  const off = state.poses.get('off-axis-board')!;
  near(off.position[0], 60 + 12 * Math.cos(-Math.PI / 6));
  near(off.position[1], 70 + 12 * Math.sin(-Math.PI / 6));
  near(off.position[2], 22.5);
  near(state.shafts.find((shaft) => shaft.id === 'shaft-0')!.rpm, 60);
  near(state.shafts.find((shaft) => shaft.id === 'shaft-1')!.rpm, -30);
  assert.equal(state.model, 'ideal-kinematics');
  assert.equal(JSON.stringify(project), before);
  const reset = runtime.reset().poses.get(outputPart.id)!;
  sameQuaternion(new THREE.Quaternion(...reset.quaternion), partQuaternion(outputPart));
});

test('a gear-only affine full-cycle certificate cannot bypass finite bearing rotation limits', async () => {
  const project = await pairedFixture();
  const input = project.mechanics!.motionJoints.find((joint) => joint.id === 'bearing-0')!;
  if (input.type !== 'revolute') {
    throw new Error('fixture');
  }
  input.limitsRad = [-1, 1];
  const runtime = await prepareMechanismRuntime(project, 'pair');
  const limits = runtime.certifyAngularLimits(0, 4 * Math.PI);
  assert.equal(limits.status, 'incomplete');
  assert.equal(limits.constraints[0].certified, false);
  near(limits.constraints[0].boundedRelativeAngleRad[1], 4 * Math.PI);
  const result = await inspectMechanismMotion(project, 'pair');
  assert.equal(result.status, 'incomplete');
  assert.equal(result.completeCycleCertified, false);
  assert.equal(result.visitedIntervals, 0);
  assert.match(result.reason!, /限位/);
  runtime.dispose();
  input.limitsRad = [-4 * Math.PI, 4 * Math.PI];
  project.revision++;
  const allowed = await prepareMechanismRuntime(project, 'pair');
  assert.equal(allowed.certifyAngularLimits(0, 4 * Math.PI).status, 'passed');
  assert.equal(allowed.certifyAngularLimits(0, -4 * Math.PI).status, 'passed');
});

test('arbitrary common three-dimensional placement preserves fixed parallel world axes and axial layer offsets', async () => {
  const project = await pairedFixture();
  const placement = partQuaternion({ rotation: [47, 17, -29] });
  const translation = new THREE.Vector3(100, -20, 40);
  for (const part of project.parts) {
    part.position = v(part.position).applyQuaternion(placement).add(translation).toArray() as Vec3;
    const q = placement.clone().multiply(partQuaternion(part));
    const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
    part.rotation = [e.x, e.y, e.z].map(THREE.MathUtils.radToDeg) as Vec3;
  }
  const source = project.parts.find((part) => part.id === 'off-axis-board')!;
  const axis = new THREE.Vector3(0, 0, 1).applyQuaternion(placement);
  const center = new THREE.Vector3(60, 70, 0).applyQuaternion(placement).add(translation);
  const runtime = await prepareMechanismRuntime(project, 'pair');
  const pose = runtime.sampleAtInputAngle(0.7).poses.get(source.id)!;
  const rotation = new THREE.Quaternion().setFromAxisAngle(axis, -0.35);
  const expected = v(source.position).sub(center).applyQuaternion(rotation).add(center);
  near(v(pose.position).distanceTo(expected), 0);
  sameQuaternion(new THREE.Quaternion(...pose.quaternion), rotation.multiply(partQuaternion(source)));
});

test('prepare caches geometry/glue verification once per exact revision and sampling keeps returned snapshots independent', async () => {
  const project = await pairedFixture();
  const before = mechanismRuntimeCacheStats().preparationsStarted;
  const first = await prepareMechanismRuntime(project, 'pair');
  const second = await prepareMechanismRuntime(JSON.parse(JSON.stringify(project)), 'pair');
  assert.equal(first, second);
  assert.equal(mechanismRuntimeCacheStats().preparationsStarted, before + 1);
  const sample = first.sample(0);
  const original = JSON.stringify([...sample.poses]);
  for (let i = 0; i < 120; i++) {
    first.sample(i / 60);
  }
  assert.equal(JSON.stringify([...sample.poses]), original);
  project.revision++;
  const replacement = await prepareMechanismRuntime(project, 'pair');
  assert.notEqual(replacement, first);
  assert.equal(first.disposed, true);
  assert.throws(() => first.sample(0), /已关闭/);
  assert.equal(mechanismRuntimeCacheStats().entries, 1);
  invalidateMechanismRuntimeCache(project.id);
  assert.equal(replacement.disposed, true);
  assert.equal(mechanismRuntimeCacheStats().entries, 0);
});

test('an unrelated unbound draft and unused image data cannot block or be cloned into selected runtime sampling', async () => {
  const project = await pairedFixture();
  const unused = { ...project.parts[0], id: 'unused-cut-part', code: 'UNUSED' };
  project.parts.push(unused);
  project.mechanics!.gears.push({
    ...project.mechanics!.gears[0],
    id: 'unrelated-draft-gear',
    partId: unused.id,
    shaftId: null,
    generation: { ...project.mechanics!.gears[0].generation, geometryDigest: '0'.repeat(64) },
  });
  project.assets.push({
    id: 'unused-image',
    name: 'Unreferenced image',
    mime: 'image/png',
    dataUrl: 'data:image/png;base64,' + 'A'.repeat(1024 * 1024),
  });
  const before = JSON.stringify(project);
  const runtime = await prepareMechanismRuntime(project, 'pair');
  for (let i = 0; i < 60; i++) {
    assert.equal(runtime.sample(i / 60).poses.has(unused.id), false);
  }
  assert.equal(JSON.stringify(project), before);
});

test('an export snapshot owns an isolated runtime that live editor invalidation cannot dispose', async () => {
  const project = await pairedFixture();
  const live = await prepareMechanismRuntime(project, 'pair');
  const isolated = await prepareIsolatedMechanismRuntime(JSON.parse(JSON.stringify(project)), 'pair');
  assert.notEqual(isolated, live);
  invalidateMechanismRuntimeCache(project.id);
  assert.equal(live.disposed, true);
  assert.equal(isolated.disposed, false);
  near(isolated.sample(1).shafts.find((shaft) => shaft.id === 'shaft-1')!.rpm, -30);
  isolated.dispose();
  assert.throws(() => isolated.sample(1), /已关闭/);
});

test('real playback cancellation and a new start invalidate a pending cached prepare without disposing the successor', async () => {
  const project = await pairedFixture();
  const before = JSON.stringify(project);
  const presented: import('../src/mechanics/unified-runtime').UnifiedMechanismSample[] = [];
  const controller = createMechanismPlayback({
    getProject: () => project,
    blocked: () => true,
    present: (value) => {
      if (value) {
        presented.push(value);
      }
    },
    requestFrame: () => 1,
    cancelFrame: () => {},
  });
  const first = controller.start('pair');
  await Promise.resolve();
  assert.equal(mechanismRuntimeCacheStats().entries, 1);
  const second = controller.start('pair', { direction: -1 });
  await Promise.all([first, second]);
  assert.equal(controller.state.status, 'playing');
  assert.equal(controller.state.direction, -1);
  near(controller.state.sample!.shafts[0].rpm, -60);
  assert.equal(mechanismRuntimeCacheStats().entries, 1);
  assert.equal(presented.length, 1);
  controller.pause();
  assert.equal(controller.state.sample!.shafts[0].rpm, 0);
  controller.reset();
  assert.equal(mechanismRuntimeCacheStats().entries, 0);
  assert.equal(JSON.stringify(project), before);
  controller.dispose();
});

test('real hash, glue surface, nonparallel axes and incompatible same-body shafts reject rather than animate a fake rigid assembly', async () => {
  const wrongHash = await pairedFixture();
  wrongHash.mechanics!.gears[0].generation.geometryDigest = '0'.repeat(64);
  await assert.rejects(prepareMechanismRuntime(wrongHash, 'pair'), /摘要不一致/);
  const badGlue = await pairedFixture();
  badGlue.joints.find((joint) => joint.id === 'off-axis-glue')!.anchorB = [0, 0, 0];
  await assert.rejects(prepareMechanismRuntime(badGlue, 'pair'), /真实材料胶面/);
  const tilted = await pairedFixture();
  tilted.mechanics!.shafts[1].axis.axisUnit = [0, 1, 0];
  tilted.mechanics!.shafts[1].axis.zeroDirectionUnit = [1, 0, 0];
  (tilted.mechanics!.motionJoints[1] as any).axisBUnit = [0, 1, 0];
  await assert.rejects(prepareMechanismRuntime(tilted, 'pair'), /不平行/);
  const conflict = await pairedFixture();
  const duplicate = {
    ...conflict.mechanics!.shafts[0],
    id: 'off-axis-shaft',
    axis: { ...conflict.mechanics!.shafts[0].axis, originMm: [2, 0, 13.5] as Vec3 },
  };
  conflict.mechanics!.shafts.push(duplicate);
  conflict.mechanics!.mechanisms[0].shaftIds.push(duplicate.id);
  await assert.rejects(prepareMechanismRuntime(conflict, 'pair'), /不共轴/);
});

test('coaxial shaft aliases on one rigid body remain one rotation rather than becoming a disconnected phantom DOF', async () => {
  const project = await pairedFixture();
  const original = project.mechanics!.shafts[0];
  project.mechanics!.shafts.push({ ...original, id: 'coaxial-alias', initialAngleRad: 0.2 });
  project.mechanics!.mechanisms[0].shaftIds.push('coaxial-alias');
  const runtime = await prepareMechanismRuntime(project, 'pair');
  const sampled = runtime.sampleAtInputAngle(0.4);
  near(sampled.shafts.find((shaft) => shaft.id === 'coaxial-alias')!.angleRad, 0.6);
  near(sampled.shafts.find((shaft) => shaft.id === 'coaxial-alias')!.rpm, 60);
});

async function sliderFixture(): Promise<Project> {
  const project = await pairedFixture();
  const data = project.mechanics!;
  const mechanism = data.mechanisms[0];
  const rotor = data.bodies.find((body) => body.id === 'rotor-1')!;
  const source = project.parts.find((part) => part.id === 'CONTACT-B-GEAR')!;
  const install = async (
    prefix: string,
    center: Vec3,
    recipe: BoardModuleRecipeInput,
  ): Promise<GeneratedBoardModuleGeometry> => {
    const geometry = generateBoardMechanismModule(
      { prefix, center, stockId: 'g0-wood-3mm', materialId: 'g0-wood', thicknessMm: 3 },
      recipe,
    );
    project.parts.push(...geometry.parts);
    project.joints.push(...geometry.glueJoints);
    data.generatedModules.push({
      id: `${prefix}-record`,
      name: prefix,
      recipe: geometry.recipe,
      partIds: geometry.parts.map((part) => part.id),
      referencePartId: geometry.referencePartId,
      moduleId: null,
      sourceJointIds: geometry.glueJoints.map((joint) => joint.id),
      generatorVersion: geometry.generatorVersion,
      partGeometryDigests: await Promise.all(
        geometry.parts.map(async (part) => ({ partId: part.id, geometryDigest: await geometryDigest(part) })),
      ),
      attachment: 'parametric',
    });
    mechanism.generatedModuleIds.push(`${prefix}-record`);
    return geometry;
  };
  const mergeRotor = (geometry: GeneratedBoardModuleGeometry) => {
    rotor.partIds.push(...geometry.parts.map((part) => part.id));
    rotor.fixedSourceJointIds.push(...geometry.glueJoints.map((joint) => joint.id));
  };
  let glueIndex = 0;
  const glue = (a: Part, b: Part, world: Vec3, body: typeof rotor) => {
    const id = `runtime-actual-glue-${glueIndex++}`;
    project.joints.push({
      id,
      name: 'Verified real face bond',
      type: 'glue',
      partA: a.id,
      partB: b.id,
      anchorA: worldToLocal(a, world),
      anchorB: worldToLocal(b, world),
      clearance: 0,
      notes: '',
    });
    body.fixedSourceJointIds.push(id);
  };
  let previous = source;
  for (const [index, z] of [22.5, 25.5, 28.5].entries()) {
    const bridge: Part = {
      ...source,
      id: `runtime-bridge-${index}`,
      code: `BR${index}`,
      name: 'Actual layered crank mount',
      outline: [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ],
      holes: [],
      position: [60, 77, z],
      rotation: [0, 0, 0],
    };
    project.parts.push(bridge);
    rotor.partIds.push(bridge.id);
    glue(previous, bridge, [60, 77, z - 1.5], rotor);
    previous = bridge;
  }
  const crank = await install('runtime-crank', [60, 70, 31.5], {
    type: 'crank',
    radiusMm: 10,
    armWidthMm: 16,
    hubBoreDiameterMm: 0,
    pinHoleDiameterMm: 8.4,
  });
  mergeRotor(crank);
  glue(previous, crank.parts[0], [60, 77, 30], rotor);
  const crankPin = await install('runtime-crank-pin', [70, 70, 43.5], {
    type: 'square-pin',
    widthMm: 3,
    journalDiameterMm: 8,
    discCount: 5,
    collarDiameterMm: 12,
  });
  mergeRotor(crankPin);
  const crankJournal = crankPin.interfaces.find((item) => item.type === 'journal')!;
  assert.equal(crankJournal.type, 'journal');
  glue(
    crank.parts[0],
    project.parts.find((part) => part.id === crankJournal.collarPartIds[0])!,
    [75, 70, 33],
    rotor,
  );
  const rod = await install('runtime-rod', [70, 70, 48], {
    type: 'connecting-rod',
    pinDistanceMm: 40,
    widthMm: 12,
    pinHoleDiameterMm: 8.4,
  });
  const guide = await install('runtime-guide', [100, 70, 39], {
    type: 'slider-guide',
    travelMm: 20,
    initialPositionMm: 10,
    sliderWidthMm: 14,
    sliderLengthMm: 18,
    railWidthMm: 8,
    pinHoleDiameterMm: 8.4,
  });
  const sliderPart = guide.parts.find((part) => part.id.endsWith('-slider'))!;
  const sliderPin = await install('runtime-slider-pin', [110, 70, 46.5], {
    type: 'square-pin',
    widthMm: 3,
    journalDiameterMm: 8,
    discCount: 2,
    collarDiameterMm: 12,
  });
  const sliderJournal = sliderPin.interfaces.find((item) => item.type === 'journal')!;
  assert.equal(sliderJournal.type, 'journal');
  const rodGroup = rod.rigidGroups[0];
  const sliderGroup = guide.rigidGroups.find((group) => group.role === 'slider')!;
  const frameGroup = guide.rigidGroups.find((group) => group.role === 'frame')!;
  const rodBody = { ...rodGroup, id: 'runtime-rod-body', name: 'Actual rod' };
  const sliderBody = { ...sliderGroup, id: 'runtime-slider-body', name: 'Actual slider' };
  const frameBody = { ...frameGroup, id: 'runtime-guide-frame', name: 'Actual guide' };
  delete (rodBody as any).key;
  delete (sliderBody as any).key;
  delete (frameBody as any).key;
  sliderBody.partIds.push(...sliderPin.parts.map((part) => part.id));
  sliderBody.fixedSourceJointIds.push(...sliderPin.glueJoints.map((joint) => joint.id));
  glue(
    sliderPart,
    project.parts.find((part) => part.id === sliderJournal.collarPartIds[0])!,
    [115, 70, 40.5],
    sliderBody,
  );
  data.bodies.push(rodBody, sliderBody, frameBody);
  mechanism.bodyIds.push(rodBody.id, sliderBody.id, frameBody.id);
  mechanism.frameBodyIds.push(frameBody.id);
  const rodPart = rod.parts[0];
  const rotorReference = project.parts.find((part) => part.id === rotor.referencePartId)!;
  const guideReference = guide.parts.find((part) => part.id === frameBody.referencePartId)!;
  const pinJoint = (
    id: string,
    movingBody: typeof rotor,
    movingReference: Part,
    world: Vec3,
    holeIndex: number,
    journals: typeof crankJournal,
  ) => ({
    id,
    name: 'True planar pin anchors',
    type: 'revolute' as const,
    bodyAId: rodBody.id,
    bodyBId: movingBody.id,
    anchorAmm: worldToLocal(rodPart, world),
    anchorBmm: worldToLocal(movingReference, world),
    axisAUnit: [0, 0, 1] as Vec3,
    axisBUnit: [0, 0, 1] as Vec3,
    limitsRad: null,
    bearingSeats: [
      {
        supportPartId: rodPart.id,
        holeIndex,
        journalPartIds: journals.journalPartIds,
        radialClearanceMm: 0.2,
      },
    ],
    axialStops: journals.collarPartIds.map((movingPartId, index) => ({
      direction: index ? ('positive' as const) : ('negative' as const),
      movingPartId,
      supportPartId: rodPart.id,
      allowanceMm: 3,
    })),
  });
  data.motionJoints.push(
    pinJoint('runtime-crank-joint', rotor, rotorReference, [70, 70, 48], 0, crankJournal),
    pinJoint('runtime-slider-joint', sliderBody, sliderPart, [110, 70, 48], 1, sliderJournal),
    {
      id: 'runtime-guide-joint',
      name: 'Actual sliding anchor coordinate',
      type: 'prismatic',
      bodyAId: frameBody.id,
      bodyBId: sliderBody.id,
      anchorAmm: worldToLocal(guideReference, [110, 70, 39]),
      anchorBmm: [0, 0, 0],
      axisAUnit: [1, 0, 0],
      axisBUnit: [1, 0, 0],
      limitsMm: [-20, 0],
      guidePartIds: frameBody.partIds,
      movingPartIds: [sliderPart.id],
      runningClearanceMm: 0.2,
    },
  );
  mechanism.motionJointIds.push('runtime-crank-joint', 'runtime-slider-joint', 'runtime-guide-joint');
  data.sliderCranks.push({
    id: 'runtime-linkage',
    name: 'r10/l40 actual layered linkage',
    crankShaftId: 'shaft-1',
    rodBodyId: rodBody.id,
    sliderBodyId: sliderBody.id,
    crankPinJointId: 'runtime-crank-joint',
    sliderPinJointId: 'runtime-slider-joint',
    sliderGuideJointId: 'runtime-guide-joint',
    crankRadiusMm: 10,
    rodLengthMm: 40,
    offsetMm: 0,
    branch: 'positive',
  });
  mechanism.sliderCrankIds.push('runtime-linkage');
  data.requiredFeatures.push('slider-crank');
  return project;
}

test('real r10/l40 pin anchors drive a 20mm slider stroke while preserving rod48 and slider39 layers', async () => {
  const project = await sliderFixture();
  const before = JSON.stringify(project);
  const runtime = await prepareMechanismRuntime(project, 'pair');
  const start = runtime.reset();
  const middle = runtime.sampleAtInputAngle(2 * Math.PI);
  const quarter = runtime.sampleAtInputAngle(Math.PI);
  near(start.sliderCranks[0].sliderPositionMm, 50);
  near(middle.sliderCranks[0].sliderPositionMm, 30);
  near(middle.sliderCranks[0].guideDisplacementMm, -20);
  near(middle.sliderCranks[0].prismaticCoordinateMm, -20);
  near(middle.poses.get('runtime-rod-rod')!.position[2], 48);
  near(middle.poses.get('runtime-guide-slider')!.position[2], 39);
  const info = quarter.sliderCranks[0];
  const rodPose = quarter.poses.get('runtime-rod-rod')!;
  const sliderPose = quarter.poses.get('runtime-guide-slider')!;
  const actualRodA = v([0, 0, 0])
    .applyQuaternion(new THREE.Quaternion(...rodPose.quaternion))
    .add(v(rodPose.position));
  const actualRodB = v([40, 0, 0])
    .applyQuaternion(new THREE.Quaternion(...rodPose.quaternion))
    .add(v(rodPose.position));
  const actualSliderPin = v([0, 0, 9])
    .applyQuaternion(new THREE.Quaternion(...sliderPose.quaternion))
    .add(v(sliderPose.position));
  near(actualRodA.distanceTo(v(info.crankPinWorldMm)), 0);
  near(actualRodB.distanceTo(actualSliderPin), 0);
  near(actualRodA.distanceTo(actualRodB), 40);
  near(info.range.strokeMm, 20);
  assert.equal(JSON.stringify(project), before);
});

test('a generated module with stale real member digest and a mismatched actual pin distance cannot silently run', async () => {
  const stale = await sliderFixture();
  stale.mechanics!.generatedModules.find(
    (record) => record.id === 'runtime-rod-record',
  )!.partGeometryDigests[0].geometryDigest = '0'.repeat(64);
  await assert.rejects(prepareMechanismRuntime(stale, 'pair'), /逐件摘要/);
  const wrongLength = await sliderFixture();
  wrongLength.mechanics!.sliderCranks[0].rodLengthMm = 39;
  await assert.rejects(prepareMechanismRuntime(wrongLength, 'pair'), /真实设计锚点/);
});

test('staged 107-board 6:1 production demo samples both complete directions with real layers and immutable manufacturing data', async () => {
  const engine = new EditorEngine();
  const result = await createGearMechanismDemo(engine);
  const project = engine.getProject(result.projectId);
  const before = JSON.stringify(project);
  assert.equal(project.parts.length, 107);
  const runtime = await prepareMechanismRuntime(project, result.mechanismId);
  const linkage = project.mechanics!.sliderCranks[0];
  const rodId = project.mechanics!.bodies.find((body) => body.id === linkage.rodBodyId)!.referencePartId;
  const sliderId = project.mechanics!.bodies.find(
    (body) => body.id === linkage.sliderBodyId,
  )!.referencePartId;
  assert.equal(runtime.sample(0).fullPoseRepeatInputTurns, '6');
  for (const direction of [1, -1]) {
    let min = Infinity;
    let max = -Infinity;
    for (let step = 0; step <= 180; step++) {
      const sample = runtime.sampleAtInputAngle(
        (direction * 12 * Math.PI * step) / 180,
        direction * 2 * Math.PI,
      );
      min = Math.min(min, sample.sliderCranks[0].sliderPositionMm);
      max = Math.max(max, sample.sliderCranks[0].sliderPositionMm);
      near(sample.poses.get(rodId)!.position[2], 48);
      near(sample.poses.get(sliderId)!.position[2], 39);
    }
    near(max - min, 20);
    const end = runtime.sampleAtInputAngle(direction * 12 * Math.PI, direction * 2 * Math.PI);
    near(end.shafts.find((shaft) => shaft.id === linkage.crankShaftId)!.angleRad, direction * 2 * Math.PI);
    near(end.shafts.find((shaft) => shaft.id === linkage.crankShaftId)!.rpm, direction * 10);
  }
  assert.equal(JSON.stringify(project), before);
  assert.equal(engine.getProject(result.projectId).revision, project.revision);
});

test(
  'actual browser scene reuses geometry/materials for mechanism frames and restores design poses on reset/revision',
  {},
  async () => {
    const project = await pairedFixture();
    const server = await startBrowserTestServer(
      'mechanism-runtime',
      '/__mechanism_runtime',
      '<!doctype html><html><body><canvas id="render" width="640" height="480"></canvas></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addInitScript('window.__name = value => value;');
      await page.goto(server.url);
      const result = await page.evaluate(
        async (project) => {
          const scenePath = '/src/render/scene.ts';
          const runtimePath = '/src/mechanics/runtime.ts';
          const scenes = await import(scenePath);
          const mechanics = await import(runtimePath);
          // Import Three through a source module re-export is unnecessary: this
          // scene exercises the real browser material/geometry path without a GPU
          // screenshot dependency; Root's viewport tests own full WebGL rendering.
          const assembly = new scenes.RenderAssembly(project, false);
          await assembly.ready;
          const original = JSON.stringify(project);
          const identities = new Map(
            [...assembly.parts].map(([id, record]: [string, any]) => [
              id,
              { geometry: record.mesh.geometry, materials: record.materials, textures: record.textures },
            ]),
          );
          const runtime = await mechanics.prepareMechanismRuntime(project, 'pair');
          assembly.setMechanismPoses(runtime.sampleAtInputAngle(0.8).poses);
          const rotated = assembly.parts.get('off-axis-board').group.position.y !== 70;
          for (let i = 0; i < 60; i++) {
            assembly.setMechanismPoses(runtime.sample(i / 60).poses);
          }
          const reused = [...assembly.parts].every(([id, record]: [string, any]) => {
            const prior = identities.get(id)!;
            return (
              prior.geometry === record.mesh.geometry &&
              prior.materials === record.materials &&
              prior.textures === record.textures
            );
          });
          assembly.setMechanismPoses(null);
          const restored = [...assembly.parts].every(([id, record]: [string, any]) =>
            record.group.position
              .toArray()
              .every((value: number, axis: number) => Math.abs(value - record.part.position[axis]) < 1e-8),
          );
          assembly.setMechanismPoses(runtime.sample(1).poses);
          assembly.updateProject({ ...project, revision: project.revision + 1 });
          assembly.update(scenes.DEFAULT_VIEW, scenes.DEFAULT_PLAYBACK);
          const revisionReset = assembly.parts.get('off-axis-board').group.position.y === 70;
          const unchanged = JSON.stringify(project) === original;
          const appearanceErrors = assembly.errors;
          assembly.dispose();
          mechanics.invalidateMechanismRuntimeCache();
          return {
            rotated,
            reused,
            restored,
            revisionReset,
            unchanged,
            appearanceErrors,
            cacheEntries: mechanics.mechanismRuntimeCacheStats().entries,
          };
        },
        JSON.parse(JSON.stringify(project)),
      );
      assert.deepEqual(errors, []);
      assert.deepEqual(result.appearanceErrors, []);
      assert.equal(result.rotated, true);
      assert.equal(result.reused, true);
      assert.equal(result.restored, true);
      assert.equal(result.revisionReset, true);
      assert.equal(result.unchanged, true);
      assert.equal(result.cacheEntries, 0);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
