import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorEngine, DOMAIN_TOOLS } from '../src/core/engine';
import { DEFAULT_NORMAL_MAP, normalMapKey, readNormalMap, normalMapAvailable } from '../src/core/normal-maps';
import { assertValidProject } from '../src/core/validation';
import { MATERIAL_PRESETS } from '../src/materials/presets';

const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nAAAAABJRU5ErkJggg==';
async function fixture() {
  const engine = new EditorEngine();
  const { id: projectId } = await engine.execute('kap_project_create', { name: '独立正背法线' });
  const { id: a } = await engine.execute('kap_part_create', { projectId, name: '面板' });
  const { id: b } = await engine.execute('kap_part_create', { projectId, name: '翻面板', flipPrint: true });
  const { id: assetId } = await engine.execute('kap_asset_create', {
    projectId,
    name: 'surface-normal.png',
    mime: 'image/png',
    dataUrl: png,
  });
  return { engine, projectId, a, b, assetId };
}
function materialFor(engine: EditorEngine, partId: string) {
  const project = engine.getProject();
  return project.materials.find((m) => m.id === project.parts.find((p) => p.id === partId)!.materialId)!;
}
async function rejectsUnchanged(
  engine: EditorEngine,
  command: string,
  args: Record<string, unknown>,
  code: string,
) {
  const before = engine.state;
  await assert.rejects(engine.execute(command, args), (e: any) => e.code === code);
  assert.deepEqual(engine.state, before);
}

test('normal defaults preserve legacy scan appearance and are detached, bounded, independently sided metadata', async () => {
  const { engine, projectId, a } = await fixture();
  const legacy = engine.getProject();
  const revision = legacy.revision;
  const read = await engine.execute('kap_part_normal_get', { projectId, partId: a });
  assert.deepEqual(read.settings, DEFAULT_NORMAL_MAP);
  assert.equal(read.settings.printEnabled, false);
  assert.equal(read.partId, a);
  assert.equal(read.materialId, legacy.parts[0].materialId);
  assert.equal(read.side, 'front');
  assert.equal(read.normalAvailable, false);
  assert.match(read.printNote, /printEnabled:true/);
  assert.equal(engine.getProject().revision, revision);
  read.settings.strength = 4;
  assert.equal((await engine.execute('kap_part_normal_get', { projectId, partId: a })).settings.strength, 1);
  assert.deepEqual(readNormalMap({ normalMap: { source: 'height', strength: 2 } }, true), DEFAULT_NORMAL_MAP);
  for (const flipPrint of [false, true]) {
    for (const side of ['front', 'back'] as const) {
      assert.equal(
        normalMapKey({ flipPrint }, side),
        (side === 'back') !== flipPrint ? 'backNormalMap' : 'normalMap',
      );
    }
  }
  const scan = MATERIAL_PRESETS.find((p) => p.scan)!;
  assert.ok(scan);
  await engine.execute('kap_material_preset_apply', { projectId, partIds: [a], presetId: scan.id });
  assert.equal(materialFor(engine, a).normalMap, undefined);
  assert.equal(readNormalMap(materialFor(engine, a)).source, 'auto');
  assert.equal((await engine.execute('kap_part_normal_get', { projectId, partId: a })).normalAvailable, true);
  assert.equal(normalMapAvailable({ ...materialFor(engine, a), textureAssetId: 'override' }), false);
  assert.equal(normalMapAvailable({ ...materialFor(engine, a), normalMap: { source: 'off' } }), false);
  assert.equal(normalMapAvailable({ ...materialFor(engine, a), normalMap: { source: 'height' } }), true);
  const reopened = new EditorEngine();
  await reopened.execute('kap_project_import_data', {
    project: JSON.parse(JSON.stringify(engine.getProject())),
  });
  assert.deepEqual(reopened.getProject(), engine.getProject());
  assertValidProject(legacy);
  assert.equal(DOMAIN_TOOLS.find((t) => t.name === 'kap_part_normal_get')?.annotations?.readOnlyHint, true);
  assert.equal(DOMAIN_TOOLS.find((t) => t.name === 'kap_part_normal_set')?.annotations?.readOnlyHint, false);
});

