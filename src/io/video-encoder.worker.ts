import {
  AppendOnlyStreamTarget,
  EncodedPacket,
  EncodedVideoPacketSource,
  Mp4OutputFormat,
  Output,
} from 'mediabunny';
import { MAX_VIDEO_BYTES, type VideoPlan } from './video-plan';

type Request =
  | { id: number; type: 'init'; plan: VideoPlan }
  | { id: number; type: 'frame'; frame: VideoFrame; index: number }
  | { id: number; type: 'finish' };
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Request>) => void) | null;
  postMessage: (message: unknown) => void;
};
let output: Output | undefined;
let source: EncodedVideoPacketSource | undefined;
let encoder: VideoEncoder | undefined;
let plan: VideoPlan;
let chunks: Blob[] = [];
let bytes = 0;
let submitted = 0;
let encoded = 0;
let error: unknown;
let packets = Promise.resolve();
const timings = new Map<number, number>();
const fail = (message: string) => new Error(message);
function check() {
  if (error) {
    throw error;
  }
}

async function initialize(settings: VideoPlan) {
  if (output) {
    throw fail('视频编码器已经初始化');
  }
  if (typeof VideoEncoder === 'undefined') {
    throw fail('当前运行环境不支持 H.264 视频编码，请更新 Microsoft Edge WebView2 后重试');
  }
  plan = settings;
  const receivePacket = (chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata) => {
    try {
      const index = timings.get(chunk.timestamp);
      if (index === undefined || index !== encoded) {
        throw fail('视频编码器丢失或重排了装配帧，导出已中止');
      }
      timings.delete(chunk.timestamp);
      encoded++;
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      const packet = new EncodedPacket(data, chunk.type, index / plan.fps, 1 / plan.fps, index);
      packets = packets
        .then(() => {
          check();
          return source!.add(packet, meta);
        })
        .catch((value) => {
          error = value;
        });
    } catch (value) {
      error = value;
    }
  };
  let config: VideoEncoderConfig | undefined;
  for (const hardwareAcceleration of ['prefer-hardware', 'no-preference', 'prefer-software'] as const) {
    for (const codec of ['avc1.420034', 'avc1.420033', 'avc1.42002a', 'avc1.420028']) {
      const candidate: VideoEncoderConfig = {
        codec,
        width: plan.width,
        height: plan.height,
        bitrate: Math.round(plan.bitrateMbps * 1e6),
        framerate: plan.fps,
        hardwareAcceleration,
        latencyMode: 'realtime',
        avc: { format: 'avc' },
      };
      let candidateEncoder: VideoEncoder | undefined;
      let candidateError: unknown;
      try {
        const support = await VideoEncoder.isConfigSupported(candidate);
        if (!support.supported) {
          continue;
        }
        candidateEncoder = new VideoEncoder({
          output: receivePacket,
          error(value) {
            candidateError = value;
            if (encoder === candidateEncoder) {
              error = value;
            }
          },
        });
        candidateEncoder.configure(support.config!);
        await candidateEncoder.flush();
        if (candidateError) {
          throw candidateError;
        }
        encoder = candidateEncoder;
        config = support.config;
        break;
      } catch {
        try {
          candidateEncoder?.close();
        } catch {} /* A claimed hardware capability can still fail initialization. */
      }
    }
    if (config) {
      break;
    }
  }
  if (!config) {
    throw fail('此设备无法编码所选 H.264 参数，请降低分辨率或帧率后重试');
  }
  // Fragmented MP4 is append-only. Only compressed fragments become Blobs; no contiguous full-file buffer.
  output = new Output({
    format: new Mp4OutputFormat({ fastStart: 'fragmented', minimumFragmentDuration: 1 }),
    target: new AppendOnlyStreamTarget(
      new WritableStream<Uint8Array>({
        write(data) {
          bytes += data.byteLength;
          if (bytes > MAX_VIDEO_BYTES) {
            throw fail('视频超过2 GiB保存上限，请降低码率或分段导出');
          }
          chunks.push(new Blob([data as Uint8Array<ArrayBuffer>]));
        },
      }),
    ),
  });
  source = new EncodedVideoPacketSource('avc');
  output.addVideoTrack(source, { frameRate: plan.fps });
  await output.start();
  check();
  return { codec: config.codec };
}
async function encodeFrame(frame: VideoFrame, index: number) {
  try {
    check();
    if (!encoder || !plan || index !== submitted || index >= plan.frameCount) {
      throw fail('视频帧次序不正确');
    }
    const timestamp = Math.round((index * 1e6) / plan.fps);
    if (frame.timestamp !== timestamp) {
      throw fail('视频时间戳不正确');
    }
    timings.set(timestamp, index);
    encoder.encode(frame, { keyFrame: index % plan.fps === 0 });
    submitted++;
  } finally {
    frame.close();
  }
  // Submitted minus emitted matters: encodeQueueSize alone omits frames inside the codec.
  if (submitted - encoded >= 4) {
    await encoder!.flush();
    await packets;
    check();
  }
  return { submitted, encoded };
}
async function finish() {
  check();
  if (!encoder || !output) {
    throw fail('视频编码器尚未初始化');
  }
  await encoder.flush();
  await packets;
  check();
  if (submitted !== plan.frameCount || encoded !== submitted || timings.size) {
    throw fail(`视频帧数校验失败：预期${plan.frameCount}，实际${encoded}`);
  }
  await output.finalize();
  check();
  encoder.close();
  encoder = undefined;
  if (bytes < 128) {
    throw fail('视频文件为空');
  }
  const blob = new Blob(chunks, { type: 'video/mp4' });
  chunks = [];
  return { blob, frames: encoded, bytes };
}
let chain = Promise.resolve();
scope.onmessage = (event) => {
  const request = event.data;
  chain = chain.then(async () => {
    try {
      const result =
        request.type === 'init'
          ? await initialize(request.plan)
          : request.type === 'frame'
            ? await encodeFrame(request.frame, request.index)
            : await finish();
      scope.postMessage({ id: request.id, ok: true, result });
    } catch (value) {
      error = value;
      try {
        encoder?.close();
      } catch {}
      encoder = undefined;
      try {
        await output?.cancel();
      } catch {}
      chunks = [];
      scope.postMessage({
        id: request.id,
        ok: false,
        message: value instanceof Error ? value.message : String(value),
      });
    }
  });
};
