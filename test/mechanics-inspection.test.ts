import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createProject } from '../src/core/defaults';
import { EditorEngine } from '../src/core/engine';
import { createGearMechanismDemo } from '../src/io/gear-demo';
import type { Joint, Part, Project, Vec3 } from '../src/core/types';
import { localToWorld, partQuaternion, rectangle, worldToLocal } from '../src/core/geometry';
import { DEFAULT_MANUFACTURING } from '../src/manufacturing/stocks';
import {
  generateBoardMechanismModule,
  type GeneratedBoardModuleGeometry,
} from '../src/mechanics/board-modules';
import { generateSpurGear } from '../src/mechanics/gear-profile';
import { geometryDigest, stampGeneratedGear } from '../src/mechanics/generation-stamp';
import {
  createEmptyMechanics,
  type BoardBody,
  type BoardShaft,
  type GeneratedBoardModule,
  type RevoluteMotionJoint,
} from '../src/mechanics/model';
import {
  augmentAssemblyConnectionsWithMechanics,
  getShaftWorldFrame,
  inspectMechanismConstruction,
} from '../src/mechanics/inspection';
import { inspectConnections } from '../src/manufacturing/connection-inspection';

const mechanismId = 'actual-board-tooth-pair';
const localDirection = (part: Part, vector: Vec3): Vec3 =>
  new THREE.Vector3(...vector).applyQuaternion(partQuaternion(part).invert()).toArray() as Vec3;
async function registered(project: Project, geometry: GeneratedBoardModuleGeometry, id: string) {
  const record: GeneratedBoardModule = {
    id,
    name: id,
    recipe: geometry.recipe,
    partIds: geometry.parts.map((part) => part.id),
    sourceJointIds: geometry.glueJoints.map((joint) => joint.id),
    referencePartId: geometry.referencePartId,
    moduleId: null,
    generatorVersion: geometry.generatorVersion,
    attachment: 'parametric',
    partGeometryDigests: await Promise.all(
      geometry.parts.map(async (part) => ({ partId: part.id, geometryDigest: await geometryDigest(part) })),
    ),
  };
  project.mechanics!.generatedModules.push(record);
  project.parts.push(...geometry.parts);
  project.joints.push(...geometry.glueJoints);
  return record;
}

