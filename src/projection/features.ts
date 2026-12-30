import { EditorError, type Part, type Vec2 } from '../core/types';
import { normalizeProfile, normalizeRing, pointInRing, signedArea } from '../core/geometry';
import clip from 'polygon-clipping';
import type { Feature, Root, Ring } from './types';

export const EPS = 1e-6;
export const minus = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
export const dot = (a: Vec2, b: Vec2) => a[0] * b[0] + a[1] * b[1];
export const dist = (a: Vec2, b: Vec2) => Math.hypot(...minus(a, b));
export const mid = (a: Vec2, b: Vec2): Vec2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
export function fail(code: string, message: string, details?: unknown): never {
  throw new EditorError('PROJECTION_' + code, message, details);
}
export function nearest(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const v = minus(b, a);
  const t = Math.max(0, Math.min(1, dot(minus(p, a), v) / (dot(v, v) || 1)));
  return [a[0] + v[0] * t, a[1] + v[1] * t];
}
export function snapBoundary(p: Vec2, ring: Ring) {
  let distance = Infinity;
  let at = -1;
  let point = p;
  for (let i = 0; i < ring.length; i++) {
    const q = nearest(p, ring[i], ring[(i + 1) % ring.length]);
    const d = dist(q, p);
    if (d < distance) {
      distance = d;
      point = q;
      at = i;
    }
  }
  if (dist(point, ring[(at + 1) % ring.length]) < EPS) {
    at = (at + 1) % ring.length;
    point = ring[at];
  }
  return { at, point, distance };
}
function chain(outline: Ring, a: ReturnType<typeof snapBoundary>, b: ReturnType<typeof snapBoundary>) {
  const points = [a.point];
  for (let i = a.at; i !== b.at;) {
    i = (i + 1) % outline.length;
    if (dist(outline[i], b.point) > EPS) {
      points.push(outline[i]);
    }
  }
  points.push(b.point);
  return points;
}
export function featureAt(part: Part, root: Root, id = 'manual'): Feature {
  const outline = part.outline;
  const a = snapBoundary(root[0], outline);
  const b = snapBoundary(root[1], outline);
  if (a.distance > EPS || b.distance > EPS || dist(a.point, b.point) < EPS || a.at === b.at) {
    fail('ROOT', '请在插舌根部两侧的外轮廓上各选一点。');
  }
  const center = mid(a.point, b.point);
  if (pointInRing(center, outline) !== 1) {
    fail('ROOT', '根部连线必须穿过连续的板件材料。');
  }
  const width = dist(a.point, b.point);
  const t = minus(b.point, a.point);
  const direction: Vec2 = [t[1] / width, -t[0] / width];
  const contour = normalizeRing(chain(outline, a, b));
  const along = contour.map((p) => dot(minus(p, center), direction));
  const depth = Math.max(...along);
  if (depth < EPS || Math.min(...along) < -EPS || signedArea(contour) <= EPS) {
    fail('ROOT', '选择的轮廓跨越根部，请交换端点顺序或重新选取。');
  }
  const holes: Ring[] = [];
  for (const hole of part.holes) {
    if (hole.some((p) => pointInRing(p, contour) >= 0) || clip.intersection([contour], [hole]).length) {
      holes.push(hole);
    }
  }
  const profile = normalizeProfile({ outline: contour, holes });
  if (
    clip
      .difference([profile.outline, ...profile.holes], [part.outline, ...part.holes])
      .some((r) => Math.abs(signedArea(r[0] as Ring)) > EPS)
  ) {
    fail('ROOT', '插舌范围包含板件外部或截断了孔。');
  }
  const extents = outline.map((v) => dot(minus(v, a.point), [t[0] / width, t[1] / width]));
  return {
    id,
    root: [a.point, b.point],
    ...profile,
    center,
    direction,
    width,
    depth,
    thickness: part.thickness,
    boardSpan: Math.max(...extents) - Math.min(...extents),
    edgeDistances: [-Math.min(...extents), Math.max(...extents) - width],
  };
}
export function spaceFeatures(features: Feature[]) {
  for (const f of features) {
    const t: Vec2 = [-f.direction[1], f.direction[0]];
    let pitch = Infinity;
    let prev: Feature | undefined;
    for (const g of features) {
      if (f === g || dot(f.direction, g.direction) < 1 - 1e-7) {
        continue;
      }
      const v = minus(f.center, g.center);
      const dx = dot(v, t);
      if (Math.abs(dot(v, f.direction)) < 0.001 && dx > EPS && dx < pitch) {
        pitch = dx;
        prev = g;
      }
    }
    if (prev) {
      f.pitch = pitch;
      f.gap = pitch - (prev.width + f.width) / 2;
    }
  }
  return features;
}
/** Adjacent re-entrant corners on a common shoulder delimit a protrusion.
 * Confirm the actual material instead of relying on profile operation history. */
