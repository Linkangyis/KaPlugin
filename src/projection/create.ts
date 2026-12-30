import { normalizeProfile, partArea, partMatrix } from '../core/geometry';
import { Vector3 } from 'three';
import type { Part, Vec2 } from '../core/types';
import { dist, dot, minus, mid, EPS, fail, manualTabs } from './features';
import type { NewTab, Root, Ring } from './types';

export function straightEdges(a: Part) {
  const ring = normalizeProfile(a).outline;
  return ring.map((start, index) => {
    const end = ring[(index + 1) % ring.length];
    const length = dist(start, end);
    const center = mid(start, end);
    const along: Vec2 = [(end[0] - start[0]) / length, (end[1] - start[1]) / length];
    const normal: Vec2 = [along[1], -along[0]];
    const [x, y] = normal;
    const h = x > 0 ? '右' : '左';
    const v = y > 0 ? '上' : '下';
    const label = Math.abs(x) < 0.0005 ? v + '边' : Math.abs(y) < 0.0005 ? h + '边' : h + v + '斜边';
    return { index, start, end, center, length, along, normal, label };
  });
}
export type StraightEdge = ReturnType<typeof straightEdges>[number];
export function edgeOffset(edge: StraightEdge, point: Vec2) {
  return dot(minus(point, edge.center), edge.along);
}
/** A shoulder in contact with the entry face already has a real placement.
 * Favor a long line on that face. Otherwise leave the workpiece in place and try a centered pose. */
export function defaultEdge(edges: StraightEdge[], a: Part, b?: Part) {
  const transform = b ? partMatrix(b).invert().multiply(partMatrix(a)) : undefined;
  const touches = (e: StraightEdge) => {
    if (!transform || !b) {
      return false;
    }
    const dz = new Vector3(...e.normal, 0).transformDirection(transform).z;
    if (Math.abs(dz) < EPS) {
      return false;
    }
    const half =
      (Math.abs(new Vector3(0, 0, 1).transformDirection(transform).z) * a.thickness) / 2 + b.thickness / 2;
    return [e.start, e.end].every(
      (pt) => Math.abs(new Vector3(...pt, 0).applyMatrix4(transform).z + Math.sign(dz) * half) < 0.001,
    );
  };
  const contact = edges.filter(touches);
  return {
    edge: (contact.length ? contact : edges).reduce((best, e) => (e.length > best.length ? e : best)),
    placed: !!contact.length,
  };
}

/** Insert the four corners in boundary order, avoiding Boolean roundoff along
 * oblique shoulders. Validate the entire modified profile before any write. */
export function createTabs(a: Part, spec: NewTab) {
  const { edgeIndex, width, depth, count = 1, offset = 0, pitch = 0 } = spec;
  const line = straightEdges(a)[edgeIndex];
  if (!line || !Number.isInteger(edgeIndex)) {
    fail('SOURCE_EDGE', '请在 A 板选择一条直外边。');
  }
  if (
    !Number.isSafeInteger(count) ||
    count < 1 ||
    ![width, depth, offset, pitch].every(Number.isFinite) ||
    width <= EPS ||
    depth <= EPS
  ) {
    fail('DIMENSIONS', '舌宽和舌深必须大于零，数量须为正整数。');
  }
  if (count > 1 && pitch <= width + EPS) {
    fail('PITCH', '中心距必须大于舌宽，插舌之间需要保留空隙。');
  }
  const span = width + (count - 1) * pitch;
  if (span + 2 * Math.abs(offset) > line.length + EPS) {
    fail('SPAN', '整组插舌超出直边，请减小舌宽、中心距、数量或偏移。');
  }
  const base = normalizeProfile(a);
  // The project schema allows up to 10,000 vertices per ring.
  if (base.outline.length + 4 * count - 2 > 10000) {
    fail('PROFILE', '新轮廓超出工程格式的 10000 个顶点。');
  }
  const { start, end, along, normal, length } = line;
  const at = (s: number): Vec2 =>
    s < EPS ? start : length - s < EPS ? end : [start[0] + along[0] * s, start[1] + along[1] * s];
  const tip = (pt: Vec2): Vec2 => [pt[0] + normal[0] * depth, pt[1] + normal[1] * depth];
  const points: Ring = [];
  const roots: Root[] = [];
  for (let i = 0; i < count; i++) {
    const s = (length - span) / 2 + offset + i * pitch;
    const l = at(s);
    const r = at(s + width);
    roots.push([l, r]);
    if (l !== start) {
      points.push(l);
    }
    points.push(tip(l), tip(r));
    if (r !== end) {
      points.push(r);
    }
  }
  if (base.outline.length + points.length > 10000) {
    fail('PROFILE', '新轮廓超出工程格式的 10000 个顶点。');
  }
  base.outline.splice(edgeIndex + 1, 0, ...points);
  try {
    const profile = normalizeProfile(base);
    if (
      Math.abs(partArea(profile) - partArea(a) - count * width * depth) >
      Math.max(EPS, width * depth * count * 1e-8)
    ) {
      throw Error('插舌面积与参数不一致');
    }
    const part = { ...a, ...profile };
    const features = manualTabs(part, roots);
    return { profile, features };
  } catch (e) {
    fail('TAB_CONFLICT', '新插舌与板件边界冲突，请换边或调整位置。' + (e as Error).message);
  }
}
