import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorEngine, DOMAIN_TOOLS } from '../src/core/engine';
import { assertValidProject } from '../src/core/validation';
import { decodeProject, zipProject } from '../src/io/project';
import { MATERIAL_PRESETS } from '../src/materials/presets';
import { filterMaterialPresets } from '../src/materials/search';
import type { TextureLayer } from '../src/core/types';

const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nAAAAABJRU5ErkJggg==';
async function fixture() {
  const engine = new EditorEngine();
  const { id: projectId } = await engine.execute('kap_project_create', { name: '材质球和多图测试' });
  const a = await engine.execute('kap_part_create', { projectId, name: '正面板' });
  const b = await engine.execute('kap_part_create', { projectId, name: '反面板', flipPrint: true });
  const asset = await engine.execute('kap_asset_create', {
    projectId,
    name: '透明图.png',
    mime: 'image/png',
    dataUrl: png,
  });
  return { engine, projectId, a: a.id as string, b: b.id as string, assetId: asset.id as string };
}
async function unchangedError(
  engine: EditorEngine,
  command: string,
  args: Record<string, unknown>,
  code: string,
) {
  const before = engine.state;
  await assert.rejects(engine.execute(command, args), (error: any) => error.code === code);
  assert.deepEqual(engine.state, before);
}
const materialFor = (engine: EditorEngine, partId: string) => {
  const project = engine.getProject();
  return project.materials.find(
    (material) => material.id === project.parts.find((part) => part.id === partId)!.materialId,
  )!;
};
async function decodeNodeArchive(blob: Blob) {
  // Node supplies Blob but no FileReader; provide only that browser adapter,
  // leaving real ZIP compression, CRC checks and asset decoding in production code.
  const previous = globalThis.FileReader;
  (globalThis as any).FileReader = class {
    result: string | null = null;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    readAsDataURL(value: Blob) {
      value.arrayBuffer().then(
        (bytes) => {
          this.result = `data:${value.type};base64,${Buffer.from(bytes).toString('base64')}`;
          this.onload?.();
        },
        () => this.onerror?.(),
      );
    }
  };
  try {
    return await decodeProject(blob, 'layers.kaproj');
  } finally {
    if (previous) {
      globalThis.FileReader = previous;
    } else {
      delete (globalThis as any).FileReader;
    }
  }
}

test('preset catalog is offline, usable without a project, filterable and detached', async () => {
  const engine = new EditorEngine();
  const all = await engine.execute('kap_material_preset_list');
  assert.ok(all.presets.length >= 12);
  assert.equal(all.presets.length, MATERIAL_PRESETS.length);
  assert.ok(all.categories.length > 3);
  const category = all.categories[0];
  const filtered = await engine.execute('kap_material_preset_list', { category });
  assert.ok(filtered.presets.length > 0);
  assert.ok(filtered.presets.every((preset: any) => preset.category === category));
  all.presets[0].label = 'external mutation';
  all.presets[0].tileSizeMm[0] = 0;
  const again = await engine.execute('kap_material_preset_list');
  assert.notEqual(again.presets[0].label, 'external mutation');
  assert.ok(again.presets[0].tileSizeMm[0] > 0);
  assert.equal(JSON.stringify(all).includes('data:image'), false);
  assert.equal(
    DOMAIN_TOOLS.filter((tool) => /^kap_(?:material_preset_|texture_layer_)/.test(tool.name)).length,
    8,
  );
});