export function detectTabs(p: Part): Feature[] {
  const part = { ...p, ...normalizeProfile(p) };
  const o = part.outline;
  const n = o.length;
  const inside: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = minus(o[i], o[(i + n - 1) % n]);
    const b = minus(o[(i + 1) % n], o[i]);
    if (a[0] * b[1] - a[1] * b[0] < -EPS) {
      inside.push(i);
    }
  }
  const found: Feature[] = [];
  for (let k = 0; k < inside.length && inside.length >= 2; k++) {
    const i = inside[k];
    const j = inside[(k + 1) % inside.length];
    const t = minus(o[j], o[i]);
    const w = dist(o[i], o[j]);
    if (w < EPS) {
      continue;
    }
    const shoulder = (v: Vec2) => dot(v, t) > 0 && Math.abs(v[0] * t[1] - v[1] * t[0]) <= EPS * w;
    if (!shoulder(minus(o[i], o[(i + n - 1) % n])) || !shoulder(minus(o[(j + 1) % n], o[j]))) {
      continue;
    }
    try {
      found.push(featureAt(part, [o[i], o[j]], 'tab-' + i + '-' + j));
    } catch {
      /* Non-tab concavities are never guessed. */
    }
  }
  return spaceFeatures(found);
}
/** A tab edge is a directed shoulder line, in the source board's own XY plane.
 * Equal directions on different steps of a profile are separate choices. */
export interface TabEdge {
  label: string;
  direction: Vec2;
  tabIds: string[];
}
export function tabEdges(features: Feature[]): TabEdge[] {
  const rows: { first: Feature; edge: TabEdge }[] = [];
  for (const f of features) {
    const row = rows.find(
      ({ first }) =>
        dot(first.direction, f.direction) > 1 - 1e-7 &&
        f.root.every((v) => Math.abs(dot(minus(v, first.center), first.direction)) < 0.001),
    );
    if (row) {
      row.edge.tabIds.push(f.id);
      continue;
    }
    const [x, y] = f.direction;
    const horizontal = x > 0 ? '右' : '左';
    const vertical = y > 0 ? '上' : '下';
    const label =
      Math.abs(x) < 0.0005
        ? vertical + '边'
        : Math.abs(y) < 0.0005
          ? horizontal + '边'
          : horizontal + vertical + '斜边';
    rows.push({ first: f, edge: { label, direction: f.direction, tabIds: [f.id] } });
  }
  const counts = new Map<string, number>();
  for (const { edge } of rows) {
    counts.set(edge.label, (counts.get(edge.label) ?? 0) + 1);
  }
  const serial = new Map<string, number>();
  return rows.map(({ edge }) => {
    if (counts.get(edge.label) === 1) {
      return edge;
    }
    const n = (serial.get(edge.label) ?? 0) + 1;
    serial.set(edge.label, n);
    return { ...edge, label: edge.label + ' ' + n };
  });
}

export function manualTabs(p: Part, roots: Root[]) {
  const part = { ...p, ...normalizeProfile(p) };
  return spaceFeatures(roots.map((root, i) => featureAt(part, root, 'root-' + (i + 1))));
}
// Match cyclic rotations and reversed winding, independent of the order of holes.
export function sameRing(a: Ring, b: Ring) {
  if (a.length !== b.length || !a.length) {
    return false;
  }
  const j = b.findIndex((q) => dist(q, a[0]) < EPS);
  return (
    j >= 0 && [1, -1].some((s) => a.every((p, i) => dist(p, b[(j + i * s + b.length) % b.length]) < EPS))
  );
}
export function boundsOf(r: Ring) {
  const xs = r.map((v) => v[0]);
  const ys = r.map((v) => v[1]);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}
