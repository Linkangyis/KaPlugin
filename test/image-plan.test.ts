import assert from 'node:assert/strict';
import test from 'node:test';
import { EditorEngine } from '../src/core/engine';
import { imageRenderProject, planImage } from '../src/io/image-plan';
import { IO_TOOLS } from '../src/io/tool-catalog';
import Ajv from 'ajv';

async function fixture() {
  const engine = new EditorEngine();
  const { projectId } = await engine.execute('kap_project_create', { name: '图片验收' });
  const first = await engine.execute('kap_part_create', {
    projectId,
    shape: 'rectangle',
    name: '底板',
    width: 100,
    height: 80,
  });
  const second = await engine.execute('kap_part_create', {
    projectId,
    shape: 'rectangle',
    name: '墙板',
    width: 60,
    height: 70,
  });
  const module = await engine.execute('kap_module_create', {
    projectId,
    name: '底板模块',
    partIds: [first.id],
  });
  const camera = await engine.execute('kap_camera_create', {
    projectId,
    name: '近景',
    position: [150, 180, 200],
    target: [3, 8, 9],
    projection: 'orthographic',
    zoom: 2,
  });
  await engine.execute('kap_step_create', {
    projectId,
    name: '底板',
    partIds: [first.id],
    duration: 2,
    direction: [0, 1, 0],
    distance: 30,
  });
  const step = await engine.execute('kap_step_create', {
    projectId,
    name: '墙板',
    partIds: [second.id],
    duration: 3,
    direction: [0, 1, 0],
    distance: 80,
  });
  return {
    engine,
    project: engine.getProject(projectId),
    first: first.id,
    second: second.id,
    module: module.id,
    camera: camera.id,
    step: step.id,
  };
}

test('image plan preserves authored cameras, current pose and exact first frame without editing workspace', async () => {
  const { engine, project, first, second, camera, step } = await fixture();
  const before = engine.state;
  const automatic = planImage(project);
  assert.equal(automatic.fit, true);
  assert.equal(automatic.labels, false);
  assert.equal(automatic.playback.playing, false);
  assert.deepEqual(automatic.metadata.partIds, [first, second]);
  const stored = planImage(project, { cameraId: camera });
  assert.equal(stored.fit, false);
  assert.equal(stored.camera?.zoom, 2);
  assert.deepEqual(stored.camera?.target, [3, 8, 9]);
  stored.camera!.target[0] = 999;
  assert.equal(project.cameras[0].target[0], 3, 'camera outputs must be detached');
  const zero = planImage(project, { time: 0 });
  assert.equal(zero.playback.playing, true);
  assert.deepEqual(zero.metadata.partIds, [first]);
  const secondStep = planImage(project, { stepId: step });
  assert.equal(secondStep.playback.time, 2);
  assert.deepEqual(secondStep.metadata.partIds, [first, second]);
  const current = planImage(
    project,
    { cameraId: 'current', pose: 'current' },
    {
      activeProjectId: project.id,
      camera: project.cameras[0],
      playback: { time: 3, playing: false, stepId: null },
    },
  );
  assert.equal(current.fit, false);
  assert.equal(current.playback.time, 3);
  assert.equal(current.metadata.pose, 'current');
  const playback = engine.playback;
  playback.time = 999;
  assert.equal(engine.playback.time, 0);
  assert.deepEqual(engine.state, before);
});

