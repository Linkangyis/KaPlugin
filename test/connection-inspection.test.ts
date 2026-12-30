import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createProject } from '../src/core/defaults';
import { EditorEngine } from '../src/core/engine';
import { booleanProfile, partMatrix, rectangle } from '../src/core/geometry';
import type { Joint, Part, Project, Vec3 } from '../src/core/types';
import { createConnectorCommands } from '../src/manufacturing/connectors';
import { inspectConnections } from '../src/manufacturing/connection-inspection';

function part(
  p: Project,
  id: string,
  position: Vec3 = [0, 0, 0],
  rotation: Vec3 = [0, 0, 0],
  width = 20,
  height = 20,
): Part {
  return {
    id,
    code: id,
    name: id,
    outline: rectangle(-width / 2, 0, width, height),
    holes: [],
    thickness: 2,
    position,
    rotation,
    materialId: p.materials[0].id,
    moduleId: null,
    visible: true,
    locked: false,
    notes: '',
  };
}
function glue(id: string, partA: string, partB: string, anchorA: Vec3, anchorB: Vec3): Joint {
  return { id, name: id, type: 'glue', partA, partB, anchorA, anchorB, clearance: 0.15, notes: '' };
}
function sixParts() {
  const p = createProject('六片可制造小屋');
  const base = part(p, '底板', [0, 1, 0], [-90, 0, 0], 80, 60);
  base.outline = rectangle(-40, -30, 80, 60);
  const roof = part(p, '顶板', [0, 43, 0], [-90, 0, 0], 80, 60);
  roof.outline = rectangle(-40, -30, 80, 60);
  p.parts = [
    base,
    part(p, '前板', [0, 2, 29], [0, 0, 0], 80, 40),
    part(p, '后板', [0, 2, -29], [0, 0, 0], 80, 40),
    part(p, '左板', [-39, 2, 0], [0, 90, 0], 56, 40),
    part(p, '右板', [39, 2, 0], [0, 90, 0], 56, 40),
    roof,
  ];
  p.joints = [
    glue('前板胶接', '底板', '前板', [0, -29, 1], [0, 0, 0]),
    glue('后板胶接', '底板', '后板', [0, 29, 1], [0, 0, 0]),
    glue('左板胶接', '底板', '左板', [-39, 0, 1], [0, 0, 0]),
    glue('右板胶接', '底板', '右板', [39, 0, 1], [0, 0, 0]),
    glue('屋顶胶接', '前板', '顶板', [0, 40, 0], [0, -29, -1]),
  ];
  return p;
}
const codes = (p: Project) => inspectConnections(p).diagnostics.map((d) => d.code);
async function tabFixture(depth = 4) {
  const engine = new EditorEngine();
  const { id: projectId } = await engine.execute('kap_project_create', { name: '生产插舌' });
  const { id: partA } = await engine.execute('kap_part_create', {
    projectId,
    name: '立板',
    shape: 'polygon',
    outline: rectangle(-20, 1, 40, 50),
    thickness: 2,
  });
  const { id: partB } = await engine.execute('kap_part_create', {
    projectId,
    name: '底板',
    shape: 'rectangle',
    width: 120,
    height: 100,
    thickness: 2,
    rotation: [-90, 0, 0],
  });
  const plan = createConnectorCommands(engine.getProject(), {
    partA,
    partB,
    edgeCenter: [0, 1],
    width: 10,
    depth,
    angle: -90,
    clearance: 0.2,
  });
  await engine.execute('kap_batch', { projectId, commands: plan.commands });
  return engine.getProject();
}