/** A real common foundation glues both frames together; no hidden clamp/hardware. */
async function actualPair() {
  const p = createProject('真实板件构造检查');
  p.materials[0].type = 'wood';
  p.manufacturing = {
    ...DEFAULT_MANUFACTURING,
    materialThickness: 3,
    minBridge: 2,
    process: 'laser',
    kerf: 0.15,
  };
  p.mechanics = createEmptyMechanics();
  p.mechanics.requiredFeatures = ['board-shaft', 'external-spur'];
  const common = { stockId: null, materialId: p.materials[0].id, thicknessMm: 3, minimumBridgeMm: 2 };
  const foundation: Part = {
    id: 'common-foundation',
    code: 'BASE',
    name: '可切共同底座',
    outline: rectangle(-80, -35, 160, 70),
    holes: [],
    thickness: 3,
    position: [30, 1.5, 0],
    rotation: [-90, 0, 0],
    moduleId: null,
    materialId: common.materialId,
    stockId: null,
    visible: true,
    locked: false,
    notes: '',
  };
  p.parts.push(foundation);
  const frameBody: BoardBody = {
    id: 'frame-body',
    name: '真实共同机架',
    role: 'frame',
    referencePartId: foundation.id,
    partIds: [foundation.id],
    fixedSourceJointIds: [],
  };
  p.mechanics.bodies.push(frameBody);
  const items = [];
  for (const [name, x, teeth] of [
    ['A', 0, 20],
    ['B', 60, 40],
  ] as const) {
    const center: Vec3 = [x, 54, 0];
    const shaftGeometry = generateBoardMechanismModule(
      { ...common, prefix: `${name}-shaft`, center },
      { type: 'shaft-stack' },
    );
    const frameGeometry = generateBoardMechanismModule(
      { ...common, prefix: `${name}-frame`, center },
      { type: 'bearing-support', baseWidthMm: 40 },
    );
    const shaftModule = await registered(p, shaftGeometry, `${name}-shaft-module`);
    const frameModule = await registered(p, frameGeometry, `${name}-frame-module`);
    frameBody.partIds.push(...frameGeometry.parts.map((part) => part.id));
    frameBody.fixedSourceJointIds.push(...frameGeometry.glueJoints.map((joint) => joint.id));
    const base = frameGeometry.parts[0];
    const groundPoint: Vec3 = [x, 3, 0];
    const baseGlue: Joint = {
      id: `${name}-foundation-glue`,
      name: '真实底面胶合共同板件基础',
      type: 'glue',
      partA: foundation.id,
      partB: base.id,
      anchorA: worldToLocal(foundation, groundPoint),
      anchorB: worldToLocal(base, groundPoint),
      clearance: 0,
      notes: '',
    };
    p.joints.push(baseGlue);
    frameBody.fixedSourceJointIds.push(baseGlue.id);
    const journal = shaftGeometry.interfaces.find((feature) => feature.type === 'journal')!;
    assert.equal(journal.type, 'journal');
    const profile = generateSpurGear({ teeth, moduleMm: 2, backlashMm: 0.12, boreDiameterMm: 12.4 });
    const phase = name === 'A' ? 0 : Math.PI + Math.PI / teeth;
    const gearPart: Part = {
      id: `${name}-gear-part`,
      code: `${name}-GEAR`,
      name: '真实渐开线齿轮板',
      outline: profile.outline,
      holes: profile.holes,
      thickness: 3,
      position: [x, 54, 19.5],
      rotation: [0, 0, (phase * 180) / Math.PI],
      moduleId: null,
      materialId: common.materialId,
      stockId: null,
      visible: true,
      locked: false,
      notes: '',
    };
    p.parts.push(gearPart);
    const collar = p.parts.find((part) => part.id === journal.collarPartIds[1])!;
    const glueWorld = localToWorld(gearPart, [8, 0, -1.5]);
    const gearGlue: Joint = {
      id: `${name}-gear-glue`,
      name: '真实环面胶接',
      type: 'glue',
      partA: collar.id,
      partB: gearPart.id,
      anchorA: worldToLocal(collar, glueWorld),
      anchorB: [8, 0, -1.5],
      clearance: 0,
      notes: '',
    };
    p.joints.push(gearGlue);
    const reference = shaftGeometry.parts[0];
    const rotorBody: BoardBody = {
      id: `${name}-rotor-body`,
      name: '明确胶合转子',
      role: 'rotor',
      partIds: [...shaftModule.partIds, gearPart.id],
      referencePartId: reference.id,
      fixedSourceJointIds: [...shaftModule.sourceJointIds, gearGlue.id],
    };
    p.mechanics.bodies.push(rotorBody);
    const shaft: BoardShaft = {
      id: `${name}-shaft-record`,
      name: '真实轴',
      bodyId: rotorBody.id,
      axis: { originMm: worldToLocal(reference, center), axisUnit: [0, 0, 1], zeroDirectionUnit: [1, 0, 0] },
      journalPartIds: journal.journalPartIds,
      corePartIds: [],
      hubPartIds: [gearPart.id],
      collarPartIds: journal.collarPartIds,
      initialAngleRad: 0,
    };
    p.mechanics.shafts.push(shaft);
    const supports = frameGeometry.parts.slice(1);
    const motion: RevoluteMotionJoint = {
      id: `${name}-bearing-joint`,
      name: '真实双孔圆轴支承',
      type: 'revolute',
      bodyAId: frameBody.id,
      bodyBId: rotorBody.id,
      anchorAmm: worldToLocal(foundation, center),
      anchorBmm: worldToLocal(reference, center),
      axisAUnit: localDirection(foundation, [0, 0, 1]),
      axisBUnit: [0, 0, 1],
      limitsRad: null,
      bearingSeats: supports.map((support) => ({
        supportPartId: support.id,
        holeIndex: 0,
        radialClearanceMm: 0.2,
        journalPartIds: shaftGeometry.parts
          .filter(
            (part) =>
              journal.journalPartIds.includes(part.id) &&
              Math.min(part.position[2] + 1.5, support.position[2] + 1.5) >
                Math.max(part.position[2] - 1.5, support.position[2] - 1.5),
          )
          .map((part) => part.id),
      })),
      axialStops: [
        {
          direction: 'positive',
          movingPartId: journal.collarPartIds[0],
          supportPartId: supports[0].id,
          allowanceMm: 0.2,
        },
        {
          direction: 'negative',
          movingPartId: journal.collarPartIds[1],
          supportPartId: supports[1].id,
          allowanceMm: 0.2,
        },
      ],
    };
    p.mechanics.motionJoints.push(motion);
    p.mechanics.gears.push({
      id: `${name}-gear-record`,
      name: '关联真实板件齿轮',
      type: 'external-spur',
      partId: gearPart.id,
      shaftId: shaft.id,
      phaseRad: phase,
      parameters: profile.parameters,
      generation: await stampGeneratedGear(gearPart, profile.parameters),
    });
    items.push({
      shaftModule,
      frameModule,
      shaftGeometry,
      frameGeometry,
      gearPart,
      phase,
      motion,
      shaft,
      rotorBody,
    });
  }
  p.mechanics.meshes.push({
    id: 'actual-mesh',
    name: '20/40真实啮合',
    type: 'external',
    gearAId: 'A-gear-record',
    gearBId: 'B-gear-record',
    phaseSumRad: 40 * items[1].phase,
  });
  p.mechanics.drives.push({
    id: 'input-drive',
    name: '有界手摇输入',
    type: 'revolute-velocity',
    shaftId: 'A-shaft-record',
    jointId: 'A-bearing-joint',
    angularVelocityRadPerSec: 2 * Math.PI,
    torqueLimitNmm: 2,
  });
  p.mechanics.mechanisms.push({
    id: mechanismId,
    name: '可切全板件双轮组',
    bodyIds: p.mechanics.bodies.map((body) => body.id),
    shaftIds: p.mechanics.shafts.map((shaft) => shaft.id),
    gearIds: p.mechanics.gears.map((gear) => gear.id),
    meshIds: ['actual-mesh'],
    motionJointIds: p.mechanics.motionJoints.map((joint) => joint.id),
    driveIds: ['input-drive'],
    sliderCrankIds: [],
    generatedModuleIds: p.mechanics.generatedModules.map((module) => module.id),
    frameBodyIds: [frameBody.id],
  });
  return { p, items };
}

