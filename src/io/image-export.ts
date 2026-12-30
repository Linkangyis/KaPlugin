import { EditorError, type Project } from '../core/types';
import { SnapshotRenderer } from '../render/snapshot';
import { imageRenderProject, type planImage } from './image-plan';
import {
  prepareIsolatedUnifiedMechanismRuntime as prepareIsolatedMechanismRuntime,
  type UnifiedMechanismRuntime as PreparedMechanismRuntime,
} from '../mechanics/unified-runtime';

/** The same rendering/encoding path is used by saved files and explicit MCP previews. */
export async function renderImage(
  project: Project,
  plan: ReturnType<typeof planImage>,
  progress: (message: string, ratio?: number) => void = () => {},
) {
  let canvas: HTMLCanvasElement | undefined;
  let runtime: PreparedMechanismRuntime | undefined;
  let renderer: SnapshotRenderer | undefined;
  try {
    if (plan.mechanism) {
      progress('核验机构配方、真实轴副与当前姿态…', 0.08);
      runtime = await prepareIsolatedMechanismRuntime(project, plan.mechanism.mechanismId);
    }
    const sample =
      runtime && plan.mechanism
        ? plan.mechanism.inputAngleDeltaRad !== undefined
          ? runtime.sampleAtInputAngle(plan.mechanism.inputAngleDeltaRad, undefined, plan.mechanism.timeSec)
          : runtime.sample(plan.mechanism.timeSec)
        : undefined;
    renderer = new SnapshotRenderer(imageRenderProject(project, plan.metadata.partIds));
    progress(`正在渲染 ${plan.width} × ${plan.height}…`, 0.15);
    canvas = await renderer.render({ ...plan, ...(sample ? { mechanismPoses: sample.poses } : {}) });
    progress(`正在编码 ${plan.format.toUpperCase()}…`, 0.8);
    const image = await new Promise<Blob>((resolve, reject) =>
      canvas!.toBlob(
        (blob) =>
          blob
            ? resolve(blob)
            : reject(new EditorError('IMAGE_ENCODE_FAILED', '图片编码失败，请降低分辨率后重试')),
        plan.mimeType,
        plan.format === 'png' ? undefined : plan.quality,
      ),
    );
    if (image.type !== plan.mimeType) {
      throw new EditorError('IMAGE_FORMAT_UNSUPPORTED', '当前浏览器不支持所选图片格式，请改用 PNG');
    }
    return image;
  } finally {
    if (canvas) {
      canvas.width = canvas.height = 1;
    }
    renderer?.dispose();
    runtime?.dispose();
  }
}
