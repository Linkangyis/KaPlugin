import { EditorError, type Project } from '../core/types';
import { AssemblyVideoRenderer } from '../render/video-frame-renderer';
import { planAssemblyVideo, videoFrameTiming, type AssemblyVideoOptions, type VideoPlan } from './video-plan';
import {
  prepareIsolatedUnifiedMechanismRuntime as prepareIsolatedMechanismRuntime,
  type UnifiedMechanismRuntime as PreparedMechanismRuntime,
} from '../mechanics/unified-runtime';
import {
  mechanismVideoDefaultDuration,
  mechanismVideoDefaultRange,
  mechanismMotionEnvelope,
} from './mechanism-media';
export type { AssemblyVideoOptions } from './video-plan';

class VideoEncoderClient {
  private worker = new Worker(new URL('./video-encoder.worker.ts', import.meta.url), { type: 'module' });
  private nextId = 0;
  private waiting = new Map<number, { resolve: (value: any) => void; reject: (error: unknown) => void }>();
  private stopped = false;
  constructor(private signal?: AbortSignal) {
    this.worker.onmessage = (event) => {
      const { id, ok, result, message } = event.data;
      const request = this.waiting.get(id);
      if (!request) {
        return;
      }
      this.waiting.delete(id);
      if (ok) {
        request.resolve(result);
      } else {
        request.reject(new EditorError('VIDEO_ENCODING_FAILED', message));
      }
    };
    this.worker.onerror = (event) => {
      event.preventDefault();
      this.stop(new EditorError('VIDEO_ENCODING_FAILED', event.message || '后台视频编码失败'));
    };
    this.signal?.addEventListener('abort', this.abort, { once: true });
    if (this.signal?.aborted) {
      this.abort();
    }
  }
  private abort = () => this.stop(new EditorError('VIDEO_CANCELLED', '视频导出已取消，未写入文件'));
  private stop(error: unknown) {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    this.worker.terminate();
    for (const pending of this.waiting.values()) {
      pending.reject(error);
    }
    this.waiting.clear();
  }
  request(type: string, args: Record<string, unknown> = {}, transfer: Transferable[] = []): Promise<any> {
    if (this.stopped) {
      return Promise.reject(
        new EditorError(
          this.signal?.aborted ? 'VIDEO_CANCELLED' : 'VIDEO_ENCODING_FAILED',
          this.signal?.aborted ? '视频导出已取消，未写入文件' : '视频编码器已关闭',
        ),
      );
    }
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      try {
        this.worker.postMessage({ id, type, ...args }, transfer);
      } catch (error) {
        this.waiting.delete(id);
        reject(error);
      }
    });
  }
  dispose() {
    this.signal?.removeEventListener('abort', this.abort);
    this.stop(new EditorError('VIDEO_ENCODING_FAILED', '视频编码器已关闭'));
  }
}
function throwIfCancelled(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new EditorError('VIDEO_CANCELLED', '视频导出已取消，未写入文件');
  }
}
async function waitReady(ready: Promise<void>, signal?: AbortSignal) {
  if (signal?.aborted) {
    void ready.catch(() => {});
    throwIfCancelled(signal);
  }
  if (!signal) {
    return ready;
  }
  let abort: () => void = () => {};
  try {
    await Promise.race([
      ready,
      new Promise<never>((_resolve, reject) => {
        abort = () => reject(new EditorError('VIDEO_CANCELLED', '视频导出已取消，未写入文件'));
        signal.addEventListener('abort', abort, { once: true });
      }),
    ]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}
export async function exportAssemblyVideo(
  project: Project,
  options: AssemblyVideoOptions = {},
): Promise<Blob> {
  const { signal } = options;
  const progress = options.progress || (() => {});
  throwIfCancelled(signal);
  if (typeof VideoFrame === 'undefined') {
    throw new EditorError(
      'VIDEO_UNSUPPORTED',
      '当前运行环境不支持视频导出，请更新 Microsoft Edge WebView2 后重试',
    );
  }
  const camera = options.camera || project.cameras.find((camera) => camera.id === options.cameraId);
  if (options.cameraId && !camera) {
    throw new EditorError('NOT_FOUND', '视频导出相机不存在');
  }
  let renderer: AssemblyVideoRenderer | undefined;
  let encoder: VideoEncoderClient | undefined;
  let runtime: PreparedMechanismRuntime | undefined;
  try {
    let plan: VideoPlan;
    if (options.poseMode === 'mechanism') {
      if (!options.mechanismId) {
        throw new EditorError('INVALID_ARGUMENT', '机构视频必须指定mechanismId');
      }
      // Validate explicit dimensions/ranges before expensive preparation. The only
      // deferred value is an omitted default cycle duration owned by shared runtime.
      try {
        planAssemblyVideo(project, options);
      } catch (error) {
        if (!(error instanceof EditorError) || error.code !== 'MECHANISM_VIDEO_DURATION_PENDING') {
          throw error;
        }
      }
      progress('核验机构真实材料、轴副及完整运动周期…');
      runtime = await prepareIsolatedMechanismRuntime(project, options.mechanismId);
      throwIfCancelled(signal);
      const zero = runtime.sample(0);
      const finite = zero.fullPoseRepeatInputTurns === null && !zero.driveCycleInputTurns;
      const range = finite ? mechanismVideoDefaultRange(project, options.mechanismId, zero) : undefined;
      const duration =
        !finite && options.endTime === undefined
          ? mechanismVideoDefaultDuration(project, options.mechanismId, zero)
          : undefined;
      plan = planAssemblyVideo(project, {
        ...options,
        mechanismDurationSec: duration,
        mechanismDefaultTimeRangeSec: range,
      });
      const angular = runtime.certifyAngularLimits(
        runtime.sample(plan.startTime).inputAngleDeltaRad,
        runtime.sample(plan.endTime).inputAngleDeltaRad,
      );
      if (angular.status !== 'passed') {
        throw new EditorError(
          'MECHANISM_VIDEO_RANGE_UNCERTIFIED',
          angular.reason || '未证明导出区间内所有转动副限位均可达',
          { constraints: angular.constraints },
        );
      }
    } else {
      plan = planAssemblyVideo(project, options);
    }
    const motionEnvelope =
      options.poseMode === 'mechanism'
        ? mechanismMotionEnvelope(project, options.mechanismId!, runtime)
        : undefined;
    progress('检查 H.264 编码能力…');
    encoder = new VideoEncoderClient(signal);
    await encoder.request('init', { plan });
    throwIfCancelled(signal);
    progress('准备模型、材质和完整运动包络固定镜头…');
    throwIfCancelled(signal);
    renderer = new AssemblyVideoRenderer(project, {
      width: plan.width,
      height: plan.height,
      camera,
      poseMode: options.poseMode,
      mechanismId: options.mechanismId,
      mechanismRuntime: runtime,
      motionEnvelope,
    });
    await waitReady(renderer.ready(), signal);
    throwIfCancelled(signal);
    let lastProgress = -Infinity;
    for (let index = 0; index < plan.frameCount; index++) {
      throwIfCancelled(signal);
      const timing = videoFrameTiming(plan, index);
      const canvas = renderer.render(timing.time);
      const frame = new VideoFrame(canvas, {
        timestamp: timing.timestamp,
        duration: timing.duration,
        alpha: 'discard',
      });
      try {
        await encoder.request('frame', { frame, index }, [frame]);
      } finally {
        frame.close();
      }
      const now = performance.now();
      if (now - lastProgress >= 100 || index === plan.frameCount - 1) {
        progress(
          `渲染并编码 ${index + 1} / ${plan.frameCount} 帧 · ${plan.fps} fps`,
          (index + 1) / plan.frameCount,
        );
        lastProgress = now;
      }
      // Yield explicitly even when the codec is fast, keeping progress/cancel and the editor responsive.
      if (index % 4 === 3) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    }
    throwIfCancelled(signal);
    progress('封装 MP4 并校验完整帧数…');
    const result = await encoder.request('finish');
    throwIfCancelled(signal);
    if (!(result.blob instanceof Blob) || !result.blob.size || result.frames !== plan.frameCount) {
      throw new EditorError('VIDEO_ENCODING_FAILED', '视频文件或帧数校验失败');
    }
    progress(`已完成 ${plan.frameCount} 帧，准备保存…`, 1);
    return result.blob;
  } finally {
    encoder?.dispose();
    renderer?.dispose();
    runtime?.dispose();
  }
}
