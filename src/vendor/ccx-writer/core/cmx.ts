/**
 * Native port of ccx_writer's CMX writer, derived from UniConvertor 2.0.
 * Copyright (C) 2019 Ihor E. Novikov; (C) 2026 SharkFoto.
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * The packed format addresses an uncompressed virtual stream: its `pack`
 * envelope is deliberately excluded from every resource/instruction offset.
 */
// Browser adaptation: explicit Buffer import, with no global mutation.
import { Buffer } from 'buffer/index.js';
import { deflate } from 'pako';
import { bytes, cat, u16, u32, i16, i32, f64, words, coords, octets, even, chunk, list, py2round } from './binary.js';
import { apply_trafo_to_paths, apply_trafo_to_points, multiply_trafo, distance, sum_bbox } from './geometry.js';
import type { Point, Path, BBox, Trafo } from './geometry.js';
import { ValueError, NotImplementedError } from './errors.js';

/** The front end retains SK2 style arrays, including all historical flags. */
export interface CmxCurve { kind: 'curve'; paths: Path[]; trafo: Trafo; style: any[]; strokeTrafo?: Trafo | null; bbox: BBox; ellipse?: {center: Point; radii: Point; trafo: Trafo}; }
export interface CmxGroup { kind: 'group'; children: CmxShape[]; bbox: BBox; }
export type CmxShape = CmxCurve | CmxGroup;
export interface CmxDocument { layers: { name: string; children: CmxShape[] }[]; metadata?: any[]; width?: number; height?: number; }
export interface CmxOptions {
  bits?: 16 | 32; pack?: boolean; uc2Compat?: boolean; uc2_compat?: boolean; preserveSvg?: boolean;
  /** Explicit output canvas dimensions in points (1/72 inch). */
  pageSize?: {width: number; height: number};
}

const CCMM = bytes('50500000000400004c0200000000000004000000806abc348095431b8c976e02c0f1d22d801e855b60643b0f803d0a17c04b370900c58f7933330200333302003333020001000000');
const OUTLINE_EXTRA = bytes('0207000000000004070040a5ae020705000000');
const END = bytes('ff');
const PAGE = 9, END_PAGE = 10, LAYER = 11, END_LAYER = 12, GROUP = 13, END_GROUP = 14, POLYCURVE = 67;
type Segment = [number[], Point[]];
type Subpath = [Point, Segment[], boolean];
interface Attributes { styleFlags: number; fillType: number; fill?: [number, number]; outline?: number; }
interface Instruction {
  code: number; children: Instruction[]; bbox?: BBox; name?: string; layerNumber?: number;
  attrs?: Attributes; points?: Point[]; nodes?: number[];
}
function tag(id: number, payload: Buffer = Buffer.alloc(0)): Buffer {
  const size = payload.length + 3;
  if (size > 65535) throw new ValueError(`CMX 标签 ${id} 长 ${size} 字节,超过 u16`);
  return cat(Buffer.from([id]), u16(size), payload);
}
function count(instr: Instruction): number { return instr.children.reduce((n, child) => n + 1 + count(child), 0); }
function create(code: number, data: Partial<Instruction> = {}): Instruction { return { code, children: [], ...data }; }
function samePoint(a: Point, b: Point): boolean { return a[0] === b[0] && a[1] === b[1]; }
function sizeOfSub(sub: Subpath): number { return 1 + sub[1].reduce((n, s) => n + s[1].length, 0); }

function gradientMeanColor(stops: any[]): any[] | null {
  stops = stops.filter(s => s && s.length && s[1]?.length).slice().sort((a, b) => a[0] - b[0]);
  if (!stops.length) return null;
  const first = stops[0][1];
  if (stops.length === 1 || stops.some(s => s[1][0] !== first[0] || s[1][1].length !== first[1].length)) return structuredClone(first);
  const pos = stops.map(s => Math.min(1, Math.max(0, Number(s[0]))));
  const vals: number[][] = stops.map(s => s[1][1]);
  let acc = vals[0]!.map(v => pos[0]! * v);
  for (let i = 0; i < stops.length - 1; i++) {
    const w = (pos[i + 1]! - pos[i]!) / 2;
    acc = acc.map((a, k) => a + w * (vals[i]![k]! + vals[i + 1]![k]!));
  }
  acc = acc.map((a, k) => a + (1 - pos[pos.length - 1]!) * vals[vals.length - 1]![k]!);
  const color = structuredClone(first); color[1] = acc.map(a => Math.min(1, Math.max(0, a))); return color;
}

