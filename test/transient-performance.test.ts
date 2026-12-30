import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorEngine, type TransientChange } from '../src/core/engine';

const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nAAAAABJRU5ErkJggg==';
const rejectsCode = (promise: Promise<unknown>, code: string) =>
  assert.rejects(promise, (error: any) => error.code === code);

async function fixture() {
  const engine = new EditorEngine();
  const { id: projectId } = await engine.execute('kap_project_create', { name: '时间轴性能回归' });
  const { id: partId } = await engine.execute('kap_part_create', {
    projectId,
    name: '测试纸片',
    width: 30,
    height: 40,
  });
  const { id: stepId } = await engine.execute('kap_step_create', {
    projectId,
    name: '装入纸片',
    partIds: [partId],
    duration: 3,
  });
  return { engine, projectId, partId, stepId };
}

test('transient notifications are detached, optional full subscriptions preserve compatibility', async () => {
  const { engine, projectId, partId, stepId } = await fixture();
  const revision = engine.getProject().revision;
  const initialMode = engine.state.view.mode;
  engine.markSaved(projectId, revision);
  const history = await engine.execute('kap_history_get', { projectId });
  let modelEvents = 0;
  let legacyEvents = 0;
  const received: TransientChange[] = [];
  const offModel = engine.subscribe(() => modelEvents++, { transient: false });
  const offLegacy = engine.subscribe((state) => {
    legacyEvents++;
    state.projects[0].name = '恶意修改';
    state.selection.push('foreign');
    state.playback.time = 500;
  });
  const offMalicious = engine.subscribeTransient((change) => {
    change.projectId = 'foreign';
    change.selection.push('foreign');
    change.view.mode = '2d';
    change.playback.time = 900;
  });
  const offReceiver = engine.subscribeTransient((change) => received.push(change));
  const selected = await engine.execute('kap_selection_set', { projectId, partIds: [partId] });
  selected.selection.push('foreign');
  await engine.execute('kap_playback_set', { projectId, changes: { stepId, time: 1.234, playing: false } });
  await engine.execute('kap_view_set', { projectId, changes: { space: 'local' } });
  assert.equal(modelEvents, 0);
  assert.equal(legacyEvents, 3);
  assert.equal(received.length, 3);
  assert.equal(received[1].projectId, projectId);
  assert.deepEqual(received[1].selection, [partId]);
  assert.equal(received[1].playback.time, 1.234);
  assert.equal(received[1].view.mode, initialMode);
  assert.deepEqual(
    received.map((change) => change.command),
    ['kap_selection_set', 'kap_playback_set', 'kap_view_set'],
  );
  received[2].selection.length = 0;
  received[2].view.space = 'world';
  received[2].playback.time = 88;
  const current = engine.state;
  assert.equal(current.projects[0].name, '时间轴性能回归');
  assert.deepEqual(current.selection, [partId]);
  assert.equal(current.playback.time, 1.234);
  assert.equal(current.view.space, 'local');
  assert.equal(current.projects[0].revision, revision);
  assert.equal(engine.isDirty(projectId), false);
  assert.deepEqual(await engine.execute('kap_history_get', { projectId }), history);
  await engine.execute('kap_part_update', { projectId, partId, changes: { name: '正常模型修改' } });
  assert.equal(modelEvents, 1);
  assert.equal(legacyEvents, 4);
  assert.equal(received.length, 3);
  offModel();
  offLegacy();
  offMalicious();
  offReceiver();
  await engine.execute('kap_playback_set', { projectId, changes: { time: 2 } });
  assert.equal(legacyEvents, 4);
  assert.equal(received.length, 3);
});

