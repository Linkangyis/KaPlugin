import * as T from 'three';
import clip from 'polygon-clipping';
import Clipper from 'clipper-lib';
import { partMatrix, partQuaternion, normalizeRing, signedArea, pointInRing } from '../core/geometry';
import type { Part, Vec2, Vec3 } from '../core/types';
import { convexPolygons } from '../physics/colliders';
import type { Feature, Placement, Pose, Ring, TabSection } from './types';
import { EPS, minus, fail } from './features';

const rad = T.MathUtils.degToRad;
const V = (v: Vec3) => new T.Vector3(...v);
const pose = (m: T.Matrix4): Pose => {
  const e = new T.Euler().setFromRotationMatrix(m, 'XYZ');
  return {
    position: new T.Vector3().setFromMatrixPosition(m).toArray(),
    rotation: [e.x, e.y, e.z].map((angle) => T.MathUtils.radToDeg(angle) || 0) as Vec3,
  };
};
export function relativePose(a: Pose, b: Pose) {
  return pose(partMatrix(b).invert().multiply(partMatrix(a)));
}
export function worldPose(relative: Pose, b: Pose) {
  return pose(partMatrix(b).multiply(partMatrix(relative)));
}
export function aligned(a: Pose, b: Pose) {
  return (
    V(a.position).distanceTo(V(b.position)) < 0.001 && partQuaternion(a).angleTo(partQuaternion(b)) < 1e-6
  );
}
/** Rotate the actual feature basis. The picked point is at the receiver's mid-plane.
 * Leave room for the leading corner of the shoulder when inclined. */
export function positionTabs(a: Part, b: Part, features: Feature[], placement: Placement): Pose {
  const first = features[0];
  const angle = rad(placement.inclination ?? 90);
  const yaw = rad(placement.rotation ?? 0);
  const side = placement.face === 'back' ? -1 : 1;
  const lean = placement.reverse ? -1 : 1;
  if (!(angle > 0 && angle <= Math.PI / 2)) {
    fail('ANGLE', '倾角必须大于 0° 且不超过 90°。');
  }
  const forward = new T.Vector3(...first.direction, 0);
  const edge = new T.Vector3(-forward.y, forward.x, 0);
  const tangent = new T.Vector3(Math.cos(yaw), Math.sin(yaw), 0);
  const insertion = new T.Vector3(
    lean * tangent.y * Math.cos(angle),
    -lean * tangent.x * Math.cos(angle),
    -side * Math.sin(angle),
  );
  const normal = insertion.clone().cross(tangent);
  const transform = new T.Matrix4()
    .makeBasis(insertion, tangent, normal)
    .multiply(new T.Matrix4().makeBasis(forward, edge, new T.Vector3(0, 0, 1)).transpose());
  const ends = features.flatMap((f) => f.root.map((p) => edge.dot(new T.Vector3(...p, 0))));
  const origin = new T.Vector3(...first.center, 0);
  origin.addScaledVector(edge, (Math.min(...ends) + Math.max(...ends)) / 2 - edge.dot(origin));
  const travel = (b.thickness / 2 + (Math.abs(normal.z) * a.thickness) / 2) / Math.sin(angle);
  const target = new T.Vector3(...placement.point, 0).addScaledVector(insertion, -travel);
  transform.setPosition(target.sub(origin.applyMatrix4(transform)));
  return pose(transform);
}
/** Convert a current or linked pose back to the same controls used by the trial view.
 * Host coordinates remain unmirrored even when the selected face is the back. */
