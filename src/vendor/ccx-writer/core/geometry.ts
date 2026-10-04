// Native port of ccx_writer/libgeom.py, libcairo.py and _cairo_fixed.py.
// Copyright (C) 2011-2018 Ihor E. Novikov; 2026 SharkFoto.
// SPDX-License-Identifier: AGPL-3.0-or-later
// Preserve arithmetic ordering: the bounding box controls all exported coordinates.
import { ValueError } from './errors.js';

export type Point = [number, number];
export type CurvePoint = [Point, Point, Point, number];
export type PathPoint = Point | CurvePoint;
export type Path = [Point, PathPoint[], number];
export type Trafo = [number, number, number, number, number, number];
export type BBox = [number, number, number, number];
export const NORMAL_TRAFO: Trafo = [1, 0, 0, 1, 0, 0];
export const PATH_MOVE_TO = 0, PATH_LINE_TO = 1, PATH_CURVE_TO = 2, PATH_CLOSE_PATH = 3;
export const CAIRO_PATH_MOVE_TO = PATH_MOVE_TO, CAIRO_PATH_LINE_TO = PATH_LINE_TO;
export const CAIRO_PATH_CURVE_TO = PATH_CURVE_TO, CAIRO_PATH_CLOSE_PATH = PATH_CLOSE_PATH;
const MAGIC_NUMBER_FIXED = 26388279066624;
const ieee = new DataView(new ArrayBuffer(8));

export function fixed_from_double(value: number): number {
  ieee.setFloat64(0, value + MAGIC_NUMBER_FIXED, true);
  return ieee.getInt32(0, true);
}
export function fixed_to_double(value: number): number { return value / 256; }

/** Python 2 round: round the exact binary value to decimal, with ties away from zero. */
export function py2round(value: number, ndigits = 0): number {
  if (!Number.isFinite(value) || value === 0 || ndigits > 323) return value;
  if (ndigits < -308) return 0 * value;
  ndigits = Math.trunc(ndigits);
  const negative = value < 0;
  ieee.setFloat64(0, Math.abs(value), false);
  const bits = ieee.getBigUint64(0, false);
  const exponent = Number((bits >> 52n) & 0x7ffn);
  let numerator = bits & ((1n << 52n) - 1n);
  if (exponent !== 0) numerator += 1n << 52n;
  const binaryExponent = exponent === 0 ? -1074 : exponent - 1023 - 52;
  let denominator = 1n;
  if (binaryExponent >= 0) numerator <<= BigInt(binaryExponent);
  else denominator <<= BigInt(-binaryExponent);
  if (ndigits >= 0) numerator *= 10n ** BigInt(ndigits);
  else denominator *= 10n ** BigInt(-ndigits);
  let integral = numerator / denominator;
  if ((numerator % denominator) * 2n >= denominator) integral += 1n;
  const result = Number(`${integral}e${-ndigits}`);
  return negative ? -result : result;
}
export const _py2round_ndigits = py2round;

