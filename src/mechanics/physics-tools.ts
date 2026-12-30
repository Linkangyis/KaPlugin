import type { Project, ToolDefinition } from '../core/types';
import { EditorError } from '../core/types';
import { recordMechanismPhysicsExecutionError } from './physics-execution-error';
import type { EditorEngine } from '../core/engine';
import type { MechanismLoadedDynamicsOptions } from './planar-train-physics';
import { beginExportProgress } from '../io/export-progress';
import {
  groundPhysicalCoverageProblem,
  groundPhysicsSourceDigest,
  hasCompleteGroundPhysicsInterval,
  type MechanismPhysicsEnvelope,
} from './ground-physics-coverage';
export { publicMechanismPhysicsReport } from './physics-report';
export type { PublicMechanismPhysicsReport } from './physics-report';

const id = { type: 'string', minLength: 1 };
const positive = { type: 'number', exclusiveMinimum: 0 };
const define = (
  name: string,
  description: string,
  properties: Record<string, unknown> = {},
  required: string[] = [],
): ToolDefinition => ({
  name,
  description,
  inputSchema: {
    type: 'object',
    properties: { projectId: id, expectedRevision: { type: 'integer', minimum: 0 }, ...properties },
    required: ['projectId', ...required],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
});
export const MECHANISM_PHYSICS_TOOLS: ToolDefinition[] = [
  define(
    'kap_mechanism_physics_check',
    '独立Worker执行真实板件受载。mode=supported-frame（默认）为理想外部机架支撑；mode=free-ground为6自由度机架、实际齿面与地面联合接触，摩擦/密度/稳定性门槛取project.physics。只驱动输入，无强迫齿比或自动精度重算；每接受步核验材料、连续轨迹和能量。当前free-ground后端覆盖平行轴外齿/曲柄滑块、双转轴内齿对与四个真实板销闭合的四杆；实际结果以本次完整报告为准，机架需实际胶接，其他结构明确未完成。未传时长时默认正反完整周期；durationSec可设为1秒且无上限，明确时长且未传minimumInputTurns时只检查该时段，不强制完整圈数。minimumInputTurns可额外明确覆盖圈数。driveReaction仅free-ground使用，frame是输入与机架的内部反力，external-world是外部手摇力矩；不生成额外硬件。所有passed均限声明的理想孔轴/导轨与未经实物标定的材料条件，不代表木料胶水强度或自动生产放行。默认background=true返回jobId，用status/cancel；report省略轮廓/贴图。',
    {
      mechanismId: id,
      mode: { type: 'string', enum: ['supported-frame', 'free-ground'] },
      driveReaction: { type: 'string', enum: ['frame', 'external-world'] },
      direction: { type: 'string', enum: ['forward', 'reverse', 'both'] },
      durationSec: positive,
      minimumInputTurns: positive,
      background: { type: 'boolean' },
    },
    ['mechanismId'],
  ),
  define(
    'kap_mechanism_physics_status',
    '读取指定或最新受载任务的模式、源版本、stale、进度与限定范围结果。includeReport=true保留接触/轨迹/能量账本和来源板件ID，省略材料轮廓与贴图。',
    { jobId: id, includeReport: { type: 'boolean' } },
  ),
  define(
    'kap_mechanism_physics_cancel',
    '终止指定或最新受载Worker，无需等待普通命令；取消不算通过、不改真实工程，已有完整结果仍保留。',
    { jobId: id },
  ),
];
export type MechanismPhysicsRequest = Pick<
  MechanismLoadedDynamicsOptions,
  'direction' | 'durationSec' | 'minimumInputTurns'
> & { mode: 'supported-frame' | 'free-ground'; driveReaction?: 'frame' | 'external-world' };
export type MechanismPhysicsRunner = (
  project: Project,
  mechanismId: string,
  request: MechanismPhysicsRequest,
  signal: AbortSignal,
  onProgress: (ratio: number, message: string) => void,
) => Promise<MechanismPhysicsEnvelope>;
export const runMechanismPhysicsWorker: MechanismPhysicsRunner = (
  project,
  mechanismId,
  request,
  signal,
  onProgress,
) => {
  if (signal.aborted) {
    return Promise.reject(new EditorError('MECHANISM_PHYSICS_CANCELLED', '受载检查已取消'));
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./physics.worker.ts', import.meta.url), { type: 'module' });
    let settled = false;
    const finish = (error?: unknown, report?: MechanismPhysicsEnvelope) => {
      if (settled) {
        return;
      }
      settled = true;
      signal.removeEventListener('abort', abort);
      worker.terminate();
      if (error) {
        reject(error);
      } else {
        if (report?.model === 'ideal-free-ground-board-mechanism-boundary-contact') {
          recordMechanismPhysicsExecutionError(report);
        }
        resolve(report!);
      }
    };
    const abort = () => finish(new EditorError('MECHANISM_PHYSICS_CANCELLED', '受载检查已取消'));
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = (event) =>
      finish(new EditorError('MECHANISM_PHYSICS_WORKER_FAILED', event.message || '受载Worker失败'));
    worker.onmessageerror = () =>
      finish(new EditorError('MECHANISM_PHYSICS_WORKER_FAILED', '受载结果无法读取'));
    worker.onmessage = (event) => {
      try {
        const m = event.data;
        if (m.type === 'progress') {
          onProgress(m.ratio, m.message);
        } else if (m.type === 'result') {
          finish(undefined, m.report);
        } else if (m.type === 'error') {
          finish(new EditorError(m.code || 'MECHANISM_PHYSICS_FAILED', m.message));
        }
      } catch (error) {
        finish(error);
      }
    };
    try {
      worker.postMessage({ project, mechanismId, request });
    } catch (error) {
      finish(error);
    }
  });
};
type Job = {
  jobId: string;
  projectId: string;
  revision: number;
  mechanismId: string;
  mode: 'supported-frame' | 'free-ground';
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  progress: number;
  message: string;
  startedAt: number;
  endedAt?: number;
  report?: MechanismPhysicsEnvelope;
  error?: { code: string; message: string };
  controller: AbortController;
  work?: Promise<void>;
};
export function createMechanismPhysicsService(
  engine: EditorEngine,
  progress: (message: string) => void = () => {},
  runner: MechanismPhysicsRunner = runMechanismPhysicsWorker,
) {
  const jobs = new Map<string, Job>();
  const state = (j: Job, include = false) => ({
    jobId: j.jobId,
    projectId: j.projectId,
    sourceRevision: j.revision,
    mechanismId: j.mechanismId,
    mode: j.mode,
    status: j.status,
    progress: j.progress,
    message: j.message,
    elapsedMs: Math.max(0, (j.endedAt ?? performance.now()) - j.startedAt),
    stale: !engine.hasProject(j.projectId) || engine.getProjectRevision(j.projectId) !== j.revision,
    ...(j.error ? { error: j.error } : {}),
    ...(j.report
      ? {
          result: {
            status: j.report.status,
            model: j.report.model,
            freeWorldFrameSupport: j.report.freeWorldFrameSupport,
            materialStrength: j.report.materialStrength,
            directions: j.report.directions.map((d) => ({
              direction: d.direction,
              inputTurns: d.physical.inputTurns,
              steps: d.physical.steps,
              trajectoryCertification:
                'trajectoryCertification' in d.physical
                  ? d.physical.trajectoryCertification
                  : hasCompleteGroundPhysicsInterval(d.physical)
                    ? 'complete'
                    : 'incomplete',
              problem: d.physical.problem,
            })),
          },
          ...(include ? { report: j.report } : {}),
        }
      : {}),
  });
  const find = (args: Record<string, any>) => {
    const j = args.jobId
      ? jobs.get(args.jobId)
      : [...jobs.values()].reverse().find((j) => j.projectId === args.projectId);
    if (!j || j.projectId !== args.projectId) {
      throw new EditorError('NOT_FOUND', '没有对应受载任务');
    }
    return j;
  };
  async function execute(name: string, args: Record<string, any>) {
    if (name === 'kap_mechanism_physics_status') {
      return state(find(args), args.includeReport === true);
    }
    if (name === 'kap_mechanism_physics_cancel') {
      const j = find(args);
      if (j.status === 'running') {
        j.controller.abort();
      }
      await j.work;
      return state(j, true);
    }
    if (name !== 'kap_mechanism_physics_check') {
      throw new EditorError('UNKNOWN_TOOL', name);
    }
    const mode = args.mode ?? 'supported-frame';
    if (
      !['supported-frame', 'free-ground'].includes(mode) ||
      (mode !== 'free-ground' && args.driveReaction !== undefined)
    ) {
      throw new EditorError('INVALID_ARGUMENT', '驱动反力选项只适用于自由机架模式');
    }
    const p = engine.getGeometryProject(args.projectId);
    if (args.expectedRevision !== undefined && args.expectedRevision !== p.revision) {
      throw new EditorError('REVISION_CONFLICT', '工程已改变，请重新读取后检查');
    }
    if (!p.mechanics?.mechanisms.some((m) => m.id === args.mechanismId)) {
      throw new EditorError('NOT_FOUND', '机构不存在');
    }
    if ([...jobs.values()].some((j) => j.status === 'running')) {
      throw new EditorError('MECHANISM_PHYSICS_BUSY', '已有受载任务，请等待完成或取消');
    }
    const controller = new AbortController();
    const task = beginExportProgress(p, mode === 'free-ground' ? '自由机架受载检查' : '受限机架受载检查', {
      cancellable: true,
      cancelLabel: '取消受载检查',
      cancelMessage: '正在取消受载检查…',
      initialMessage: '准备实际材料与输入条件…',
    });
    const j: Job = {
      jobId: crypto.randomUUID(),
      projectId: p.id,
      revision: p.revision,
      mechanismId: args.mechanismId,
      mode,
      status: 'running',
      progress: 0,
      message: '准备实际材料与输入条件…',
      startedAt: performance.now(),
      controller,
    };
    jobs.set(j.jobId, j);
    const abort = () => controller.abort();
    task.signal.addEventListener('abort', abort, { once: true });
    j.work = (async () => {
      try {
        await new Promise<void>((r) => setTimeout(r, 0));
        controller.signal.throwIfAborted();
        const capturedDigest = mode === 'free-ground' ? await groundPhysicsSourceDigest(p) : undefined;
        controller.signal.throwIfAborted();
        const request = {
          mode,
          direction: args.direction,
          durationSec: args.durationSec,
          minimumInputTurns: args.minimumInputTurns,
          ...(mode === 'free-ground' ? { driveReaction: args.driveReaction ?? 'frame' } : {}),
        };
        j.report = await runner(p, j.mechanismId, request, controller.signal, (ratio, message) => {
          if (controller.signal.aborted) {
            return;
          }
          j.progress = ratio;
          j.message = message;
          task.update(message, ratio);
          progress(message);
        });
        controller.signal.throwIfAborted();
        if (
          j.report.projectId !== p.id ||
          j.report.revision !== p.revision ||
          j.report.mechanismId !== j.mechanismId
        ) {
          throw new EditorError('MECHANISM_PHYSICS_SOURCE_MISMATCH', '受载报告与实际源快照不一致');
        }
        if (
          (j.report.model === 'ideal-free-ground-board-mechanism-boundary-contact') !==
          (mode === 'free-ground')
        ) {
          throw new EditorError('MECHANISM_PHYSICS_SOURCE_MISMATCH', '受载结果的计算模式与请求不一致');
        }
        if (
          j.report.model === 'ideal-free-ground-board-mechanism-boundary-contact' &&
          (j.report.sourceDigest !== capturedDigest ||
            (await groundPhysicsSourceDigest(p)) !== capturedDigest)
        ) {
          throw new EditorError(
            'MECHANISM_PHYSICS_SOURCE_MISMATCH',
            '受载轮廓、板材或连接摘要与实际请求快照不一致',
          );
        }
        if (
          j.report.model === 'ideal-free-ground-board-mechanism-boundary-contact' &&
          j.report.executionError
        ) {
          throw new EditorError(
            j.report.executionError.code,
            j.report.reason ?? j.report.executionError.message,
          );
        }
        if (j.report.status === 'passed') {
          if (j.report.model === 'ideal-free-ground-board-mechanism-boundary-contact') {
            const problem = groundPhysicalCoverageProblem(j.report, p, request);
            if (problem || j.report.freeWorldFrameSupport !== 'validated-declared-model') {
              throw new EditorError(
                'MECHANISM_PHYSICS_COVERAGE_MISSING',
                problem ?? '自由机架受载范围没有核验',
              );
            }
          } else {
            const expected =
              args.direction === 'forward'
                ? ['forward']
                : args.direction === 'reverse'
                  ? ['reverse']
                  : ['forward', 'reverse'];
            const actual = j.report.directions.map((d) => d.direction);
            const sameIds = (a: string[], b: string[]) =>
              a.length === new Set(a).size &&
              new Set(a).size === new Set(b).size &&
              b.every((id) => a.includes(id));
            const mechanism = p.mechanics!.mechanisms.find((m) => m.id === j.mechanismId)!;
            const partIds = mechanism.bodyIds.flatMap(
              (id) => p.mechanics!.bodies.find((b) => b.id === id)!.partIds,
            );
            if (
              actual.length !== expected.length ||
              new Set(actual).size !== actual.length ||
              expected.some((d) => !actual.includes(d as 'forward' | 'reverse')) ||
              j.report.directions.some(
                (d) =>
                  d.physical.status !== 'passed' ||
                  d.physical.trajectoryCertification !== 'complete' ||
                  Math.abs(d.physical.inputTurns) <
                    Math.max(d.physical.requiredInputTurns, args.minimumInputTurns ?? 0),
              )
            ) {
              throw new EditorError(
                'MECHANISM_PHYSICS_COVERAGE_MISSING',
                '受载結果没有覆盖请求方向、完整轨迹及要求圈数，不能算通过',
              );
            }
            if (
              j.report.unsupportedBodyIds.length ||
              !sameIds(j.report.sourcePartIds, partIds) ||
              j.report.directions.some(
                (d) =>
                  !sameIds(
                    [
                      ...j.report!.supportedFramePartIds,
                      ...d.physical.partIds.flat(),
                      ...d.physical.loadBodies.flatMap((l) => [
                        ...l.rodMass.partIds,
                        ...l.sliderMass.partIds,
                      ]),
                    ],
                    partIds,
                  ),
              )
            ) {
              throw new EditorError(
                'MECHANISM_PHYSICS_MATERIAL_COVERAGE_MISSING',
                '实际质量与机架清单未覆盖全部真实板件，不能省略构件后算通过',
              );
            }
          }
        }
        j.status = 'completed';
        j.progress = 1;
        j.message =
          j.report.status === 'passed'
            ? mode === 'free-ground'
              ? '声明模型下的自由机架受载通过；仍须生产与实物检查'
              : '受限机架受载通过；自由机架与生产尚未放行'
            : '受载检查未通过或尚未完成';
      } catch (error: any) {
        j.status = controller.signal.aborted ? 'cancelled' : 'failed';
        j.error = {
          code: controller.signal.aborted
            ? 'MECHANISM_PHYSICS_CANCELLED'
            : error.code || 'MECHANISM_PHYSICS_FAILED',
          message: controller.signal.aborted ? '受载检查已取消' : error.message || String(error),
        };
        j.message = j.error.message;
        if (j.error.code === 'MECHANISM_PHYSICS_SOURCE_MISMATCH') {
          j.report = undefined;
        } else if (j.report?.status === 'passed') {
          j.report = {
            ...j.report,
            status: controller.signal.aborted ? 'cancelled' : 'incomplete',
            reason: j.error.message,
          };
        }
      } finally {
        j.endedAt = performance.now();
        task.signal.removeEventListener('abort', abort);
        task.finish();
        const ended = [...jobs.values()].filter((j) => j.endedAt !== undefined);
        for (const old of ended.slice(0, Math.max(0, ended.length - 12))) {
          jobs.delete(old.jobId);
        }
      }
    })();
    if (args.background === false) {
      await j.work;
      return state(j, true);
    }
    return state(j);
  }
  return {
    execute,
    dispose() {
      for (const j of jobs.values()) {
        if (j.status === 'running') {
          j.controller.abort();
        }
      }
    },
  };
}
