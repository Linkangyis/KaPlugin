import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { EditorEngine } from '../src/core/engine';
import { EditorError } from '../src/core/types';
import { discoverTools, toolCatalog, toolPolicy, validateCall } from '../src/mcp/catalog';
import { sceneQuery } from '../src/mcp/scene-query';
import { beginExportProgress } from '../src/io/export-progress';

const makeCommands = () => [
  {
    name: 'kap_part_create',
    as: 'wall',
    args: { code: 'A1', width: 40, height: 50, thickness: 2, position: [0, 27, 0] },
  },
  {
    name: 'kap_part_create',
    as: 'base',
    args: { code: 'B1', width: 120, height: 100, thickness: 2, rotation: [-90, 0, 0], position: [0, 1, 0] },
  },
  {
    name: 'kap_connector_create',
    as: 'foot',
    args: {
      partA: { $ref: 'wall' },
      partB: { $code: 'B1' },
      width: 10,
      depth: 2,
      edgeIndex: 0,
      offset: 20,
      clearance: 0.2,
    },
  },
];
async function fixture() {
  const engine = new EditorEngine();
  const { id: projectId, revision: expectedRevision } = await engine.execute('kap_project_create');
  return { engine, stage: { projectId, expectedRevision, label: '立板与底座', commands: makeCommands() } };
}
test('the published catalog matches the router and describes transaction compatibility and named outputs', async () => {
  const json = JSON.parse(await readFile('public/tool-catalog.json', 'utf8'));
  assert.deepEqual(json, JSON.parse(JSON.stringify(toolCatalog)));
  assert.equal(new Set(toolCatalog.map((t) => t.name)).size, toolCatalog.length);
  for (const t of toolCatalog) {
    const p = toolPolicy(t.name)!;
    assert.equal(p.stageable, p.batchable);
    if (p.stageable) {
      assert.equal(p.route, 'domain');
      assert.equal(t.annotations?.readOnlyHint, false, t.name);
    }
    if (p.acceptsAlias) {
      assert.ok(p.stageable && p.outputRefs.includes('id'));
    }
  }
  const q = {
    names: ['kap_connector_create', 'kap_connector_creat', 'kap_project_save'],
    includeSchema: true,
  };
  validateCall('kap_tool_search', q);
  const r = discoverTools(q);
  assert.equal(r.total, 2);
  assert.equal(r.missing![0].suggestions[0], 'kap_connector_create');
  assert.ok(toolPolicy('kap_connector_create')!.outputRefs.includes('jointId'));
  assert.equal(toolPolicy('kap_project_save')!.batchable, false);
  assert.equal(toolPolicy('kap_layout_pack')!.lastOnly, true);
  assert.equal(toolPolicy('kap_stage_preview')!.stageable, false);
  assert.equal(discoverTools({ stageable: true, readOnly: true }).total, 0);
  assert.equal(discoverTools({ limit: 2 }).nextOffset, 2);
  assert.equal(
    discoverTools({ query: 'connector create', stageable: true }).tools[0].name,
    'kap_connector_create',
  );
  assert.throws(() => validateCall('kap_tool_search', { limit: 0 }), { code: 'INVALID_ARGUMENT' });
});
for (const name of ['kap_batch', 'kap_edit_stage']) {
  test(
    name + ' creates both boards and the actual third-step connector with one receipt and one undo',
    async () => {
      const { engine, stage } = await fixture();
      const { projectId } = stage;
      const commands = [
        ...stage.commands,
        {
          name: 'kap_joint_update',
          args: { jointId: { $ref: 'foot.jointId' }, changes: { name: '第一接头' } },
        },
        { name: 'kap_step_create', args: { name: '安装', partIds: { $ref: 'foot.partIds' } } },
        { name: 'kap_physics_settings_set', args: { changes: { durationSec: 1 } } },
        { name: 'kap_layout_pack', args: {} },
      ];
      const args = {
        projectId,
        expectedRevision: stage.expectedRevision,
        commands,
        requestId: 'step-1',
        compact: true,
        ...(name === 'kap_edit_stage' ? { label: stage.label } : {}),
      };
      const before = engine.state;
      let hookCount = 0;
      engine.beforeCommit = async () => {
        hookCount++;
      };
      const preview = await engine.execute(name, { ...args, dryRun: true });
      assert.equal(preview.committed, false);
      assert.equal(preview.revision, 0);
      assert.equal(preview.provisionalIds, true);
      assert.equal(preview.results[2].connector.aligned, true);
      assert.equal(hookCount, 0);
      assert.deepEqual(engine.state, before);
      const status = () => engine.execute('kap_stage_status', { projectId, requestId: args.requestId });
      assert.equal((await status()).found, false);
      const done = await engine.execute(name, args);
      assert.equal(done.revision, 1);
      assert.equal(hookCount, 1);
      assert.equal(done.committed, true);
      assert.notEqual(done.idMap.wall, preview.idMap.wall);
      assert.equal(done.idMap.foot, done.results[2].id);
      assert.equal(done.results[2].outputRefs.partB, done.idMap.base);
      assert.equal(done.results[2].connector.thicknessWidth, 2.2);
      const p = engine.getProject(projectId);
      assert.equal(p.parts[1].holes.length, 1);
      assert.ok(p.parts[0].outline.length > 4);
      assert.equal(p.joints[0].name, '第一接头');
      assert.equal(p.joints[0].id, done.idMap.foot);
      assert.equal(p.layout!.sourceRevision, 1);
      assert.equal(p.physics!.durationSec, 1);
      assert.deepEqual(
        p.steps[0].partIds,
        p.parts.map((a) => a.id),
      );
      assert.equal((await status()).receipt.idMap.foot, done.idMap.foot);
      await assert.rejects(engine.execute(name, args), { code: 'REQUEST_ALREADY_COMMITTED' });
      await assert.rejects(engine.execute(name, { ...args, requestId: 'step-2' }), {
        code: 'REVISION_CONFLICT',
      });
      assert.equal(hookCount, 1);
      await engine.execute('kap_selection_set', { projectId, partIds: [done.idMap.wall] });
      const selected = sceneQuery(engine, {
        projectId,
        stockId: null,
        selectedOnly: true,
        includeEdges: true,
        includeJoints: true,
        expectedRevision: 1,
      });
      assert.equal(selected.parts.length, 1);
      assert.equal(selected.parts[0].edges!.length, p.parts[0].outline.length);
      assert.equal(selected.joints![0].id, p.joints[0].id);
      await engine.execute('kap_history_undo', { projectId });
      assert.equal((await status()).stale, true);
      assert.equal(engine.getProject(projectId).parts.length, 0);
      assert.throws(() => sceneQuery(engine, { projectId, expectedRevision: 1 }), {
        code: 'REVISION_CONFLICT',
      });
      assert.equal((await engine.execute('kap_history_get', { projectId })).canUndo, false);
      await engine.execute('kap_history_redo', { projectId });
      assert.equal(engine.getProject(projectId).joints[0].id, done.idMap.foot);
      await engine.execute('kap_project_close', { projectId });
      await engine.execute('kap_project_import_data', { project: p });
      assert.equal((await status()).found, false);
    },
  );
}
test('stage preview, geometry/revision errors, standalone tools and ambiguous references roll back', async () => {
  const { engine, stage } = await fixture();
  const { commands } = stage;
  const [a, b, c] = commands;
  const initial = engine.state;
  const preview = await engine.execute('kap_stage_preview', stage);
  assert.equal(preview.createdJointIds.length, 1);
  assert.deepEqual(preview.results[2].connector.center, [0, 0]);
  assert.deepEqual(engine.state, initial);
  const cases: [unknown[], string, number][] = [
    [[a, b, { ...c, name: 'kap_connector_creat' }], 'NOT_FOUND', 2],
    [[a, b, { ...c, args: { ...c.args, edgeIndex: 500 } }], 'CONNECTOR_EDGE', 2],
    [[a, b, { ...c, args: { ...c.args, width: -1 } }], 'INVALID_ARGUMENT', 2],
    [[a, b, { ...c, args: { ...c.args, projectId: 'foreign' } }], 'INVALID_ARGUMENT', 2],
    [[a, b, { ...c, args: { ...c.args, expectedRevision: 5 } }], 'REVISION_CONFLICT', 2],
    [[a, { ...b, as: 'wall' }], 'INVALID_ARGUMENT', 1],
    [[a, b, { name: 'kap_export_production', args: {} }], 'INVALID_ARGUMENT', 2],
    [[a, b, { name: 'kap_connector_preview', args: {} }], 'INVALID_ARGUMENT', 2],
    [[a, b, { name: 'kap_ext_demo_tool', args: {} }], 'INVALID_ARGUMENT', 2],
    [[a, b, { name: 'kap_layout_pack', args: {} }, c], 'INVALID_ARGUMENT', 2],
    [[a, b, { ...c, args: { $ref: 'wall' } }], 'INVALID_ARGUMENT', 2],
    [[a, b, { ...c, args: { ...c.args, partA: { $ref: 'wall.bad' } } }], 'INVALID_ARGUMENT', 2],
    [
      [a, { ...b, args: { ...b.args, code: 'A1' } }, { ...c, args: { ...c.args, partB: { $code: 'A1' } } }],
      'AMBIGUOUS_CODE',
      2,
    ],
    [[{ ...a, args: { ...a.args, locked: true } }, b, c], 'LOCKED', 2],
    [[{ ...a, args: { ...a.args, position: [0, 29, 0] } }, b, c], 'CONNECTOR_CONTACT', 2],
  ];
  for (const [list, code, index] of cases) {
    await assert.rejects(engine.execute('kap_edit_stage', { ...stage, commands: list }), (e: any) => {
      assert.equal(e.code, code, e.message);
      assert.equal(e.details.index, index, e.message);
      assert.equal(e.details.number, index + 1);
      assert.equal(e.details.committed, false);
      if (code === 'NOT_FOUND') {
        assert.equal(e.details.suggestions[0], 'kap_connector_create');
      }
      if (code === 'CONNECTOR_CONTACT') {
        assert.ok(Math.abs(e.details.requiredWorldTranslation[1] + 2) < 1e-8);
      }
      return true;
    });
    assert.deepEqual(engine.state, initial);
  }
  engine.beforeCommit = async () => {
    throw new EditorError('VETO', '拒绝');
  };
  await assert.rejects(
    engine.execute('kap_edit_stage', stage),
    (e: any) => e.code === 'VETO' && e.details.phase === 'beforeCommit',
  );
  assert.deepEqual(engine.state, initial);
  assert.equal((await engine.execute('kap_history_get', { projectId: stage.projectId })).canUndo, false);
});
test('cancelling one export by handle leaves other project tasks untouched', () => {
  const project = { id: 'test', name: 'test' };
  const a = beginExportProgress(project, 'a', { cancellable: true });
  const b = beginExportProgress(project, 'b', { cancellable: true });
  try {
    assert.equal(a.cancel(), true);
    assert.equal(a.cancel(), false);
    assert.equal(b.signal.aborted, false);
    b.disableCancel();
    assert.equal(b.cancel(), false);
  } finally {
    a.finish();
    b.finish();
  }
});
