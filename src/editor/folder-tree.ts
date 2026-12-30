import { escapeHtml as escape } from '../ui/fields';
import './folder-tree.css';
import { folderIndex } from '../core/folders';
import type { Project, Part, LayerFolder } from '../core/types';
import {
  createElement,
  Folder,
  FolderOpen,
  FolderPlus,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
} from 'lucide';
import { createPartIcons } from './icons';
import { box } from '../manufacturing/model';
import { getPartStockId, getStockManufacturing } from '../manufacturing/stocks';
import { stockLabel } from './stock-panel';

type Target = { partIds: string[] } | { folderId: string };
type Options = {
  project: () => Project | null;
  selection: () => string[];
  refresh: () => void;
  busy: () => boolean;
  run: (tool: string, args: Record<string, unknown>) => Promise<any>;
  error: (error: unknown) => void;
};

export function createFolderTree(host: HTMLElement, tools: HTMLElement, options: Options) {
  const icons = createPartIcons();
  const icon = (node: typeof Folder) => createElement(node).outerHTML;
  const folderOpen = icon(FolderOpen);
  const folderClosed = icon(Folder);
  const arrow = icon(ChevronRight);
  const toggleAll = tools.querySelector<HTMLButtonElement>('[data-fold-all]')!;
  tools.querySelector('[data-new-folder]')!.innerHTML = icon(FolderPlus);
  const folded = new Map<string, Set<string>>();
  const closed = (id: string) => {
    if (!folded.has(id)) {
      folded.set(id, new Set());
    }
    return folded.get(id)!;
  };
  const expand = (project: Project, id: string | null) => {
    const { byId } = folderIndex(project);
    while (id) {
      closed(project.id).delete(id);
      id = byId.get(id)?.parentId ?? null;
    }
  };
  function foldAll(collapse: boolean) {
    const p = options.project();
    if (!p) {
      return;
    }
    folded.set(p.id, new Set(collapse ? p.folders?.map((f) => f.id) : []));
    options.refresh();
  }
  function revealSelection(project: Project, partIds: string[]) {
    const set = closed(project.id);
    if (!set.size || !partIds.length) {
      return;
    }
    const { owner, byId } = folderIndex(project);
    const visited = new Set<string>();
    for (const partId of partIds) {
      let id = owner.get(partId);
      while (id && !visited.has(id)) {
        visited.add(id);
        set.delete(id);
        id = byId.get(id)?.parentId ?? undefined;
      }
    }
  }
  function toggle(id: string) {
    const p = options.project();
    if (!p) {
      return;
    }
    const set = closed(p.id);
    if (set.has(id)) {
      set.delete(id);
    } else {
      set.add(id);
    }
    options.refresh();
  }
  function render(project: Project, selection: string[], query: string) {
    const needle = query.trim();
    const set = closed(project.id);
    const selected = new Set(selection);
    const scroll = host.scrollTop;
    const { byId, owner, children } = folderIndex(project);
    const parts = new Map(project.parts.map((p) => [p.id, p]));
    const roots = project.parts.filter((part) => !owner.has(part.id));
    const matches = (p: Part) => (p.name + ' ' + p.code).toLowerCase().includes(needle);
    type Entry = {
      folder: LayerFolder;
      depth: number;
      all: boolean;
      count: number;
      visible: number;
      locked: number;
      selected: number;
      show: boolean;
    };
    const entries: Entry[] = [];
    const stats = new Map<string, Entry>();
    const queue = (children.get(null) ?? []).map((folder) => ({ folder, depth: 0, all: !needle })).reverse();
    while (queue.length) {
      const { folder, depth, all } = queue.pop()!;
      const match = all || folder.name.toLowerCase().includes(needle);
      const row: Entry = {
        folder,
        depth,
        all: match,
        count: 0,
        visible: 0,
        locked: 0,
        selected: 0,
        show: match,
      };
      for (const id of folder.partIds) {
        const part = parts.get(id)!;
        row.count++;
        row.visible += Number(part.visible);
        row.locked += Number(part.locked);
        row.selected += Number(selected.has(id));
        row.show ||= matches(part);
      }
      entries.push(row);
      stats.set(folder.id, row);
      const nested = children.get(folder.id) ?? [];
      for (let i = nested.length - 1; i >= 0; i--) {
        queue.push({ folder: nested[i], depth: depth + 1, all: match });
      }
    }
    for (let i = entries.length - 1; i >= 0; i--) {
      const row = entries[i];
      const parent = row.folder.parentId && stats.get(row.folder.parentId);
      if (parent) {
        parent.show ||= row.show;
        parent.count += row.count;
        parent.visible += row.visible;
        parent.locked += row.locked;
        parent.selected += row.selected;
      }
    }
    const collapse = entries.some((entry) => !set.has(entry.folder.id));
    toggleAll.hidden = !byId.size;
    toggleAll.disabled = !!needle;
    toggleAll.dataset.foldAll = String(collapse);
    toggleAll.title = collapse ? '全部折叠' : '全部展开';
    toggleAll.setAttribute('aria-label', toggleAll.title);
    toggleAll.innerHTML = icon(collapse ? ChevronsDownUp : ChevronsUpDown);
    const html: string[] = [];
    const actions = (
      id: string,
      label: string,
      count: number,
      visible: number,
      locked: number,
      folder = false,
    ) => {
      const prefix = folder ? 'folder-' : '';
      const key = escape(id);
      const name = escape(label);
      return [
        `<span class="part-actions">\n`,
        `        <button class="visibility" data-${prefix}visible="${key}" `,
        `aria-label="显示 ${name}" aria-pressed="${visible === count || (!visible ? false : 'mixed')}" `,
        `title="${locked ? '请先解锁零件' : visible === count ? '隐藏' : '显示'}" ${locked ? 'disabled' : ''}>${visible ? icons.visible : icons.hidden}`,
        `</button>\n`,
        `        <button data-${prefix}lock="${key}" `,
        `aria-label="锁定 ${name}" aria-pressed="${locked === count || (!locked ? false : 'mixed')}" `,
        `title="${locked === count ? '解锁' : '锁定'}">${locked === count ? icons.locked : icons.unlocked}`,
        `</button>\n`,
        `      </span>`,
      ].join('');
    };
    function partRow(item: Part, depth: number) {
      const bounds = box(item);
      const stockId = getPartStockId(item);
      const stock = getStockManufacturing(project, stockId);
      const metrics = `${item.code} · ${bounds.w.toFixed(1)} × ${bounds.h.toFixed(1)} mm`;
      html.push(
        [
          `<div class="tree-row ${selected.has(item.id) ? 'selected' : ''}" data-part="${escape(item.id)}" draggable="${!item.locked}" style="--depth:${depth}" tabindex="0">\n`,
          `        <span class="part-kind" aria-hidden="true">${icons.part}</span>\n`,
          `        <span class="tree-name">`,
          `<span class="tree-title" title="${escape(item.name)}">${escape(item.name)}`,
          `</span>`,
          `<small class="tree-metrics" title="${escape(metrics)}">${escape(metrics)}`,
          `</small>`,
          `<small class="stock-part-note" title="${escape(stockLabel(project, stockId))}">`,
          `<span class="stock-part-label">${stockId === null ? '默认 · ' : ''}${escape(stock.materialName)}`,
          `</span>`,
          `<span class="stock-part-thickness">${stock.materialThickness} mm</span></small></span>\n`,
          `        ${actions(item.id, item.code, 1, Number(item.visible), Number(item.locked))}\n`,
          `      </div>`,
        ].join(''),
      );
    }
    const pending: Entry[] = [];
    const finishParent = () => {
      const parent = pending.pop()!;
      for (const id of parent.folder.partIds) {
        const part = parts.get(id)!;
        if (parent.all || matches(part)) {
          partRow(part, parent.depth + 1);
        }
      }
    };
    let skipDepth = Infinity;
    for (const row of entries) {
      if (!row.show || row.depth > skipDepth) {
        continue;
      }
      while (pending.length && pending.at(-1)!.depth >= row.depth) {
        finishParent();
      }
      const { folder, depth, count, visible, locked } = row;
      const open = !!needle || !set.has(folder.id);
      skipDepth = open ? Infinity : depth;
      const title = escape(folder.name);
      html.push(
        [
          `<div class="folder-row ${count && row.selected === count ? 'selected' : ''}" data-folder="${escape(folder.id)}" style="--depth:${depth}" draggable="true">\n`,
          `        <button type="button" class="folder-toggle" aria-label="${open ? '折叠' : '展开'} ${title}" aria-expanded="${open}" ${needle ? 'disabled' : ''}>${arrow}`,
          `</button>\n`,
          `        <button type="button" class="folder-name" title="${title} · ${count} 片">${open ? folderOpen : folderClosed}`,
          `<span>${title}</span>`,
          `<small>${count}</small></button>\n`,
          `        ${count ? actions(folder.id, folder.name, count, visible, locked, true) : ''}\n`,
          `      </div>`,
        ].join(''),
      );
      if (open) {
        pending.push(row);
      }
    }
    while (pending.length) {
      finishParent();
    }
    for (const part of roots) {
      if (matches(part)) {
        partRow(part, 0);
      }
    }
    if (byId.size && !needle) {
      html.push('<div class="folder-root-drop" data-folder-root>拖到这里移至根目录</div>');
    }
    host.innerHTML =
      html.join('') ||
      (needle
        ? '<div class="empty-panel">没有匹配的零件或文件夹</div>'
        : '<div class="empty-panel">这里还没有零件<br><button data-action="add-rectangle">＋ 添加矩形卡纸</button></div>');
    host.scrollTop = scroll;
  }
  const rootZone = tools.querySelector<HTMLElement>('[data-folder-root]')!;
  const panel = host.closest<HTMLElement>('.left-panel')!;
  const report = (error: unknown) => options.error(error);
  toggleAll.onclick = () => foldAll(toggleAll.dataset.foldAll === 'true');
  host.addEventListener('click', (event) => {
    const target = event.target as Element;
    const folderId = target.closest<HTMLElement>('[data-folder]')?.dataset.folder;
    const project = options.project();
    if (!folderId || !project) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (target.closest('.folder-toggle')) {
      toggle(folderId);
      return;
    }
    const flag = target.closest<HTMLElement>('[data-folder-visible],[data-folder-lock]');
    const args = { projectId: project.id, expectedRevision: project.revision };
    if (flag) {
      const key = flag.hasAttribute('data-folder-lock') ? 'locked' : 'visible';
      void options
        .run('kap_folder_set_state', {
          ...args,
          folderId,
          [key]: flag.getAttribute('aria-pressed') !== 'true',
        })
        .catch(report);
      return;
    }
    let partIds = folderIndex(project)
      .descendants(folderId)
      .flatMap((f) => f.partIds);
    if (event.shiftKey || event.ctrlKey || event.metaKey) {
      const current = new Set(options.selection());
      const remove = partIds.every((id) => current.has(id));
      for (const id of partIds) {
        if (remove) {
          current.delete(id);
        } else {
          current.add(id);
        }
      }
      partIds = [...current];
    }
    void options.run('kap_selection_set', { projectId: project.id, partIds }).catch(report);
  });
  host.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.target as Element).matches('[data-part]')) {
      (event.target as HTMLElement).click();
    }
  });
  type Drag = { projectId: string; revision: number; target: Target };
  let drag: Drag | null = null;
  let highlight: HTMLElement | null = null;
  function mark(node: HTMLElement | null) {
    if (highlight !== node) {
      highlight?.classList.remove('folder-drop-target');
      node?.classList.add('folder-drop-target');
      highlight = node;
    }
  }
  function clearDrag() {
    drag = null;
    mark(null);
    panel.classList.remove('folder-dragging');
  }
  host.addEventListener('dragstart', (event) => {
    const row = (event.target as Element).closest<HTMLElement>('[data-folder],[data-part]');
    const project = options.project();
    if (!row || !project || !event.dataTransfer) {
      return;
    }
    if (options.busy()) {
      event.preventDefault();
      return;
    }
    const { folder, part } = row.dataset;
    const target: Target = folder
      ? { folderId: folder }
      : { partIds: options.selection().includes(part!) ? [...options.selection()] : [part!] };
    drag = { projectId: project.id, revision: project.revision, target };
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('application/x-kap-hierarchy', folder ?? part!);
    panel.classList.add('folder-dragging');
  });
  const dropZone = (event: DragEvent) => {
    if (!drag || !event.dataTransfer?.types.includes('application/x-kap-hierarchy')) {
      return null;
    }
    const target = event.target as Element;
    const zone =
      target.closest<HTMLElement>('[data-folder],[data-folder-root]') ?? (target === host ? host : null);
    if (!zone || ('folderId' in drag.target && zone.dataset.folder === drag.target.folderId)) {
      return null;
    }
    return zone;
  };
  panel.addEventListener('dragover', (event) => {
    const zone = dropZone(event);
    mark(zone === host ? rootZone : zone);
    if (zone) {
      event.preventDefault();
      event.dataTransfer!.dropEffect = 'move';
    }
  });
  panel.addEventListener('dragleave', (event) => {
    if (!panel.contains(event.relatedTarget as Node | null)) {
      mark(null);
    }
  });
  panel.addEventListener('drop', (event) => {
    const zone = dropZone(event);
    const source = drag;
    clearDrag();
    if (!source || !zone) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const p = options.project();
    if (!p || p.id !== source.projectId || options.busy()) {
      return;
    }
    const parentId = zone.dataset.folder ?? null;
    void options
      .run('kap_folder_move', {
        ...source.target,
        parentId,
        projectId: source.projectId,
        expectedRevision: source.revision,
      })
      .then(() => {
        expand(p, parentId);
        options.refresh();
      })
      .catch(report);
  });
  document.addEventListener('dragend', clearDrag);
  document.addEventListener('drop', clearDrag);
  window.addEventListener('blur', clearDrag);
  return { render, foldAll, expand, revealSelection, forget: (id: string) => folded.delete(id) };
}
