import type { Project } from '../core/types';
import { assemblyError, type AssemblyReport } from './assembly-inspection';
export interface AssemblyActivity {
  projectId: string;
  name: string;
  startedAt: number;
  ratio: number;
  message: string;
}
const active = new Map<number, { activity: AssemblyActivity; cancel: () => void }>();
const listeners = new Set<(jobs: AssemblyActivity[]) => void>();
let counter = 0;
const notify = () => {
  for (const listener of listeners) {
    try {
      listener([...active.values()].map((job) => ({ ...job.activity })));
    } catch {}
  }
};
export function subscribeAssemblyActivity(listener: (jobs: AssemblyActivity[]) => void) {
  listeners.add(listener);
  notify();
  return () => {
    listeners.delete(listener);
  };
}
export function cancelAssemblyChecks() {
  for (const job of active.values()) {
    job.cancel();
  }
}
export async function checkAssembly(
  project: Project,
  progress: (message: string) => void = () => {},
): Promise<AssemblyReport> {
  // No textures are sent to the geometry worker.
  const input = structuredClone({ ...project, materials: [], assets: [], cameras: [], layout: undefined });
  if (typeof Worker === 'undefined') {
    try {
      const { inspectAssemblyWithMechanics } = await import('./assembly-inspection');
      return await inspectAssemblyWithMechanics(input, (_, message) => progress(message));
    } catch (error) {
      return assemblyError(project, error);
    }
  }
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./assembly.worker.ts', import.meta.url), { type: 'module' });
    } catch (error) {
      resolve(assemblyError(project, error));
      return;
    }
    const id = ++counter;
    const activity: AssemblyActivity = {
      projectId: project.id,
      name: project.name,
      startedAt: performance.now(),
      ratio: 0,
      message: '准备结构与装配检查…',
    };
    let done = false;
    const finish = (report: AssemblyReport) => {
      if (done) {
        return;
      }
      done = true;
      worker.terminate();
      active.delete(id);
      notify();
      resolve(report);
    };
    active.set(id, {
      activity,
      cancel: () =>
        finish(assemblyError(project, { code: 'ASSEMBLY_CANCELLED', message: '结构与装配检查已取消。' })),
    });
    notify();
    worker.onmessage = (e) => {
      if (e.data.type === 'result') {
        finish(e.data.result);
      } else if (e.data.type === 'progress') {
        activity.ratio = e.data.ratio;
        activity.message = e.data.message;
        notify();
        try {
          progress(e.data.message);
        } catch {}
      }
    };
    worker.onerror = (e) => {
      e.preventDefault();
      finish(
        assemblyError(project, {
          code: 'ASSEMBLY_WORKER_ERROR',
          message: e.message || '结构检查引擎载入失败',
        }),
      );
    };
    worker.onmessageerror = () =>
      finish(assemblyError(project, { code: 'ASSEMBLY_WORKER_ERROR', message: '结构检查结果无法读取' }));
    try {
      worker.postMessage(input);
    } catch (error) {
      finish(assemblyError(project, error));
    }
  });
}
