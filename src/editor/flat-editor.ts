import type { Part, Project, Vec2 } from '../core/types';
const NS = 'http://www.w3.org/2000/svg';
const path = (p: Vec2[]) => 'M' + p.map((v) => `${v[0]},${-v[1]}`).join('L') + 'Z';
const el = (tag: string, attrs: Record<string, string | number>) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    n.setAttribute(k, String(v));
  }
  return n;
};
export class FlatEditor {
  private svg: SVGSVGElement;
  private hint: HTMLDivElement;
  private part: Part | null = null;
  private project: Project | null = null;
  private drawPoints: Vec2[] | null = null;
  private onDraw?: (outline: Vec2[]) => void;
  private viewBox: { minX: number; minY: number; width: number; height: number } | null = null;
  private pan: {
    pointerId: number;
    startX: number;
    startY: number;
    viewBox: { minX: number; minY: number; width: number; height: number };
  } | null = null;
  private drag: { ring: number; index: number; points: Vec2[] } | null = null;
  constructor(
    private host: HTMLElement,
    private execute: (name: string, args: Record<string, any>) => Promise<any>,
  ) {
    this.svg = el('svg', {
      class: 'flat-svg',
      role: 'img',
      'aria-label': '二维卡纸刀模编辑器',
      tabindex: 0,
    }) as SVGSVGElement;
    this.hint = document.createElement('div');
    this.hint.className = 'flat-hint';
    this.hint.setAttribute('aria-live', 'polite');
    host.append(this.svg, this.hint);
    this.svg.addEventListener('pointerdown', (e) => this.pointerDown(e));
    this.svg.addEventListener('pointermove', (e) => this.pointerMove(e));
    this.svg.addEventListener('pointerup', (e) => this.pointerUp(e));
    this.svg.addEventListener('pointercancel', (e) => this.pointerUp(e));
    this.svg.addEventListener('dblclick', (e) => this.addPoint(e));
    this.svg.addEventListener('contextmenu', (e) => e.preventDefault());
    this.svg.addEventListener('wheel', (e) => this.zoomAt(e), { passive: false });
    this.svg.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && this.drawPoints) {
        e.preventDefault();
        this.finishDrawing();
      }
      if (e.key === 'Escape' && this.drawPoints) {
        e.preventDefault();
        this.cancelDrawing();
      }
      if (e.key === '0') {
        e.preventDefault();
        this.resetView();
      }
    });
  }
  setPart(part: Part | null, project: Project | null) {
    const changed = this.part?.id !== part?.id || this.project?.id !== project?.id;
    this.part = part;
    this.project = project;
    if (changed) {
      this.viewBox = null;
    }
    this.render();
  }
  onToolEvent?: (name: string, data: object) => void;
  snapshot() {
    return {
      partId: this.part?.id,
      viewBox: this.viewBox ? { ...this.viewBox } : null,
      gridSize: this.project?.settings.gridSize,
      snap: this.project?.settings.snap,
      drawing: this.drawPoints !== null,
      pointCount: this.drawPoints?.length ?? 0,
      drag: this.drag ? { index: this.drag.index, ring: this.drag.ring } : null,
    };
  }
  hit(e: PointerEvent | WheelEvent) {
    const matrix = this.svg.getScreenCTM();
    if (!matrix) {
      return this.snapshot();
    }
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
    const target = (e.target as Element).closest('[data-vertex]');
    return {
      ...this.snapshot(),
      point: [pt.x, -pt.y],
      snapped: this.point(e),
      ...(target
        ? {
            vertex: Number(target.getAttribute('data-vertex')),
            ring: Number(target.getAttribute('data-ring')),
          }
        : {}),
    };
  }
  private draft(action: string, points = this.drawPoints) {
    this.onToolEvent?.('onDidChangeDieDraft', {
      ...this.snapshot(),
      action,
      points: points?.map((v) => [...v]) ?? [],
    });
  }
  beginPolygon(onDone: (outline: Vec2[]) => void) {
    this.drawPoints = [];
    this.onDraw = onDone;
    this.draft('begin');
    this.render();
    this.svg.focus();
  }
  get drawingCount() {
    return this.drawPoints?.length;
  }
  resetView() {
    this.viewBox = null;
    this.render();
  }
  cancelDrawing() {
    this.drawPoints = null;
    this.onDraw = undefined;
    this.draft('cancel');
    this.render();
  }
  undoPoint() {
    this.drawPoints?.pop();
    this.draft('undo');
    this.render();
    this.svg.focus();
  }
  insertAt(x: number, y: number) {
    return this.addPoint(new MouseEvent('dblclick', { clientX: x, clientY: y }));
  }
  finishDrawing() {
    if (this.drawPoints && this.drawPoints.length >= 3) {
      const points = this.drawPoints;
      this.drawPoints = null;
      this.draft('finish', points);
      this.onDraw?.(points);
    }
    this.render();
  }
  private point(e: PointerEvent | MouseEvent): Vec2 {
    const p = this.svg.createSVGPoint();
    p.x = e.clientX;
    p.y = e.clientY;
    const local = p.matrixTransform(this.svg.getScreenCTM()!.inverse());
    const snap = this.project?.settings.snap ? this.project.settings.gridSize : 0;
    return [
      snap ? Math.round(local.x / snap) * snap : +local.x.toFixed(3),
      snap ? Math.round(-local.y / snap) * snap : +(-local.y).toFixed(3),
    ];
  }
  private zoomAt(e: WheelEvent) {
    e.preventDefault();
    const matrix = this.svg.getScreenCTM();
    if (!matrix) {
      return;
    }
    const cursor = this.svg.createSVGPoint();
    cursor.x = e.clientX;
    cursor.y = e.clientY;
    const before = cursor.matrixTransform(matrix.inverse());
    const current = this.viewBox;
    if (!current) {
      return;
    }
    const amount = 1 + this.appearance.zoom / 100;
    const factor = e.deltaY < 0 ? amount : 1 / amount;
    const nextWidth = Math.max(current.width / 8, Math.min(current.width * 8, current.width / factor));
    const nextHeight = (current.height * nextWidth) / current.width;
    this.viewBox = {
      minX: before.x - ((before.x - current.minX) * nextWidth) / current.width,
      minY: before.y - ((before.y - current.minY) * nextHeight) / current.height,
      width: nextWidth,
      height: nextHeight,
    };
    this.render();
  }
  private async pointerDown(e: PointerEvent) {
    if (e.button === 2 && this.viewBox) {
      this.pan = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        viewBox: { ...this.viewBox },
      };
      try {
        this.svg.setPointerCapture(e.pointerId);
      } catch {}
      e.preventDefault();
      return;
    }
    if (e.button !== 0) {
      return;
    }
    if (this.drawPoints) {
      this.drawPoints.push(this.point(e));
      this.draft('add');
      this.render();
      return;
    }
    const circle = (e.target as Element).closest('[data-vertex]');
    if (!circle || !this.part || this.part.locked) {
      return;
    }
    const index = +circle.getAttribute('data-vertex')!;
    const ring = +circle.getAttribute('data-ring')!;
    if (e.shiftKey) {
      await this.execute('kap_profile_vertex_remove', {
        projectId: this.project!.id,
        partId: this.part.id,
        ring: ring < 0 ? 'outline' : 'hole',
        ...(ring >= 0 ? { holeIndex: ring } : {}),
        index,
      });
      return;
    }
    this.drag = {
      ring,
      index,
      points: structuredClone(ring < 0 ? this.part.outline : this.part.holes[ring]),
    };
    this.onToolEvent?.('onDidStartVertexDrag', {
      ...this.snapshot(),
      ring,
      index,
      point: this.drag.points[index],
    });
    this.svg.setPointerCapture(e.pointerId);
  }
  private pointerMove(e: PointerEvent) {
    if (this.pan) {
      const rect = this.svg.getBoundingClientRect();
      const dx = ((e.clientX - this.pan.startX) * this.pan.viewBox.width) / Math.max(1, rect.width);
      const dy = ((e.clientY - this.pan.startY) * this.pan.viewBox.height) / Math.max(1, rect.height);
      this.viewBox = {
        ...this.pan.viewBox,
        minX: this.pan.viewBox.minX - dx,
        minY: this.pan.viewBox.minY - dy,
      };
      this.render();
      return;
    }
    if (!this.drag) {
      return;
    }
    this.drag.points[this.drag.index] = this.point(e);
    this.onToolEvent?.('onDidDragVertex', {
      ...this.snapshot(),
      index: this.drag.index,
      ring: this.drag.ring,
      point: this.drag.points[this.drag.index],
    });
    this.render();
  }
  private async pointerUp(e: PointerEvent) {
    if (this.pan?.pointerId === e.pointerId) {
      this.pan = null;
      try {
        this.svg.releasePointerCapture(e.pointerId);
      } catch {}
      return;
    }
    if (!this.drag || !this.part || !this.project) {
      return;
    }
    const d = this.drag;
    const details = { ...this.snapshot(), index: d.index, ring: d.ring, point: d.points[d.index] };
    let committed = false;
    this.drag = null;
    try {
      await this.execute('kap_profile_vertex_update', {
        projectId: this.project.id,
        partId: this.part.id,
        ring: d.ring < 0 ? 'outline' : 'hole',
        ...(d.ring >= 0 ? { holeIndex: d.ring } : {}),
        index: d.index,
        point: d.points[d.index],
      });
      committed = true;
    } finally {
      this.onToolEvent?.('onDidEndVertexDrag', { ...details, committed, trigger: e.type });
      this.render();
    }
  }
  private async addPoint(e: MouseEvent) {
    if (this.drawPoints || !this.part || this.part.locked || !this.project) {
      return;
    }
    const p = this.point(e);
    let nearest: { distance: number; ring: number; index: number } | undefined;
    [this.part.outline, ...this.part.holes].forEach((ring, r) =>
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length];
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
        const distance = Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
        if (!nearest || distance < nearest.distance) {
          nearest = { distance, ring: r - 1, index: i + 1 };
        }
      }),
    );
    if (nearest) {
      const n = nearest as { distance: number; ring: number; index: number };
      await this.execute('kap_profile_vertex_add', {
        projectId: this.project.id,
        partId: this.part.id,
        ring: n.ring < 0 ? 'outline' : 'hole',
        ...(n.ring >= 0 ? { holeIndex: n.ring } : {}),
        index: n.index,
        point: p,
      });
    }
  }
  private appearance = { zoom: 15, grid: true, axes: true, hint: true, background: '#101820' };
  configure(options: typeof this.appearance) {
    this.appearance = options;
    this.hint.hidden = !options.hint;
    this.render();
  }
  private render() {
    const p = this.part;
    const draw = this.drawPoints;
    this.svg.replaceChildren();
    let minX = -100;
    let minY = -100;
    let w = 200;
    let h = 200;
    if (p && !draw) {
      const xs = p.outline.map((v) => v[0]);
      const ys = p.outline.map((v) => v[1]);
      minX = Math.min(...xs);
      minY = -Math.max(...ys);
      w = Math.max(...xs) - minX;
      h = Math.max(...ys) - Math.min(...ys);
      const pad = Math.max(w, h) * 0.16 + 5;
      minX -= pad;
      minY -= pad;
      w += 2 * pad;
      h += 2 * pad;
    }
    if (this.viewBox) {
      minX = this.viewBox.minX;
      minY = this.viewBox.minY;
      w = this.viewBox.width;
      h = this.viewBox.height;
    } else {
      this.viewBox = { minX, minY, width: w, height: h };
    }
    this.svg.setAttribute('viewBox', `${minX} ${minY} ${w} ${h}`);
    const grid = this.project?.settings.gridSize || 10;
    const defs = el('defs', {});
    const pattern = el('pattern', {
      id: 'flat-grid',
      width: grid,
      height: grid,
      patternUnits: 'userSpaceOnUse',
    });
    pattern.append(
      el('path', { d: `M ${grid} 0 L 0 0 0 ${grid}`, fill: 'none', stroke: '#31414a', 'stroke-width': 0.15 }),
    );
    defs.append(pattern);
    this.svg.append(
      defs,
      el('rect', { x: minX, y: minY, width: w, height: h, fill: this.appearance.background }),
      el('rect', {
        x: minX,
        y: minY,
        width: w,
        height: h,
        fill: this.appearance.grid ? 'url(#flat-grid)' : 'none',
      }),
    );
    if (this.appearance.axes) {
      this.svg.append(
        el('line', { x1: minX, x2: minX + w, y1: 0, y2: 0, stroke: '#764a49', 'stroke-width': 0.25 }),
        el('line', { x1: 0, x2: 0, y1: minY, y2: minY + h, stroke: '#4f7655', 'stroke-width': 0.25 }),
      );
    }
    if (draw) {
      if (draw.length) {
        this.svg.append(
          el('polyline', {
            points: draw.map((v) => `${v[0]},${-v[1]}`).join(' '),
            fill: 'none',
            stroke: '#55b9ee',
            'stroke-width': 0.8,
          }),
        );
        draw.forEach((v) => this.svg.append(el('circle', { cx: v[0], cy: -v[1], r: 1.2, fill: '#55b9ee' })));
      }
      this.hint.textContent = '单击添加轮廓点 · Enter 完成 · Esc 取消 · 右键拖拽平移';
      return;
    }
    if (!p) {
      this.hint.textContent = '选择一个零件编辑刀模 · 右键拖拽平移视角';
      return;
    }
    const rings = [p.outline, ...p.holes].map((r, i) =>
      this.drag && this.drag.ring === i - 1 ? this.drag.points : r,
    );
    this.svg.append(
      el('path', {
        d: rings.map(path).join(' '),
        fill: '#b8a581',
        'fill-rule': 'evenodd',
        stroke: '#e5d5b1',
        'stroke-width': 0.45,
      }),
    );
    const radius = Math.max(w, h) * 0.008;
    for (let r = 0; r < rings.length; r++) {
      rings[r].forEach((v, i) => {
        const circle = el('circle', {
          cx: v[0],
          cy: -v[1],
          r: radius,
          fill: r === 0 ? '#55b9ee' : '#f2a64b',
          stroke: '#101820',
          'stroke-width': radius * 0.25,
          'data-vertex': i,
          'data-ring': r - 1,
        });
        const title = el('title', {});
        title.textContent = `${r === 0 ? '轮廓' : '孔 ' + r} 点 ${i}: ${v[0]}, ${v[1]} mm`;
        circle.append(title);
        this.svg.append(circle);
      });
    }
    this.hint.textContent = `${p.code} · mm · 拖点 / 双击加点 / Shift 点击删点 · 右键拖拽平移`;
  }
  dispose() {
    this.svg.remove();
    this.hint.remove();
  }
}
