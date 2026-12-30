import assert from 'node:assert/strict';
import test from 'node:test';
import type { AssemblyStep, Joint, Part, Project, Vec3 } from '../src/core/types';
import { planTutorialContext } from '../src/render/tutorial-context';

const part = (id: string, moduleId: string | null = null): Part => ({
  id,
  code: id,
  name: id,
  outline: [
    [0, 0],
    [20, 0],
    [20, 15],
    [0, 15],
  ],
  holes: [],
  thickness: 2,
  position: [0, 0, 0],
  rotation: [0, 0, 0],
  moduleId,
  materialId: 'paper',
  visible: true,
  locked: false,
  notes: '',
});
const step = (id: string, partIds: string[], direction: Vec3 = [0, 1, 0], distance = 40): AssemblyStep => ({
  id,
  name: id,
  partIds,
  direction,
  distance,
  duration: 2,
  notes: '',
  cameraId: null,
});
const joint = (id: string, partA: string, partB: string, type: Joint['type'] = 'tab-slot'): Joint => ({
  id,
  name: id,
  partA,
  partB,
  type,
  anchorA: [1, 2, 3],
  anchorB: [4, 5, 6],
  clearance: 0.15,
  notes: '',
});
const project = (ids: string[]): Project => ({
  schemaVersion: 1,
  id: 'project',
  name: '安装上下文',
  revision: 1,
  createdAt: '',
  updatedAt: '',
  settings: {
    units: 'mm',
    defaultThickness: 2,
    clearance: 0.15,
    gridSize: 5,
    snap: true,
    background: '#fff',
  },
  parts: ids.map((id) => part(id)),
  modules: [],
  joints: [],
  steps: [],
  materials: [],
  assets: [],
  cameras: [],
});

test('street-detail card retains its base slots and door receiver, not the later building', () => {
  const p = project(['P01', 'P06', 'P22', 'P23', 'P24', 'P25', 'P26', 'P27', 'roof']);
  const ids = ['P22', 'P23', 'P24', 'P25', 'P26', 'P27'];
  p.steps = [
    step('base', ['P01']),
    step('wall', ['P06']),
    step('street', ids, [0, 0, 2], 65),
    step('roof', ['roof']),
  ];
  p.joints = [
    joint('door', 'P22', 'P06', 'glue'),
    ...['P23', 'P24', 'P25', 'P27'].map((id) => joint(id, id, 'P01')),
    joint('sign', 'P26', 'P27', 'glue'),
    joint('later', 'roof', 'P22'),
  ];
  p.parts[0].visible = false;
  const original = JSON.stringify(p);
  const plan = planTutorialContext(p, ids);
  assert.deepEqual(plan.contextPartIds, ['P01', 'P06']);
  assert.deepEqual(
    plan.connections.map((connection) => connection.jointId),
    ['door', 'P23', 'P24', 'P25', 'P27'],
  );
  assert.deepEqual(plan.offsets.P22, [0, 0, 50]);
  assert.equal(plan.connections[0].type, 'glue');
  assert.equal(JSON.stringify(p), original);
});

test('a subset card includes earlier same-step pieces and reverses joint anchors correctly', () => {
  const p = project(['base', 'first', 'second', 'third']);
  p.steps = [step('base', ['base']), step('pieces', ['first', 'second', 'third'])];
  p.joints = [
    joint('reverse', 'first', 'second'),
    joint('future', 'second', 'third'),
    joint('base', 'second', 'base'),
  ];
  const plan = planTutorialContext(p, ['second'], 'pieces');
  assert.deepEqual(plan.contextPartIds, ['base', 'first']);
  assert.deepEqual(plan.connections[0], {
    jointId: 'reverse',
    movingPartId: 'second',
    targetPartId: 'first',
    movingAnchor: [4, 5, 6],
    targetAnchor: [1, 2, 3],
    type: 'tab-slot',
  });
  plan.connections[0].movingAnchor[0] = 999;
  assert.equal(p.joints[0].anchorB[0], 4, 'returned local anchors must not alias the project');
});

test('an explicit repeated step uses that installation event and its direction', () => {
  const p = project(['moving', 'receiver']);
  p.steps = [
    step('early', ['moving'], [0, 1, 0], 30),
    step('middle', ['receiver']),
    step('again', ['moving'], [-3, 0, 4], 20),
  ];
  p.joints = [joint('j', 'moving', 'receiver')];
  assert.deepEqual(planTutorialContext(p, ['moving']).contextPartIds, []);
  const plan = planTutorialContext(p, ['moving'], 'again');
  assert.deepEqual(plan.contextPartIds, ['receiver']);
  assert.deepEqual(plan.offsets.moving, [-12, 0, 16]);
});