function box_add_point(box: BBox, x: number, y: number): void {
  if (x < box[0]) box[0] = x; else if (x > box[2]) box[2] = x;
  if (y < box[1]) box[1] = y; else if (y > box[3]) box[3] = y;
}
function box_contains_point(box: BBox, x: number, y: number): boolean {
  return box[0] <= x && x <= box[2] && box[1] <= y && y <= box[3];
}
function find_extremes(a: number, b: number, c: number, t: number[]): void {
  const add = (t0: number): void => { if (0 < t0 && t0 < 1) t.push(t0); };
  if (a === 0) { if (b !== 0) add(-c / (2 * b)); }
  else {
    const b2 = b * b, delta = b2 - a * c;
    if (delta > 0) {
      const ab2 = 2 * a * b;
      let feasible: boolean;
      if (ab2 >= 0) feasible = delta > b2 && delta < a * a + b2 + ab2;
      else if (-b / a >= 1) feasible = delta < b2 && delta > a * a + b2 + ab2;
      else feasible = delta < b2 || delta < a * a + b2 + ab2;
      if (feasible) {
        const sqrtDelta = Math.sqrt(delta);
        add((-b - sqrtDelta) / a); add((-b + sqrtDelta) / a);
      }
    } else if (delta === 0) add(-b / a);
  }
}
function spline_bound(box: BBox, p0: Point, p1: Point, p2: Point, p3: Point): void {
  const x0 = fixed_to_double(p0[0]), y0 = fixed_to_double(p0[1]);
  const x1 = fixed_to_double(p1[0]), y1 = fixed_to_double(p1[1]);
  const x2 = fixed_to_double(p2[0]), y2 = fixed_to_double(p2[1]);
  const x3 = fixed_to_double(p3[0]), y3 = fixed_to_double(p3[1]);
  const t: number[] = [];
  find_extremes(-x0 + 3 * x1 - 3 * x2 + x3, x0 - 2 * x1 + x2, -x0 + x1, t);
  find_extremes(-y0 + 3 * y1 - 3 * y2 + y3, y0 - 2 * y1 + y2, -y0 + y1, t);
  box_add_point(box, p0[0], p0[1]);
  for (const t10 of t) {
    const t01 = 1 - t10, t20 = t10 * t10, t02 = t01 * t01;
    const t30 = t20 * t10, t213 = t20 * t01 * 3, t123 = t10 * t02 * 3, t03 = t01 * t02;
    const x = x0 * t03 + x1 * t123 + x2 * t213 + x3 * t30;
    const y = y0 * t03 + y1 * t123 + y2 * t213 + y3 * t30;
    box_add_point(box, fixed_from_double(x), fixed_from_double(y));
  }
  box_add_point(box, p3[0], p3[1]);
}
function box_add_curve_to(box: BBox, a: Point, b: Point, c: Point, d: Point): void {
  box_add_point(box, d[0], d[1]);
  if (!box_contains_point(box, b[0], b[1]) || !box_contains_point(box, c[0], c[1])) {
    spline_bound(box, a, b, c, d);
  }
}

/** Cairo 1.15.10 fixed path semantics, including delayed moves and coalescing lines. */
export class FixedPath {
  ops: [number, number][] = [];
  points: Point[] = [];
  current_point: Point = [0, 0];
  last_move_point: Point = [0, 0];
  has_current_point = false;
  needs_move_to = true;
  has_extents = false;
  extents: BBox = [0, 0, 0, 0];
  init(): void {
    this.ops = []; this.points = []; this.current_point = [0, 0]; this.last_move_point = [0, 0];
    this.has_current_point = false; this.needs_move_to = true; this.has_extents = false;
    this.extents = [0, 0, 0, 0];
  }
  private last_op(): number | undefined { return this.ops.at(-1)?.[0]; }
  private drop_line_to(): void { this.ops.pop(); this.points.pop(); }
  private add(op: number, points: Point[]): void { this.ops.push([op, points.length]); this.points.push(...points); }
  new_sub_path(): void { this.needs_move_to = true; this.has_current_point = false; }
  move_to(x: number, y: number): void {
    this.new_sub_path(); this.has_current_point = true;
    this.current_point = [x, y]; this.last_move_point = this.current_point;
  }
  private move_to_apply(): void {
    if (!this.needs_move_to) return;
    this.needs_move_to = false;
    const [cx, cy] = this.current_point;
    if (this.has_extents) box_add_point(this.extents, cx, cy);
    else { this.extents = [cx, cy, cx, cy]; this.has_extents = true; }
    this.last_move_point = this.current_point;
    this.add(PATH_MOVE_TO, [this.current_point]);
  }
  line_to(x: number, y: number): void {
    if (!this.has_current_point) return this.move_to(x, y);
    this.move_to_apply();
    if (this.last_op() !== PATH_MOVE_TO && x === this.current_point[0] && y === this.current_point[1]) return;
    if (this.last_op() === PATH_LINE_TO) {
      const p = this.points[this.points.length - 2], cp = this.current_point;
      if (p[0] === cp[0] && p[1] === cp[1]) this.drop_line_to();
      else {
        // Python's integers retain every bit. BigInt avoids losing 64-bit slope products.
        const pdx = BigInt(cp[0] - p[0]), pdy = BigInt(cp[1] - p[1]);
        const sdx = BigInt(x - cp[0]), sdy = BigInt(y - cp[1]);
        if (pdy * sdx === sdy * pdx && !(pdx * sdx + pdy * sdy < 0n)) this.drop_line_to();
      }
    }
    this.current_point = [x, y]; box_add_point(this.extents, x, y); this.add(PATH_LINE_TO, [[x, y]]);
  }
  curve_to(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): void {
    const cp = this.current_point;
    if (cp[0] === x2 && cp[1] === y2 && x1 === x2 && x0 === x2 && y1 === y2 && y0 === y2) return this.line_to(x2, y2);
    if (!this.has_current_point) this.move_to(x0, y0);
    this.move_to_apply();
    if (this.last_op() === PATH_LINE_TO) {
      const p = this.points[this.points.length - 2];
      if (p[0] === this.current_point[0] && p[1] === this.current_point[1]) this.drop_line_to();
    }
    const points: Point[] = [[x0, y0], [x1, y1], [x2, y2]];
    box_add_curve_to(this.extents, this.current_point, points[0], points[1], points[2]);
    this.current_point = points[2]; this.add(PATH_CURVE_TO, points);
  }
  close_path(): void {
    if (!this.has_current_point) return;
    this.line_to(this.last_move_point[0], this.last_move_point[1]);
    if (this.last_op() === PATH_LINE_TO) this.drop_line_to();
    this.needs_move_to = true; this.add(PATH_CLOSE_PATH, []);
  }
  interpret(): [number, Point[]][] {
    const out: [number, Point[]][] = []; let i = 0;
    for (const [op, n] of this.ops) { out.push([op, this.points.slice(i, i + n)]); i += n; }
    if (this.needs_move_to && this.has_current_point) out.push([PATH_MOVE_TO, [this.current_point]]);
    return out;
  }
}

