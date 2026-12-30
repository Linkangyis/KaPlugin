import * as THREE from 'three';
import { partQuaternion } from '../core/geometry';
import { EditorError, type Diagnostic, type Part, type Project, type Vec3 } from '../core/types';
import { convexPolygons } from '../physics/colliders';
import { overlappingItems, spatialTree, visitNearestPairs, type SpatialNode } from '../core/spatial-index';

/** Numerical contact tolerance, in mm. This is NOT a material fit allowance. */
export const SOLID_TOLERANCE_MM = 0.001;
const EPS = 1e-10;
type Box = { min: Vec3; max: Vec3 };
type Edge = [Vec3, Vec3];
type Cell = {
  vertices: Vec3[];
  normals: Vec3[];
  directions: Vec3[];
  box: Box;
  edges: Edge[];
  triangles?: [Vec3, Vec3, Vec3][];
  ringSize: number;
};
type Solid = { cells: Cell[]; tree: SpatialNode<Cell>; box: Box; part: Part };
type Budget = { cellPairs: number; axisTests: number; started: number };
// A worker can inspect arbitrarily many parts without retaining every expanded solid.
// Oversize single entries are used normally but not cached; this is not a geometry limit.
const cache = new Map<Part, { signature: string; solid: Solid; weight: number }>();
let cacheWeight = 0;
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const length2 = (a: Vec3) => dot(a, a);
const emptyBox = (): Box => ({ min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
const expand = (box: Box, p: Vec3) => {
  for (let i = 0; i < 3; i++) {
    box.min[i] = Math.min(box.min[i], p[i]);
    box.max[i] = Math.max(box.max[i], p[i]);
  }
};

const boxOverlap = (a: Box, b: Box, tolerance = 0) =>
  a.min.every((v, i) => Math.min(a.max[i], b.max[i]) - Math.max(v, b.min[i]) > tolerance);
const newBudget = (): Budget => ({ cellPairs: 0, axisTests: 0, started: performance.now() });
function count(b: Budget, axis = false, cost = 1) {
  if (axis) {
    b.axisTests += cost;
  } else {
    b.cellPairs++;
  }
}
function uniqueDirections(vectors: Vec3[]): Vec3[] {
  const result: Vec3[] = [];
  const buckets = new Map<string, Vec3[]>();
  for (const vector of vectors) {
    const len = Math.sqrt(length2(vector));
    if (len < 1e-12) {
      continue;
    }
    const n = vector.map((v) => v / len) as Vec3;
    if (vectors.length < 40) {
      if (!result.some((v) => length2(cross(n, v)) < 1e-24)) {
        result.push(n);
      }
      continue;
    }
    const dominant = n.reduce((i, v, j) => (Math.abs(v) > Math.abs(n[i]) ? j : i), 0);
    if (n[dominant] < 0) {
      for (let i = 0; i < 3; i++) {
        n[i] = -n[i];
      }
    }
    const key = n.map((v) => v.toFixed(12)).join(',');
    const bucket = buckets.get(key) || [];
    // Quantization only locates potential duplicates; a cross-product check still decides.
    // Directions on bucket boundaries may be retained twice, which cannot hide a separating axis.
    if (!bucket.some((v) => length2(cross(n, v)) < 1e-24)) {
      result.push(n);
      bucket.push(n);
      buckets.set(key, bucket);
    }
  }
  return result;
}
function prepare(part: Part): Solid {
  const signature = JSON.stringify([part.outline, part.holes, part.thickness, part.position, part.rotation]);
  const existing = cache.get(part);
  if (existing?.signature === signature) {
    cache.delete(part);
    cache.set(part, existing);
    return existing.solid;
  }
  if (existing) {
    cacheWeight -= existing.weight;
    cache.delete(part);
  }
  if (
    !Number.isFinite(part.thickness) ||
    part.thickness <= 0 ||
    ![...part.position, ...part.rotation].every(Number.isFinite) ||
    [part.outline, ...part.holes].some((r) => r.some((p) => !p.every(Number.isFinite)))
  ) {
    throw new EditorError('SOLID_INVALID_GEOMETRY', `${part.code} 的实体坐标或板厚无效。`);
  }
  const quaternion = partQuaternion(part);
  const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(quaternion).toArray() as Vec3;
  const box = emptyBox();
  const polygons = convexPolygons(part);
  const cells = polygons.map((poly) => {
    const vertices = [-part.thickness / 2, part.thickness / 2].flatMap((z) =>
      poly.map(
        ([x, y]) =>
          new THREE.Vector3(x, y, z)
            .applyQuaternion(quaternion)
            .add(new THREE.Vector3(...part.position))
            .toArray() as Vec3,
      ),
    );
    if (vertices.some((v) => v.some((n) => Math.abs(n) > 1e8))) {
      throw new EditorError('SOLID_INVALID_GEOMETRY', `${part.code} 的世界坐标超出实体检查支持范围。`);
    }
    const n = poly.length;
    const cellBox = emptyBox();
    const edges: Edge[] = [];
    const edgeDirections: Vec3[] = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      edges.push(
        [vertices[i], vertices[j]],
        [vertices[i + n], vertices[j + n]],
        [vertices[i], vertices[i + n]],
      );
      edgeDirections.push(sub(vertices[j], vertices[i]));
    }
    vertices.forEach((p) => {
      expand(box, p);
      expand(cellBox, p);
    });
    return {
      vertices,
      box: cellBox,
      edges,
      ringSize: n,
      normals: uniqueDirections([normal, ...edgeDirections.map((e) => cross(e, normal))]),
      directions: uniqueDirections([normal, ...edgeDirections]),
    };
  });
  if (!cells.length) {
    throw new EditorError('SOLID_INVALID_GEOMETRY', `${part.code} 没有可检查的实体材料。`);
  }
  const solid = { part, box, cells, tree: spatialTree(cells, (c) => c.box) };
  const weight = cells.reduce((n, c) => n + c.vertices.length, 0);
  if (weight <= 150000) {
    while (cache.size && (cache.size >= 64 || cacheWeight + weight > 150000)) {
      const oldest = cache.keys().next().value!;
      cacheWeight -= cache.get(oldest)!.weight;
      cache.delete(oldest);
    }
    cache.set(part, { signature, solid, weight });
    cacheWeight += weight;
  }
  return solid;
}
function projection(cell: Cell, axis: Vec3, origin: Vec3): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const p of cell.vertices) {
    const v = (p[0] - origin[0]) * axis[0] + (p[1] - origin[1]) * axis[1] + (p[2] - origin[2]) * axis[2];
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  return [min, max];
}
function* axes(a: Cell, b: Cell): Generator<Vec3> {
  // Generate axes lazily so an early separating axis avoids both the cross-product
  // matrix allocation and the remaining projections. Per-cell sizes are bounded.
  yield* a.normals;
  yield* b.normals;
  for (const x of a.directions) {
    for (const y of b.directions) {
      const v = cross(x, y);
      const len = Math.sqrt(length2(v));
      if (len > 1e-12) {
        yield [v[0] / len, v[1] / len, v[2] / len];
      }
    }
  }
}
/** Complete polyhedral SAT: both face-normal sets and every edge cross product. */
function sat(a: Cell, b: Cell, budget: Budget): { overlap: boolean; depth: number; axis: Vec3 | null } {
  let depth = Infinity;
  let best: Vec3 | null = null;
  const origin = a.vertices[0];
  for (const axis of axes(a, b)) {
    count(budget, true, a.vertices.length + b.vertices.length);
    const [amin, amax] = projection(a, axis, origin);
    const [bmin, bmax] = projection(b, axis, origin);
    const d = Math.min(amax - bmin, bmax - amin);
    if (d < -EPS) {
      return { overlap: false, depth: 0, axis };
    }
    if (d < depth) {
      depth = Math.max(0, d);
      best = axis;
    }
  }
  return { overlap: true, depth, axis: best };
}
function triangles(cell: Cell): [Vec3, Vec3, Vec3][] {
  if (cell.triangles) {
    return cell.triangles;
  }
  const { vertices: v, ringSize: n } = cell;
  const out: [Vec3, Vec3, Vec3][] = [];
  for (let i = 1; i < n - 1; i++) {
    out.push([v[0], v[i], v[i + 1]], [v[n], v[n + i], v[n + i + 1]]);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    out.push([v[i], v[j], v[j + n]], [v[i], v[j + n], v[i + n]]);
  }
  return (cell.triangles = out.filter(([a, b, c]) => length2(cross(sub(b, a), sub(c, a))) > 1e-24));
}
function edgeDistance2(a: Edge, b: Edge): number {
  const d1 = sub(a[1], a[0]);
  const d2 = sub(b[1], b[0]);
  const r = sub(a[0], b[0]);
  const aa = dot(d1, d1);
  const e = dot(d2, d2);
  const f = dot(d2, r);
  let s = 0;
  let t = 0;
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  if (aa <= EPS && e <= EPS) {
    return length2(r);
  }
  if (aa <= EPS) {
    t = clamp(f / e);
  } else {
    const c = dot(d1, r);
    if (e <= EPS) {
      s = clamp(-c / aa);
    } else {
      const bb = dot(d1, d2);
      const den = aa * e - bb * bb;
      if (den > EPS) {
        s = clamp((bb * f - c * e) / den);
      }
      t = (bb * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / aa);
      } else if (t > 1) {
        t = 1;
        s = clamp((bb - c) / aa);
      }
    }
  }
  return length2([r[0] + s * d1[0] - t * d2[0], r[1] + s * d1[1] - t * d2[1], r[2] + s * d1[2] - t * d2[2]]);
}
/** For separated convex polyhedra a closest pair lies on vertex/face or edge/edge features. */
function distance2(a: Cell, b: Cell, budget: Budget): number {
  let best = Infinity;
  const triangle = new THREE.Triangle();
  const point = new THREE.Vector3();
  const nearest = new THREE.Vector3();
  for (const [source, target] of [
    [a, b],
    [b, a],
  ]) {
    for (const face of triangles(target)) {
      triangle.set(
        new THREE.Vector3(...face[0]),
        new THREE.Vector3(...face[1]),
        new THREE.Vector3(...face[2]),
      );
      for (const v of source.vertices) {
        count(budget, true);
        triangle.closestPointToPoint(point.set(...v), nearest);
        best = Math.min(best, point.distanceToSquared(nearest));
      }
    }
  }
  for (const x of a.edges) {
    for (const y of b.edges) {
      count(budget, true);
      best = Math.min(best, edgeDistance2(x, y));
    }
  }
  return best;
}
export interface SolidPairResult {
  intersects: boolean;
  penetrationMm: number;
  distanceMm: number;
  contact: boolean;
  axis: Vec3 | null;
}
/** True material-to-material distance; holes and edge notches remain empty. Does not grant a connection. */
export function inspectSolidPair(
  a: Part,
  b: Part,
  options: { contactToleranceMm?: number } = {},
): SolidPairResult {
  const contactTolerance = options.contactToleranceMm ?? 0.2;
  if (!Number.isFinite(contactTolerance) || contactTolerance < 0) {
    throw new EditorError('SOLID_INVALID_OPTIONS', '实体接触容差必须是非负有限数。');
  }
  const aa = prepare(a);
  const bb = prepare(b);
  const budget = newBudget();
  let distanceSquared = Infinity;
  let penetrationMm = 0;
  let axis: Vec3 | null = null;
  visitNearestPairs(
    aa.tree,
    bb.tree,
    (c) => c.box,
    () => distanceSquared,
    (x, y) => {
      count(budget);
      const result = sat(x, y, budget);
      if (result.overlap) {
        distanceSquared = 0;
        if (result.depth > penetrationMm) {
          penetrationMm = result.depth;
          axis = result.axis;
        }
      } else if (distanceSquared > 0) {
        distanceSquared = Math.min(distanceSquared, distance2(x, y, budget));
      }
    },
  );
  const distanceMm = Math.sqrt(distanceSquared);
  return {
    intersects: penetrationMm > SOLID_TOLERANCE_MM,
    penetrationMm,
    distanceMm,
    contact: distanceMm <= contactTolerance + EPS,
    axis,
  };
}
export interface SolidIntersection {
  partA: string;
  partB: string;
  codeA: string;
  codeB: string;
  nameA: string;
  nameB: string;
  moduleA: string | null;
  moduleB: string | null;
  penetrationMm: number;
  axis: Vec3 | null;
}
export interface SolidInspection {
  status: 'passed' | 'failed' | 'error';
  pairs: SolidIntersection[];
  intersectionPairCount: number;
  omittedPairCount: number;
  affectedPartIds: string[];
  diagnostics: Diagnostic[];
  partCount: number;
  candidatePairCount: number;
  convexPairTests: number;
  toleranceMm: number;
  maxPenetrationMm?: number;
  elapsedMs: number;
}
export function solidInspectionSummary(result: SolidInspection): string {
  return `${result.intersectionPairCount ?? result.pairs.length} 对实体穿插，含胶接组内部${result.omittedPairCount ? `；${result.status === 'error' ? '已检查部分中' : '检测已全部完成，'}报告显示前 ${result.pairs.length} 对，其余 ${result.omittedPairCount} 对同样计入不通过` : ''}${result.status === 'error' ? '；检测未完成，不能视为通过' : ''}`;
}
/** Deterministic millimetre-scale solid intersection check; hidden/locked/glued pieces are all checked. */
export function inspectSolidIntersections(
  project: Pick<Project, 'parts'>,
  onProgress: (ratio: number, message: string) => void = () => {},
  options: { toleranceMm?: number } = {},
): SolidInspection {
  const toleranceMm = options.toleranceMm ?? SOLID_TOLERANCE_MM;
  const budget = newBudget();
  const affected = new Set<string>();
  const result: SolidInspection = {
    status: 'passed',
    pairs: [],
    intersectionPairCount: 0,
    omittedPairCount: 0,
    affectedPartIds: [],
    diagnostics: [],
    partCount: project.parts.length,
    candidatePairCount: 0,
    convexPairTests: 0,
    toleranceMm,
    maxPenetrationMm: 0,
    elapsedMs: 0,
  };
  try {
    if (!Number.isFinite(toleranceMm) || toleranceMm < 0) {
      throw new EditorError('SOLID_INVALID_OPTIONS', '实体检查容差必须是非负有限数。');
    }
    // Validate every solid, but retain only lightweight boxes in the project hierarchy.
    const entries = project.parts.map((part, index) => {
      const solid = prepare(part);
      onProgress(
        (0.3 * (index + 1)) / project.parts.length,
        `建立实体空间索引 ${index + 1}/${project.parts.length}`,
      );
      return { part, box: solid.box, index };
    });
    const tree = spatialTree(entries, (e) => e.box);
    for (const entry of entries) {
      for (const candidate of overlappingItems(tree, entry.box, (e) => e.box, toleranceMm)) {
        if (candidate.index <= entry.index || !boxOverlap(entry.box, candidate.box, toleranceMm)) {
          continue;
        }
        const a = prepare(entry.part);
        const b = prepare(candidate.part);
        result.candidatePairCount++;
        let depth = 0;
        let axis: Vec3 | null = null;
        for (const x of a.cells) {
          for (const y of overlappingItems(b.tree, x.box, (c) => c.box, toleranceMm)) {
            count(budget);
            if (!boxOverlap(x.box, y.box, toleranceMm)) {
              continue;
            }
            const pair = sat(x, y, budget);
            if (pair.overlap && pair.depth > depth) {
              depth = pair.depth;
              axis = pair.axis;
            }
          }
        }
        result.maxPenetrationMm = Math.max(result.maxPenetrationMm!, depth);
        if (depth > toleranceMm) {
          result.intersectionPairCount++;
          affected.add(a.part.id);
          affected.add(b.part.id);
          // Full testing continues, but an invalid scene with N coincident pieces must not
          // allocate O(N²) diagnostic strings. All affected pieces and the exact count remain.
          if (result.pairs.length >= 2000) {
            result.omittedPairCount++;
            continue;
          }
          const pair: SolidIntersection = {
            partA: a.part.id,
            partB: b.part.id,
            codeA: a.part.code,
            codeB: b.part.code,
            nameA: a.part.name,
            nameB: b.part.name,
            moduleA: a.part.moduleId,
            moduleB: b.part.moduleId,
            penetrationMm: depth,
            axis,
          };
          result.pairs.push(pair);
          result.diagnostics.push({
            severity: 'error',
            code: 'SOLID_INTERSECTION',
            partId: a.part.id,
            relatedPartId: b.part.id,
            moduleId: a.part.moduleId ?? undefined,
            message: `${a.part.code}「${a.part.name}」与 ${b.part.code}「${b.part.name}」的材料实体穿模（凸单元穿透深度 ${depth.toFixed(3)} mm）。请调整位置或在实际轮廓中开孔／开槽；胶接和分组不能豁免实体碰撞。`,
          });
        }
      }
      onProgress(
        0.3 + (0.7 * (entry.index + 1)) / entries.length,
        `实体穿模检查 ${entry.index + 1}/${entries.length}（${result.candidatePairCount} 对候选）`,
      );
    }
    result.status = result.intersectionPairCount ? 'failed' : 'passed';
  } catch (error) {
    result.status = 'error';
    const e = error as { code?: string; message?: string };
    result.diagnostics.push({
      severity: 'error',
      code: e.code || 'SOLID_INSPECTION_ERROR',
      message: `实体穿模检查未完成：${e.message || String(error)}`,
    });
  }
  result.affectedPartIds = [...affected];
  if (result.omittedPairCount) {
    result.diagnostics.push({
      severity: 'error',
      code: 'SOLID_INTERSECTION_SUMMARY',
      message: `${result.status === 'error' ? '检查中止，已检查部分' : '已完成全部实体对检查，共'}发现 ${result.intersectionPairCount} 对穿模，涉及 ${affected.size} 片。为控制报告内存保留前 ${result.pairs.length} 对明细，其余 ${result.omittedPairCount} 对计入失败；所有涉及片件见 affectedPartIds。`,
    });
  }
  result.convexPairTests = budget.cellPairs;
  result.elapsedMs = performance.now() - budget.started;
  return result;
}
export interface SolidSweepResult {
  intersects: boolean;
  firstT: number | null;
  lastT: number | null;
  intervals: { firstT: number; lastT: number }[];
}
/** Continuous translation, t=0 at startOffset and t=1 at endOffset. Rotation remains the part's final rotation. */
export function sweepSolidPair(
  movingPart: Part,
  fixedPart: Part,
  startOffset: Vec3,
  endOffset: Vec3 = [0, 0, 0],
): SolidSweepResult {
  if (![...startOffset, ...endOffset].every(Number.isFinite)) {
    throw new EditorError('SOLID_INVALID_OPTIONS', '装配扫掠位移必须是有限数。');
  }
  const a = prepare(movingPart);
  const b = prepare(fixedPart);
  const delta = sub(endOffset, startOffset);
  const budget = newBudget();
  const intervals: SolidSweepResult['intervals'] = [];
  for (const x of a.cells) {
    const swept = emptyBox();
    for (const v of [x.box.min, x.box.max]) {
      expand(swept, add(v, startOffset));
      expand(swept, add(v, endOffset));
    }
    for (const y of overlappingItems(b.tree, swept, (c) => c.box, SOLID_TOLERANCE_MM)) {
      count(budget);
      if (!boxOverlap(swept, y.box, SOLID_TOLERANCE_MM)) {
        continue;
      }
      let enter = 0;
      let leave = 1;
      const origin = x.vertices[0];
      for (const axis of axes(x, y)) {
        count(budget, true, x.vertices.length + y.vertices.length);
        const [amin, amax] = projection(x, axis, origin);
        const [bmin, bmax] = projection(y, axis, origin);
        const offset = dot(startOffset, axis);
        const speed = dot(delta, axis);
        const low = bmin + SOLID_TOLERANCE_MM - (amax + offset);
        const high = bmax - SOLID_TOLERANCE_MM - (amin + offset);
        if (Math.abs(speed) < EPS) {
          if (low >= 0 || high <= 0) {
            enter = 1;
            leave = 0;
            break;
          }
        } else {
          const ta = low / speed;
          const tb = high / speed;
          enter = Math.max(enter, Math.min(ta, tb));
          leave = Math.min(leave, Math.max(ta, tb));
          if (enter >= leave) {
            break;
          }
        }
      }
      if (enter < leave && leave > 0 && enter < 1) {
        intervals.push({ firstT: Math.max(0, enter), lastT: Math.min(1, leave) });
      }
    }
  }
  intervals.sort((a, b) => a.firstT - b.firstT);
  const merged: typeof intervals = [];
  for (const interval of intervals) {
    const prev = merged.at(-1);
    if (prev && interval.firstT <= prev.lastT + EPS) {
      prev.lastT = Math.max(prev.lastT, interval.lastT);
    } else {
      merged.push({ ...interval });
    }
  }
  return {
    intersects: merged.length > 0,
    firstT: merged[0]?.firstT ?? null,
    lastT: merged.at(-1)?.lastT ?? null,
    intervals: merged,
  };
}
