import { registry as extensionRegistry } from '../extensions/registry';
import type { EditorEngine } from '../core/engine';
import { EditorError, type Project } from '../core/types';
import { beginExportProgress } from './export-progress';

export type ManufacturingOperation = 'preflight' | 'export-production';
import { MANUFACTURING_JOB_TOOLS, type ManufacturingStartTool } from '../manufacturing/service-schema';
export {
  MANUFACTURING_JOB_TOOLS,
  MANUFACTURING_JOB_START_SCHEMAS,
  MANUFACTURING_BACKGROUND_PROPERTIES,
  MANUFACTURING_EXPORT_FILE_PROPERTIES,
  type ManufacturingStartTool,
} from '../manufacturing/service-schema';
export type ManufacturingJobStatus =
  'running' | 'cancelling' | 'writing' | 'completed' | 'failed' | 'cancelled';
export interface ManufacturingArguments {
  projectId: string;
  expectedRevision?: number;
  background?: boolean;
  includeTutorial?: boolean;
  requiredFormats?: string[];
  outputPath?: string;
  overwrite?: boolean;
}
export interface ManufacturingSourceResult {
  projectId: string;
  revision: number;
}
export interface ManufacturingWriteControl {
  /** Call immediately BEFORE the one irreversible writeOutput call. No retry is
   * implied. Once writing starts, cancellation cannot promise to undo a file. */
  beginWrite(): void;
}
export type ManufacturingRunner<Result extends ManufacturingSourceResult = ManufacturingSourceResult> = (
  project: Project,
  operation: ManufacturingOperation,
  args: Readonly<ManufacturingArguments>,
  signal: AbortSignal,
  onProgress: (message: string, ratio?: number) => void,
  control: ManufacturingWriteControl,
) => Promise<Result>;
export interface ManufacturingJobError {
  code: string;
  message: string;
  details?: unknown;
}
export interface ManufacturingJobState<Result extends ManufacturingSourceResult = ManufacturingSourceResult> {
  jobId: string;
  operation: ManufacturingOperation;
  projectId: string;
  sourceRevision: number;
  status: ManufacturingJobStatus;
  stale: boolean;
  progress?: number;
  message: string;
  elapsedMs: number;
  cancellable: boolean;
  cancelRequested: boolean;
  writeStarted: boolean;
  /** A completed check can still have valid:false. Completion is transport/work
   * completion, never a claim that the toy or exported files passed inspection. */
  result?: Result;
  error?: ManufacturingJobError;
}

const operations: Record<ManufacturingStartTool, ManufacturingOperation> = {
  kap_production_preflight: 'preflight',
  kap_export_production: 'export-production',
};
const title = (operation: ManufacturingOperation) =>
  operation === 'preflight' ? '生产前检查' : '导出生产资源包';
type Activity = ReturnType<typeof beginExportProgress>;
type Job<Result extends ManufacturingSourceResult> = {
  jobId: string;
  operation: ManufacturingOperation;
  projectId: string;
  revision: number;
  status: ManufacturingJobStatus;
  progress?: number;
  message: string;
  startedAt: number;
  endedAt?: number;
  endSequence?: number;
  controller?: AbortController;
  task?: Activity;
  work?: Promise<void>;
  cancelRequested: boolean;
  writeStarted: boolean;
  result?: Result;
  error?: ManufacturingJobError;
};
const startNames = new Set<string>(Object.keys(operations));
const controlNames = new Set(MANUFACTURING_JOB_TOOLS.map((tool) => tool.name));
const clone = <T>(value: T): T => structuredClone(value);
const terminal = (status: ManufacturingJobStatus) =>
  status === 'completed' || status === 'failed' || status === 'cancelled';
function normalizeError(error: unknown): ManufacturingJobError {
  const candidate = error as { code?: unknown; message?: unknown; details?: unknown } | null;
  const value: ManufacturingJobError = {
    code: typeof candidate?.code === 'string' ? candidate.code : 'MANUFACTURING_JOB_FAILED',
    message: typeof candidate?.message === 'string' ? candidate.message : String(error),
  };
  if (candidate?.details !== undefined) {
    try {
      value.details = clone(candidate.details);
    } catch {
      /* Keep the actual failure even if external diagnostic data is not cloneable. */
    }
  }
  return value;
}
function validateArguments(name: string, input: Record<string, unknown>): void {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new EditorError('INVALID_ARGUMENT', '任务参数必须是对象');
  }
  const allowed = new Set([
    'projectId',
    'expectedRevision',
    ...(startNames.has(name)
      ? [
          'background',
          ...(name === 'kap_export_production'
            ? ['includeTutorial', 'outputPath', 'overwrite', 'requiredFormats']
            : []),
        ]
      : ['jobId', ...(name.endsWith('_status') ? ['includeResult'] : [])]),
  ]);
  if (Object.keys(input).some((key) => !allowed.has(key))) {
    throw new EditorError('INVALID_ARGUMENT', '任务参数包含未声明字段');
  }
  if (typeof input.projectId !== 'string' || !input.projectId.trim()) {
    throw new EditorError('INVALID_ARGUMENT', '必须指定真实projectId');
  }
  if (
    input.expectedRevision !== undefined &&
    (!Number.isSafeInteger(input.expectedRevision) || (input.expectedRevision as number) < 0)
  ) {
    throw new EditorError('INVALID_ARGUMENT', 'expectedRevision必须是非负安全整数');
  }
  for (const key of ['background', 'includeTutorial', 'overwrite', 'includeResult']) {
    if (input[key] !== undefined && typeof input[key] !== 'boolean') {
      throw new EditorError('INVALID_ARGUMENT', key + '必须是布尔值');
    }
  }
  for (const key of ['jobId', 'outputPath']) {
    if (input[key] !== undefined && (typeof input[key] !== 'string' || !(input[key] as string).trim())) {
      throw new EditorError('INVALID_ARGUMENT', key + '必须是非空文本');
    }
  }
}