export type CairoSegment = [number, number[]];
export class CPath {
  constructor(public data: CairoSegment[]) {}
  [Symbol.iterator](): ArrayIterator<CairoSegment> { return this.data[Symbol.iterator](); }
}
export class Context {
  _path = new FixedPath();
  new_path(): void { this._path.init(); }
  new_sub_path(): void { this._path.new_sub_path(); }
  move_to(x: number, y: number): void { this._path.move_to(fixed_from_double(x), fixed_from_double(y)); }
  line_to(x: number, y: number): void { this._path.line_to(fixed_from_double(x), fixed_from_double(y)); }
  curve_to(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): void {
    const f = fixed_from_double; this._path.curve_to(f(x1), f(y1), f(x2), f(y2), f(x3), f(y3));
  }
  close_path(): void { this._path.close_path(); }
  copy_path(): CairoSegment[] {
    return this._path.interpret().map(([op, points]) => [op, points.flatMap(([x, y]) => [fixed_to_double(x), fixed_to_double(y)])]);
  }
  append_path(segments: Iterable<CairoSegment>): void {
    for (const [op, p] of segments) {
      if (op === PATH_MOVE_TO) this.move_to(p[0], p[1]);
      else if (op === PATH_LINE_TO) this.line_to(p[0], p[1]);
      else if (op === PATH_CURVE_TO) this.curve_to(p[0], p[1], p[2], p[3], p[4], p[5]);
      else if (op === PATH_CLOSE_PATH) this.close_path();
    }
  }
  path_extents(): BBox { return this._path.has_extents ? this._path.extents.map(fixed_to_double) as BBox : [0, 0, 0, 0]; }
}

