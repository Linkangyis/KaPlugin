import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorEngine } from '../src/core/engine';
import {
  createMechanismCheckService,
  MECHANISM_CHECK_TOOLS,
  type MechanismCheckRunner,
} from '../src/mechanics/check-tools';
import { subscribeExportActivity } from '../src/io/export-progress';

async function fixture() {
  const engine = new EditorEngine();
  const created = await engine.execute('kap_project_create', { name: '任务生命周期' });
  const projectId = created.id;
  const record = await engine.execute('kap_mechanism_create', {
    projectId,
    name: '明确草稿',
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
  return { engine, projectId, mechanismId: record.id };
}
test('后台机构检查返回紧凑回执、可取消、不堵控制通道且从不把取消当通过', async () => {
  const f = await fixture();
  const source = JSON.stringify(f.engine.state);
  let scope: any;
  const runner: MechanismCheckRunner = async (p, id, signal, onProgress) => {
    scope = p;
    onProgress(0.2, '真实板件核验');
    return new Promise((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(new Error('worker stopped')), { once: true }),
    );
  };
  const progress: any[] = [];
  const off = subscribeExportActivity((jobs) => progress.push(jobs));
  const jobs = createMechanismCheckService(f.engine, () => {}, runner);
  try {
    const started = await jobs.execute('kap_mechanism_check', { ...f, background: true });
    assert.equal(started.status, 'running');
    assert.equal(started.report, undefined);
    await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(scope.assets, []);
    const status = await jobs.execute('kap_mechanism_check_status', {
      projectId: f.projectId,
      jobId: started.jobId,
    });
    assert.equal(status.progress, 0.2);
    assert.equal(status.report, undefined);
    await assert.rejects(
      () => jobs.execute('kap_mechanism_check', { projectId: f.projectId, mechanismId: f.mechanismId }),
      { code: 'MECHANISM_CHECK_BUSY' },
    );
    const cancelled = await jobs.execute('kap_mechanism_check_cancel', {
      projectId: f.projectId,
      jobId: started.jobId,
    });
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.result, undefined);
    assert.ok(cancelled.error);
    assert.equal(cancelled.error.code, 'MECHANISM_CHECK_CANCELLED');
    assert.equal(progress.at(-1).length, 0);
    assert.equal(JSON.stringify(f.engine.state), source);
    await assert.rejects(
      () => jobs.execute('kap_mechanism_check_status', { projectId: 'other', jobId: started.jobId }),
      { code: 'NOT_FOUND' },
    );
  } finally {
    jobs.dispose();
    off();
  }
});
test('检查报告保持源版本，后续编辑标为stale，失败/未完成报告不误写成passed', async () => {
  const f = await fixture();
  const jobs = createMechanismCheckService(
    f.engine,
    () => {},
    async (p, mechanismId) => ({
      projectId: p.id,
      revision: p.revision,
      mechanismId,
      status: 'incomplete',
      diagnostics: [{ severity: 'error', code: 'INCOMPLETE', message: '范围未完成' }],
      evidence: [],
      elapsedMs: 1,
      scope: 'actual board construction only',
    }),
  );
  try {
    const before = f.engine.getProjectRevision(f.projectId);
    const result = await jobs.execute('kap_mechanism_check', {
      projectId: f.projectId,
      mechanismId: f.mechanismId,
      background: false,
      expectedRevision: before,
    });
    assert.equal(result.status, 'completed');
    assert.ok(result.result);
    assert.ok(result.report);
    assert.equal(result.result.status, 'incomplete');
    assert.equal(result.report.status, 'incomplete');
    assert.equal(result.stale, false);
    assert.equal(f.engine.getProjectRevision(f.projectId), before);
    await f.engine.execute('kap_project_update', { projectId: f.projectId, changes: { name: '新版本' } });
    const stale = await jobs.execute('kap_mechanism_check_status', {
      projectId: f.projectId,
      jobId: result.jobId,
      includeReport: true,
    });
    assert.equal(stale.stale, true);
    assert.equal(stale.sourceRevision, before);
    assert.ok(stale.report);
    assert.equal(stale.report.revision, before);
    await assert.rejects(
      () =>
        jobs.execute('kap_mechanism_check', {
          projectId: f.projectId,
          mechanismId: f.mechanismId,
          expectedRevision: before,
        }),
      { code: 'REVISION_CONFLICT' },
    );
    assert.equal(MECHANISM_CHECK_TOOLS.length, 3);
  } finally {
    jobs.dispose();
  }
});
