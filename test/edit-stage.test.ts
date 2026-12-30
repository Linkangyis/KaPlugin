import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { EditorEngine } from '../src/core/engine';
import { jointCheck, localToWorld, partQuaternion } from '../src/core/geometry';
import type { Vec3 } from '../src/core/types';

const rejectCode = (work: Promise<unknown>, code: string) =>
  assert.rejects(work, (error: any) => error.code === code);
async function setup() {
  const engine = new EditorEngine();
  const result = await engine.execute('kap_project_create', { name: '逐层建模测试' });
  return { engine, projectId: result.id };
}
const command = (name: string, args: Record<string, unknown>, as?: string) => ({
  name,
  args,
  ...(as ? { as } : {}),
});
const ref = (alias: string) => ({ $ref: alias });
const closeVector = (a: number[], b: number[]) =>
  a.forEach((value, index) => assert.ok(Math.abs(value - b[index]) < 1e-9, `${a} != ${b}`));

test('each edit stage makes one observable commit, resolves prior IDs, and returns compact identities', async () => {
  const { engine, projectId } = await setup();
  const observed: number[] = [];
  engine.subscribe((state) => observed.push(state.projects[0].parts.length));
  const base = await engine.execute('kap_edit_stage', {
    projectId,
    expectedRevision: 0,
    label: '01 底座',
    commands: [
      command('kap_module_create', { name: '底座模块' }, 'baseModule'),
      command(
        'kap_part_create',
        { name: '底座', width: 90, height: 60, moduleId: ref('baseModule') },
        'base',
      ),
      command('kap_step_create', { name: '放置底座', partIds: [ref('base.id')] }, 'baseStep'),
    ],
  });
  assert.equal(base.revision, 1);
  assert.equal(base.label, '01 底座');
  assert.deepEqual(observed, [1]);
  assert.deepEqual(base.createdPartIds, [base.idMap.base]);
  assert.deepEqual(base.changedPartIds, [base.idMap.base]);
  const project = engine.getProject(projectId);
  assert.equal(project.parts[0].moduleId, base.idMap.baseModule);
  assert.deepEqual(project.steps[0].partIds, [base.idMap.base]);
  assert.equal(base.results[1].id, base.idMap.base);
  assert.equal(base.results[1].as, 'base');
  assert.ok(!/"(outline|holes|project|part|module)":/.test(JSON.stringify(base)));
  const wall = await engine.execute('kap_edit_stage', {
    projectId,
    expectedRevision: base.revision,
    label: '02 墙面',
    commands: [command('kap_part_create', { name: '墙面', width: 80, height: 50 }, 'wall')],
  });
  assert.equal(wall.revision, 2);
  assert.deepEqual(observed, [1, 2]);
  const history = await engine.execute('kap_history_get', { projectId });
  assert.deepEqual(
    history.undo.map((item: any) => item.label),
    ['建模阶段 · 01 底座', '建模阶段 · 02 墙面'],
  );
  await engine.execute('kap_history_undo', { projectId });
  assert.equal(engine.getProject(projectId).parts.length, 1);
  const restored = await engine.execute('kap_history_redo', { projectId });
  assert.equal(restored.revision, 4);
  assert.equal(engine.getProject(projectId).parts[1].id, wall.idMap.wall);
});

test('edit stage requires revision, preserves state on stale revision, and restricts transactions', async () => {
  const { engine, projectId } = await setup();
  const commands = [command('kap_part_create', {})];
  await rejectCode(
    engine.execute('kap_edit_stage', { projectId, label: '底座', commands }),
    'INVALID_ARGUMENT',
  );
  await engine.execute('kap_edit_stage', { projectId, expectedRevision: 0, label: '底座', commands });
  const before = engine.state;
  await rejectCode(
    engine.execute('kap_edit_stage', { projectId, expectedRevision: 0, label: '过期阶段', commands }),
    'REVISION_CONFLICT',
  );
  await rejectCode(
    engine.execute('kap_edit_stage', { projectId, expectedRevision: 1, label: ' ', commands }),
    'INVALID_ARGUMENT',
  );
  await rejectCode(
    engine.execute('kap_edit_stage', {
      projectId,
      expectedRevision: 1,
      label: '过大阶段',
      commands: Array.from({ length: 51 }, () => command('kap_part_create', {})),
    }),
    'INVALID_ARGUMENT',
  );
  for (const name of [
    'kap_edit_stage',
    'kap_batch',
    'kap_project_import_data',
    'kap_project_create',
    'kap_selection_set',
    'kap_part_list',
    'kap_project_close',
    'kap_history_undo',
  ]) {
    await rejectCode(
      engine.execute('kap_edit_stage', {
        projectId,
        expectedRevision: 1,
        label: '非法操作',
        commands: [command('kap_part_create', {}), command(name, {})],
      }),
      'INVALID_ARGUMENT',
    );
  }
  assert.deepEqual(engine.state, before);
});