export function create_cpath(paths: Path[], cmatrix?: Trafo): CPath {
  const ctx = new Context();
  for (const [start, points, closed] of paths) {
    ctx.new_sub_path(); ctx.move_to(start[0], start[1]);
    for (const point of points) {
      if (point.length === 2) ctx.line_to(point[0], point[1]);
      else ctx.curve_to(point[0][0], point[0][1], point[1][0], point[1][1], point[2][0], point[2][1]);
    }
    if (closed) ctx.close_path();
  }
  const path = new CPath(ctx.copy_path());
  return cmatrix ? apply_trafo(path, cmatrix) : path;
}
export function copy_cpath(path: CPath): CPath {
  const ctx = new Context(); ctx.append_path(path); return new CPath(ctx.copy_path());
}
export function apply_trafo(path: CPath, trafo: Trafo, copy = false): CPath {
  if (copy) path = copy_cpath(path);
  const [m11, m21, m12, m22, dx, dy] = trafo;
  for (const [, point] of path) for (let i = 0; i < point.length; i += 2) {
    const x = point[i], y = point[i + 1];
    point[i] = m11 * x + m12 * y + dx; point[i + 1] = m21 * x + m22 * y + dy;
  }
  return path;
}
export function get_cpath_bbox(path: CPath): BBox {
  const ctx = new Context(); ctx.append_path(path); return normalize_bbox(ctx.path_extents());
}
export function get_paths_bbox(paths: Path[]): BBox { return get_cpath_bbox(create_cpath(paths)); }
export function get_path_from_cpath(path: CPath): Path[] {
  const paths: Path[] = []; let current: Path = [null as unknown as Point, [], null as unknown as number]; let counter = 0;
  for (const [kind, p] of path) {
    if (kind === PATH_MOVE_TO) {
      if (counter > 0) paths.push(current);
      current = [[p[0], p[1]], [], 0]; counter++;
    } else if (kind === PATH_LINE_TO) current[1].push([p[0], p[1]]);
    else if (kind === PATH_CURVE_TO) current[1].push([[p[0], p[1]], [p[2], p[3]], [p[4], p[5]], 0]);
    else if (kind === PATH_CLOSE_PATH) current[2] = 1;
  }
  paths.push(current); return paths;
}

