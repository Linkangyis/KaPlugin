import type { Project } from '../core/types';
import type { MechanismPlaybackState } from './mechanism-playback';
import {
  buildMechanismGraphData,
  type MechanismGraphData,
  type MechanismGraphNode,
  type MechanismGraphTreeNode,
} from './mechanism-graph-data';
import './mechanism-graph-panel.css';
export { buildMechanismGraphData } from './mechanism-graph-data';
export type { MechanismGraphData, MechanismGraphTreeNode } from './mechanism-graph-data';

export interface MechanismGraphFocus {
  kind: 'part' | 'shaft' | 'body' | 'mechanism';
  id: string;
  entityId: string;
  partIds: string[];
}
export interface MechanismGraphPanelOptions {
  getProject(): Project | null;
  initialMechanismId?: string;
  onMechanismChange?(mechanismId: string): void | Promise<void>;
  onFocus?(target: MechanismGraphFocus): void | Promise<void>;
  onError?(error: unknown): void;
}
export interface MechanismGraphPanel {
  refresh(): void;
  update(state: MechanismPlaybackState): void;
  selectMechanism(id: string): void;
  readonly mechanismId: string;
  dispose(): void;
}
const NS = 'http://www.w3.org/2000/svg';
const fixed = (value: number, digits = 3) =>
  Number.isFinite(value) ? Number(value.toFixed(digits)).toFixed(digits) : '—';
const patch = (element: Element, text: string) => {
  if (element.textContent !== text) {
    element.textContent = text;
  }
};
const kindLabels: Record<MechanismGraphNode['kind'], string> = {
  body: '刚体',
  shaft: '轴系',
  gear: '外齿轮',
  'internal-gear': '内齿圈',
  rack: '齿条',
  cam: '凸轮',
  drive: '输入',
  relation: '传动关系',
};
type Card = {
  root: SVGGElement;
  motion: SVGTextElement;
  ratio: SVGTextElement;
  title: SVGTitleElement;
  tableMotion: HTMLOutputElement;
  tableRatio: HTMLOutputElement;
  treeValues: HTMLElement[];
};
type Angular = { angleRad: number; angularVelocityRadPerSec: number; rpm: number };
let nextGraphInstance = 0;
const compact = (text: string, width = 164) => {
  let used = 0;
  let result = '';
  for (const character of text) {
    const cost = character.charCodeAt(0) > 255 ? 10 : 5.2;
    if (used + cost > width) {
      return result + '…';
    }
    result += character;
    used += cost;
  }
  return result;
};

/** SVG relationships and a genuine mechanism/shaft/Part tree. Source refresh
 * builds metadata once; runtime updates touch only existing text/attributes.
 * It never samples a solver, copies artwork, writes history or rebuilds Parts. */