/** Bounds of the written integer points, including exact cubic extrema. */
export function tightBBox(points: Point[], nodes: number[]): BBox {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (p: Point): void => { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); };
  let prev: Point | undefined;
  for (let i = 0; i < points.length;) {
    if ((nodes[i]! & 0xc0) === 0xc0 && i + 2 < points.length) {
      const p1 = points[i]!, p2 = points[i + 1]!, p3 = points[i + 2]!, p0 = prev ?? p1;
      add(p0); add(p3);
      for (const axis of [0, 1] as const) {
        const a0 = p0[axis], a1 = p1[axis], a2 = p2[axis], a3 = p3[axis];
        const qa = (a1 - a0) - 2 * (a2 - a1) + (a3 - a2), qb = 2 * ((a2 - a1) - (a1 - a0)), qc = a1 - a0;
        const roots: number[] = [];
        if (Math.abs(qa) < 1e-12) { if (Math.abs(qb) > 1e-12) roots.push(-qc / qb); }
        else { const disc = qb * qb - 4 * qa * qc; if (disc >= 0) { const sq = Math.sqrt(disc); roots.push((-qb + sq) / (2 * qa), (-qb - sq) / (2 * qa)); } }
        for (const t of roots) if (t > 0 && t < 1) {
          const u = 1 - t, v = u * u * u * a0 + 3 * u * u * t * a1 + 3 * u * t * t * a2 + t * t * t * a3;
          if (axis === 0) { x0 = Math.min(x0, v); x1 = Math.max(x1, v); } else { y0 = Math.min(y0, v); y1 = Math.max(y1, v); }
        }
      }
      prev = p3; i += 3;
    } else { prev = points[i]!; add(prev); i++; }
  }
  return [Math.floor(x0), Math.ceil(y1), Math.ceil(x1), Math.floor(y0)];
}

