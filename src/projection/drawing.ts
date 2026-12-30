import type { StraightEdge } from './create';
import type { Part, Vec2 } from '../core/types';
import type { Feature, Plan, Ring, Root } from './types';
import { boundsOf, dist, snapBoundary } from './features';

const color = '#6dd8ff';
const ns = 'http://www.w3.org/2000/svg';
const trace = (ring: Ring) => 'M' + ring.map((q) => q[0] + ',' + -q[1]).join('L') + 'Z';
const fmt = (n: number) => Number(n.toFixed(2));
export type Mark = { points: Ring; color?: string; text?: string };
export interface Drawing {
  a: Part;
  b: Part;
  plan?: Plan;
  createEdge?: StraightEdge;
  slotShape?: Ring;
  features: Feature[];
  selected: Set<string>;
  roots: Root[];
  start?: Vec2;
  source: boolean;
  picking: boolean;
  freeSlot?: boolean;
  overlay: Mark[];
  layers: Set<string>;
  point?: Vec2;
  grid: number;
  snapping: string;
}
export function drawing(
  svg: SVGSVGElement,
  onPoint: (point: Vec2, end?: Vec2) => void,
  select: (id: string) => void,
) {
  let data: Drawing;
  let previous = '';
  let factor = 1;
  let autoFit = true;
  let span = 1;
  let center: Vec2 = [0, 0];
  let drag: { id: number; x: number; y: number; first: Vec2; right: boolean } | undefined;
  const tag = (type: string, params: Record<string, string | number>, text?: string) => {
    const el = svg.ownerDocument.createElementNS(ns, type);
    for (const [name, v] of Object.entries(params)) {
      el.setAttribute(name, String(v));
    }
    if (text) {
      el.textContent = text;
    }
    svg.append(el);
    return el;
  };
  function point(e: MouseEvent) {
    const dom = svg.createSVGPoint();
    dom.x = e.clientX;
    dom.y = e.clientY;
    const p = dom.matrixTransform(svg.getScreenCTM()!.inverse());
    return [p.x, -p.y] as Vec2;
  }
  const unit = () => span / factor / Math.max(1, svg.clientWidth);
  function snap(p: Vec2) {
    const { a, b, source, grid, snapping } = data;
    if (data.freeSlot) {
      return p;
    }
    if (source && data.createEdge) {
      return snapBoundary(p, a.outline).point;
    }
    if (source) {
      const v = a.outline.find((q) => dist(p, q) < unit() * 9);
      return v ?? snapBoundary(p, a.outline).point;
    }
    if (snapping === 'free') {
      return p;
    }
    const box = boundsOf(b.outline);
    const threshold = unit() * 9;
    const centers = b.holes.map((h) => {
      const r = boundsOf(h);
      return [(r.maxX + r.minX) / 2, (r.minY + r.maxY) / 2] as Vec2;
    });
    const close = centers.sort((v, w) => dist(v, p) - dist(w, p))[0];
    if (close && dist(close, p) < threshold) {
      return close;
    }
    const q = snapBoundary(p, b.outline);
    if (q.distance < threshold) {
      return q.point;
    }
    return p.map((v, i) => {
      const m = i ? (box.maxY + box.minY) / 2 : (box.maxX + box.minX) / 2;
      if (Math.abs(m - v) < threshold) {
        return m;
      }
      return grid > 0 ? Math.round(v / grid) * grid : v;
    }) as Vec2;
  }
  const at = (x: number, y: number) => ({ x, y: -y });
  function paint() {
    if (!data) {
      return;
    }
    const { a, b, source, plan, features, selected, roots, start, layers, overlay } = data;
    const target = source ? a : b;
    const aspect = Math.max(0.1, svg.clientWidth / Math.max(1, svg.clientHeight));
    const w = span / factor;
    const h = w / aspect;
    const u = unit();
    svg.setAttribute('viewBox', [center[0] - w / 2, -center[1] - h / 2, w, h].join(' '));
    svg.replaceChildren();
    const path = (ring: Ring, stroke: string, fill = 'none', dash = '', width = 1.4) =>
      tag('path', { d: trace(ring), fill, stroke, 'stroke-width': width * u, 'stroke-dasharray': dash });
    const label = (p: Vec2, t: string, c = '#f5d492') =>
      tag(
        'text',
        {
          ...at(...p),
          'font-size': 11 * u,
          fill: c,
          'text-anchor': 'middle',
          stroke: '#15212c',
          'stroke-width': 3 * u,
          'paint-order': 'stroke',
          'stroke-linejoin': 'round',
          'pointer-events': 'none',
        },
        t,
      );
    const mark = (p: Vec2, c = color) =>
      tag('circle', { cx: p[0], cy: -p[1], r: 3.6 * u, fill: c, stroke: '#14202a', 'stroke-width': u });
    const board = source ? a : (plan?.before ?? b);
    tag('path', {
      d: [board.outline, ...board.holes].map(trace).join(' '),
      fill: '#293947',
      'fill-rule': 'evenodd',
      stroke: '#9baeb9',
      'stroke-width': 1.1 * u,
    });
    const box = boundsOf(target.outline);
    const cx = (box.maxX + box.minX) / 2;
    const cy = (box.maxY + box.minY) / 2;
    for (const [p, q] of [
      [
        [cx, box.minY],
        [cx, box.maxY],
      ],
      [
        [box.minX, cy],
        [box.maxX, cy],
      ],
    ]) {
      tag('line', {
        x1: p[0],
        y1: -p[1],
        x2: q[0],
        y2: -q[1],
        stroke: '#b1ddff47',
        'stroke-width': u,
        'stroke-dasharray': 4 * u + ' ' + 4 * u,
      });
    }
    const dash = 4 * u + ' ' + 3 * u;
    if (source) {
      if (data.createEdge) {
        const { start, end, center, along, normal } = data.createEdge;
        tag('line', {
          x1: start[0],
          y1: -start[1],
          x2: end[0],
          y2: -end[1],
          stroke: '#fac671',
          'stroke-width': 2.5 * u,
        });
        const tip = ([x, y]: Vec2, t: number, n: number): Vec2 => [
          x + (along[0] * t + normal[0] * n) * u,
          y + (along[1] * t + normal[1] * n) * u,
        ];
        const pt = tip(center, 0, -26);
        tag('line', {
          x1: pt[0] - along[0] * 11 * u,
          y1: -pt[1] + along[1] * 11 * u,
          x2: pt[0] + along[0] * 10 * u,
          y2: -pt[1] - along[1] * 10 * u,
          stroke: '#fac671',
          'stroke-width': 1.5 * u,
        });
        path([tip(pt, 10, 0), tip(pt, 4, -3), tip(pt, 4, 3)], '#fac671', '#fac671');
      }
      if (data.slotShape) {
        path(data.slotShape, '#79dbff', '#2078a999', dash);
      }
      for (const [i, f] of features.entries()) {
        const el = path(
          f.outline,
          selected.has(f.id) ? color : '#8295a1',
          selected.has(f.id) ? '#277bab88' : '#374554',
        );
        if (!data.createEdge) {
          el.dataset.feature = f.id;
        }
        label([f.center[0], f.center[1] - f.direction[1] * 10 * u], i + 1 + ' · ' + fmt(f.width));
      }
      for (const pair of roots) {
        pair.forEach((p) => mark(p, '#ffca73'));
      }
      if (start) {
        mark(start, '#ffca73');
      }
    } else if (plan) {
      if (layers.has('old')) {
        for (const r of plan.oldCuts) {
          path(r, '#ffad60', '#ffad6017', dash);
        }
      }
      for (const s of plan.slots) {
        const i = features.findIndex((f) => f.id === s.feature.id);
        const err = plan.problems.some((d) => d.level === 'cut' && (!d.tabId || d.tabId === s.feature.id));
        for (const r of s.cuts) {
          if (layers.has('cuts')) {
            path(r, err ? '#ff807a' : '#6dddac', err ? '#ff766436' : '#53d09938', '', 1.8);
          }
          if (layers.has('sizes')) {
            const br = boundsOf(r);
            label(
              [(br.minX + br.maxX) / 2, br.maxY + 7 * u + (i % 2) * 14 * u],
              String(i + 1) + ' · ' + fmt(s.feature.width),
            );
          }
        }
        for (const [k, c, rings] of [
          ['entry', '#69d5ff', s.entry],
          ['exit', '#d39aff', s.exit],
          ['slice', '#fff4c0', s.slice],
          ['envelope', '#ffc266', s.envelope],
          ['sweep', '#f89ca1', s.sweep],
        ] as const) {
          if (layers.has(k)) {
            for (const r of rings) {
              path(r, c, 'none', k === 'exit' || k === 'sweep' ? dash : '');
            }
          }
        }
      }
      if (data.point) {
        mark(data.point, '#ffcc76');
      }
      for (const m of overlay) {
        const c = /^#[0-9a-f]{6}$/i.test(m.color || '') ? m.color! : color;
        if (m.points.length > 1) {
          tag('polyline', {
            points: m.points.map((p) => p[0] + ',' + -p[1]).join(' '),
            stroke: c,
            'stroke-width': 1.6 * u,
            fill: 'none',
          });
        }
        if (m.text) {
          label(m.points[0], m.text, c);
        }
      }
    }
  }
  function fit() {
    if (!data || !svg.clientWidth) {
      return;
    }
    const box = boundsOf(
      data.source && data.createEdge
        ? [...data.a.outline, ...data.features.flatMap((f) => f.outline)]
        : (data.source ? data.a : data.b).outline,
    );
    span =
      1.2 *
      Math.max(
        box.maxX - box.minX,
        ((box.maxY - box.minY) * svg.clientWidth) / Math.max(1, svg.clientHeight),
        1,
      );
    center = [(box.maxX + box.minX) / 2, (box.maxY + box.minY) / 2];
    factor = 1;
    autoFit = true;
    paint();
  }
  svg.onwheel = (e) => {
    e.preventDefault();
    if (!data) {
      return;
    }
    autoFit = false;
    const before = point(e);
    factor = Math.max(0.1, Math.min(1000, factor * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    paint();
    const after = point(e);
    center = [center[0] + before[0] - after[0], center[1] + before[1] - after[1]];
    paint();
  };
  svg.oncontextmenu = (e) => e.preventDefault();
  svg.onpointerdown = (e) => {
    if (!data || ![0, 2].includes(e.button)) {
      return;
    }
    if (!e.button && !data.start && !data.picking) {
      const id = (e.target as SVGElement).dataset.feature;
      if (id) {
        select(id);
        return;
      }
    }
    const first = point(e);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, first, right: e.button === 2 };
    svg.setPointerCapture(e.pointerId);
  };
  svg.onpointermove = (e) => {
    if (!drag || drag.id !== e.pointerId) {
      return;
    }
    if (drag.right) {
      autoFit = false;
      center = [center[0] - (e.clientX - drag.x) * unit(), center[1] + (e.clientY - drag.y) * unit()];
      drag.x = e.clientX;
      drag.y = e.clientY;
      paint();
    } else if (data.source && !data.createEdge && !data.freeSlot) {
      svg.querySelector('.pj-box')?.remove();
      const p = point(e);
      const s = drag.first;
      tag('rect', {
        class: 'pj-box',
        x: Math.min(s[0], p[0]),
        y: -Math.max(s[1], p[1]),
        width: Math.abs(s[0] - p[0]),
        height: Math.abs(s[1] - p[1]),
        stroke: color,
        'stroke-width': unit(),
        fill: '#57b7ff22',
      });
    }
  };
  svg.onpointercancel = () => {
    drag = undefined;
    paint();
  };
  svg.onpointerup = (e) => {
    if (!drag || drag.id !== e.pointerId) {
      return;
    }
    const d = drag;
    drag = undefined;
    paint();
    if (!d.right) {
      const p = point(e);
      if (data.source && !data.createEdge && !data.freeSlot && dist(d.first, p) > unit() * 8) {
        onPoint(d.first, p);
      } else {
        onPoint(snap(p));
      }
    }
  };
  const observer = new ResizeObserver(() => {
    if (autoFit) {
      fit();
    } else {
      paint();
    }
  });
  observer.observe(svg);
  return {
    refresh(next: Drawing) {
      data = next;
      const id =
        (data.source ? data.a.id : data.b.id) +
        ':' +
        data.source +
        ':' +
        (data.freeSlot ? 'slot' : data.createEdge ? 'tab' : 'project');
      if (previous !== id || (data.createEdge && data.source && autoFit && data.features.length)) {
        previous = id;
        fit();
      } else {
        paint();
      }
    },
    fit,
    dispose() {
      observer.disconnect();
    },
  };
}