test('material search combines Chinese scenarios and category without image payloads', async () => {
  const engine = new EditorEngine();
  const terrain = await engine.execute('kap_material_preset_list', { category: '战场地面', search: '沙' });
  assert.ok(terrain.count > 0, 'battlefield sand presets must be discoverable');
  assert.equal(terrain.count, terrain.presets.length);
  assert.equal(terrain.total, MATERIAL_PRESETS.length);
  assert.ok(
    terrain.presets.every(
      (preset: any) =>
        preset.category === '战场地面' &&
        typeof preset.description === 'string' &&
        Array.isArray(preset.tags),
    ),
  );
  const preset = terrain.presets[0];
  const byId = await engine.execute('kap_material_preset_list', { search: `  ${preset.id.toUpperCase()}  ` });
  assert.equal(byId.presets[0].id, preset.id, 'case-insensitive IDs work for AI callers');
  const impossible = await engine.execute('kap_material_preset_list', {
    category: '木材',
    search: '战场地面',
  });
  assert.equal(impossible.count, 0);
  assert.deepEqual(impossible.presets, []);
  const whitespace = await engine.execute('kap_material_preset_list', { search: '  \t  ' });
  assert.equal(whitespace.count, MATERIAL_PRESETS.length);
  assert.equal(JSON.stringify(terrain).includes('data:image'), false);
  assert.equal(JSON.stringify(terrain).includes('base64'), false);
  const original = preset.tags[0];
  preset.tags[0] = 'modified outside';
  assert.equal(
    (await engine.execute('kap_material_preset_list', { search: preset.id })).presets[0].tags[0],
    original,
  );
  await assert.rejects(
    engine.execute('kap_material_preset_list', { search: 'x'.repeat(257) }),
    (error: any) => error.code === 'INVALID_ARGUMENT',
  );
  const tool = DOMAIN_TOOLS.find((item) => item.name === 'kap_material_preset_list')!;
  assert.ok((tool.inputSchema as any).properties.search);
});

test('material search uses all discovery metadata and requires each whitespace-separated term', () => {
  const presets = [
    {
      id: 'wet-track',
      label: '雨后泥地',
      category: '战场地面',
      description: '可用于坦克战场道路',
      tags: ['WWII', '车辙'],
    },
    {
      id: 'old-floor',
      label: '破损旧木地板',
      category: '废墟地坪',
      description: '用于室内营房',
      tags: ['二战', '污渍'],
    },
  ];
  assert.deepEqual(
    filterMaterialPresets(presets, undefined, 'WWII 车辙').map((item) => item.id),
    ['wet-track'],
  );
  assert.deepEqual(
    filterMaterialPresets(presets, '废墟地坪', '室内 污渍').map((item) => item.id),
    ['old-floor'],
  );
  assert.deepEqual(filterMaterialPresets(presets, '战场地面', '室内'), []);
  assert.deepEqual(filterMaterialPresets(presets, undefined, '雨后 旧木'), []);
});

test('layer CRUD isolates shared materials, respects physical faces, order and visibility', async () => {
  const { engine, projectId, a, b, assetId } = await fixture();
  const shared = materialFor(engine, a).id;
  const added = await engine.execute('kap_texture_layer_add', {
    projectId,
    partId: b,
    side: 'front',
    assetId,
    name: '窗花',
    position: [10, -5],
    size: [24, 18],
    opacity: 0.7,
  });
  assert.notEqual(added.materialId, shared);
  assert.equal(materialFor(engine, a).id, shared);
  assert.equal(materialFor(engine, a).backTextureLayers, undefined);
  const material = materialFor(engine, b);
  assert.equal(material.textureLayers, undefined);
  assert.equal(material.backTextureLayers![0].id, added.id);
  const list = await engine.execute('kap_texture_layer_list', { projectId, partId: b });
  assert.equal(list.layers[0].id, added.id);
  assert.equal(list.side, 'front');
  assert.equal(JSON.stringify(list).includes('data:image'), false);
  const copied = await engine.execute('kap_texture_layer_duplicate', {
    projectId,
    partId: b,
    layerId: added.id,
  });
  assert.notEqual(copied.id, added.id);
  assert.deepEqual(copied.layer.position, [13, -8]);
  assert.equal(copied.layer.opacity, 0.7);
  await engine.execute('kap_texture_layer_update', {
    projectId,
    partId: b,
    layerId: copied.id,
    changes: { visible: false, rotation: 45, flipX: true, fit: 'cover', size: [25, 30] },
  });
  await engine.execute('kap_texture_layer_reorder', {
    projectId,
    partId: b,
    layerIds: [copied.id, added.id],
  });
  let layers = (await engine.execute('kap_texture_layer_list', { projectId, partId: b })).layers;
  assert.deepEqual(
    layers.map((layer: TextureLayer) => layer.id),
    [copied.id, added.id],
  );
  assert.equal(layers[0].visible, false);
  assert.equal(layers[0].rotation, 45);
  assert.equal(layers[1].rotation, 0);
  await unchangedError(
    engine,
    'kap_texture_layer_reorder',
    { projectId, partId: b, layerIds: [copied.id] },
    'INVALID_ARGUMENT',
  );
  await unchangedError(
    engine,
    'kap_texture_layer_reorder',
    { projectId, partId: b, layerIds: [copied.id, copied.id] },
    'INVALID_ARGUMENT',
  );
  await unchangedError(
    engine,
    'kap_texture_layer_update',
    { projectId, partId: b, side: 'back', layerId: added.id, changes: { name: 'wrong side' } },
    'NOT_FOUND',
  );
  await engine.execute('kap_texture_layer_delete', { projectId, partId: b, layerId: added.id });
  layers = (await engine.execute('kap_texture_layer_list', { projectId, partId: b })).layers;
  assert.equal(layers.length, 1);
  assert.equal(layers[0].id, copied.id);
  assert.equal(engine.getProject().assets[0].dataUrl, png);
});