test('alias failures and invalid final references roll back an entire stage without events or history', async () => {
  const { engine, projectId } = await setup();
  let events = 0;
  engine.subscribe(() => events++);
  const before = engine.state;
  const badCommands = [
    [command('kap_part_create', {}, 'same'), command('kap_part_create', {}, 'same')],
    [
      command('kap_part_create', {}, 'first'),
      command('kap_module_create', { partIds: [ref('later')] }, 'module'),
      command('kap_part_create', {}, 'later'),
    ],
    [
      command('kap_part_create', {}, 'first'),
      command('kap_part_update', { partId: ref('missing'), changes: { name: '不能保留' } }),
    ],
    [
      command('kap_part_create', {}, 'first'),
      command('kap_part_update', { partId: { $ref: 'first', extra: true }, changes: { name: '不能保留' } }),
    ],
    [
      command('kap_part_create', {}, 'first'),
      command('kap_part_update', { partId: ref('first.part.id'), changes: { name: '不能保留' } }),
    ],
    [
      command('kap_part_create', {}, 'first'),
      command('kap_part_update', { partId: { $ref: 1 }, changes: { name: '不能保留' } }),
    ],
    [
      command('kap_part_create', {}, 'first'),
      command('kap_part_update', { partId: ref('first'), changes: { name: '修改' } }, 'notNew'),
    ],
  ];
  for (const commands of badCommands) {
    await rejectCode(
      engine.execute('kap_edit_stage', { projectId, expectedRevision: 0, label: '失败阶段', commands }),
      'INVALID_ARGUMENT',
    );
    assert.deepEqual(engine.state, before);
  }
  await rejectCode(
    engine.execute('kap_edit_stage', {
      projectId,
      expectedRevision: 0,
      label: '引用失败',
      commands: [
        command('kap_part_create', {}, 'first'),
        command('kap_part_update', { partId: ref('first'), changes: { materialId: 'missing' } }),
      ],
    }),
    'INVALID_REFERENCE',
  );
  assert.deepEqual(engine.state, before);
  assert.equal(events, 0);
  const history = await engine.execute('kap_history_get', { projectId });
  assert.equal(history.canUndo, false);
});

test('batch retains complete legacy results while allowing new aliases and safe nested refs', async () => {
  const { engine, projectId } = await setup();
  const result = await engine.execute('kap_batch', {
    projectId,
    commands: [
      command('kap_part_create', { name: '原片' }, 'original'),
      command('kap_part_duplicate', { partId: ref('original.id'), offset: [20, 0, 0] }, 'copy'),
      command('kap_module_create', { name: '组合', partIds: [ref('original'), ref('copy')] }, 'module'),
    ],
  });
  assert.ok(result.results[0].part.outline);
  assert.equal(result.results[0].revision, 1);
  assert.equal(result.results[1].id, result.idMap.copy);
  assert.deepEqual(result.results[2].module.partIds, [result.idMap.original, result.idMap.copy]);
  const before = engine.state;
  await rejectCode(
    engine.execute('kap_batch', {
      projectId,
      commands: [command('kap_part_update', { partId: ref('original'), changes: { name: '别名不跨事务' } })],
    }),
    'INVALID_ARGUMENT',
  );
  await rejectCode(
    engine.execute('kap_batch', {
      projectId,
      commands: [command('kap_edit_stage', { label: '嵌套', commands: [] })],
    }),
    'INVALID_ARGUMENT',
  );
  assert.deepEqual(engine.state, before);
});

test('stage change IDs reflect edited, created and deleted pieces without full geometry payloads', async () => {
  const { engine, projectId } = await setup();
  const first = await engine.execute('kap_part_create', { projectId });
  const second = await engine.execute('kap_part_create', { projectId });
  const result = await engine.execute('kap_edit_stage', {
    projectId,
    expectedRevision: 2,
    label: '修订局部',
    commands: [
      command('kap_part_transform', { partId: first.id, position: [3, 2, 1] }),
      command('kap_part_delete', { partId: second.id }),
      command('kap_part_create', {}, 'newPart'),
    ],
  });
  assert.deepEqual(result.changedPartIds, [first.id, result.idMap.newPart]);
  assert.deepEqual(result.createdPartIds, [result.idMap.newPart]);
  assert.deepEqual(result.deletedPartIds, [second.id]);
  assert.equal(result.results[1].deleted, true);
});