export function mountMechanismGraphPanel(
  container: HTMLElement,
  options: MechanismGraphPanelOptions,
): MechanismGraphPanel {
  const document = container.ownerDocument;
  const events = new AbortController();
  const graphs = new Map<string, MechanismGraphData>();
  const cards = new Map<string, Card>();
  const ratios = new Map<string, { value: number; angle: number }>();
  const focusTargets = new Map<string, MechanismGraphFocus>();
  const instance = ++nextGraphInstance;
  let disposed = false;
  let projectKey = '__uninitialized__';
  let selected = options.initialMechanismId ?? '';
  let data: MechanismGraphData | null = null;
  let state: MechanismPlaybackState | null = null;
  let lastPlaybackMechanism: string | null = null;
  let zoom = 1;
  container.classList.add('mechanism-graph-panel');
  container.dataset.mechanismGraphPanel = '';
  container.innerHTML = [
    `<div class="mg-heading">`,
    `<strong>传动关系</strong>`,
    `<select data-mg="mechanism" aria-label="关系图实际机构"></select>`,
    `<button type="button" data-mg-action="focus-all">定位全部</button></div>`,
    `<div class="mg-toolbar">`,
    `<input type="search" data-mg="search" placeholder="查找名称或实际 ID" aria-label="查找机构成员">`,
    `<label>缩放 `,
    `<input type="range" data-mg="zoom" min=".3" max="1.5" step=".1" value="1" aria-label="关系图缩放"></label></div>`,
    `<div data-mg="status" class="mg-status" role="status"></div>`,
    `<div class="mg-legend">`,
    `<span class="mg-transmission-key">传动关系</span>`,
    `<span class="mg-joint-key">明确运动副</span>`,
    `<span class="mg-binding-key">成员 / 轴绑定</span>`,
    `<span>示意图位置不表示实际装配坐标</span></div>`,
    `<div class="mg-content">`,
    `<nav class="mg-tree" data-mg="tree" aria-label="机构与实际轴系树"></nav>`,
    `<div class="mg-diagram-scroll" data-mg="scroll">`,
    `<svg data-mg="svg" class="mg-svg" role="img" aria-label="实际传动关系图"></svg></div></div>`,
    `<div data-mg="boundary" class="mg-boundary" hidden></div>`,
    `<div class="mg-readouts" data-mg="readouts"></div>`,
    `<details class="mg-diagnostics" data-mg="diagnostics">`,
    `<summary>引用与草稿缺项</summary>`,
    `<div data-mg="issues"></div></details><p class="mg-note">速比标明输出 / 输入角速度；i 为输入 / 输出。转向使用运行态的轴向定义。非线性杆件显示当前角度的瞬时速比。理想关系与读数不代表实体、受载或生产验收。</p>`,
  ].join('');
  const element = <T extends Element = HTMLElement>(key: string) =>
    container.querySelector<T>(`[data-mg="${key}"]`)!;
  const selector = element<HTMLSelectElement>('mechanism');
  const svg = element<SVGSVGElement>('svg');
  const zoomInput = element<HTMLInputElement>('zoom');
  const search = element<HTMLInputElement>('search');
  const svgElement = <K extends keyof SVGElementTagNameMap>(
    tag: K,
    attrs: Record<string, string | number> = {},
    text?: string,
  ) => {
    const item = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attrs)) {
      item.setAttribute(key, String(value));
    }
    if (text !== undefined) {
      item.textContent = text;
    }
    return item;
  };
  const report = (error: unknown) => {
    if (!disposed) {
      options.onError?.(error);
    }
  };
  const action = (work: () => void | Promise<void>) => {
    void Promise.resolve()
      .then(() => {
        if (!disposed) {
          return work();
        }
      })
      .catch(report);
  };
  const focus = (node: MechanismGraphNode): MechanismGraphFocus => ({
    kind: node.kind === 'shaft' ? 'shaft' : node.kind === 'body' ? 'body' : 'part',
    id: node.kind === 'shaft' || node.kind === 'body' ? node.id : node.partIds[0],
    entityId: node.id,
    partIds: [...node.partIds],
  });
  function renderTree(tree: MechanismGraphTreeNode): HTMLElement {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    const button = document.createElement('button');
    const value = document.createElement('span');
    details.open = tree.kind === 'mechanism' || tree.kind === 'body';
    details.dataset.mgTree = tree.key;
    button.type = 'button';
    button.textContent = tree.name;
    button.dataset.mgFocus = tree.key;
    value.className = 'mg-tree-value';
    summary.append(button, value);
    details.append(summary);
    focusTargets.set(tree.key, {
      kind: tree.kind,
      id: tree.id,
      entityId: tree.id,
      partIds: [...tree.partIds],
    });
    cards.get(tree.key)?.treeValues.push(value);
    if (!tree.children.length) {
      details.classList.add('mg-tree-leaf');
    }
    for (const child of tree.children) {
      details.append(renderTree(child));
    }
    return details;
  }
  function filter(): void {
    const needle = search.value.trim().toLocaleLowerCase();
    for (const node of data?.nodes ?? []) {
      const match = !needle || `${node.name} ${node.id} ${node.detail}`.toLocaleLowerCase().includes(needle);
      cards.get(node.key)?.root.classList.toggle('mg-search-dim', !match);
    }
    for (const row of element('readouts').querySelectorAll<HTMLElement>('[data-mg-row]')) {
      const node = data?.nodes.find((node) => node.key === row.dataset.mgRow);
      row.hidden =
        !!needle && !`${node?.name} ${node?.id} ${node?.detail}`.toLocaleLowerCase().includes(needle);
    }
  }
  function layout(graph: MechanismGraphData) {
    const adjacency = new Map(graph.nodes.map((node) => [node.key, [] as string[]]));
    for (const edge of graph.edges) {
      adjacency.get(edge.from)?.push(edge.to);
      adjacency.get(edge.to)?.push(edge.from);
    }
    const distance = new Map<string, number>();
    const queue = graph.nodes.filter((node) => node.kind === 'drive').map((node) => node.key);
    if (!queue.length && graph.nodes[0]) {
      queue.push(graph.nodes[0].key);
    }
    for (const key of queue) {
      distance.set(key, 0);
    }
    for (let index = 0; index < queue.length; index++) {
      const key = queue[index];
      for (const neighbour of adjacency.get(key) ?? []) {
        if (!distance.has(neighbour)) {
          distance.set(neighbour, distance.get(key)! + 1);
          queue.push(neighbour);
        }
      }
    }
    const last = Math.max(0, ...distance.values()) + 1;
    for (const node of graph.nodes) {
      if (!distance.has(node.key)) {
        distance.set(node.key, last);
      }
    }
    const columns = new Map<number, MechanismGraphNode[]>();
    for (const node of graph.nodes) {
      const column = distance.get(node.key)!;
      let list = columns.get(column);
      if (!list) {
        columns.set(column, (list = []));
      }
      list.push(node);
    }
    const positions = new Map<string, { x: number; y: number }>();
    for (const [column, list] of columns) {
      for (const [index, node] of list.entries()) {
        positions.set(node.key, { x: 22 + column * 230, y: 24 + index * 110 });
      }
    }
    return {
      positions,
      width: Math.max(430, (Math.max(0, ...columns.keys()) + 1) * 230 + 20),
      height: Math.max(240, Math.max(1, ...[...columns.values()].map((list) => list.length)) * 110 + 20),
    };
  }
  function render(): void {
    cards.clear();
    focusTargets.clear();
    ratios.clear();
    svg.replaceChildren();
    element('readouts').replaceChildren();
    element('tree').replaceChildren();
    element('boundary').setAttribute('hidden', '');
    if (!data) {
      patch(element('status'), '尚无实际机构，可在机构工作台建立成员与连接。');
      selector.disabled = true;
      (container.querySelector('[data-mg-action=focus-all]') as HTMLButtonElement).disabled = true;
      return;
    }
    selector.disabled = false;
    (container.querySelector('[data-mg-action=focus-all]') as HTMLButtonElement).disabled =
      !data.partIds.length;
    const { positions, width, height } = layout(data);
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.style.width = `${width * zoom}px`;
    svg.style.height = `${height * zoom}px`;
    for (const edge of data.edges) {
      const a = positions.get(edge.from)!;
      const b = positions.get(edge.to)!;
      const forward = b.x >= a.x;
      const fx = a.x + (forward ? 186 : 0);
      const tx = b.x + (forward ? 0 : 186);
      const fy = a.y + 44;
      const ty = b.y + 44;
      const middle = (fx + tx) / 2 + (a.x === b.x ? 80 : 0);
      const group = svgElement('g', {
        'data-mg-edge': edge.key,
        'data-mg-relation-id': edge.id,
        class: `mg-edge mg-edge-${edge.kind}`,
      });
      group.append(
        svgElement('path', { d: `M${fx},${fy}C${middle},${fy} ${middle},${ty} ${tx},${ty}` }),
        svgElement('text', { x: middle, y: (fy + ty) / 2 - 5, 'text-anchor': 'middle' }, edge.label),
      );
      group.append(svgElement('title', {}, `${edge.label} · ${edge.id}`));
      svg.append(group);
    }
    const table = document.createElement('table');
    const head = document.createElement('thead');
    const header = document.createElement('tr');
    for (const text of ['实际成员', '角度 / 转速 / 行程', '总速比（输出 / 输入）']) {
      const th = document.createElement('th');
      th.textContent = text;
      header.append(th);
    }
    head.append(header);
    table.append(head);
    const body = document.createElement('tbody');
    table.append(body);
    element('readouts').append(table);
    for (const [index, node] of data.nodes.entries()) {
      const p = positions.get(node.key)!;
      const clipId = `mg-clip-${instance}-${index}`;
      const group = svgElement('g', {
        transform: `translate(${p.x},${p.y})`,
        'data-mg-node': node.key,
        'data-mg-focus': node.key,
        class: `mg-node mg-node-${node.kind}`,
        tabindex: 0,
        role: 'button',
        'aria-label': `定位${kindLabels[node.kind]} ${node.name}`,
      });
      const clip = svgElement('clipPath', { id: clipId });
      clip.append(svgElement('rect', { x: 5, y: 3, width: 176, height: 82 }));
      const title = svgElement(
        'title',
        {},
        `${node.name}\n${node.id}\n${node.detail}\n${node.partIds.length} 个实际板件`,
      );
      group.append(
        clip,
        svgElement('rect', { width: 186, height: 90, rx: 5 }),
        svgElement('text', { x: 9, y: 17, class: 'mg-node-kind' }, kindLabels[node.kind]),
        svgElement(
          'text',
          { x: 9, y: 34, class: 'mg-node-name', 'clip-path': `url(#${clipId})` },
          compact(node.name),
        ),
        title,
      );
      const motion = svgElement(
        'text',
        { x: 9, y: 54, class: 'mg-node-motion', 'clip-path': `url(#${clipId})` },
        '运行态未求解',
      );
      const ratio = svgElement(
        'text',
        { x: 9, y: 73, class: 'mg-node-ratio', 'clip-path': `url(#${clipId})` },
        '速比待运行',
      );
      group.append(motion, ratio);
      svg.append(group);
      focusTargets.set(node.key, focus(node));
      const row = document.createElement('tr');
      const name = document.createElement('td');
      const motionCell = document.createElement('td');
      const ratioCell = document.createElement('td');
      const button = document.createElement('button');
      const tableMotion = document.createElement('output');
      const tableRatio = document.createElement('output');
      row.dataset.mgRow = node.key;
      button.type = 'button';
      button.dataset.mgFocus = node.key;
      button.textContent = kindLabels[node.kind] + ' · ' + node.name;
      button.title = node.detail + '\n' + node.id;
      name.append(button);
      motionCell.append(tableMotion);
      ratioCell.append(tableRatio);
      row.append(name, motionCell, ratioCell);
      body.append(row);
      cards.set(node.key, { root: group, motion, ratio, title, tableMotion, tableRatio, treeValues: [] });
    }
    element('tree').append(renderTree(data.tree));
    const issues = element('issues');
    issues.replaceChildren();
    for (const issue of data.diagnostics) {
      const p = document.createElement('p');
      p.textContent = issue;
      issues.append(p);
    }
    if (!data.diagnostics.length) {
      patch(issues, '真实成员与声明关系已列出；来源胶面、孔轴、自由度和完整材料范围仍须独立核验。');
    }
    filter();
    if (state) {
      update(state);
    } else {
      patch(
        element('status'),
        `${data.nodes.length} 个逻辑成员 · ${data.edges.length} 条真实引用 · ${data.partIds.length} 片材料 · 未运行`,
      );
    }
  }
  function selectMechanism(id: string): void {
    if (disposed) {
      return;
    }
    const graph = graphs.get(id);
    if (!graph) {
      throw new Error('所选机构不在当前实际工程中');
    }
    selected = id;
    data = graph;
    selector.value = id;
    render();
  }
  function refresh(): void {
    if (disposed) {
      return;
    }
    const project = options.getProject();
    const key = project ? `${project.id}:${project.revision}` : '';
    if (key === projectKey) {
      return;
    }
    projectKey = key;
    graphs.clear();
    selector.replaceChildren();
    for (const mechanism of project?.mechanics?.mechanisms ?? []) {
      try {
        graphs.set(mechanism.id, buildMechanismGraphData(project!, mechanism.id));
      } catch (error) {
        report(error);
      }
      const option = document.createElement('option');
      option.value = mechanism.id;
      option.textContent = mechanism.name;
      selector.append(option);
    }
    if (!graphs.has(selected)) {
      selected = graphs.keys().next().value ?? '';
    }
    data = graphs.get(selected) ?? null;
    selector.value = selected;
    lastPlaybackMechanism = null;
    render();
  }
  function update(next: MechanismPlaybackState): void {
    if (disposed) {
      return;
    }
    state = next;
    const activeGraph = next.mechanismId ? graphs.get(next.mechanismId) : undefined;
    if (
      activeGraph &&
      activeGraph.projectId === next.projectId &&
      activeGraph.revision === next.revision &&
      next.mechanismId !== lastPlaybackMechanism
    ) {
      lastPlaybackMechanism = next.mechanismId;
      if (selected !== next.mechanismId) {
        selectMechanism(next.mechanismId!);
        return;
      }
    }
    if (!data) {
      return;
    }
    const current =
      next.sample &&
      next.projectId === data.projectId &&
      next.revision === data.revision &&
      next.mechanismId === selected
        ? next.sample
        : null;
    patch(
      element('status'),
      `${data.nodes.length} 个逻辑成员 · ${data.edges.length} 条真实引用 · ${data.partIds.length} 片材料 · ${current ? (next.status === 'playing' ? '理想运行中' : '理想运行已暂停') : '当前机构未运行或源版本已变化'}`,
    );
    const angular = new Map<string, Angular>();
    for (const sample of [
      ...(current?.shafts ?? []),
      ...(current?.gears ?? []),
      ...(current?.members ?? []),
    ]) {
      angular.set(sample.id, sample);
    }
    for (const binding of data.sliderBindings) {
      const sample = current?.sliderCranks.find((item) => item.id === binding.id);
      if (sample) {
        angular.set(binding.rodBodyId, {
          angleRad: sample.rodAngleRad,
          angularVelocityRadPerSec: sample.rodAngularVelocityRadPerSec,
          rpm: (sample.rodAngularVelocityRadPerSec * 60) / (2 * Math.PI),
        });
      }
    }
    const input = data.inputShaftId ? angular.get(data.inputShaftId) : undefined;
    const inputVelocity = input?.angularVelocityRadPerSec;
    for (const node of data.nodes) {
      const card = cards.get(node.key)!;
      let motion = node.kind === 'relation' ? '声明关系 · ' + node.detail : '运行态未求解';
      let ratio = node.kind === 'relation' ? '按实际端点查询' : '速比待运行';
      let direction = 'unknown';
      const sample = node.angularSourceIds.map((id) => angular.get(id)).find(Boolean);
      if (current && sample) {
        const w = sample.angularVelocityRadPerSec;
        direction = w === 0 ? 'stopped' : w > 0 ? 'forward' : 'reverse';
        motion = `${fixed((sample.angleRad * 180) / Math.PI, 2)}° · ${fixed(sample.rpm, 2)} rpm · ${direction === 'stopped' ? '暂停 / 静止' : direction === 'forward' ? '↺ 正向' : '↻ 反向'}`;
        if (inputVelocity !== undefined && inputVelocity !== 0) {
          const value = w / inputVelocity;
          if (Number.isFinite(value)) {
            ratios.set(node.key, { value, angle: next.inputAngleDeltaRad });
          }
        }
        const cached = ratios.get(node.key);
        const sameAngle = cached && cached.angle === next.inputAngleDeltaRad;
        if (cached && (!node.nonlinear || sameAngle)) {
          ratio = `ω/ω入 ${fixed(cached.value, 4)}${cached.value !== 0 ? ` · i ${fixed(1 / cached.value, 3)}` : ' · 零输出'}`;
          card.root.dataset.ratio = String(cached.value);
        } else {
          ratio = node.nonlinear ? '此角度的瞬时速比待运行' : '总速比待运行';
          delete card.root.dataset.ratio;
        }
      }
      const sliderBinding = data.sliderBindings.find(
        (binding) => binding.sliderBodyId === node.id || binding.id === node.id,
      );
      const sliderSample = sliderBinding
        ? current?.sliderCranks.find((item) => item.id === sliderBinding.id)
        : undefined;
      if (sliderSample) {
        motion = `行程 ${fixed(sliderSample.range.strokeMm)} mm · 位置 ${fixed(sliderSample.guideDisplacementMm)} mm · ${fixed(sliderSample.sliderVelocityMmPerSec)} mm/s`;
        ratio = '线性运动';
      }
      if (current?.rack && node.kind === 'rack') {
        motion = `位移 ${fixed(current.rack.displacementMm)} mm · ${fixed(current.rack.velocityMmPerSec)} mm/s`;
        ratio = '齿条有限工作域';
      }
      if (
        current?.camFollower &&
        (node.id === current.camFollower.followerBodyId ||
          (node.kind === 'relation' && node.detail.startsWith('滚轮')))
      ) {
        motion = `升程 ${fixed(current.camFollower.liftMm)} mm · 位移 ${fixed(current.camFollower.displacementMm)} mm · ${fixed(current.camFollower.velocityMmPerSec)} mm/s`;
        ratio = '凸轮从动行程';
      }
      patch(card.motion, compact(motion));
      patch(card.ratio, compact(ratio));
      patch(card.title, `${node.name}\n${node.id}\n${node.detail}\n${motion}\n${ratio}`);
      patch(card.tableMotion, motion);
      patch(card.tableRatio, ratio);
      for (const value of card.treeValues) {
        patch(value, current && sample ? `${fixed(sample.rpm, 1)} rpm` : '');
      }
      card.root.dataset.direction = direction;
      card.root.classList.toggle('is-input', node.id === data.inputShaftId);
      if (!current) {
        delete card.root.dataset.ratio;
      }
    }
    const boundaries = current?.boundaryInputs ?? [];
    const boundary = element('boundary');
    (boundary as HTMLElement).hidden = !boundaries.length;
    if (boundaries.length) {
      patch(
        boundary,
        boundaries
          .map(
            (input) =>
              `实际共享轴 ${input.targetShaftId} · 输出 / 输入 ${input.exactRatioToSourceDrive.numerator}/${input.exactRatioToSourceDrive.denominator} · ${input.pathMeshIds.length} 级真实啮合`,
          )
          .join('；'),
      );
    }
  }
  container.addEventListener(
    'click',
    (event) => {
      const target = (event.target as Element).closest<HTMLElement>('[data-mg-focus],[data-mg-action]');
      if (!target) {
        return;
      }
      const all = target.dataset.mgAction === 'focus-all';
      const focus =
        all && data
          ? {
              kind: 'mechanism' as const,
              id: data.mechanismId,
              entityId: data.mechanismId,
              partIds: [...data.partIds],
            }
          : focusTargets.get(target.dataset.mgFocus ?? '');
      if (focus) {
        action(() => {
          if (!focus.partIds.length) {
            throw new Error('此记录尚无可定位的真实板件');
          }
          return options.onFocus?.(focus);
        });
      }
    },
    { signal: events.signal },
  );
  svg.addEventListener(
    'keydown',
    (event) => {
      if (
        (event.key === 'Enter' || event.key === ' ') &&
        (event.target as Element).hasAttribute('data-mg-focus')
      ) {
        event.preventDefault();
        (event.target as Element).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      }
    },
    { signal: events.signal },
  );
  selector.addEventListener(
    'change',
    () => {
      action(() => {
        selectMechanism(selector.value);
        return options.onMechanismChange?.(selector.value);
      });
    },
    { signal: events.signal },
  );
  search.addEventListener('input', filter, { signal: events.signal });
  zoomInput.addEventListener(
    'input',
    () => {
      zoom = Number(zoomInput.value);
      const box = svg.viewBox.baseVal;
      svg.style.width = box.width * zoom + 'px';
      svg.style.height = box.height * zoom + 'px';
    },
    { signal: events.signal },
  );
  refresh();
  return {
    refresh,
    update,
    selectMechanism,
    get mechanismId() {
      return selected;
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      events.abort();
      graphs.clear();
      cards.clear();
      ratios.clear();
      focusTargets.clear();
      container.replaceChildren();
      container.classList.remove('mechanism-graph-panel');
      delete container.dataset.mechanismGraphPanel;
    },
  };
}
