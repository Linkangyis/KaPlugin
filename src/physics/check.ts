import type { PhysicsSettings, Project } from '../core/types';
import {
  makePhysicsInput,
  physicsError,
  validatePhysicsSettings,
  type PhysicsInput,
  type PhysicsReport,
  type PhysicsProgress,
} from './types';
import { logDiagnostic } from '../diagnostics/client-log';
export interface PhysicsCheckOptions {
  settings?: Partial<PhysicsSettings>;
  onProgress?: (progress: PhysicsProgress) => void;
  signal?: AbortSignal;
}
export interface PhysicsActivity {
  id: number;
  projectId: string;
  projectName: string;
  startedAt: number;
  progress: PhysicsProgress;
}
const cache = new Map<string, PhysicsReport>();
const active = new Map<number, { activity: PhysicsActivity; cancel: () => void }>();
const listeners = new Set<(jobs: PhysicsActivity[]) => void>();
let nextId = 0;
let idleWorker: Worker | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
const notify = () => {
  for (const listener of listeners) {
    try {
      listener([...active.values()].map((v) => ({ ...v.activity, progress: { ...v.activity.progress } })));
    } catch {
      /* UI observers cannot interrupt an engine operation. */
    }
  }
};
export function subscribePhysicsActivity(listener: (jobs: PhysicsActivity[]) => void) {
  listeners.add(listener);
  notify();
  return () => {
    listeners.delete(listener);
  };
}
/** Immediate UI cancellation, deliberately outside the serialized domain command queue. */
export function cancelPhysicsChecks(projectId?: string) {
  let count = 0;
  for (const job of active.values()) {
    if (!projectId || job.activity.projectId === projectId) {
      job.cancel();
      count++;
    }
  }
  return count;
}
export function clearPhysicsCache() {
  cache.clear();
  if (idleTimer) {
    clearTimeout(idleTimer);
  }
  idleWorker?.terminate();
  idleWorker = undefined;
}
function remember(key: string, report: PhysicsReport) {
  if (report.status === 'error') {
    return;
  }
  cache.delete(key);
  cache.set(key, structuredClone(report));
  while (cache.size > 4 || [...cache.keys()].reduce((n, k) => n + k.length, 0) > 4_000_000) {
    cache.delete(cache.keys().next().value!);
  }
}
function takeWorker() {
  if (idleTimer) {
    clearTimeout(idleTimer);
  }
  const worker = idleWorker;
  idleWorker = undefined;
  return worker || new Worker(new URL('./physics.worker.ts', import.meta.url), { type: 'module' });
}
function releaseWorker(worker: Worker) {
  idleWorker?.terminate();
  if (idleTimer) {
    clearTimeout(idleTimer);
  }
  worker.onmessage = null;
  worker.onerror = null;
  worker.onmessageerror = null;
  idleWorker = worker;
  idleTimer = setTimeout(() => {
    worker.terminate();
    if (idleWorker === worker) {
      idleWorker = undefined;
    }
  }, 30000);
}

