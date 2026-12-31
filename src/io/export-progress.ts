export interface ExportActivity {
  id: number;
  projectId: string;
  projectName: string;
  title: string;
  startedAt: number;
  message: string;
  ratio?: number;
  cancellable?: boolean;
  cancelling?: boolean;
  cancelLabel?: string;
}
const active = new Map<number, ExportActivity>();
const listeners = new Set<(jobs: ExportActivity[]) => void>();
const controllers = new Map<number, AbortController>();
const cancelMessages = new Map<number, string>();
let nextId = 0;
const snapshot = () => [...active.values()].map((job) => ({ ...job }));
const notify = () => {
  for (const listener of listeners) {
    try {
      listener(snapshot());
    } catch {
      /* Observers cannot interrupt file generation or saving. */
    }
  }
};
export function subscribeExportActivity(listener: (jobs: ExportActivity[]) => void) {
  listeners.add(listener);
  try {
    listener(snapshot());
  } catch {}
  return () => {
    listeners.delete(listener);
  };
}
/** A ratio describes the current named stage. Undefined means work without a measurable count. */
export function cancelExportProgress(id: number) {
  const job = active.get(id);
  const controller = controllers.get(id);
  if (!job?.cancellable || !controller || controller.signal.aborted) {
    return false;
  }
  controller.abort();
  job.cancelling = true;
  job.message = cancelMessages.get(id) || '正在取消任务…';
  notify();
  return true;
}
export function cancelExports(projectId?: string) {
  let count = 0;
  for (const job of active.values()) {
    if ((!projectId || job.projectId === projectId) && cancelExportProgress(job.id)) {
      count++;
    }
  }
  return count;
}
export function beginExportProgress(
  project: { id: string; name: string },
  title: string,
  options: {
    cancellable?: boolean;
    cancelMessage?: string;
    cancelLabel?: string;
    initialMessage?: string;
  } = {},
) {
  const id = ++nextId;
  const controller = new AbortController();
  controllers.set(id, controller);
  cancelMessages.set(id, options.cancelMessage || '正在取消视频导出…');
  active.set(id, {
    id,
    projectId: project.id,
    projectName: project.name,
    title,
    startedAt: performance.now(),
    message: options.initialMessage || '准备导出…',
    ...(options.cancellable ? { cancellable: true, cancelLabel: options.cancelLabel } : {}),
  });
  notify();
  return {
    signal: controller.signal,
    cancel: () => cancelExportProgress(id),
    disableCancel() {
      const job = active.get(id);
      if (job) {
        job.cancellable = false;
        notify();
      }
    },
    update(message: string, ratio?: number) {
      const job = active.get(id);
      if (!job) {
        return;
      }
      job.message = message;
      job.ratio =
        typeof ratio === 'number' && Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : undefined;
      notify();
    },
    finish() {
      controllers.delete(id);
      cancelMessages.delete(id);
      if (active.delete(id)) {
        notify();
      }
    },
  };
}
