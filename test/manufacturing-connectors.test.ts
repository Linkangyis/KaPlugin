import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { EditorEngine } from '../src/core/engine';
import { createConnectorCommands, type ConnectorArgs } from '../src/manufacturing/connectors';
import { jointCheck, partArea, partMatrix, rectangle } from '../src/core/geometry';
import type { Vec3 } from '../src/core/types';

const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
async function fixture({
  childThickness = 2,
  hostThickness = 2,
  edgeY = hostThickness / 2,
  hostRotation = [-90, 0, 0] as Vec3,
}: { childThickness?: number; hostThickness?: number; edgeY?: number; hostRotation?: Vec3 } = {}) {
  const engine = new EditorEngine();
  const { id: projectId } = await engine.execute('kap_project_create', { name: '成对接头测试' });
  const { id: partA } = await engine.execute('kap_part_create', {
    projectId,
    name: '立板',
    shape: 'polygon',
    outline: rectangle(-20, edgeY, 40, 50),
    thickness: childThickness,
  });
  const { id: partB } = await engine.execute('kap_part_create', {
    projectId,
    name: '底板',
    shape: 'rectangle',
    width: 120,
    height: 100,
    thickness: hostThickness,
    rotation: hostRotation,
  });
  const args: ConnectorArgs = {
    partA,
    partB,
    edgeCenter: [0, edgeY],
    width: 10,
    depth: 4,
    angle: -90,
    clearance: 0.2,
  };
  return { engine, projectId, args };
}

test('connector generates real tab and slot in one atomic undoable batch at host upper face', async () => {
  const { engine, projectId, args } = await fixture();
  const before = engine.state;
  const plan = createConnectorCommands(engine.getProject(), args);
  assert.deepEqual(engine.state, before);
  assert.equal(plan.commands.length, 3);
  assert.equal(plan.summary.transformsChanged, false);
  close(plan.summary.tab.areaAdded, 40);
  close(plan.summary.slot.areaRemoved, 10.2 * 2.2);
  close(plan.summary.slot.thicknessWidth, 2.2);
  close(plan.summary.clearancePerSide, 0.1);
  close(plan.summary.anchorA[1], -1);
  close(plan.summary.anchorB[2], -1);
  close(plan.summary.contactDeviation, 0);
  close(plan.summary.protrusionBeyondHost, 2);
  const result = await engine.execute('kap_batch', {
    projectId,
    expectedRevision: plan.expectedRevision,
    commands: plan.commands,
  });
  const after = engine.getProject();
  assert.equal(after.revision, before.projects[0].revision + 1);
  assert.equal(after.joints.length, 1);
  assert.equal(after.parts[1].holes.length, 1);
  close(partArea(after.parts[0]) - partArea(before.projects[0].parts[0]), 40);
  close(partArea(before.projects[0].parts[1]) - partArea(after.parts[1]), 22.44);
  const check = jointCheck(after, after.joints[0]);
  assert.equal(check.aligned, true);
  assert.equal(check.fitsSlot, true);
  assert.equal(check.passesThroughHost, true);
  assert.equal(result.results[2].id, after.joints[0].id);
  await engine.execute('kap_history_undo', { projectId });
  assert.deepEqual(engine.getProject().parts, before.projects[0].parts);
  assert.equal(engine.getProject().joints.length, 0);
});

test('slot derives from A thickness, independently of B thickness and common world transform', async () => {
  const { engine, projectId, args } = await fixture({
    childThickness: 1.5,
    hostThickness: 3.2,
    hostRotation: [-90, 0, 37],
  });
  args.depth = 5;
  args.clearance = 0.15;
  const parent = new THREE.Matrix4().compose(
    new THREE.Vector3(126, -52, 278),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0.4, 1.1, -0.3)),
    new THREE.Vector3(1, 1, 1),
  );
  for (const part of engine.getProject().parts) {
    const matrix = parent.clone().multiply(partMatrix(part));
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    matrix.decompose(position, quaternion, scale);
    const euler = new THREE.Euler().setFromQuaternion(quaternion, 'XYZ');
    await engine.execute('kap_part_transform', {
      projectId,
      partId: part.id,
      position: position.toArray(),
      rotation: [euler.x, euler.y, euler.z].map(THREE.MathUtils.radToDeg),
    });
  }
  const plan = createConnectorCommands(engine.getProject(), args);
  close(plan.summary.slot.width, 10.15);
  close(plan.summary.slot.thicknessWidth, 1.65);
  close(plan.summary.slot.areaRemoved, 10.15 * 1.65);
  close(plan.summary.protrusionBeyondHost, 1.8);
  await engine.execute('kap_batch', { projectId, commands: plan.commands });
  const p = engine.getProject();
  assert.equal(jointCheck(p, p.joints[0]).aligned, true);
});