class Writer {
  readonly bits: 16 | 32; readonly compat: boolean; readonly packed: boolean; readonly preserveSvg: boolean;
  readonly pageSize?: {width: number; height: number};
  private paperSize?: Point;
  private pageOffsetUnits: Point = [0, 0];
  coef = 1; factor = .001;
  readonly colors: any[][] = []; readonly linestyles: number[][] = []; readonly pens: number[][] = [];
  readonly dashes: number[][] = []; readonly outlines: number[][] = [];
  constructor(readonly doc: CmxDocument, options: CmxOptions) {
    this.compat = options.uc2Compat ?? options.uc2_compat ?? false;
    this.bits = options.bits ?? (this.compat ? 16 : 32); this.packed = options.pack ?? false;
    if (![16, 32].includes(this.bits) || (this.compat && this.bits !== 16)) throw new ValueError(`bits 只能是 16 或 32(兼容模式只有 16):${this.bits}`);
    this.pageSize = options.pageSize === undefined ? undefined : {...options.pageSize};
    this.preserveSvg = this.pageSize !== undefined || (options.preserveSvg ?? false);
    if (this.preserveSvg && (this.bits !== 32 || this.compat)) throw new ValueError('preserveSvg 只支持 32 位非兼容模式');
    if (this.pageSize && (!Number.isFinite(this.pageSize.width) || !Number.isFinite(this.pageSize.height) || this.pageSize.width <= 0 || this.pageSize.height <= 0)) throw new ValueError('页面宽度和高度必须是有限的正数');
  }
  get limit(): number { return this.bits === 16 ? 6540 : 3620; }
  addUnique<T>(table: T[], value: T): number {
    const key = JSON.stringify(value), index = table.findIndex(v => JSON.stringify(v) === key);
    if (index >= 0) return index + 1; table.push(value); return table.length;
  }
  addColor(color: any[]): number {
    if (color[0] === 'RGB') return this.addUnique(this.colors, [5, 5, color[1].map((v: number) => py2round(255 * v))]);
    if (color[0] === 'CMYK') return this.addUnique(this.colors, [2, 5, color[1].map((v: number) => py2round(100 * v))]);
    throw new NotImplementedError('色彩管理不支持:ccx_writer 不带 lcms,文档 cms 只是桩(调用了 get_rgb_color255)');
  }
  addOutline(outline: any[]): number {
    const join = ({0: 0, 1: 1, 2: 2} as Record<number, number>)[outline[5]] ?? 0;
    const cap = (this.compat ? ({0: 0, 1: 1, 2: 2} as Record<number, number>) : ({1: 0, 2: 1, 3: 2} as Record<number, number>))[outline[4]] ?? 0;
    const joincap = this.compat ? join << (4 + cap) : (join << 4) | cap;
    let spec = 2;
    if (!this.compat && outline[3].length) spec = this.bits === 16 ? 6 : 4;
    const linestyle = this.addUnique(this.linestyles, [spec, joincap]);
    const color = this.addColor(outline[2]);
    const w = this.coef * outline[1];
    const width = this.compat ? Math.trunc(w) : w <= 0 ? 0 : Math.min(this.bits === 16 ? 32767 : 2147483647, Math.max(1, py2round(w)));
    const pen = this.addUnique(this.pens, [width, 100, 0, 1]);
    const dash = outline[3].map((v: number) => this.compat ? Math.trunc(v) : v === 0 ? 0 : Math.max(1, Math.min(32767, py2round(v))));
    const dashes = this.addUnique(this.dashes, dash);
    return this.addUnique(this.outlines, [linestyle, 1, color, 1, pen, dashes]);
  }
  strokeWidth(curve: CmxCurve): number | null {
    let width = curve.style[1][1] as number | null;
    if (width === null) return null;
    if (curve.strokeTrafo) { const p = apply_trafo_to_points([[0, 0], [1, 0]], curve.strokeTrafo); width *= distance(p[0]!, p[1]!); }
    return width;
  }
  visible(curve: CmxCurve): boolean {
    const style = curve.style; if (!style.length) return false;
    const fill = style[0];
    if (fill.length && (fill[1] === 0 || (fill[1] === 1 && gradientMeanColor(fill[2][2]) !== null))) return true;
    return !!style[1].length && (this.strokeWidth(curve) ?? 0) > 0;
  }
  maxAbsCoord(objects: CmxShape[]): number {
    let max = 0; const stack = [...objects];
    while (stack.length) {
      const obj = stack.pop()!;
      if (obj.kind === 'group') { stack.push(...obj.children); continue; }
      if (!obj.paths.length || !this.visible(obj)) continue;
      for (const path of apply_trafo_to_paths(obj.paths, obj.trafo)) {
        if (!path[1].length) continue;
        max = Math.max(max, Math.abs(path[0][0]), Math.abs(path[0][1]));
        for (const p of path[1]) for (const q of (p.length === 2 ? [p] : p.slice(0, 3)) as Point[]) max = Math.max(max, Math.abs(q[0]), Math.abs(q[1]));
      }
      if (obj.style[1].length) { const width = this.strokeWidth(obj); if (width && width > 0) max = Math.max(max, width * 32512 / 32767); }
    }
    return max;
  }
  setScale(): void {
    if (this.bits === 32) { this.coef = (1 / 72) * 254000; return; }
    const objects = this.doc.layers.flatMap(l => l.children);
    this.coef = (1 / 72) * 1000;
    if (objects.length && this.compat) {
      let bbox = [...objects[0]!.bbox] as BBox;
      for (const obj of objects.slice(1)) bbox = sum_bbox(bbox, obj.bbox) as BBox;
      const maxValue = Math.max(...bbox.map(Math.abs)), frame = 255 * 255 / 2;
      if (maxValue === 0) { const e = new Error('float division by zero'); e.name = 'ZeroDivisionError'; throw e; }
      this.coef = (1 / 72) * frame / maxValue; this.factor = maxValue / frame;
    } else if (objects.length) {
      this.factor = Math.max(.001, this.maxAbsCoord(objects) * (1 / 72) / 32512); this.coef = (1 / 72) / this.factor;
    }
  }
  /** Keep source top-left positions and physical object sizes when resizing the canvas. */
  setPageLayout(): void {
    if (!this.preserveSvg) return;
    const {width: sourceWidth, height: sourceHeight} = this.doc;
    if (!Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight) || !(sourceWidth! > 0) || !(sourceHeight! > 0)) throw new ValueError('指定页面尺寸需要有效的源 SVG 页面宽度和高度');
    const rawWidth = (this.pageSize?.width ?? sourceWidth!) * this.coef, rawHeight = (this.pageSize?.height ?? sourceHeight!) * this.coef;
    // The observed Corel paper tag has two positive signed 32-bit dimensions.
    if (!Number.isFinite(rawWidth) || !Number.isFinite(rawHeight) || rawWidth > 2147483647 || rawHeight > 2147483647) throw new ValueError('页面尺寸超出 32 位 CMX 的量程');
    const width = py2round(rawWidth), height = py2round(rawHeight);
    if (width < 1 || height < 1) throw new ValueError('页面宽度和高度不能小于 32 位 CMX 的最小坐标单位 0.0001 mm');
    this.paperSize = [width, height];
    // A page may have an odd number of coordinate units; retain its actual
    // dimensions instead of separately rounding the two sides of a bbox.
    // Translate already-quantized points uniformly: changing paper must never
    // re-round each vertex differently and distort a curve. With an odd paper
    // dimension the nearest integer translation differs by at most half a unit.
    if (this.pageSize) this.pageOffsetUnits = [py2round(sourceWidth! * this.coef / 2 - width / 2), py2round(height / 2 - sourceHeight! * this.coef / 2)];
  }
  union(instr: Instruction): BBox | undefined {
    if (instr.code === POLYCURVE) return instr.bbox;
    let bbox: BBox | undefined;
    for (const child of instr.children) {
      const b = this.union(child); if (!b) continue;
      if (!bbox) bbox = [...b];
      else if (this.compat) bbox = sum_bbox(bbox, b) as BBox;
      else bbox = [Math.min(bbox[0], b[0]), Math.max(bbox[1], b[1]), Math.max(bbox[2], b[2]), Math.min(bbox[3], b[3])];
    }
    return bbox;
  }
  objects(parent: Instruction, obj: CmxShape): void {
    if (obj.kind === 'group') {
      if (!obj.children.length) return;
      const group = create(GROUP); parent.children.push(group);
      for (const child of obj.children) this.objects(group, child);
      group.children.push(create(END_GROUP)); group.bbox = this.union(group);
      if (!this.compat && !group.bbox) { parent.children.pop(); return; }
      if (!this.compat && group.children.length === 2) parent.children[parent.children.length - 1] = group.children[0]!;
      return;
    }
    if (!obj.paths.length || (!this.compat && !this.visible(obj))) return;
    let style = obj.style, close = false;
    const attrs: Attributes = { styleFlags: style[0].length ? 1 : 0, fillType: 0 };
    let strokeWidth: number | null = null;
    if (!this.compat && style[1].length) { strokeWidth = this.strokeWidth(obj); if (!strokeWidth || strokeWidth <= 0) style = [style[0], [], ...style.slice(2)]; }
    attrs.styleFlags += style[1].length ? 2 : 0;
    if (style[0].length && style[0][1] === 0) {
      attrs.fillType = 1; attrs.fill = [this.addColor(style[0][2]), 1]; close = !(style[0][0] & 2);
    } else if (!this.compat && style[0].length && style[0][1] === 1) {
      const color = gradientMeanColor(style[0][2][2]);
      if (color) { attrs.fillType = 1; attrs.fill = [this.addColor(color), 1]; close = !(style[0][0] & 2); }
    }
    if (style[1].length) {
      const outline = structuredClone(style[1]);
      if (strokeWidth !== null) outline[1] = strokeWidth;
      else if (obj.strokeTrafo) { const p = apply_trafo_to_points([[0, 0], [1, 0]], obj.strokeTrafo); outline[1] *= distance(p[0]!, p[1]!); }
      attrs.outline = this.addOutline(outline);
    }
    // Always use the known-working Python PolyCurve representation. The former
    // native Ellipse(66) implementation matched libcdr but hung CorelDRAW in the
    // user's real import; reader-only checks did not validate the full format.
    const trafo = multiply_trafo(obj.trafo, [this.coef, 0, 0, this.coef, 0, 0]);
    const paths = apply_trafo_to_paths(obj.paths, trafo);
    if (this.compat) {
      const points: Point[] = [], nodes: number[] = [];
      for (let path of paths) {
        if (close && path[2] !== 1) {
          path = structuredClone(path); path[2] = 1;
          const last = path[1][path[1].length - 1];
          if (!last) { const e = new Error('list index out of range'); e.name = 'IndexError'; throw e; }
          // Original UC2 compared a cubic's node flag, rather than its endpoint.
          if (last.length !== 2 || !samePoint(path[0], last)) path[1].push([...path[0]]);
        }
        points.push([Math.trunc(path[0][0]), Math.trunc(path[0][1])]); nodes.push(4 + (path[2] === 1 ? 8 : 0));
        for (const p of path[1]) {
          if (p.length === 2) { points.push([Math.trunc(p[0]), Math.trunc(p[1])]); nodes.push(68); }
          else { for (const q of p.slice(0, 3) as Point[]) points.push([Math.trunc(q[0]), Math.trunc(q[1])]); nodes.push(192, 192, 132); }
        }
        if (path[2] === 1) nodes[nodes.length - 1]! += 8;
      }
      const b = obj.bbox, bbox: BBox = [b[0] * this.coef, b[3] * this.coef, b[2] * this.coef, b[1] * this.coef];
      parent.children.push(create(POLYCURVE, { points, nodes, bbox, attrs }));
    } else this.emitPolycurves(parent, attrs, paths, close);
  }
  subpath(path: Path, close: boolean): Subpath {
    if (close && path[2] !== 1 && path[1].length) {
      path = structuredClone(path); path[2] = 1;
      const last = path[1][path[1].length - 1]!, end = last.length === 2 ? last : last[2];
      if (!samePoint(path[0], end)) path[1].push([...path[0]]);
    }
    const rnd = (p: Point): Point => [py2round(p[0]) + this.pageOffsetUnits[0], py2round(p[1]) + this.pageOffsetUnits[1]];
    const segs: Segment[] = path[1].map(p => p.length === 2 ? [[68], [rnd(p)]] : [[192, 192, 132], (p.slice(0, 3) as Point[]).map(rnd)]);
    return [rnd(path[0]), segs, path[2] === 1];
  }
  emitPolycurves(parent: Instruction, attrs: Attributes, paths: Path[], close: boolean): void {
    const subs = paths.filter(p => p[1].length).map(p => this.subpath(p, close)); if (!subs.length) return;
    const max = this.bits === 16 ? 32767 : 2147483647;
    for (const sub of subs) for (const q of [sub[0], ...sub[1].flatMap(s => s[1])]) if (Math.abs(q[0]) > max || Math.abs(q[1]) > max) {
      const point = `(${q[0]}, ${q[1]})`;
      throw new ValueError(this.bits === 16 ? `坐标越界 int16:${point}(量程计算有误)` : `坐标超出 32 位 CMX 的量程(约 +-8454 英寸):${point}`);
    }
    const total = subs.reduce((n, sub) => n + sizeOfSub(sub), 0);
    const filled = (attrs.styleFlags & 1) !== 0 && attrs.fillType !== 0;
    const chunks = total <= this.limit ? [subs] : filled ? this.splitFilled(subs) : this.splitStroke(subs);
    for (const subs of chunks) {
      const points: Point[] = [], nodes: number[] = [];
      for (const [start, segs, closed] of subs) {
        points.push(start); nodes.push(4 + (closed ? 8 : 0));
        for (const [nd, pts] of segs) { points.push(...pts); nodes.push(...nd); }
        if (closed) nodes[nodes.length - 1]! += 8;
      }
      parent.children.push(create(POLYCURVE, { points, nodes, bbox: tightBBox(points, nodes), attrs }));
    }
  }
  splitStroke(subs: Subpath[]): Subpath[][] {
    const pieces: Subpath[] = [];
    for (const [start, originalSegs, closed] of subs) {
      if (1 + originalSegs.reduce((n, s) => n + s[1].length, 0) <= this.limit) { pieces.push([start, originalSegs, closed]); continue; }
      const segs = closed ? [...originalSegs, [[68], [start]] as Segment] : originalSegs;
      let curStart = start, cur: Segment[] = [], n = 1;
      for (const seg of segs) {
        if (cur.length && n + seg[1].length > this.limit) { pieces.push([curStart, cur, false]); const last = cur[cur.length - 1]![1]; curStart = last[last.length - 1]!; cur = []; n = 1; }
        cur.push(seg); n += seg[1].length;
      }
      if (cur.length) pieces.push([curStart, cur, false]);
    }
    const chunks: Subpath[][] = []; let cur: Subpath[] = [], n = 0;
    for (const piece of pieces) { const size = sizeOfSub(piece); if (cur.length && n + size > this.limit) { chunks.push(cur); cur = []; n = 0; } cur.push(piece); n += size; }
    if (cur.length) chunks.push(cur); return chunks;
  }
  splitFilled(subs: Subpath[]): Subpath[][] {
    const boxes: BBox[] = subs.map(sub => {
      let x0 = sub[0][0], y0 = sub[0][1], x1 = x0, y1 = y0;
      for (const seg of sub[1]) for (const p of seg[1]) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
      return [x0, y0, x1, y1];
    });
    const parents = subs.map((_, i) => i);
    const find = (a: number): number => { while (parents[a] !== a) { parents[a] = parents[parents[a]!]!; a = parents[a]!; } return a; };
    let gx0 = Infinity, gy0 = Infinity, gx1 = -Infinity, gy1 = -Infinity;
    for (const b of boxes) { gx0 = Math.min(gx0, b[0]); gy0 = Math.min(gy0, b[1]); gx1 = Math.max(gx1, b[2]); gy1 = Math.max(gy1, b[3]); }
    const gw = Math.max(1, gx1 - gx0), gh = Math.max(1, gy1 - gy0), cells = 64;
    const cell = (x: number, y: number): [number, number] => [Math.min(63, Math.trunc((x - gx0) * cells / gw)), Math.min(63, Math.trunc((y - gy0) * cells / gh))];
    const grid = new Map<number, number[]>();
    boxes.forEach((b, idx) => { const [cx0, cy0] = cell(b[0], b[1]), [cx1, cy1] = cell(b[2], b[3]);
      for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) { const key = cx * 64 + cy; if (!grid.has(key)) grid.set(key, []); grid.get(key)!.push(idx); }
    });
    boxes.forEach((b, idx) => { const [cx, cy] = cell((b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
      for (const other of grid.get(cx * 64 + cy) ?? []) { if (other === idx) continue; const o = boxes[other]!;
        if (o[0] <= b[0] && o[1] <= b[1] && o[2] >= b[2] && o[3] >= b[3]) { const a = find(idx), rb = find(other); if (a !== rb) parents[a] = rb; }
      }
    });
    const groups = new Map<number, number[]>(); subs.forEach((_, i) => { const root = find(i); if (!groups.has(root)) groups.set(root, []); groups.get(root)!.push(i); });
    const chunks: Subpath[][] = []; let cur: Subpath[] = [], n = 0;
    for (const members of [...groups.values()].sort((a, b) => a[0]! - b[0]!)) {
      const size = members.reduce((n, i) => n + sizeOfSub(subs[i]!), 0), group = members.map(i => subs[i]!);
      if (size > this.limit) {
        const hard = this.bits === 16 ? 65535 : 7281;
        if (size > hard) throw new ValueError(`填充复合路径里一组相互嵌套的子路径共 ${size} 个点,超过 ${this.bits} 位 CMX 单条曲线上限 ${hard};拆开会把孔填实,不拆`);
        if (cur.length) { chunks.push(cur); cur = []; n = 0; } chunks.push(group); continue;
      }
      if (cur.length && n + size > this.limit) { chunks.push(cur); cur = []; n = 0; }
      cur.push(...group); n += size;
    }
    if (cur.length) chunks.push(cur); return chunks;
  }
  instructionHead(instr: Instruction, endAddress: number): Buffer {
    const {code} = instr; let body: Buffer = Buffer.alloc(0);
    const bbox = instr.bbox ?? [0, 0, 0, 0];
    if (this.bits === 16) {
      const bounds = (): Buffer => this.compat ? coords(bbox, 32) : cat(coords(bbox, 16), Buffer.alloc(8));
      if (code === PAGE) body = cat(u16(1), u32(0), bounds(), bytes('000001000000'));
      else if (code === LAYER) { const name = Buffer.from(instr.name!); body = cat(u16(1), u16(instr.layerNumber!), u32(0), u32(count(instr) + 1), u16(name.length), name, bytes('010000')); }
      else if (code === GROUP) body = cat(bounds(), bytes('0000'));
      else if (code === POLYCURVE) {
        const a = instr.attrs!, parts: Buffer[] = [Buffer.from([a.styleFlags])];
        if (a.styleFlags & 1) { parts.push(u16(a.fillType)); if (a.fillType === 1) parts.push(coords(a.fill!, 16)); }
        if (a.styleFlags & 2) parts.push(u16(a.outline!));
        parts.push(u16(instr.points!.length), coords(instr.points!.flat(), 16), Buffer.from(instr.nodes!), coords(bbox, 16)); body = cat(...parts);
      }
    } else {
      if (code === PAGE) {
        body = cat(tag(1, cat(u16(1), u32(0), coords(bbox, 32), u32(endAddress), u16(instr.children.filter(c => c.code === LAYER).length), u32(count(instr) + 1))), tag(2, u16(1)), tag(3, bytes('00')),
          // Physical paper dimensions are separate from tag 1's artwork bbox.
          // Verified in vendor CMX fixtures: 04 0b 00 + i32 width + i32 height.
          // https://github.com/aspose-imaging/Aspose.Imaging-for-Java/tree/master/Examples/src/main/resources/CMX
          this.paperSize ? tag(4, coords(this.paperSize, 32)) : Buffer.alloc(0), END);
      }
      else if (code === LAYER) { const name = Buffer.from(instr.name!), uname = Buffer.from(instr.name!, 'utf16le');
        body = cat(tag(1, cat(u16(1), u16(instr.layerNumber!), u32(0), u32(count(instr) + 1), u16(name.length), name)), tag(2, u16(1)), tag(3, bytes('00')), tag(4, cat(u32(uname.length / 2), uname)), END);
      } else if (code === GROUP) body = cat(tag(1, cat(coords(bbox, 32), u16(0), u32(count(instr) + 1), u32(endAddress))), END);
      else if (code === POLYCURVE) {
        const a = instr.attrs!; let flags = a.styleFlags;
        if (a.fillType !== 1) flags &= ~1;
        const render: Buffer[] = [Buffer.from([flags])];
        if (flags & 1) render.push(tag(1, cat(u16(a.fillType), tag(1, words(a.fill!)), END)), END);
        if (flags & 2) render.push(tag(1, u16(a.outline!)), OUTLINE_EXTRA, END);
        body = cat(tag(1, cat(...render)), tag(2, cat(u16(instr.points!.length), coords(instr.points!.flat(), 32), Buffer.from(instr.nodes!))), tag(3, coords(bbox, 32)), tag(4), END);
      }
    }
    body = even(cat(u16(0), u16(code), body));
    if (body.length > 32767 && !this.compat) return cat(bytes('ffff'), i32(body.length + 4), u16(code), body.subarray(4));
    body.writeUInt16LE(body.length, 0); return body;
  }
  instructionSize(instr: Instruction): number { return this.instructionHead(instr, 0).length + instr.children.reduce((n, c) => n + this.instructionSize(c), 0); }
  serializeInstruction(instr: Instruction, offset: number, layerOffsets: [number, string][]): Buffer {
    const childrenSize = instr.children.map(child => this.instructionSize(child));
    const headSize = this.instructionHead(instr, 0).length;
    const endAddress = offset + headSize + childrenSize.slice(0, -1).reduce((a, b) => a + b, 0);
    const head = this.instructionHead(instr, endAddress), result = [head];
    if (instr.code === LAYER) layerOffsets.push([offset, instr.name!]);
    offset += head.length;
    for (let i = 0; i < instr.children.length; i++) { result.push(this.serializeInstruction(instr.children[i]!, offset, layerOffsets)); offset += childrenSize[i]!; }
    return cat(...result);
  }
  resource(id: string, records: Buffer[]): Buffer {
    return chunk(id, cat(u16(records.length), ...records.map(r => this.bits === 32 ? cat(r, END) : r)));
  }
  resources(): [string, Buffer][] {
    const versioned = (payload: Buffer): Buffer => this.bits === 32 ? tag(1, payload) : payload;
    return [
      ['rotl', this.resource('rotl', this.outlines.map(v => versioned(words(v))))],
      ['rott', this.resource('rott', this.linestyles.map(v => versioned(octets(v))))],
      ['rpen', this.resource('rpen', this.pens.map(v => this.bits === 16 ? cat(u16(v[0]!), i16(v[1]!), i32(v[2]!), i16(v[3]!)) : tag(1, cat(i32(v[0]!), u16(v[1]!), i32(v[2]!), u16(v[3]!)))))],
      ['rdot', this.resource('rdot', this.dashes.map(v => versioned(words([v.length, ...v]))))],
      ['rota', chunk('rota', words([1, 0, 0]))],
      ['rclr', this.resource('rclr', this.colors.map(v => this.bits === 16 ? octets([v[0], v[1], ...v[2]]) : cat(tag(1, octets([v[0], v[1]])), tag(2, octets(v[2])))))],
      ['rscr', chunk('rscr', cat(u16(1), this.bits === 16 ? bytes('00003c0000000000c20100000000') : bytes('01100000003c000000000040a5ae0200ff')))],
    ];
  }
  info(): Buffer {
    const text = (id: string, value: string): Buffer => { const data = Buffer.from(value); return chunk(id, cat(data, Buffer.alloc((Math.floor(data.length / 32) + 1) * 32 - data.length))); };
    return list('INFO', cat(text('IKEY', this.doc.metadata?.[2] || ''), text('ICMT', this.doc.metadata?.[3] || 'Created by UniConvertor 2.0rc5')));
  }
  cont(bbox: BBox, tally: number, indexSection: number, infoSection: number): Buffer {
    const fixed = (s: string, length: number): Buffer => { const b = Buffer.alloc(length); b.write(s); return b; };
    return chunk('cont', cat(fixed('{Corel Binary Meta File}', 32), fixed('Windows 3.1', 16), bytes('32000000'), bytes(this.bits === 16 ? '3200' : '3400'), bytes(this.bits === 16 ? '31000000' : '32000000'), bytes('30000000'), this.bits === 16 ? bytes('4000') : bytes('2300'), this.bits === 16 ? f64(this.factor) : bytes('48afbc9af2d77a3e'), Buffer.alloc(12), u32(indexSection), u32(infoSection), u32(0xffffffff), coords(bbox, 32), u32(tally), Buffer.alloc(64)));
  }
  write(): Buffer {
    this.setScale();
    this.setPageLayout();
    const page = create(PAGE); let layerNumber = 1;
    for (const layer of this.doc.layers) {
      if (!layer.children.length) continue;
      const instr = create(LAYER, { name: layer.name, layerNumber: layerNumber++ }); page.children.push(instr);
      for (const obj of layer.children) this.objects(instr, obj);
      instr.children.push(create(END_LAYER));
    }
    page.children.push(create(END_PAGE)); page.bbox = this.union(page);
    if (this.compat && !page.bbox) { const e = new TypeError("'NoneType' object is not iterable"); throw e; }
    page.bbox ??= [0, 0, 0, 0];
    const artworkBBox = page.bbox;
    const contLength = this.cont(artworkBBox, 0, 0, 0).length;
    const ccmm = this.bits === 16 ? chunk('ccmm', CCMM) : Buffer.alloc(0);
    const pageOffset = 12 + contLength + ccmm.length;
    const layerOffsets: [number, string][] = [];
    const pageData = chunk('page', this.serializeInstruction(page, pageOffset + 8, layerOffsets));
    const refOffset = pageOffset + pageData.length;
    const refData = chunk('rlst', words([layerOffsets.length, ...layerOffsets.flatMap((_, i) => [2, 9, i + 1])]));
    const inner = [pageData, refData]; let offset = refOffset + refData.length;
    const offsets = new Map<string, number>();
    if (this.bits === 16) offsets.set('ccmm', 12 + contLength);
    for (const [id, resource] of this.resources()) { offsets.set(id, offset); inner.push(resource); offset += resource.length; }
    const ixlrOffset = offset + 12;
    const ixlr = chunk('ixlr', cat(u16(layerOffsets.length), u16(1), ...layerOffsets.map(([offset, name]) => { const data = Buffer.from(name); return cat(this.bits === 32 ? u16(8 + data.length) : Buffer.alloc(0), u32(offset), u16(data.length), data, bytes('ffffffff')); })));
    const ixtlOffset = ixlrOffset + ixlr.length;
    const ixtl = chunk('ixtl', cat(u16(1), this.bits === 32 ? u16(4) : Buffer.alloc(0), u16(3), u32(ixlrOffset)));
    const ixpgOffset = ixtlOffset + ixtl.length;
    const ixpg = chunk('ixpg', cat(u16(1), this.bits === 32 ? u16(16) : Buffer.alloc(0), u32(pageOffset), u32(ixlrOffset), u32(0xffffffff), u32(refOffset)));
    const ixmrOffset = ixpgOffset + ixpg.length;
    const records: [number, number][] = [[1, ixmrOffset], [2, ixpgOffset], [3, ixtlOffset]];
    for (const [id, name] of [[15, 'rotl'], [16, 'rott'], [17, 'rota'], [18, 'rscr'], [19, 'rpen'], [20, 'rdot'], [21, 'rclr'], [22, 'ccmm']] as const) if (offsets.has(name)) records.push([id, offsets.get(name)!]);
    const ixmr = chunk('ixmr', cat(bytes(this.bits === 16 ? '01001800' : '01001900'), u16(records.length), ...records.map(([id, offset]) => cat(u16(id), u32(offset)))));
    inner.push(list('indx', cat(ixlr, ixtl, ixpg, ixmr)));
    const cont = this.cont(artworkBBox, count(page) + 1, ixmrOffset, ixmrOffset + ixmr.length);
    const uncompressed = cat(...inner), info = this.info();
    let content = uncompressed;
    // Pin the vanilla-zlib port: Node's Chromium zlib fork chooses different
    // DEFLATE matches even when its inflated bytes are identical to Python's.
    if (this.packed) { const compressed = even(Buffer.from(deflate(uncompressed))); content = cat(Buffer.from('pack'), u32(compressed.length + 12), u32(uncompressed.length), Buffer.from('CPng'), bytes('01000400'), compressed); }
    const body = cat(Buffer.from(this.packed ? 'CDRX' : 'CMX1'), cont, ccmm, content, info);
    const rootSize = this.compat && this.packed ? 4 + cont.length + ccmm.length + uncompressed.length + info.length : body.length;
    return cat(Buffer.from('RIFF'), u32(rootSize), body);
  }
}

/** Encode a front-end document directly to native CMX1 or compressed CDRX. */
export function writeCmx(doc: CmxDocument, options: CmxOptions = {}): Buffer { return new Writer(doc, options).write(); }
