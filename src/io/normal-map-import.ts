import { EditorError, type Part } from '../core/types';
import { fileDataUrl } from './project';
import { inspectImageAsset } from '../manufacturing/readiness-inspection';

type Execute = (name: string, args: Record<string, unknown>) => Promise<any>;
/** One undoable operation for the image and its physical-face binding. */
export async function applyNormalMapFileToPart(
  projectId: string,
  partId: string,
  file: File,
  side: 'front' | 'back',
  execute: Execute,
  options: { source?: 'normal' | 'height'; expectedRevision?: number } = {},
) {
  const source = options.source ?? 'normal';
  if (source !== 'normal' && source !== 'height') {
    throw new EditorError('INVALID_ARGUMENT', '导入类型须为法线图或灰度高度图');
  }
  if (side !== 'front' && side !== 'back') {
    throw new EditorError('INVALID_ARGUMENT', '请选择正面或背面');
  }
  const current = await execute('kap_part_get', { projectId, partId });
  const part = current.part as Part;
  if (options.expectedRevision !== undefined && current.revision !== options.expectedRevision) {
    throw new EditorError('REVISION_CONFLICT', '工程已变化，请重新读取后导入法线');
  }
  if (part.locked) {
    throw new EditorError('LOCKED', '纸片已锁定，请先解锁');
  }
  if (file.size > 20 * 1024 * 1024) {
    throw new EditorError('FILE_TOO_LARGE', '法线或高度图片不能超过20 MiB');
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
    throw new EditorError('INVALID_ASSET', '法线/高度图须为有效的 PNG、JPEG 或 WebP 图片');
  }
  const dataUrl = await fileDataUrl(new Blob([file], { type: mime }));
  const name = file.name.slice(0, 256) || '凹凸贴图';
  const info = inspectImageAsset({ id: 'normal-import', name, mime, dataUrl });
  if (info.status === 'invalid' || !info.width || !info.height) {
    throw new EditorError('INVALID_ASSET', info.reason || '无法读取法线图片尺寸');
  }
  if (info.width * info.height > 64_000_000) {
    throw new EditorError('FILE_TOO_LARGE', '法线图片超过6400万像素，请先缩小源图');
  }
  await new Promise<void>((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      image.removeAttribute('src');
      resolve();
    };
    image.onerror = () => {
      image.removeAttribute('src');
      reject(new EditorError('INVALID_ASSET', '法线图片无法解码'));
    };
    image.src = dataUrl;
  });
  const result = await execute('kap_batch', {
    projectId,
    expectedRevision: current.revision,
    commands: [
      { name: 'kap_asset_create', as: 'normalAsset', args: { name, mime, dataUrl } },
      {
        name: 'kap_part_normal_set',
        args: { partId, side, changes: { source, assetId: { $ref: 'normalAsset' } } },
      },
    ],
  });
  return {
    projectId,
    partId,
    side,
    source,
    revision: result.revision,
    assetId: result.idMap.normalAsset as string,
    materialId: result.results[1].materialId as string,
    settings: result.results[1].settings,
  };
}
