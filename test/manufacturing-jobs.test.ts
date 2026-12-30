import test from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import { EditorEngine } from '../src/core/engine';
import { EditorError, type Project } from '../src/core/types';
import {
  cancelExportProgress,
  subscribeExportActivity,
  type ExportActivity,
} from '../src/io/export-progress';
import {
  createManufacturingJobService,
  MANUFACTURING_JOB_TOOLS,
  MANUFACTURING_JOB_START_SCHEMAS,
  type ManufacturingArguments,
  type ManufacturingJobState,
  type ManufacturingRunner,
  type ManufacturingSourceResult,
  type ManufacturingWriteControl,
} from '../src/io/manufacturing-jobs';

// These are transport, snapshot and file-commit-boundary tests with injected
// runners. No test below certifies geometry, printing, physics or a real toy.
type Result = ManufacturingSourceResult & { valid?: boolean; filename?: string; proof?: string };
type Service = ReturnType<typeof createManufacturingJobService<Result>>;
const deferred = <T>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
};
const turn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const result = (p: Project, extra: Partial<Result> = {}): Result => ({
  projectId: p.id,
  revision: p.revision,
  proof: 'injected transport result; not production evidence',
  ...extra,
});
async function fixture() {
  const engine = new EditorEngine();
  const a = await engine.execute('kap_project_create', { name: '捕获的实际工程' });
  const part = await engine.execute('kap_part_create', {
    projectId: a.id,
    shape: 'rectangle',
    name: '真实板件',
    width: 20,
    height: 10,
  });
  await engine.execute('kap_asset_create', {
    projectId: a.id,
    name: '真实印刷资源',
    mime: 'image/png',
    dataUrl:
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR5kAAAAASUVORK5CYII=',
  });
  const b = await engine.execute('kap_project_create', { name: '切换后的工程' });
  return {
    engine,
    projectId: a.id as string,
    otherProjectId: b.id as string,
    partId: part.id as string,
    revision: engine.getProjectRevision(a.id),
  };
}
const state = async (service: Service, name: string, args: Record<string, unknown>) =>
  (await service.execute(name, args)) as ManufacturingJobState<Result>;
async function settled(
  service: Service,
  projectId: string,
  jobId: string,
  operation: 'preflight' | 'export-production' = 'preflight',
) {
  const name = operation === 'preflight' ? 'kap_production_preflight_status' : 'kap_export_production_status';
  for (let i = 0; i < 50; i++) {
    const snapshot = await state(service, name, { projectId, jobId, includeResult: true });
    if (['completed', 'failed', 'cancelled'].includes(snapshot.status)) {
      return snapshot;
    }
    await turn();
  }
  throw new Error('Injected manufacturing transport did not settle');
}

