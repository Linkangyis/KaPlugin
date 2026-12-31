import test from 'node:test';
import { projectionExample } from '../src/projection/example';
import { zipProject, decodeProject } from '../src/io/project';
import { sceneQuery } from '../src/mcp/scene-query';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { EditorEngine, DOMAIN_TOOLS } from '../src/core/engine';
import { createWorkspace } from '../src/core/defaults';
import {
  createPartGeometry,
  partArea,
  partBounds,
  rectangle,
  normalizeProfile,
  jointCheck,
} from '../src/core/geometry';
import { assertValidProject } from '../src/core/validation';
import { MECHANICS_TOOLS } from '../src/mechanics/tools-schema';
import { G2_TOOLS } from '../src/mechanics/g2-tools-schema';
import type { Vec2 } from '../src/core/types';

const used = new Set<string>();
async function call(engine: EditorEngine, name: string, args: Record<string, any> = {}) {
  used.add(name);
  for (const sub of args.commands ?? []) {
    used.add(sub.name);
  }
  return engine.execute(name, args);
}
async function setup() {
  const engine = new EditorEngine();
  const created = await call(engine, 'kap_project_create', { name: '生产核心测试' });
  return { engine, projectId: created.id };
}
const rejectsCode = async (promise: Promise<unknown>, code: string) =>
  assert.rejects(promise, (error: any) => error.code === code);
const partArgs = (projectId: string, extra = {}) => ({
  projectId,
  shape: 'rectangle',
  width: 100,
  height: 80,
  ...extra,
});
const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nAAAAABJRU5ErkJggg==';

test('workspace snapshots, explicit targets, schemas and subscription isolation', async () => {
  const { engine, projectId } = await setup();
  let events = 0;
  const off = engine.subscribe((state) => {
    events++;
    state.projects[0].name = 'listener mutation';
  });
  const result = await call(engine, 'kap_part_create', partArgs(projectId));
  result.part.name = 'returned mutation';
  engine.state.projects[0].name = 'snapshot mutation';
  assert.equal(engine.getProject().name, '生产核心测试');
  assert.equal(engine.getProject().parts[0].name, '新零件');
  assert.equal(events, 1);
  off();
  await rejectsCode(call(engine, 'kap_part_create', { shape: 'rectangle' }), 'INVALID_ARGUMENT');
  await rejectsCode(
    call(engine, 'kap_part_update', { projectId, partId: result.id, changes: { unexpected: 1 } }),
    'INVALID_ARGUMENT',
  );
  await rejectsCode(call(engine, 'kap_unknown', {}), 'NOT_FOUND');
  used.delete('kap_unknown');
  const state = await call(engine, 'kap_get_state');
  assert.equal(state.activeProjectId, projectId);
  const capabilities = await call(engine, 'kap_get_capabilities');
  assert.equal(capabilities.tools.length, DOMAIN_TOOLS.length);
  assert.equal(new Set(DOMAIN_TOOLS.map((t) => t.name)).size, DOMAIN_TOOLS.length);
  assert.ok(DOMAIN_TOOLS.every((t) => (t.inputSchema as any).additionalProperties === false));
});

test('geometry accepts perforated concave sheets and rejects all invalid edits atomically', async () => {
  const { engine, projectId } = await setup();
  const outline: Vec2[] = [
    [0, 0],
    [80, 0],
    [80, 24],
    [38, 24],
    [38, 80],
    [0, 80],
  ];
  const created = await call(engine, 'kap_part_create', {
    projectId,
    shape: 'polygon',
    outline,
    holes: [rectangle(8, 34, 18, 24)],
    thickness: 1.8,
  });
  const part = created.part;
  const geometry = createPartGeometry(part);
  const position = geometry.getAttribute('position');
  let volume = 0;
  for (let i = 0; i < position.count; i += 3) {
    const a = new THREE.Vector3().fromBufferAttribute(position, i);
    const b = new THREE.Vector3().fromBufferAttribute(position, i + 1);
    const c = new THREE.Vector3().fromBufferAttribute(position, i + 2);
    volume += a.dot(b.cross(c)) / 6;
  }
  assert.ok(Math.abs(Math.abs(volume) - partArea(part) * part.thickness) < 0.001);
  geometry.dispose();
  const before = engine.state;
  await rejectsCode(
    call(engine, 'kap_profile_set', {
      projectId,
      partId: part.id,
      outline: [
        [0, 0],
        [10, 10],
        [0, 10],
        [10, 0],
      ],
      holes: [],
    }),
    'INVALID_GEOMETRY',
  );
  await rejectsCode(
    call(engine, 'kap_profile_hole_add', { projectId, partId: part.id, outline: rectangle(0, 0, 5, 5) }),
    'INVALID_GEOMETRY',
  );
  assert.deepEqual(engine.state, before);
  assert.throws(() =>
    normalizeProfile({
      outline: [
        [0, 0],
        [10, 0],
        [5, 0],
        [5, 10],
        [0, 10],
      ],
      holes: [],
    }),
  );
  const checked = await call(engine, 'kap_project_validate', { projectId });
  assert.equal(checked.valid, true);
});