export function describePose(relative: Pose, features: Feature[]): Placement | undefined {
  if (!features.length) {
    return;
  }
  const matrix = partMatrix(relative);
  const d = new T.Vector3(...features[0].direction, 0).transformDirection(matrix);
  const t = new T.Vector3(-features[0].direction[1], features[0].direction[0], 0).transformDirection(matrix);
  if (Math.abs(d.z) < EPS || Math.abs(t.z) > EPS) {
    return;
  }
  const root = new T.Vector3(...features[0].center, 0).applyMatrix4(matrix);
  const range = features.flatMap((f) =>
    f.root.map((pt) => new T.Vector3(...pt, 0).applyMatrix4(matrix).dot(t)),
  );
  root.addScaledVector(t, (Math.min(...range) + Math.max(...range)) / 2 - root.dot(t));
  root.addScaledVector(d, -root.z / d.z);
  return {
    point: [root.x, root.y],
    face: d.z < 0 ? 'front' : 'back',
    inclination: T.MathUtils.radToDeg(Math.asin(Math.min(1, Math.abs(d.z)))),
    rotation: T.MathUtils.radToDeg(Math.atan2(t.y, t.x)),
    reverse: d.x * t.y - d.y * t.x < -EPS,
  };
}
function convexHull(points: Vec2[]): Ring {
  const pts = points.map(([x, y]) => [Math.round(x * 1e8) / 1e8, Math.round(y * 1e8) / 1e8] as Vec2);
  pts.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const half = (list: Ring) => {
    const out: Ring = [];
    for (const p of list) {
      while (out.length >= 2) {
        const v = minus(out.at(-1)!, out.at(-2)!);
        const w = minus(p, out.at(-1)!);
        if (v[0] * w[1] - v[1] * w[0] > 1e-10) {
          break;
        }
        out.pop();
      }
      out.push(p);
    }
    return out.slice(0, -1);
  };
  const ring = [...half(pts), ...half(pts.reverse())];
  return ring.length >= 3 && Math.abs(signedArea(ring)) > 1e-9 ? ring : [];
}
type Prism = { points: T.Vector3[]; edges: [number, number][] };
function prism(ring: Ring, thickness: number, matrix: T.Matrix4): Prism {
  const points = [-1, 1].flatMap((sign) =>
    ring.map((p) => new T.Vector3(...p, (sign * thickness) / 2).applyMatrix4(matrix)),
  );
  const edges: [number, number][] = [];
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    edges.push([i, j], [i + n, j + n], [i, i + n]);
  }
  return { points, edges };
}
function swept(cell: Prism, offset: T.Vector3): Prism {
  const { points, edges } = cell;
  const n = points.length;
  return {
    points: points.concat(points.map((p) => p.clone().add(offset))),
    edges: edges.concat(
      edges.map(([a, b]) => [a + n, b + n]),
      points.map((_, i) => [i, i + n]),
    ),
  };
}
// Cut the edges of each convex prism at BOTH limits before projecting onto B.
// Clipping the whole nonconvex board as a single hull would fill all the gaps.
function between(cells: Prism[], lo: number, hi: number) {
  const polygons: clip.Polygon[] = [];
  for (const { points, edges } of cells) {
    // A shoulder resting on the outside face occupies zero volume in the
    // slab. A face-only contact must never join neighboring projected slots.
    if (hi > lo && (points.every((v) => v.z <= lo + 1e-9) || points.every((v) => v.z >= hi - 1e-9))) {
      continue;
    }
    const xy: Vec2[] = points.filter((p) => p.z >= lo - 1e-8 && p.z <= hi + 1e-8).map((p) => [p.x, p.y]);
    for (const [i, j] of edges) {
      const a = points[i];
      const b = points[j];
      if (Math.abs(b.z - a.z) < 1e-12) {
        continue;
      }
      for (const z of lo === hi ? [lo] : [lo, hi]) {
        const t = (z - a.z) / (b.z - a.z);
        if (t > 0 && t < 1) {
          xy.push([a.x + t * (b.x - a.x), a.y + t * (b.y - a.y)]);
        }
      }
    }
    const hull = convexHull(xy);
    if (hull.length) {
      polygons.push([hull]);
    }
  }
  if (!polygons.length) {
    return [];
  }
  return clip
    .union(polygons[0], ...polygons.slice(1))
    .map((loops) => loops.map((r) => normalizeRing(r as Ring)));
}
function enlarge(ring: Ring, total: number) {
  if (!total) {
    return ring;
  }
  const scale = 10000;
  const offset = new Clipper.ClipperOffset(2, 0.02 * scale);
  const result: any[] = [];
  const path = ring.map(([x, y]) => ({ X: Math.round(x * scale), Y: Math.round(y * scale) }));
  if (!Clipper.Clipper.Orientation(path)) {
    path.reverse();
  }
  offset.AddPath(path, Clipper.JoinType.jtMiter, Clipper.EndType.etClosedPolygon);
  offset.Execute(result, (total * scale) / 2);
  if (result.length !== 1) {
    fail('OFFSET', '增加间隙会改变孔槽拓扑，请调整间隙或根部。');
  }
  return normalizeRing(result[0].map((p: any) => [p.X / scale, p.Y / scale]));
}
/** Arbitrary board slice, independent of tab recognition, for measurement tools. */
export function materialSection(a: Part, b: Part, fraction: number) {
  if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) {
    fail('SECTION', '剖切比例应在 0 到 1 之间。');
  }
  const transform = partMatrix(b).invert().multiply(partMatrix(a));
  const cells = convexPolygons(a).map((r) => prism(r, a.thickness, transform));
  const h = b.thickness / 2;
  const z = (1 - 2 * fraction) * h;
  return { z, section: between(cells, z, z), envelope: between(cells, -h, h) };
}
export function sectionFor(
  a: Part,
  b: Part,
  relative: Pose,
  feature: Feature,
  clearance: number,
  relief = false,
  fraction = 0.5,
): TabSection {
  const matrix = partMatrix(relative);
  const insert = new T.Vector3(...feature.direction, 0).transformDirection(matrix);
  const normal = new T.Vector3(0, 0, 1).transformDirection(matrix);
  if (Math.abs(insert.z) < 1e-6) {
    fail('PARALLEL', '插舌方向与承接面平行。请改用试装定位，或选择朝向承接板的插舌。');
  }
  const h = b.thickness / 2;
  const side = insert.z < 0 ? 1 : -1;
  const cells = convexPolygons({ ...a, outline: feature.outline, holes: feature.holes }).map((r) =>
    prism(r, a.thickness, matrix),
  );
  const sliceAt = (z: number) => between(cells, z, z).flat();
  const entry = sliceAt(h * side);
  const exit = sliceAt(-h * side);
  const middle = sliceAt(0);
  const slice = fraction === 0.5 ? middle : sliceAt((1 - 2 * fraction) * h * side);
  const full = between(cells, -h, h);
  const reach = Math.max(0, ...cells.flatMap((c) => c.points.map((p) => h - side * p.z)));
  const offset = insert.clone().multiplyScalar(-(reach + 0.01) / Math.abs(insert.z));
  const sweep = between(
    cells.map((c) => swept(c, offset)),
    -h,
    h,
  );
  const source = relief ? sweep : full;
  if (source.some((p) => p.length > 1)) {
    fail('ISLAND', '投影会留下悬空内岛，请重新选择根部或确认沿装入方向让位。');
  }
  const cuts = source.map(([r]) => enlarge(r, clearance));
  // Find an interior material point near the mid-plane for joint and tutorial leaders.
  const root = new T.Vector3(...feature.center, 0).applyMatrix4(matrix);
  const at = root.clone().addScaledVector(insert, -root.z / insert.z);
  let anchor = at.clone().applyMatrix4(matrix.clone().invert());
  const xy: Vec2 = [anchor.x, anchor.y];
  if (pointInRing(xy, feature.outline) !== 1 || feature.holes.some((h) => pointInRing(xy, h) >= 0)) {
    const best = cells
      .map((c) => c.points.reduce((acc, v) => acc.add(v), new T.Vector3()).divideScalar(c.points.length))
      .sort((p, q) => Math.abs(p.z) - Math.abs(q.z))[0];
    anchor = best.clone().applyMatrix4(matrix.clone().invert());
  }
  const tips = feature.outline.map((p) => new T.Vector3(...p, 0).applyMatrix4(matrix));
  const ordered = tips.map((p) => side * p.z);
  const through =
    !!entry.length &&
    !!exit.length &&
    !!middle.length &&
    Math.min(...ordered) + (Math.abs(normal.z) * a.thickness) / 2 <= -h + EPS;
  return {
    feature,
    entry,
    exit,
    middle,
    slice,
    envelope: full.flat(),
    sweep: sweep.flat(),
    cuts,
    through,
    face: side === 1 ? 'front' : 'back',
    angle: T.MathUtils.radToDeg(Math.acos(Math.min(1, Math.abs(normal.z)))),
    insertion: insert.toArray(),
    anchorA: anchor.toArray(),
    anchorB: anchor.clone().applyMatrix4(matrix).toArray(),
  };
}
export function shoulderProblem(a: Part, b: Part, pose: Pose, slot: TabSection) {
  const side = slot.face === 'front' ? 1 : -1;
  const transform = partMatrix(pose);
  const z = slot.feature.root.flatMap((p) =>
    [-1, 1].map((sign) => new T.Vector3(...p, (sign * a.thickness) / 2).applyMatrix4(transform).z * side),
  );
  const gap = Math.min(...z) - b.thickness / 2;
  if (Math.abs(gap) > 0.05) {
    return gap > 0
      ? '插舌根部离承接面 ' + gap.toFixed(3) + ' mm，请调整摆放。'
      : '插舌根部越过承接面 ' + (-gap).toFixed(3) + ' mm，请复核板肩。';
  }
}
export function insertionOffset(a: Part, b: Part, relative: Pose, section: TabSection) {
  const vector = V(section.insertion);
  const side = section.face === 'front' ? 1 : -1;
  const matrix = partMatrix(relative);
  let reach = 0;
  for (const p of a.outline) {
    for (const s of [-1, 1]) {
      const z = new T.Vector3(...p, (s * a.thickness) / 2).applyMatrix4(matrix).z;
      reach = Math.max(reach, b.thickness / 2 - z * side);
    }
  }
  const distance = (reach + Math.max(3, b.thickness)) / Math.abs(vector.z);
  return { distance, offset: vector.multiplyScalar(-distance).applyQuaternion(partQuaternion(b)).toArray() };
}
