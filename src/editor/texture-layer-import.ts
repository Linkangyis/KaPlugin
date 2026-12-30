import type { Part, Vec2 } from '../core/types';
import { EditorError } from '../core/types';
import { fileDataUrl } from '../io/project';
import { bounds2 } from '../render/geometry';
import { inspectImageAsset } from '../manufacturing/readiness-inspection';

type Execute = (name: string, args: Record<string, unknown>) => Promise<any>;
/** UI and native MCP imports share one atomic transaction: no orphan images on failure. */
export async function applyTextureFilesAsLayers(
  projectId: string,
  partId: string,
  files: File[],
  side: 'front' | 'back',
  execute: Execute,
  options: { expectedRevision?: number } = {},
) {
  if (!files.length || files.length > 32) {
    throw new EditorError('INVALID_ARGUMENT', '一次添加 1–32 张图片');
  }
  if (files.reduce((total, file) => total + file.size, 0) > 128 * 1024 * 1024) {
    throw new EditorError('FILE_TOO_LARGE', '本次图片合计超过 128 MiB，请分批添加');
  }
  const list = await execute('kap_texture_layer_list', { projectId, partId, side });
  if (options.expectedRevision !== undefined && options.expectedRevision !== list.revision) {
    throw new EditorError('REVISION_CONFLICT', '工程已变化，请重新读取后添加图片');
  }
  if (list.layers.length + files.length > 32) {
    throw new EditorError('INVALID_ARGUMENT', '当前面的图片图层最多 32 层，请先删除部分图层');
  }
  const current = await execute('kap_part_get', { projectId, partId });
  const part = current.part as Part;
  if (current.revision !== list.revision) {
    throw new EditorError('REVISION_CONFLICT', '工程已变化，请重新添加图片');
  }
  if (part.locked) {
    throw new EditorError('LOCKED', '纸片已锁定，请先解锁');
  }
  const b = bounds2(part);
  const cols = Math.ceil(Math.sqrt(files.length));
  const rows = Math.ceil(files.length / cols);
  const commands: Array<{ name: string; as?: string; args: Record<string, unknown> }> = [];
  for (let index = 0; index < files.length; index++) {
    const file = files[index];
    if (file.size > 20 * 1024 * 1024) {
      throw new EditorError('FILE_TOO_LARGE', `${file.name} 超过 20 MiB`);
    }
    const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const mime =
      header[0] === 137 && header[1] === 80 && header[2] === 78 && header[3] === 71
        ? 'image/png'
        : header[0] === 255 && header[1] === 216 && header[2] === 255
          ? 'image/jpeg'
          : String.fromCharCode(...header.slice(0, 4)) === 'RIFF' &&
              String.fromCharCode(...header.slice(8, 12)) === 'WEBP'
            ? 'image/webp'
            : null;
    if (!mime) {
      throw new EditorError('INVALID_ASSET', `${file.name} 不是有效的 PNG、JPEG 或 WebP`);
    }
    const dataUrl = await fileDataUrl(new Blob([file], { type: mime }));
    const info = inspectImageAsset({ id: 'import', name: file.name, mime, dataUrl });
    if (info.status === 'invalid' || !info.width || !info.height) {
      throw new EditorError('INVALID_ASSET', `${file.name}：${info.reason || '无法读取图片尺寸'}`);
    }
    if (info.width * info.height > 64_000_000) {
      throw new EditorError('FILE_TOO_LARGE', `${file.name} 超过6400万像素，请先缩小源图`);
    }
    await new Promise<void>((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        image.removeAttribute('src');
        resolve();
      };
      image.onerror = () => reject(new EditorError('INVALID_ASSET', `${file.name} 无法解码`));
      image.src = dataUrl;
    });
    const frameSize: Vec2 =
      files.length === 1
        ? [Math.min(50, b.width * 0.7), Math.min(50, b.height * 0.7)]
        : [(b.width * 0.85) / cols, (b.height * 0.85) / rows];
    const fitScale = Math.min(frameSize[0] / info.width, frameSize[1] / info.height);
    const size: Vec2 = [info.width * fitScale, info.height * fitScale];
    const position: Vec2 =
      files.length === 1
        ? [0, 0]
        : [
            (((index % cols) - (cols - 1) / 2) * b.width * 0.9) / cols,
            (((rows - 1) / 2 - Math.floor(index / cols)) * b.height * 0.9) / rows,
          ];
    commands.push({
      name: 'kap_asset_create',
      as: `image${index}`,
      args: { name: file.name.slice(0, 256), mime, dataUrl },
    });
    commands.push({
      name: 'kap_texture_layer_add',
      as: `layer${index}`,
      args: {
        partId,
        side,
        name: file.name.slice(0, 256),
        assetId: { $ref: `image${index}` },
        position,
        size,
        fit: 'contain',
      },
    });
  }
  const result = await execute('kap_batch', { projectId, expectedRevision: list.revision, commands });
  return {
    projectId,
    partId,
    side,
    revision: result.revision,
    added: files.map((file, index) => ({
      name: file.name,
      assetId: result.idMap[`image${index}`] as string,
      layerId: result.idMap[`layer${index}`] as string,
    })),
    layerIds: files.map((_, index) => result.idMap[`layer${index}`] as string),
  };
}