async function runWorker(
  input: PhysicsInput,
  signal: AbortSignal,
  progress: (p: PhysicsProgress) => void,
): Promise<PhysicsReport> {
  if (typeof Worker === 'undefined') {
    try {
      const { simulateGravity } = await import('./simulate');
      return await simulateGravity(input, (p) => {
        if (signal.aborted) {
          throw Object.assign(new Error('物理检查已取消'), { code: 'PHYSICS_CANCELLED' });
        }
        progress(p);
      });
    } catch (error) {
      return physicsError(input, error);
    }
  }
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = takeWorker();
    } catch (error) {
      resolve(physicsError(input, error));
      return;
    }
    let done = false;
    const cancel = () =>
      finish(
        physicsError(input, { code: 'PHYSICS_CANCELLED', message: '物理检查已取消，计算资源已释放' }),
        false,
      );
    function finish(result: PhysicsReport, reuse = true) {
      if (done) {
        return;
      }
      done = true;
      signal.removeEventListener('abort', cancel);
      if (reuse && result.status !== 'error') {
        releaseWorker(worker);
      } else {
        worker.terminate();
      }
      resolve(result);
    }
    signal.addEventListener('abort', cancel, { once: true });
    worker.onmessage = (event) => {
      if (event.data.type === 'progress') {
        progress(event.data.progress);
      } else if (event.data.type === 'result') {
        finish(event.data.result);
      }
    };
    worker.onerror = (event) => {
      event.preventDefault();
      finish(
        physicsError(input, { code: 'PHYSICS_WORKER_ERROR', message: event.message || '物理引擎载入失败' }),
        false,
      );
    };
    worker.onmessageerror = () =>
      finish(
        physicsError(input, { code: 'PHYSICS_WORKER_ERROR', message: '物理引擎返回的数据无法读取' }),
        false,
      );
    if (signal.aborted) {
      cancel();
      return;
    }
    try {
      worker.postMessage(input);
    } catch (error) {
      finish(physicsError(input, error), false);
    }
  });
}
export async function checkPhysics(
  project: Project,
  options: PhysicsCheckOptions = {},
): Promise<PhysicsReport> {
  const input = structuredClone(makePhysicsInput(project, options.settings));
  if (options.signal?.aborted) {
    return physicsError(input, { code: 'PHYSICS_CANCELLED', message: '物理检查已取消' });
  }
  try {
    validatePhysicsSettings(input.settings);
  } catch (error) {
    return physicsError(input, error);
  }
  // Geometry, poses, connections, membership and settings form the key. Artwork and layout edits do not require re-simulation.
  const key = JSON.stringify({ ...input, revision: 0 });
  const cached = cache.get(key);
  if (cached) {
    cache.delete(key);
    cache.set(key, cached);
    const report = structuredClone(cached);
    report.revision = input.revision;
    report.cache = { hit: true, sourceRevision: cached.revision };
    try {
      options.onProgress?.({
        phase: 'simulating',
        ratio: 1,
        message: '物理结构和参数未改变，复用完整检查结果',
      });
    } catch {}
    return report;
  }
  const controller = new AbortController();
  const id = ++nextId;
  const forwardAbort = () => controller.abort();
  options.signal?.addEventListener('abort', forwardAbort, { once: true });
  const activity: PhysicsActivity = {
    id,
    projectId: input.projectId,
    projectName: project.name,
    startedAt: performance.now(),
    progress: { phase: 'initializing', ratio: 0, message: '正在初始化本机物理引擎…' },
  };
  active.set(id, { activity, cancel: forwardAbort });
  notify();
  const progress = (p: PhysicsProgress) => {
    activity.progress = p;
    notify();
    try {
      options.onProgress?.(p);
    } catch {
      /* Progress callbacks cannot invalidate a complete check. */
    }
  };
  try {
    const report = await runWorker(input, controller.signal, progress);
    report.cache = { hit: false, sourceRevision: input.revision };
    if (report.status === 'error') {
      logDiagnostic({
        level: report.error?.code === 'PHYSICS_CANCELLED' ? 'info' : 'error',
        category: 'physics',
        event: 'check-incomplete',
        message: report.diagnostics[0]?.message,
        context: {
          projectId: input.projectId,
          revision: input.revision,
          partCount: input.parts.length,
          durationMs: report.elapsedMs,
          errorCode: report.error?.code,
          phase: report.error?.context?.phase,
          stack: report.error?.stack,
          success: false,
        },
      });
      if (report.error?.cleanupMessage) {
        logDiagnostic({
          level: 'warn',
          category: 'physics',
          event: 'cleanup-failed',
          message: report.error.cleanupMessage,
          context: { projectId: input.projectId, reasonCode: report.error.code },
        });
      }
    }
    remember(key, report);
    return structuredClone(report);
  } finally {
    active.delete(id);
    options.signal?.removeEventListener('abort', forwardAbort);
    notify();
  }
}
