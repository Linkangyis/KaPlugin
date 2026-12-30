import type { Diagnostic, ManufacturingSettings, Vec2 } from '../core/types';

/** All coordinates are front-sheet millimetres; reverse printing mirrors positions, never glyphs. */
export interface PrintLabel {
  partId: string;
  code: string;
  sheet: number;
  x: number;
  y: number;
  w: number;
  h: number;
  fontSizeMm: number;
  leader?: { from: Vec2; to: Vec2 };
}
export interface LabelEnvelope {
  partId: string;
  code: string;
  sheet: number;
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export const PRINT_LABEL_GAP_MM = 1;
const LEADER_CLEARANCE = 0.35;
const OBSTACLE_CLEARANCE = 0.25;
const EPS = 1e-7;

/** Conservative metrics for the exporter font, including visible whitespace around the glyphs. */
export function printLabelSize(code: string, fontSizeMm: number) {
  const em = [...code].reduce(
    (sum, char) =>
      sum + ((char.codePointAt(0) ?? 0) > 0xffff ? 1.2 : char.charCodeAt(0) > 0xff ? 1.05 : 0.72),
    0,
  );
  return { w: Math.max(2, em + 0.8) * fontSizeMm, h: 1.6 * fontSizeMm };
}
export function registrationObstacles(m: ManufacturingSettings): Rect[] {
  if (!m.registrationMarks) {
    return [];
  }
  const inset = Math.max(3, m.margin / 2);
  return [
    [inset, inset],
    [m.sheetWidth - inset, inset],
    [inset, m.sheetHeight - inset],
    [m.sheetWidth - inset, m.sheetHeight - inset],
  ].map(([x, y]) => ({ x: x - 2.1, y: y - 2.1, w: 4.2, h: 4.2 }));
}
/** A packed sheet keeps its complete cells clear of corner registration crosses. */
export function labelPackingMargin(m: ManufacturingSettings) {
  return m.registrationMarks
    ? Math.max(m.margin, Math.max(3, m.margin / 2) + 2.1 + OBSTACLE_CLEARANCE)
    : m.margin;
}
const inflate = (r: Rect, gap: number): Rect => ({
  x: r.x - gap,
  y: r.y - gap,
  w: r.w + 2 * gap,
  h: r.h + 2 * gap,
});
const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w - EPS && a.x + a.w > b.x + EPS && a.y < b.y + b.h - EPS && a.y + a.h > b.y + EPS;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
function segmentHits(from: Vec2, to: Vec2, rect: Rect) {
  let start = 0;
  let end = 1;
  for (const axis of [0, 1] as const) {
    const low = axis === 0 ? rect.x : rect.y;
    const high = low + (axis === 0 ? rect.w : rect.h);
    const direction = to[axis] - from[axis];
    if (Math.abs(direction) < EPS) {
      if (from[axis] <= low + EPS || from[axis] >= high - EPS) {
        return false;
      }
      continue;
    }
    let a = (low - from[axis]) / direction;
    let b = (high - from[axis]) / direction;
    if (a > b) {
      [a, b] = [b, a];
    }
    start = Math.max(start, a);
    end = Math.min(end, b);
    if (start >= end - EPS) {
      return false;
    }
  }
  return end > EPS && start < 1 - EPS;
}
function leadersCross(a: { from: Vec2; to: Vec2 }, b: { from: Vec2; to: Vec2 }) {
  const cross = (u: Vec2, v: Vec2, w: Vec2) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]);
  const p = cross(a.from, a.to, b.from);
  const q = cross(a.from, a.to, b.to);
  const r = cross(b.from, b.to, a.from);
  const s = cross(b.from, b.to, a.to);
  if (p * q < 0 && r * s < 0) {
    return true;
  }
  if (Math.abs(p) + Math.abs(q) + Math.abs(r) + Math.abs(s) < EPS) {
    const axis: 0 | 1 = Math.abs(a.to[0] - a.from[0]) >= Math.abs(a.to[1] - a.from[1]) ? 0 : 1;
    return (
      Math.max(Math.min(a.from[axis], a.to[axis]), Math.min(b.from[axis], b.to[axis])) <=
      Math.min(Math.max(a.from[axis], a.to[axis]), Math.max(b.from[axis], b.to[axis])) + EPS
    );
  }
  return false;
}
function leaderFor(label: Rect, own: Rect): { from: Vec2; to: Vec2 } {
  const center: Vec2 = [label.x + label.w / 2, label.y + label.h / 2];
  const nearest: Vec2 = [clamp(center[0], own.x, own.x + own.w), clamp(center[1], own.y, own.y + own.h)];
  const dx = center[0] - nearest[0];
  const dy = center[1] - nearest[1];
  const distance = Math.hypot(dx, dy);
  const to: Vec2 = [
    nearest[0] + (dx / distance) * LEADER_CLEARANCE,
    nearest[1] + (dy / distance) * LEADER_CLEARANCE,
  ];
  const vx = to[0] - center[0];
  const vy = to[1] - center[1];
  const t = Math.min(
    vx === 0 ? Infinity : label.w / 2 / Math.abs(vx),
    vy === 0 ? Infinity : label.h / 2 / Math.abs(vy),
  );
  return { from: [center[0] + vx * t, center[1] + vy * t], to };
}

