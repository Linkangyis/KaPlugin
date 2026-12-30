import { folderIndex } from '../core/folders';
import { panelElement } from './native-panels';
import type { Project, WorkspaceState } from '../core/types';
import type { EditorViewport } from '../render/viewport';
import type { FlatEditor } from './flat-editor';
import type { createFolderTree } from './folder-tree';
import { installContextMenu, type MenuPoint, type Shortcut, type ShortcutMenu } from './context-menu';

interface Options {
  focusShortcut?: () => string;
  state: () => WorkspaceState;
  project: () => Project | null;
  busy: () => boolean;
  draft: () => HTMLFormElement | null;
  tab: () => string;
  right: () => string;
  setTab: (tab: string) => void;
  showParts: () => void;
  closeMenus: () => void;
  run: (name: string, args: Record<string, any>) => Promise<any>;
  action: (name: string, id?: string) => Promise<void>;
  closeProject: (id: string) => Promise<void>;
  save: (id: string, saveAs: boolean) => Promise<boolean>;
  ask: (title: string, html: string) => Promise<Record<string, any> | null>;
  field: (label: string, name: string, value: unknown, type: string, extra?: string) => string;
  select: (label: string, name: string, value: unknown, items: [string, string][]) => string;
  error: (e: unknown) => void;
  tree: ReturnType<typeof createFolderTree>;
  flat: FlatEditor;
  viewport: EditorViewport;
}
type MoveTarget = { partIds: string[] } | { folderId: string };
const item = (label: string, action: () => unknown, disabled = false, shortcut?: string): Shortcut => ({
  label,
  action,
  disabled,
  shortcut,
});
const button = (label: string, el: HTMLButtonElement | null, disabled = false) =>
  item(label, () => el?.click(), disabled || !el || el.disabled);
const menu = (title: string, ...items: (Shortcut | null)[]): ShortcutMenu => ({ title, items });

