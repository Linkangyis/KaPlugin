import test from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import { EditorEngine } from '../src/core/engine';
import { getG2DesignPrototype } from '../src/io/g2-demo';
import { getDriveVelocityGainPerSec } from '../src/mechanics/model';
import { MECHANICS_TOOLS } from '../src/mechanics/tools-schema';
import { driveSchema } from '../src/mechanics/schema';
import { validateMechanics } from '../src/mechanics/validation';
import { readMechanicsCommand, mutateMechanicsCommand } from '../src/mechanics/commands';
import { g2CurrentSourceSignature } from '../src/mechanics/g2-runtime';
import { decodeProject, zipProject } from '../src/io/project';

test('optional positive finite drive response is available in actual MCP create/update schemas and legacy reads stay unchanged', async () => {
  const validate = new Ajv({ strict: true }).compile(driveSchema);
  const project = await getG2DesignPrototype('internal');
  const drive = project.mechanics!.drives[0];
  const before = JSON.stringify(project);
  assert.equal('velocityGainPerSec' in drive, false);
  assert.equal(getDriveVelocityGainPerSec(drive), 40);
  assert.equal(validate(drive), true);
  const read = await readMechanicsCommand(project, 'kap_drive_get', { driveId: drive.id });
  assert.equal('velocityGainPerSec' in read!.drive, false);
  assert.equal(JSON.stringify(project), before);
  assert.equal(JSON.stringify(await decodeProject(await zipProject(project), 'legacy.kaproj')), before);
  assert.equal(JSON.stringify(project), before);
  for (const value of [0.0001, 0.25, 40, 400, 400.5]) {
    assert.equal(validate({ ...drive, velocityGainPerSec: value }), true);
  }
  for (const value of [0, -1, NaN, Infinity, null, '400']) {
    assert.equal(validate({ ...drive, velocityGainPerSec: value }), false, String(value));
    assert.throws(() => getDriveVelocityGainPerSec({ velocityGainPerSec: value as number }), /有限正数/);
  }
  const create = MECHANICS_TOOLS.find((tool) => tool.name === 'kap_drive_create')!;
  const update = MECHANICS_TOOLS.find((tool) => tool.name === 'kap_drive_update')!;
  assert.ok((create.inputSchema as any).properties.velocityGainPerSec);
  assert.ok(!(create.inputSchema as any).required.includes('velocityGainPerSec'));
  assert.ok((update.inputSchema as any).properties.changes.properties.velocityGainPerSec);
  assert.match(create.description, /实际速度|不强制rpm/);
  assert.deepEqual(
    validateMechanics(project).filter((d) => d.severity === 'error'),
    [],
  );
});

test('drive response update/create/undo/save are real atomic commands, invalidate source identity and preserve board geometry', async () => {
  const project = await getG2DesignPrototype('internal');
  const engine = new EditorEngine();
  await engine.execute('kap_project_import_data', { project });
  const driveId = project.mechanics!.drives[0].id;
  const id = project.id;
  const mechanismId = project.mechanics!.mechanisms[0].id;
  const revision = engine.getProjectRevision(id);
  const geometry = JSON.stringify(project.parts);
  const signature = g2CurrentSourceSignature(project, mechanismId);
  await engine.execute('kap_drive_update', {
    projectId: id,
    expectedRevision: revision,
    driveId,
    changes: { velocityGainPerSec: 400 },
  });
  const changed = engine.getProject(id);
  assert.equal(changed.revision, revision + 1);
  assert.equal(changed.mechanics!.drives[0].velocityGainPerSec, 400);
  assert.equal(changed.mechanics!.drives[0].torqueLimitNmm, 2);
  assert.equal(JSON.stringify(changed.parts), geometry);
  assert.notEqual(g2CurrentSourceSignature(changed, mechanismId), signature);
  const read = await engine.execute('kap_drive_get', { projectId: id, driveId });
  assert.equal(read.drive.velocityGainPerSec, 400);
  assert.equal(
    (await decodeProject(await zipProject(changed), 'configured.kaproj')).mechanics!.drives[0]
      .velocityGainPerSec,
    400,
  );
  const preserved = JSON.stringify(engine.getProject(id));
  for (const value of [0, -1, NaN, Infinity, null]) {
    await assert.rejects(
      engine.execute('kap_drive_update', { projectId: id, driveId, changes: { velocityGainPerSec: value } }),
    );
  }
  assert.equal(JSON.stringify(engine.getProject(id)), preserved);
  await assert.rejects(
    engine.execute('kap_drive_update', {
      projectId: id,
      expectedRevision: revision,
      driveId,
      changes: { velocityGainPerSec: 100 },
    }),
    { code: 'REVISION_CONFLICT' },
  );
  assert.equal(JSON.stringify(engine.getProject(id)), preserved);
  await engine.execute('kap_history_undo', { projectId: id });
  assert.equal('velocityGainPerSec' in engine.getProject(id).mechanics!.drives[0], false);
  await engine.execute('kap_history_redo', { projectId: id });
  assert.equal(engine.getProject(id).mechanics!.drives[0].velocityGainPerSec, 400);
  const draft = await getG2DesignPrototype('internal');
  const oldDrive = draft.mechanics!.drives[0];
  draft.mechanics!.drives = [];
  draft.mechanics!.mechanisms[0].driveIds = [];
  await engine.execute('kap_project_import_data', { project: draft });
  const made = await engine.execute('kap_drive_create', {
    projectId: draft.id,
    shaftId: oldDrive.shaftId,
    jointId: oldDrive.jointId,
    angularVelocityRadPerSec: oldDrive.angularVelocityRadPerSec,
    torqueLimitNmm: 2,
    velocityGainPerSec: 0.25,
  });
  assert.equal(
    (await engine.execute('kap_drive_get', { projectId: draft.id, driveId: made.id })).drive
      .velocityGainPerSec,
    0.25,
  );
  const direct = engine.getProject(draft.id);
  const before = JSON.stringify(direct);
  await assert.rejects(
    mutateMechanicsCommand(direct, 'kap_drive_update', {
      driveId: made.id,
      changes: { velocityGainPerSec: NaN },
    }),
    { code: 'INVALID_DRIVE_RESPONSE' },
  );
  assert.equal(JSON.stringify(direct), before);
});