test('lightweight interactions still reject invalid parameters, stale revisions and foreign references atomically', async () => {
  const { engine, projectId, partId } = await fixture();
  const { id: otherId } = await engine.execute('kap_project_create', { name: '另一个工程' });
  await engine.execute('kap_project_activate', { projectId });
  const before = engine.state;
  const revision = before.projects.find((project) => project.id === projectId)!.revision;
  let events = 0;
  engine.subscribeTransient(() => events++);
  for (const [command, args, code] of [
    ['kap_playback_set', { projectId, changes: { time: -1 } }, 'INVALID_ARGUMENT'],
    ['kap_playback_set', { projectId, changes: { time: Infinity } }, 'INVALID_ARGUMENT'],
    ['kap_playback_set', { projectId, changes: { stepId: 'missing', time: 1 } }, 'NOT_FOUND'],
    [
      'kap_playback_set',
      { projectId, expectedRevision: revision - 1, changes: { time: 1 } },
      'REVISION_CONFLICT',
    ],
    ['kap_playback_set', { projectId: otherId, changes: { time: 1 } }, 'INVALID_ARGUMENT'],
    ['kap_view_set', { projectId, changes: { cameraId: 'missing', space: 'local' } }, 'NOT_FOUND'],
    ['kap_view_set', { projectId, changes: { mode: 'invalid' } }, 'INVALID_ARGUMENT'],
    ['kap_selection_set', { projectId, partIds: [partId, 'missing'] }, 'NOT_FOUND'],
  ] as const) {
    await rejectsCode(engine.execute(command, args), code);
    assert.deepEqual(engine.state, before);
  }
  assert.equal(events, 0);
  // Model writes and transient changes keep one ordering/revision boundary.
  const changed = engine.execute('kap_part_update', {
    projectId,
    partId,
    expectedRevision: revision,
    changes: { name: '排队修改' },
  });
  const stale = engine.execute('kap_playback_set', {
    projectId,
    expectedRevision: revision,
    changes: { time: 2 },
  });
  await changed;
  await rejectsCode(stale, 'REVISION_CONFLICT');
  assert.deepEqual(engine.state.playback, before.playback);
  await engine.execute('kap_playback_set', {
    projectId,
    expectedRevision: revision + 1,
    changes: { time: 2.37 },
  });
  assert.equal(engine.state.playback.time, 2.37);
  assert.equal(events, 1);
});

test('repeated interactions neither clone nor decode a 60 MiB embedded texture workspace', async (t) => {
  const { engine: small, projectId, partId } = await fixture();
  const workspace = small.state;
  // Valid asset signatures with a large synthetic payload isolate domain work from image rendering.
  for (let index = 0; index < 3; index++) {
    const bytes = Buffer.alloc(15 * 1024 * 1024, index + 1);
    bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
    workspace.projects[0].assets.push({
      id: `perf_asset_${index}`,
      name: `大图 ${index}`,
      mime: 'image/png',
      dataUrl: 'data:image/png;base64,' + bytes.toString('base64'),
    });
  }
  assert.ok(
    workspace.projects[0].assets.reduce((sum, asset) => sum + asset.dataUrl.length, 0) >= 60 * 1024 * 1024,
  );
  const engine = new EditorEngine(workspace);
  const revision = workspace.projects[0].revision;
  engine.markSaved(projectId, revision);
  let fullSnapshots = 0;
  let events = 0;
  let assetClones = 0;
  let decodes = 0;
  engine.subscribe(() => fullSnapshots++, { transient: false });
  engine.subscribeTransient((change) => {
    events++;
    assert.equal(change.projectId, projectId);
  });
  const originalClone = globalThis.structuredClone;
  const originalAtob = globalThis.atob;
  const containsImage = (value: unknown): boolean =>
    typeof value === 'string'
      ? value.startsWith('data:image/')
      : !!value && typeof value === 'object' && Object.values(value).some(containsImage);
  t.mock.method(globalThis, 'structuredClone', function <
    T,
  >(value: T, options?: StructuredSerializeOptions): T {
    if (containsImage(value)) {
      assetClones++;
    }
    return originalClone(value, options);
  });
  t.mock.method(globalThis, 'atob', function (value: string) {
    decodes++;
    return originalAtob(value);
  });
  for (let index = 0; index < 60; index++) {
    await engine.execute('kap_playback_set', {
      projectId,
      expectedRevision: revision,
      changes: { time: index / 20, stepId: null, playing: false },
    });
    await engine.execute('kap_view_set', { projectId, changes: { space: index % 2 ? 'local' : 'world' } });
    await engine.execute('kap_selection_set', { projectId, partIds: index % 2 ? [partId] : [] });
  }
  assert.equal(events, 180);
  assert.equal(fullSnapshots, 0);
  assert.equal(assetClones, 0);
  assert.equal(decodes, 0);
  assert.equal(engine.isDirty(projectId), false);
  t.mock.restoreAll();
  const result = await engine.execute('kap_playback_set', { projectId, changes: { time: 2.999 } });
  assert.equal(result.playback.time, 2.999);
  assert.equal(result.revision, revision);
});

test('project mutations still validate texture content and roll back invalid updates', async (t) => {
  const { engine, projectId } = await fixture();
  await engine.execute('kap_asset_create', { projectId, name: '有效图片', mime: 'image/png', dataUrl: png });
  const before = engine.getProject();
  let decodes = 0;
  const originalAtob = globalThis.atob;
  t.mock.method(globalThis, 'atob', function (value: string) {
    decodes++;
    return originalAtob(value);
  });
  await rejectsCode(
    engine.execute('kap_asset_create', {
      projectId,
      name: '损坏图片',
      mime: 'image/png',
      dataUrl: 'data:image/png;base64,' + Buffer.alloc(24).toString('base64'),
    }),
    'INVALID_ARGUMENT',
  );
  assert.ok(decodes > 0);
  assert.deepEqual(engine.getProject(), before);
});
