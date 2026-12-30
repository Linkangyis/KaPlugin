import { escapeHtml as clean } from '../ui/fields';
import { dialogElement, mountDialog, dialogHeader } from '../ui/dialog';
import { focusPanel } from '../editor/native-panels';
import { partBounds, partQuaternion, orientedRectangle } from '../core/geometry';
import { Vector3 } from 'three';
import { validateToolArguments } from '../core/schema';
import { getPartManufacturing } from '../manufacturing/stocks';
import { registry as ext, type Entry } from '../extensions/registry';
import { condition } from '../extensions/api';
import { describePose } from './section';
import { cutProfile } from './plan';
import { projectionTask } from './compute';
import { boundsOf, manualTabs, tabEdges, sameRing, snapBoundary, type TabEdge } from './features';
import { straightEdges, defaultEdge, edgeOffset, createTabs, type StraightEdge } from './create';
import { drawing, type Mark } from './drawing';
import { projectionScene } from './scene';
import { status, states, resolveFeatures } from './links';
import type { Part, Project, Vec2, Vec3 } from '../core/types';
import type { Feature, Plan, ProjectionRequest, Root, NewTab, Profile, Ring } from './types';
import './panel.css';

type Options = {
  project: () => Project | null;
  selection: () => string[];
  execute: (name: string, args: any) => Promise<any>;
  watch: (fn: () => void) => () => void;
  attach: (doc: Document) => void;
  highlight: (ids: string[] | null) => void;
  blocked: () => boolean;
  notify: (s: string) => void;
};
let active: { focus: () => void; close: () => void; change: (id: string) => void } | undefined;
const partNormal = (p: Part) => new Vector3(0, 0, 1).applyQuaternion(partQuaternion(p));
const num = (v: number) => Number(v.toFixed(3));
export function linkRows(p: Project) {
  if (!p.projections?.length) {
    return '';
  }
  const code = (id: string) => clean(p.parts.find((v) => v.id === id)?.code || '—');
  return (
    '<div class="pj-links"><strong>投影关联 · ' +
    p.projections.length +
    '</strong>' +
    p.projections
      .map((l) => {
        const s = status(p, l);
        return (
          '<div class="pj-link-item"><button data-action="projection" data-id="' +
          clean(l.id) +
          '" title="查看新旧孔位、更新或解除关联"><span>' +
          code(l.partA) +
          ' → ' +
          code(l.partB) +
          '</span><small class="pj-' +
          s +
          '">' +
          states[s] +
          ' · ' +
          l.roots.length +
          ' 舌</small></button><button data-action="projection-locate" data-id="' +
          clean(l.id) +
          '" title="选中并聚焦这两块板件">定位</button></div>'
        );
      })
      .join('') +
    '</div>'
  );
}
function template() {
  const layer = (key: string, name: string, on = false) =>
    '<label data-layer="' +
    key +
    '"><input type="checkbox" ' +
    (on ? 'checked' : '') +
    '>' +
    name +
    '</label>';
  const field = (id: string, name: string, step = 1) =>
    '<label>' + name + '<input type="number" name="' + id + '" value="0" step="' + step + '"></label>';
  return [
    dialogHeader('插舌与开槽', '关闭', 'data-do="cancel"'),
    `\n`,
    ` <div class="pj-body">\n`,
    ` <div class="pj-actions pj-row">\n`,
    ` <div class="pj-switch" role="group" aria-label="两板插接">`,
    `<button data-op="existing">使用已有插舌</button>`,
    `<button data-op="pair">创建插舌并开槽</button></div>\n`,
    ` <span class="pj-divide"></span>`,
    `<select name="solo" aria-label="单板加工">`,
    `<option value="" disabled>单板加工</option>`,
    `<option value="tab">单板 · 只做插舌</option>`,
    `<option value="slot">单板 · 只开槽</option></select>\n`,
    ` <div class="pj-fill"></div>`,
    `<span data-role="effect"></span></div>\n`,
    ` <div class="pj-top">`,
    `<label>`,
    `<strong>A</strong> <span data-role="boardLabel">插舌板</span>`,
    `<select name="a"></select></label>\n`,
    ` <button data-do="swap" title="交换插舌板与承接板" aria-label="交换板件">⇄</button>\n`,
    ` <label class="pj-pair-only">`,
    `<strong>B</strong> 承接板<select name="b"></select></label>\n`,
    ` <button data-do="reuse" title="使用主画布中选取的两块板">读取选择</button>\n`,
    ` <select name="link" aria-label="投影关联"></select>\n`,
    ` <span data-slot="toolbar"></span></div>\n`,
    ` <div class="pj-columns">\n`,
    `  <section class="pj-view">`,
    `<div class="pj-row"><b title="左键旋转，右键平移，双击承接板可选面和落点">三维试装</b>`,
    `<small data-role="angle"></small>`,
    `<div class="pj-fill"></div>\n`,
    `   <button data-do="front">正视</button>`,
    `<button data-do="side">侧视</button>`,
    `<button data-do="fit">复位</button></div>\n`,
    `   <div class="pj-space">`,
    `<small data-role="sceneHint">左键旋转 · 右键平移 · 双击承接面定位</small></div>\n`,
    `   <div class="pj-row pj-slider">`,
    `<button data-do="play">▷ 试插</button>`,
    `<input name="travel" aria-label="装入进度" type="range" min="0" max="1" step=".005" value="1">`,
    `<small data-role="progress">100%</small>\n`,
    `   <label>透明`,
    `<input name="opacity" type="range" min="0" max="1" step=".01" value=".52"></label></div>\n`,
    `  </section>\n`,
    `  <section class="pj-view">`,
    `<div class="pj-row"><b>二维刀模</b>\n`,
    `    <button data-do="target" class="active">孔位 B</button>`,
    `<button data-do="source">选舌 A</button>\n`,
    `    <button data-do="roots" title="从插舌根部一端出发，沿外轮廓跨过舌尖到另一端">手选根部</button>\n`,
    `    <button data-do="auto">自动识别</button>\n`,
    `    <div class="pj-fill"></div>`,
    `<button data-do="reset2">复位</button></div>\n`,
    `    <div class="pj-drawing">`,
    `<svg class="pj-map" role="img" aria-label="投影刀模"></svg>`,
    `<small data-role="hint"></small></div>\n`,
    `    <div class="pj-row pj-layers">`,
    layer('cuts', '通槽', true),
    layer('entry', '入口', true),
    layer('exit', '出口', true),
    layer('envelope', '包络'),
    layer('sweep', '让位'),
    layer('old', '原孔', true),
    layer('sizes', '尺寸', true),
    layer('slice', '剖切'),
    `\n    `,
    `<input type="range" name="section" aria-label="剖切深度" min="0" max="1" step=".01" value=".5"></div>\n`,
    `  </section>\n`,
    ` </div>\n`,
    ` <section class="pj-options">\n`,
    `  <div class="pj-row pj-wrap pj-generator" hidden>\n`,
    `   <label title="按 A 刀模逆时针编号，也可直接点击外边">`,
    `<strong>A 直边</strong>`,
    `<select name="sideIndex" aria-label="A 直边"></select></label>\n   `,
    field('shift', '偏移 mm', 0.1),
    `<button data-do="midpoint" title="回到所选直边的中点">边中点</button>\n   `,
    field('width', '舌宽 mm', 0.1),
    field('depth', '舌深 mm', 0.1),
    field('count', '数量'),
    field('pitch', '中心距 mm', 0.1),
    `\n`,
    `   <label class="pj-pair-only">连接名`,
    `<input name="jointName" type="text" maxlength="240" placeholder="自动命名"></label>\n`,
    `  </div>\n`,
    `  <div class="pj-row pj-wrap pj-cut" hidden>\n   `,
    field('cutX', '中心 X mm', 0.1),
    field('cutY', '中心 Y mm', 0.1),
    field('cutWidth', '槽长 mm', 0.1),
    field('cutHeight', '槽宽 mm', 0.1),
    field('cutAngle', '角度 °'),
    `\n`,
    `   <label>`,
    `<input name="openCut" type="checkbox">允许开边槽</label>\n`,
    `  </div>\n`,
    `  <div class="pj-pair-only">\n`,
    `  <div class="pj-row pj-wrap">\n`,
    `   <label class="pj-source-edge" title="按 A 板二维刀模的方向识别，切换插舌边会重新试装">`,
    `<strong>A 插舌边</strong>`,
    `<select name="tabEdge" aria-label="A 插舌边"></select></label>\n`,
    `   <select name="mode" aria-label="定位方式">`,
    `<option value="current">当前装配位置</option>`,
    `<option value="manual">手动试装定位</option>`,
    `<option value="saved">保存的定位</option></select>\n`,
    `   <label title="B 板的正反面，切换后进入手动试装">`,
    `<strong>B 承接面</strong>`,
    `<select name="face">`,
    `<option value="front">正面 +Z</option>`,
    `<option value="back">背面 −Z</option></select></label>\n   `,
    field('inclination', '倾角 °'),
    `<div class="pj-presets">`,
    [90, 60, 45, 30].map((n) => '<button data-degree="' + n + '">' + n + '°</button>').join(''),
    `</div>\n   `,
    field('rotation', '平面旋转 °'),
    `<button data-do="quarter" title="绕 B 板法线转动整组插舌，保持板间倾角不变">转 90°</button>`,
    `<label>`,
    `<input type="checkbox" name="reverse">反向倾斜</label>\n`,
    `   <span data-slot="source"></span>\n`,
    `  </div>\n`,
    `  <div class="pj-row pj-wrap">\n   `,
    field('x', 'X mm', 0.1),
    field('y', 'Y mm', 0.1),
    `<button data-do="center" title="将插舌组的落点移到 B 板包围框中心">居中</button>\n`,
    `   <select name="snap" aria-label="吸附">`,
    `<option value="snap">吸附边、孔、中心及网格</option>`,
    `<option value="free">自由落点</option></select>\n   `,
    field('clearance', '总间隙 mm', 0.01),
    `<button data-do="stock">跟随板材</button>\n`,
    `   <label>`,
    `<input name="edge" type="checkbox">允许开边槽</label>`,
    `<label>`,
    `<input name="relief" type="checkbox">沿装入方向让位</label>\n`,
    `   <span data-slot="target"></span>\n`,
    `  </div></div>\n`,
    ` </section>\n`,
    ` <div class="pj-list">`,
    `<div class="pj-row">`,
    `<strong data-role="summary">插舌</strong>`,
    `<button data-do="all">全选</button>`,
    `<button data-do="none">清空</button>\n`,
    ` <span data-slot="results"></span>`,
    `<div class="pj-fill"></div>`,
    `<small data-role="material"></small></div>\n`,
    ` <div class="pj-table">`,
    `<table>`,
    `<thead>`,
    `<tr>`,
    `<th>使用</th>`,
    `<th>A 插舌边</th>`,
    `<th>舌宽</th>`,
    `<th>舌深</th>`,
    `<th>板厚</th>`,
    `<th>中心距</th>`,
    `<th>净间距</th>`,
    `<th title="沿舌根方向的板宽，两侧到板边的距离">板宽 · 两端余量</th>`,
    `<th>根部 X / Y</th>`,
    `<th>投影结果 · mm</th></tr></thead>`,
    `<tbody></tbody></table></div></div>\n`,
    ` <div class="pj-note" role="status"></div>\n`,
    ` <div class="pj-row pj-footer">\n`,
    `  <label>`,
    `<input type="checkbox" name="linked" checked>保留关联</label>\n`,
    `  <label>`,
    `<input name="move" type="checkbox">同步摆放 A</label>\n`,
    `  <label>`,
    `<input name="connect" type="checkbox">建立连接</label>\n`,
    `  <span data-slot="footer"></span>`,
    `<div class="pj-fill"></div>\n`,
    `  <button data-do="detach">解除关联</button>`,
    `<button data-do="reload">重新读取</button>\n`,
    `  <button data-do="cancel">取消</button>`,
    `<button data-do="reference">仅保留参考</button>`,
    `<button data-do="apply" class="primary">应用开孔</button>\n`,
    ` </div></div>`,
  ].join('');
}
export function openProjection(opts: Options, initial: ProjectionRequest = {}) {
  if (active) {
    active.focus();
    if (initial.projectionId) {
      active.change(initial.projectionId);
    }
    return;
  }
  const p0 = opts.project();
  if (!p0?.parts.length) {
    opts.notify('请先创建一块板。');
    return;
  }
  try {
    validateToolArguments('kap_projection_preview', { ...initial, projectId: p0.id });
  } catch {
    opts.notify('投影参数不符合要求，请检查板件、角度和坐标。');
    return;
  }
  const dialog = dialogElement({
    className: 'pj-dialog',
    width: 1180,
    panel: 'projection',
    html: template(),
  });
  const q = <T extends HTMLElement = HTMLElement>(s: string) => dialog.querySelector<T>(s)!;
  const input = (n: string) => q<HTMLInputElement>('[name="' + n + '"]');
  const value = (n: string) => input(n).value;
  const check = (n: string) => input(n).checked;
  const btn = (id: string) => q<HTMLButtonElement>('[data-do="' + id + '"]');
  const field = (id: string) => q('[data-role="' + id + '"]');
  const note = q('[role="status"]');
  const message = (s: string, bad = false) => {
    note.textContent = s;
    note.title = s;
    note.classList.toggle('pj-error', bad);
  };
  const error = (e: any) => message(e?.message || String(e), true);
  const emit = (key: string, data: object = {}) =>
    void ext.emit(key, { projectId: p.id, revision: p.revision, partA: a?.id, partB: b?.id, ...data }, p);
  let p = p0;
  let a: Part;
  let b: Part;
  let features: Feature[] = [];
  let chosen = new Set<string>();
  let roots: Root[] = [];
  let start: Vec2 | undefined;
  type Operation = 'existing' | 'pair' | 'tab' | 'slot';
  let op: Operation = 'existing';
  let lines: StraightEdge[] = [];
  let singleProfile: Profile | undefined;
  let slotShape: Ring | undefined;
  const single = () => op === 'tab' || op === 'slot';
  const creating = () => op === 'pair' || op === 'tab';
  let source = false;
  let picking = false;
  let follow = true;
  let dead = false;
  let stale = false;
  let busy = false;
  let pending = false;
  let selectionChanged = false;
  let plan: Plan | undefined;
  let overlay: Mark[] = [];
  let worker: AbortController | undefined;
  let generation = 0;
  let frame = 0;
  let timer = 0;
  let scene: ReturnType<typeof projectionScene> | undefined;
  let detecting = false;
  let edges: TabEdge[] = [];
  let linkedRoots: Root[] | undefined;
  let canSuggestTrial = false;
  const rootInput = () => linkedRoots ?? roots;
  const edgeFor = (id: string) => edges.find((e) => e.tabIds.includes(id));
  const selectedEdge = () =>
    edges.find((edge) => chosen.size > 0 && [...chosen].every((id) => edge.tabIds.includes(id)));
  const link = () => p.projections?.find((l) => l.id === value('link'));
  const mm = (n: string) => {
    const v = Number(value(n));
    if (!Number.isFinite(v) || !value(n).trim()) {
      throw Error('请填写有效的毫米数或角度。');
    }
    return v;
  };
  const fill = (n: string, v: number) => (input(n).value = String(num(v)));
  const layers = () =>
    new Set(
      [...dialog.querySelectorAll<HTMLElement>('[data-layer]')]
        .filter((v) => v.querySelector('input')?.checked)
        .map((v) => v.dataset.layer!),
    );
  function placePoint(pt: Vec2, face?: 'front' | 'back') {
    if (busy || stale || (link() && picking)) {
      return;
    }
    if (face) {
      input('face').value = face;
    }
    input('mode').value = 'manual';
    fill('x', pt[0]);
    fill('y', pt[1]);
    schedule();
  }
  const placement = () => ({
    point: [mm('x'), mm('y')] as Vec2,
    face: value('face') as 'front' | 'back',
    inclination: mm('inclination'),
    rotation: mm('rotation'),
    reverse: check('reverse'),
  });
  function newTab(): NewTab {
    const count = mm('count');
    const name = value('jointName').trim();
    const tab = {
      edgeIndex: mm('sideIndex'),
      offset: mm('shift'),
      width: mm('width'),
      depth: mm('depth'),
      count,
      ...(count > 1 ? { pitch: mm('pitch') } : {}),
      ...(name ? { name } : {}),
    };
    if (count < 1 || !Number.isSafeInteger(count) || tab.width <= 0 || tab.depth <= 0) {
      throw Error('舌宽和舌深须大于零，数量须为正整数。');
    }
    if (count > 1 && tab.pitch! <= tab.width) {
      throw Error('中心距必须大于舌宽。');
    }
    return tab;
  }
  const params = (): ProjectionRequest => ({
    partA: a.id,
    partB: b.id,
    ...(link() ? { projectionId: link()!.id, useCurrent: value('mode') === 'current' } : {}),
    ...(creating()
      ? { newTab: newTab() }
      : {
          ...(rootInput().length ? { roots: rootInput() } : {}),
          ...(selectionChanged ? { tabIds: [...chosen] } : {}),
        }),
    ...(value('mode') === 'manual' ? { placement: placement() } : {}),
    ...(!follow ? { clearance: mm('clearance') } : link() && !link()!.stockFit ? { stockFit: true } : {}),
    edge: check('edge'),
    relief: check('relief'),
  });
  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
    btn('play').textContent = '▷ 试插';
  }
  function move() {
    const t = +value('travel');
    scene?.slide(1 - t);
    field('progress').textContent = Math.round(t * 100) + '%';
  }
  function draw() {
    if (!a || !b) {
      return;
    }
    field('hint').textContent = source
      ? picking
        ? start
          ? '选择根部另一端 · Esc 取消'
          : '按顺序点选根部两端 · 自动吸附轮廓'
        : edges.length > 1
          ? '点其他边的插舌切换整边 · 同边点选增减'
          : '点选或框选插舌 · 右键平移 · 滚轮缩放'
      : '点击设置 B 中面落点 · 右键平移 · 滚轮缩放';
    if (creating() && source) {
      field('hint').textContent = '点外边设置舌组中心 · 偏移沿高亮箭头为正';
    }
    if (op === 'slot') {
      field('hint').textContent = '点击刀模设置槽中心 · 右键平移 · 滚轮缩放';
    }
    btn('source').classList.toggle('active', source);
    btn('target').classList.toggle('active', !source);
    btn('roots').classList.toggle('active', picking);
    dialog.toggleAttribute('data-picking-root', picking);
    map.refresh({
      a,
      b,
      plan,
      freeSlot: op === 'slot',
      createEdge: creating() ? lines[+value('sideIndex')] : undefined,
      slotShape,
      features,
      selected: chosen,
      roots,
      start,
      source,
      picking,
      overlay,
      layers: layers(),
      point: value('mode') === 'manual' ? [+value('x'), +value('y')] : undefined,
      grid: p.settings.gridSize,
      snapping: value('snap'),
    });
  }
  function table() {
    const body = q('tbody');
    body.replaceChildren();
    field('summary').textContent = '插舌 · ' + chosen.size + ' / ' + features.length;
    for (const [i, f] of features.entries()) {
      const tr = dialog.ownerDocument.createElement('tr');
      const slot = plan?.slots.find((v) => v.feature.id === f.id);
      const code = plan?.problems.find((v) => v.tabId === f.id && v.level !== 'warning');
      const box = slot?.cuts[0] ? boundsOf(slot.cuts[0]) : undefined;
      const row = [f.width, f.depth, f.thickness, f.pitch, f.gap];
      tr.innerHTML =
        '<td><label><input type="checkbox" data-tab="' +
        clean(f.id) +
        '" ' +
        (chosen.has(f.id) ? 'checked' : '') +
        '>' +
        String(i + 1).padStart(2, '0') +
        '</label></td>' +
        row.map((x) => '<td>' + (x === undefined ? '—' : num(x)) + '</td>').join('') +
        '<td>' +
        num(f.boardSpan) +
        ' · ' +
        f.edgeDistances.map(num).join(' / ') +
        '</td><td>' +
        f.center.map(num).join(' / ') +
        '</td><td></td>';
      if (creating()) {
        tr.cells[0].textContent = String(i + 1).padStart(2, '0');
      }
      const cell = tr.insertCell(1);
      const edge = edgeFor(f.id);
      if (creating()) {
        cell.textContent = lines[+value('sideIndex')]?.label ?? '';
      } else if (edge) {
        const pick = dialog.ownerDocument.createElement('button');
        pick.dataset.pickEdge = edge.tabIds[0];
        pick.textContent = edge.label;
        pick.title = '只用' + edge.label + '的 ' + edge.tabIds.length + ' 枚插舌试装';
        pick.classList.toggle('active', chosen.has(f.id));
        cell.append(pick);
      }
      const last = tr.lastElementChild!;
      last.textContent =
        op === 'tab'
          ? '仅修改 A'
          : code
            ? code.message
            : box
              ? '包围框 ' + num(box.maxX - box.minX) + ' × ' + num(box.maxY - box.minY)
              : '—';
      if (code) {
        last.classList.add('pj-error');
      }
      body.append(tr);
    }
  }
  function ui() {
    const l = link();
    const disabled = busy || stale || pending || detecting || !!start;
    dialog.dataset.operation = op;
    for (const t of dialog.querySelectorAll<HTMLButtonElement>('[data-op]')) {
      t.classList.toggle('active', t.dataset.op === op);
      t.setAttribute('aria-pressed', String(t.dataset.op === op));
      t.disabled = busy || stale || (p.parts.length < 2 && ['existing', 'pair'].includes(t.dataset.op!));
    }
    const one = single();
    const make = creating();
    input('solo').value = one ? op : '';
    input('solo').disabled = busy || stale;
    const effect = one
      ? '只修改当前板件'
      : make
        ? 'A 新增插舌 · B 开槽'
        : l
          ? '更新 B 的关联槽位'
          : '沿用 A 的插舌 · B 开槽';
    field('effect').textContent =
      effect + (one ? '' : (check('move') ? ' · 移动 A' : '') + (check('connect') ? ' · 建立连接' : ''));
    field('boardLabel').textContent = one ? '加工板件' : '插舌板';
    q('th').textContent = make ? '序号' : '使用';
    btn('swap').hidden = one;
    input('link').hidden = one;
    q('.pj-generator').hidden = !make;
    q('.pj-cut').hidden = op !== 'slot';
    q('.pj-list').hidden = op === 'slot';
    q('.pj-source-edge').hidden = op !== 'existing';
    input('pitch').disabled = Number(value('count')) <= 1;
    input('jointName').disabled = !check('connect');
    input('jointName').title = check('connect') ? '多枚插舌将自动添加编号' : '勾选「建立连接」后可填写';
    btn('source').textContent = make ? '选边 A' : '选舌 A';
    for (const key of ['all', 'none', 'auto', 'roots']) {
      btn(key).hidden = op !== 'existing';
    }
    for (const key of ['source', 'target']) {
      btn(key).hidden = one;
    }
    for (const key of ['linked', 'connect', 'move']) {
      input(key).closest('label')!.hidden = one;
    }
    q('.pj-slider').hidden = one;
    q('.pj-layers').hidden = one;
    q('.pj-space').parentElement!.querySelector('b')!.textContent = one ? '三维预览' : '三维试装';
    const currentEdge = selectedEdge();
    const edgeId = currentEdge?.tabIds[0] ?? '';
    const partial = !!currentEdge && currentEdge.tabIds.length !== chosen.size;
    const label = partial
      ? currentEdge!.label + ' · 已选 ' + chosen.size
      : !features.length
        ? '手选根部'
        : !chosen.size
          ? '请选择插舌边'
          : '多边 · 自选';
    const list = edges.map(
      (e) => [e.tabIds[0], e.label + ' · ' + e.tabIds.length + ' 舌'] as [string, string],
    );
    if (!edgeId || partial) {
      list.unshift(['', label]);
    }
    options('tabEdge', list);
    input('tabEdge').value = partial ? '' : edgeId;
    btn('all').textContent = edges.length > 1 ? '全选本边' : '全选';
    btn('all').disabled = edges.length > 1 && !currentEdge;
    if (!edgeId || partial) {
      q<HTMLOptionElement>('[name=tabEdge] option').disabled = true;
    }
    input('tabEdge').disabled = busy || stale || detecting || !edges.length;
    input('face').disabled = busy || stale || detecting;
    field('sceneHint').textContent =
      edges.length > 1
        ? '边名按 A 刀模 · 点选整边 · 拖动旋转 · 双击 B 定位'
        : '左键旋转 · 右键平移 · 双击承接面定位';
    for (const k of ['rotation', 'inclination', 'reverse', 'x', 'y', 'snap']) {
      input(k).disabled = value('mode') !== 'manual';
    }
    q<HTMLOptionElement>('[value="saved"]').disabled = !l;
    for (const k of ['a', 'b']) {
      input(k).disabled = !!l;
    }
    for (const key of ['reuse', 'swap']) {
      btn(key).disabled = !!l;
    }
    input('linked').disabled = !!l || check('connect');
    if (check('connect')) {
      input('linked').checked = true;
    }
    input('move').disabled = a.locked;
    btn('reference').title = '只保存试装方案，不修改板件、孔位或连接。';
    btn('apply').disabled =
      disabled ||
      b.locked ||
      !plan?.cuttable ||
      (check('connect') && (!plan?.fits || (!plan.placed && !check('move'))));
    btn('apply').textContent = l && !l.referenceOnly ? '更新孔槽' : '应用开孔';
    if (op === 'pair') {
      btn('apply').textContent = '创建插舌并开槽';
      btn('apply').disabled ||= a.locked || !plan?.fits;
    }
    if (one) {
      btn('apply').textContent = op === 'tab' ? '创建插舌' : '应用开槽';
      btn('apply').disabled = disabled || a.locked || !singleProfile;
      field('sceneHint').textContent = '左键旋转 · 右键平移 · 滚轮缩放';
    }
    btn('reference').hidden = op !== 'existing' || (!!l && !l.referenceOnly);
    btn('reference').disabled =
      disabled || b.locked || !plan?.slots.length || plan.slots.length !== chosen.size;
    btn('detach').hidden = !l;
    btn('detach').disabled = busy || stale || b.locked;
    btn('play').disabled = !plan?.distance || disabled;
    btn('reload').hidden = !stale;
    field('angle').textContent = plan?.slots.length
      ? num(plan.slots[0].angle) + '° · ' + (plan.slots[0].face === 'front' ? '正面' : '背面')
      : '';
    field('material').textContent = one
      ? '板厚 ' + num(a.thickness) + ' mm'
      : 'A ' +
        num(a.thickness) +
        ' mm · B ' +
        num(b.thickness) +
        ' mm · ' +
        getPartManufacturing(p, b).materialName;
    btn('stock').classList.toggle('active', follow);
  }
  function emitSelection() {
    emit('onDidChangeProjectionSelection', { tabIds: [...chosen], edge: selectedEdge() });
  }
  function choose(ids: string[], trial = false) {
    if (dead || busy || stale || detecting) {
      return;
    }
    const before = selectedEdge();
    chosen = new Set(ids);
    picking = false;
    start = undefined;
    const after = selectedEdge();
    if (trial || (after && after !== before && edges.length > 1)) {
      input('mode').value = 'manual';
    }
    if (trial) {
      input('travel').value = '1';
    }
    canSuggestTrial = false;
    selectionChanged = true;
    emitSelection();
    schedule();
  }
  function pickEdge(id: string) {
    const edge = edgeFor(id);
    if (edge) {
      choose(edge.tabIds, true);
    }
  }
  function toggle(id: string, wholeEdge = false) {
    const edge = edgeFor(id);
    if (!edge) {
      return;
    }
    if (!chosen.has(id) && chosen.size > 0 && selectedEdge() !== edge) {
      choose(wholeEdge ? edge.tabIds : [id], true);
      return;
    }
    choose(chosen.has(id) ? [...chosen].filter((x) => x !== id) : [...chosen, id]);
  }
  const map = drawing(
    dialog.querySelector<SVGSVGElement>('.pj-map')!,
    (pt, end) => {
      if (stale || busy || detecting) {
        return;
      }
      if (op === 'slot') {
        fill('cutX', pt[0]);
        fill('cutY', pt[1]);
        schedule();
        return;
      }
      if (source && creating()) {
        const near = snapBoundary(pt, a.outline);
        const line = lines[near.at];
        if (!line) {
          return;
        }
        const offset = edgeOffset(line, near.point);
        const center = Math.abs(offset) < Math.min(1, line.length * 0.04);
        changeLine(line, center ? 0 : offset);
        return;
      }
      if (source) {
        if (end) {
          choose(
            features
              .filter((f) =>
                f.outline.some(
                  ([x, y]) =>
                    x >= Math.min(pt[0], end[0]) &&
                    x <= Math.max(pt[0], end[0]) &&
                    y >= Math.min(pt[1], end[1]) &&
                    y <= Math.max(pt[1], end[1]),
                ),
              )
              .map((f) => f.id),
          );
          return;
        }
        if (!picking && features.length) {
          return;
        }
        if (!start) {
          picking = true;
          start = pt;
          draw();
          ui();
          return;
        }
        let pair: Root = [start, pt];
        try {
          try {
            manualTabs(a, [pair]);
          } catch {
            pair = [pt, start];
            manualTabs(a, [pair]);
          }
          roots.push(pair);
          emit('onDidPickProjectionRoot', { root: pair });
          start = undefined;
          picking = false;
          selectionChanged = false;
          detect();
        } catch (e) {
          error(e);
          start = undefined;
          draw();
          ui();
        }
      } else {
        placePoint(pt);
      }
    },
    (id) => {
      if (op === 'existing' && !picking && !detecting) {
        toggle(id, true);
      }
    },
  );
  async function detect(ids?: string[], lost = false, prior?: Feature[], suggestCreation = false) {
    if (stale || dead || busy) {
      return;
    }
    const epoch = ++generation;
    worker?.abort();
    clearTimeout(timer);
    stop();
    const signal = (worker = new AbortController()).signal;
    detecting = true;
    pending = false;
    plan = undefined;
    features = [];
    edges = [];
    linkedRoots = undefined;
    chosen.clear();
    overlay = [];
    ui();
    table();
    draw();
    try {
      const args = { partA: a.id, ...(roots.length ? { roots } : {}), projectId: p.id };
      validateToolArguments('kap_tab_detect', args);
      await ext.emit('onWillDetectTabs', { args }, p);
      if (dead || epoch !== generation) {
        return;
      }
      const result = await projectionTask(p, 'kap_tab_detect', args, signal);
      if (dead || epoch !== generation) {
        return;
      }
      features = result.features;
      if (!features.length && suggestCreation && !roots.length && !link() && !a.locked && !b.locked) {
        load({ partA: a.id, partB: b.id }, 'pair', true);
        return;
      }
      // Updates resolve only their old roots unless an explicit root list is supplied.
      // Keep the original root IDs first and append other detected edges to the picker.
      if (link() && !roots.length && !ids?.some((id) => id.startsWith('tab-'))) {
        const saved = prior ?? [];
        features = [
          ...saved,
          ...features.filter((f) => !saved.some((g) => sameRing(f.outline, g.outline))),
        ].map((f, i) => ({ ...f, id: 'root-' + (i + 1) }));
        linkedRoots = features.map((f) => f.root);
        if (prior) {
          ids ??= saved.map((f) => f.id);
        }
      }
      edges = tabEdges(features);
      if (!features.length) {
        source = true;
        picking = true;
      } else if (
        !link() &&
        !ids &&
        value('mode') === 'current' &&
        Math.abs(partNormal(a).dot(partNormal(b))) > 1 - 1e-8
      ) {
        input('mode').value = 'manual';
      }
      if (lost && !ids) {
        ids = [];
        picking = !features.length;
      }
      canSuggestTrial = !ids && !link() && !roots.length && value('mode') === 'current';
      if (!ids && edges.length > 1 && value('mode') !== 'current') {
        ids = edges[0].tabIds;
      }
      chosen = new Set(ids ?? features.map((f) => f.id));
      selectionChanged = !!ids;
      emit('onDidDetectTabs', {
        args: { ...args, ...(linkedRoots?.length ? { roots: linkedRoots } : {}) },
        result: { ...result, features, edges },
      });
      detecting = false;
      schedule();
      if (lost && !ids?.length) {
        message('来源变化，请重新选择 A 插舌边或手选根部。', true);
      }
    } catch (e: any) {
      if (dead || epoch !== generation) {
        return;
      }
      error(e);
      emit('onDidFailProjection', { message: e.message });
    } finally {
      if (epoch === generation) {
        detecting = false;
        ui();
      }
    }
  }
  function options(n: string, items: [string, string][]) {
    input(n).replaceChildren(
      ...items.map(([id, label]) => {
        const el = dialog.ownerDocument.createElement('option');
        el.value = id;
        el.textContent = label;
        return el;
      }),
    );
  }
  const savedFields = new Map<
    Operation,
    {
      request: ProjectionRequest;
      values: Record<string, string>;
      checked: Record<string, boolean>;
      source: boolean;
    }
  >();
  const fields = [
    'shift',
    'width',
    'depth',
    'count',
    'pitch',
    'sideIndex',
    'jointName',
    'cutX',
    'cutY',
    'cutWidth',
    'cutHeight',
    'cutAngle',
    'mode',
    'x',
    'y',
    'rotation',
    'inclination',
    'face',
    'snap',
  ];
  function switchMode(next: Operation) {
    if (next === op || busy || stale) {
      return;
    }
    const request: ProjectionRequest = {
      partA: a.id,
      partB: b === a ? undefined : b.id,
      projectionId: link()?.id,
      edge: check('edge'),
      relief: check('relief'),
    };
    if (op === 'existing' && !link()) {
      if (roots.length) {
        request.roots = roots.slice();
      }
      if (selectionChanged && chosen.size) {
        request.tabIds = [...chosen];
      }
    }
    if (!follow) {
      request.clearance = +value('clearance');
    }
    savedFields.set(op, {
      request,
      source,
      values: Object.fromEntries(fields.map((k) => [k, value(k)])),
      checked: Object.fromEntries(
        ['openCut', 'move', 'connect', 'linked', 'reverse'].map((k) => [k, check(k)]),
      ),
    });
    const saved = savedFields.get(next);
    load(saved?.request ?? { partA: a.id, ...(b !== a ? { partB: b.id } : {}) }, next, true);
    if (saved) {
      for (const [k, v] of Object.entries(saved.values)) {
        input(k).value = v;
      }
      for (const [k, v] of Object.entries(saved.checked)) {
        input(k).checked = v;
      }
      source = saved.source;
      schedule();
    }
  }
  function changeLine(line: StraightEdge, offset: number) {
    input('sideIndex').value = String(line.index);
    fill('shift', offset);
    if (op === 'pair' && value('mode') === 'current' && !defaultEdge([line], a, b).placed) {
      input('mode').value = 'manual';
      input('connect').checked = false;
    }
    schedule();
  }
  function load(
    request: ProjectionRequest = {},
    next: Operation = request.newTab ? 'pair' : 'existing',
    switching = false,
  ) {
    const current = opts.project();
    if (!current || current.id !== p.id || !current.parts.length) {
      close();
      return;
    }
    if (
      (request.partA && !current.parts.some((v) => v.id === request.partA)) ||
      (request.partB && !current.parts.some((v) => v.id === request.partB)) ||
      (request.partA && request.partA === request.partB)
    ) {
      opts.notify('指定板件不存在或两块板相同，请重新选择。');
      close();
      return;
    }
    if (request.projectionId && !current.projections?.some((v) => v.id === request.projectionId)) {
      opts.notify('投影关联已不存在，请重新选择。');
      close();
      return;
    }
    if (!switching) {
      savedFields.clear();
    }
    op =
      current.parts.length === 1
        ? next === 'slot'
          ? 'slot'
          : 'tab'
        : request.projectionId
          ? 'existing'
          : next;
    p = current;
    stale = false;
    selectionChanged = false;
    start = undefined;
    picking = false;
    source = false;
    const entries = p.parts.map((v) => [v.id, v.code + ' · ' + v.name] as [string, string]);
    options('a', entries);
    options('b', entries);
    options('link', [
      ['', '新建投影'],
      ...(p.projections ?? []).map(
        (l) =>
          [
            l.id,
            (p.parts.find((x) => x.id === l.partA)?.code || '') +
              ' → ' +
              p.parts.find((x) => x.id === l.partB)?.code +
              ' · ' +
              states[status(p, l)],
          ] as [string, string],
      ),
    ]);
    input('link').value = request.projectionId || '';
    const l = link();
    const ids = opts.selection();
    a = p.parts.find((v) => v.id === (l?.partA || request.partA || ids[0])) ?? p.parts[0];
    b =
      p.parts.find((v) => v.id === (l?.partB || request.partB || ids[1]) && v !== a) ??
      p.parts.find((v) => v !== a) ??
      a;
    input('a').value = a.id;
    input('b').value = b.id;
    roots = request.roots?.slice() ?? [];
    singleProfile = undefined;
    slotShape = undefined;
    lines = creating() ? straightEdges(a) : [];
    let lost = false;
    let prior: Feature[] | undefined;
    if (l && !roots.length) {
      try {
        prior = resolveFeatures(a, l);
      } catch {
        source = true;
        picking = true;
        lost = true;
      }
    }
    input('mode').value = request.placement ? 'manual' : l && !request.useCurrent ? 'saved' : 'current';
    const bb = partBounds(b);
    fill('x', request.placement?.point[0] ?? bb.x + bb.width / 2);
    fill('y', request.placement?.point[1] ?? bb.y + bb.height / 2);
    input('face').value = request.placement?.face ?? 'front';
    fill('inclination', request.placement?.inclination ?? 90);
    input('reverse').checked = !!request.placement?.reverse;
    fill('rotation', request.placement?.rotation ?? 0);
    stock(request.clearance ?? (l && !l.stockFit ? l.clearance : undefined));
    input('edge').checked = request.edge ?? l?.edge ?? false;
    input('relief').checked = request.relief ?? l?.relief ?? false;
    input('linked').checked = true;
    input('connect').checked = !!l?.jointIds.length;
    input('move').checked = false;
    input('travel').value = '1';
    opts.highlight(single() ? [a.id] : [a.id, b.id]);
    emit('onDidPickProjectionPart', { operation: op });
    if (op === 'existing') {
      void detect(request.tabIds, lost, prior, !switching && !request.placement && !request.tabIds);
    } else {
      generation++;
      worker?.abort();
      clearTimeout(timer);
      stop();
      detecting = false;
      canSuggestTrial = false;
      features = [];
      edges = [];
      chosen.clear();
      linkedRoots = undefined;
      source = true;
      if (creating()) {
        const spec = request.newTab;
        const { edge, placed } = defaultEdge(lines, a, op === 'pair' ? b : undefined);
        options(
          'sideIndex',
          lines.map((e) => [String(e.index), e.label + ' ' + (e.index + 1) + ' · ' + num(e.length) + ' mm']),
        );
        input('sideIndex').value = String(spec?.edgeIndex ?? edge.index);
        fill('width', spec?.width ?? Math.min(9, edge.length * 0.5));
        fill('depth', spec?.depth ?? Math.max(4, single() ? a.thickness : b.thickness));
        fill('shift', spec?.offset ?? 0);
        fill('count', spec?.count ?? 1);
        fill('pitch', spec?.pitch ?? 20);
        input('jointName').value = spec?.name ?? '';
        if (!spec && !request.placement && !placed) {
          input('mode').value = 'manual';
        }
        input('connect').checked = op === 'pair' && value('mode') === 'current' && placed;
      } else {
        const bounds = partBounds(a);
        fill('cutX', bounds.x + bounds.width / 2);
        fill('cutY', bounds.y + bounds.height / 2);
        fill('cutWidth', Math.min(9, bounds.width / 2));
        fill('cutHeight', Math.min(a.thickness + getPartManufacturing(p, a).fitClearance, bounds.height / 2));
        fill('cutAngle', 0);
        input('openCut').checked = false;
      }
      schedule();
    }
    mountContributions();
  }
  function stock(clearance?: number) {
    follow = clearance === undefined;
    fill('clearance', clearance ?? getPartManufacturing(p, b).fitClearance);
  }
  function previewSingle() {
    singleProfile = undefined;
    slotShape = undefined;
    features = [];
    chosen.clear();
    try {
      if (op === 'tab') {
        const created = createTabs(a, newTab());
        features = created.features;
        chosen = new Set(features.map((f) => f.id));
        singleProfile = created.profile;
      } else {
        const w = mm('cutWidth');
        const d = mm('cutHeight');
        if (w <= 0 || d <= 0) {
          throw Error('槽长和槽宽须大于零。');
        }
        const cut = orientedRectangle([mm('cutX'), mm('cutY')], w, d, mm('cutAngle'));
        slotShape = cut;
        singleProfile = cutProfile(a, cut, check('openCut'));
      }
      message(
        a.locked
          ? '当前板件已锁定。'
          : op === 'tab'
            ? '将在 ' + a.code + ' 新增 ' + features.length + ' 枚插舌。'
            : '将在 ' + a.code + ' 切出矩形槽。',
        a.locked,
      );
    } catch (e) {
      singleProfile = undefined;
      error(e);
    }
    pending = false;
    scene?.single(
      singleProfile ? { ...a, ...singleProfile } : a,
      features.map((f) => f.outline),
    );
    ui();
    table();
    draw();
  }
  function schedule() {
    if (stale || busy || dead || detecting) {
      return;
    }
    generation++;
    worker?.abort();
    stop();
    clearTimeout(timer);
    pending = true;
    plan = undefined;
    overlay = [];
    if (single()) {
      ui();
      previewSingle();
      return;
    }
    if (creating()) {
      features = [];
      chosen.clear();
    }
    ui();
    table();
    draw();
    if (!creating() && !chosen.size) {
      pending = false;
      scene?.refresh(a, b);
      ui();
      message(
        features.length
          ? '请选择至少一个插舌。'
          : '没有识别到插舌。请点选已有舌根两端，或切换到「创建插舌并开槽」。',
      );
      return;
    }
    message('正在计算真实截面与装入路径…');
    const id = generation;
    timer = window.setTimeout(() => {
      if (id === generation) {
        void recompute(id);
      }
    }, 65);
  }
  async function recompute(id: number) {
    const signal = (worker = new AbortController()).signal;
    try {
      const args = { ...params(), section: mm('section') };
      validateToolArguments('kap_projection_preview', { ...args, projectId: p.id });
      emit('onDidChangeProjectionPose', { args, mode: value('mode') });
      await ext.emit('onWillPreviewProjection', { args }, p);
      if (signal.aborted) {
        return;
      }
      const result: Plan = await projectionTask(p, 'kap_projection_preview', args, signal);
      if (dead || id !== generation) {
        return;
      }
      plan = result;
      if (creating()) {
        features = result.features;
        chosen = new Set(result.selectedTabIds);
      }
      if (value('mode') !== 'manual') {
        const inferred = describePose(
          result.relative,
          result.slots.map((s) => s.feature),
        );
        if (inferred) {
          input('face').value = inferred.face!;
          input('reverse').checked = !!inferred.reverse;
          fill('inclination', inferred.inclination!);
          fill('rotation', inferred.rotation!);
          fill('x', inferred.point[0]);
          fill('y', inferred.point[1]);
        }
      }
      if (!selectionChanged) {
        chosen = new Set(result.selectedTabIds);
        if (
          canSuggestTrial &&
          edges.length > 1 &&
          !selectedEdge() &&
          !result.slots.length &&
          value('mode') === 'current'
        ) {
          pickEdge(edges[0].tabIds[0]);
          return;
        }
        canSuggestTrial = false;
        // Freeze the actual intersecting group when adjusting the pose or committing.
        if (chosen.size !== features.length) {
          selectionChanged = true;
          emitSelection();
        }
      }
      const extras: string[] = [];
      const marks3d: { points: Vec3[]; color?: string }[] = [];
      for (const entry of ext
        .entries('projectionProviders')
        .filter((v) => ['validate', 'overlay'].includes(v.item.type!))) {
        try {
          const response = await runProvider(entry, { args, plan: result }, true);
          if (dead || id !== generation) {
            return;
          }
          if (entry.item.type === 'overlay' && Array.isArray(response)) {
            for (const mark of response) {
              if (validMark(mark, 2)) {
                overlay.push(mark);
              }
              if (validMark(mark, 3)) {
                marks3d.push(mark);
              }
            }
          }
          if (entry.item.type === 'validate' && typeof response?.message === 'string') {
            extras.push(entry.ext.manifest.name + ' · ' + response.message);
          }
        } catch (e: any) {
          extras.push('扩展 ' + entry.ext.id + ' · ' + e.message);
        }
      }
      if (dead || id !== generation) {
        return;
      }
      emit('onDidPreviewProjection', { args, result });
      providerNotes = extras;
      showSummary(result, extras);
      scene?.refresh(result.sourceAfter ? { ...a, ...result.sourceAfter } : a, b, result, marks3d, edges);
      move();
      table();
      draw();
      mountContributions();
    } catch (e: any) {
      if (id === generation && !dead && !signal.aborted) {
        error(e);
        emit('onDidFailProjection', { message: e.message });
        scene?.refresh(a, b);
      }
    } finally {
      if (id === generation && !dead) {
        pending = false;
        ui();
      }
    }
  }
  let providerNotes: string[] = [];
  function showSummary(result: Plan, extras: string[]) {
    const texts = [...new Set(result.problems.map((v) => v.message)), ...extras];
    if (result.problems.some((v) => v.code === 'PROJECTION_EDGE')) {
      texts.push('可尝试居中或平面旋转 90°。');
    }
    if (creating() && a.locked) {
      texts.unshift('插舌板已锁定。');
    }
    if (b.locked) {
      texts.unshift('承接板已锁定。');
    }
    if (check('connect') && !result.placed && !check('move')) {
      texts.unshift('建立连接前请选择同步摆放或使用当前已对齐位置。');
    }
    if (result.blockedAt !== undefined) {
      texts.push('首次干涉在试插进度 ' + Math.round(result.blockedAt * 100) + '%。');
    }
    if (!result.placed && !check('move')) {
      texts.push('A 将保留原位。');
    }
    if (creating() && !result.fits) {
      texts.unshift('新插舌需先通过试装。');
    }
    const summary = result.cuttable
      ? '可直切 · ' +
        (result.fits ? '双板试装通过' : creating() ? '配合未通过' : '仅作开孔，配合未通过') +
        ' · ' +
        result.slots.length +
        ' 个插舌'
      : '暂不可开孔';
    message(
      [summary, ...texts].join('　'),
      !result.cuttable || !result.fits || b.locked || (creating() && a.locked),
    );
  }
  function validMark(v: any, dimension: number) {
    return (
      v &&
      Array.isArray(v.points) &&
      v.points.length &&
      v.points.every((p: any) => Array.isArray(p) && p.length === dimension && p.every(Number.isFinite)) &&
      (v.text === undefined || typeof v.text === 'string')
    );
  }
  function context() {
    return {
      'project.active': true,
      'selection.any': true,
      'selection.count': 2,
      'projection.ready': !!plan,
      'projection.linked': !!link(),
      'projection.fits': !!plan?.fits,
      'projection.placed': !!plan?.placed,
      'projection.cuttable': !!plan?.cuttable,
      'platform.desktop': !!window.__KAP_HOST__,
    };
  }
  async function runProvider(entry: Entry, payload: any, readonly: boolean) {
    const { item, ext: provider } = entry;
    const ctx = context();
    if (stale || busy || !condition(item.when, ctx) || !condition(item.enablement, ctx)) {
      return;
    }
    return ext.run(provider, item.command!, payload, { project: p, readonly, revision: p.revision });
  }
  function refreshContributions() {
    if (dead || busy || stale) {
      return;
    }
    mountContributions();
    schedule();
  }
  window.addEventListener('kap-extension-ui-change', refreshContributions);
  function mountContributions() {
    dialog.querySelectorAll('[data-slot]').forEach((n) => n.replaceChildren());
    if (single()) {
      return;
    }
    for (const entry of [
      ...ext.entries('projectionProviders'),
      ...ext
        .entries('menus')
        .filter(
          (v) => v.item.location?.startsWith('projection.') || v.item.location === 'context.projection',
        ),
    ]) {
      const { item } = entry;
      if (op === 'pair' && item.type === 'detect') {
        continue;
      }
      if (item.type === 'validate' || item.type === 'overlay' || !condition(item.when, context())) {
        continue;
      }
      const location =
        item.location === 'context.projection'
          ? 'results'
          : item.location?.split('.')[1] ||
            ({ detect: 'source', placement: 'target', clearance: 'target' } as any)[item.type || ''];
      if (!['toolbar', 'source', 'target', 'results', 'footer'].includes(location)) {
        continue;
      }
      const holder = dialog.querySelector('[data-slot="' + location + '"]');
      if (!holder) {
        continue;
      }
      const btt = dialog.ownerDocument.createElement('button');
      if (item.location === 'context.projection') {
        btt.hidden = true;
        btt.dataset.projectionContext = '';
      }
      btt.textContent = item.title || item.id || item.command || entry.ext.manifest.name;
      btt.disabled = !condition(item.enablement, context());
      btt.onclick = async () => {
        try {
          const epoch = generation;
          if (stale || busy || detecting || pending || opts.blocked()) {
            message('请先结束当前操作，等待最新预览。');
            return;
          }
          const req = params();
          const data = await runProvider(entry, { args: req, plan, features }, !!item.type);
          if (!data || epoch !== generation || dead || stale) {
            return;
          }
          if (item.type === 'detect') {
            if (!data.roots) {
              throw Error('扩展未提供根部。');
            }
            validateToolArguments('kap_tab_detect', { partA: a.id, projectId: p.id, roots: data.roots });
            roots = data.roots;
            selectionChanged = false;
            void detect();
          }
          if (item.type === 'placement') {
            if (!data.placement) {
              throw Error('扩展未返回试装位置。');
            }
            const next = { ...params(), useCurrent: false, placement: data.placement };
            validateToolArguments('kap_projection_preview', { ...next, projectId: p.id });
            load(next);
          }
          if (item.type === 'clearance' && Number.isFinite(data.clearance) && data.clearance >= 0) {
            stock(data.clearance);
            schedule();
          }
        } catch (e) {
          error(e);
        }
      };
      holder.append(btt);
    }
  }
  async function commit(kind: 'apply' | 'reference' | 'detach') {
    if (dead || stale || busy || ((pending || detecting || start) && kind !== 'detach')) {
      return;
    }
    if (opts.blocked()) {
      message('请先提交右侧属性输入并结束当前操作。', true);
      return;
    }
    if (
      kind === 'detach' &&
      !dialog.ownerDocument.defaultView!.confirm('解除投影关联及派生连接，保留已经切出的孔槽？')
    ) {
      return;
    }
    const old = link();
    if (
      kind === 'apply' &&
      old &&
      !old.referenceOnly &&
      old.roots.length > chosen.size &&
      !dialog.ownerDocument.defaultView!.confirm(
        '更新后将从本组移除未选择的插舌孔位。确认按当前选择重新开孔？',
      )
    ) {
      return;
    }
    if (
      kind === 'apply' &&
      old?.jointIds.length &&
      !check('connect') &&
      !dialog.ownerDocument.defaultView!.confirm(
        '此次更新会移除这一组的 ' + old.jointIds.length + ' 条连接，仍保留孔槽和关联。继续？',
      )
    ) {
      return;
    }
    busy = true;
    ui();
    q('.pj-body').inert = true;
    try {
      if (single()) {
        if (!singleProfile || a.locked || kind !== 'apply') {
          throw Error('当前轮廓不可写入。');
        }
        await opts.execute('kap_profile_set', {
          projectId: p.id,
          partId: a.id,
          expectedRevision: p.revision,
          ...singleProfile,
        });
        opts.notify(op === 'tab' ? '插舌已创建，请重新拼板' : '槽已切出，请重新拼板');
        busy = false;
        close();
        return;
      }
      const name =
        kind === 'detach' ? 'kap_projection_detach' : old ? 'kap_projection_update' : 'kap_projection_apply';
      const args =
        kind === 'detach'
          ? { projectionId: old!.id }
          : {
              ...params(),
              referenceOnly: kind === 'reference',
              moveSource: kind === 'apply' && check('move'),
              connect: kind === 'apply' && check('connect'),
              linked: kind === 'reference' || check('linked'),
            };
      const result = await opts.execute(name, { ...args, projectId: p.id, expectedRevision: p.revision });
      opts.notify(
        kind === 'detach'
          ? '已解除关联，孔槽已保留'
          : kind === 'reference'
            ? '已保留投影定位参考'
            : (result.createdTabs ? '已新增 ' + result.createdTabs + ' 枚插舌，' : '') +
              '已生成 ' +
              result.holes +
              ' 个孔槽，请重新拼板',
      );
      busy = false;
      close();
    } catch (e) {
      error(e);
    } finally {
      if (!dead) {
        q('.pj-body').inert = false;
        busy = false;
        ui();
      }
    }
  }
  function close() {
    if (dead || busy) {
      return;
    }
    window.removeEventListener('kap-extension-ui-change', refreshContributions);
    dead = true;
    active = undefined;
    generation++;
    clearTimeout(timer);
    worker?.abort();
    stop();
    unsubscribe();
    map.dispose();
    scene?.dispose();
    opts.highlight(null);
    emit('onDidCloseProjection');
    windowUI.dispose();
  }
  const unsubscribe = opts.watch(() => {
    const now = opts.project();
    if (busy || dead) {
      return;
    }
    if (!now || now.id !== p.id) {
      close();
      return;
    }
    if (now.revision !== p.revision) {
      stale = true;
      detecting = false;
      pending = false;
      worker?.abort();
      generation++;
      stop();
      ui();
      message('工程已更改，请重新读取后再提交。', true);
    }
  });
  dialog.oncancel = (e) => {
    e.preventDefault();
    close();
  };
  dialog.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && picking) {
      e.preventDefault();
      e.stopPropagation();
      start = undefined;
      picking = false;
      draw();
      ui();
    }
  });
  dialog.addEventListener('click', (e) => {
    const t = (e.target as Element).closest('button');
    if (!t) {
      return;
    }
    if (t.dataset.op) {
      switchMode(t.dataset.op as Operation);
      return;
    }
    if (t.dataset.pickEdge) {
      pickEdge(t.dataset.pickEdge);
      return;
    }
    if (t.dataset.degree) {
      input('mode').value = 'manual';
      fill('inclination', Number(t.dataset.degree));
      schedule();
      return;
    }
    switch (t.dataset.do) {
      case 'midpoint':
        fill('shift', 0);
        schedule();
        break;
      case 'cancel':
        close();
        break;
      case 'apply':
      case 'reference':
      case 'detach':
        void commit(t.dataset.do);
        break;
      case 'front':
      case 'side':
      case 'fit':
        scene?.view(t.dataset.do);
        break;
      case 'swap':
        load({ partA: b.id, partB: a.id }, op);
        break;
      case 'reuse':
        load({}, op);
        break;
      case 'reload':
        load({ projectionId: link()?.id, partA: a.id, partB: b !== a ? b.id : undefined }, op);
        break;
      case 'center': {
        const r = partBounds(b);
        placePoint([r.x + r.width / 2, r.y + r.height / 2]);
        break;
      }
      case 'quarter': {
        const angle = (Number(value('rotation')) + 90) % 360;
        fill('rotation', angle > 180 ? angle - 360 : angle < -180 ? angle + 360 : angle);
        input('mode').value = 'manual';
        schedule();
        break;
      }
      case 'stock':
        stock();
        schedule();
        break;
      case 'source':
      case 'target':
        source = t.dataset.do === 'source';
        picking = false;
        start = undefined;
        draw();
        ui();
        break;
      case 'reset2':
        map.fit();
        break;
      case 'roots':
        source = true;
        picking = !picking;
        start = undefined;
        draw();
        ui();
        break;
      case 'auto':
        roots = [];
        selectionChanged = false;
        picking = false;
        start = undefined;
        detect();
        break;
      case 'all':
        choose((selectedEdge() ?? edges[0])?.tabIds ?? []);
        break;
      case 'none':
        choose([]);
        break;
      case 'play': {
        if (frame) {
          stop();
          break;
        }
        const begin = performance.now();
        btn('play').textContent = 'Ⅱ 暂停';
        const next = (now: number) => {
          if (dead) {
            return;
          }
          const t = Math.min(1, (now - begin) / 2200);
          input('travel').value = String(t);
          move();
          if (t < 1) {
            frame = requestAnimationFrame(next);
          } else {
            stop();
          }
        };
        frame = requestAnimationFrame(next);
        break;
      }
    }
  });
  dialog.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement;
    if (t.name === 'solo') {
      switchMode(t.value as Operation);
      return;
    }
    if (t.name === 'sideIndex') {
      changeLine(lines[Number(t.value)], 0);
      return;
    }
    if (t.name === 'tabEdge') {
      pickEdge(t.value);
      return;
    }
    if (t.name === 'face') {
      input('mode').value = 'manual';
    }
    if (t.name === 'mode') {
      canSuggestTrial = false;
    }
    if (t.name === 'mode' && t.value === 'current' && !link() && !roots.length && edges.length > 1) {
      selectionChanged = false;
      chosen = new Set(features.map((f) => f.id));
    }
    if (t.name === 'mode' && t.value === 'saved' && link()) {
      if (!linkedRoots) {
        load({ projectionId: link()!.id });
        return;
      }
      try {
        const prior = resolveFeatures(a, link()!);
        chosen = new Set(
          features.filter((f) => prior.some((g) => sameRing(f.outline, g.outline))).map((f) => f.id),
        );
        if (chosen.size !== prior.length) {
          load({ projectionId: link()!.id });
          return;
        }
        selectionChanged = true;
        emitSelection();
      } catch {
        load({ projectionId: link()!.id });
        return;
      }
    }
    if (t.name === 'travel') {
      stop();
      move();
      return;
    }
    if (t.name === 'opacity') {
      scene?.opacity(1 - Number(t.value));
      return;
    }
    if (t.name === 'link') {
      load({ projectionId: t.value });
      return;
    }
    if (t.name === 'a' || t.name === 'b') {
      if (single()) {
        load({ partA: t.value }, op);
        return;
      }
      if (value('a') === value('b')) {
        input(t.name === 'a' ? 'b' : 'a').value = t.name === 'a' ? a.id : b.id;
      }
      load({ partA: value('a'), partB: value('b') }, op);
      return;
    }
    if (t.dataset.tab) {
      toggle(t.dataset.tab);
      return;
    }
    if (t.closest('[data-layer]')) {
      draw();
      return;
    }
    if (t.name === 'section') {
      q<HTMLInputElement>('[data-layer="slice"] input').checked = true;
      emit('onDidChangeProjectionSection', { section: +t.value });
    }
    if (t.name === 'clearance') {
      follow = false;
    }
    if (t.name === 'move' || t.name === 'linked' || t.name === 'connect') {
      ui();
      if (check('connect') && !check('move') && !plan?.placed) {
        message('请勾选同步摆放 A 或先将 A 对齐。');
      } else if (plan) {
        showSummary(plan, providerNotes);
      }
      return;
    }
    schedule();
  });
  const windowUI = mountDialog(dialog);
  active = {
    close,
    focus() {
      if (!focusPanel('projection')) {
        dialog.focus();
      }
    },
    change(id) {
      if (!busy) {
        load({ projectionId: id });
      }
    },
  };
  windowUI.show();
  opts.attach(dialog.ownerDocument);
  try {
    scene = projectionScene(q('.pj-space'), placePoint, pickEdge);
  } catch {
    q('.pj-space').textContent = '当前环境无法显示三维视图，可继续使用右侧二维刀模。';
  }
  load(initial);
  if (!dead) {
    emit('onDidOpenProjection');
  }
}