/** Transport/lifecycle only. The injected runner must perform the real source
 * inspection/export/write; this class never invents a production pass. It has
 * no ordinary-command queue, so callers can route status/cancel immediately. */
export function createManufacturingJobService<Result extends ManufacturingSourceResult>(
  engine: Pick<EditorEngine, 'getProject' | 'hasProject' | 'getProjectRevision'>,
  runner: ManufacturingRunner<Result>,
  hooks: { progress?: (message: string, ratio?: number) => void } = {},
) {
  const jobs = new Map<string, Job<Result>>();
  let disposed = false;
  let endSequence = 0;
  const state = (job: Job<Result>, includeResult = false): ManufacturingJobState<Result> => ({
    jobId: job.jobId,
    operation: job.operation,
    projectId: job.projectId,
    sourceRevision: job.revision,
    status: job.status,
    stale: !engine.hasProject(job.projectId) || engine.getProjectRevision(job.projectId) !== job.revision,
    ...(job.progress !== undefined ? { progress: job.progress } : {}),
    message: job.message,
    elapsedMs: Math.max(0, (job.endedAt ?? performance.now()) - job.startedAt),
    cancellable: job.status === 'running' && !job.cancelRequested && !job.writeStarted,
    cancelRequested: job.cancelRequested,
    writeStarted: job.writeStarted,
    ...(job.error ? { error: clone(job.error) } : {}),
    ...(includeResult && job.status === 'completed' && job.result ? { result: clone(job.result) } : {}),
  });
  const trim = () => {
    const ended = [...jobs.values()]
      .filter((job) => job.endedAt !== undefined)
      .sort((a, b) => a.endSequence! - b.endSequence!);
    for (const old of ended.slice(0, Math.max(0, ended.length - 12))) {
      jobs.delete(old.jobId);
    }
  };
  const find = (name: string, args: Record<string, unknown>) => {
    const operation = name.startsWith('kap_production_preflight_') ? 'preflight' : 'export-production';
    const job = args.jobId
      ? jobs.get(args.jobId as string)
      : [...jobs.values()]
          .reverse()
          .find((job) => job.projectId === args.projectId && job.operation === operation);
    if (!job || job.projectId !== args.projectId || job.operation !== operation) {
      throw new EditorError('NOT_FOUND', '该工程没有对应类型的生产任务');
    }
    if (args.expectedRevision !== undefined && args.expectedRevision !== job.revision) {
      throw new EditorError('REVISION_CONFLICT', '指定版本与任务源快照不一致', {
        expectedRevision: args.expectedRevision,
        sourceRevision: job.revision,
      });
    }
    return job;
  };
  const cancel = (job: Job<Result>) => {
    if (terminal(job.status) || job.writeStarted || job.cancelRequested) {
      return;
    }
    job.cancelRequested = true;
    job.status = 'cancelling';
    job.message = '正在取消' + title(job.operation) + '，等待计算退出…';
    job.task?.disableCancel();
    job.task?.update(job.message, job.progress);
    job.controller?.abort();
  };
  async function execute(
    name: string,
    input: Record<string, unknown> = {},
  ): Promise<Result | ManufacturingJobState<Result>> {
    if (!startNames.has(name) && !controlNames.has(name)) {
      throw new EditorError('UNKNOWN_TOOL', name);
    }
    validateArguments(name, input);
    // Capture arguments before the first await; callers may reuse/mutate them.
    const args = clone(input);
    if (controlNames.has(name)) {
      const job = find(name, args);
      if (name.endsWith('_cancel')) {
        cancel(job);
      }
      return state(job, args.includeResult === true);
    }
    if (disposed) {
      throw new EditorError('MANUFACTURING_SERVICE_CLOSED', '生产任务服务已关闭');
    }
    const operation = operations[name as ManufacturingStartTool];
    if (!engine.hasProject(args.projectId as string)) {
      throw new EditorError('NOT_FOUND', '工程不存在');
    }
    const revision = engine.getProjectRevision(args.projectId as string);
    if (args.expectedRevision !== undefined && args.expectedRevision !== revision) {
      throw new EditorError('REVISION_CONFLICT', '工程版本已经改变，请重新读取后执行生产任务', {
        expectedRevision: args.expectedRevision,
        actualRevision: revision,
      });
    }
    if ([...jobs.values()].some((job) => job.operation === operation && job.endedAt === undefined)) {
      throw new EditorError('MANUFACTURING_JOB_BUSY', '同类生产任务尚未退出，请等待完成或取消后确认退出');
    }
    // Keep the complete detached source, including actual print assets. Neither
    // activation changes nor later edits can substitute a different project.
    // Busy/revision failures above must not clone another large artwork package.
    const project = engine.getProject(args.projectId as string);
    const controller = new AbortController();
    const job: Job<Result> = {
      jobId: crypto.randomUUID(),
      operation,
      projectId: project.id,
      revision: project.revision,
      status: 'running',
      progress: 0,
      message: '准备' + title(operation) + '…',
      startedAt: performance.now(),
      controller,
      cancelRequested: false,
      writeStarted: false,
    };
    // Reserve the slot before notifying progress subscribers, which may reenter.
    jobs.set(job.jobId, job);
    extensionRegistry.leases++;
    const task = beginExportProgress(project, title(operation), {
      cancellable: true,
      initialMessage: job.message,
      cancelLabel: '取消任务',
      cancelMessage: '正在取消' + title(operation) + '…',
    });
    job.task = task;
    const sharedCancel = () => cancel(job);
    task.signal.addEventListener('abort', sharedCancel, { once: true });
    if (task.signal.aborted) {
      cancel(job);
    }
    const onProgress = (message: string, ratio?: number) => {
      if (job.cancelRequested || terminal(job.status)) {
        return;
      }
      job.message = message;
      // 100% belongs to successfully settled work, including its one file write.
      job.progress =
        typeof ratio === 'number' && Number.isFinite(ratio) ? Math.max(0, Math.min(0.99, ratio)) : undefined;
      task.update(job.message, job.progress);
      try {
        hooks.progress?.(job.message, job.progress);
      } catch {
        /* A display observer cannot interrupt a file write. */
      }
    };
    const control: ManufacturingWriteControl = {
      beginWrite() {
        controller.signal.throwIfAborted();
        if (operation !== 'export-production') {
          throw new EditorError('MANUFACTURING_WRITE_NOT_ALLOWED', '生产预检不能写出文件');
        }
        if (job.writeStarted) {
          throw new EditorError(
            'MANUFACTURING_WRITE_ALREADY_STARTED',
            '任务只能启动一次文件写入，不允许重试写入',
          );
        }
        if (job.status !== 'running') {
          throw new EditorError('MANUFACTURING_JOB_NOT_RUNNING', '任务已结束，不能启动文件写入');
        }
        job.writeStarted = true;
        job.status = 'writing';
        task.disableCancel();
        onProgress('正在写入生产资源包，请稍候…', job.progress);
      },
    };
    job.work = (async () => {
      try {
        // A macrotask lets background callers receive the ID and lets cancel
        // run before any expensive geometry, image or filesystem operation.
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        controller.signal.throwIfAborted();
        const result = await runner(
          project,
          operation,
          args as unknown as ManufacturingArguments,
          controller.signal,
          onProgress,
          control,
        );
        controller.signal.throwIfAborted();
        if (!result || result.projectId !== job.projectId || result.revision !== job.revision) {
          throw new EditorError('MANUFACTURING_RESULT_SOURCE_MISMATCH', '生产结果与捕获的工程和源版本不一致');
        }
        if (operation === 'export-production' && !job.writeStarted) {
          throw new EditorError(
            'MANUFACTURING_WRITE_NOT_STARTED',
            '生产包任务尚未经过实际写出阶段，不能报告完成',
          );
        }
        job.result = clone(result);
        job.status = 'completed';
        job.progress = 1;
        job.message =
          operation === 'preflight'
            ? '生产检查已完成，请查看检查结果'
            : '生产资源包写出已返回，请查看保存结果';
        task.update(job.message, 1);
      } catch (error) {
        job.result = undefined;
        job.status = controller.signal.aborted ? 'cancelled' : 'failed';
        job.error = controller.signal.aborted
          ? { code: 'MANUFACTURING_JOB_CANCELLED', message: title(operation) + '已取消' }
          : normalizeError(error);
        job.message = job.error.message;
      } finally {
        extensionRegistry.leases--;
        job.endedAt = performance.now();
        job.endSequence = ++endSequence;
        task.signal.removeEventListener('abort', sharedCancel);
        task.finish();
        job.task = undefined;
        job.controller = undefined;
        trim();
      }
    })();
    if (args.background === true) {
      return state(job);
    }
    await job.work;
    if (job.status === 'completed') {
      return clone(job.result!);
    }
    throw new EditorError(job.error!.code, job.error!.message, clone(job.error!.details));
  }
  return {
    execute,
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      for (const job of jobs.values()) {
        cancel(job);
      }
    },
  };
}
