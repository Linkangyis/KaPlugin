import test from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import { EditorEngine } from '../src/core/engine';
import {
  createMechanismPhysicsService,
  MECHANISM_PHYSICS_TOOLS,
  type MechanismPhysicsRunner,
  type PublicMechanismPhysicsReport,
} from '../src/mechanics/physics-tools';
import { subscribeExportActivity } from '../src/io/export-progress';

async function fixture() {
  const engine = new EditorEngine();
  const p = await engine.execute('kap_project_create', { name: '受载任务' });
  const m = await engine.execute('kap_mechanism_create', {
    projectId: p.id,
    name: '明确未完成的实际机构',
    bodyIds: [],
    shaftIds: [],
    gearIds: [],
    meshIds: [],
    motionJointIds: [],
    driveIds: [],
    sliderCrankIds: [],
    generatedModuleIds: [],
    frameBodyIds: [],
  });
  return { engine, projectId: p.id, mechanismId: m.id };
}
const incomplete = (p: any, id: string): PublicMechanismPhysicsReport => ({
  projectId: p.id,
  revision: p.revision,
  mechanismId: id,
  status: 'incomplete',
  model: 'ideal-supported-board-mechanism-boundary-contact',
  sourcePartIds: [],
  supportedFramePartIds: [],
  unsupportedBodyIds: ['not-frozen'],
  directions: [],
  preparation: null,
  elapsedMs: 1,
  reason: '未验证自由度，不能冻结',
  freeWorldFrameSupport: 'not-validated',
  materialStrength: 'not-validated',
  scope: 'limited actual contact scope',
});
test('all three declared loaded job operations execute, share cancel progress and never change the real snapshot', async () => {
  const f = await fixture();
  const before = JSON.stringify(f.engine.state);
  let snapshot: any;
  let request: any;
  const events: any[] = [];
  const off = subscribeExportActivity((jobs) => events.push(jobs));
  const runner: MechanismPhysicsRunner = async (p, id, args, signal, progress) => {
    snapshot = p;
    request = args;
    progress(0.3, '实际材料受载计算');
    return new Promise((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(new Error('terminated')), { once: true }),
    );
  };
  const service = createMechanismPhysicsService(f.engine, () => {}, runner);
  try {
    const started = await service.execute('kap_mechanism_physics_check', {
      projectId: f.projectId,
      mechanismId: f.mechanismId,
      durationSec: 120,
      minimumInputTurns: 10,
      direction: 'both',
    });
    assert.equal(started.status, 'running');
    assert.equal(started.mode, 'supported-frame');
    assert.equal(started.report, undefined);
    await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(snapshot.assets, []);
    assert.equal(request.durationSec, 120);
    assert.equal(request.minimumInputTurns, 10);
    const state = await service.execute('kap_mechanism_physics_status', {
      projectId: f.projectId,
      jobId: started.jobId,
    });
    assert.equal(state.progress, 0.3);
    assert.equal(state.report, undefined);
    await assert.rejects(
      () =>
        service.execute('kap_mechanism_physics_check', {
          projectId: f.projectId,
          mechanismId: f.mechanismId,
        }),
      { code: 'MECHANISM_PHYSICS_BUSY' },
    );
    const cancelled = await service.execute('kap_mechanism_physics_cancel', {
      projectId: f.projectId,
      jobId: started.jobId,
    });
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.result, undefined);
    assert.equal(cancelled.error!.code, 'MECHANISM_PHYSICS_CANCELLED');
    assert.equal(events.at(-1).length, 0);
    assert.equal(JSON.stringify(f.engine.state), before);
  } finally {
    service.dispose();
    off();
  }
});
test('actual report source and complete coverage are guarded; incomplete and stale reports cannot claim production or whole-world pass', async () => {
  const f = await fixture();
  const service = createMechanismPhysicsService(
    f.engine,
    () => {},
    async (p, id) => incomplete(p, id),
  );
  try {
    const result = await service.execute('kap_mechanism_physics_check', {
      projectId: f.projectId,
      mechanismId: f.mechanismId,
      background: false,
    });
    assert.equal(result.status, 'completed');
    assert.equal(result.result!.status, 'incomplete');
    assert.equal(result.result!.freeWorldFrameSupport, 'not-validated');
    assert.ok(result.report);
    await f.engine.execute('kap_project_update', { projectId: f.projectId, changes: { name: '下一个版本' } });
    const stale = await service.execute('kap_mechanism_physics_status', {
      projectId: f.projectId,
      jobId: result.jobId,
      includeReport: true,
    });
    assert.equal(stale.stale, true);
    await assert.rejects(
      () =>
        service.execute('kap_mechanism_physics_check', {
          projectId: f.projectId,
          mechanismId: f.mechanismId,
          expectedRevision: 0,
        }),
      { code: 'REVISION_CONFLICT' },
    );
  } finally {
    service.dispose();
  }
  for (const kind of ['source', 'coverage']) {
    const bad = createMechanismPhysicsService(
      f.engine,
      () => {},
      async (p, id) => ({
        ...incomplete(p, id),
        ...(kind === 'source' ? { projectId: 'wrong' } : { status: 'passed' as const }),
      }),
    );
    try {
      const result = await bad.execute('kap_mechanism_physics_check', {
        projectId: f.projectId,
        mechanismId: f.mechanismId,
        background: false,
      });
      assert.equal(result.status, 'failed');
      assert.equal(
        result.error!.code,
        kind === 'source' ? 'MECHANISM_PHYSICS_SOURCE_MISMATCH' : 'MECHANISM_PHYSICS_COVERAGE_MISSING',
      );
    } finally {
      bad.dispose();
    }
  }
  const ajv = new Ajv({ strict: false });
  for (const tool of MECHANISM_PHYSICS_TOOLS) {
    const validate = ajv.compile(tool.inputSchema);
    assert.equal(
      validate({
        projectId: f.projectId,
        ...(tool.name.endsWith('_check') ? { mechanismId: f.mechanismId, durationSec: 120 } : {}),
      }),
      true,
    );
    assert.equal(validate({ projectId: f.projectId, hiddenCylinder: true }), false);
  }
  assert.equal(MECHANISM_PHYSICS_TOOLS.length, 3);
});