test('six genuinely contacting parts form one assembly without mutating project; global rotation is invariant', () => {
  const p = sixParts();
  const before = JSON.stringify(p);
  const r = inspectConnections(p);
  assert.deepEqual(r.invalidJoints, [], JSON.stringify(r.diagnostics));
  assert.equal(r.validJoints.length, 5);
  assert.equal(r.connectedComponents.length, 1);
  assert.deepEqual(r.unconnectedPartIds, []);
  assert.equal(JSON.stringify(p), before);
  const transform = new THREE.Matrix4().compose(
    new THREE.Vector3(45, -6, 102),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, 0.3, 0.4)),
    new THREE.Vector3(1, 1, 1),
  );
  for (const part of p.parts) {
    const m = transform.clone().multiply(partMatrix(part));
    const v = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    m.decompose(v, q, s);
    part.position = v.toArray();
    const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
    part.rotation = [e.x, e.y, e.z].map(THREE.MathUtils.radToDeg) as Vec3;
  }
  const rotated = inspectConnections(p);
  assert.deepEqual(rotated.invalidJoints, [], JSON.stringify(rotated.diagnostics));
});

test('single-piece products need no joints; all hidden/locked disconnected physical pieces are checked', () => {
  const p = createProject();
  p.parts = [part(p, '单片')];
  assert.deepEqual(inspectConnections(p).diagnostics, []);
  p.parts.push({ ...part(p, '隐藏锁定'), visible: false, locked: true, position: [100, 0, 0] });
  const r = inspectConnections(p);
  assert.deepEqual(r.unconnectedPartIds, ['单片', '隐藏锁定']);
  assert.equal(r.connectedComponents.length, 2);
  assert.ok(r.diagnostics.some((d) => d.code === 'ASSEMBLY_DISCONNECTED'));
});

test('every part having a valid joint still fails when independent connected components exist', () => {
  const p = sixParts();
  const second = sixParts();
  for (const v of second.parts) {
    v.id += '-二';
    v.code += '-二';
    v.position[0] += 200;
  }
  for (const j of second.joints) {
    j.id += '-二';
    j.partA += '-二';
    j.partB += '-二';
  }
  p.parts.push(...second.parts);
  p.joints.push(...second.joints);
  const r = inspectConnections(p);
  assert.equal(r.validJoints.length, 10);
  assert.deepEqual(r.unconnectedPartIds, []);
  assert.equal(r.connectedComponents.length, 2);
  assert.ok(r.diagnostics.some((d) => d.code === 'ASSEMBLY_DISCONNECTED'));
});

test('glue accepts finite opposing contact surfaces including a 0.075 mm gap, but never arbitrary clearance', () => {
  const p = sixParts();
  p.parts[1].position[1] += 0.075;
  p.joints = [p.joints[0]];
  p.parts = p.parts.slice(0, 2);
  assert.deepEqual(inspectConnections(p).invalidJoints, []);
  p.parts[1].position[1] += 10;
  p.joints[0].clearance = 1000;
  assert.ok(codes(p).includes('CONNECTION_GLUE_INVALID'));
});

test('glue cannot use a hole or interior anchor, point-only contact, or mask real material overlap', () => {
  const inside = sixParts();
  inside.joints[0].anchorA[2] = 0;
  assert.ok(codes(inside).includes('CONNECTION_GLUE_INVALID'));
  const hole = sixParts();
  hole.parts[0].holes = [rectangle(-3, -30 + 0.1, 6, 5)];
  assert.ok(codes(hole).includes('CONNECTION_GLUE_INVALID'));
  const p = createProject();
  const a = part(p, 'a');
  const b = part(p, 'b', [0, 0, 1]);
  p.parts = [a, b];
  p.joints = [glue('穿模胶接', 'a', 'b', [0, 0, 0], [0, 0, 0])];
  assert.ok(inspectConnections(p).invalidJoints.length);
  const corner = createProject();
  corner.parts = [part(corner, 'a'), part(corner, 'b', [20, 20, 0])];
  corner.joints = [glue('点接触', 'a', 'b', [10, 20, 0], [-10, 0, 0])];
  assert.ok(codes(corner).includes('CONNECTION_GLUE_INVALID'));
});