export function installEditorShortcuts(o: Options) {
  const { action, run, ask, tree, flat, viewport } = o;
  const selectParts = (partIds: string[]) => run('kap_selection_set', { partIds });
  const focus = async (partIds: string[]) => {
    await selectParts(partIds);
    if (o.state().view.mode === '2d') {
      await action('view-3d');
    }
    viewport.fit(partIds);
  };
  const check = (p: Project) => {
    if (o.project()?.id !== p.id || o.project()?.revision !== p.revision) {
      throw new Error('工程已改变，请重新选择');
    }
  };
  const write = (p: Project, name: string, args: Record<string, unknown>) => {
    check(p);
    return run('kap_' + name, { ...args, projectId: p.id, expectedRevision: p.revision });
  };
  async function textPrompt(title: string, value: string) {
    const result = ask(title, o.field('名称', 'name', value, 'text', 'required maxlength="256"'));
    const input = (
      document.getElementById('dialog-fields') ?? panelElement('dialog-fields')
    )?.querySelector<HTMLInputElement>('input[name=name]');
    input?.focus();
    input?.select();
    const name = (await result)?.name?.trim();
    if (name === '') {
      throw new Error('名称不能为空');
    }
    return name as string | undefined;
  }
  async function rename(
    p: Project,
    kind: 'folder' | 'module' | 'part' | 'step' | 'material' | 'project' | 'camera',
    id: string,
    name: string,
  ) {
    const next = await textPrompt('重命名', name);
    if (!next || next === name) {
      return;
    }
    if (kind === 'folder') {
      await write(p, 'folder_update', { folderId: id, name: next });
    } else {
      await write(p, kind + '_update', {
        ...(kind === 'project' ? {} : { [kind + 'Id']: id }),
        changes: { name: next },
      });
    }
  }
  function reveal(parentId: string | null, selector?: string) {
    const p = o.project();
    if (!p) {
      return;
    }
    tree.expand(p, parentId);
    o.showParts();
    if (selector) {
      document.querySelector<HTMLElement>(selector)?.scrollIntoView({ block: 'nearest' });
    }
  }
  async function create(parentId: string | null = null, ids: string[] = []) {
    const p = o.project();
    if (!p || o.busy()) {
      return;
    }
    const name = await textPrompt(
      ids.length ? '将所选零件编组' : parentId ? '新建子文件夹' : '新建文件夹',
      '新建文件夹',
    );
    if (!name) {
      return;
    }
    const folder = await write(p, 'folder_create', { name, parentId, partIds: ids });
    reveal(parentId, '[data-folder="' + CSS.escape(folder.id) + '"]');
  }
  function group(ids: string[]) {
    const p = o.project();
    if (!p || !ids.length) {
      return;
    }
    const { owner } = folderIndex(p);
    const parents = new Set(ids.map((id) => owner.get(id) ?? null));
    return create(parents.size === 1 ? (owner.get(ids[0]) ?? null) : null, ids);
  }
  async function move(p: Project, target: MoveTarget, parentId?: string | null) {
    const index = folderIndex(p);
    if (parentId === undefined) {
      const omit = new Set('folderId' in target ? index.descendants(target.folderId).map((f) => f.id) : []);
      const choices: [string, string][] = [['', '根目录']];
      const stack = (index.children.get(null) ?? [])
        .map((folder) => ({ folder, path: folder.name }))
        .reverse();
      while (stack.length) {
        const { folder, path } = stack.pop()!;
        if (omit.has(folder.id)) {
          continue;
        }
        choices.push([folder.id, path]);
        for (const child of [...(index.children.get(folder.id) ?? [])].reverse()) {
          stack.push({ folder: child, path: path + ' / ' + child.name });
        }
      }
      const result = await ask('移动到文件夹', o.select('目标位置', 'parentId', '', choices));
      if (!result) {
        return;
      }
      parentId = result.parentId || null;
    }
    await write(p, 'folder_move', { ...target, parentId });
    reveal(
      parentId ?? null,
      'folderId' in target
        ? '[data-folder="' + CSS.escape(target.folderId) + '"]'
        : '[data-part="' + CSS.escape(target.partIds[0]) + '"]',
    );
  }
  const toggleTimeline = () => {
    document.querySelector('.editor-app')!.classList.toggle('hide-timeline');
    viewport.resize();
  };
  const timeline = () =>
    item(
      document.querySelector('.editor-app.hide-timeline') ? '显示时间轴面板' : '隐藏时间轴面板',
      toggleTimeline,
    );
  const show = (point: MenuPoint): ShortcutMenu | undefined => {
    o.closeMenus();
    const { target } = point;
    const p = o.project();
    const s = o.state();
    const ids = s.selection;
    const view = s.view;
    const at = (selector: string) => target.closest<HTMLElement>(selector);
    const byButton = (selector: string) => target.ownerDocument.querySelector<HTMLButtonElement>(selector);
    const cmd = (label: string, name: string, disabled = false, shortcut?: string, id?: string) =>
      item(label, () => action(name, id), disabled, shortcut);
    const viewItem = (label: string, changes: Partial<typeof view>, disabled = false) =>
      item(label, () => run('kap_view_set', { changes }), disabled);
    const clear = item('清除选择', () => selectParts([]), !ids.length, 'Esc');
    const selectAll = cmd('选择全部零件', 'select-all', !p?.parts.length, 'Ctrl+A');
    const file = () => [cmd('新建工程…', 'new', false, 'Ctrl+N'), cmd('打开工程…', 'open', false, 'Ctrl+O')];
    if (o.busy()) {
      return;
    }
    if (at('.pj-dialog')) {
      const tool = at('.pj-dialog')!;
      const quick = (id: string) => tool.querySelector<HTMLButtonElement>('[data-do="' + id + '"]');
      return menu(
        '插舌与开槽',
        ...(quick('source')?.hidden
          ? []
          : [button('切换至插舌板', quick('source')), button('切换至承接板', quick('target'))]),
        button('三维复位', quick('fit')),
        button('二维复位', quick('reset2')),
        null,
        ...[...tool.querySelectorAll<HTMLButtonElement>('[data-projection-context]')].map((el) =>
          item(el.textContent || '扩展', () => el.click(), el.disabled),
        ),
      );
    }
    if (at('#output-body')) {
      const focusTarget = at('[data-mg-focus]') ?? at('[data-mg-row]')?.querySelector('[data-mg-focus]');
      if (at('.mg-diagram-scroll,.mg-tree,.mg-readouts') || focusTarget) {
        return menu(
          '传动关系图',
          item(
            '定位关联板件',
            () => focusTarget?.dispatchEvent(new MouseEvent('click', { bubbles: true })),
            !focusTarget,
          ),
          button('定位全部', byButton('#output-body [data-mg-action=focus-all]')),
          button('关闭关系图', byButton('#output-close')),
        );
      }
      const issue = at('tr,.diagnostic,.preflight-mechanism,.physics-section-title,.mechanics-report');
      const controls = issue?.querySelectorAll<HTMLButtonElement>(
        '[data-mechanism-focus],[data-action=preflight-focus],[data-action=physics-focus]',
      );
      const details = at('details') as HTMLDetailsElement | null;
      return menu(
        '查看结果',
        ...[...(controls ?? [])].slice(0, 1).map((el) => button(el.textContent?.trim() || '定位零件', el)),
        ...(details
          ? [
              item(details.open ? '收起详情' : '展开详情', () => {
                details.open = !details.open;
              }),
            ]
          : []),
        button('关闭窗口', byButton('#output-close')),
      );
    }
    if (at('.document-bar')) {
      const tab = at('.document-tab')?.querySelector<HTMLElement>('[data-project]')?.dataset.project;
      const doc = s.projects.find((x) => x.id === tab);
      if (!doc) {
        return menu('工程快捷操作', ...file(), null, cmd('保存工程包', 'save', !p, 'Ctrl+S'));
      }
      const current = p?.id === doc.id;
      const draft = !!o.draft();
      return menu(
        doc.name,
        item('切换到此工程', () => run('kap_project_activate', { projectId: doc.id }), current || draft),
        item(
          '保存工程包',
          () => (current ? action('save') : o.save(doc.id, false)),
          false,
          current ? 'Ctrl+S' : '',
        ),
        item(
          '另存为…',
          () => (current ? action('save-as') : o.save(doc.id, true)),
          false,
          current ? 'Ctrl+Shift+S' : '',
        ),
        item('重命名工程…', () => rename(doc, 'project', doc.id, doc.name), !current || draft),
        null,
        item('关闭此工程', () => o.closeProject(doc.id), false, current ? 'Ctrl+W' : ''),
        ...file(),
      );
    }
    if (!p) {
      return menu('工程快捷操作', ...file());
    }
    const draft = o.draft();
    if (draft && !at('.right-panel')) {
      return menu(
        '有未应用的参数',
        item('应用当前参数', () => draft.requestSubmit()),
        item('返回编辑', () => draft.querySelector<HTMLElement>('input,select,textarea')?.focus()),
      );
    }
    const index = folderIndex(p);
    const folderId = at('[data-folder]')?.dataset.folder;
    const folder = folderId && index.byId.get(folderId);
    const partMap = new Map(p.parts.map((part) => [part.id, part]));
    const anyLocked = (partIds: string[]) => partIds.some((id) => partMap.get(id)?.locked);
    const moveItem = (subject: MoveTarget, disabled = false) =>
      item('移动到文件夹…', () => move(p, subject), disabled || !p.folders?.length);
    const groupItem = (partIds: string[]) =>
      item('将所选零件编组…', () => group(partIds), !partIds.length || anyLocked(partIds), 'Ctrl+G');
    const newFolder = item('新建文件夹…', () => create(), false, 'Ctrl+Shift+N');
    const newParts = [
      cmd('新建矩形卡纸…', 'add-rectangle'),
      cmd('新建圆形卡纸…', 'add-circle'),
      cmd('绘制多边形', 'draw-polygon'),
    ];
    const fold = [
      item('全部展开', () => tree.foldAll(false), !p.folders?.length),
      item('全部折叠', () => tree.foldAll(true), !p.folders?.length),
    ];
    if (folder) {
      const members = index.descendants(folder.id).flatMap((f) => f.partIds);
      const locked = anyLocked(members);
      const has = !!members.length;
      const allVisible = members.every((id) => partMap.get(id)?.visible);
      const allLocked = members.every((id) => partMap.get(id)?.locked);
      const currentParent = folder.parentId ? index.requireFolder(folder.parentId).parentId : null;
      const act = (changes: Record<string, boolean>) =>
        write(p, 'folder_set_state', { folderId: folder.id, ...changes });
      return menu(
        folder.name + ' · ' + members.length + ' 片',
        item('新建子文件夹…', () => create(folder.id)),
        item('重命名文件夹…', () => rename(p, 'folder', folder.id, folder.name)),
        item(
          '移入所选零件',
          () => move(p, { partIds: ids }, folder.id),
          !ids.length || anyLocked(ids) || ids.every((id) => index.owner.get(id) === folder.id),
        ),
        moveItem({ folderId: folder.id }, locked),
        item('移到上一级', () => move(p, { folderId: folder.id }, currentParent), !folder.parentId || locked),
        null,
        item('选择组内零件', () => selectParts(members), !has),
        item('聚焦整组', () => focus(members), !has),
        item(
          has && allVisible ? '隐藏整组' : '显示整组',
          () => act({ visible: !allVisible }),
          !has || locked,
        ),
        item(has && allLocked ? '解锁整组' : '锁定整组', () => act({ locked: !allLocked }), !has),
        null,
        ...fold,
        null,
        item(
          '解散文件夹并保留内容',
          () => write(p, 'folder_delete', { folderId: folder.id }),
          anyLocked(folder.partIds),
        ),
      );
    }
    const location =
      at('[data-part]')?.dataset.part ??
      at('[data-viewport-part]')?.dataset.viewportPart ??
      (at('#viewport canvas') ? viewport.partAt(point) : undefined);
    const part = location && partMap.get(location);
    if (part) {
      const chosen = ids.includes(part.id) ? ids : [part.id];
      const single = chosen.length === 1;
      const locked = anyLocked(chosen);
      const allLocked = chosen.every((id) => partMap.get(id)?.locked);
      const allShown = chosen.every((id) => partMap.get(id)?.visible);
      const selected = async (fn: () => unknown) => {
        const current = o.state().selection;
        if (current.length !== chosen.length || !chosen.every((id, i) => id === current[i])) {
          await selectParts(chosen);
        }
        check(p);
        return fn();
      };
      const set = (key: 'visible' | 'locked', value: boolean) =>
        write(p, 'batch', {
          commands: chosen
            .filter((id) => partMap.get(id)?.[key] !== value)
            .map((partId) => ({ name: 'kap_part_update', args: { partId, changes: { [key]: value } } })),
        });
      const parent = index.owner.get(part.id);
      return menu(
        single ? part.code + ' · ' + part.name : '已选 ' + chosen.length + ' 个零件',
        item('聚焦所选', () => focus(chosen), false, o.focusShortcut?.() || 'F'),
        item('在层级中显示', () =>
          selected(() => reveal(parent ?? null, '[data-part="' + CSS.escape(part.id) + '"]')),
        ),
        item('重命名零件…', () => rename(p, 'part', part.id, part.name), !single || locked, 'F2'),
        item(
          '编辑二维刀模',
          () =>
            selected(async () => {
              await action('view-2d');
              o.setTab('profile');
            }),
          !single,
        ),
        item('编辑贴图', () => selected(() => o.setTab('texture')), !single),
        null,
        newFolder,
        groupItem(chosen),
        moveItem({ partIds: chosen }, locked),
        item(
          '移至根目录',
          () => move(p, { partIds: chosen }, null),
          locked || !chosen.some((id) => index.owner.has(id)),
        ),
        item('从所选创建结构模块…', () => selected(() => action('module-from-selection')), locked),
        item('从所选创建装配步骤…', () => selected(() => action('add-step'))),
        item('插舌与开槽…', () => selected(() => action('projection')), !p.parts.length),
        null,
        item(allShown ? '隐藏所选' : '显示所选', () => set('visible', !allShown), locked),
        item(allLocked ? '解锁所选' : '锁定所选', () => set('locked', !allLocked)),
        null,
        item('复制零件', () => selected(() => action('duplicate')), false, 'Ctrl+D'),
        item('删除零件', () => selected(() => action('delete')), locked, 'Delete'),
      );
    }
    if (at('.left-panel')) {
      if (o.tab() === 'parts') {
        return menu(
          '层级快捷操作',
          newFolder,
          groupItem(ids),
          null,
          selectAll,
          clear,
          ...fold,
          null,
          ...newParts,
          cmd('导入 SVG 轮廓…', 'import-svg'),
        );
      }
      if (o.tab() === 'modules') {
        const module = p.modules.find((m) => m.id === at('[data-module]')?.dataset.module);
        if (!module) {
          return menu(
            '结构模块',
            cmd('新建模块…', 'add-module'),
            cmd('从所选创建模块…', 'module-from-selection', !ids.length || anyLocked(ids)),
            cmd('从模块生成装配步骤', 'steps-from-modules', !p.modules.length),
          );
        }
        return menu(
          module.name,
          item('选择模块并查看属性', () => at('[data-module]')!.click()),
          item('聚焦模块', () => focus(module.partIds), !module.partIds.length),
          item('重命名模块…', () => rename(p, 'module', module.id, module.name)),
          cmd('复制模块', 'duplicate-module', false, '', module.id),
          cmd('将所选零件加入此模块', 'assign-module', !ids.length || anyLocked(ids), '', module.id),
          item(
            '用模块零件创建文件夹…',
            () => group(module.partIds),
            !module.partIds.length || anyLocked(module.partIds),
          ),
          null,
          cmd('删除模块并保留零件', 'delete-module', anyLocked(module.partIds), '', module.id),
        );
      }
      if (o.tab() === 'assets') {
        const mat = p.materials.find((m) => m.id === at('[data-material]')?.dataset.material);
        if (mat) {
          return menu(
            mat.name,
            item('编辑材质', () => at('[data-material]')!.click()),
            cmd('应用到所选零件', 'assign-material', !ids.length || anyLocked(ids), '', mat.id),
            item('选择使用该材质的零件', () =>
              selectParts(p.parts.filter((part) => part.materialId === mat.id).map((part) => part.id)),
            ),
            item('重命名材质…', () => rename(p, 'material', mat.id, mat.name)),
            null,
            cmd('新建材质…', 'add-material'),
            cmd(
              '删除材质',
              'delete-material',
              p.materials.length === 1 || p.parts.some((part) => part.materialId === mat.id),
              '',
              mat.id,
            ),
          );
        }
        const asset = p.assets.find((a) => a.id === at('[data-asset]')?.dataset.asset);
        if (asset) {
          return menu(
            asset.name,
            cmd('预览图片', 'asset-preview', false, '', asset.id),
            cmd('应用到所选零件', 'apply-image', !ids.length || anyLocked(ids), '', asset.id),
            null,
            cmd('导入图片…', 'import-image'),
            cmd('删除图片', 'delete-asset', false, '', asset.id),
          );
        }
        return menu(
          '资源快捷操作',
          cmd('导入印刷图片…', 'import-image'),
          cmd('导入 SVG 轮廓…', 'import-svg'),
          cmd('新建材质…', 'add-material'),
          item('打开材质库', () => o.setTab('material')),
        );
      }
      const node = at('[data-mechanism-tree]');
      const data = node ? JSON.parse(node.dataset.mechanismTree!) : undefined;
      const members: string[] = data?.partIds ?? [];
      const mid = data?.mechanismId;
      return menu(
        node?.title || '轴系快捷操作',
        item('选择关联板件', () => selectParts(members), !members.length),
        item('聚焦关联板件', () => focus(members), !members.length),
        item(
          '在层级中显示',
          async () => {
            await selectParts(members);
            reveal(index.owner.get(members[0]) ?? null, '[data-part="' + CSS.escape(members[0]) + '"]');
          },
          !members.length,
        ),
        item(
          '展开 / 折叠分支',
          () => node?.querySelector<HTMLButtonElement>('[data-mechanism-disclosure]')?.click(),
          !node?.querySelector('[data-mechanism-disclosure]'),
        ),
        null,
        cmd('打开传动关系图', 'mechanism-graph', !p.mechanics?.mechanisms.length, '', mid),
        cmd('编辑机构', 'mechanics-panel'),
        cmd('新建齿轮…', 'new-gear'),
      );
    }
    if (at('#flat-viewport')) {
      if (flat.drawingCount !== undefined) {
        return menu(
          '绘制多边形',
          item('完成绘制', () => flat.finishDrawing(), flat.drawingCount < 3, 'Enter'),
          item('撤回上一点', () => flat.undoPoint(), !flat.drawingCount),
          item('取消绘制', () => flat.cancelDrawing(), false, 'Esc'),
          null,
          item('重置刀模视角', () => flat.resetView(), false, '0'),
        );
      }
      const current = partMap.get(ids[0]);
      const blocked = !current || current.locked;
      const vertex = at('[data-vertex]');
      const ring = Number(vertex?.dataset.ring);
      const points = current && (ring < 0 ? current.outline : current.holes[ring]);
      return menu(
        current ? '二维刀模 · ' + current.code : '二维刀模',
        item('重置刀模视角', () => flat.resetView(), false, '0'),
        cmd('三维与刀模并排', 'view-split'),
        cmd('切换到三维', 'view-3d'),
        null,
        ...(vertex && current
          ? [
              item(
                '删除此顶点',
                () =>
                  write(p, 'profile_vertex_remove', {
                    partId: current.id,
                    index: Number(vertex.dataset.vertex),
                    ring: ring < 0 ? 'outline' : 'hole',
                    ...(ring < 0 ? {} : { holeIndex: ring }),
                  }),
                blocked || !points || points.length <= 3,
              ),
              ...(ring >= 0
                ? [
                    item(
                      '删除此孔',
                      () => write(p, 'profile_hole_delete', { partId: current.id, holeIndex: ring }),
                      blocked,
                    ),
                  ]
                : []),
            ]
          : [item('在此处插入顶点', () => flat.insertAt(point.clientX, point.clientY), blocked)]),
        cmd('添加孔洞…', 'add-hole', blocked),
        cmd('插舌与开槽…', 'projection', !p.parts.length),
        item('编辑轮廓参数', () => o.setTab('profile'), !current),
        null,
        cmd('绘制多边形', 'draw-polygon'),
        item(p.settings.snap ? '关闭吸附' : '开启吸附', () =>
          write(p, 'settings_update', { changes: { snap: !p.settings.snap } }),
        ),
      );
    }
    const mechanismMode = !!document.querySelector('.timeline[data-timeline-mode=mechanism]');
    const play = mechanismMode
      ? button(
          (byButton('[data-mt-action=play]')?.textContent?.trim() || '播放') + '运转',
          byButton('[data-mt-action=play]'),
        )
      : cmd(s.playback.playing ? '暂停时间轴' : '播放时间轴', 'play', !p.steps.length, 'Space');
    if (at('.timeline,.timeline-resizer')) {
      if (mechanismMode) {
        return menu(
          '机构运转',
          play,
          ...['reverse', 'back', 'forward', 'reset'].map((name, i) =>
            button(
              ['反转方向', '后退一步', '前进一步', '归零'][i],
              byButton('[data-mt-action=' + name + ']'),
            ),
          ),
          null,
          button('切换到装配步骤', byButton('[data-mt-mode=assembly]')),
          cmd('打开传动关系图', 'mechanism-graph', !p.mechanics?.mechanisms.length),
          cmd('导出运转视频…', 'export-video'),
          timeline(),
        );
      }
      const i = p.steps.findIndex((step) => step.id === at('[data-step]')?.dataset.step);
      const step = p.steps[i];
      if (step) {
        const jump = (playing: boolean) =>
          run('kap_playback_set', {
            changes: {
              stepId: step.id,
              time: p.steps.slice(0, i).reduce((n, x) => n + x.duration, 0),
              playing,
            },
          });
        const reorder = (delta: number) => {
          const stepIds = p.steps.map((st) => st.id);
          [stepIds[i], stepIds[i + delta]] = [stepIds[i + delta], stepIds[i]];
          return write(p, 'step_reorder', { stepIds });
        };
        return menu(
          step.name,
          item('从此步播放', () => jump(true)),
          item('编辑步骤', async () => {
            await jump(false);
            o.setTab('step');
          }),
          item('重命名步骤…', () => rename(p, 'step', step.id, step.name)),
          item('选择本步零件', () => selectParts(step.partIds), !step.partIds.length),
          item('聚焦本步零件', () => focus(step.partIds), !step.partIds.length),
          null,
          item('上移一步', () => reorder(-1), i === 0),
          item('下移一步', () => reorder(1), i === p.steps.length - 1),
          item(
            '将所选加入本步',
            () =>
              write(p, 'step_update', {
                stepId: step.id,
                changes: { partIds: [...new Set([...step.partIds, ...ids])] },
              }),
            !ids.some((id) => !step.partIds.includes(id)),
          ),
          null,
          cmd('新增步骤…', 'add-step'),
          cmd('删除此步骤', 'delete-step', false, '', step.id),
        );
      }
      return menu(
        '装配时间轴',
        play,
        cmd('回到完整装配', 'assemble'),
        cmd('新增装配步骤…', 'add-step'),
        cmd('从模块生成步骤', 'steps-from-modules', !p.modules.length),
        button('切换到理想运转', byButton('[data-mt-mode=mechanism]'), !p.mechanics?.mechanisms.length),
        null,
        cmd('生成装配教程', 'tutorial', !p.steps.length),
        cmd('导出视频…', 'export-video'),
        timeline(),
      );
    }
    if (at('.right-panel')) {
      const row = at('.mc-item');
      if (row) {
        const actions = [...row.querySelectorAll<HTMLButtonElement>('[data-mc-action],[data-g2-action]')];
        if (actions.length) {
          return menu(
            row.querySelector('strong')?.textContent ?? '机构构件',
            ...actions.map((el) => button(el.textContent?.trim() || '编辑', el)),
          );
        }
      }
      const layer = at('[data-layer-id]');
      if (layer) {
        const choose = layer.querySelector<HTMLButtonElement>('[data-layer-select]')!;
        const apply = (label: string, name: string, disabled = false) =>
          item(
            label,
            () => {
              choose.click();
              byButton('[data-layer-action="' + name + '"]')?.click();
            },
            disabled || !!partMap.get(ids[0])?.locked,
          );
        const toggle = layer.querySelector<HTMLButtonElement>('[data-layer-toggle]')!;
        return menu(
          choose.textContent || '图片图层',
          button('选中此图层', choose),
          button(toggle.title, toggle),
          apply('复制图层', 'duplicate'),
          apply('上移一层', 'up', !layer.previousElementSibling),
          apply('下移一层', 'down', !layer.nextElementSibling),
          null,
          apply('删除图层', 'delete'),
        );
      }
      const preset = at('[data-material-preset]');
      if (preset) {
        return menu(
          preset.title.split('\n')[0] || '材质',
          ...['front', 'back', 'both'].map((side, i) =>
            item(
              ['应用到正面', '应用到背面', '应用到正反面'][i],
              () =>
                write(p, 'material_preset_apply', {
                  presetId: preset.dataset.materialPreset,
                  partIds: ids,
                  side,
                }),
              !ids.length || anyLocked(ids),
            ),
          ),
        );
      }
      if (at('#texture-panel-host') && ids.length) {
        const texture = (name: string) => byButton('[data-texture-action="' + name + '"]');
        const selectedMode = at('#texture-panel-host')?.dataset.textureMode;
        return menu(
          '贴图快捷操作',
          button('预览印刷图', texture('preview')),
          button('切换到正面', byButton('[data-texture-side=front]')),
          button('切换到背面', byButton('[data-texture-side=back]')),
          null,
          ...['base', 'layers', 'normal'].map((mode, i) =>
            button(
              ['基础贴图', '图片图层', '法线贴图'][i],
              byButton('[data-texture-mode="' + mode + '"]'),
              selectedMode === mode,
            ),
          ),
          null,
          ...(selectedMode === 'layers'
            ? [button('添加图片…', byButton('[data-layer-action=import]'))]
            : selectedMode === 'normal'
              ? [
                  button('导入法线贴图…', byButton('[data-normal-action=import-normal]')),
                  button('导入高度图…', byButton('[data-normal-action=import-height]')),
                ]
              : [
                  button('导入图片…', texture('import')),
                  button('铺满纸片', texture('cover')),
                  button('重置位置', texture('reset')),
                  button('重置滤镜', texture('reset-filters')),
                  button('移除图片', texture('clear')),
                ]),
        );
      }
      const form = at('form[data-form]') as HTMLFormElement | null;
      const apply = form ? item('应用当前参数', () => form.requestSubmit()) : null;
      if (at('[data-hole-delete],.list-row') && o.right() === 'profile') {
        const remove = at('.list-row')?.querySelector<HTMLButtonElement>('[data-hole-delete]');
        if (remove) {
          return menu(
            '孔洞 ' + (Number(remove.dataset.holeDelete) + 1),
            cmd('在二维刀模中查看', 'view-2d'),
            button('删除此孔洞', remove, anyLocked(ids)),
          );
        }
      }
      if (o.right() === 'production') {
        const stock = (name: string) => byButton('#properties [data-action="stock-' + name + '"]');
        return menu(
          '生产快捷操作',
          apply,
          button('新增板材…', stock('create')),
          button('复制板材参数…', stock('copy')),
          button('应用到所选零件', stock('assign-selected')),
          null,
          cmd('自动拼板', 'pack'),
          cmd('查看拼板', 'layout-preview', !p.layout),
          cmd('结构与装配检查', 'assembly-check'),
          cmd('生产前完整检查', 'preflight'),
          null,
          cmd('导出单板刀线…', 'export-sheet', !p.layout),
          cmd('导出整套生产包…', 'production-export'),
        );
      }
      if (o.right() === 'mechanics' || o.right() === 'g2-mechanics') {
        return menu(
          '机构快捷操作',
          cmd('新建齿轮…', 'new-gear'),
          cmd('新建板件构件…', 'new-board-mechanism'),
          cmd('打开传动扩展', 'g2-mechanics-panel'),
          cmd('打开传动关系图', 'mechanism-graph', !p.mechanics?.mechanisms.length),
        );
      }
      const actions = [...(form?.querySelectorAll<HTMLButtonElement>('button[data-action]') ?? [])].map(
        (el) => button(el.textContent?.trim() || el.title, el),
      );
      if (form?.dataset.form === 'joint') {
        const joint = p.joints.find((j) => j.id === form.dataset.id);
        if (joint) {
          actions.unshift(item('聚焦连接零件', () => focus([joint.partA, joint.partB])));
        }
      }
      return menu(
        '面板快捷操作',
        apply,
        ...actions,
        null,
        item('零件属性', () => o.setTab('part'), !ids.length),
        item('刀模轮廓', () => o.setTab('profile'), !ids.length),
        item('贴图与图层', () => o.setTab('texture'), !ids.length),
        item('材质库', () => o.setTab('material')),
        item('工艺与板材参数', () => o.setTab('production')),
        item('工程设置', () => o.setTab('project')),
      );
    }
    if (at('.status-bar')) {
      return menu(
        '本地工具',
        cmd('本地工具连接与配置', 'local-tools'),
        cmd('诊断日志', 'diagnostic-logs'),
        cmd('操作说明', 'help'),
        null,
        timeline(),
      );
    }
    if (at('.tool-rail,.options-bar')) {
      return menu(
        '工具快捷操作',
        ...(['select', 'translate', 'rotate', 'scale'] as const).map((tool, i) =>
          viewItem(['选择工具', '移动工具', '旋转工具', '缩放工具'][i], { tool }, view.tool === tool),
        ),
        null,
        ...newParts,
        cmd('插舌与开槽…', 'projection', !p.parts.length),
        cmd('自动拼板', 'pack', !p.parts.length),
      );
    }
    if (at('.viewport-bottom,.viewport-header')) {
      const camera = p.cameras.find((c) => c.id === view.cameraId);
      return menu(
        '视口与镜头',
        cmd('三维装配', 'view-3d', view.mode === '3d'),
        cmd('二维刀模', 'view-2d', view.mode === '2d'),
        cmd('并排观察', 'view-split', view.mode === 'split'),
        null,
        viewItem('显示 / 隐藏编号', { labels: !view.labels }),
        cmd('回到完整装配', 'assemble'),
        cmd('保存当前镜头…', 'camera-save'),
        ...(camera
          ? [
              item('重命名当前镜头…', () => rename(p, 'camera', camera.id, camera.name)),
              item('删除当前镜头', () => write(p, 'camera_delete', { cameraId: camera.id })),
            ]
          : []),
        null,
        cmd('导出图片…', 'export-png', !p.parts.length),
        cmd('导出视频…', 'export-video', !p.parts.length),
        timeline(),
      );
    }
    if (at('.canvas-pair,.center-panel')) {
      return menu(
        '画布快捷操作',
        cmd('插舌与开槽…', 'projection', !p.parts.length),
        selectAll,
        clear,
        null,
        cmd('聚焦当前选择', 'fit', !ids.length, o.focusShortcut?.() || 'F'),
        item(
          '重置视角',
          async () => {
            await run('kap_view_set', { changes: { cameraId: null } });
            viewport.fit();
          },
          !p.parts.length,
        ),
        play,
        viewItem('显示 / 隐藏参考网格', { grid: !view.grid }),
        cmd('显示 / 隐藏变换控件', 'show-transform'),
        viewItem('世界坐标', { space: 'world' }, view.space === 'world'),
        viewItem('局部坐标', { space: 'local' }, view.space === 'local'),
        null,
        timeline(),
        null,
        cmd('从选择创建装配步骤…', 'add-step', !ids.length),
        groupItem(ids),
        newFolder,
        null,
        cmd('导入 SVG 轮廓…', 'import-svg'),
        cmd('导入工程包…', 'open', false, 'Ctrl+O'),
      );
    }
    return;
  };
  const contextFor = (doc: Document) =>
    installContextMenu(
      (point) => {
        const project = o.project();
        const result = show(point);
        if (!result) {
          return;
        }
        for (const entry of result.items) {
          if (!entry) {
            continue;
          }
          const execute = entry.action;
          entry.action = () => {
            if (o.busy()) {
              return;
            }
            if (project) {
              check(project);
            }
            return execute();
          };
        }
        return result;
      },
      o.error,
      doc,
    );
  const context = contextFor(document);
  const attached = new WeakSet<Document>([document]);
  const attach = (doc: Document) => {
    if (!attached.has(doc)) {
      contextFor(doc);
      attached.add(doc);
    }
  };
  return { create, group, rename, close: context.close, toggleTimeline, attach };
}
