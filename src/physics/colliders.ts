import * as THREE from 'three';
import { normalizeProfile } from '../core/geometry';
import type { Vec2 } from '../core/types';
import type { PhysicsPart } from './types';

const signedArea = (p: Vec2[]) =>
  p.reduce((v, a, i) => {
    const b = p[(i + 1) % p.length];
    return v + a[0] * b[1] - b[0] * a[1];
  }, 0) / 2;
const area = (p: Vec2[]) => Math.abs(signedArea(p));
function convex(ring: Vec2[]) {
  let sign = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const c = ring[(i + 2) % ring.length];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cross) < 1e-10) {
      continue;
    }
    const next = Math.sign(cross);
    if (sign && next !== sign) {
      return false;
    }
    sign = next;
  }
  return sign !== 0;
}
/** Merge only neighboring triangles whose exact union is convex. No hull may bridge a hole/notch. */
function mergeConvex(triangles: number[][], points: Vec2[]): Vec2[][] {
  const polygons = new Map<number, number[]>();
  const edges = new Map<string, number>();
  const queue: Array<[number, number]> = [];
  const key = (a: number, b: number) => a + ':' + b;
  const add = (id: number, ring: number[]) => {
    polygons.set(id, ring);
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      edges.set(key(a, b), id);
      queue.push([a, b]);
    }
  };
  const remove = (ring: number[]) => {
    for (let i = 0; i < ring.length; i++) {
      edges.delete(key(ring[i], ring[(i + 1) % ring.length]));
    }
  };
  triangles.forEach((t, id) => add(id, signedArea(t.map((i) => points[i])) < 0 ? [...t].reverse() : t));
  for (let head = 0; head < queue.length; head++) {
    const [a, b] = queue[head];
    const aId = edges.get(key(a, b));
    const bId = edges.get(key(b, a));
    if (aId === undefined || bId === undefined || aId === bId) {
      continue;
    }
    const pa = polygons.get(aId)!;
    const pb = polygons.get(bId)!;
    if (pa.length + pb.length > 34) {
      continue;
    }
    const ia = pa.indexOf(a);
    const ib = pb.indexOf(b);
    const joined = Array.from({ length: pa.length }, (_, i) => pa[(ia + 1 + i) % pa.length]).concat(
      Array.from({ length: pb.length - 2 }, (_, i) => pb[(ib + 2 + i) % pb.length]),
    );
    if (new Set(joined).size !== joined.length || !convex(joined.map((i) => points[i]))) {
      continue;
    }
    remove(pa);
    remove(pb);
    polygons.delete(bId);
    add(aId, joined);
  }
  return [...polygons.values()].map((ring) => ring.map((i) => points[i]));
}
export function convexPolygons(part: PhysicsPart): Vec2[][] {
  const profile = normalizeProfile(part);
  let polygons: Vec2[][];
  if (!profile.holes.length && convex(profile.outline)) {
    polygons = [profile.outline];
  } else {
    const outer = profile.outline.map((p) => new THREE.Vector2(...p));
    const holes = profile.holes.map((h) => h.map((p) => new THREE.Vector2(...p)));
    const all = [...outer, ...holes.flat()].map((p) => [p.x, p.y] as Vec2);
    polygons = mergeConvex(THREE.ShapeUtils.triangulateShape(outer, holes), all);
  }
  const expected = area(profile.outline) - profile.holes.reduce((n, h) => n + area(h), 0);
  const covered = polygons.reduce((n, p) => n + area(p), 0);
  if (Math.abs(covered - expected) > Math.max(1e-5, expected * 1e-6)) {
    throw Object.assign(new Error(`${part.code} 的物理分解面积与真实纸片不一致`), {
      code: 'PHYSICS_COLLIDER_ERROR',
    });
  }
  // Bound per-cell work, not the product size. Every diagonal partitions the exact convex
  // polygon, retaining every original vertex; no simplification, hull of holes or notch fill.
  const cells: Vec2[][] = [];
  const pending = polygons.filter((p) => area(p) > 1e-10);
  while (pending.length) {
    const polygon = pending.pop()!;
    if (area(polygon) <= 1e-10) {
      continue;
    }
    if (polygon.length <= 24) {
      cells.push(polygon);
      continue;
    }
    const mid = Math.floor(polygon.length / 2);
    pending.push(polygon.slice(0, mid + 1), [polygon[0], ...polygon.slice(mid)]);
  }
  return cells;
}
/** Preserve the caller's length scale; the production solver uses millimetres. */
export function convexPrisms(part: PhysicsPart, unitsPerMm = 0.001): Float32Array[] {
  return convexPolygons(part).map(
    (poly) =>
      new Float32Array(
        [-part.thickness / 2, part.thickness / 2].flatMap((z) =>
          poly.flatMap((p) => [p[0] * unitsPerMm, p[1] * unitsPerMm, z * unitsPerMm]),
        ),
      ),
  );
}
