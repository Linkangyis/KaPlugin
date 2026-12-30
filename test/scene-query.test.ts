import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorEngine } from '../src/core/engine';
import { rectangle } from '../src/core/geometry';
import { SCENE_QUERY_TOOLS, sceneQuery } from '../src/mcp/scene-query';

async function setup() {
  const engine = new EditorEngine();
  const { id: projectId } = await engine.execute('kap_project_create', { name: 'AI 查询样件' });
  const { id: moduleId } = await engine.execute('kap_module_create', { projectId, name: '墙面' });
  const parts = [];
  for (let index = 0; index < 5; index++) {
    const created = await engine.execute('kap_part_create', {
      projectId,
      name: index < 3 ? `Wall ${index}` : `Roof ${index}`,
      code: `P0${index + 1}`,
      width: 20,
      height: 10,
      thickness: 2,
      position: [index * 30, 8, 4],
      rotation: [0, 0, index === 0 ? 90 : 0],
      moduleId: index < 3 ? moduleId : null,
      ...(index === 0 ? { holes: [rectangle(-2, -2, 4, 4)] } : {}),
    });
    parts.push(created.id as string);
  }
  await engine.execute('kap_joint_create', { projectId, partA: parts[0], partB: parts[1], type: 'glue' });
  await engine.execute('kap_step_create', { projectId, name: '墙面层', partIds: parts.slice(0, 3) });
  await engine.execute('kap_selection_set', { projectId, partIds: [parts[1]] });
  return { engine, projectId, moduleId, parts };
}

test('scene query pages in stable project order and combines search filters with AND', async () => {
  const { engine, projectId, moduleId, parts } = await setup();
  const first = sceneQuery(engine, { limit: 2 });
  assert.equal(first.projectId, projectId);
  assert.equal(first.units, 'mm');
  assert.deepEqual(
    first.parts.map((part) => part.id),
    parts.slice(0, 2),
  );
  assert.deepEqual(first.pagination, { offset: 0, limit: 2, returned: 2, totalMatches: 5, nextOffset: 2 });
  const second = sceneQuery(engine, { offset: 2, limit: 2 });
  const last = sceneQuery(engine, { offset: 4, limit: 2 });
  assert.deepEqual(
    second.parts.map((part) => part.id),
    parts.slice(2, 4),
  );
  assert.equal(last.pagination.nextOffset, null);
  assert.deepEqual(sceneQuery(engine, { offset: 20 }).pagination, {
    offset: 20,
    limit: 30,
    returned: 0,
    totalMatches: 5,
    nextOffset: null,
  });
  const filtered = sceneQuery(engine, {
    query: 'wALL',
    moduleId,
    partIds: [parts[3], parts[2], parts[0]],
    codes: ['P01', 'P04'],
  });
  assert.deepEqual(
    filtered.parts.map((part) => part.id),
    [parts[0]],
  );
  assert.deepEqual(
    sceneQuery(engine, { query: 'p02' }).parts.map((part) => part.id),
    [parts[1]],
  );
  assert.equal(sceneQuery(engine, { partIds: [] }).pagination.totalMatches, 0);
  assert.equal(sceneQuery(engine, { codes: [] }).pagination.totalMatches, 0);
});

test('scene query guards unknown references and duplicate exact codes without silently selecting', async () => {
  const { engine, projectId, parts } = await setup();
  const code = (expected: string) => (error: any) => error.code === expected;
  assert.throws(() => sceneQuery(engine, { partIds: ['missing'] }), code('NOT_FOUND'));
  assert.throws(() => sceneQuery(engine, { codes: ['p01'] }), code('NOT_FOUND'));
  assert.throws(() => sceneQuery(engine, { moduleId: 'missing' }), code('NOT_FOUND'));
  await engine.execute('kap_part_update', { projectId, partId: parts[1], changes: { code: 'P01' } });
  assert.throws(
    () => sceneQuery(engine, { codes: ['P01'] }),
    (error: any) => {
      assert.equal(error.code, 'AMBIGUOUS_CODE');
      assert.deepEqual(
        error.details.candidates.map((part: any) => part.id),
        parts.slice(0, 2),
      );
      return true;
    },
  );
  assert.equal(sceneQuery(engine, { query: 'p01' }).parts.length, 2);
  assert.deepEqual(
    sceneQuery(engine, { partIds: [parts[1]] }).parts.map((part) => part.id),
    [parts[1]],
  );
});