test('physical side mapping and copy-on-write isolate normals while preserving geometry and the other face', async () => {
  const { engine, projectId, a, b, assetId } = await fixture();
  const before = engine.getProject();
  const result = await engine.execute('kap_part_normal_set', {
    projectId,
    partId: b,
    changes: {
      source: 'normal',
      assetId,
      convention: 'directx',
      strength: 2,
      printEnabled: true,
      printStrength: 0.7,
      lightAzimuth: -30,
      lightElevation: 45,
    },
  });
  assert.notEqual(result.materialId, before.parts[1].materialId);
  assert.equal(result.partId, b);
  assert.equal(result.side, 'front');
  assert.equal(result.settings.convention, 'directx');
  assert.equal(materialFor(engine, b).normalMap, undefined);
  assert.equal(materialFor(engine, b).backNormalMap?.assetId, assetId);
  assert.equal(materialFor(engine, a).backNormalMap, undefined);
  const after = engine.getProject();
  assert.deepEqual(
    after.parts.map(({ materialId, ...p }) => p),
    before.parts.map(({ materialId, ...p }) => p),
  );
  assert.deepEqual(after.joints, before.joints);
  await engine.execute('kap_part_normal_set', {
    projectId,
    partId: b,
    side: 'back',
    changes: { source: 'height', heightMm: 0.2 },
  });
  assert.equal(materialFor(engine, b).normalMap?.source, 'height');
  assert.equal(materialFor(engine, b).backNormalMap?.source, 'normal');
  await engine.execute('kap_part_normal_set', { projectId, partId: b, changes: { strength: 0.25 } });
  assert.equal(
    (await engine.execute('kap_part_normal_get', { projectId, partId: b })).settings.assetId,
    assetId,
  );
  assert.equal(
    (await engine.execute('kap_part_normal_get', { projectId, partId: b, side: 'back' })).settings.heightMm,
    0.2,
  );
});

test('normal setters enforce revision, locked parts, references and all parameter bounds atomically', async () => {
  const { engine, projectId, a, b, assetId } = await fixture();
  await rejectsUnchanged(
    engine,
    'kap_part_normal_set',
    { projectId, partId: a, changes: { source: 'normal' } },
    'INVALID_REFERENCE',
  );
  await rejectsUnchanged(
    engine,
    'kap_part_normal_set',
    { projectId, partId: a, changes: { source: 'normal', assetId: 'missing' } },
    'INVALID_REFERENCE',
  );
  for (const changes of [
    { strength: 4.1 },
    { strength: -1 },
    { heightMm: 0 },
    { heightMm: 11 },
    { printStrength: 1.1 },
    { printStrength: -0.1 },
    { lightAzimuth: 181 },
    { lightAzimuth: -181 },
    { lightElevation: 4 },
    { lightElevation: 91 },
    { convention: 'unknown' },
    { source: 'diffuse' },
    { printEnabled: 1 },
    { assetId: '' },
    { unexpected: 1 },
    { strength: NaN },
  ]) {
    await rejectsUnchanged(
      engine,
      'kap_part_normal_set',
      { projectId, partId: a, changes },
      'INVALID_ARGUMENT',
    );
  }
  await rejectsUnchanged(
    engine,
    'kap_part_normal_set',
    { projectId, partId: a, expectedRevision: 0, changes: { source: 'height' } },
    'REVISION_CONFLICT',
  );
  await engine.execute('kap_part_update', { projectId, partId: b, changes: { locked: true } });
  await rejectsUnchanged(
    engine,
    'kap_part_normal_set',
    { projectId, partId: b, changes: { source: 'height' } },
    'LOCKED',
  );
  // A locked part sharing the starting material does not prevent an independent copy.
  await engine.execute('kap_part_normal_set', {
    projectId,
    partId: a,
    changes: { source: 'normal', assetId },
  });
  assert.equal(materialFor(engine, b).normalMap, undefined);
  await engine.execute('kap_part_update', { projectId, partId: a, changes: { locked: true } });
  await rejectsUnchanged(
    engine,
    'kap_material_update',
    { projectId, materialId: materialFor(engine, a).id, changes: { normalMap: { strength: 0.5 } } },
    'LOCKED',
  );
});