test('presets replace only selected base faces and preserve overlays and original image bytes', async () => {
  const { engine, projectId, a, b, assetId } = await fixture();
  const preset = MATERIAL_PRESETS.find((item) => item.type === 'wood')!;
  const materialId = materialFor(engine, a).id;
  await engine.execute('kap_material_update', {
    projectId,
    materialId,
    changes: {
      textureAssetId: assetId,
      backTextureAssetId: assetId,
      textureScale: [2, 3],
      backTextureScale: [4, 5],
      textureFilters: { brightness: 0.6 },
      backTextureFilters: { contrast: 0.7 },
    },
  });
  const overlay = await engine.execute('kap_texture_layer_add', {
    projectId,
    partId: b,
    assetId,
    name: '文字标牌',
  });
  const before = materialFor(engine, b);
  const otherBefore = materialFor(engine, a);
  await engine.execute('kap_material_preset_apply', {
    projectId,
    partIds: [b],
    presetId: preset.id,
    side: 'front',
  });
  const after = materialFor(engine, b);
  assert.equal(after.backPresetId, preset.id);
  assert.equal(after.backTextureAssetId, null);
  assert.deepEqual(after.backTextureScale, [1, 1]);
  assert.deepEqual(after.backTextureFilters, { brightness: 1, contrast: 1, saturation: 1 });
  assert.equal(after.presetId, before.presetId);
  assert.equal(after.textureAssetId, assetId);
  assert.deepEqual(after.textureScale, [2, 3]);
  assert.deepEqual(after.textureFilters, { brightness: 0.6 });
  assert.equal(after.backTextureLayers![0].id, overlay.id);
  assert.equal(after.type, before.type);
  assert.equal(after.roughness, before.roughness);
  assert.deepEqual(materialFor(engine, a), otherBefore);
  assert.equal(engine.getProject().assets[0].dataUrl, png);
  await engine.execute('kap_material_preset_apply', { projectId, partIds: [a, b], presetId: preset.id });
  for (const id of [a, b]) {
    const material = materialFor(engine, id);
    assert.equal(material.presetId, preset.id);
    assert.equal(material.backPresetId, preset.id);
    assert.equal(material.type, preset.type);
    assert.equal(material.metalness, preset.metalness);
    assert.deepEqual(material.texturePeriodMm, preset.tileSizeMm);
  }
  assert.equal(materialFor(engine, b).backTextureLayers![0].id, overlay.id);
  await unchangedError(
    engine,
    'kap_material_preset_apply',
    { projectId, partIds: [a, b], presetId: 'missing-preset' },
    'NOT_FOUND',
  );
});