test('background captures the complete source and arguments before return, tracks stale without substituting the active model, and exposes output only after settlement', async () => {
  const f = await fixture();
  const entered = deferred<void>();
  const finish = deferred<Result>();
  let captured!: Project;
  let request!: Readonly<ManufacturingArguments>;
  let calls = 0;
  const runner: ManufacturingRunner<Result> = async (p, operation, args, _signal, progress) => {
    calls++;
    assert.equal(operation, 'preflight');
    captured = p;
    request = args;
    progress('检查捕获板件', 0.4);
    entered.resolve();
    return finish.promise;
  };
  const service = createManufacturingJobService(f.engine, runner);
  try {
    const source = JSON.stringify(f.engine.getProject(f.projectId));
    const args = { projectId: f.projectId, expectedRevision: f.revision, background: true };
    const pending = service.execute('kap_production_preflight', args);
    args.projectId = f.otherProjectId;
    args.expectedRevision = 0;
    const started = (await pending) as ManufacturingJobState<Result>;
    assert.equal(started.status, 'running');
    assert.equal(started.result, undefined);
    assert.equal(started.projectId, f.projectId);
    assert.equal(calls, 0);
    await f.engine.execute('kap_project_update', {
      projectId: f.projectId,
      changes: { name: '计算中修改源版本' },
    });
    await entered.promise;
    assert.equal(JSON.stringify(captured), source);
    assert.equal(captured.assets.length, 1);
    assert.equal(captured.parts[0].id, f.partId);
    assert.equal(request.projectId, f.projectId);
    assert.equal(request.expectedRevision, f.revision);
    const running = await state(service, 'kap_production_preflight_status', {
      projectId: f.projectId,
      jobId: started.jobId,
      includeResult: true,
      expectedRevision: f.revision,
    });
    assert.equal(running.stale, true);
    assert.equal(running.progress, 0.4);
    assert.equal(running.result, undefined);
    assert.equal(running.sourceRevision, f.revision);
    finish.resolve(result(captured, { valid: false }));
    const complete = await settled(service, f.projectId, started.jobId);
    assert.equal(complete.status, 'completed');
    assert.equal(complete.result!.valid, false);
    assert.equal(complete.progress, 1);
    assert.equal(complete.stale, true);
    assert.equal(calls, 1);
    const compact = await state(service, 'kap_production_preflight_status', {
      projectId: f.projectId,
      jobId: started.jobId,
    });
    assert.equal(compact.result, undefined);
    complete.result!.valid = true;
    assert.equal(
      (
        await state(service, 'kap_production_preflight_status', {
          projectId: f.projectId,
          jobId: started.jobId,
          includeResult: true,
        })
      ).result!.valid,
      false,
    );
    await turn();
    assert.equal(
      (
        await state(service, 'kap_production_preflight_status', {
          projectId: f.projectId,
          jobId: started.jobId,
        })
      ).elapsedMs,
      complete.elapsedMs,
    );
    await f.engine.execute('kap_project_close', { projectId: f.projectId });
    assert.equal(
      (
        await state(service, 'kap_production_preflight_status', {
          projectId: f.projectId,
          jobId: started.jobId,
        })
      ).stale,
      true,
    );
  } finally {
    finish.resolve(result(captured ?? f.engine.getProject(f.otherProjectId)));
    service.dispose();
  }
});

test('project, operation, job ID and expected source revision guards apply to all status/cancel calls, with no active-project fallback', async () => {
  const f = await fixture();
  const entered = deferred<void>();
  const finish = deferred<Result>();
  let captured!: Project;
  let signal!: AbortSignal;
  let reads = 0;
  const source = {
    getProject(id?: string) {
      reads++;
      return f.engine.getProject(id);
    },
    hasProject: (id: string) => f.engine.hasProject(id),
    getProjectRevision: (id?: string) => f.engine.getProjectRevision(id),
  };
  const service = createManufacturingJobService(source, async (p, _op, _args, s) => {
    captured = p;
    signal = s;
    entered.resolve();
    return finish.promise;
  });
  try {
    await assert.rejects(
      () =>
        service.execute('kap_production_preflight', {
          projectId: f.projectId,
          expectedRevision: f.revision - 1,
          background: true,
        }),
      { code: 'REVISION_CONFLICT' },
    );
    assert.equal(reads, 0);
    const start = await state(service, 'kap_production_preflight', {
      projectId: f.projectId,
      background: true,
    });
    await entered.promise;
    assert.equal(reads, 1);
    for (const name of ['kap_production_preflight_status', 'kap_production_preflight_cancel']) {
      await assert.rejects(() => service.execute(name, { projectId: f.otherProjectId, jobId: start.jobId }), {
        code: 'NOT_FOUND',
      });
      await assert.rejects(() => service.execute(name, { projectId: f.projectId, jobId: 'missing' }), {
        code: 'NOT_FOUND',
      });
      await assert.rejects(
        () =>
          service.execute(name, {
            projectId: f.projectId,
            jobId: start.jobId,
            expectedRevision: f.revision + 1,
          }),
        { code: 'REVISION_CONFLICT' },
      );
    }
    for (const name of ['kap_export_production_status', 'kap_export_production_cancel']) {
      await assert.rejects(() => service.execute(name, { projectId: f.projectId, jobId: start.jobId }), {
        code: 'NOT_FOUND',
      });
    }
    await assert.rejects(
      () => service.execute('kap_production_preflight', { projectId: f.otherProjectId, background: true }),
      { code: 'MANUFACTURING_JOB_BUSY' },
    );
    assert.equal(reads, 1, 'a busy request must not clone another artwork package');
    assert.equal(signal.aborted, false);
    assert.equal(
      (await state(service, 'kap_production_preflight_status', { projectId: f.projectId })).jobId,
      start.jobId,
    );
    finish.resolve(result(captured));
    await settled(service, f.projectId, start.jobId);
  } finally {
    finish.resolve(result(captured ?? f.engine.getProject(f.projectId)));
    service.dispose();
  }
});