export function multiply_trafo(a: Trafo, b: Trafo): Trafo {
  return [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
}
export function invert_trafo(trafo: Trafo): Trafo {
  let [a, b, c, d, tx, ty] = trafo;
  if (c === 0 && b === 0) {
    tx = -tx; ty = -ty;
    if (a !== 1) { if (a === 0) throw new ValueError('invalid matrix (not invertible)'); a = 1 / a; tx *= a; }
    if (d !== 1) { if (d === 0) throw new ValueError('invalid matrix (not invertible)'); d = 1 / d; ty *= d; }
    return [a, b, c, d, tx, ty];
  }
  const det = a * d - b * c;
  if (!Number.isFinite(det) || det === 0) throw new ValueError('invalid matrix (not invertible)');
  const scalar = 1 / det;
  return [d * scalar, -b * scalar, -c * scalar, a * scalar, (c * ty - d * tx) * scalar, (b * tx - a * ty) * scalar];
}
export function trafo_rotate(angle: number, cx = 0, cy = 0): Trafo {
  const m21 = Math.sin(angle), m11 = Math.cos(angle), m22 = m11, m12 = -m21;
  return [m11, m21, m12, m22, cx - m11 * cx + m21 * cy, cy - m21 * cx - m11 * cy];
}
export function trafo_rotate_grad(grad: number, cx = 0, cy = 0): Trafo { return trafo_rotate(Math.PI * grad / 180, cx, cy); }
export function _apply_trafo_to_point([x, y]: Point, [m11, m21, m12, m22, dx, dy]: Trafo): Point {
  return [m11 * x + m12 * y + dx, m21 * x + m22 * y + dy];
}
export function apply_trafo_to_point(point: Point, trafo: Trafo): Point;
export function apply_trafo_to_point(point: CurvePoint, trafo: Trafo): CurvePoint;
export function apply_trafo_to_point(point: PathPoint, trafo: Trafo): PathPoint;
export function apply_trafo_to_point(point: PathPoint, trafo: Trafo): PathPoint {
  return point.length === 2 ? _apply_trafo_to_point(point, trafo) : [
    _apply_trafo_to_point(point[0], trafo), _apply_trafo_to_point(point[1], trafo), _apply_trafo_to_point(point[2], trafo), point[3]];
}
export function apply_trafo_to_points(points: Point[], trafo: Trafo): Point[];
export function apply_trafo_to_points(points: PathPoint[], trafo: Trafo): PathPoint[];
export function apply_trafo_to_points(points: PathPoint[], trafo: Trafo): PathPoint[] { return points.map(point => apply_trafo_to_point(point, trafo)); }
export function apply_trafo_to_path(path: Path, trafo: Trafo): Path {
  return [apply_trafo_to_point(path[0], trafo), apply_trafo_to_points(path[1], trafo), path[2]];
}
export function apply_trafo_to_paths(paths: Path[], trafo: Trafo): Path[] { return paths.map(path => apply_trafo_to_path(path, trafo)); }
export function apply_trafo_to_bbox(bbox: BBox, trafo: Trafo): BBox {
  return [...apply_trafo_to_point([bbox[0], bbox[1]], trafo), ...apply_trafo_to_point([bbox[2], bbox[3]], trafo)];
}

export function normalize_bbox([x0, y0, x1, y1]: BBox): BBox { return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)]; }
export function bbox_to_rect(bbox: BBox): BBox { const [x0, y0, x1, y1] = normalize_bbox(bbox); return [x0, y0, x1 - x0, y1 - y0]; }
export function bbox_points(bbox: BBox): Point[] { const [x0, y0, x1, y1] = normalize_bbox(bbox); return [[x0, y0], [x0, y1], [x1, y0], [x1, y1]]; }
export function bbox_center(bbox: BBox): Point { const [x0, y0, x1, y1] = normalize_bbox(bbox); return [(x1 - x0) / 2 + x0, (y1 - y0) / 2 + y0]; }
export function bbox_size([x0, y0, x1, y1]: BBox): Point { return [Math.abs(x1 - x0), Math.abs(y1 - y0)]; }
export function sum_bbox(b1: number[], b2: number[]): BBox {
  if (!b1.length || !b2.length) return [...b1, ...b2] as BBox;
  const [x0, y0, x1, y1] = b1, [a0, b0, a1, b11] = b2;
  return [Math.min(x0, a0, x1, a1), Math.min(y0, b0, y1, b11), Math.max(x0, a0, x1, a1), Math.max(y0, b0, y1, b11)];
}
export function bbox_for_points(points: Point[]): BBox {
  let [xmin, ymin] = points[0], xmax = xmin, ymax = ymin;
  for (const [x, y] of points) { xmin = Math.min(xmin, x); xmax = Math.max(xmax, x); ymin = Math.min(ymin, y); ymax = Math.max(ymax, y); }
  return [xmin, ymin, xmax, ymax];
}
export function enlarge_bbox([x0, y0, x1, y1]: BBox, dx = 0, dy = 0): BBox { return [x0 - dx / 2, y0 - dy / 2, x1 + dx / 2, y1 + dy / 2]; }
export function normalize_rect([x, y, width, height]: BBox): BBox {
  if (width < 0) { width = Math.abs(width); x -= width; }
  if (height < 0) { height = Math.abs(height); y -= height; }
  return [x, y, width || 0.0000000001, height || 0.0000000001];
}
export function is_curve_point(point: PathPoint): point is CurvePoint { return point.length !== 2; }
export function base_point(point: PathPoint): Point { return point.length === 2 ? point : point[2]; }
export function bezier_base_point(point: PathPoint): Point { return [...base_point(point)]; }
export function add_points(p1: Point, p0: Point): Point { return [p1[0] + p0[0], p1[1] + p0[1]]; }
export function sub_points(p1: Point, p0: Point): Point { return [p1[0] - p0[0], p1[1] - p0[1]]; }
export function mult_point(p: Point, k: number): Point { return [p[0] * k, p[1] * k]; }
export function div_point(p: Point, k: number): Point { return [p[0] / k, p[1] / k]; }
export function abs_point(p: Point): number { return Math.hypot(p[0], p[1]); }
export function normalize_point(p: Point): Point { return [p[0] / abs_point(p), p[1] / abs_point(p)]; }
export function mult_points(p0: Point, p1: Point): number { return p0[0] * p1[0] + p0[1] * p1[1]; }
export function cr_points(p0: Point, p1: Point): number { return p0[0] * p1[1] - p0[1] * p1[0]; }
export function midpoint(p0: Point, p1: Point, coef = 0.5): Point { return [(p1[0] - p0[0]) * coef + p0[0], (p1[1] - p0[1]) * coef + p0[1]]; }
export function distance([x0, y0]: Point, [x1, y1]: Point = [0, 0]): number { return Math.sqrt(Math.pow(x1 - x0, 2) + Math.pow(y1 - y0, 2)); }
export function is_equal_points(p0: Point, p1: Point, precision?: number | null): boolean {
  if (precision == null) return p1[0] === p0[0] && p1[1] === p0[1];
  return py2round(p0[0], precision) === py2round(p1[0], precision) && py2round(p0[1], precision) === py2round(p1[1], precision);
}
export function contra_point(p0: Point, p1: Point, p3?: Point): Point {
  if (!p3) return [2 * p1[0] - p0[0], 2 * p1[1] - p0[1]];
  const coefficient = 1 + distance(p1, p3) / distance(p1, p0);
  return [p0[0] + coefficient * (p1[0] - p0[0]), p0[1] + coefficient * (p1[1] - p0[1])];
}
export function rotate_point(center: Point, point: Point, angle: number): Point { return apply_trafo_to_point(point, trafo_rotate(angle, center[0], center[1])); }
export function get_point_radius(point: Point, center: Point = [0.5, 0.5]): number { return distance(point, center); }
export function get_point_angle([x, y]: Point, [x0, y0]: Point = [0.5, 0.5]): number {
  const r = distance([x, y], [x0, y0]);
  if (x >= x0 && y === y0) return 0;
  if (x < x0 && y === y0) return Math.PI;
  if (x === x0 && y > y0) return Math.PI / 2;
  if (x === x0 && y < y0) return Math.PI / 2 + Math.PI;
  if (x > x0 && y > y0) return Math.acos((x - x0) / r);
  if (x < x0 && y > y0) return Math.PI - Math.acos((x0 - x) / r);
  if (x < x0 && y < y0) return Math.PI + Math.acos((x0 - x) / r);
  return 2 * Math.PI - Math.acos((x - x0) / r);
}
export function to_polar(point: Point): Point { const r = distance(point); return [r, r ? get_point_angle(point, [0, 0]) : 0]; }

