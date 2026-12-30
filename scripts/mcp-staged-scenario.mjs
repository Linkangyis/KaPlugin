import assert from 'node:assert/strict';
import path from 'node:path';

/** Real MCP calls and visible editor evidence: no full-scene import and no reveal animation. */
export async function verifyStagedEditing({ call, page, check, runDir }) {
  const created = await call('kap_project_create', { name: '逐层搭建 MCP 验收' });
  const projectId = created.projectId;
  let revision = created.revision;
  const stages = [];
  const submit = async (label, commands, count) => {
    const result = await call('kap_edit_stage', { projectId, expectedRevision: revision, label, commands });
    revision = result.revision;
    assert.equal(result.presentation.status, 'presented');
    assert.equal(result.presentation.partCount, count);
    const visible = await page.evaluate(
      (id) => ({
        count: window.kapEditor.engine.getProject(id).parts.length,
        renderedCount: Number(document.querySelector('#viewport').dataset.renderedPartCount),
        renderedRevision: Number(document.querySelector('#viewport').dataset.renderedRevision),
        projectId: document.querySelector('#viewport').dataset.renderedProjectId,
      }),
      projectId,
    );
    assert.equal(visible.count, count);
    assert.equal(visible.renderedCount, count);
    assert.equal(visible.renderedRevision, revision);
    assert.equal(visible.projectId, projectId);
    const file = path.join(runDir, `staged-${stages.length + 1}.png`);
    await page.screenshot({ path: file });
    stages.push({ label, revision, count, screenshot: file });
    return result;
  };
  const base = await submit(
    '01 底座层',
    [
      { name: 'kap_module_create', as: 'baseModule', args: { name: '底座层' } },
      {
        name: 'kap_part_create',
        as: 'floor',
        args: {
          name: '底板',
          code: 'ST-P01',
          width: 80,
          height: 60,
          rotation: [-90, 0, 0],
          position: [0, 1, 0],
          moduleId: { $ref: 'baseModule' },
        },
      },
    ],
    1,
  );
  const originalMesh = await page.evaluate(
    (id) => window.kapEditor.viewport.assembly.parts.get(id).mesh.uuid,
    base.idMap.floor,
  );
  const walls = await submit(
    '02 墙体层',
    [
      { name: 'kap_module_create', as: 'walls', args: { name: '墙体层' } },
      {
        name: 'kap_part_create',
        as: 'back',
        args: {
          name: '后墙',
          code: 'ST-P02',
          width: 80,
          height: 50,
          position: [0, 27, -29],
          moduleId: { $ref: 'walls' },
        },
      },
      {
        name: 'kap_part_create',
        as: 'side',
        args: {
          name: '侧墙',
          code: 'ST-P03',
          width: 56,
          height: 50,
          position: [-39, 27, 0],
          rotation: [0, 90, 0],
          moduleId: { $ref: 'walls' },
        },
      },
    ],
    3,
  );
  assert.equal(
    await page.evaluate((id) => window.kapEditor.viewport.assembly.parts.get(id).mesh.uuid, base.idMap.floor),
    originalMesh,
    'adding another layer must retain the existing floor mesh',
  );
  const roof = await submit(
    '03 屋顶层',
    [
      { name: 'kap_module_create', as: 'roofModule', args: { name: '屋顶层' } },
      {
        name: 'kap_part_create',
        as: 'roof',
        args: {
          name: '屋顶',
          code: 'ST-P04',
          width: 84,
          height: 64,
          position: [0, 53, 0],
          rotation: [-90, 0, 0],
          moduleId: { $ref: 'roofModule' },
        },
      },
    ],
    4,
  );
  const query = await call('kap_scene_query', { projectId, codes: ['ST-P03'], limit: 1 });
  assert.equal(query.parts[0].id, walls.idMap.side);
  assert.equal(query.parts[0].outline, undefined);
  assert.equal(query.pagination.totalMatches, 1);
  const focused = await call('kap_view_focus', { projectId, moduleId: walls.idMap.walls });
  assert.equal(focused.presentation.status, 'presented');
  assert.equal(focused.partIds.length, 2);
  const before = (await call('kap_project_get', { projectId })).project;
  await call(
    'kap_edit_stage',
    {
      projectId,
      expectedRevision: revision,
      label: '失败层必须整体回滚',
      commands: [
        { name: 'kap_part_create', args: { width: 20, height: 20 } },
        { name: 'kap_part_create', args: { width: -1 } },
      ],
    },
    'INVALID_ARGUMENT',
  );
  assert.deepEqual((await call('kap_project_get', { projectId })).project, before);
  await call('kap_history_undo', { projectId });
  assert.equal((await call('kap_scene_query', { projectId })).counts.parts, 3);
  const redone = await call('kap_history_redo', { projectId });
  revision = redone.revision;
  assert.equal(
    (await call('kap_scene_query', { projectId, codes: ['ST-P04'] })).parts[0].id,
    roof.idMap.roof,
  );
  const moved = await call('kap_module_transform', {
    projectId,
    expectedRevision: revision,
    moduleId: walls.idMap.walls,
    translation: [10, 0, 0],
    rotation: [0, 90, 0],
  });
  assert.equal(moved.changedPartIds.length, 2);
  await call('kap_history_undo', { projectId });
  await call('kap_view_focus', { projectId });
  check(
    'AI builds visible base, walls and roof as separate real stages; aliases, compact lookup, focus, atomic rollback, undo and module transform work',
    { stages, retainedMesh: true },
  );
  await call('kap_project_close', { projectId });
}
