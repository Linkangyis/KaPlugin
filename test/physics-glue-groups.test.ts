import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../src/core/defaults';
import { rectangle } from '../src/core/geometry';
import type { Joint, Part, Project, Vec3 } from '../src/core/types';
import { inspectConnections } from '../src/manufacturing/connection-inspection';
import { glueGroups } from '../src/physics/glue-groups';
import { makePhysicsInput } from '../src/physics/types';
import { generateBoardMechanismModule } from '../src/mechanics/board-modules';

function plate(p: Project, id: string, position: Vec3 = [0, 0, 0]): Part {
  return {
    id,
    code: id,
    name: id,
    outline: rectangle(-10, -10, 20, 20),
    holes: [],
    thickness: 3,
    position,
    rotation: [0, 0, 0],
    materialId: p.materials[0].id,
    stockId: null,
    moduleId: null,
    visible: true,
    locked: false,
    notes: '',
  };
}
function faceJoint(a: Part, b: Part): Joint {
  return {
    id: 'face-glue',
    name: '真实面胶合',
    type: 'glue',
    partA: a.id,
    partB: b.id,
    anchorA: [0, 0, 1.5],
    anchorB: [0, 0, -1.5],
    clearance: 0,
    notes: '',
  };
}
const ids = (groups: ReturnType<typeof glueGroups>['groups']) =>
  groups.map((group) => group.parts.map((part) => part.id));

test('actual tab/slot geometry keeps contact freedom regardless of joint or part names/notes', () => {
  const p = createProject('不以名称固定');
  const tongue = plate(p, 'tongue');
  const host = plate(p, 'host', [0, 1.5, 0]);
  tongue.outline = rectangle(-2, 0, 4, 10);
  host.outline = rectangle(-20, -20, 40, 40);
  host.rotation = [-90, 0, 0];
  host.holes = [rectangle(-2.1, -1.6, 4.2, 3.2)];
  p.parts = [tongue, host];
  p.joints = [
    {
      id: 'real-slot',
      name: '普通插接',
      type: 'tab-slot',
      partA: tongue.id,
      partB: host.id,
      anchorA: [0, 1.5, 0],
      anchorB: [0, 0, 0],
      clearance: 0.2,
      notes: '',
      tab: { width: 4, depth: 3, direction: [0, -1] },
    },
  ];
  assert.deepEqual(
    inspectConnections(p).invalidJoints,
    [],
    'fixture is a real manufacturable tongue and through slot',
  );
  const ordinary = glueGroups(makePhysicsInput(p));
  assert.equal(ordinary.groups.length, 2);
  assert.equal(ordinary.fixedGlueCount, 0);
  for (const [name, notes] of [
    ['贯穿固定轴', ''],
    ['普通连接', '承力插接必须固定'],
    ['承力插接', '贯穿'],
  ]) {
    p.joints[0].name = name;
    p.joints[0].notes = notes;
    p.parts.forEach((part) => (part.name = '贯穿 承力插接'));
    const snapshot = JSON.stringify(p);
    const renamed = glueGroups(makePhysicsInput(p));
    assert.deepEqual(ids(renamed.groups), ids(ordinary.groups));
    assert.equal(renamed.mechanicalLockCount, 0);
    assert.equal(renamed.contactConnectionCount, 1);
    assert.ok(
      renamed.diagnostics.some(
        (d) => d.code === 'PHYSICS_LEGACY_NAME_LOCK_IGNORED' && d.jointId === 'real-slot',
      ),
    );
    assert.equal(JSON.stringify(p), snapshot, 'migration diagnostic does not rewrite or fake glue');
  }
});

test('only opposing real surface glue can join groups; holes, interior points, overlap and remote faces cannot', () => {
  const p = createProject('真实胶面');
  const a = plate(p, 'a');
  const b = plate(p, 'b', [0, 0, 3]);
  p.parts = [a, b];
  p.joints = [faceJoint(a, b)];
  const snapshot = JSON.stringify(p);
  const good = glueGroups(makePhysicsInput(p));
  assert.equal(good.fixedGlueCount, 1);
  assert.deepEqual(ids(good.groups), [['a', 'b']]);
  assert.equal(good.mechanicalLockCount, 0);
  assert.equal(JSON.stringify(p), snapshot);
  for (const fault of ['hole', 'interior', 'overlap', 'remote', 'onlyPoint'] as const) {
    const q = structuredClone(p);
    const second = q.parts[1];
    const joint = q.joints[0];
    if (fault === 'hole') {
      second.holes = [rectangle(-2, -2, 4, 4)];
    }
    if (fault === 'interior') {
      second.position = [0, 0, 0];
      joint.anchorA = [0, 0, 0];
      joint.anchorB = [0, 0, 0];
    }
    if (fault === 'overlap') {
      second.position[2] -= 0.1;
    }
    if (fault === 'remote') {
      second.position[2] += 0.5;
      joint.clearance = 1000;
    }
    if (fault === 'onlyPoint') {
      second.position = [20, 20, 3];
      joint.anchorA = [10, 10, 1.5];
      joint.anchorB = [-10, -10, -1.5];
    }
    const bad = glueGroups(makePhysicsInput(q));
    assert.equal(bad.fixedGlueCount, 0, fault);
    assert.equal(bad.groups.length, 2, fault);
    assert.ok(
      bad.diagnostics.some((d) => d.code === 'PHYSICS_GLUE_NOT_APPLIED'),
      fault,
    );
    assert.ok(
      inspectConnections(q).invalidJoints.includes(joint.id),
      'physics and production use the same material-surface rule',
    );
  }
});

test('real factory face stacks and square-core journal edge glue remain one dynamic compound with a complete Part BOM', () => {
  for (const recipe of [{ type: 'shaft-stack' }, { type: 'square-pin' }] as const) {
    const p = createProject('真实板制刚体');
    const module = generateBoardMechanismModule(
      {
        prefix: recipe.type,
        stockId: null,
        materialId: p.materials[0].id,
        thicknessMm: 3,
        minimumBridgeMm: 2,
        center: [0, 30, 0],
      },
      recipe,
    );
    p.parts = module.parts;
    p.joints = module.glueJoints;
    assert.deepEqual(inspectConnections(p).invalidJoints, []);
    const result = glueGroups(makePhysicsInput(p));
    assert.equal(result.groups.length, 1, JSON.stringify(result.diagnostics));
    assert.equal(result.fixedGlueCount, module.glueJoints.length);
    assert.deepEqual(ids(result.groups).flat().sort(), p.parts.map((part) => part.id).sort());
    assert.equal(result.contactConnectionCount, 0);
    assert.equal(result.mechanicalLockCount, 0);
  }
});