/** Places IDs in sheet waste only. Failure is explicit: no hidden, clipped, or overlapping IDs. */
export function planPrintLabels(
  envelopes: LabelEnvelope[],
  m: ManufacturingSettings,
): { labels: PrintLabel[]; diagnostics: Diagnostic[] } {
  const labels: PrintLabel[] = [];
  const diagnostics: Diagnostic[] = [];
  if (m.partLabels === false) {
    return { labels, diagnostics };
  }
  const fontSizeMm = m.labelFontSizeMm ?? 2.5;
  const marks = registrationObstacles(m);
  const safe = { x: m.margin, y: m.margin, w: m.sheetWidth - 2 * m.margin, h: m.sheetHeight - 2 * m.margin };
  for (const own of envelopes) {
    // eslint-disable-next-line no-control-regex -- Explicitly reject non-printable characters.
    if (!own.code.trim() || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(own.code)) {
      diagnostics.push({
        severity: 'error',
        code: 'PRINT_LABEL_INVALID_CODE',
        partId: own.partId,
        message: `零件 ${own.partId} 的编号为空或含换行、制表等不可印刷控制字符；请填写与说明书一致的单行编号。`,
      });
      continue;
    }
    const { w, h } = printLabelSize(own.code, fontSizeMm);
    const content = envelopes.filter((item) => item.sheet === own.sheet);
    const previous = labels.filter((item) => item.sheet === own.sheet);
    const preferred: Rect = { x: own.x + (own.w - w) / 2, y: own.y - PRINT_LABEL_GAP_MM - h, w, h };
    const candidates: Rect[] = [preferred];
    const seen = new Set<string>();
    const xs = new Set([preferred.x, own.x, own.x + own.w - w, safe.x, safe.x + safe.w - w]);
    const ys = new Set([own.y + (own.h - h) / 2, own.y, own.y + own.h - h, safe.y, safe.y + safe.h - h]);
    const obstacles: Rect[] = [...content, ...previous, ...marks];
    for (const obstacle of obstacles) {
      xs.add(obstacle.x - w - PRINT_LABEL_GAP_MM);
      xs.add(obstacle.x + obstacle.w + PRINT_LABEL_GAP_MM);
      ys.add(obstacle.y - h - PRINT_LABEL_GAP_MM);
      ys.add(obstacle.y + obstacle.h + PRINT_LABEL_GAP_MM);
    }
    // Slide along all four sides, then try nearby waste strips around existing obstacles.
    for (const x of xs) {
      for (const y of [preferred.y, own.y + own.h + PRINT_LABEL_GAP_MM]) {
        candidates.push({ x, y, w, h });
      }
    }
    for (const y of ys) {
      for (const x of [own.x - w - PRINT_LABEL_GAP_MM, own.x + own.w + PRINT_LABEL_GAP_MM]) {
        candidates.push({ x, y, w, h });
      }
    }
    for (const y of ys) {
      for (const x of [preferred.x, own.x, own.x + own.w - w]) {
        candidates.push({ x, y, w, h });
      }
    }
    for (const x of xs) {
      for (const y of [own.y + (own.h - h) / 2, own.y, own.y + own.h - h]) {
        candidates.push({ x, y, w, h });
      }
    }
    const cx = own.x + own.w / 2;
    const cy = own.y + own.h / 2;
    const dist = (r: Rect) => Math.hypot(r.x + w / 2 - cx, r.y + h / 2 - cy);
    const ordered = [preferred, ...candidates.slice(1).sort((a, b) => dist(a) - dist(b))];
    let placed: PrintLabel | undefined;
    for (const candidate of ordered) {
      const key = `${candidate.x.toFixed(6)},${candidate.y.toFixed(6)}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      if (
        candidate.x < safe.x - EPS ||
        candidate.y < safe.y - EPS ||
        candidate.x + w > safe.x + safe.w + EPS ||
        candidate.y + h > safe.y + safe.h + EPS
      ) {
        continue;
      }
      if (
        content.some((rect) => overlaps(candidate, inflate(rect, PRINT_LABEL_GAP_MM))) ||
        [...previous, ...marks].some((rect) => overlaps(candidate, inflate(rect, OBSTACLE_CLEARANCE)))
      ) {
        continue;
      }
      const leader = leaderFor(candidate, own);
      if (
        content.some(
          (rect) => rect !== own && segmentHits(leader.from, leader.to, inflate(rect, OBSTACLE_CLEARANCE)),
        ) ||
        [...previous, ...marks].some((rect) =>
          segmentHits(leader.from, leader.to, inflate(rect, OBSTACLE_CLEARANCE)),
        )
      ) {
        continue;
      }
      if (
        previous.some(
          (label) =>
            label.leader &&
            segmentHits(label.leader.from, label.leader.to, inflate(candidate, OBSTACLE_CLEARANCE)),
        )
      ) {
        continue;
      }
      if (previous.some((label) => label.leader && leadersCross(leader, label.leader))) {
        continue;
      }
      placed = { partId: own.partId, code: own.code, sheet: own.sheet, ...candidate, fontSizeMm, leader };
      break;
    }
    if (placed) {
      labels.push(placed);
    } else {
      diagnostics.push({
        severity: 'error',
        code: 'PRINT_LABEL_NO_SPACE',
        partId: own.partId,
        message: `${own.code} 旁边没有足够留白放置印刷编号；请重新自动拼板、增加零件间距或减小编号字号。编号不会覆盖零件图案。`,
      });
    }
  }
  return { labels, diagnostics };
}