test('real stock/hash/glue/axis/hole/collar and continuously certified tooth geometry pass a fully board-made pair', async (t) => {
  const { p } = await actualPair();
  const snapshot = JSON.stringify(p);
  const result = await inspectMechanismConstruction(p, mechanismId);
  assert.equal(result.status, 'passed', JSON.stringify(result.diagnostics));
  assert.equal(JSON.stringify(p), snapshot, 'inspection is read-only');
  const bearings = result.evidence.filter((e) => 'guaranteedFullTurnRadialClearanceMm' in e.details);
  assert.equal(bearings.length, 4);
  assert.ok(bearings.every((e) => Number(e.details.guaranteedFullTurnRadialClearanceMm) > 0.18));
  const mesh = result.evidence.find((e) => e.check === 'mesh')!;
  assert.equal((mesh.details.cycle as any).status, 'passed');
  assert.ok(
    (mesh.details.toothSymmetry as any).maximumPointDeviationMm.every((value: number) => value < 1e-10),
  );
  assert.ok(Number(mesh.details.nominalContactRatio) > 1);
  assert.match(result.scope, /未替代/);
  t.diagnostic(
    JSON.stringify({
      status: result.status,
      parts: result.evidence.filter((e) => e.check === 'part').length,
      mesh: mesh.details,
    }),
  );
});

test('a copied digest or altered outline cannot pass as a generated manufacturing profile', async () => {
  const { p } = await actualPair();
  p.mechanics!.gears[0].generation.geometryDigest = '0'.repeat(64);
  const result = await inspectMechanismConstruction(p, mechanismId);
  assert.equal(result.status, 'failed');
  assert.ok(result.diagnostics.some((d) => d.code === 'GEAR_GENERATION_MISMATCH'));
  const { p: q } = await actualPair();
  q.parts.find((part) => part.id === 'A-gear-part')!.outline[0][0] += 0.02;
  q.mechanics!.gears[0].generation.geometryDigest = await geometryDigest(
    q.parts.find((part) => part.id === 'A-gear-part')!,
  );
  assert.ok(
    (await inspectMechanismConstruction(q, mechanismId)).diagnostics.some(
      (d) => d.code === 'GEAR_GENERATION_MISMATCH',
    ),
  );
});

