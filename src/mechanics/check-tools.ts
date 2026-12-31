import type { Project } from '../core/types';
import { EditorError } from '../core/types';
import type { EditorEngine } from '../core/engine';
import type { MechanismConstructionReport } from './inspection-types';
import type { MechanismMotionInspection } from './motion-inspection';
import type { G2ProjectInspection } from './g2-inspection';
import { hasCompleteMechanismMaterialCertificate } from './unified-inspection';
import { beginExportProgress } from '../io/export-progress';

export { MECHANISM_CHECK_TOOLS } from './service-schema';
export type MechanismCheckReport = MechanismConstructionReport & {
  motion?: MechanismMotionInspection;
  g2?: G2ProjectInspection;
};
export type MechanismCheckRunner = (
  project: Project,
  mechanismId: string,
  signal: AbortSignal,
  onProgress: (ratio: number, message: string) => void,
  stage?: 'construction' | 'full-cycle',
) => Promise<MechanismCheckReport>;
export function runConstructionWorker(
  project: Project,
  mechanismId: string,
  signal: AbortSignal,
  onProgress: (ratio: number, message: string) => void,
  stage: 'construction' | 'full-cycle' = 'full-cycle',
): Promise<MechanismCheckReport> {
  if (signal.aborted) {
    return Promise.reject(new EditorError('MECHANISM_CHECK_CANCELLED', '机构检查已取消'));
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./mechanics.worker.ts', import.meta.url), { type: 'module' });
    let settled = false;
    const finish = (error: unknown, result?: MechanismCheckReport) => {
      if (settled) {
        return;
      }
      settled = true;
      signal.removeEventListener('abort', abort);
      worker.terminate();
      if (error) {
        reject(error);
      } else {
        resolve(result!);
      }
    };
    const abort = () => finish(new EditorError('MECHANISM_CHECK_CANCELLED', '机构检查已取消'));
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = (event) =>
      finish(new EditorError('MECHANISM_WORKER_FAILED', event.message || '机构检查Worker失败'));
    worker.onmessageerror = () => finish(new EditorError('MECHANISM_WORKER_FAILED', '机构检查结果无法读取'));
    worker.onmessage = (event) => {
      try {
        const item = event.data;
        if (item.type === 'progress') {
          onProgress(item.ratio, item.message);
        } else if (item.type === 'result') {
          finish(null, item.report);
        } else if (item.type === 'error') {
          finish(new EditorError(item.code || 'MECHANISM_CHECK_FAILED', item.message));
        }
      } catch (error) {
        finish(error);
      }
    };
    try {
      worker.postMessage({ project, mechanismId, stage });
    } catch (error) {
      finish(error);
    }
  });
}
type Job = {
  jobId: string;
  projectId: string;
  sourceRevision: number;
  mechanismId: string;
  stage: 'construction' | 'full-cycle';
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  progress: number;
  message: string;
  startedAt: number;
  endedAt?: number;
  report?: MechanismCheckReport;
  error?: { code: string; message: string };
  controller: AbortController;
  work?: Promise<unknown>;
};
export function createMechanismCheckService(
  engine: EditorEngine,
  progress: (message: string) => void = () => {},
  runner: MechanismCheckRunner = runConstructionWorker,
) {
  const jobs = new Map<string, Job>();
  const state = (job: Job, includeReport = false) => {
    const revision = engine.hasProject(job.projectId) ? engine.getProjectRevision(job.projectId) : null;
    return {
      jobId: job.jobId,
      projectId: job.projectId,
      sourceRevision: job.sourceRevision,
      mechanismId: job.mechanismId,
      stage: job.stage,
      status: job.status,
      progress: job.progress,
      message: job.message,
      elapsedMs: Math.max(0, (job.endedAt ?? performance.now()) - job.startedAt),
      stale: revision !== job.sourceRevision,
      ...(job.error ? { error: job.error } : {}),
      ...(job.report
        ? {
            result: {
              status: job.report.status,
              evidenceCount: job.report.evidence.length,
              diagnosticCount: job.report.diagnostics.length,
            },
            ...(includeReport ? { report: job.report } : {}),
          }
        : {}),
    };
  };
  const find = (args: Record<string, any>) => {
    const job = args.jobId
      ? jobs.get(args.jobId)
      : [...jobs.values()].reverse().find((j) => j.projectId === args.projectId);
    if (!job || job.projectId !== args.projectId) {
      throw new EditorError('NOT_FOUND', '没有对应的机构检查任务');
    }
    return job;
  };
  async function execute(name: string, args: Record<string, any>) {
    if (name === 'kap_mechanism_check_status') {
      return state(find(args), args.includeReport === true);
    }
    if (name === 'kap_mechanism_check_cancel') {
      const job = find(args);
      if (job.status === 'running') {
        job.controller.abort();
      }
      await job.work;
      return state(job, true);
    }
    if (name !== 'kap_mechanism_check') {
      throw new EditorError('UNKNOWN_TOOL', name);
    }
    const p = engine.getGeometryProject(args.projectId);
    if (args.expectedRevision !== undefined && args.expectedRevision !== p.revision) {
      throw new EditorError('REVISION_CONFLICT', '工程已改变，请重新读取后检查', {
        expectedRevision: args.expectedRevision,
        actualRevision: p.revision,
      });
    }
    if (!p.mechanics?.mechanisms.some((m) => m.id === args.mechanismId)) {
      throw new EditorError('NOT_FOUND', '机构不存在');
    }
    if ([...jobs.values()].some((j) => j.status === 'running')) {
      throw new EditorError('MECHANISM_CHECK_BUSY', '已有机构正在检查，请等待完成或取消');
    }
    const stage = args.stage ?? 'full-cycle';
    const controller = new AbortController();
    const task = beginExportProgress(p, stage === 'construction' ? '机构构造检查' : '机构完整周期检查', {
      cancellable: true,
      cancelMessage: '正在取消机构检查…',
      cancelLabel: '取消检查',
      initialMessage: '准备核验真实板件…',
    });
    const job: Job = {
      jobId: crypto.randomUUID(),
      projectId: p.id,
      sourceRevision: p.revision,
      mechanismId: args.mechanismId,
      stage,
      status: 'running',
      progress: 0,
      message: '准备核验真实板件…',
      startedAt: performance.now(),
      controller,
    };
    jobs.set(job.jobId, job);
    const abort = () => controller.abort();
    task.signal.addEventListener('abort', abort, { once: true });
    job.work = (async () => {
      try {
        await new Promise<void>((r) => setTimeout(r, 0));
        controller.signal.throwIfAborted();
        job.report = await runner(
          p,
          args.mechanismId,
          controller.signal,
          (ratio, message) => {
            if (controller.signal.aborted) {
              return;
            }
            job.progress = ratio;
            job.message = message;
            task.update(message, ratio);
            progress(message);
          },
          stage,
        );
        controller.signal.throwIfAborted();
        if (
          stage === 'full-cycle' &&
          job.report.status === 'passed' &&
          !hasCompleteMechanismMaterialCertificate(job.report)
        ) {
          job.report.status = 'incomplete';
          job.report.diagnostics.push({
            severity: 'error',
            code: 'MECHANISM_CYCLE_UNVERIFIED',
            message: '完整周期或实际有限行程材料证明未完成，不能视为通过。',
          });
        }
        job.status = 'completed';
        job.progress = 1;
        job.message =
          job.report.status === 'passed'
            ? stage === 'construction'
              ? '机构构造已通过；仍须完整周期及物理检查'
              : '构造及材料工作范围已通过；仍须受载物理与生产检查'
            : '机构需要修正或继续核验';
      } catch (e: any) {
        job.status = controller.signal.aborted ? 'cancelled' : 'failed';
        job.error = {
          code: controller.signal.aborted ? 'MECHANISM_CHECK_CANCELLED' : e.code || 'MECHANISM_CHECK_FAILED',
          message: controller.signal.aborted ? '机构检查已取消' : e.message || String(e),
        };
        job.message = job.error.message;
      } finally {
        job.endedAt = performance.now();
        task.signal.removeEventListener('abort', abort);
        task.finish();
        const finished = [...jobs.values()].filter((j) => j.endedAt !== undefined);
        for (const old of finished.slice(0, Math.max(0, finished.length - 12))) {
          jobs.delete(old.jobId);
        }
      }
    })();
    if (args.background === false) {
      await job.work;
      return state(job, true);
    }
    return state(job);
  }
  return {
    execute,
    dispose() {
      for (const job of jobs.values()) {
        if (job.status === 'running') {
          job.controller.abort();
        }
      }
    },
  };
}