test('profile vertex, holes, boolean tabs and slots modify real geometry', async () => {
  const { engine, projectId } = await setup();
  const { id: partId } = await call(
    engine,
    'kap_part_create',
    partArgs(projectId, { width: 80, height: 60 }),
  );
  const args = { projectId, partId };
  await call(engine, 'kap_profile_vertex_add', { ...args, index: 1, point: [0, -30] });
  await call(engine, 'kap_profile_vertex_update', { ...args, index: 1, point: [0, -35] });
  await call(engine, 'kap_profile_vertex_remove', { ...args, index: 1 });
  await call(engine, 'kap_profile_hole_add', { ...args, outline: rectangle(-20, -10, 10, 10) });
  await call(engine, 'kap_profile_hole_update', {
    ...args,
    holeIndex: 0,
    outline: rectangle(-20, -10, 12, 10),
  });
  await call(engine, 'kap_profile_hole_delete', { ...args, holeIndex: 0 });
  await call(engine, 'kap_profile_tab_add', { ...args, center: [0, -34], width: 12, depth: 8 });
  assert.equal(partArea(engine.getProject().parts[0]), 4896);
  await call(engine, 'kap_profile_slot_add', { ...args, center: [0, 0], width: 12.2, depth: 2.2 });
  assert.equal(engine.getProject().parts[0].holes.length, 1);
  await call(engine, 'kap_profile_boolean', {
    ...args,
    operation: 'difference',
    polygon: rectangle(20, 24, 2.2, 20),
  });
  assert.equal(engine.getProject().parts[0].holes.length, 1);
  assert.ok(Math.abs(partArea(engine.getProject().parts[0]) - (4896 - 12.2 * 2.2 - 2.2 * 6)) < 1e-7);
  const before = engine.state;
  await rejectsCode(
    call(engine, 'kap_profile_boolean', {
      ...args,
      operation: 'union',
      polygon: rectangle(200, 200, 20, 20),
    }),
    'INVALID_GEOMETRY',
  );
  assert.deepEqual(engine.state, before);
});

test('batch is atomic, commits once, preserves IDs and undo/redo revision is monotonic', async () => {
  const { engine, projectId } = await setup();
  const { id: partId } = await call(engine, 'kap_part_create', partArgs(projectId));
  const original = engine.getProject();
  let count = 0;
  engine.subscribe(() => count++);
  const changed = await call(engine, 'kap_batch', {
    projectId,
    expectedRevision: original.revision,
    commands: [
      { name: 'kap_part_update', args: { partId, changes: { name: '底板' } } },
      { name: 'kap_part_transform', args: { partId, position: [10, 20, 30] } },
    ],
  });
  assert.equal(changed.revision, original.revision + 1);
  assert.equal(count, 1);
  assert.equal(changed.results.length, 2);
  const modified = engine.getProject();
  await rejectsCode(
    call(engine, 'kap_batch', {
      projectId,
      commands: [
        { name: 'kap_part_update', args: { partId, changes: { name: '不可保留' } } },
        { name: 'kap_part_update', args: { partId, changes: { materialId: 'missing' } } },
      ],
    }),
    'INVALID_REFERENCE',
  );
  assert.deepEqual(engine.getProject(), modified);
  assert.equal(count, 1);
  const undo = await call(engine, 'kap_history_undo', { projectId });
  assert.equal(undo.revision, modified.revision + 1);
  assert.deepEqual(undo.project.parts, original.parts);
  const redo = await call(engine, 'kap_history_redo', { projectId });
  assert.equal(redo.revision, undo.revision + 1);
  assert.deepEqual(redo.project.parts, modified.parts);
  const history = await call(engine, 'kap_history_get', { projectId });
  assert.equal(history.canRedo, false);
  assert.equal(history.canUndo, true);
  await rejectsCode(
    call(engine, 'kap_batch', { projectId, commands: [{ name: 'kap_batch', args: { commands: [] } }] }),
    'INVALID_ARGUMENT',
  );
});