test('body membership and names cannot replace actual glue connectivity', async () => {
  const { p } = await actualPair();
  p.mechanics!.bodies.find((body) => body.id === 'A-rotor-body')!.fixedSourceJointIds.pop();
  for (const part of p.parts) {
    part.name = '贯穿 承力插接 完全固定';
  }
  const result = await inspectMechanismConstruction(p, mechanismId);
  assert.equal(result.status, 'failed');
  assert.ok(result.diagnostics.some((d) => d.code === 'BODY_NOT_PHYSICALLY_CONNECTED'));
});

test('filled/misaligned bearing holes, wrong radial records, phantom collars and wrong stock thickness fail', async () => {
  for (const fault of ['filled', 'shifted', 'radial', 'collar', 'stock'] as const) {
    const { p, items } = await actualPair();
    if (fault === 'filled') {
      items[0].frameGeometry.parts[1].holes = [];
    }
    if (fault === 'shifted') {
      items[0].frameGeometry.parts[1].position[0] += 0.05;
    }
    if (fault === 'radial') {
      items[0].motion.bearingSeats[0].radialClearanceMm = 0.4;
    }
    if (fault === 'collar') {
      items[0].motion.axialStops[0].movingPartId = items[0].shaft.journalPartIds[0];
    }
    if (fault === 'stock') {
      p.manufacturing!.materialThickness = 4;
    }
    assert.equal((await inspectMechanismConstruction(p, mechanismId)).status, 'failed', fault);
  }
});

test('actual gear pose and material layers override correct-looking mesh metadata', async () => {
  for (const fault of ['phase', 'layer', 'center', 'meshPhase'] as const) {
    const { p, items } = await actualPair();
    if (fault === 'phase') {
      p.mechanics!.gears[1].phaseRad += 0.01;
    }
    if (fault === 'layer') {
      items[1].gearPart.position[2] += 8;
    }
    if (fault === 'center') {
      items[1].gearPart.position[0] += 0.05;
    }
    if (fault === 'meshPhase') {
      p.mechanics!.meshes[0].phaseSumRad += 0.1;
    }
    assert.equal((await inspectMechanismConstruction(p, mechanismId)).status, 'failed', fault);
  }
});

test('shaft axes come from actual referencePart transforms and unsupported/cancelled checks cannot pass', async () => {
  const { p, items } = await actualPair();
  assert.deepEqual(getShaftWorldFrame(p, items[0].shaft.id).originMm, [0, 54, 0]);
  const controller = new AbortController();
  controller.abort();
  assert.equal(
    (await inspectMechanismConstruction(p, mechanismId, { signal: controller.signal })).status,
    'incomplete',
  );
  p.mechanics!.generatedModules[0].generatorVersion = 'unimplemented/99';
  assert.equal((await inspectMechanismConstruction(p, mechanismId)).status, 'incomplete');
});

test('the same real construction remains valid in an arbitrary rigidly transformed common plane', async () => {
  const { p, items } = await actualPair();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.31, -0.47, 0.23));
  const offset = new THREE.Vector3(51, -19, 83);
  for (const part of p.parts) {
    part.position = new THREE.Vector3(...part.position).applyQuaternion(q).add(offset).toArray() as Vec3;
    const angles = new THREE.Euler().setFromQuaternion(q.clone().multiply(partQuaternion(part)));
    part.rotation = [angles.x, angles.y, angles.z].map((value) => (value * 180) / Math.PI) as Vec3;
  }
  const world = getShaftWorldFrame(p, items[0].shaft);
  assert.ok(
    new THREE.Vector3(...world.originMm).distanceTo(
      new THREE.Vector3(0, 54, 0).applyQuaternion(q).add(offset),
    ) < 1e-10,
  );
  const snapshot = JSON.stringify(p);
  const report = await inspectMechanismConstruction(p, mechanismId);
  assert.equal(report.status, 'passed', JSON.stringify(report.diagnostics));
  assert.equal(JSON.stringify(p), snapshot);
});