test('image export rejects stale revisions, invalid targets/cameras/times and blank selections before GPU allocation', async () => {
  const { project, second, module } = await fixture();
  for (const request of [
    { cameraId: 'missing' },
    { moduleId: 'missing' },
    { partIds: ['missing'] },
    { stepId: 'missing' },
  ]) {
    assert.throws(() => planImage(project, request), { code: 'NOT_FOUND' });
  }
  for (const request of [
    { width: 0 },
    { height: 4097 },
    { quality: 0 },
    { quality: NaN },
    { time: -1 },
    { time: 6 },
    { time: 0, stepId: 'anything' },
    { pose: 'assembled' as const, time: 1 },
    { moduleId: module, partIds: [second] },
    { partIds: [] },
    { partIds: [second, second] },
    { format: 'jpeg' as const, transparent: true },
    { background: 'transparent' },
  ]) {
    assert.throws(() => planImage(project, request), { code: 'INVALID_ARGUMENT' });
  }
  assert.throws(() => planImage(project, { expectedRevision: project.revision - 1 }), {
    code: 'REVISION_CONFLICT',
  });
  assert.throws(() => planImage(project, { cameraId: 'current' }, { activeProjectId: 'another' }), {
    code: 'PROJECT_NOT_ACTIVE',
  });
  assert.throws(() => planImage(project, { pose: 'current' }, { activeProjectId: 'another' }), {
    code: 'PROJECT_NOT_ACTIVE',
  });
  assert.throws(() => planImage(project, { time: 0, partIds: [second] }), { code: 'EMPTY_IMAGE' });
  assert.throws(
    () => planImage({ ...project, parts: project.parts.map((part) => ({ ...part, visible: false })) }),
    { code: 'EMPTY_IMAGE' },
  );
  assert.deepEqual(planImage(project, { moduleId: module }).metadata.partIds, [project.parts[0].id]);
  assert.equal(planImage(project, { format: 'jpeg' }).mimeType, 'image/jpeg');
  assert.equal(planImage(project, { format: 'webp', transparent: true }).mimeType, 'image/webp');
});

test('MCP preview and file export expose consistent image controls with PNG-only bounded inline output', () => {
  const ajv = new Ajv({ strict: false });
  const preview = ajv.compile(IO_TOOLS.find((tool) => tool.name === 'kap_preview_image')!.inputSchema);
  const output = ajv.compile(IO_TOOLS.find((tool) => tool.name === 'kap_export_image')!.inputSchema);
  const common = {
    projectId: 'p',
    cameraId: 'current',
    time: 0,
    partIds: ['p1'],
    transparent: true,
    labels: true,
    background: '#fafafa',
    expectedRevision: 3,
    width: 1600,
    height: 900,
  };
  assert.ok(preview(common));
  assert.ok(output({ ...common, format: 'webp', quality: 0.8, outputPath: 'D:/output/preview.webp' }));
  assert.equal(preview({ ...common, format: 'jpeg' }), false);
  assert.equal(preview({ ...common, width: 1601 }), false);
  assert.equal(output({ ...common, width: 4097 }), false);
  assert.equal(preview({ ...common, arbitraryCode: 'no' }), false);
});

test('scoped preview only prepares visible parts and their artwork while retaining animation timing', async () => {
  const { project, first, second } = await fixture();
  const original = structuredClone(project);
  const material = project.materials[0];
  project.materials.push({ ...material, id: 'unused', textureAssetId: 'large-unused-artwork' });
  project.parts.find((part) => part.id === second)!.materialId = 'unused';
  project.assets.push({
    id: 'large-unused-artwork',
    name: 'unused',
    mime: 'image/png',
    dataUrl: 'data:image/png;base64,unused',
  });
  const derived = imageRenderProject(project, [first]);
  assert.deepEqual(
    derived.parts.map((part) => part.id),
    [first],
  );
  assert.equal(derived.materials.length, 1);
  assert.equal(derived.assets.length, 0);
  assert.equal(derived.steps, project.steps);
  assert.equal(project.parts.length, original.parts.length);
  assert.equal(project.assets.length, 1);
});

test('scoped image export retains front normal and back height assets without unrelated artwork', async () => {
  const { project, first, second } = await fixture();
  const material = project.materials[0];
  material.normalMap = { source: 'normal', assetId: 'front-normal' };
  material.backNormalMap = { source: 'height', assetId: 'back-height' };
  project.materials.push({
    ...material,
    id: 'other',
    normalMap: { source: 'normal', assetId: 'unused-normal' },
    backNormalMap: undefined,
  });
  project.parts.find((part) => part.id === second)!.materialId = 'other';
  project.assets = ['front-normal', 'back-height', 'unused-normal'].map((id) => ({
    id,
    name: id,
    mime: 'image/png',
    dataUrl: 'data:image/png;base64,fixture',
  }));
  const before = JSON.stringify(project);
  const derived = imageRenderProject(project, [first]);
  assert.deepEqual(
    derived.assets.map((asset) => asset.id),
    ['front-normal', 'back-height'],
  );
  assert.equal(derived.materials[0].normalMap?.assetId, 'front-normal');
  assert.equal(derived.materials[0].backNormalMap?.assetId, 'back-height');
  assert.equal(JSON.stringify(project), before);
});