test('normal assets are protected even while disabled and generic material create/update/import validate them', async () => {
  const { engine, projectId, a, assetId } = await fixture();
  const created = await engine.execute('kap_material_create', {
    projectId,
    name: '自定义浮雕',
    normalMap: { source: 'normal', assetId, convention: 'directx' },
    backNormalMap: { source: 'height', heightMm: 0.7 },
  });
  await engine.execute('kap_material_assign', { projectId, materialId: created.id, partIds: [a] });
  await engine.execute('kap_material_update', {
    projectId,
    materialId: created.id,
    changes: { normalMap: { strength: 2 } },
  });
  assert.equal(materialFor(engine, a).normalMap?.assetId, assetId);
  assert.equal(materialFor(engine, a).normalMap?.convention, 'directx');
  await rejectsUnchanged(engine, 'kap_asset_delete', { projectId, assetId }, 'INVALID_REFERENCE');
  for (const source of ['off', 'auto']) {
    await engine.execute('kap_part_normal_set', { projectId, partId: a, changes: { source } });
    assert.equal(
      (await engine.execute('kap_part_normal_get', { projectId, partId: a })).settings.assetId,
      assetId,
    );
    await rejectsUnchanged(engine, 'kap_asset_delete', { projectId, assetId }, 'INVALID_REFERENCE');
  }
  for (const normalMap of [
    { source: 'normal', assetId: null },
    { source: 'off', assetId: 'missing' },
  ]) {
    await rejectsUnchanged(engine, 'kap_material_create', { projectId, normalMap }, 'INVALID_REFERENCE');
  }
  for (const changes of [{ backNormalMap: { source: 'normal' } }, { normalMap: { assetId: 'missing' } }]) {
    await rejectsUnchanged(
      engine,
      'kap_material_update',
      { projectId, materialId: created.id, changes },
      'INVALID_REFERENCE',
    );
  }
  await rejectsUnchanged(
    engine,
    'kap_material_create',
    { projectId, normalMap: { strength: 5 } },
    'INVALID_ARGUMENT',
  );
  const saved = engine.getProject();
  const reopened = new EditorEngine();
  await reopened.execute('kap_project_import_data', { project: JSON.parse(JSON.stringify(saved)) });
  assert.deepEqual(reopened.getProject(), saved);
  const invalid = structuredClone(saved);
  invalid.materials.find((m) => m.id === created.id)!.normalMap = { source: 'normal' };
  await rejectsUnchanged(
    reopened,
    'kap_project_import_data',
    { project: invalid, replace: true },
    'INVALID_REFERENCE',
  );
  await engine.execute('kap_part_normal_set', {
    projectId,
    partId: a,
    changes: { source: 'off', assetId: null },
  });
  await engine.execute('kap_asset_delete', { projectId, assetId });
});

