import { assemblyContext, installEditorEvents, committed } from './editor-events';
import type { FlatEditor } from '../editor/flat-editor';
import { status as projectionStatus } from '../projection/links';
import { Blocks, Box, PenTool, Ruler, Shapes, FileOutput, Settings, Plus } from 'lucide';
import { button, el, openCenter, type OpenOutput } from './center';
import { registry as reg, type Entry, type Installed, type TutorialSettingsView } from './registry';
import { condition, keyOf, error, type Item } from './api';
import type { EditorEngine, TransientChange } from '../core/engine';
import type { EditorViewport } from '../render/viewport';
import { extendContextMenu } from '../editor/context-menu';
import { installMenus, type MenuDefinition, type MenuItem, type MenuController } from '../editor/menus';
import type { WorkspaceState } from '../core/types';

interface Workbench {
  engine: EditorEngine;
  viewport: EditorViewport;
  flat: FlatEditor;
  getContext: () => object;
  playback: () => WorkspaceState['playback'];
  state: () => WorkspaceState;
  projection: (args: Record<string, unknown>) => void;
  open: OpenOutput;
  notify: (message: string) => void;
  paths: () => void;
  menus: (menu: MenuController) => void;
  busy: () => boolean;
  action: (name: string, id?: string) => Promise<void>;
}
const icons: Record<string, typeof Blocks> = {
  box: Box,
  blocks: Blocks,
  pen: PenTool,
  ruler: Ruler,
  shapes: Shapes,
  export: FileOutput,
  settings: Settings,
  plus: Plus,
};
const $ = (selector: string) => document.querySelector<HTMLElement>(selector);
const safe = (fn: () => unknown) =>
  Promise.resolve()
    .then(fn)
    .catch((e) => reg.ui?.apply(null as any, { kind: 'message', payload: String(e.message || e) }));
