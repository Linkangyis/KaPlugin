import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorEngine } from '../src/core/engine';
import { decodeProject, zipProject } from '../src/io/project';
import { readTextureFilters } from '../src/render/texture-filters';

test('texture filter edits preserve opposite side, source assets, history and ZIP round trips', async () => {
  const e = new EditorEngine();
  const created = await e.execute('kap_project_create', { name: '滤镜回归' });
  const projectId = created.id;
  const materialId = e.getProject().materials[0].id;
  const original = structuredClone(e.getProject().materials[0]);
  assert.deepEqual(readTextureFilters(original), { brightness: 1, contrast: 1, saturation: 1 });
  await e.execute('kap_material_update', {
    projectId,
    materialId,
    expectedRevision: 0,
    changes: {
      textureFilters: { brightness: 0.65, saturation: 0.8 },
      backTextureFilters: { brightness: 1.2 },
    },
  });
  await e.execute('kap_material_update', {
    projectId,
    materialId,
    expectedRevision: 1,
    changes: { textureFilters: { contrast: 1.15 } },
  });
  const adjusted = e.getProject().materials[0];
  assert.deepEqual(readTextureFilters(adjusted), { brightness: 0.65, contrast: 1.15, saturation: 0.8 });
  assert.deepEqual(readTextureFilters(adjusted, true), { brightness: 1.2, contrast: 1, saturation: 1 });
  const blob = await zipProject(e.getProject());
  const decoded = await decodeProject(blob, 'filters.kaproj');
  assert.deepEqual(decoded.materials[0], adjusted);
  await e.execute('kap_history_undo', { projectId, expectedRevision: 2 });
  assert.equal(readTextureFilters(e.getProject().materials[0]).contrast, 1);
  await e.execute('kap_history_redo', { projectId, expectedRevision: 3 });
  assert.equal(readTextureFilters(e.getProject().materials[0]).contrast, 1.15);
  await e.execute('kap_material_update', {
    projectId,
    materialId,
    changes: { textureFilters: { brightness: 1, contrast: 1, saturation: 1 } },
  });
  assert.deepEqual(readTextureFilters(e.getProject().materials[0]), {
    brightness: 1,
    contrast: 1,
    saturation: 1,
  });
  assert.equal(readTextureFilters(e.getProject().materials[0], true).brightness, 1.2);
});

test('invalid filter parameters, stale edits, locked material changes and invalid batches are atomic', async () => {
  const e = new EditorEngine();
  const { id: projectId } = await e.execute('kap_project_create', {});
  const materialId = e.getProject().materials[0].id;
  const before = e.state;
  for (const textureFilters of [
    { brightness: -1 },
    { brightness: 3.01 },
    { contrast: Infinity },
    { saturation: NaN },
    { saturation: '50' },
    { gamma: 1 },
  ]) {
    await assert.rejects(
      e.execute('kap_material_update', { projectId, materialId, changes: { textureFilters } }),
    );
    assert.deepEqual(e.state, before);
  }
  await assert.rejects(
    e.execute('kap_batch', {
      projectId,
      expectedRevision: 0,
      commands: [
        {
          name: 'kap_material_update',
          args: { materialId, changes: { textureFilters: { brightness: 0.7 } } },
        },
        {
          name: 'kap_material_update',
          args: { materialId, changes: { backTextureFilters: { contrast: 9 } } },
        },
      ],
    }),
  );
  assert.deepEqual(e.state, before);
  await assert.rejects(
    e.execute('kap_material_update', {
      projectId,
      materialId,
      expectedRevision: 99,
      changes: { textureFilters: { brightness: 0.8 } },
    }),
  );
  assert.deepEqual(e.state, before);
  await e.execute('kap_part_create', { projectId, materialId, locked: true });
  const locked = e.state;
  await assert.rejects(
    e.execute('kap_material_update', {
      projectId,
      materialId,
      changes: { textureFilters: { brightness: 0.8 } },
    }),
  );
  assert.deepEqual(e.state, locked);
});