export function split_bezier_curve(start: PathPoint, end: CurvePoint, t = 0.5): [CurvePoint, CurvePoint] {
  const p0 = base_point(start), [p1, p2, p3] = end, flag = end.length === 4 ? end[3] : 0;
  const p01 = add_points(mult_point(p0, 1 - t), mult_point(p1, t));
  const p12 = add_points(mult_point(p1, 1 - t), mult_point(p2, t));
  const p23 = add_points(mult_point(p2, 1 - t), mult_point(p3, t));
  const p0112 = add_points(mult_point(p01, 1 - t), mult_point(p12, t));
  const p1223 = add_points(mult_point(p12, 1 - t), mult_point(p23, t));
  const p01121223 = add_points(mult_point(p0112, 1 - t), mult_point(p1223, t));
  return [[p01, p0112, p01121223, flag], [p1223, p23, p3, flag]];
}
export const split_segment = split_bezier_curve;
export function reverse_path(path: Path): Path {
  const points = [path[0], ...path[1]].reverse(), result: PathPoint[] = [];
  let data: CurvePoint | undefined;
  for (const point of points) {
    if (is_curve_point(point) && data) { result.push([[...data[1]], [...data[0]], [...point[2]]] as unknown as CurvePoint); data = structuredClone(point); }
    else if (is_curve_point(point) && !data) { result.push([...point[2]]); data = structuredClone(point); }
    else if (!is_curve_point(point) && data) { result.push([[...data[1]], [...data[0]], [...point]] as unknown as CurvePoint); data = undefined; }
    else result.push([...point] as Point);
  }
  return [result[0] as Point, result.slice(1), path[2]];
}
export function reverse_paths(paths: Path[]): Path[] { return paths.map(reverse_path); }

