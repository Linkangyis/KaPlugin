import type { Project } from '../core/types';
import { EditorError } from '../core/types';
import type { ProjectionRequest } from './types';
import { queryProjection } from './plan';

export function geometryInput(p: Project, args: ProjectionRequest) {
  const link = p.projections?.find((l) => l.id === args.projectionId);
  const ids = [link?.partA ?? args.partA, link?.partB ?? args.partB];
  const all = !args.projectionId && (!args.partA || !args.partB);
  return {
    id: p.id,
    revision: p.revision,
    settings: p.settings,
    stocks: p.stocks,
    manufacturing: p.manufacturing,
    parts: p.parts.filter((a) => all || ids.includes(a.id)),
    projections: p.projections?.filter((x) => all || ids.includes(x.partB)),
    joints: p.joints.filter((j) => all || ids.includes(j.partB)),
  } as Project;
}
export function projectionTask(
  p: Project,
  name: string,
  args: ProjectionRequest,
  signal?: AbortSignal,
): Promise<any> {
  signal?.throwIfAborted();
  if (typeof Worker === 'undefined') {
    return Promise.resolve(queryProjection(p, name, args));
  }
  const input = geometryInput(p, name === 'kap_tab_detect' ? { partA: args.partA, partB: args.partA } : args);
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./projection.worker.ts', import.meta.url), { type: 'module' });
    const end = () => {
      signal?.removeEventListener('abort', cancel);
      worker.terminate();
    };
    const cancel = () => {
      end();
      reject(new DOMException('投影已取消', 'AbortError'));
    };
    signal?.addEventListener('abort', cancel, { once: true });
    worker.onmessage = ({ data }) => {
      end();
      if (data.error) {
        reject(new EditorError(data.code, data.error, data.details));
      } else {
        resolve(data.result);
      }
    };
    worker.onerror = (e) => {
      end();
      reject(new EditorError('PROJECTION_WORKER', e.message || '投影计算失败'));
    };
    worker.onmessageerror = () => {
      end();
      reject(new EditorError('PROJECTION_WORKER', '无法读取几何结果'));
    };
    try {
      worker.postMessage({ p: input, name, args });
    } catch (e) {
      end();
      reject(e);
    }
  });
}
