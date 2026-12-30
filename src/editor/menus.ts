import './menus.css';

export interface MenuCommand {
  disabled?: boolean;
  label: string;
  action?: string;
  shortcut?: string;
  children?: MenuItem[];
}
export type MenuItem = MenuCommand | 'separator';
export interface MenuDefinition {
  id: string;
  label: string;
  items: MenuItem[];
}
export interface MenuController {
  closeAll(): void;
  dispose(): void;
}
const command = (action: string, label: string, shortcut = ''): MenuCommand => ({ action, label, shortcut });
const exportItems: MenuItem[] = [
  command('save-json', '工程 JSON…'),
  'separator',
  command('export-sheet', '导出单板刀线…'),
  command('export-svg', '刀线 SVG…'),
  command('export-bom', '物料清单 CSV…'),
  command('export-glb', '三维模型 GLB…'),
  command('export-png', '图片 PNG / JPEG / WebP…'),
  command('export-video', '装配视频 MP4…'),
  'separator',
  command('tutorial', '装配教程…'),
  command('production-export', '整套生产包…'),
];
const definitions: MenuDefinition[] = [
  {
    id: 'file',
    label: '文件',
    items: [
      command('new', '新建工程…', 'Ctrl+N'),
      command('open', '打开工程…', 'Ctrl+O'),
      {
        label: '导入',
        children: [
          command('import-svg', 'SVG 轮廓…'),
          command('import-image', '印刷图片…'),
          command('open', '工程包 / JSON…'),
        ],
      },
      'separator',
      command('save', '保存工程包', 'Ctrl+S'),
      command('save-as', '另存为工程包…'),
      { label: '导出', children: exportItems },
      'separator',
      {
        label: '样例',
        children: [
          command('validated-example', '插接小屋'),
          command('projection-example', '五舌插接 · 投影开孔'),
          command('example', '废墟街角（结构参考）'),
          'separator',
          command('gear-demo', '6:1 齿轮滑块'),
          command('g2-demo-internal', '内齿传动'),
          command('g2-demo-rack', '齿条传动'),
          command('g2-demo-planetary', '行星传动'),
          command('g2-demo-fourbar', '四杆机构'),
          command('g2-demo-cam', '凸轮从动机构'),
        ],
      },
      command('app-paths', '应用配置…', 'Ctrl+,'),
      'separator',
      command('close-project', '关闭当前工程'),
    ],
  },
  {
    id: 'edit',
    label: '编辑',
    items: [
      command('undo', '撤销', 'Ctrl+Z'),
      command('redo', '重做', 'Ctrl+Shift+Z'),
      'separator',
      command('duplicate', '复制零件', 'Ctrl+D'),
      command('delete', '删除零件', 'Delete'),
      'separator',
      command('select-all', '选择全部', 'Ctrl+A'),
      command('clear-selection', '清除选择', 'Esc'),
      'separator',
      command('folder-create', '新建文件夹…', 'Ctrl+Shift+N'),
      command('folder-group', '将所选零件编组…', 'Ctrl+G'),
    ],
  },
  {
    id: 'parts',
    label: '零件',
    items: [
      {
        label: '新建零件',
        children: [
          command('add-rectangle', '矩形卡纸…'),
          command('add-circle', '圆形卡纸…'),
          command('draw-polygon', '绘制多边形'),
        ],
      },
      command('add-hole', '添加孔洞…'),
      command('projection', '插舌与开槽…'),
    ],
  },
  {
    id: 'modules',
    label: '模块',
    items: [
      command('add-module', '新建模块…'),
      command('module-from-selection', '从选择创建模块…'),
      'separator',
      command('duplicate-module', '复制模块'),
    ],
  },
  {
    id: 'mechanics',
    label: '机构',
    items: [
      command('mechanics-panel', '齿轮与全板件机构'),
      {
        label: '新建机构构件',
        children: [command('new-gear', '参数齿轮…'), command('new-board-mechanism', '轴、孔座、曲柄与滑轨…')],
      },
      command('g2-mechanics-panel', '齿条、行星与连杆'),
      {
        label: '扩展构件与连接',
        children: [
          command('new-g2-internal_gear', '内齿圈…'),
          command('new-g2-rack', '齿条…'),
          command('new-g2-cam', '凸轮…'),
          'separator',
          command('new-g2-internal_mesh', '内齿啮合…'),
          command('new-g2-rack_mesh', '齿条啮合…'),
          command('new-g2-fixed_gear_binding', '固定齿轮绑定…'),
          command('new-g2-planetary', '行星轮架…'),
          command('new-g2-cam_follower', '凸轮从动件…'),
          command('new-g2-four_bar', '四杆机构…'),
        ],
      },
    ],
  },
  {
    id: 'resources',
    label: '资源',
    items: [
      command('import-svg', '导入 SVG 轮廓…'),
      command('import-image', '导入印刷图片…'),
      'separator',
      command('add-material', '新建材质…'),
    ],
  },
  {
    id: 'view',
    label: '视图',
    items: [
      command('view-3d', '三维装配'),
      command('view-2d', '二维刀模'),
      command('view-split', '二维 / 三维并排'),
      'separator',
      {
        label: '坐标模式',
        children: [command('space-world', '世界坐标'), command('space-local', '局部坐标')],
      },
      command('show-transform', '显示 / 隐藏变换控件'),
      'separator',
      command('fit', '聚焦所选', 'F'),
      command('camera-save', '保存当前镜头…'),
      command('toggle-timeline', '显示 / 隐藏时间轴'),
    ],
  },
  {
    id: 'production',
    label: '生产',
    items: [
      command('stock-manage', '板材管理'),
      command('production-panel', '工艺与板材参数'),
      command('pack', '自动拼板'),
      {
        label: '检查',
        children: [
          command('preflight', '生产前完整检查'),
          'separator',
          command('validate', '工程数据检查'),
          command('assembly-check', '结构与装配检查'),
          command('physics-check', '物理稳定性检查'),
          'separator',
          command('mechanism-check', '机构构造与连接检查'),
          command('mechanism-cycle-check', '机构完整周期与有限行程检查'),
          command('mechanism-load-check', '机构受载与稳定性检查（实验）…'),
        ],
      },
      'separator',
      command('production-export', '导出整套生产包…'),
      command('calibration', '导出试插校准条…'),
    ],
  },
  { id: 'export', label: '导出', items: exportItems },
  {
    id: 'extensions',
    label: '扩展',
    items: [
      command('ext-center', '扩展中心…', 'Ctrl+Shift+X'),
      command('ext-palette', '命令面板…', 'Ctrl+Shift+P'),
      command('ext-install', '从文件安装…'),
      command('ext-import', '通过扩展导入…'),
      command('ext-safe', '安全模式…'),
    ],
  },
  {
    id: 'help',
    label: '帮助',
    items: [
      command('help', '操作说明'),
      command('local-tools', '本地工具连接与配置…'),
      command('diagnostic-logs', '诊断日志…'),
    ],
  },
];
const installed = new WeakMap<HTMLElement, MenuController>();
let instanceCounter = 0;