test('module transform rotates actual asymmetric geometry around its world bounds and keeps internal joints coherent', async () => {
  const { engine, projectId } = await setup();
  const built = await engine.execute('kap_edit_stage', {
    projectId,
    expectedRevision: 0,
    label: '组合',
    commands: [
      command('kap_module_create', { name: '墙体' }, 'module'),
      command(
        'kap_part_create',
        {
          shape: 'polygon',
          outline: [
            [0, 0],
            [10, 0],
            [10, 20],
            [0, 20],
          ],
          thickness: 2,
          moduleId: ref('module'),
        },
        'left',
      ),
      command(
        'kap_part_create',
        {
          shape: 'polygon',
          outline: [
            [0, 0],
            [30, 0],
            [30, 20],
            [0, 20],
          ],
          thickness: 2,
          position: [10, 0, 0],
          moduleId: ref('module'),
        },
        'right',
      ),
      command(
        'kap_joint_create',
        { type: 'glue', partA: ref('left'), partB: ref('right'), anchorA: [10, 5, 0], anchorB: [0, 5, 0] },
        'joint',
      ),
    ],
  });
  const before = engine.getProject(projectId);
  const translation: Vec3 = [3, 4, 5];
  const result = await engine.execute('kap_module_transform', {
    projectId,
    expectedRevision: built.revision,
    moduleId: built.idMap.module,
    rotation: [0, 0, 90],
    translation,
  });
  assert.deepEqual(result.pivot, [20, 10, 0]);
  assert.deepEqual(result.changedPartIds, [built.idMap.left, built.idMap.right]);
  const after = engine.getProject(projectId);
  assert.deepEqual(after.joints, before.joints);
  const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
  const pivot = new THREE.Vector3(20, 10, 0);
  for (let i = 0; i < before.parts.length; i++) {
    assert.deepEqual(after.parts[i].outline, before.parts[i].outline);
    for (const point of [...before.parts[i].outline.map(([x, y]) => [x, y, 1] as Vec3), [0, 0, -1] as Vec3]) {
      const expected = new THREE.Vector3(...localToWorld(before.parts[i], point))
        .sub(pivot)
        .applyQuaternion(rotation)
        .add(pivot)
        .add(new THREE.Vector3(...translation));
      closeVector(localToWorld(after.parts[i], point), expected.toArray());
    }
  }
  assert.ok(jointCheck(after, after.joints[0]).aligned);
});

test('module transform premultiplies world rotation, supports explicit pivot and reports external joints', async () => {
  const { engine, projectId } = await setup();
  const part = await engine.execute('kap_part_create', {
    projectId,
    position: [6, 8, 10],
    rotation: [35, 10, 5],
  });
  const outside = await engine.execute('kap_part_create', { projectId, position: [30, 0, 0] });
  const module = await engine.execute('kap_module_create', { projectId, partIds: [part.id] });
  const joint = await engine.execute('kap_joint_create', {
    projectId,
    type: 'glue',
    partA: part.id,
    partB: outside.id,
  });
  const before = engine.getProject(projectId);
  const result = await engine.execute('kap_batch', {
    projectId,
    commands: [
      command('kap_module_transform', {
        moduleId: module.id,
        rotation: [20, 45, 10],
        translation: [1, 2, 3],
        pivot: [0, 0, 0],
      }),
    ],
  });
  const after = engine.getProject(projectId);
  const delta = partQuaternion({ rotation: [20, 45, 10] });
  const expectedQuaternion = delta.clone().multiply(partQuaternion(before.parts[0]));
  assert.ok(Math.abs(partQuaternion(after.parts[0]).dot(expectedQuaternion)) > 1 - 1e-12);
  closeVector(
    after.parts[0].position,
    new THREE.Vector3(...before.parts[0].position)
      .applyQuaternion(delta)
      .add(new THREE.Vector3(1, 2, 3))
      .toArray(),
  );
  assert.deepEqual(after.parts[1], before.parts[1]);
  assert.deepEqual(after.joints, before.joints);
  assert.deepEqual(result.results[0].externalJointIds, [joint.id]);
  assert.ok(result.results[0].warning);
});

test('module transform rejects locked members, empty modules and no-op inputs atomically', async () => {
  const { engine, projectId } = await setup();
  const a = await engine.execute('kap_part_create', { projectId });
  const b = await engine.execute('kap_part_create', { projectId });
  const module = await engine.execute('kap_module_create', { projectId, partIds: [a.id, b.id] });
  const empty = await engine.execute('kap_module_create', { projectId });
  for (const args of [
    {},
    { pivot: [0, 0, 0] },
    { translation: [0, 0, 0], rotation: [0, 0, 0] },
    { rotation: [0, 360, 0] },
  ]) {
    await rejectCode(
      engine.execute('kap_module_transform', { projectId, moduleId: module.id, ...args }),
      'INVALID_ARGUMENT',
    );
  }
  await rejectCode(
    engine.execute('kap_module_transform', { projectId, moduleId: empty.id, translation: [1, 0, 0] }),
    'INVALID_ARGUMENT',
  );
  await engine.execute('kap_part_update', { projectId, partId: b.id, changes: { locked: true } });
  const before = engine.state;
  await rejectCode(
    engine.execute('kap_module_transform', { projectId, moduleId: module.id, translation: [1, 0, 0] }),
    'LOCKED',
  );
  await rejectCode(
    engine.execute('kap_edit_stage', {
      projectId,
      expectedRevision: engine.getProject(projectId).revision,
      label: '失败变换',
      commands: [
        command('kap_part_update', { partId: a.id, changes: { name: '不能保留' } }),
        command('kap_module_transform', { moduleId: module.id, rotation: [0, 0, 90] }),
      ],
    }),
    'LOCKED',
  );
  assert.deepEqual(engine.state, before);
});