test('layers obey locks, references and revision; hidden layers retain asset references', async () => {
  const { engine, projectId, a, b, assetId } = await fixture();
  await engine.execute('kap_part_update', { projectId, partId: a, changes: { locked: true } });
  // A locked sibling does not prohibit copying its shared material for an editable part.
  const added = await engine.execute('kap_texture_layer_add', {
    projectId,
    partId: b,
    assetId,
    visible: false,
  });
  await unchangedError(engine, 'kap_texture_layer_add', { projectId, partId: a, assetId }, 'LOCKED');
  await unchangedError(
    engine,
    'kap_material_preset_apply',
    { projectId, partIds: [b, a], presetId: MATERIAL_PRESETS[0].id },
    'LOCKED',
  );
  await unchangedError(
    engine,
    'kap_texture_layer_update',
    { projectId, partId: b, layerId: added.id, expectedRevision: 0, changes: { opacity: 0.5 } },
    'REVISION_CONFLICT',
  );
  await unchangedError(
    engine,
    'kap_texture_layer_update',
    { projectId, partId: b, layerId: added.id, changes: { assetId: 'missing' } },
    'INVALID_REFERENCE',
  );
  await unchangedError(engine, 'kap_asset_delete', { projectId, assetId }, 'INVALID_REFERENCE');
  await engine.execute('kap_part_update', { projectId, partId: b, changes: { locked: true } });
  for (const [command, args] of Object.entries({
    kap_texture_layer_update: { layerId: added.id, changes: { opacity: 0.5 } },
    kap_texture_layer_duplicate: { layerId: added.id },
    kap_texture_layer_delete: { layerId: added.id },
    kap_texture_layer_reorder: { layerIds: [added.id] },
  })) {
    await unchangedError(engine, command, { projectId, partId: b, ...args }, 'LOCKED');
  }
  await unchangedError(
    engine,
    'kap_material_update',
    { projectId, materialId: materialFor(engine, b).id, changes: { textureLayers: [] } },
    'LOCKED',
  );
  assert.equal((await engine.execute('kap_texture_layer_list', { projectId, partId: b })).layers.length, 1);
});

test('layer stage aliases, rollback, undo/redo and ZIP persistence use authoritative transactions', async () => {
  const { engine, projectId, a, assetId } = await fixture();
  const before = engine.getProject();
  let events = 0;
  engine.subscribe(() => events++);
  const stage = await engine.execute('kap_edit_stage', {
    projectId,
    expectedRevision: before.revision,
    label: '木墙与标牌',
    commands: [
      { name: 'kap_material_preset_apply', args: { partIds: [a], presetId: MATERIAL_PRESETS[0].id } },
      { name: 'kap_texture_layer_add', as: 'sign', args: { partId: a, assetId } },
      {
        name: 'kap_texture_layer_duplicate',
        as: 'second',
        args: { partId: a, layerId: { $ref: 'sign' }, offset: [12, 0] },
      },
      {
        name: 'kap_texture_layer_update',
        args: { partId: a, layerId: { $ref: 'second.id' }, changes: { opacity: 0.4 } },
      },
    ],
  });
  assert.equal(events, 1);
  assert.equal(stage.revision, before.revision + 1);
  assert.notEqual(stage.idMap.sign, stage.idMap.second);
  const changed = engine.getProject();
  assert.equal(materialFor(engine, a).textureLayers![1].opacity, 0.4);
  await unchangedError(
    engine,
    'kap_batch',
    {
      projectId,
      commands: [
        {
          name: 'kap_texture_layer_update',
          args: { partId: a, layerId: stage.idMap.sign, changes: { name: 'must roll back' } },
        },
        { name: 'kap_texture_layer_add', args: { partId: a, assetId: 'missing' } },
      ],
    },
    'NOT_FOUND',
  );
  const decoded = await decodeNodeArchive(await zipProject(changed));
  assert.deepEqual(decoded.materials, changed.materials);
  assert.deepEqual(decoded.assets, changed.assets);
  await engine.execute('kap_history_undo', { projectId });
  assert.deepEqual(engine.getProject().materials, before.materials);
  assert.deepEqual(engine.getProject().parts, before.parts);
  await engine.execute('kap_history_redo', { projectId });
  assert.deepEqual(engine.getProject().materials, changed.materials);
  assert.deepEqual(engine.getProject().parts, changed.parts);
  const appearanceStage = await engine.execute('kap_edit_stage', {
    projectId,
    expectedRevision: engine.getProject().revision,
    label: '移动标牌',
    commands: [
      {
        name: 'kap_texture_layer_update',
        args: { partId: a, layerId: stage.idMap.sign, changes: { position: [18, 4] } },
      },
    ],
  });
  assert.deepEqual(appearanceStage.changedPartIds, [a]);
  assert.deepEqual(appearanceStage.createdPartIds, []);
});