const locations: Record<string, string> = {
  'toolbar.top': '.options-bar',
  'toolbar.left': '.tool-rail',
  'toolbar.viewport': '.viewport-header',
  timeline: '.timeline-title',
  statusBar: '.status-bar',
};
const contextLocation = (target: Element) => {
  if (target.closest('.pj-dialog')) {
    return 'context.projection';
  }
  for (const [selector, id] of [
    ['#viewport', 'viewport3d'],
    ['#flat-viewport', 'canvas2d'],
    ['[data-folder]', 'folder'],
    ['[data-part]', 'parts'],
    ['.document-tab', 'project'],
    ['.timeline', 'timeline'],
    ['.left-panel .module-row', 'module'],
    ['.left-panel .material-row', 'resources'],
    ['.kap-texture-panel', 'texture'],
    ['.mechanics-panel,.mechanism-tree', 'mechanics'],
  ]) {
    if (target.closest(selector)) {
      return 'context.' + id;
    }
  }
  if (target.closest('.left-panel')) {
    return (
      'context.' +
      (({ modules: 'module', resources: 'resources', mechanics: 'mechanics' } as any)[
        $('.left-panel .active')?.dataset.left || ''
      ] || 'parts')
    );
  }
  if (target.closest('.right-panel')) {
    return (
      'context.' +
      (({ production: 'production', mechanics: 'mechanics', texture: 'texture', module: 'module' } as any)[
        $('.right-tabs .active')?.dataset.right || ''
      ] || 'properties')
    );
  }
  return 'context.properties';
};
export function workbench(opts: Workbench) {
  const { engine, viewport, open, notify, state } = opts;
  let center: ReturnType<typeof openCenter> | undefined;
  let active: Entry | undefined;
  let moveFrame = 0;
  const docks = new Map<string, HTMLElement>();
  const channels = new Map<string, MessagePort>();
  const drawings = new Map<string, { owner: string; shapes: any[]; layer: SVGSVGElement }>();
  let lastProject = '';
  let lastRevision = -1;
  let scheduled = false;
  let observations: ReturnType<typeof installEditorEvents> | undefined;
  let workspaceKey = '';
  let lastLinks = '';
  const context = () => {
    const s = state();
    const p = s.projects.find((p) => p.id === s.activeProjectId);
    return {
      'project.active': !!p,
      'project.hasLayout': !!p?.layout,
      'selection.any': s.selection.length > 0,
      'selection.count': s.selection.length,
      'view.mode': s.view.mode,
      'editor.busy': opts.busy(),
      'mechanism.active': !!p?.mechanics?.mechanisms.length,
      'platform.desktop': !!window.__KAP_HOST__,
    };
  };
  const bindings = () => reg.entries('keybindings');
  const chord = ({ ext, item }: Entry) =>
    item.shortcut ||
    bindings().find(
      (v) => v.ext === ext && v.item.command === item.command && condition(v.item.when, context()),
    )?.item.key;
  const title = ({ item, ext }: Entry) =>
    item.title ||
    ext.manifest.contributes.commands?.find((c) => c.id === item.command)?.title ||
    item.id ||
    ext.manifest.name;
  function runEntry({ ext, item }: Entry, payload: any = {}) {
    if (!condition(item.when, context()) || !condition(item.enablement, context()) || reg.reason(ext)) {
      throw error('命令当前不可用');
    }
    return reg.run(ext, item.command || item.id!, payload);
  }
  function clearLayer(id: string, view?: string) {
    for (const [key, d] of drawings) {
      if (d.owner === id && (!view || key === id + ':' + view)) {
        d.layer.remove();
        drawings.delete(key);
      }
    }
  }
  function clear(id: string) {
    clearLayer(id);
    for (const [key, node] of docks) {
      if (key.startsWith(id + ':')) {
        node.closest('dialog')?.close();
        node.remove();
        docks.delete(key);
      }
    }
    for (const [key, ch] of channels) {
      if (key.startsWith(id + ':')) {
        ch.close();
        channels.delete(key);
      }
    }
    if (active?.ext.id === id) {
      active = undefined;
    }
  }
  function repaint() {
    for (const { layer, shapes } of drawings.values()) {
      const flat = layer.parentElement?.id === 'flat-viewport';
      const matrix = flat ? document.querySelector<SVGSVGElement>('.flat-svg')?.getScreenCTM() : null;
      const box = layer.getBoundingClientRect();
      const project = (v: number[]) => {
        if (matrix) {
          const p = new DOMPoint(v[0], -v[1]).matrixTransform(matrix);
          return [p.x - box.x, p.y - box.y];
        }
        return viewport.extensionProject(v);
      };
      layer.replaceChildren();
      for (const shape of shapes) {
        if (!Array.isArray(shape?.points) || !shape.points.length) {
          continue;
        }
        const pts = shape.points
          .filter((v: any) => Array.isArray(v) && v.length >= (flat ? 2 : 3) && v.every(Number.isFinite))
          .map(project);
        if (!pts.length) {
          continue;
        }
        const node = document.createElementNS(
          'http://www.w3.org/2000/svg',
          shape.text ? 'text' : shape.radius ? 'circle' : 'polyline',
        );
        const [x, y] = pts[0];
        const color = /^#[a-fA-F0-9]{6}$/.test(shape.color) ? shape.color : '#62caff';
        node.setAttribute(
          'fill',
          shape.text || shape.radius ? color : /^#[a-fA-F0-9]{6}$/.test(shape.fill) ? shape.fill : 'none',
        );
        if (Number.isFinite(shape.opacity)) {
          node.setAttribute('opacity', String(Math.max(0, Math.min(1, shape.opacity))));
        }
        if (shape.dashed) {
          node.setAttribute('stroke-dasharray', '5 4');
        }
        if (shape.text) {
          node.textContent = String(shape.text);
          node.setAttribute('x', String(x));
          node.setAttribute('y', String(y));
        } else {
          node.setAttribute('stroke', color);
          node.setAttribute(
            'stroke-width',
            String(Number.isFinite(shape.width) ? Math.max(0.25, Math.min(12, shape.width)) : 1.75),
          );
          if (shape.closed) {
            pts.push(pts[0]);
          }
          if (shape.radius) {
            node.setAttribute('cx', String(x));
            node.setAttribute('cy', String(y));
            node.setAttribute('r', String(Number(shape.radius)));
          } else {
            node.setAttribute('points', pts.map((v: number[]) => v.slice(0, 2).join(',')).join(' '));
          }
        }
        layer.append(node);
      }
    }
  }
  function redraw() {
    if (!drawings.size || scheduled) {
      return;
    }
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      repaint();
    });
  }
  function draw(ext: Installed, request: any) {
    const explicit = request?.view === '2d' || request?.view === '3d';
    const shapes = explicit ? request.shapes : request;
    clearLayer(ext.id, explicit ? request.view : undefined);
    if (!Array.isArray(shapes) || !shapes.length) {
      return;
    }
    const layer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    layer.classList.add('kext-overlay');
    const flat = explicit
      ? request.view === '2d'
      : active?.ext === ext
        ? active.item.location === 'canvas2D'
        : state().view.mode === '2d';
    $(flat ? '#flat-viewport' : '#viewport')!.append(layer);
    drawings.set(ext.id + ':' + (flat ? '2d' : '3d'), { owner: ext.id, layer, shapes });
    redraw();
  }
  viewport.onOverlayFrame = redraw;
  const flatSvg = document.querySelector('.flat-svg');
  if (flatSvg) {
    new MutationObserver(redraw).observe(flatSvg, { attributes: true, attributeFilter: ['viewBox'] });
  }
  function canvasEvent(ev: PointerEvent) {
    if (!active || ev.button === 2 || ev.buttons & 2) {
      return;
    }
    const flat = active.item.location === 'canvas2D';
    const origin = $(flat ? '#flat-viewport' : '#viewport')!;
    if (!origin.contains(ev.target as Node)) {
      return;
    }
    ev.preventDefault();
    ev.stopImmediatePropagation();
    if (ev.type === 'pointerdown') {
      origin.setPointerCapture(ev.pointerId);
    }
    const send = () => {
      if (!active || (ev.type === 'pointermove' && active.ext.running > 0)) {
        return;
      }
      const matrix = document.querySelector<SVGSVGElement>('.flat-svg')?.getScreenCTM();
      const xy = matrix ? new DOMPoint(ev.clientX, ev.clientY).matrixTransform(matrix.inverse()) : null;
      const point = xy ? [xy.x, -xy.y] : null;
      const snapshot = state();
      const project = snapshot.projects.find((p) => p.id === snapshot.activeProjectId);
      const grid = project?.settings.snap ? project.settings.gridSize : 0;
      const data = flat
        ? {
            point,
            snapped: point?.map((v) => (grid ? Math.round(v / grid) * grid : v)),
            gridSize: grid,
            partId: snapshot.selection[0],
          }
        : viewport.extensionRay(ev);
      void safe(() =>
        runEntry(active!, {
          ...data,
          type: ev.type,
          shift: ev.shiftKey,
          ctrl: ev.ctrlKey,
          alt: ev.altKey,
          button: ev.button,
          view: flat ? '2d' : '3d',
          revision: project?.revision,
        }),
      );
    };
    if (moveFrame) {
      cancelAnimationFrame(moveFrame);
    }
    if (ev.type === 'pointermove') {
      moveFrame = requestAnimationFrame(send);
    } else {
      send();
    }
  }
  for (const ev of ['pointerdown', 'pointerup', 'pointermove', 'pointercancel']) {
    document.addEventListener(ev, canvasEvent as EventListener, true);
  }
  document.addEventListener('wheel', redraw, true);
  document.addEventListener('pointermove', redraw, true);
  window.addEventListener('resize', redraw);
  function toggle(entry: Entry, kind: string) {
    if (active) {
      draw(active.ext, []);
    }
    if (kind === 'canvas2D' && state().view.mode === '3d') {
      void opts.action('view-2d');
    }
    if (kind === 'viewport3D' && state().view.mode === '2d') {
      void opts.action('view-3d');
    }
    active =
      active?.ext === entry.ext && active.item.id === entry.item.id
        ? undefined
        : { ext: entry.ext, item: { ...entry.item, location: kind } };
    notify(active ? title(entry) + ' · Esc 退出工具' : '已退出扩展工具');
    void reg.emit('onDidChangeTool', { id: active?.item.id, view: kind });
  }
  async function view(ext: Installed, id: string, config?: TutorialSettingsView) {
    const item = ext.manifest.contributes.views?.find((i) => i.id === id);
    if (!item || reg.reason(ext)) {
      throw error('未找到视图');
    }
    ext.require('ui.contribute');
    const key = keyOf(ext.id, id);
    const where = item.location || 'dialog';
    const root = el('div', 'kext-view');
    const close = () => {
      if (docks.get(key) === root) {
        channels.get(key)?.close();
        channels.delete(key);
        docks.delete(key);
      }
      root.remove();
    };
    docks.get(key)?.remove();
    channels.get(key)?.close();
    const dest = (
      { left: '.left-panel', right: '.right-panel', bottom: '.timeline', tab: '.center-panel' } as Record<
        string,
        string
      >
    )[where];
    if (dest) {
      const parent = $(dest)!;
      if (getComputedStyle(parent).position === 'static') {
        parent.style.position = 'relative';
      }
      root.classList.add('kext-dock');
      const header = el('header', '', item.title || id);
      header.append(button('×', close));
      root.append(header);
      parent.append(root);
    } else {
      if (item.height) {
        root.style.height = 'min(' + item.height + 'px, 76vh)';
      }
      if (item.standalone) {
        root.classList.add('kext-standalone');
      }
      open(item.title || id, root, item.width ?? 740, 'ext-view');
      // A reused output dialog can receive the previous view's queued close after it reopens.
      const dialog = root.closest('dialog');
      if (dialog) {
        const closed = () => {
          if (dialog.open && dialog.contains(root)) {
            return;
          }
          dialog.removeEventListener('close', closed);
          close();
        };
        dialog.addEventListener('close', closed);
      }
    }
    docks.set(key, root);
    if (item.html) {
      const paper = config ? reg.resolveTutorial(config.settings).paper : undefined;
      ext.require('ui.webview');
      const page = (await ext.pkg()).pages[id];
      if (docks.get(key) !== root || !root.isConnected || reg.reason(ext)) {
        return;
      }
      const frame = el('iframe');
      if (config) {
        frame.dataset.templateSettings = config.settings.templateId;
      }
      frame.title = item.title || id;
      frame.referrerPolicy = 'no-referrer';
      const channel = new MessageChannel();
      channels.set(key, channel.port1);
      channel.port1.onmessage = (ev) => {
        if (!reg.reason(ext) && root.isConnected) {
          if (config && ev.data?.type === 'kap.tutorial.apply') {
            try {
              if (!config.valid()) {
                throw error('模板或工程已切换，请重新打开参数窗口。');
              }
              const next = ev.data.parameters;
              if (!next || typeof next !== 'object' || Array.isArray(next)) {
                throw error('说明书参数必须是对象');
              }
              const { parameters } = reg.resolveTutorial({
                ...config.settings,
                parameters: next,
              });
              config.apply(parameters);
              root.closest('dialog')?.close();
            } catch (e) {
              channel.port1.postMessage({
                type: 'kap.tutorial.error',
                message: e instanceof Error ? e.message : String(e),
              });
            }
            return;
          }
          void reg.emit('onDidReceiveMessage', { view: id, value: ev.data }, undefined, ext);
        }
      };
      frame.onload = () => {
        if (frame.contentWindow) {
          frame.onload = null;
          frame.contentWindow.postMessage(
            {
              type: 'kap.connect',
              id,
              ...(config
                ? {
                    tutorial: config.settings,
                    paper,
                    projectId: config.projectId,
                  }
                : {}),
            },
            '*',
            [channel.port2],
          );
        }
      };
      frame.srcdoc = '<style>body{color:#ddd;background:#24262a;font:13px system-ui}</style>' + page;
      root.append(frame);
    } else {
      const data = await runEntry({ ext, item }, { view: id });
      root.append(el('pre', '', typeof data === 'string' ? data : JSON.stringify(data, null, 2)));
    }
  }
  function palette() {
    const root = el('div', 'kext-palette');
    const input = el('input');
    const results = el('div', 'kext-palette');
    input.placeholder = '搜索命令或扩展名称';
    const choices = [...document.querySelectorAll<HTMLButtonElement>('.kap-menubar-items [data-action]')].map(
      (b) => ({
        text: b.querySelector('.kap-menu-label')?.textContent || '',
        id: b.dataset.action!,
        disabled: b.disabled,
      }),
    );
    const list = () => {
      results.replaceChildren();
      const match = (s: string) => s.toLowerCase().includes(input.value.toLowerCase());
      const add = (label: string, fn: () => unknown, disabled = false) => {
        if (!match(label)) {
          return;
        }
        const b = button(label, () => {
          root.closest('dialog')?.close();
          return fn();
        });
        b.disabled = disabled;
        results.append(b);
      };
      const ids = new Set<string>();
      for (const entry of reg.entries('commands')) {
        add(entry.ext.manifest.name + '  ·  ' + title(entry), () => runEntry(entry));
      }
      for (const c of choices) {
        if (!ids.has(c.id) && !c.id.startsWith('ext:') && c.id !== 'ext-palette') {
          ids.add(c.id);
          add(c.text, () => opts.action(c.id), c.disabled);
        }
      }
    };
    input.oninput = list;
    root.append(input, results);
    list();
    open('命令面板', root, 620, 'palette');
    input.focus();
    root.onkeydown = (ev) => {
      const rows = [...results.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
      if (ev.key === 'Enter' && ev.target === input) {
        rows[0]?.click();
      }
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        const at = rows.indexOf(root.ownerDocument.activeElement as HTMLButtonElement);
        rows[(at + (ev.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]?.focus();
      }
    };
  }
  const map = new Map<string, () => unknown>();
  function invoke(name: string) {
    if (name === 'ext-palette') {
      return palette();
    }
    if (name.startsWith('ext:')) {
      return map.get(name)?.();
    }
    if (name === 'ext-safe' && reg.safe) {
      reg.safe = false;
      return reg.refresh();
    }
    center = openCenter(
      open,
      name === 'ext-safe' ? 'security' : name === 'ext-install' ? 'install' : 'installed',
      opts.paths,
    );
  }
  function menu(defs: MenuDefinition[]) {
    map.clear();
    const insert = (location: string, i: Item, label: string, run: () => unknown, shortcut?: string) => {
      const def = defs.find((d) => 'menubar.' + d.id === location);
      if (!def) {
        return;
      }
      let items: MenuItem[] = def.items;
      for (const l of i.submenu || []) {
        let branch: MenuItem | undefined = items.find(
          (v) => v !== 'separator' && v.children && v.label === l,
        );
        if (!branch || branch === 'separator') {
          branch = { label: l, children: [] };
          items.push(branch);
        }
        items = branch.children!;
      }
      const action = 'ext:' + map.size;
      map.set(action, run);
      const pos = items.findIndex(
        (v) => v !== 'separator' && !!v.action && v.action === (i.before || i.after),
      );
      const at = pos < 0 ? items.length : pos + (i.after ? 1 : 0);
      if (
        !i.group &&
        at === items.length &&
        items.length &&
        items.at(-1) !== 'separator' &&
        !(items.at(-1) as any)?.action?.startsWith('ext:')
      ) {
        items.push('separator');
      }
      items.splice(pos < 0 ? items.length : at, 0, {
        label: (i.checked && condition(i.checked, context()) ? '✓  ' : '') + label,
        action,
        shortcut,
        disabled: !condition(i.enablement, context()),
      });
    };
    for (const { item, ext } of reg.entries('exporters')) {
      if (!ext.has('ui.contribute')) {
        continue;
      }
      insert('menubar.export', { submenu: ['按格式导出刀线'] }, item.title || item.id!, () =>
        opts.action('export-sheet', item.id),
      );
    }
    for (const v of reg.entries('menus')) {
      if (condition(v.item.when, context())) {
        insert(v.item.location!, v.item, title(v), () => runEntry(v), chord(v));
      }
    }
    for (const [kind, location, submenu] of [
      ['materials', 'resources', '扩展材质'],
      ['templates', 'file', '样例'],
      ['mechanisms', 'mechanics', '扩展机构'],
      ['stocks', 'production', '板材预设'],
      ['layout', 'production', '扩展拼板'],
      ['views', 'view', '扩展视图'],
      ['canvas2D', 'parts', '二维工具'],
      ['viewport3D', 'view', '三维工具'],
    ] as const) {
      for (const v of reg.entries(kind)) {
        if (
          kind === 'views' &&
          (v.item.standalone ||
            v.ext.manifest.contributes.tutorialTemplates?.some((t) => t.settingsView === v.item.id))
        ) {
          continue;
        }
        insert('menubar.' + location, { ...v.item, submenu: [submenu] }, title(v), () =>
          kind === 'views'
            ? view(v.ext, v.item.id!)
            : kind === 'canvas2D' || kind === 'viewport3D'
              ? toggle(v, kind)
              : runEntry(v),
        );
      }
    }
  }
  function refresh() {
    opts.menus(installMenus($('.menu-bar')!, menu));
    document.querySelectorAll('[data-extension-mount]').forEach((n) => n.remove());
    const add = (
      where: string,
      text: string,
      handler: () => unknown,
      iconName?: string,
      disabled = false,
    ) => {
      const b = button(
        where === 'toolbar.left' ? '' : text,
        handler,
        'kext-btn',
        iconName ? icons[iconName] || Blocks : undefined,
      );
      b.dataset.extensionMount = where;
      b.title = text;
      b.disabled = disabled;
      const target = $(locations[where] || where);
      if (where === 'toolbar.left') {
        target?.insertBefore(b, target.querySelector('.rail-help'));
      } else {
        target?.append(b);
      }
      return b;
    };
    add('toolbar.left', '扩展中心  Ctrl+Shift+X', () => invoke('ext-center'), 'blocks').id = 'ext-center';
    for (const v of reg.entries('menus')) {
      const i = v.item;
      if (i.location && Object.hasOwn(locations, i.location) && condition(i.when, context())) {
        const b = add(
          i.location,
          title(v),
          () => runEntry(v),
          i.icon || (i.location === 'toolbar.left' ? 'box' : undefined),
          !condition(i.enablement, context()),
        );
        b.dataset.extStatus = keyOf(v.ext.id, i.id || i.command!);
      }
    }
    for (const v of reg.entries('views')) {
      if (v.item.location !== 'dialog') {
        const target = (
          {
            left: '.left-panel .panel-tabs',
            right: '.right-tabs',
            bottom: '.timeline-title',
            tab: '.document-tabs',
          } as Record<string, string>
        )[v.item.location!];
        if (target) {
          add(target, title(v), () => view(v.ext, v.item.id!));
        }
      }
    }
    for (const k of ['canvas2D', 'viewport3D'] as const) {
      for (const v of reg.entries(k)) {
        add('toolbar.left', title(v), () => toggle(v, k), v.item.icon || 'pen');
      }
    }
    tracks();
    window.dispatchEvent(new Event('kap-extension-ui-change'));
    if (center?.root.isConnected) {
      center.render();
    } else {
      center = undefined;
    }
  }
  extendContextMenu((point, menu) => {
    const location = contextLocation(point.target as Element);
    if (location === 'context.projection') {
      return;
    } // supplied by projection window
    for (const v of reg.entries('menus')) {
      const i = v.item;
      if (i.location !== location || !condition(i.when, context())) {
        continue;
      }
      menu.items.push({
        label: [...(i.submenu || []), title(v)].join(' › '),
        shortcut: chord(v),
        disabled: !condition(i.enablement, context()),
        action: () =>
          runEntry(v, {
            location,
            partId: (point.target as HTMLElement).closest<HTMLElement>('[data-part]')?.dataset.part,
            x: point.clientX,
            y: point.clientY,
          }),
      });
    }
  });
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.isComposing || event.repeat) {
        return;
      }
      const key = [
        event.ctrlKey || event.metaKey ? 'ctrl' : '',
        event.altKey ? 'alt' : '',
        event.shiftKey ? 'shift' : '',
        event.key.toLowerCase(),
      ]
        .filter(Boolean)
        .join('+');
      let fn: (() => unknown) | undefined;
      if (key === 'ctrl+shift+x' || key === 'ctrl+shift+p') {
        fn = () => invoke(key.endsWith('x') ? 'ext-center' : 'ext-palette');
      } else if (key === 'escape' && active) {
        fn = () => {
          draw(active!.ext, []);
          active = undefined;
          notify('退出扩展工具');
        };
      } else if (!(event.target as Element)?.closest?.('input,textarea,select,[contenteditable=true]')) {
        const hits = bindings().filter(
          (v) => v.item.key?.toLowerCase() === key && condition(v.item.when, context()),
        );
        if (
          hits.length &&
          [
            'ctrl+s',
            'ctrl+o',
            'ctrl+n',
            'ctrl+z',
            'ctrl+shift+z',
            'ctrl+y',
            'ctrl+g',
            'ctrl+d',
            'delete',
            'escape',
          ].includes(key)
        ) {
          notify('快捷键已由编辑器占用 ' + key);
          return;
        }
        if (hits.length > 1) {
          notify('快捷键冲突 ' + hits.map((v) => v.ext.id).join(' / '));
          return;
        }
        if (hits.length) {
          fn = () => runEntry(hits[0]);
        }
      }
      if (fn) {
        event.preventDefault();
        event.stopImmediatePropagation();
        void safe(fn);
      }
    },
    true,
  );
  let trackVersion = 0;
  function tracks() {
    const root = $('#timeline-lanes');
    const version = ++trackVersion;
    if (!root) {
      return;
    }
    root.querySelectorAll('[data-kext-track]').forEach((v) => v.remove());
    const snapshot = state();
    const p = snapshot.projects.find((v) => v.id === snapshot.activeProjectId);
    if (!p) {
      return;
    }
    const duration = p.steps.reduce((sum, v) => sum + v.duration, 0);
    for (const v of reg.entries('timeline')) {
      const row = el('div', 'step-lane');
      const label = el('div', 'step-label');
      const track = el('div', 'step-track');
      label.append(el('b', '', 'EXT'), el('span', '', title(v)));
      row.dataset.kextTrack = keyOf(v.ext.id, v.item.id!);
      row.append(label, track);
      root.append(row);
      void safe(async () => {
        const markers = await reg.run(v.ext, v.item.command!, { duration }, { project: p, readonly: true });
        if (version !== trackVersion || !row.isConnected || !Array.isArray(markers) || duration <= 0) {
          return;
        }
        for (const marker of markers) {
          const t = Number(marker.time);
          if (!Number.isFinite(t) || t < 0 || t > duration) {
            continue;
          }
          const b = button(
            String(marker.label || '◆'),
            async () => {
              await engine.execute('kap_playback_set', {
                projectId: p.id,
                changes: { time: t, playing: false },
              });
              void reg.emit('onDidClickTimelineMarker', {
                provider: v.ext.id,
                track: v.item.id,
                time: t,
                label: String(marker.label ?? ''),
              });
            },
            'kext-marker',
          );
          b.style.left = (100 * t) / duration + '%';
          b.title = t + ' s';
          track.append(b);
        }
      });
    }
  }
  let contextKey = '';
  function updateContext() {
    const next = JSON.stringify({ ...context(), 'editor.busy': false });
    if (contextKey !== next) {
      contextKey = next;
      if (reg.installed.size) {
        refresh();
      }
    }
  }
  function changed(s: WorkspaceState) {
    observations?.update();
    const key = JSON.stringify([s.activeProjectId, ...s.projects.map((p) => p.id)]);
    if (key !== workspaceKey) {
      workspaceKey = key;
      void reg.emit('onDidChangeWorkspace', {
        activeProjectId: s.activeProjectId,
        projectIds: s.projects.map((p) => p.id),
      });
    }
    const p = s.projects.find((v) => v.id === s.activeProjectId);
    if (lastProject !== p?.id) {
      for (const item of drawings.values()) {
        item.layer.remove();
      }
      drawings.clear();
      active = undefined;
      lastProject = p?.id || '';
      lastRevision = -1;
      void reg.emit('onDidSwitchProject', { id: lastProject });
    }
    if (p && lastRevision !== p.revision && reg.installed.size && (p.projections?.length || lastLinks)) {
      const links =
        p.projections?.map((l) => ({
          id: l.id,
          state: projectionStatus(p, l),
          partA: l.partA,
          partB: l.partB,
          jointIds: l.jointIds,
        })) ?? [];
      const signature = links.length ? JSON.stringify(links) : '';
      if (lastLinks !== signature) {
        lastLinks = signature;
        void reg.emit('onDidChangeProjectionLinks', { projectId: p.id, revision: p.revision, links });
      }
    }
    if (p && lastRevision !== p.revision) {
      lastRevision = p.revision;
      tracks();
      void reg.emit('onDidChangeProject', { id: lastProject, revision: lastRevision });
    }
    updateContext();
    if (
      reg.entries('views').some((v) => v.item.location === 'tab') &&
      !document.querySelector('.document-tabs [data-extension-mount]')
    ) {
      refresh();
    }
    redraw();
  }
  function transient(s: TransientChange) {
    observations?.update();
    if (s.command === 'kap_playback_set') {
      if (reg.observes('onDidChangeTime')) {
        reg.sample('onDidChangeTime', { ...assemblyContext(state(), opts.playback()), ...opts.playback() });
      }
    } else {
      if (s.command === 'kap_selection_set') {
        void reg.emit('onDidChangeSelection', { partIds: s.selection });
      } else {
        reg.sample('onDidChangeView', { ...s.view });
      }
      updateContext();
    }
    redraw();
  }
  async function start() {
    await reg.init(engine, {
      templateSettings: view,
      camera: () => viewport.getCamera(),
      project: () => {
        const s = state();
        return s.projects.find((p) => p.id === s.activeProjectId);
      },
      workbench: () => ({
        document,
        viewport: viewport.extensionView(),
        die: document.querySelector('.flat-svg'),
        timeline: document.querySelector('.timeline'),
      }),
      context: () => {
        const s = state();
        const p = s.projects.find((x) => x.id === s.activeProjectId);
        return {
          timestamp: Date.now(),
          projectId: p?.id,
          revision: p?.revision,
          selection: engine.selectionIds,
          view: { ...s.view },
          die: opts.flat.snapshot(),
          assembly: assemblyContext(s, opts.playback()),
          ...opts.getContext(),
        };
      },
      refresh,
      confirm: async (message) => window.confirm(message),
      progress: (message, ratio) => {
        const status = $('#action-status');
        if (status) {
          status.textContent =
            message + (typeof ratio === 'number' ? '  ' + Math.round(ratio * 100) + '%' : '');
        }
      },
      apply: (e, a) => {
        switch (a.kind) {
          case 'projectionOpen':
            opts.projection(a.payload);
            break;
          case 'message':
            notify(a.payload);
            break;
          case 'view':
            void safe(() => view(e, a.payload));
            break;
          case 'post':
            channels.get(keyOf(e.id, a.payload.id))?.postMessage(a.payload.value);
            break;
          case 'draw':
            draw(e, a.payload);
            break;
          case 'clear':
            clear(e.id);
            break;
          case 'status': {
            const status = document.querySelector<HTMLElement>(
              '[data-ext-status="' + CSS.escape(keyOf(e.id, a.payload.id)) + '"]',
            );
            if (status) {
              status.textContent = String(a.payload.text);
            }
            break;
          }
        }
      },
    });
    engine.beforeCommit = (draft, commands) =>
      reg.observes('onWillCommit')
        ? reg.emit('onWillCommit', { projectId: draft.id, revision: draft.revision, commands }, draft)
        : undefined;
    engine.onCommitted = (before, after, operation, label) => {
      try {
        committed(reg, before, after, operation, label);
      } catch (e) {
        console.warn('Extension change event', e);
      }
    };
    observations = installEditorEvents(reg, viewport, opts.flat, state);
    changed(state());
    engine.subscribe(changed, { transient: false });
    engine.subscribeTransient(transient);
  }
  return { start, invoke, redraw, refresh };
}