test('cancel responds immediately while an uncooperative runner is still alive, retains the busy slot, and discards late successful output', async () => {
  const f = await fixture();
  const entered = deferred<void>();
  const finish = deferred<Result>();
  let captured!: Project;
  let signal!: AbortSignal;
  let progress!: (message: string, ratio?: number) => void;
  let calls = 0;
  const service = createManufacturingJobService(f.engine, async (p, _op, _args, s, onProgress) => {
    calls++;
    captured = p;
    signal = s;
    progress = onProgress;
    onProgress('未完成计算', 0.6);
    entered.resolve();
    return finish.promise;
  });
  try {
    const start = await state(service, 'kap_production_preflight', {
      projectId: f.projectId,
      background: true,
    });
    await entered.promise;
    const cancelled = await state(service, 'kap_production_preflight_cancel', {
      projectId: f.projectId,
      jobId: start.jobId,
    });
    assert.equal(cancelled.status, 'cancelling');
    assert.equal(cancelled.cancelRequested, true);
    assert.equal(cancelled.cancellable, false);
    assert.equal(cancelled.result, undefined);
    assert.equal(signal.aborted, true);
    await assert.rejects(
      () => service.execute('kap_production_preflight', { projectId: f.projectId, background: true }),
      { code: 'MANUFACTURING_JOB_BUSY' },
    );
    progress('不能覆盖取消状态', 1);
    const still = await state(service, 'kap_production_preflight_status', {
      projectId: f.projectId,
      jobId: start.jobId,
    });
    assert.equal(still.progress, 0.6);
    assert.equal(still.status, 'cancelling');
    finish.resolve(result(captured, { valid: true }));
    const done = await settled(service, f.projectId, start.jobId);
    assert.equal(done.status, 'cancelled');
    assert.equal(done.result, undefined);
    assert.equal(done.error!.code, 'MANUFACTURING_JOB_CANCELLED');
    assert.equal(done.progress, 0.6);
    assert.equal(calls, 1);
    const again = await service.execute('kap_production_preflight', { projectId: f.projectId });
    assert.equal('valid' in again && again.valid, true);
    assert.equal(calls, 2);
  } finally {
    finish.resolve(result(captured ?? f.engine.getProject(f.projectId)));
    service.dispose();
  }
});

test('shared export progress cancellation, immediate pre-start cancellation and disposal all reach cancellation without manufacturing output', async () => {
  const f = await fixture();
  let entered = deferred<void>();
  let calls = 0;
  let activities: ExportActivity[] = [];
  let signal: AbortSignal | undefined;
  const off = subscribeExportActivity((jobs) => {
    activities = jobs.filter((job) => job.projectId === f.projectId);
  });
  const service = createManufacturingJobService<Result>(f.engine, async (_p, _op, _args, s, progress) => {
    calls++;
    signal = s;
    progress('共享取消组件', 0.25);
    entered.resolve();
    return new Promise<Result>((_resolve, reject) =>
      s.addEventListener('abort', () => reject(new Error('runner acknowledged abort')), { once: true }),
    );
  });
  try {
    const first = await state(service, 'kap_production_preflight', {
      projectId: f.projectId,
      background: true,
    });
    await state(service, 'kap_production_preflight_cancel', { projectId: f.projectId, jobId: first.jobId });
    assert.equal((await settled(service, f.projectId, first.jobId)).status, 'cancelled');
    assert.equal(calls, 0);
    const second = await state(service, 'kap_production_preflight', {
      projectId: f.projectId,
      background: true,
    });
    await entered.promise;
    assert.equal(activities.length, 1);
    assert.equal(cancelExportProgress(activities[0].id), true);
    assert.equal(signal!.aborted, true);
    assert.equal((await settled(service, f.projectId, second.jobId)).status, 'cancelled');
    assert.equal(activities.length, 0);
    entered = deferred<void>();
    const third = await state(service, 'kap_production_preflight', {
      projectId: f.projectId,
      background: true,
    });
    await entered.promise;
    service.dispose();
    assert.equal(signal!.aborted, true);
    assert.equal((await settled(service, f.projectId, third.jobId)).status, 'cancelled');
    assert.equal(activities.length, 0);
    await assert.rejects(
      () => service.execute('kap_production_preflight', { projectId: f.projectId, background: true }),
      { code: 'MANUFACTURING_SERVICE_CLOSED' },
    );
  } finally {
    service.dispose();
    off();
  }
});

