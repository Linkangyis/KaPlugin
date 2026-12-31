import { EditorError, type CameraPreset, type Project } from '../core/types';

export interface AssemblyVideoOptions {
  width?: number;
  height?: number;
  fps?: number;
  bitrateMbps?: number;
  startTime?: number;
  endTime?: number;
  cameraId?: string;
  camera?: CameraPreset;
  signal?: AbortSignal;
  progress?: (message: string, ratio?: number) => void;
  poseMode?: 'assembly' | 'mechanism';
  mechanismId?: string;
  /** Internal derived value from an independently prepared runtime; not a public MCP input. */
  mechanismDurationSec?: number;
  mechanismDefaultTimeRangeSec?: [number, number];
}
export interface VideoPlan {
  width: number;
  height: number;
  fps: number;
  bitrateMbps: number;
  startTime: number;
  endTime: number;
  frameCount: number;
  duration: number;
  poseMode?: 'mechanism';
  mechanismId?: string;
}
export const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024;
export function planAssemblyVideo(
  project: Pick<Project, 'steps'> & Partial<Pick<Project, 'mechanics'>>,
  options: AssemblyVideoOptions = {},
): VideoPlan {
  const poseMode = options.poseMode ?? 'assembly';
  if (!['assembly', 'mechanism'].includes(poseMode)) {
    throw new EditorError('INVALID_ARGUMENT', '视频poseMode须为assembly或mechanism');
  }
  const total = project.steps.reduce((sum, step) => sum + step.duration, 0);
  if (poseMode === 'assembly' && options.mechanismId !== undefined) {
    throw new EditorError('INVALID_ARGUMENT', 'mechanismId仅用于机构poseMode');
  }
  if (
    poseMode === 'mechanism' &&
    (!options.mechanismId || !project.mechanics?.mechanisms.some((item) => item.id === options.mechanismId))
  ) {
    throw new EditorError('NOT_FOUND', '机构视频需要已有mechanismId');
  }
  const width = options.width ?? 1280;
  const height = options.height ?? 720;
  const fps = options.fps ?? 30;
  const bitrateMbps = options.bitrateMbps ?? 12;
  const startTime =
    options.startTime ??
    (poseMode === 'mechanism' ? options.mechanismDefaultTimeRangeSec?.[0] : undefined) ??
    0;
  const endTime =
    options.endTime ??
    (poseMode === 'assembly'
      ? total
      : (options.mechanismDefaultTimeRangeSec?.[1] ??
        (options.mechanismDurationSec === undefined ? undefined : startTime + options.mechanismDurationSec)));
  if (
    !Number.isInteger(width) ||
    width < 256 ||
    width > 3840 ||
    width % 2 ||
    !Number.isInteger(height) ||
    height < 256 ||
    height > 2160 ||
    height % 2
  ) {
    throw new EditorError('INVALID_ARGUMENT', '视频宽度须为256–3840、高度须为256–2160的偶数像素');
  }
  if (!Number.isInteger(fps) || fps < 1 || fps > 60) {
    throw new EditorError('INVALID_ARGUMENT', '视频帧率须为1–60的整数');
  }
  if (!Number.isFinite(bitrateMbps) || bitrateMbps < 1 || bitrateMbps > 50) {
    throw new EditorError('INVALID_ARGUMENT', '视频码率须为1–50 Mbps');
  }
  if (!Number.isFinite(startTime) || (poseMode === 'assembly' && startTime < 0)) {
    throw new EditorError('INVALID_ARGUMENT', '视频startTime须有限；装配时间须非负');
  }
  if (
    poseMode === 'mechanism' &&
    options.startTime === undefined &&
    options.endTime !== undefined &&
    options.endTime < 0 &&
    options.mechanismDefaultTimeRangeSec === undefined
  ) {
    throw new EditorError('MECHANISM_VIDEO_DURATION_PENDING', '有限行程默认起点须先准备共享运行时');
  }
  // Validate the explicit request before reporting a missing assembly timeline.
  // Mechanism video can use a signed time range.
  if (poseMode === 'assembly') {
    if (
      options.endTime !== undefined &&
      (!Number.isFinite(options.endTime) || options.endTime <= startTime)
    ) {
      throw new EditorError('INVALID_ARGUMENT', '装配视频的结束时间须大于开始时间');
    }
    if (!project.steps.length || !Number.isFinite(total) || total <= 0) {
      throw new EditorError('VIDEO_NO_STEPS', '先添加有效的装配步骤，再导出装配视频');
    }
  }
  if (endTime === undefined) {
    throw new EditorError(
      'MECHANISM_VIDEO_DURATION_PENDING',
      '默认完整机构周期须先准备共享运行时；可指定endTime导出明确区间',
    );
  }
  if (
    !Number.isFinite(endTime) ||
    startTime >= endTime ||
    (poseMode === 'assembly' && endTime > total + 1e-8)
  ) {
    throw new EditorError(
      'INVALID_ARGUMENT',
      poseMode === 'assembly'
        ? `导出范围须在0–${total.toFixed(3)}秒内，结束时间须大于开始时间`
        : '机构视频结束时间须为有限秒数且大于开始时间',
    );
  }
  // Quantize only the file duration; every frame uses its absolute index, never accumulated deltas.
  const frameCount = Math.ceil((endTime - startTime) * fps - 1e-9);
  const duration = frameCount / fps;
  if (!Number.isSafeInteger(frameCount) || frameCount < 1) {
    throw new EditorError('INVALID_ARGUMENT', '视频范围过短或帧数超出支持范围');
  }
  if ((duration * bitrateMbps * 1e6) / 8 > MAX_VIDEO_BYTES * 0.95) {
    throw new EditorError('VIDEO_TOO_LARGE', '预计视频接近2 GiB保存上限，请降低码率或分段导出');
  }
  return {
    width,
    height,
    fps,
    bitrateMbps,
    startTime,
    endTime,
    frameCount,
    duration,
    ...(poseMode === 'mechanism' ? { poseMode: 'mechanism' as const, mechanismId: options.mechanismId } : {}),
  };
}
export function videoFrameTiming(plan: VideoPlan, index: number) {
  if (!Number.isInteger(index) || index < 0 || index >= plan.frameCount) {
    throw new RangeError('视频帧编号越界');
  }
  const timestamp = Math.round((index * 1e6) / plan.fps);
  const duration = Math.round(((index + 1) * 1e6) / plan.fps) - timestamp;
  return { time: plan.startTime + index / plan.fps, timestamp, duration };
}