test('normal asset and part aliases, copy-on-write, undo/redo and stage failures stay atomic', async () => {
  const { engine, projectId, a, b } = await fixture();
  const before = engine.getProject();
  const batch = await engine.execute('kap_batch', {
    projectId,
    expectedRevision: before.revision,
    commands: [
      {
        name: 'kap_asset_create',
        as: 'normalImage',
        args: { name: '法线.png', mime: 'image/png', dataUrl: png },
      },
      {
        name: 'kap_part_normal_set',
        args: { partId: a, changes: { source: 'normal', assetId: { $ref: 'normalImage' } } },
      },
    ],
  });
  assert.equal(batch.revision, before.revision + 1);
  assert.equal(batch.results[1].settings.assetId, batch.idMap.normalImage);
  assert.equal(batch.results[1].materialId, materialFor(engine, a).id);
  const after = engine.getProject();
  await engine.execute('kap_history_undo', { projectId });
  assert.deepEqual(engine.getProject().materials, before.materials);
  assert.deepEqual(engine.getProject().assets, before.assets);
  assert.equal(engine.getProject().parts[0].materialId, before.parts[0].materialId);
  await engine.execute('kap_history_redo', { projectId });
  assert.deepEqual(engine.getProject().materials, after.materials);
  assert.deepEqual(engine.getProject().assets, after.assets);
  const stage = await engine.execute('kap_edit_stage', {
    projectId,
    expectedRevision: engine.getProject().revision,
    label: '新增纹理板',
    commands: [
      { name: 'kap_part_create', as: 'wall', args: { name: '法线板' } },
      {
        name: 'kap_asset_create',
        as: 'heightImage',
        args: { name: '高度.png', mime: 'image/png', dataUrl: png },
      },
      {
        name: 'kap_part_normal_set',
        args: {
          partId: { $ref: 'wall' },
          side: 'back',
          changes: { source: 'height', assetId: { $ref: 'heightImage' }, printEnabled: true },
        },
      },
    ],
  });
  assert.ok(stage.changedPartIds.includes(stage.idMap.wall));
  assert.equal(materialFor(engine, stage.idMap.wall).backNormalMap?.assetId, stage.idMap.heightImage);
  await rejectsUnchanged(
    engine,
    'kap_edit_stage',
    {
      projectId,
      expectedRevision: engine.getProject().revision,
      label: '错误阶段',
      commands: [
        { name: 'kap_part_normal_set', args: { partId: b, changes: { source: 'height' } } },
        { name: 'kap_part_normal_set', args: { partId: a, changes: { assetId: 'missing' } } },
      ],
    },
    'INVALID_REFERENCE',
  );
});

test('switching presets resets only selected physical normal settings; generic preset updates are equally safe', async () => {
  const { engine, projectId, b, assetId } = await fixture();
  await engine.execute('kap_part_normal_set', {
    projectId,
    partId: b,
    changes: { source: 'normal', assetId, printEnabled: true },
  });
  await engine.execute('kap_part_normal_set', {
    projectId,
    partId: b,
    side: 'back',
    changes: { source: 'height', heightMm: 0.3 },
  });
  await engine.execute('kap_material_preset_apply', {
    projectId,
    partIds: [b],
    side: 'front',
    presetId: 'oak',
  });
  let material = materialFor(engine, b);
  assert.equal(material.backNormalMap, undefined);
  assert.equal(material.normalMap?.heightMm, 0.3);
  assert.equal(
    (await engine.execute('kap_part_normal_get', { projectId, partId: b })).settings.printEnabled,
    false,
  );
  await engine.execute('kap_material_update', {
    projectId,
    materialId: material.id,
    changes: { presetId: 'oak' },
  });
  material = materialFor(engine, b);
  assert.equal(material.normalMap, undefined);
  await engine.execute('kap_part_normal_set', {
    projectId,
    partId: b,
    side: 'back',
    changes: { source: 'normal', assetId },
  });
  const other = MATERIAL_PRESETS.find((p) => p.id !== 'oak')!;
  await engine.execute('kap_material_update', {
    projectId,
    materialId: material.id,
    changes: { presetId: other.id, normalMap: { source: 'height', heightMm: 0.4 } },
  });
  assert.equal(materialFor(engine, b).normalMap?.assetId, undefined);
  assert.equal(materialFor(engine, b).normalMap?.heightMm, 0.4);
  await engine.execute('kap_material_preset_apply', {
    projectId,
    partIds: [b],
    side: 'both',
    presetId: 'oak',
  });
  material = materialFor(engine, b);
  assert.equal(material.normalMap, undefined);
  assert.equal(material.backNormalMap, undefined);
});