test('write barrier protects the one actual output attempt and remains truthful when cancellation or disposal occurs during the irreversible write', async () => {
  const f = await fixture();
  const entered = deferred<void>();
  const allowWrite = deferred<void>();
  const writing = deferred<void>();
  const ack = deferred<void>();
  let signal!: AbortSignal;
  let request!: Readonly<ManufacturingArguments>;
  let writes = 0;
  let activities: ExportActivity[] = [];
  const off = subscribeExportActivity((jobs) => {
    activities = jobs.filter((job) => job.projectId === f.projectId);
  });
  const service = createManufacturingJobService(
    f.engine,
    async (p, operation, args, s, progress, control) => {
      assert.equal(operation, 'export-production');
      request = args;
      signal = s;
      progress('生成生产资源包', 1);
      entered.resolve();
      await allowWrite.promise;
      control.beginWrite();
      writes++;
      writing.resolve();
      await ack.promise;
      return result(p, { filename: 'captured-production.zip' });
    },
    {
      progress() {
        throw new Error('a UI observer must not interrupt output');
      },
    },
  );
  try {
    const args = {
      projectId: f.projectId,
      background: true,
      outputPath: 'D:\\out\\captured.zip',
      overwrite: false,
      includeTutorial: false,
    };
    const pending = service.execute('kap_export_production', args);
    args.outputPath = 'D:\\out\\wrong.zip';
    args.overwrite = true;
    const start = (await pending) as ManufacturingJobState<Result>;
    await entered.promise;
    assert.equal(request.outputPath, 'D:\\out\\captured.zip');
    assert.equal(request.overwrite, false);
    assert.equal(request.includeTutorial, false);
    const calculating = await state(service, 'kap_export_production_status', {
      projectId: f.projectId,
      jobId: start.jobId,
      includeResult: true,
    });
    assert.equal(calculating.progress, 0.99);
    assert.equal(calculating.result, undefined);
    allowWrite.resolve();
    await writing.promise;
    const ongoing = await state(service, 'kap_export_production_cancel', {
      projectId: f.projectId,
      jobId: start.jobId,
    });
    assert.equal(ongoing.status, 'writing');
    assert.equal(ongoing.writeStarted, true);
    assert.equal(ongoing.cancellable, false);
    assert.equal(ongoing.cancelRequested, false);
    assert.equal(signal.aborted, false);
    assert.equal(ongoing.result, undefined);
    assert.equal(cancelExportProgress(activities[0].id), false);
    await assert.rejects(
      () => service.execute('kap_export_production', { projectId: f.otherProjectId, background: true }),
      { code: 'MANUFACTURING_JOB_BUSY' },
    );
    service.dispose();
    assert.equal(signal.aborted, false, 'a begun write cannot be described as undone by disposal');
    ack.resolve();
    const done = await settled(service, f.projectId, start.jobId, 'export-production');
    assert.equal(done.status, 'completed');
    assert.equal(done.result!.filename, 'captured-production.zip');
    assert.equal(writes, 1);
    assert.equal(activities.length, 0);
  } finally {
    allowWrite.resolve();
    ack.resolve();
    service.dispose();
    off();
  }
});