export function get_rect_paths(start: Point, width: number, height: number, corners: number[]): Path[] {
  const mr = Math.min(width, height) / 2, shift = 0.447808692913386, points: PathPoint[] = [];
  let first: Point, radius: number;
  if (corners[0] === 0) first = [...start];
  else {
    radius = mr * corners[0]; first = [start[0] + radius, start[1]];
    points.push([[start[0] + radius * shift, start[1]], [start[0], start[1] + radius * shift], [start[0], start[1] + radius], 1]);
  }
  if (corners[1] === 0) points.push([start[0], start[1] + height]);
  else {
    radius = mr * corners[1]; points.push([start[0], start[1] + height - radius]);
    points.push([[start[0], start[1] + height - radius * shift], [start[0] + radius * shift, start[1] + height], [start[0] + radius, start[1] + height], 1]);
  }
  if (corners[2] === 0) points.push([start[0] + width, start[1] + height]);
  else {
    radius = mr * corners[2]; points.push([start[0] + width - radius, start[1] + height]);
    points.push([[start[0] + width - radius * shift, start[1] + height], [start[0] + width, start[1] + height - radius * shift], [start[0] + width, start[1] + height - radius], 1]);
  }
  if (corners[3] === 0) points.push([start[0] + width, start[1]]);
  else {
    radius = mr * corners[3]; points.push([start[0] + width, start[1] + radius]);
    points.push([[start[0] + width, start[1] + radius * shift], [start[0] + width - radius * shift, start[1]], [start[0] + width - radius, start[1]], 1]);
  }
  if (!corners[0]) points.push([...start]); else points.push([start[0] + mr * corners[0], start[1]]);
  return [[first, points, 1]];
}