test('self, missing endpoint, and duplicate records are explicit failures', () => {
  const p = sixParts();
  p.joints.push(
    { ...p.joints[0], id: 'duplicate' },
    { ...p.joints[0], id: 'self', partB: p.joints[0].partA },
    { ...p.joints[0], id: 'missing', partB: 'gone' },
  );
  const r = inspectConnections(p);
  assert.deepEqual(r.invalidJoints, ['duplicate', 'self', 'missing']);
  assert.ok(r.diagnostics.some((d) => d.code === 'CONNECTION_DUPLICATE'));
  assert.ok(r.diagnostics.some((d) => d.code === 'CONNECTION_SELF_REFERENCE'));
  assert.ok(r.diagnostics.some((d) => d.code === 'CONNECTION_INVALID_REFERENCE'));
});

test('paired connector real tab, closed slot, root contact and extra protruding depth all validate', async () => {
  for (const depth of [2, 4]) {
    const p = await tabFixture(depth);
    const r = inspectConnections(p);
    assert.deepEqual(r.invalidJoints, [], JSON.stringify(r.diagnostics));
    assert.equal(r.connectedComponents.length, 1);
  }
});

test('host-midplane anchor convention and an actual three-sided open slot remain valid', async () => {
  const p = await tabFixture();
  p.joints[0].anchorA[1] = 0;
  p.joints[0].anchorB[2] = 0;
  let r = inspectConnections(p);
  assert.deepEqual(r.invalidJoints, [], JSON.stringify(r.diagnostics));
  Object.assign(p.parts[1], booleanProfile(p.parts[1], rectangle(-5.1, -50.1, 10.2, 50.1), 'difference'));
  r = inspectConnections(p);
  assert.deepEqual(r.invalidJoints, [], JSON.stringify(r.diagnostics));
});

test('valid glue contact at one location does not exempt overlapping material elsewhere on that pair', () => {
  const p = createProject();
  const a = part(p, 'a');
  const b = part(p, 'b', [20, 0, 0]);
  Object.assign(b, booleanProfile(b, rectangle(-11, 10, 2, 2), 'union'));
  p.parts = [a, b];
  p.joints = [glue('有接触但穿模', 'a', 'b', [10, 1, 0], [-10, 1, 0])];
  const r = inspectConnections(p);
  assert.ok(
    r.diagnostics.some((d) => d.code === 'CONNECTION_SOLID_INTERSECTION'),
    JSON.stringify(r),
  );
});

test('contact elsewhere on two complex faces cannot validate glue anchors over a local void', () => {
  const p = createProject();
  const a = part(p, 'a');
  const b = part(p, 'b', [0, 0, 2]);
  a.outline = [
    [0, 0],
    [10, 0],
    [10, 10],
    [20, 10],
    [20, 20],
    [0, 20],
  ];
  b.outline = [
    [10.1, 0],
    [20, 0],
    [20, 20],
    [0, 20],
    [0, 10],
    [10.1, 10],
  ];
  p.parts = [a, b];
  p.joints = [glue('远端接触不等于胶点接触', 'a', 'b', [10, 5, 1], [10.1, 5, -1])];
  assert.ok(codes(p).includes('CONNECTION_GLUE_INVALID'));
  p.joints[0].anchorA = [5, 15, 1];
  p.joints[0].anchorB = [5, 15, -1];
  assert.deepEqual(inspectConnections(p).invalidJoints, []);
});

test('large clearance and shared module metadata cannot turn an oversized opening or remote part into a joint', async () => {
  const p = await tabFixture();
  p.joints[0].clearance = 1000;
  p.parts[1].holes = [rectangle(-30, -20, 60, 40)];
  for (const part of p.parts) {
    part.moduleId = 'same-module';
  }
  p.modules = [
    { id: 'same-module', name: '同一组', color: '#ffffff', partIds: p.parts.map((p) => p.id), notes: '' },
  ];
  let r = inspectConnections(p);
  assert.deepEqual(r.validJoints, []);
  assert.equal(r.unconnectedPartIds.length, 2);
  assert.equal(r.connectedComponents.length, 2);
  p.parts[0].position[0] += 100;
  r = inspectConnections(p);
  assert.deepEqual(r.validJoints, []);
  assert.ok(
    r.diagnostics.some((d) => d.code === 'CONNECTION_TAB_SLOT_INVALID' && d.message.includes('锚点未对齐')),
  );
  p.joints[0].type = 'magical-attachment' as Joint['type'];
  assert.ok(codes(p).includes('CONNECTION_UNKNOWN_TYPE'));
});