test('without steps, declared module order excludes future modules and later page pieces', () => {
  const p = project(['base', 'first', 'second', 'third', 'future']);
  p.parts.forEach((part) => {
    part.moduleId = part.id === 'base' ? 'a' : part.id === 'future' ? 'c' : 'b';
  });
  p.modules = [
    { id: 'a', name: 'a', color: '#fff', notes: '', partIds: ['base'] },
    { id: 'b', name: 'b', color: '#fff', notes: '', partIds: ['first', 'second', 'third', 'future'] },
    { id: 'c', name: 'c', color: '#fff', notes: '', partIds: ['future'] },
  ];
  p.joints = [
    joint('base', 'second', 'base'),
    joint('first', 'second', 'first'),
    joint('third', 'second', 'third'),
    joint('future', 'second', 'future'),
  ];
  const plan = planTutorialContext(p, ['second']);
  assert.deepEqual(plan.contextPartIds, ['base', 'first']);
  assert.deepEqual(plan.offsets.second, [0, 0, 0]);
});

test('with no chronology, explicit boundary joints provide context without a fabricated path', () => {
  const p = project(['moving', 'receiver']);
  p.joints = [joint('j', 'moving', 'receiver')];
  const plan = planTutorialContext(p, ['moving']);
  assert.deepEqual(plan.contextPartIds, ['receiver']);
  assert.deepEqual(plan.offsets.moving, [0, 0, 0]);
  assert.deepEqual(p.parts[1].holes, [], 'the planner never fabricates receiving holes');
});

test('unknown, zero and invalid directions never invent an insertion offset', () => {
  const p = project(['unknown', 'zero', 'bad', 'negative', 'short']);
  p.steps = [
    step('zero', ['zero'], [0, 0, 0]),
    step('bad', ['bad'], [NaN, 1, 0]),
    step('negative', ['negative'], [0, 1, 0], -5),
    step('short', ['short'], [0, 3, 0], 5),
  ];
  const plan = planTutorialContext(
    p,
    p.parts.map((part) => part.id),
  );
  assert.deepEqual(plan.offsets, {
    unknown: [0, 0, 0],
    zero: [0, 0, 0],
    bad: [0, 0, 0],
    negative: [0, 0, 0],
    short: [0, 5, 0],
  });
});

test('known steps do not treat unsequenced parts as already assembled or traverse whole scene', () => {
  const p = project(['receiver', 'active', 'unknown', 'neighbor', 'missing-step']);
  p.steps = [step('base', ['receiver', 'neighbor']), step('active', ['active'])];
  p.joints = [
    joint('direct', 'active', 'receiver'),
    joint('unknown', 'active', 'unknown'),
    joint('transitive', 'receiver', 'neighbor'),
    joint('dangling', 'active', 'not-in-project'),
    joint('unsequenced', 'missing-step', 'receiver'),
  ];
  const plan = planTutorialContext(p, ['active', 'active', 'not-in-project']);
  assert.deepEqual(plan.activePartIds, ['active']);
  assert.deepEqual(plan.contextPartIds, ['receiver']);
  assert.deepEqual(planTutorialContext(p, ['missing-step']).connections, []);
  assert.deepEqual(planTutorialContext(p, []).connections, []);
});

test('floor-module internal glue exposes its true receiver for a separate detail only', () => {
  const p = project(['floor', 'rim']);
  p.parts.forEach((part) => {
    part.moduleId = 'floor-module';
  });
  p.modules = [{ id: 'floor-module', name: '底座', color: '#fff', notes: '', partIds: ['floor', 'rim'] }];
  p.joints = [joint('glue', 'floor', 'rim', 'glue')];
  const plan = planTutorialContext(p, ['rim', 'floor']);
  assert.deepEqual(plan.connections, [], 'the overview must not treat another moving piece as stationary');
  assert.deepEqual(plan.contextPartIds, []);
  assert.deepEqual(plan.internalConnections, [
    {
      jointId: 'glue',
      movingPartId: 'rim',
      targetPartId: 'floor',
      movingAnchor: [4, 5, 6],
      targetAnchor: [1, 2, 3],
      type: 'glue',
    },
  ]);
  assert.deepEqual(plan.offsets.rim, [0, 0, 0], 'module order does not imply an insertion direction');
});

test('internal details obey authored order rather than input order and invent no unknown direction', () => {
  const p = project(['late', 'early', 'unknown']);
  p.steps = [step('assembly', ['early', 'late'], [0, 0, 0])];
  p.joints = [joint('ordered', 'early', 'late', 'glue'), joint('unordered', 'unknown', 'early', 'glue')];
  const original = JSON.stringify(p);
  const plan = planTutorialContext(p, ['late', 'unknown', 'early'], 'assembly');
  assert.deepEqual(
    plan.internalConnections.map((connection) => [
      connection.jointId,
      connection.movingPartId,
      connection.targetPartId,
    ]),
    [['ordered', 'late', 'early']],
  );
  assert.deepEqual(plan.offsets.late, [0, 0, 0]);
  assert.deepEqual(plan.offsets.unknown, [0, 0, 0]);
  assert.equal(JSON.stringify(p), original);
  p.steps = [];
  assert.deepEqual(
    planTutorialContext(p, ['late', 'early']).internalConnections,
    [],
    'joint A/B is not an assembly order',
  );
});