export const STUB_ARCS: CurvePoint[] = [
  [[1, 0.776095653543307], [0.776095653543307, 1], [0.5, 1], 4],
  [[0.223904346456693, 1], [0, 0.776095653543307], [0, 0.5], 4],
  [[0, 0.223904346456693], [0.223904346456693, 0], [0.5, 0], 4],
  [[0.776095653543307, 0], [1, 0.223904346456693], [1, 0.5], 4],
];
const EXTREME_ANGLES = [0, Math.PI / 2, Math.PI, 1.5 * Math.PI, 2 * Math.PI];
const START_ANGLES = [0, 2 * Math.PI];
function get_arc_index(angle: number): number {
  let result = 0; for (let index = 0; index < 4; index++) { if (angle > EXTREME_ANGLES[index]) result = index; else break; } return result;
}
function split_arcs_at_point(angle: number): Path[] {
  const segments = structuredClone(STUB_ARCS); let index = get_arc_index(angle);
  if (EXTREME_ANGLES.includes(angle)) {
    index++; if (START_ANGLES.includes(angle)) index = 0;
    const points = [...segments.slice(index), ...segments.slice(0, index)];
    return [[bezier_base_point(points[points.length - 1]), points, 1]];
  }
  const points = [...segments.slice(index + 1), ...segments.slice(0, index)];
  const start = bezier_base_point(points[points.length - 1]), end = segments[index];
  const [newPoint, newEnd] = split_bezier_curve(start, end, 2 * (angle - EXTREME_ANGLES[index]) / Math.PI);
  newPoint[3] = 1; newEnd[3] = 1; points[points.length - 1][3] = 1;
  return [[bezier_base_point(newPoint), [newEnd, ...points, newPoint], 1]];
}
function exclude_segment_from_arcs(angle1: number, angle2: number): Path[] {
  const segments = structuredClone(STUB_ARCS);
  let startIndex: number, start: Point, points: CurvePoint[];
  if (EXTREME_ANGLES.includes(angle1)) {
    startIndex = get_arc_index(angle1) + 1; if (START_ANGLES.includes(angle1)) startIndex = 0;
    start = bezier_base_point(segments[(startIndex - 1 + segments.length) % segments.length]);
    points = [...segments.slice(startIndex), ...segments.slice(0, startIndex)];
  } else {
    startIndex = get_arc_index(angle1);
    const segmentStart = bezier_base_point(segments[(startIndex - 1 + segments.length) % segments.length]);
    const [newPoint, newEnd] = split_bezier_curve(segmentStart, segments[startIndex], 2 * (angle1 - EXTREME_ANGLES[startIndex]) / Math.PI);
    newEnd[3] = 1;
    points = [newEnd, ...segments.slice(startIndex + 1), ...segments.slice(0, startIndex), newPoint];
    start = bezier_base_point(newPoint);
  }
  let endIndex: number, index: number;
  if (EXTREME_ANGLES.includes(angle2) && EXTREME_ANGLES.includes(angle1)) {
    endIndex = get_arc_index(angle2) + 1; if (START_ANGLES.includes(angle2)) endIndex = 0;
    index = points.indexOf(segments[endIndex]); points = points.slice(0, index);
  } else if (EXTREME_ANGLES.includes(angle2) && !EXTREME_ANGLES.includes(angle1)) {
    endIndex = get_arc_index(angle2) + 1; if (START_ANGLES.includes(angle2)) endIndex = 0;
    index = points.indexOf(segments[endIndex]); points = points.slice(0, index);
  } else if (!EXTREME_ANGLES.includes(angle2) && EXTREME_ANGLES.includes(angle1)) {
    endIndex = get_arc_index(angle2);
    const segmentStart = bezier_base_point(segments[(endIndex - 1 + segments.length) % segments.length]);
    const newPoint = split_bezier_curve(segmentStart, segments[endIndex], 2 * (angle2 - EXTREME_ANGLES[endIndex]) / Math.PI)[0];
    points = points.slice(0, points.indexOf(segments[endIndex])); points.push(newPoint);
  } else {
    endIndex = get_arc_index(angle2);
    if (startIndex !== endIndex) {
      const segmentStart = bezier_base_point(segments[(endIndex - 1 + segments.length) % segments.length]);
      const newPoint = split_bezier_curve(segmentStart, segments[endIndex], 2 * (angle2 - EXTREME_ANGLES[endIndex]) / Math.PI)[0];
      points = points.slice(0, points.indexOf(segments[endIndex])); points.push(newPoint);
    } else if (angle2 > angle1) {
      const t = (angle2 - angle1) / (Math.PI / 2 - (angle1 - EXTREME_ANGLES[endIndex]));
      points = [split_bezier_curve(start, points[0], t)[0]];
    } else {
      const t = 1 - (angle1 - angle2) / (angle1 - EXTREME_ANGLES[endIndex]);
      points[points.length - 1] = split_bezier_curve(bezier_base_point(points[points.length - 2]), points[points.length - 1], t)[0];
    }
  }
  return [[start, points, 1]];
}
export function get_circle_paths(angle1: number, angle2: number, circleType: number): Path[] {
  if (START_ANGLES.includes(angle1) && START_ANGLES.includes(angle2)) angle1 = angle2 = 0;
  if (angle1 === angle2) {
    const paths = split_arcs_at_point(angle1); if (circleType !== 1 && circleType !== 2) paths[0][2] = 0; return paths;
  }
  const paths = exclude_segment_from_arcs(angle1, angle2), start: Point = [...paths[0][0]];
  if (circleType === 2) { paths[0][1].push([0.5, 0.5]); paths[0][1].push(start); }
  else if (circleType === 1) paths[0][1].push(start); else paths[0][2] = 0;
  return paths;
}
export function get_polygon_paths(cornersNum: number, angle1: number, angle2: number, coef1: number, coef2: number): Path[] {
  cornersNum = Math.max(cornersNum, 3);
  const points: Point[] = [], center: Point = [0.5, 0.5], cornerAngle = 2 * Math.PI / cornersNum;
  const cornersStart: Point = [0.5, 0.5 + 0.5 * coef1], midpointStart: Point = [0.5, 0.5 + 0.5 * coef2 * Math.cos(cornerAngle / 2)];
  const midpointAngleShift = cornerAngle / 2 + angle2;
  for (let i = 0; i < cornersNum; i++) {
    points.push(rotate_point(center, cornersStart, i * cornerAngle + angle1));
    points.push(rotate_point(center, midpointStart, i * cornerAngle + midpointAngleShift));
  }
  const start = points[0]; points.push([...start]); return [[start, points.slice(1), 1]];
}