test('concurrent commands serialize and stale revisions cannot overwrite current work', async () => {
  const { engine, projectId } = await setup();
  const revision = engine.getProject().revision;
  const results = await Promise.allSettled([
    call(engine, 'kap_part_create', partArgs(projectId, { expectedRevision: revision })),
    call(engine, 'kap_part_create', partArgs(projectId, { expectedRevision: revision })),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(
    (results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason.code,
    'REVISION_CONFLICT',
  );
  assert.equal(engine.getProject().parts.length, 1);
});

test('locking applies equally to direct operations, shared materials and batch commands', async () => {
  const { engine, projectId } = await setup();
  const { id: partId } = await call(engine, 'kap_part_create', partArgs(projectId));
  await call(engine, 'kap_part_update', { projectId, partId, changes: { locked: true } });
  const before = engine.getProject();
  for (const operation of [
    { name: 'kap_part_transform', args: { partId, position: [1, 2, 3] } },
    { name: 'kap_profile_set', args: { partId, outline: rectangle(0, 0, 30, 20) } },
    { name: 'kap_part_delete', args: { partId } },
    {
      name: 'kap_material_update',
      args: { materialId: before.parts[0].materialId, changes: { color: '#000000' } },
    },
  ]) {
    await rejectsCode(call(engine, operation.name, { projectId, ...operation.args }), 'LOCKED');
    await rejectsCode(call(engine, 'kap_batch', { projectId, commands: [operation] }), 'LOCKED');
  }
  assert.deepEqual(engine.getProject(), before);
  await rejectsCode(
    call(engine, 'kap_part_update', { projectId, partId, changes: { locked: false, name: '绕过' } }),
    'LOCKED',
  );
  await call(engine, 'kap_part_update', { projectId, partId, changes: { locked: false } });
  await call(engine, 'kap_part_transform', { projectId, partId, position: [1, 2, 3] });
});

test('modules and duplicates maintain both membership references and internal joints', async () => {
  const { engine, projectId } = await setup();
  const a = await call(engine, 'kap_part_create', partArgs(projectId));
  const b = await call(engine, 'kap_part_create', partArgs(projectId, { shape: 'circle', radius: 20 }));
  const module = await call(engine, 'kap_module_create', { projectId, name: '主体', partIds: [a.id, b.id] });
  await call(engine, 'kap_module_update', {
    projectId,
    moduleId: module.id,
    changes: { name: '装配主体', color: '#993311' },
  });
  const joint = await call(engine, 'kap_joint_create', { projectId, partA: a.id, partB: b.id, type: 'glue' });
  const duplicate = await call(engine, 'kap_module_duplicate', {
    projectId,
    moduleId: module.id,
    offset: [200, 0, 0],
  });
  assert.equal(duplicate.module.partIds.length, 2);
  assert.equal(engine.getProject().joints.length, 2);
  assert.equal(new Set(engine.getProject().parts.map((p) => p.id)).size, 4);
  await call(engine, 'kap_module_assign', { projectId, moduleId: null, partIds: [a.id] });
  assert.equal(engine.getProject().parts[0].moduleId, null);
  await call(engine, 'kap_module_delete', { projectId, moduleId: module.id });
  assert.equal(engine.getProject().parts[1].moduleId, null);
  await call(engine, 'kap_joint_delete', { projectId, jointId: joint.id });
  assertValidProject(engine.getProject());
});

test('transform uses XYZ degrees and resize scales outlines, holes and local anchors', async () => {
  const { engine, projectId } = await setup();
  const a = await call(engine, 'kap_part_create', partArgs(projectId, { width: 100, height: 80 }));
  const b = await call(engine, 'kap_part_duplicate', { projectId, partId: a.id, offset: [0, 0, 0] });
  const j = await call(engine, 'kap_joint_create', {
    projectId,
    partA: a.id,
    partB: b.id,
    anchorA: [25, 20, 1],
    anchorB: [0, 0, 0],
    type: 'glue',
  });
  await call(engine, 'kap_part_transform', { projectId, partId: a.id, rotation: [0, 0, 90] });
  await call(engine, 'kap_part_transform', {
    projectId,
    partId: a.id,
    position: [10, 0, 0],
    relative: true,
    space: 'local',
  });
  const p = engine.getProject().parts[0];
  assert.ok(Math.abs(p.position[0]) < 1e-8);
  assert.ok(Math.abs(p.position[1] - 10) < 1e-8);
  await call(engine, 'kap_part_transform', {
    projectId,
    partId: a.id,
    rotation: [0, 0, 30],
    relative: true,
    space: 'world',
  });
  assert.ok(Math.abs(engine.getProject().parts[0].rotation[2] - 120) < 1e-8);
  await call(engine, 'kap_part_resize', { projectId, partId: a.id, width: 200, height: 40, thickness: 4 });
  const resized = engine.getProject();
  assert.equal(partBounds(resized.parts[0]).width, 200);
  assert.deepEqual(resized.joints.find((x) => x.id === j.id)!.anchorA, [50, 10, 2]);
  const measured = await call(engine, 'kap_measure', {
    projectId,
    partIds: [a.id],
    pointA: [0, 0, 0],
    pointB: [3, 4, 0],
  });
  assert.equal(measured.distance, 5);
  assert.equal(measured.items[0].width, 200);
  assert.equal(measured.volume, 32000);
});

test('joint alignment checks tab thickness section, even when wrong rotation shares center', async () => {
  const { engine, projectId } = await setup();
  const child = await call(engine, 'kap_part_create', {
    projectId,
    shape: 'polygon',
    outline: [
      [-20, 0],
      [-5, 0],
      [-5, -6],
      [5, -6],
      [5, 0],
      [20, 0],
      [20, 40],
      [-20, 40],
    ],
    rotation: [90, 0, 0],
    position: [20, 30, 3],
  });
  const host = await call(engine, 'kap_part_create', {
    projectId,
    shape: 'polygon',
    outline: rectangle(0, 0, 70, 60),
    holes: [rectangle(14.9, 28.9, 10.2, 2.2)],
  });
  const joint = await call(engine, 'kap_joint_create', {
    projectId,
    partA: child.id,
    partB: host.id,
    anchorA: [0, -3, 0],
    anchorB: [20, 30, 0],
    tab: { width: 10, depth: 6, direction: [0, -1] },
  });
  const check = await call(engine, 'kap_joint_check', { projectId, jointId: joint.id });
  assert.equal(check.checks[0].aligned, true);
  assert.equal(check.checks[0].fitsSlot, true);
  await call(engine, 'kap_joint_update', { projectId, jointId: joint.id, changes: { name: '立板连接' } });
  await call(engine, 'kap_part_transform', { projectId, partId: child.id, position: [99, 30, 3] });
  const aligned = await call(engine, 'kap_joint_align', { projectId, jointId: joint.id, movingPart: 'A' });
  assert.equal(aligned.check.anchorAligned, true);
  await call(engine, 'kap_part_transform', { projectId, partId: child.id, rotation: [0, 90, 0] });
  await call(engine, 'kap_joint_align', { projectId, jointId: joint.id, movingPart: 'A' });
  const bad = jointCheck(engine.getProject(), engine.getProject().joints[0]);
  assert.equal(bad.anchorAligned, true);
  assert.equal(bad.fitsSlot, false);
});

test('materials and image resources preserve bytes and forbid dangling references', async () => {
  const { engine, projectId } = await setup();
  const { id: partId } = await call(engine, 'kap_part_create', partArgs(projectId));
  const asset = await call(engine, 'kap_asset_create', {
    projectId,
    name: '测试印刷.png',
    mime: 'image/png',
    dataUrl: png,
  });
  const material = await call(engine, 'kap_material_create', {
    projectId,
    name: '贴图纸张',
    type: 'image',
    textureAssetId: asset.id,
  });
  await call(engine, 'kap_material_assign', { projectId, materialId: material.id, partIds: [partId] });
  await call(engine, 'kap_material_update', {
    projectId,
    materialId: material.id,
    changes: { textureScale: [2, 3], textureRotation: 45 },
  });
  await rejectsCode(call(engine, 'kap_asset_delete', { projectId, assetId: asset.id }), 'INVALID_REFERENCE');
  await rejectsCode(
    call(engine, 'kap_material_delete', { projectId, materialId: material.id }),
    'INVALID_REFERENCE',
  );
  const original = engine.getProject();
  const other = new EditorEngine();
  const restored = await call(other, 'kap_project_import_data', {
    project: JSON.parse(JSON.stringify(original)),
  });
  assert.equal(restored.project.id, projectId);
  assert.deepEqual(restored.project.assets, original.assets);
  assert.equal(restored.project.assets[0].dataUrl, png);
  await call(engine, 'kap_material_assign', {
    projectId,
    materialId: original.materials[0].id,
    partIds: [partId],
  });
  await call(engine, 'kap_material_delete', { projectId, materialId: material.id });
  await call(engine, 'kap_asset_delete', { projectId, assetId: asset.id });
  await rejectsCode(
    call(engine, 'kap_asset_create', {
      projectId,
      name: '无效.png',
      mime: 'image/png',
      dataUrl: 'data:image/png;base64,YWJjZA==',
    }),
    'INVALID_ARGUMENT',
  );
});

test('steps, cameras, selection, view and playback preserve references during deletion', async () => {
  const { engine, projectId } = await setup();
  const { id: partId } = await call(engine, 'kap_part_create', partArgs(projectId));
  const camera = await call(engine, 'kap_camera_create', { projectId, name: '前方' });
  await call(engine, 'kap_camera_update', {
    projectId,
    cameraId: camera.id,
    changes: { zoom: 2, projection: 'orthographic' },
  });
  const stepA = await call(engine, 'kap_step_create', {
    projectId,
    name: '一',
    partIds: [partId],
    cameraId: camera.id,
  });
  const stepB = await call(engine, 'kap_step_create', { projectId, name: '二' });
  await call(engine, 'kap_step_update', {
    projectId,
    stepId: stepA.id,
    changes: { distance: 25, duration: 3 },
  });
  await call(engine, 'kap_step_reorder', { projectId, stepIds: [stepB.id, stepA.id] });
  assert.equal(engine.getProject().steps[1].id, stepA.id);
  await call(engine, 'kap_selection_set', { projectId, partIds: [partId] });
  await call(engine, 'kap_view_set', { projectId, changes: { mode: '2d', cameraId: camera.id } });
  await call(engine, 'kap_playback_set', {
    projectId,
    changes: { stepId: stepA.id, playing: true, time: 0.5 },
  });
  const revision = engine.getProject().revision;
  await call(engine, 'kap_view_set', { projectId, changes: { grid: false } });
  assert.equal(engine.getProject().revision, revision);
  await call(engine, 'kap_camera_delete', { projectId, cameraId: camera.id });
  assert.equal(engine.state.view.cameraId, null);
  assert.equal(engine.getProject().steps[1].cameraId, null);
  await call(engine, 'kap_step_delete', { projectId, stepId: stepA.id });
  assert.equal(engine.state.playback.stepId, null);
  await call(engine, 'kap_part_delete', { projectId, partId });
  assert.equal(engine.state.selection.length, 0);
  assertValidProject(engine.getProject());
});

test('project lifecycle preserves stable identity and saved revision without implicit overwrite', async () => {
  const { engine, projectId } = await setup();
  await call(engine, 'kap_project_update', { projectId, changes: { name: '改名' } });
  await call(engine, 'kap_settings_update', {
    projectId,
    changes: { defaultThickness: 1.5, clearance: 0.2 },
  });
  const project = engine.getProject(projectId);
  engine.markSaved(projectId, project.revision);
  assert.equal(engine.isDirty(projectId), false);
  await call(engine, 'kap_part_create', partArgs(projectId));
  assert.equal(engine.isDirty(projectId), true);
  const listing = await call(engine, 'kap_project_list');
  assert.equal(listing.projects[0].id, projectId);
  const read = await call(engine, 'kap_project_get', { projectId });
  assert.equal(read.project.settings.defaultThickness, 1.5);
  await rejectsCode(call(engine, 'kap_project_import_data', { project }), 'PROJECT_EXISTS');
  const replacement = await call(engine, 'kap_project_import_data', { project, replace: true });
  assert.equal(replacement.id, projectId);
  assert.ok(replacement.revision > project.revision);
  const second = await call(engine, 'kap_project_create', { name: '另一个' });
  await call(engine, 'kap_project_activate', { projectId });
  assert.equal(engine.activeProject!.id, projectId);
  await call(engine, 'kap_project_close', { projectId });
  assert.equal(engine.activeProject!.id, second.id);
  const snapshot = engine.state;
  const hydrated = new EditorEngine(snapshot);
  assert.deepEqual(hydrated.state, snapshot);
  hydrated.hydrate(createWorkspace());
  assert.equal(hydrated.activeProject, null);
});

test('all entity list/get tools return actual project data', async () => {
  const { engine, projectId } = await setup();
  const part = await call(engine, 'kap_part_create', partArgs(projectId));
  const other = await call(engine, 'kap_part_create', partArgs(projectId));
  const module = await call(engine, 'kap_module_create', { projectId });
  const joint = await call(engine, 'kap_joint_create', { projectId, partA: part.id, partB: other.id });
  const material = engine.getProject().materials[0];
  const asset = await call(engine, 'kap_asset_create', {
    projectId,
    name: 'p.png',
    mime: 'image/png',
    dataUrl: png,
  });
  const step = await call(engine, 'kap_step_create', { projectId });
  const camera = await call(engine, 'kap_camera_create', { projectId });
  for (const [entity, value] of Object.entries({ part, module, joint, material, asset, step, camera })) {
    const listed = await call(engine, `kap_${entity}_list`, { projectId });
    assert.ok(listed.items.length > 0);
    const got = await call(engine, `kap_${entity}_get`, { projectId, [`${entity}Id`]: value.id });
    assert.equal(got[entity].id, value.id);
  }
});

test('manufacturing settings and cut layouts survive import and are validated as project data', async () => {
  const { engine, projectId } = await setup();
  const part = await call(engine, 'kap_part_create', partArgs(projectId));
  const manufacturing = {
    process: 'die-cut',
    sheetWidth: 600,
    sheetHeight: 450,
    margin: 12,
    spacing: 8,
    bleed: 3,
    kerf: 0,
    fitClearance: 0.15,
    minFeature: 1,
    minBridge: 2,
    printDpi: 300,
    duplexFlip: 'long-edge',
    registrationMarks: true,
    allowRotation: true,
    materialName: '印刷裱灰板',
    materialThickness: 2,
  };
  const layout = {
    placements: [{ partId: part.id, sheet: 0, x: 12, y: 12, rotation: 0 }],
    sheetCount: 1,
    sourceRevision: engine.getProject().revision + 1,
  };
  await call(engine, 'kap_project_update', { projectId, changes: { manufacturing, layout } });
  const original = engine.getProject();
  const reopened = new EditorEngine();
  await call(reopened, 'kap_project_import_data', { project: JSON.parse(JSON.stringify(original)) });
  assert.deepEqual(reopened.getProject().manufacturing, manufacturing);
  assert.deepEqual(reopened.getProject().layout, layout);
  // Legacy files omit label settings; explicit new values must roundtrip and be validated atomically.
  const labelManufacturing = { ...manufacturing, partLabels: false, labelFontSizeMm: 3 };
  await call(reopened, 'kap_project_update', { projectId, changes: { manufacturing: labelManufacturing } });
  const labeled = new EditorEngine();
  await call(labeled, 'kap_project_import_data', {
    project: JSON.parse(JSON.stringify(reopened.getProject())),
  });
  assert.deepEqual(labeled.getProject().manufacturing, labelManufacturing);
  for (const invalid of [{ labelFontSizeMm: 1 }, { labelFontSizeMm: 9 }, { partLabels: 'true' }]) {
    const snapshot = labeled.state;
    await rejectsCode(
      call(labeled, 'kap_project_update', {
        projectId,
        changes: { manufacturing: { ...labelManufacturing, ...invalid } },
      }),
      'INVALID_ARGUMENT',
    );
    assert.deepEqual(labeled.state, snapshot);
  }
  const valid = await call(engine, 'kap_project_validate', { projectId });
  assert.ok(!valid.diagnostics.some((d: any) => d.code === 'LAYOUT_STALE'));
  const before = engine.state;
  await rejectsCode(
    call(engine, 'kap_project_update', {
      projectId,
      changes: { layout: { ...layout, placements: [{ ...layout.placements[0], partId: 'missing' }] } },
    }),
    'INVALID_REFERENCE',
  );
  assert.deepEqual(engine.state, before);
  await rejectsCode(
    call(engine, 'kap_project_update', {
      projectId,
      changes: { manufacturing: { ...manufacturing, kerf: 0.1 } },
    }),
    'INVALID_ARGUMENT',
  );
  await call(engine, 'kap_project_update', {
    projectId,
    changes: { manufacturing: { ...manufacturing, process: 'laser', kerf: 0.1 } },
  });
  const stale = await call(engine, 'kap_project_validate', { projectId });
  assert.ok(stale.diagnostics.some((d: any) => d.code === 'LAYOUT_STALE'));
  await call(engine, 'kap_part_delete', { projectId, partId: part.id });
  assert.deepEqual(engine.getProject().layout!.placements, []);
});

test('staged creation and whole-module movement execute through the advertised core entry', async () => {
  const { engine, projectId } = await setup();
  const stage = await call(engine, 'kap_edit_stage', {
    projectId,
    expectedRevision: engine.getProject().revision,
    label: '底座层',
    commands: [
      { name: 'kap_module_create', as: 'base', args: { name: '底座层' } },
      {
        name: 'kap_part_create',
        as: 'floor',
        args: {
          width: 40,
          height: 30,
          moduleId: { $ref: 'base' },
          rotation: [-90, 0, 0],
          position: [0, 1, 0],
        },
      },
    ],
  });
  assert.equal(stage.createdPartIds.length, 1);
  await call(engine, 'kap_module_transform', {
    projectId,
    moduleId: stage.idMap.base,
    translation: [10, 0, 0],
  });
  assert.equal(engine.getProject().parts[0].position[0], 10);
});

test('material library and picture layers execute through the same core entry', async () => {
  const { engine, projectId } = await setup();
  const part = await call(engine, 'kap_part_create', partArgs(projectId));
  const presets = await call(engine, 'kap_material_preset_list', {});
  assert.ok(presets.presets.length >= 20);
  await call(engine, 'kap_material_preset_apply', { projectId, presetId: 'oak', partIds: [part.id] });
  const asset = await call(engine, 'kap_asset_create', {
    projectId,
    name: 'layer.png',
    mime: 'image/png',
    dataUrl: png,
  });
  const layer = await call(engine, 'kap_texture_layer_add', {
    projectId,
    partId: part.id,
    assetId: asset.id,
    name: '招牌',
  });
  await call(engine, 'kap_texture_layer_update', {
    projectId,
    partId: part.id,
    layerId: layer.id,
    changes: { position: [10, 5], opacity: 0.5 },
  });
  const duplicate = await call(engine, 'kap_texture_layer_duplicate', {
    projectId,
    partId: part.id,
    layerId: layer.id,
  });
  await call(engine, 'kap_texture_layer_reorder', {
    projectId,
    partId: part.id,
    layerIds: [duplicate.id, layer.id],
  });
  const listed = await call(engine, 'kap_texture_layer_list', { projectId, partId: part.id });
  assert.deepEqual(
    listed.layers.map((item: any) => item.id),
    [duplicate.id, layer.id],
  );
  await call(engine, 'kap_texture_layer_delete', { projectId, partId: part.id, layerId: duplicate.id });
});

test('physical stock management executes through the same core entry', async () => {
  const { engine, projectId } = await setup();
  const part = await call(engine, 'kap_part_create', partArgs(projectId));
  const stock = await call(engine, 'kap_stock_create', {
    projectId,
    name: '3 mm 激光椴木',
    manufacturing: { process: 'laser', kerf: 0.15, materialThickness: 3 },
  });
  await call(engine, 'kap_stock_assign', { projectId, stockId: stock.id, partIds: [part.id] });
  const read = await call(engine, 'kap_stock_get', { projectId, stockId: stock.id });
  assert.equal(read.stock.partCount, 1);
  await call(engine, 'kap_stock_update', {
    projectId,
    stockId: stock.id,
    changes: { manufacturing: { materialThickness: 2.8 } },
  });
  assert.equal(engine.getProject().parts[0].thickness, 2.8);
  const listed = await call(engine, 'kap_stock_list', { projectId });
  assert.equal(listed.stocks.length, 2);
  assert.equal(listed.stocks[0].id, null);
  await call(engine, 'kap_stock_delete', { projectId, stockId: stock.id, replacementStockId: null });
  assert.equal(engine.getProject().parts[0].thickness, 2);
  assert.equal(engine.getProject().parts[0].stockId, null);
});

test('normal maps execute through the same core entry', async () => {
  const { engine, projectId } = await setup();
  const part = await call(engine, 'kap_part_create', partArgs(projectId));
  await call(engine, 'kap_part_normal_set', {
    projectId,
    partId: part.id,
    changes: { source: 'height', heightMm: 0.5, printEnabled: true },
  });
  const result = await call(engine, 'kap_part_normal_get', { projectId, partId: part.id });
  assert.equal(result.settings.source, 'height');
  assert.equal(result.settings.printEnabled, true);
});

test('nested folders are atomic, persist independently of production modules and support stage references', async () => {
  const { engine, projectId } = await setup();
  const run = (name: string, args: Record<string, unknown> = {}) =>
    call(engine, 'kap_' + name, { projectId, ...args });
  const a = (await run('part_create', { code: 'A' })).id;
  const b = (await run('part_create', { code: 'B' })).id;
  const module = (await run('module_create', { partIds: [a, b] })).id;
  const initial = engine.getProject(projectId);
  const stage = await run('edit_stage', {
    label: '整理墙体',
    expectedRevision: initial.revision,
    commands: [
      { name: 'kap_folder_create', as: 'house', args: { name: '小屋', partIds: [a] } },
      {
        name: 'kap_folder_create',
        as: 'wall',
        args: { name: '墙体', parentId: { $ref: 'house' }, partIds: [b] },
      },
    ],
  });
  const { house, wall } = stage.idMap;
  await run('folder_update', { folderId: wall, name: '侧墙' });
  assert.deepEqual(
    sceneQuery(engine, { projectId, folderId: house }).parts.map((p) => p.code),
    ['A', 'B'],
  );
  assert.deepEqual(engine.getProject(projectId).modules, initial.modules);
  assert.equal(engine.getProject(projectId).parts[1].moduleId, module);
  const before = engine.getProject(projectId);
  await assert.rejects(run('folder_move', { folderId: house, parentId: wall }), {
    code: 'INVALID_REFERENCE',
  });
  await assert.rejects(run('folder_move', { partIds: [a], parentId: 'expired' }), { code: 'NOT_FOUND' });
  await assert.rejects(run('folder_update', { folderId: wall, name: '过期', expectedRevision: 0 }), {
    code: 'REVISION_CONFLICT',
  });
  assert.deepEqual(engine.getProject(projectId), before);
  const reopened = await decodeProject(await zipProject(before), 'house.kaproj');
  assert.deepEqual(reopened.folders, before.folders);
  await run('folder_set_state', { folderId: house, visible: false });
  assert.ok(engine.getProject(projectId).parts.every((p) => !p.visible));
  await run('folder_set_state', { folderId: wall, locked: true });
  await assert.rejects(run('folder_set_state', { folderId: house, visible: true }), { code: 'LOCKED' });
  assert.ok(engine.getProject(projectId).parts.every((p) => !p.visible));
  await run('folder_set_state', { folderId: house, locked: false });
  await run('folder_move', { partIds: [a], parentId: wall });
  const copy = (await run('part_duplicate', { partId: a })).id;
  assert.ok((await run('folder_list')).folders[1].partIds.includes(copy));
  await run('part_delete', { partId: copy });
  await run('folder_delete', { folderId: house });
  assert.deepEqual((await run('folder_list')).folders, [
    { id: wall, name: '侧墙', parentId: null, partIds: [b, a] },
  ]);
  await run('history_undo');
  assert.equal((await run('folder_list')).folders[1].parentId, house);
  await run('history_redo');
  await run('folder_delete', { folderId: wall });
  assert.deepEqual((await run('folder_list')).rootPartIds, [a, b]);
  for (const folders of [
    [{ id: 'bad', name: 'A', parentId: 'bad', partIds: [] }],
    [{ id: 'bad', name: 'A', parentId: null, partIds: ['missing'] }],
    [
      { id: 'a', name: 'A', parentId: null, partIds: [a] },
      { id: 'b', name: 'B', parentId: null, partIds: [a] },
    ],
  ]) {
    await assert.rejects(run('project_import_data', { project: { ...initial, folders }, replace: true }), {
      code: 'INVALID_REFERENCE',
    });
  }
});

test('projection tools share the project revision and guard stale geometry', async () => {
  const engine = new EditorEngine();
  const project = projectionExample();
  const [a, b] = project.parts;
  const projectId = project.id;
  const pair = { projectId, partA: a.id, partB: b.id };
  await call(engine, 'kap_project_import_data', { project });
  assert.equal((await call(engine, 'kap_tab_detect', { projectId, partA: a.id })).features.length, 5);
  assert.equal((await call(engine, 'kap_projection_preview', pair)).cuttable, true);
  const applied = await call(engine, 'kap_projection_apply', { ...pair, expectedRevision: 0, connect: true });
  const args = { projectId, projectionId: applied.id };
  assert.equal((await call(engine, 'kap_projection_list', args)).count, 1);
  assert.equal((await call(engine, 'kap_projection_check', args)).items[0].fits, true);
  const updated = await call(engine, 'kap_projection_update', {
    ...args,
    expectedRevision: 1,
    clearance: 0.2,
  });
  await rejectsCode(
    call(engine, 'kap_projection_detach', { ...args, expectedRevision: 1 }),
    'REVISION_CONFLICT',
  );
  await call(engine, 'kap_projection_detach', { ...args, expectedRevision: updated.revision });
  assert.equal(engine.activeProject!.parts[1].holes.length, 5);
  assert.equal(engine.activeProject!.joints.length, 0);
});

test('stage transactions and standalone connector, settings and layout tools use the core entry', async () => {
  const { engine, projectId } = await setup();
  const first = {
    name: 'kap_part_create',
    args: { width: 40, height: 50, position: [0, 27, 0], thickness: 2 },
  };
  const second = {
    name: 'kap_part_create',
    args: { width: 120, height: 100, position: [0, 1, 0], rotation: [-90, 0, 0], thickness: 2 },
  };
  const request = { projectId, commands: [first, second] };
  const preview = await call(engine, 'kap_stage_preview', request);
  assert.equal(preview.committed, false);
  await call(engine, 'kap_batch', { ...request, requestId: 'make-parts' });
  assert.equal((await call(engine, 'kap_stage_status', { projectId, requestId: 'make-parts' })).found, true);
  const [a, b] = engine.activeProject!.parts;
  const args = { projectId, partA: a.id, partB: b.id, width: 10, depth: 2, edgeIndex: 0 };
  assert.equal((await call(engine, 'kap_connector_preview', args)).valid, true);
  const joint = await call(engine, 'kap_connector_create', args);
  assert.equal(joint.summary.check.jointId, engine.activeProject!.joints[0].id);
  await call(engine, 'kap_manufacturing_set', { projectId, changes: { fitClearance: 0.15 } });
  await call(engine, 'kap_physics_settings_set', { projectId, changes: { durationSec: 0.5 } });
  const { layout } = await call(engine, 'kap_layout_pack', { projectId });
  await call(engine, 'kap_layout_set', {
    projectId,
    placements: layout.placements,
    sheetCount: layout.sheetCount,
    sheetStockIds: layout.sheetStockIds,
  });
  assert.equal(engine.activeProject!.layout!.sourceRevision, engine.activeProject!.revision);
});

test('every advertised legacy core tool has been executed; mechanics has a separate real-engine complete inventory suite', () => {
  const mechanical = new Set([...MECHANICS_TOOLS, ...G2_TOOLS].map((t) => t.name));
  const missing = DOMAIN_TOOLS.filter((tool) => !mechanical.has(tool.name) && !used.has(tool.name)).map(
    (t) => t.name,
  );
  assert.deepEqual(missing, []);
});

test('independent front/back UV fields roundtrip and invalid back scale rolls back', async () => {
  const { engine, projectId } = await setup();
  const fields = {
    textureScale: [2, 3],
    textureRotation: 12,
    textureOffset: [0.25, -0.5],
    backTextureScale: [4, 5],
    backTextureOffset: [-0.75, 0.1],
    backTextureRotation: -30,
  };
  const created = await call(engine, 'kap_material_create', { projectId, name: '正背独立UV', ...fields });
  for (const [key, value] of Object.entries(fields)) {
    assert.deepEqual(created.material[key], value);
  }
  await call(engine, 'kap_material_update', {
    projectId,
    materialId: created.id,
    changes: { backTextureScale: [6, 7], backTextureOffset: [0.5, 0.6], backTextureRotation: 45 },
  });
  const current = engine.getProject();
  const material = current.materials.find((m) => m.id === created.id)!;
  assert.deepEqual(material.textureScale, [2, 3]);
  assert.deepEqual(material.textureOffset, [0.25, -0.5]);
  assert.equal(material.textureRotation, 12);
  assert.deepEqual(material.backTextureScale, [6, 7]);
  const other = new EditorEngine();
  await call(other, 'kap_project_import_data', { project: JSON.parse(JSON.stringify(current)) });
  assert.deepEqual(other.getProject().materials, current.materials);
  for (const changes of [
    { backTextureScale: [0, 1] },
    { backTextureScale: [1, -1] },
    { textureOffset: [Infinity, 0] },
    { backTextureRotation: NaN },
  ]) {
    await rejectsCode(
      call(engine, 'kap_material_update', { projectId, materialId: created.id, changes }),
      'INVALID_ARGUMENT',
    );
    assert.deepEqual(engine.getProject(), current);
  }
  assertValidProject(current);
  assert.equal(current.materials[0].textureOffset, undefined);
});

test('new workspace defaults to local; optional selection/transform controls preserve legacy world settings', async () => {
  const { engine, projectId } = await setup();
  assert.equal(engine.state.view.space, 'local');
  const revision = engine.getProject().revision;
  await call(engine, 'kap_view_set', { projectId, changes: { autoSelect: false, showTransform: false } });
  assert.equal(engine.state.view.autoSelect, false);
  assert.equal(engine.state.view.showTransform, false);
  assert.equal(engine.getProject().revision, revision);
  const restored = new EditorEngine(JSON.parse(JSON.stringify(engine.state)));
  assert.equal(restored.state.view.autoSelect, false);
  assert.equal(restored.state.view.showTransform, false);
  const legacy = engine.state;
  legacy.view.space = 'world';
  delete legacy.view.autoSelect;
  delete legacy.view.showTransform;
  const loaded = new EditorEngine(legacy);
  assert.equal(loaded.state.view.space, 'world');
  assert.equal(loaded.state.view.autoSelect, undefined);
  assert.equal(loaded.state.view.showTransform, undefined);
  await rejectsCode(
    call(engine, 'kap_view_set', { projectId, changes: { autoSelect: 'yes' } }),
    'INVALID_ARGUMENT',
  );
});