test('scene query is compact, measures rotated geometry, and returns mutable snapshots without mutating source', async () => {
  const { engine, projectId, parts } = await setup();
  const { id: assetId } = await engine.execute('kap_asset_create', {
    projectId,
    name: 'secret-image.png',
    mime: 'image/png',
    dataUrl:
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nAAAAABJRU5ErkJggg==',
  });
  await engine.execute('kap_material_update', {
    projectId,
    materialId: engine.getProject().materials[0].id,
    changes: { type: 'image', textureAssetId: assetId },
  });
  const before = engine.state;
  const result = sceneQuery(engine, { partIds: [parts[0]] });
  const part = result.parts[0];
  assert.deepEqual(result.selection, [parts[1]]);
  assert.equal(result.counts.assets, 1);
  assert.equal(part.holeCount, 1);
  assert.equal(part.jointIds.length, 1);
  assert.equal(part.stepIds.length, 1);
  assert.ok(!('outline' in part));
  assert.ok(!('holes' in part));
  assert.ok(!JSON.stringify(result).includes('data:image'));
  assert.ok(!JSON.stringify(result).includes('secret-image'));
  assert.deepEqual(Object.keys(result.materials[0]), ['id', 'name', 'type']);
  assert.deepEqual(part.localBounds, { min: [-10, -5, -1], max: [10, 5, 1], size: [20, 10, 2] });
  for (const [index, value] of [10, 20, 2].entries()) {
    assert.ok(Math.abs(part.worldBounds!.size[index] - value) < 1e-8);
  }
  for (const [index, value] of [-5, -2, 3].entries()) {
    assert.ok(Math.abs(part.worldBounds!.min[index] - value) < 1e-8);
  }
  const detailed = sceneQuery(engine, { codes: ['P01'], includeGeometry: true });
  assert.equal(detailed.parts[0].outline?.length, 4);
  assert.equal(detailed.parts[0].holes?.length, 1);
  detailed.parts[0].outline![0][0] = 999;
  detailed.parts[0].holes![0][0][0] = 999;
  part.position[0] = 999;
  result.selection.push('alien');
  result.materials[0].name = 'changed';
  result.modules[0].name = 'changed';
  assert.deepEqual(engine.state, before);
  await engine.execute('kap_material_preset_apply', {
    projectId,
    presetId: 'oak',
    partIds: [parts[0]],
    side: 'front',
  });
  await engine.execute('kap_texture_layer_add', { projectId, partId: parts[0], assetId });
  const layered = sceneQuery(engine, { partIds: [parts[0]] });
  const appearance = layered.materials.find((material) => material.id === layered.parts[0].materialId)!;
  assert.equal(appearance.presetId, 'oak');
  assert.equal(appearance.frontLayerCount, 1);
  assert.equal(appearance.backLayerCount, 0);
  assert.ok(!JSON.stringify(layered).includes('data:image'));
});

test('scene query excludes another project selection and rejects malformed direct calls', async () => {
  const { engine, projectId } = await setup();
  await engine.execute('kap_project_create', { name: '另一个活动工程' });
  assert.deepEqual(sceneQuery(engine, { projectId }).selection, []);
  assert.equal(sceneQuery(engine).counts.parts, 0);
  for (const args of [
    { limit: 0 },
    { limit: 101 },
    { offset: -1 },
    { offset: 1.2 },
    { includeGeometry: 'yes' },
    { partIds: ['one', 'one'] },
    { projectId: '' },
    { unexpected: true },
    null,
  ]) {
    assert.throws(
      () => sceneQuery(engine, args as any),
      (error: any) => error.code === 'INVALID_ARGUMENT',
    );
  }
  assert.equal(SCENE_QUERY_TOOLS.length, 1);
  assert.equal(SCENE_QUERY_TOOLS[0].annotations?.readOnlyHint, true);
});