test('one-face preset application preserves opposite legacy finish and keeps finish controls editable', async () => {
  const { engine, projectId, a, b } = await fixture();
  const metal = MATERIAL_PRESETS.find((item) => item.metalness > 0.5)!;
  const legacyA = materialFor(engine, a);
  await engine.execute('kap_material_preset_apply', {
    projectId,
    partIds: [a],
    presetId: metal.id,
    side: 'front',
  });
  let material = materialFor(engine, a);
  assert.equal(material.roughness, metal.roughness);
  assert.equal(material.metalness, metal.metalness);
  assert.equal(material.backRoughness, legacyA.roughness);
  assert.equal(material.backMetalness, legacyA.metalness ?? 0);
  await engine.execute('kap_material_update', {
    projectId,
    materialId: material.id,
    changes: { roughness: 0.72, metalness: 0.3 },
  });
  material = materialFor(engine, a);
  assert.equal(material.roughness, 0.72);
  assert.equal(material.backRoughness, legacyA.roughness);
  const legacyB = materialFor(engine, b);
  await engine.execute('kap_material_preset_apply', {
    projectId,
    partIds: [b],
    presetId: metal.id,
    side: 'front',
  });
  material = materialFor(engine, b);
  assert.equal(material.backRoughness, metal.roughness);
  assert.equal(material.backMetalness, metal.metalness);
  assert.equal(material.roughness, legacyB.roughness);
  assert.equal(material.metalness, legacyB.metalness);
  await unchangedError(
    engine,
    'kap_material_update',
    { projectId, materialId: material.id, changes: { backRoughness: 1.01 } },
    'INVALID_ARGUMENT',
  );
  await unchangedError(
    engine,
    'kap_material_update',
    { projectId, materialId: material.id, changes: { backMetalness: -0.1 } },
    'INVALID_ARGUMENT',
  );
});

test('generic material schema bounds layers, scopes IDs per face, and accepts unchanged legacy files', async () => {
  const { engine, projectId, a, b, assetId } = await fixture();
  const legacy = engine.getProject();
  const imported = new EditorEngine();
  await imported.execute('kap_project_import_data', { project: JSON.parse(JSON.stringify(legacy)) });
  assert.deepEqual(imported.getProject(), legacy);
  assert.equal(imported.getProject().materials[0].textureLayers, undefined);
  const added = await engine.execute('kap_texture_layer_add', { projectId, partId: a, assetId });
  const material = materialFor(engine, a);
  const layer = added.layer as TextureLayer;
  await engine.execute('kap_material_update', {
    projectId,
    materialId: material.id,
    changes: {
      backTextureLayers: [layer],
      presetId: null,
      backPresetId: null,
      texturePeriodMm: [12, 24],
      metalness: 0.6,
    },
  });
  // IDs are allowed in another face or copied material, but never repeated on one face.
  await engine.execute('kap_material_create', { projectId, name: '复制材质', textureLayers: [layer] });
  assertValidProject(engine.getProject());
  for (const changes of [
    { textureLayers: [layer, layer] },
    { texturePeriodMm: [0, 20] },
    { metalness: 1.1 },
    { presetId: 'not-built-in' },
    { textureLayers: [{ ...layer, size: [10, 0] }] },
    { textureLayers: [{ ...layer, opacity: 2 }] },
    { textureLayers: [{ ...layer, assetId: 'missing' }] },
  ]) {
    await unchangedError(
      engine,
      'kap_material_update',
      { projectId, materialId: material.id, changes },
      changes.presetId ||
        changes.textureLayers?.some((item: any) => item.assetId === 'missing') ||
        changes.textureLayers?.length === 2
        ? 'INVALID_REFERENCE'
        : 'INVALID_ARGUMENT',
    );
  }
  const full = Array.from({ length: 32 }, (_, index) => ({ ...layer, id: `scoped-${index}` }));
  await engine.execute('kap_material_update', {
    projectId,
    materialId: material.id,
    changes: { textureLayers: full },
  });
  await unchangedError(
    engine,
    'kap_texture_layer_add',
    { projectId, partId: a, assetId },
    'INVALID_ARGUMENT',
  );
  await unchangedError(
    engine,
    'kap_texture_layer_duplicate',
    { projectId, partId: a, layerId: full[0].id },
    'INVALID_ARGUMENT',
  );
  await unchangedError(
    engine,
    'kap_texture_layer_add',
    { projectId, partId: b, assetId, size: [-1, 20] },
    'INVALID_ARGUMENT',
  );
  await unchangedError(
    engine,
    'kap_texture_layer_update',
    { projectId, partId: a, layerId: full[0].id, changes: { id: 'injected' } },
    'INVALID_ARGUMENT',
  );
});
