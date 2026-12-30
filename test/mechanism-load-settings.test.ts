import test from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import { DEFAULT_PHYSICS, getPhysicsSettings, validatePhysicsSettings } from '../src/physics/types';
import { physicsSettingsSchema } from '../src/physics/schema';
import { groundPhysicsSourceDigest } from '../src/mechanics/ground-physics-coverage';
import { createProject } from '../src/core/defaults';
import { EditorEngine } from '../src/core/engine';

test('legacy projects default to one second; API updates preserve configurable duration and full-cycle choice', async () => {
  const legacy = {
    durationSec: 3,
    displacementThresholdMm: 5,
    dropThresholdMm: 5,
    rotationThresholdDeg: 15,
    groundYmm: 0,
    friction: 0.6,
    densityKgM3: 700,
  };
  const validate = new Ajv().compile(physicsSettingsSchema);
  assert.equal(validate(legacy), true);
  assert.equal(getPhysicsSettings({ physics: legacy }).mechanismDurationSec, 1);
  assert.equal(getPhysicsSettings({ physics: legacy }).mechanismLoadMode, 'duration');
  const engine = new EditorEngine();
  const created = await engine.execute('kap_project_create', { name: '可配置受载时长' });
  const id = (created as any).projectId ?? (created as any).id;
  await engine.execute('kap_project_update', {
    projectId: id,
    changes: { physics: { ...DEFAULT_PHYSICS, mechanismDurationSec: 120 } },
  });
  assert.equal(engine.getProject(id).physics?.mechanismDurationSec, 120);
  const source = await groundPhysicsSourceDigest(engine.getProject(id));
  await engine.execute('kap_project_update', {
    projectId: id,
    changes: { physics: { ...DEFAULT_PHYSICS, mechanismLoadMode: 'full-cycle', mechanismDurationSec: 120 } },
  });
  assert.equal(engine.getProject(id).physics?.mechanismLoadMode, 'full-cycle');
  assert.notEqual(await groundPhysicsSourceDigest(engine.getProject(id)), source);
  for (const duration of [0, -1, NaN, Infinity]) {
    assert.throws(() => validatePhysicsSettings({ ...DEFAULT_PHYSICS, mechanismDurationSec: duration }));
  }
  assert.equal(validate({ ...legacy, mechanismDurationSec: 120, mechanismLoadMode: 'duration' }), true);
  assert.equal(validate({ ...legacy, mechanismLoadMode: 'ignored' }), false);
  assert.equal(getPhysicsSettings(createProject('legacy')).mechanismDurationSec, 1);
});
