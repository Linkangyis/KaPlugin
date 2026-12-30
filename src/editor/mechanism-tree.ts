import { escapeHtml as esc } from '../ui/fields';
import type { MechanismGraphTreeNode } from './mechanism-graph-data';

type TreeState = {
  projectId: string;
  searching: boolean;
  open: Map<string, boolean>;
  active: Map<string, string>;
};
const states = new WeakMap<HTMLElement, TreeState>();

const labels = { mechanism: '机构', body: '刚体', shaft: '转轴', part: '板件' };
const key = (projectId: string, nodeKey: string) => JSON.stringify([projectId, nodeKey]);
function stateFor(container: HTMLElement): TreeState {
  let state = states.get(container);
  if (state) {
    return state;
  }
  state = { projectId: '', searching: false, open: new Map(), active: new Map() };
  states.set(container, state);
  container.addEventListener('click', (event) => {
    const toggle = (event.target as Element).closest<HTMLButtonElement>('[data-mechanism-disclosure]');
    if (!toggle) {
      return;
    }
    const branch = toggle.closest<HTMLDetailsElement>('details[data-mechanism-branch]');
    if (!branch) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    branch.open = !branch.open;
    if (!state!.searching) {
      state!.open.set(key(state!.projectId, branch.dataset.mechanismBranch!), branch.open);
    }
    toggle.setAttribute('aria-expanded', String(branch.open));
    branch.querySelector(':scope > summary')?.setAttribute('aria-expanded', String(branch.open));
  });
  container.addEventListener(
    'toggle',
    (event) => {
      const branch = event.target;
      if (
        !(branch instanceof HTMLDetailsElement) ||
        !branch.dataset.mechanismBranch ||
        !container.contains(branch)
      ) {
        return;
      }
      if (!state!.searching) {
        state!.open.set(key(state!.projectId, branch.dataset.mechanismBranch), branch.open);
      }
      branch.querySelector('[data-mechanism-disclosure]')?.setAttribute('aria-expanded', String(branch.open));
    },
    true,
  );
  return state;
}
/** Selection is always supplied by the real editor state. This helper stores
 * only UI folding and the relationship-toolbar target, never project data. */
export function rememberMechanismTreeTarget(container: HTMLElement, mechanismId: string) {
  const state = stateFor(container);
  state.active.set(state.projectId, mechanismId);
  const button = container.querySelector<HTMLElement>(
    '.mechanism-tree-toolbar [data-action="mechanism-graph"]',
  );
  if (button) {
    button.dataset.id = mechanismId;
  }
}
export function renderMechanismTree(
  container: HTMLElement,
  projectId: string,
  trees: readonly MechanismGraphTreeNode[],
  selection: readonly string[],
  query = '',
) {
  const state = stateFor(container);
  const scrollTop = container.scrollTop;
  if (!state.searching) {
    for (const branch of container.querySelectorAll<HTMLDetailsElement>('details[data-mechanism-branch]')) {
      state.open.set(key(state.projectId, branch.dataset.mechanismBranch!), branch.open);
    }
  }
  state.projectId = projectId;
  state.searching = !!query.trim();
  const selected = new Set(selection);
  const needle = query.trim().toLocaleLowerCase();
  const matching = trees.filter((tree) => tree.partIds.some((id) => selected.has(id)));
  const previous = state.active.get(projectId);
  const active =
    matching.find((tree) => tree.id === previous) ??
    matching[0] ??
    trees.find((tree) => tree.id === previous) ??
    trees[0];
  if (active) {
    state.active.set(projectId, active.id);
  }
  const renderNode = (
    node: MechanismGraphTreeNode,
    mechanismId: string,
    depth: number,
    parentMatches = false,
  ): string => {
    const matches =
      parentMatches || (!!needle && (node.name + ' ' + node.id).toLocaleLowerCase().includes(needle));
    const children = node.children
      .map((child) => renderNode(child, mechanismId, depth + 1, matches))
      .join('');
    if (needle && !matches && !children) {
      return '';
    }
    const branchKey = JSON.stringify([mechanismId, node.key]);
    const isSelected = node.partIds.length > 0 && node.partIds.every((id) => selected.has(id));
    const count = node.partIds.filter((id) => selected.has(id)).length;
    const open =
      !!needle ||
      (state.open.get(key(projectId, branchKey)) ?? (node.kind === 'mechanism' || node.kind === 'body'));
    const attrs = [
      `class="mechanism-tree-row${isSelected ? ' selected' : ''}"`,
      `data-mechanism-tree="${esc(JSON.stringify({ projectId, mechanismId, partIds: node.partIds }))}"`,
      `data-tree-node="${esc(node.key)}"`,
      `data-tree-kind="${node.kind}"`,
      `data-tree-depth="${depth}"`,
      `style="--tree-depth:${depth}"`,
      `aria-selected="${isSelected}"`,
      `role="treeitem"`,
      `title="${esc(node.name + ' · ' + node.id)}"`,
    ].join(' ');
    const label = [
      `<span class="mechanism-tree-label">`,
      `<span class="mechanism-tree-title">${esc(node.name)}</span>`,
      `<small>${labels[node.kind]} · ${node.partIds.length} 片${count && !isSelected ? ` · 已选 ${count} 片` : ''}`,
      `</small></span>`,
    ].join('');
    if (node.children.length) {
      return [
        `<details class="mechanism-tree-branch" data-mechanism-branch="${esc(branchKey)}" ${open ? 'open' : ''}>`,
        `<summary ${attrs} aria-expanded="${open}">`,
        `<button type="button" class="mechanism-tree-disclosure" data-mechanism-disclosure aria-expanded="${open}" aria-label="展开或折叠 ${esc(node.name)}">`,
        `<svg viewBox="0 0 12 12" aria-hidden="true">`,
        `<path d="m4 2 4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.3"/></svg></button>${label}`,
        `</summary>`,
        `<div role="group">${children}</div></details>`,
      ].join('');
    }
    return `<button type="button" ${attrs}><span class="mechanism-tree-disclosure empty" aria-hidden="true"></span>${label}</button>`;
  };
  const treeHTML = trees.map((tree) => renderNode(tree, tree.id, 0)).join('');
  container.innerHTML = trees.length
    ? [
        `<div class="mechanism-tree-toolbar">`,
        `<span title="${esc(active?.name)}">${esc(active?.name ?? '轴系')}</span>`,
        `<button type="button" data-action="mechanism-graph" data-id="${esc(active?.id)}">查看关系图</button></div>`,
        `<div class="mechanism-tree-list" role="tree" aria-label="机构轴系与真实板件">`,
        `${treeHTML || '<div class="empty-panel">没有匹配的机构成员</div>'}</div>`,
      ].join('')
    : '<div class="empty-panel">尚未建立实际机构<br><button data-action="mechanics-panel">打开机构参数</button></div>';
  container.scrollTop = scrollTop;
}