test('tab metadata without geometry, old anchor-only joints, missing or oversized slot and root gap fail', async () => {
  const good = await tabFixture();
  for (const mutate of [
    (p: Project) => {
      delete p.joints[0].tab;
    },
    (p: Project) => {
      p.parts[0].outline = rectangle(-20, 1, 40, 50);
    },
    (p: Project) => {
      p.parts[1].holes = [];
    },
    (p: Project) => {
      p.parts[1].holes = [rectangle(-20, -15, 40, 30)];
    },
    (p: Project) => {
      p.parts[0].position[1] += 0.3;
      p.joints[0].anchorB[2] += 0.3;
    },
    (p: Project) => {
      p.joints[0].tab!.width = 8;
    },
  ]) {
    const p = structuredClone(good);
    mutate(p);
    const r = inspectConnections(p);
    assert.equal(r.validJoints.length, 0, JSON.stringify(r));
    assert.ok(r.diagnostics.some((d) => d.code === 'CONNECTION_TAB_SLOT_INVALID'));
  }
});

test('slot test checks complete cross-section, not only its four corners', async () => {
  const p = await tabFixture();
  // The concave slot leaves a strip of real material across the tongue even though all four corners fit.
  p.parts[1].holes = [
    [
      [-5.1, -1.1],
      [5.1, -1.1],
      [5.1, 1.1],
      [2, 1.1],
      [2, -0.5],
      [-2, -0.5],
      [-2, 1.1],
      [-5.1, 1.1],
    ],
  ];
  const r = inspectConnections(p);
  assert.equal(r.validJoints.length, 0);
  assert.ok(
    r.diagnostics.some((d) => d.code === 'CONNECTION_TAB_SLOT_INVALID' && d.message.includes('整个实体')),
  );
});

test('true complementary open cross-laps pass while uncut, one-sided or wide notches fail', () => {
  const p = createProject();
  const a = part(p, 'a');
  const b = part(p, 'b', [0, 0, 0], [0, 90, 0]);
  Object.assign(a, booleanProfile(a, rectangle(-1.1, -0.1, 2.2, 10.2), 'difference'));
  Object.assign(b, booleanProfile(b, rectangle(-1.1, 9.9, 2.2, 10.2), 'difference'));
  p.parts = [a, b];
  p.joints = [
    {
      id: 'cross',
      name: '互补半插',
      type: 'cross-lap',
      partA: 'a',
      partB: 'b',
      anchorA: [0, 10, 0],
      anchorB: [0, 10, 0],
      clearance: 0.2,
      notes: '',
    },
  ];
  const r = inspectConnections(p);
  assert.deepEqual(r.invalidJoints, [], JSON.stringify(r.diagnostics));
  for (const mutate of [
    (p: Project) => {
      p.parts[0].outline = rectangle(-10, 0, 20, 20);
    },
    (p: Project) => {
      p.parts[1].outline = structuredClone(p.parts[0].outline);
    },
    (p: Project) => {
      Object.assign(p.parts[0], booleanProfile(p.parts[0], rectangle(-5, -0.1, 10, 10.2), 'difference'));
    },
  ]) {
    const bad = structuredClone(p);
    mutate(bad);
    assert.ok(codes(bad).includes('CONNECTION_CROSS_LAP_INVALID'));
  }
});

test('more than 1000 parts are checked and disconnected physical parts still fail', () => {
  const p = createProject();
  p.parts = Array.from({ length: 1001 }, (_, i) => part(p, String(i)));
  const result = inspectConnections(p);
  assert.equal(result.unconnectedPartIds.length, 1001);
  assert.ok(!result.diagnostics.some((d) => d.code === 'CONNECTION_INSPECTION_LIMIT'));
  assert.ok(result.diagnostics.some((d) => d.code === 'ASSEMBLY_DISCONNECTED'));
});