test('an export cancelled before its write barrier cannot write later, even when its generation runner ignores cancellation until the barrier', async () => {
  const f = await fixture();
  const entered = deferred<void>();
  const allowWrite = deferred<void>();
  let writes = 0;
  const service = createManufacturingJobService(
    f.engine,
    async (p, _operation, _args, _signal, _progress, control) => {
      entered.resolve();
      await allowWrite.promise;
      control.beginWrite();
      writes++;
      return result(p, { filename: 'must-not-be-written.zip' });
    },
  );
  try {
    const started = await state(service, 'kap_export_production', {
      projectId: f.projectId,
      background: true,
    });
    await entered.promise;
    const cancelled = await state(service, 'kap_export_production_cancel', {
      projectId: f.projectId,
      jobId: started.jobId,
    });
    assert.equal(cancelled.status, 'cancelling');
    assert.equal(cancelled.writeStarted, false);
    await assert.rejects(
      () => service.execute('kap_export_production', { projectId: f.projectId, background: true }),
      { code: 'MANUFACTURING_JOB_BUSY' },
    );
    allowWrite.resolve();
    const done = await settled(service, f.projectId, started.jobId, 'export-production');
    assert.equal(done.status, 'cancelled');
    assert.equal(done.writeStarted, false);
    assert.equal(done.result, undefined);
    assert.equal(writes, 0);
  } finally {
    allowWrite.resolve();
    service.dispose();
  }
});

test('failed writes are never retried or reported complete; wrong-source output and export without a write barrier are rejected', async () => {
  const f = await fixture();
  for (const scenario of [
    'write-failure',
    'wrong-source',
    'missing-write',
    'repeat-write',
    'preflight-write',
  ] as const) {
    let calls = 0;
    let writes = 0;
    const service = createManufacturingJobService(
      f.engine,
      async (p, _op, _args, _signal, _progress, control) => {
        calls++;
        if (scenario === 'wrong-source') {
          return { ...result(p), revision: p.revision + 1 };
        }
        if (scenario === 'missing-write') {
          return result(p);
        }
        control.beginWrite();
        writes++;
        if (scenario === 'repeat-write') {
          control.beginWrite();
        }
        throw new EditorError('HOST_CONNECTION_LOST', '写入结果尚未确认，请检查目标文件', { attempts: 1 });
      },
    );
    const operation =
      scenario === 'preflight-write' || scenario === 'wrong-source' ? 'preflight' : 'export-production';
    const startName = operation === 'preflight' ? 'kap_production_preflight' : 'kap_export_production';
    try {
      const start = await state(service, startName, { projectId: f.projectId, background: true });
      const done = await settled(service, f.projectId, start.jobId, operation);
      assert.equal(done.status, 'failed');
      assert.equal(done.result, undefined);
      assert.notEqual(done.progress, 1);
      assert.equal(calls, 1);
      assert.ok(writes <= 1);
      assert.equal(
        done.error!.code,
        scenario === 'wrong-source'
          ? 'MANUFACTURING_RESULT_SOURCE_MISMATCH'
          : scenario === 'missing-write'
            ? 'MANUFACTURING_WRITE_NOT_STARTED'
            : scenario === 'repeat-write'
              ? 'MANUFACTURING_WRITE_ALREADY_STARTED'
              : scenario === 'preflight-write'
                ? 'MANUFACTURING_WRITE_NOT_ALLOWED'
                : 'HOST_CONNECTION_LOST',
      );
      if (scenario === 'write-failure') {
        assert.equal(done.writeStarted, true);
        assert.deepEqual(done.error!.details, { attempts: 1 });
      }
    } finally {
      service.dispose();
    }
  }
});