/** Only installs the menu UI. Leaf clicks keep their real data-action bubbling
 * to the editor's existing document handler; no domain operation is duplicated.
 */
export function installMenus(nav: HTMLElement, extend?: (items: MenuDefinition[]) => void): MenuController {
  installed.get(nav)?.dispose();
  nav.querySelectorAll(':scope > .menu-entry').forEach((entry) => entry.remove());
  const instance = ++instanceCounter;
  const controller = new AbortController();
  const signal = controller.signal;
  const root = document.createElement('div');
  root.className = 'kap-menubar-items';
  root.setAttribute('role', 'menubar');
  root.setAttribute('aria-label', '主菜单');
  const anchor = nav.querySelector(
    ':scope > .window-drag, :scope > #menu-project, :scope > .native-controls',
  );
  nav.insertBefore(root, anchor);
  nav.dataset.menuController = 'hierarchical';
  const panels = new Map<HTMLButtonElement, HTMLDivElement>();
  const owners = new Map<HTMLDivElement, HTMLButtonElement>();
  const topButtons: HTMLButtonElement[] = [];
  let activeTop: HTMLButtonElement | null = null;
  let hoverOpened: HTMLButtonElement | null = null;
  let disposed = false;

  function makePanel(items: MenuItem[], owner: HTMLButtonElement, depth: number): HTMLDivElement {
    const panel = document.createElement('div');
    panel.className = 'kap-menu-panel';
    panel.hidden = true;
    panel.setAttribute('role', 'menu');
    panel.id = `kap-menu-${instance}-${panels.size}`;
    panel.dataset.depth = String(depth);
    owner.setAttribute('aria-controls', panel.id);
    owner.setAttribute('aria-haspopup', 'menu');
    owner.setAttribute('aria-expanded', 'false');
    panels.set(owner, panel);
    owners.set(panel, owner);
    for (const item of items) {
      if (item === 'separator') {
        const divider = document.createElement('div');
        divider.className = 'kap-menu-separator';
        divider.setAttribute('role', 'separator');
        panel.append(divider);
        continue;
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'kap-menu-item';
      button.tabIndex = -1;
      button.setAttribute('role', 'menuitem');
      const label = document.createElement('span');
      label.className = 'kap-menu-label';
      label.textContent = item.label;
      button.append(label);
      button.disabled = !!item.disabled;
      if (item.action) {
        button.dataset.action = item.action;
      }
      if (item.shortcut) {
        const shortcut = document.createElement('kbd');
        shortcut.textContent = item.shortcut;
        button.append(shortcut);
      }
      if (item.children) {
        const branch = document.createElement('div');
        branch.className = 'kap-menu-branch';
        branch.setAttribute('role', 'none');
        button.dataset.submenu = item.label;
        const arrow = document.createElement('span');
        arrow.className = 'kap-menu-arrow';
        arrow.textContent = '›';
        arrow.setAttribute('aria-hidden', 'true');
        button.append(arrow);
        branch.append(button, makePanel(item.children, button, depth + 1));
        panel.append(branch);
      } else {
        panel.append(button);
      }
    }
    return panel;
  }
  const view = structuredClone(definitions);
  extend?.(view);
  for (const definition of view) {
    const entry = document.createElement('div');
    entry.className = 'kap-menu-entry';
    entry.setAttribute('role', 'none');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'kap-menu-trigger';
    button.dataset.kapMenu = definition.id;
    button.textContent = definition.label;
    button.setAttribute('role', 'menuitem');
    button.tabIndex = topButtons.length ? -1 : 0;
    topButtons.push(button);
    entry.append(button, makePanel(definition.items, button, 0));
    root.append(entry);
    button.addEventListener(
      'pointerenter',
      () => {
        if (activeTop && activeTop !== button) {
          openTop(button);
          hoverOpened = button;
        }
      },
      { signal },
    );
  }
  function resetBranch(owner: HTMLButtonElement) {
    const panel = panels.get(owner)!;
    panel
      .querySelectorAll<HTMLButtonElement>('[aria-expanded="true"]')
      .forEach((child) => resetBranch(child));
    panel.hidden = true;
    owner.setAttribute('aria-expanded', 'false');
    owner.parentElement?.classList.remove('is-open');
    const arrow = owner.querySelector('.kap-menu-arrow');
    if (arrow) {
      arrow.textContent = '›';
    }
  }
  function closeAll(restoreFocus = false) {
    const previous = activeTop;
    for (const top of topButtons) {
      resetBranch(top);
    }
    activeTop = null;
    hoverOpened = null;
    root.classList.remove('has-open-menu');
    if (restoreFocus) {
      previous?.focus({ preventScroll: true });
    }
  }
  function rove(button: HTMLButtonElement) {
    topButtons.forEach((top) => {
      top.tabIndex = top === button ? 0 : -1;
    });
  }
  function position(panel: HTMLDivElement, button: HTMLButtonElement, submenu: boolean) {
    panel.hidden = false;
    panel.style.visibility = 'hidden';
    panel.style.left = '0px';
    panel.style.top = '0px';
    panel.style.maxHeight = `${Math.max(60, innerHeight - 12)}px`;
    const rect = button.getBoundingClientRect();
    const measured = panel.getBoundingClientRect();
    const margin = 6;
    let left = submenu ? rect.right + 2 : rect.left;
    let top = submenu ? rect.top - 5 : rect.bottom + 1;
    let reverse = false;
    if (left + measured.width > innerWidth - margin) {
      left = submenu ? rect.left - measured.width - 2 : rect.right - measured.width;
      reverse = submenu;
    }
    // If neither horizontal side fits (very narrow windows), keep the opening
    // row uncovered. Covering it makes a hover accidentally land on a command.
    if (submenu && left < margin) {
      left = margin;
      top = rect.bottom + 1;
    }
    if (top + measured.height > innerHeight - margin) {
      top = submenu ? innerHeight - measured.height - margin : rect.top - measured.height - 1;
    }
    left = Math.max(margin, Math.min(left, innerWidth - measured.width - margin));
    top = Math.max(margin, Math.min(top, innerHeight - measured.height - margin));
    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(top)}px`;
    panel.style.visibility = '';
    panel.dataset.side = reverse ? 'left' : 'right';
    const arrow = button.querySelector('.kap-menu-arrow');
    if (arrow) {
      arrow.textContent = reverse ? '‹' : '›';
    }
  }
  function openTop(button: HTMLButtonElement, focusItems: 'first' | 'last' | false = false) {
    const hadMenuFocus = root.contains(document.activeElement);
    for (const top of topButtons) {
      if (top !== button) {
        resetBranch(top);
      }
    }
    activeTop = button;
    rove(button);
    button.setAttribute('aria-expanded', 'true');
    button.parentElement?.classList.add('is-open');
    root.classList.add('has-open-menu');
    const panel = panels.get(button)!;
    position(panel, button, false);
    if (focusItems) {
      focusItem(panel, focusItems === 'first' ? 0 : -1);
    } else if (hadMenuFocus) {
      button.focus({ preventScroll: true });
    }
  }
  function directItems(panel: HTMLDivElement): HTMLButtonElement[] {
    return [
      ...panel.querySelectorAll<HTMLButtonElement>(
        ':scope > .kap-menu-item, :scope > .kap-menu-branch > .kap-menu-item',
      ),
    ].filter((button) => !button.disabled && !button.hidden);
  }
  function closeSiblingBranches(button: HTMLButtonElement) {
    const panel = button.closest<HTMLDivElement>('.kap-menu-panel');
    if (panel) {
      for (const sibling of directItems(panel)) {
        if (sibling !== button && panels.has(sibling)) {
          resetBranch(sibling);
        }
      }
    }
  }
  function openBranch(button: HTMLButtonElement, focus = false) {
    closeSiblingBranches(button);
    const panel = panels.get(button);
    if (!panel) {
      return;
    }
    button.setAttribute('aria-expanded', 'true');
    button.parentElement?.classList.add('is-open');
    position(panel, button, true);
    if (focus) {
      focusItem(panel, 0);
    }
  }
  function focusItem(panel: HTMLDivElement, index: number) {
    const items = directItems(panel);
    if (!items.length) {
      return;
    }
    const button = items[(index + items.length) % items.length];
    closeSiblingBranches(button);
    button.focus({ preventScroll: true });
    button.scrollIntoView({ block: 'nearest' });
  }
  function switchTop(delta: number, focusItems = false) {
    const focused = document.activeElement as HTMLButtonElement;
    const current = activeTop || (topButtons.includes(focused) ? focused : topButtons[0]);
    const next = topButtons[(topButtons.indexOf(current) + delta + topButtons.length) % topButtons.length];
    rove(next);
    next.focus({ preventScroll: true });
    if (activeTop || focusItems) {
      openTop(next, focusItems ? 'first' : false);
    }
  }
  root.addEventListener(
    'click',
    (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>('button');
      if (!button || !root.contains(button) || button.disabled) {
        return;
      }
      if (button.dataset.kapMenu) {
        event.preventDefault();
        event.stopPropagation();
        if (activeTop === button && hoverOpened !== button) {
          closeAll();
        } else {
          openTop(button);
        }
        hoverOpened = null;
      } else if (panels.has(button)) {
        event.preventDefault();
        event.stopPropagation();
        openBranch(button);
      } else if (button.dataset.action) {
        closeAll();
      } // Let the editor's document click handler perform the actual command.
    },
    { signal },
  );
  root.addEventListener(
    'pointerover',
    (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>('.kap-menu-item');
      if (!button || !root.contains(button) || button.disabled) {
        return;
      }
      closeSiblingBranches(button);
      if (panels.has(button)) {
        openBranch(button);
      }
    },
    { signal },
  );
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!root.contains(event.target as Node)) {
        closeAll();
      }
    },
    { signal, capture: true },
  );
  document.addEventListener(
    'focusin',
    (event) => {
      if (activeTop && !root.contains(event.target as Node)) {
        closeAll();
      }
    },
    { signal },
  );
  document.addEventListener(
    'keydown',
    (event) => {
      const focused = document.activeElement as HTMLButtonElement;
      if (!activeTop && !root.contains(focused)) {
        return;
      }
      if (event.key === 'Tab') {
        closeAll(true);
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) {
        if (activeTop) {
          closeAll();
        }
        return;
      }
      const keys = ['Escape', 'ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Home', 'End', 'Enter', ' '];
      if (!keys.includes(event.key)) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      const isTop = topButtons.includes(focused);
      const panel = focused.closest<HTMLDivElement>('.kap-menu-panel');
      if (event.key === 'Escape') {
        closeAll(true);
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        if (isTop) {
          openTop(focused, 'first');
        } else if (panels.has(focused)) {
          openBranch(focused, true);
        } else if (focused.dataset.action) {
          focused.click();
        }
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        if (isTop) {
          openTop(focused, delta === 1 ? 'first' : 'last');
        } else if (panel) {
          focusItem(panel, directItems(panel).indexOf(focused) + delta);
        }
        return;
      }
      if (event.key === 'ArrowRight') {
        if (!isTop && panels.has(focused)) {
          openBranch(focused, true);
        } else {
          switchTop(1, !isTop);
        }
        return;
      }
      if (event.key === 'ArrowLeft') {
        const owner = panel && owners.get(panel);
        if (owner && !topButtons.includes(owner)) {
          resetBranch(owner);
          owner.focus({ preventScroll: true });
        } else {
          switchTop(-1, !isTop);
        }
        return;
      }
      if (event.key === 'Home' || event.key === 'End') {
        if (panel) {
          focusItem(panel, event.key === 'Home' ? 0 : -1);
        } else {
          const button = event.key === 'Home' ? topButtons[0] : topButtons.at(-1)!;
          rove(button);
          button.focus();
          if (activeTop) {
            openTop(button);
          }
        }
      }
    },
    { signal, capture: true },
  );
  window.addEventListener('blur', () => closeAll(), { signal });
  window.addEventListener('resize', () => closeAll(), { signal });
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) {
        closeAll();
      }
    },
    { signal },
  );
  const api: MenuController = {
    closeAll: () => closeAll(),
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      closeAll();
      controller.abort();
      root.remove();
      delete nav.dataset.menuController;
      installed.delete(nav);
    },
  };
  installed.set(nav, api);
  return api;
}