test('stale connector plans and failed final operations leave both profiles unchanged', async () => {
  const { engine, projectId, args } = await fixture();
  const plan = createConnectorCommands(engine.getProject(), args);
  await engine.execute('kap_project_update', { projectId, changes: { name: '发生了其他编辑' } });
  const current = engine.state;
  await assert.rejects(
    engine.execute('kap_batch', { projectId, commands: plan.commands }),
    (e: any) => e.code === 'REVISION_CONFLICT',
  );
  assert.deepEqual(engine.state, current);
  const fresh = createConnectorCommands(engine.getProject(), args);
  fresh.commands.push({
    name: 'kap_material_assign',
    args: { projectId, partIds: [args.partA], materialId: 'missing' },
  });
  await assert.rejects(engine.execute('kap_batch', { projectId, commands: fresh.commands }));
  assert.deepEqual(engine.state, current);
});

test('nonorthogonal plates, wrong edge directions, edge width and contact gap are rejected', async () => {
  const { engine, args } = await fixture();
  const before = engine.state;
  for (const change of [
    { angle: 90 },
    { angle: 0 },
    { edgeCenter: [0, 5] },
    { width: 50 },
    { depth: 1 },
    { clearance: -0.1 },
  ]) {
    assert.throws(() =>
      createConnectorCommands(engine.getProject(), { ...args, ...change } as ConnectorArgs),
    );
  }
  assert.deepEqual(engine.state, before);
  const badPlane = await fixture({ hostRotation: [0, 0, 0] });
  assert.throws(
    () => createConnectorCommands(badPlane.engine.getProject(), badPlane.args),
    (e: any) => e.code === 'CONNECTOR_ALIGNMENT',
  );
  const gap = await fixture({ edgeY: 3 });
  assert.throws(
    () => createConnectorCommands(gap.engine.getProject(), gap.args),
    (e: any) => e.code === 'CONNECTOR_CONTACT' && Math.abs(e.details.deviationMm - 2) < 1e-6,
  );
  const wrongAxis = { ...args, edgeCenter: [20, 25] as [number, number], angle: 0 };
  assert.throws(
    () => createConnectorCommands(engine.getProject(), wrongAxis),
    (e: any) => e.code === 'CONNECTOR_ALIGNMENT',
  );
});

test('existing host holes, edge breaks and locked endpoints block paired changes', async () => {
  const { engine, projectId, args } = await fixture();
  await engine.execute('kap_profile_hole_add', {
    projectId,
    partId: args.partB,
    outline: rectangle(-3, -3, 6, 6),
  });
  const original = engine.state;
  assert.throws(
    () => createConnectorCommands(engine.getProject(), args),
    (e: any) => e.code === 'CONNECTOR_SLOT_CONFLICT',
  );
  assert.deepEqual(engine.state, original);
  const edge = await fixture();
  await edge.engine.execute('kap_part_transform', {
    projectId: edge.projectId,
    partId: edge.args.partA,
    position: [58, 0, 0],
  });
  assert.throws(
    () => createConnectorCommands(edge.engine.getProject(), edge.args),
    (e: any) => e.code === 'CONNECTOR_SLOT_CONFLICT',
  );
  for (const endpoint of ['partA', 'partB'] as const) {
    const locked = await fixture();
    await locked.engine.execute('kap_part_update', {
      projectId: locked.projectId,
      partId: locked.args[endpoint],
      changes: { locked: true },
    });
    const snapshot = locked.engine.state;
    assert.throws(
      () => createConnectorCommands(locked.engine.getProject(), locked.args),
      (e: any) => e.code === 'LOCKED',
    );
    assert.deepEqual(locked.engine.state, snapshot);
  }
});

test('outward tab cannot bridge across a concave gap into another part of its own outline', async () => {
  const { engine, projectId, args } = await fixture();
  await engine.execute('kap_profile_set', {
    projectId,
    partId: args.partA,
    outline: [
      [-20, 0],
      [20, 0],
      [20, 50],
      [10, 50],
      [10, 10],
      [-10, 10],
      [-10, 50],
      [-20, 50],
    ],
    holes: [],
  });
  await engine.execute('kap_part_transform', {
    projectId,
    partId: args.partB,
    position: [-9, 0, 0],
    rotation: [0, 90, 0],
  });
  const before = engine.state;
  assert.throws(
    () =>
      createConnectorCommands(engine.getProject(), { ...args, edgeCenter: [-10, 25], angle: 0, depth: 25 }),
    (e: any) => e.code === 'CONNECTOR_CONFLICT',
  );
  assert.deepEqual(engine.state, before);
});