test('foreground preserves original result/error behavior and retention keeps at most twelve finished jobs without evicting an active operation', async () => {
  const f = await fixture();
  const hold = deferred<void>();
  const entered = deferred<void>();
  let control: ManufacturingWriteControl | undefined;
  const service = createManufacturingJobService(
    f.engine,
    async (p, operation, _args, _signal, _progress, c) => {
      if (operation === 'export-production') {
        control = c;
        entered.resolve();
        await hold.promise;
        c.beginWrite();
        return result(p, { filename: 'one.zip' });
      }
      return result(p, { valid: false });
    },
  );
  try {
    const exporting = await state(service, 'kap_export_production', {
      projectId: f.projectId,
      background: true,
    });
    await entered.promise;
    assert.ok(control);
    const ids: string[] = [];
    for (let i = 0; i < 14; i++) {
      const report = await service.execute('kap_production_preflight', { projectId: f.projectId });
      assert.equal('jobId' in report, false);
      assert.equal('valid' in report && report.valid, false);
      ids.push((await state(service, 'kap_production_preflight_status', { projectId: f.projectId })).jobId);
    }
    for (const jobId of ids.slice(0, 2)) {
      await assert.rejects(
        () => service.execute('kap_production_preflight_status', { projectId: f.projectId, jobId }),
        { code: 'NOT_FOUND' },
      );
    }
    for (const jobId of ids.slice(2)) {
      assert.equal(
        (await state(service, 'kap_production_preflight_status', { projectId: f.projectId, jobId })).status,
        'completed',
      );
    }
    assert.equal(
      (
        await state(service, 'kap_export_production_status', {
          projectId: f.projectId,
          jobId: exporting.jobId,
        })
      ).status,
      'running',
    );
    hold.resolve();
    await settled(service, f.projectId, exporting.jobId, 'export-production');
    await assert.rejects(
      () => service.execute('kap_production_preflight_status', { projectId: f.projectId, jobId: ids[2] }),
      { code: 'NOT_FOUND' },
    );
  } finally {
    hold.resolve();
    service.dispose();
  }
  const broken = createManufacturingJobService<Result>(f.engine, async () => {
    throw new EditorError('PRODUCTION_PREFLIGHT_FAILED', '真实检查拒绝生产', { valid: false });
  });
  try {
    await assert.rejects(() => broken.execute('kap_production_preflight', { projectId: f.projectId }), {
      code: 'PRODUCTION_PREFLIGHT_FAILED',
      details: { valid: false },
    });
    const failed = await state(broken, 'kap_production_preflight_status', {
      projectId: f.projectId,
      includeResult: true,
    });
    assert.equal(failed.status, 'failed');
    assert.equal(failed.result, undefined);
  } finally {
    broken.dispose();
  }
});

test('declared schemas match the two starts and four implemented controls; no undocumented operation or mutable argument fields are accepted', async () => {
  const f = await fixture();
  const ajv = new Ajv({ strict: false });
  const service = createManufacturingJobService(f.engine, async (p) => result(p));
  try {
    assert.deepEqual(
      MANUFACTURING_JOB_TOOLS.map((tool) => tool.name),
      [
        'kap_production_preflight_status',
        'kap_production_preflight_cancel',
        'kap_export_production_status',
        'kap_export_production_cancel',
      ],
    );
    for (const tool of MANUFACTURING_JOB_TOOLS) {
      const validate = ajv.compile(tool.inputSchema);
      assert.equal(
        validate({
          projectId: f.projectId,
          jobId: 'known-source-job',
          expectedRevision: f.revision,
          ...(tool.name.endsWith('_status') ? { includeResult: true } : {}),
        }),
        true,
      );
      assert.equal(validate({ projectId: f.projectId, outputPath: 'invalid-on-control' }), false);
    }
    for (const [name, schema] of Object.entries(MANUFACTURING_JOB_START_SCHEMAS)) {
      const validate = ajv.compile(schema);
      assert.equal(
        validate({
          projectId: f.projectId,
          expectedRevision: f.revision,
          background: true,
          ...(name === 'kap_export_production'
            ? { outputPath: 'D:\\parts.zip', overwrite: false, includeTutorial: true }
            : {}),
        }),
        true,
      );
      assert.equal(validate({ projectId: f.projectId, background: 'true' }), false);
      assert.equal(validate({ projectId: f.projectId, hiddenCylinder: true }), false);
    }
    await assert.rejects(() => service.execute('run-arbitrary-operation', { projectId: f.projectId }), {
      code: 'UNKNOWN_TOOL',
    });
    for (const args of [
      { projectId: f.projectId, background: 'true' },
      { projectId: f.projectId, expectedRevision: -1 },
      { projectId: f.projectId, includeTutorial: true },
      { projectId: f.projectId, hiddenCylinder: true },
      { projectId: '' },
    ]) {
      await assert.rejects(() => service.execute('kap_production_preflight', args), {
        code: 'INVALID_ARGUMENT',
      });
    }
    await assert.rejects(
      () => service.execute('kap_export_production', { projectId: f.projectId, outputPath: '' }),
      { code: 'INVALID_ARGUMENT' },
    );
  } finally {
    service.dispose();
  }
});