test('real 107-board slider-crank has matching actual pin centres, travel stops and non-rigid whole-product connectivity', async (t) => {
  const engine = new EditorEngine();
  const demo = await createGearMechanismDemo(engine);
  const p = engine.getProject(demo.projectId);
  const snapshot = JSON.stringify(p);
  const report = await inspectMechanismConstruction(p, demo.mechanismId);
  assert.equal(report.status, 'passed', JSON.stringify(report.diagnostics));
  assert.equal(p.parts.length, 107);
  const link = report.evidence.find((e) => e.check === 'slider-crank')!;
  assert.equal(link.details.actualCrankRadiusMm, 10);
  assert.equal(link.details.actualRodPinDistanceMm, 40);
  assert.deepEqual(link.details.actualGuideLimitsMm, [-20, 0]);
  const legacy = inspectConnections(p);
  assert.ok(legacy.connectedComponents.length > 1);
  const graph = augmentAssemblyConnectionsWithMechanics(p, legacy, [report]);
  assert.equal(graph.status, 'passed', JSON.stringify(graph.diagnostics));
  assert.equal(graph.connectedComponents.length, 1);
  assert.deepEqual(graph.unconnectedPartIds, []);
  assert.deepEqual(graph.validJoints, legacy.validJoints);
  assert.deepEqual(graph.invalidJoints, legacy.invalidJoints);
  assert.equal(graph.validMotionJointIds.length, p.mechanics!.mechanisms[0].motionJointIds.length);
  assert.ok(graph.mechanicsEdges.some((edge) => edge.type === 'prismatic-guide'));
  assert.ok(graph.mechanicsEdges.some((edge) => edge.type === 'revolute-bearing'));
  assert.ok(graph.mechanicsEdges.some((edge) => edge.type === 'gear-mesh'));
  assert.ok(
    graph.mechanicsEdges.every((edge) => edge.type === 'fixed-glue' || !edge.rigid),
    'assembly connectivity never welds moving interfaces',
  );
  assert.equal(JSON.stringify(p), snapshot, 'inspection/graph cannot modify the real editor project');
  const stale = augmentAssemblyConnectionsWithMechanics(p, legacy, [
    { ...report, revision: report.revision - 1 },
  ]);
  assert.equal(stale.status, 'incomplete');
  assert.deepEqual(stale.validMotionJointIds, []);
  const changedMembership = structuredClone(p);
  changedMembership.mechanics!.mechanisms[0].meshIds.pop();
  assert.equal(
    augmentAssemblyConnectionsWithMechanics(changedMembership, legacy, [report]).status,
    'incomplete',
  );
  const extra = structuredClone(p);
  extra.parts.push({
    ...extra.parts[0],
    id: 'genuinely-unconnected-board',
    code: 'LOOSE',
    position: [1000, 1000, 1000],
  });
  assert.equal(
    augmentAssemblyConnectionsWithMechanics(extra, inspectConnections(extra), [report]).status,
    'failed',
    'an unrelated loose real sheet is never hidden by mechanism connectivity',
  );
  t.diagnostic(
    JSON.stringify({
      parts: p.parts.length,
      legacyComponents: legacy.connectedComponents.length,
      verifiedComponents: graph.connectedComponents.length,
      motionEdges: graph.mechanicsEdges.length,
      actualLinkage: link.details,
    }),
  );
});

test('slider-crank metadata cannot conceal wrong real dimensions, axis or physical end stops', async () => {
  const engine = new EditorEngine();
  const demo = await createGearMechanismDemo(engine);
  const original = engine.getProject(demo.projectId);
  for (const fault of ['radius', 'rod', 'guideTooLong', 'guideTooShort', 'axis'] as const) {
    const p = structuredClone(original);
    const link = p.mechanics!.sliderCranks[0];
    const guide = p.mechanics!.motionJoints.find((joint) => joint.id === link.sliderGuideJointId)!;
    assert.equal(guide.type, 'prismatic');
    if (fault === 'radius') {
      link.crankRadiusMm += 1;
    }
    if (fault === 'rod') {
      link.rodLengthMm += 1;
    }
    if (fault === 'guideTooLong') {
      guide.limitsMm[0] -= 1;
    }
    if (fault === 'guideTooShort') {
      guide.limitsMm[0] += 1;
    }
    if (fault === 'axis') {
      guide.axisBUnit = [0, 1, 0];
    }
    const report = await inspectMechanismConstruction(p, demo.mechanismId);
    assert.equal(report.status, 'failed', fault);
    const expected =
      fault === 'radius' || fault === 'rod'
        ? 'LINKAGE_ACTUAL_DIMENSION_MISMATCH'
        : fault === 'axis'
          ? 'MOTION_JOINT_AXIS_MISMATCH'
          : fault === 'guideTooShort'
            ? 'LINKAGE_ACTUAL_TRAVEL_TOO_SHORT'
            : 'SLIDER_RANGE_MATERIAL_COLLISION';
    assert.ok(
      report.diagnostics.some((d) => d.code === expected),
      `${fault}: ${JSON.stringify(report.diagnostics)}`,
    );
  }
});
