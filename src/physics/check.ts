import type { PhysicsSettings, Project } from '../core/types';
import {
  makePhysicsInput,
  physicsError,
  validatePhysicsSettings,
  type PhysicsInput,
  type PhysicsReport,
  type PhysicsProgress,
} from './types';
import { reassessMotion, type MotionHistory, type HistorySink } from './movement';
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
interface CachedRun {
  report: PhysicsReport;
  history?: MotionHistory;
}
const cache = new Map<string, CachedRun>();
const running = new Map<string, SharedCheck>();
interface SharedCheck {
  controller: AbortController;
  listeners: Set<(p: PhysicsProgress) => void>;
  result: Promise<CachedRun>;
}
function motionKey(input: PhysicsInput) {
  // Only these three comparisons are downstream of the physical trajectory.
  const settings = {
    ...input.settings,
    displacementThresholdMm: 0,
    dropThresholdMm: 0,
    rotationThresholdDeg: 0,
  };
  return JSON.stringify({ ...input, settings, revision: 0 });
}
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
function remember(key: string, report: PhysicsReport, history?: MotionHistory) {
  if (report.status === 'error') {
    return;
  }
  cache.delete(key);
  cache.set(key, { report: structuredClone(report), history });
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
  capture: HistorySink,
): Promise<PhysicsReport> {
  if (typeof Worker === 'undefined') {
    try {
      const { simulateGravity } = await import('./simulate');
      return await simulateGravity(
        input,
        (p) => {
          if (signal.aborted) {
            throw Object.assign(new Error('物理检查已取消'), { code: 'PHYSICS_CANCELLED' });
          }
          progress(p);
        },
        capture,
      );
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
        if (!done && event.data.history) {
          capture(event.data.history);
        }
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
// Join identical active checks. Each consumer owns its cancellation. The
// solver is terminated only when the last consumer has gone away.
async function shareCheck(
  input: PhysicsInput,
  key: string,
  signal: AbortSignal,
  progress: (p: PhysicsProgress) => void,
): Promise<CachedRun> {
  const cancelled = () => physicsError(input, { code: 'PHYSICS_CANCELLED', message: '物理检查已取消' });
  if (signal.aborted) {
    return { report: cancelled() };
  }
  let job = running.get(key);
  const shared = !!job;
  if (!job) {
    const controller = new AbortController();
    const listeners = new Set<(p: PhysicsProgress) => void>();
    let history: MotionHistory | undefined;
    const result = Promise.resolve()
      .then(async () => {
        const report = await runWorker(
          input,
          controller.signal,
          (p) => {
            for (const push of listeners) {
              push({ ...p });
            }
          },
          (h) => {
            history = h;
          },
        );
        return { report, history };
      })
      .finally(() => {
        if (running.get(key)?.controller === controller) {
          running.delete(key);
        }
      });
    job = { controller, listeners, result };
    running.set(key, job);
  }
  const current = job;
  current.listeners.add(progress);
  return new Promise<CachedRun>((resolve, reject) => {
    function release() {
      signal.removeEventListener('abort', abort);
      current.listeners.delete(progress);
    }
    function abort() {
      release();
      if (!current.listeners.size) {
        if (running.get(key) === current) {
          running.delete(key);
        }
        current.controller.abort();
      }
      resolve({ report: cancelled() });
    }
    signal.addEventListener('abort', abort, { once: true });
    current.result.then(
      ({ report, history }) => {
        release();
        if (!signal.aborted) {
          resolve({
            report: {
              ...report,
              revision: input.revision,
              cache: { hit: false, sourceRevision: report.revision, ...(shared ? { shared: true } : {}) },
            },
            history,
          });
        }
      },
      (error) => {
        release();
        reject(error);
      },
    );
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
  const key = motionKey(input);
  const cached = cache.get(key);
  if (cached) {
    const { settings: s } = cached.report;
    const same =
      s.displacementThresholdMm === input.settings.displacementThresholdMm &&
      s.dropThresholdMm === input.settings.dropThresholdMm &&
      s.rotationThresholdDeg === input.settings.rotationThresholdDeg;
    const report = same
      ? structuredClone(cached.report)
      : cached.history && reassessMotion(cached.report, cached.history, input.settings);
    if (report) {
      cache.delete(key);
      cache.set(key, cached);
      report.revision = input.revision;
      report.cache = {
        hit: same,
        sourceRevision: cached.report.revision,
        ...(!same ? { trajectoryReused: true } : {}),
      };
      try {
        options.onProgress?.({
          phase: 'simulating',
          ratio: 1,
          message: same ? '物理结构和参数未改变，复用完整检查结果' : '已按新阈值复核完整运动记录',
        });
      } catch {}
      if (options.signal?.aborted) {
        return physicsError(input, { code: 'PHYSICS_CANCELLED', message: '物理检查已取消' });
      }
      if (!same) {
        remember(key, report, cached.history);
      }
      return report;
    }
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
    const { displacementThresholdMm, dropThresholdMm, rotationThresholdDeg } = input.settings;
    const { report, history } = await shareCheck(
      input,
      key + JSON.stringify([displacementThresholdMm, dropThresholdMm, rotationThresholdDeg]),
      controller.signal,
      progress,
    );
    report.cache ??= { hit: false, sourceRevision: input.revision };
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
    remember(key, report, history);
    return structuredClone(report);
  } finally {
    active.delete(id);
    options.signal?.removeEventListener('abort', forwardAbort);
    notify();
  }
}
