import {
  Blocks,
  Download,
  Package,
  Settings,
  RefreshCw,
  Search,
  FileUp,
  TriangleAlert,
  Globe,
  CodeXml,
  ShieldCheck,
  ClipboardCheck,
  FolderOpen,
} from 'lucide';
import { hostRequest, nativeHost } from '../bridge/desktop';
import { binaryRequest, endpoint, setState, sha, type PackageData } from './packages';
import { registry as reg, DEFAULT_SOURCE, needsTrust, type Installed } from './registry';
import { changeSettingFile } from './setting-files';
import { keyOf, type Item } from './api';
import '../editor/settings-shell.css';
import './center.css';
import { element as el, button as controlButton, icon as controlIcon, type IconShape } from '../ui/controls';
export { el };
export const icon = (shape: IconShape) => controlIcon(shape, 16);
export function button(label: string, fn: () => unknown, cls = '', shape?: IconShape) {
  return controlButton(
    label,
    (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      Promise.resolve()
        .then(fn)
        .catch((e) => reg.ui?.apply(null as any, { kind: 'message', payload: e.message }));
    },
    shape,
    cls,
    16,
  );
}
export function pick(accept: string, fn: (file: File) => Promise<void>, doc: Document = document) {
  const input = doc.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.onchange = () => {
    const file = input.files?.[0];
    if (file) {
      void fn(file).catch((e) => reg.ui?.apply(null as any, { kind: 'message', payload: e.message }));
    }
  };
  input.click();
}
export type OpenOutput = (
  title: string,
  content: HTMLElement,
  width: number,
  kind: 'extensions' | 'ext-view' | 'palette',
) => void;
export function openCenter(open: OpenOutput, initial = 'installed', paths?: () => void) {
  const root = el('div', 'kext-center settings-shell');
  const side = el('aside', 'kext-side');
  const detail = el('section', 'kext-detail settings-content');
  const top = el('div', 'kext-top');
  const nav = el('nav', 'kext-nav settings-tabs');
  const header = el('div', 'kext-header');
  const layout = el('div', 'settings-layout kext-layout');
  const settingsNav = el('nav', 'kext-categories');
  const list = el('div', 'kext-list');
  const search = el('input');
  const filter = el('select', 'settings-input');
  const footer = el('footer');
  const foot = el('div', 'kext-feedback');
  foot.setAttribute('role', 'status');
  foot.setAttribute('aria-live', 'polite');
  nav.setAttribute('aria-label', '扩展中心页面');
  settingsNav.setAttribute('aria-label', '扩展设置分类');
  search.setAttribute('aria-label', '搜索扩展');
  filter.setAttribute('aria-label', '扩展类别');
  let tab = initial === 'security' ? 'settings' : initial === 'install' ? 'installed' : initial;
  let selected = '';
  let page = '介绍';
  let result = '';
  const notify = (text: string, failed = false) => {
    result = text;
    foot.textContent = text;
    foot.classList.toggle('error', failed);
  };
  const run = async (action: () => unknown) => {
    try {
      await action();
      render();
    } catch (e: any) {
      notify(e.message, true);
    }
  };
  let candidate = '';
  const allow = async (pkg: PackageData) => {
    candidate = pkg.manifest.id;
    const { manifest: m, signer } = pkg;
    return ask(
      '安装 ' + m.name + '  ' + m.version,
      [
        m.publisher + ' · ' + m.id + ' · ' + (m.license || '许可未声明'),
        '申请能力  ' + m.permissions.join(' / '),
        ...(m.permissions.includes('native.run')
          ? [
              '原生程序将以你的 Windows 用户权限运行，可访问文件和网络。仅安装你信任的软件。',
              ...(m.contributes.nativeTools ?? []).map((t) => t.title + ' · ' + t.executable),
            ]
          : []),
        signer ? '签名有效，请与发布者核对指纹  ' + signer : '未签名。请先核实离线包的来源。',
        'SHA-256  ' + pkg.digest,
        '只安装你信任的扩展。脚本会直接在编辑器页面运行，可以访问页面、工程和浏览器接口。',
      ],
      '授权并安装',
    );
  };
  function ask(title: string, lines: string[], yes: string) {
    return new Promise<boolean>((resolve) => {
      const mask = el('section', 'kext-review settings-shell');
      const dialog = root.closest('dialog');
      top.inert = layout.inert = footer.inert = true;
      const dismissed = () => done(false);
      const done = (value: boolean) => {
        dialog?.removeEventListener('close', dismissed);
        dialog?.removeEventListener('cancel', dismissed);
        top.inert = layout.inert = footer.inert = false;
        mask.remove();
        resolve(value);
      };
      dialog?.addEventListener('cancel', dismissed, { once: true });
      const body = el('div', 'settings-content');
      const titleRow = el('div', 'kext-title');
      const buttons = el('footer');
      titleRow.append(icon(TriangleAlert), el('h3', '', title));
      body.append(titleRow, ...lines.map((t) => el('p', '', t)));
      buttons.append(
        button('取消', () => done(false)),
        button(yes, () => done(true), 'primary'),
      );
      mask.append(body, buttons);
      root.append(mask);
      buttons.querySelector('button')?.focus();
      dialog?.addEventListener('close', dismissed, { once: true });
    });
  }
  const install = async (bytes: ArrayBuffer, dev?: string, expected?: any) => {
    await reg.install(bytes, allow, dev, expected);
    if (reg.installed.size) {
      tab = 'installed';
      selected = candidate || expected?.id || '';
      page = '介绍';
    }
    notify('');
  };
  const local = () =>
    pick(
      '.kaext',
      async (file) => {
        notify('正在验证 ' + file.name);
        await run(() => file.arrayBuffer().then((bytes) => install(new Uint8Array(bytes).slice().buffer)));
      },
      root.ownerDocument,
    );
  const remote = async (url: string, source = url) => {
    if (nativeHost()) {
      return new Response(
        await binaryRequest('fetch', { method: 'POST', body: JSON.stringify({ url, source }) }),
      );
    }
    if (!url.startsWith('https://') && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) {
      throw Error('仅支持 HTTPS 或本机测试源');
    }
    const r = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'follow' });
    if (!r.ok) {
      throw Error('无法读取扩展源 HTTP ' + r.status);
    }
    return r;
  };
  const refresh = async () => {
    notify('正在更新扩展目录…');
    const items: any[] = [];
    const errors: string[] = [];
    for (const url of reg.sources) {
      try {
        const data = await (await remote(url)).json();
        if (!Array.isArray(data.extensions)) {
          throw Error('目录需要 extensions 数组');
        }
        for (const m of data.extensions) {
          if ([m.id, m.name, m.version, m.url, m.sha256, m.signer].some((s) => typeof s !== 'string' || !s)) {
            throw Error('目录缺少标识、下载地址或发布者指纹');
          }
          items.push({ ...m, source: url });
        }
      } catch (e) {
        errors.push(url + ' ' + String(e));
      }
    }
    if (items.length || !errors.length) {
      reg.market = items;
      await setState('market', items);
    }
    notify('读取 ' + items.length + ' 项  ' + errors.join('  '));
  };
  const download = async (m: any) => {
    notify('正在下载 ' + m.name);
    const data = await (await remote(new URL(m.url, m.source).href, m.source)).arrayBuffer();
    if ((await sha(data)) !== m.sha256) {
      throw Error('下载内容与目录摘要不符');
    }
    await install(data, undefined, m);
  };
  header.append(
    button('从文件安装', local, '', FileUp),
    button('刷新', () => run(refresh), '', RefreshCw),
  );
  search.placeholder = '搜索扩展名称、发布者或 ID';
  const bar = el('div', 'kext-search');
  bar.append(icon(Search), search);
  search.oninput = () => {
    selected = '';
    render();
  };
  filter.onchange = () => {
    selected = '';
    render();
  };
  for (const [v, t] of [
    ['', '全部类别'],
    ['exporters', '生产与导出'],
    ['tutorialTemplates', '说明书模板'],
    ['materials', '材质'],
    ['mechanisms', '机构'],
    ['validators', '生产检查'],
    ['commands', '命令与建模'],
    ['views', '视图与工具'],
  ]) {
    const o = el('option', '', t);
    o.value = v;
    filter.append(o);
  }
  top.append(nav, header);
  side.append(bar, filter, list);
  layout.append(side, settingsNav, detail);
  root.append(top, layout, footer);
  function actions(e: Installed) {
    const row = el('div', 'kext-actions');
    const manage = (t: Parameters<typeof reg.manage>[1]) =>
      run(async () => {
        const target = t === 'rollback' ? e.info.previous! : e.info;
        const trust = needsTrust(target) && !target.trusted && ['enable', 'restart', 'rollback'].includes(t);
        if (
          trust &&
          !(await ask(
            '信任扩展来源',
            [
              target.manifest.name + ' · ' + target.manifest.publisher,
              '扩展将直接在编辑器中运行，可以访问页面、工程和浏览器接口。',
              'SHA-256  ' + target.digest,
            ],
            '信任并启用',
          ))
        ) {
          return;
        }
        await reg.manage(e.id, t, trust);
      });
    const newer = reg.market.find((m) => m.id === e.id && m.version !== e.manifest.version);
    if (newer) {
      row.append(button('安装 ' + newer.version, () => run(() => download(newer)), 'primary', Download));
    }
    row.append(
      button(
        e.info.enabled ? '禁用' : '启用',
        () => manage(e.info.enabled ? 'disable' : 'enable'),
        e.info.enabled ? '' : 'primary',
      ),
      button('重新加载', () => manage('restart')),
    );
    if (e.info.previous) {
      row.append(
        button('回退 ' + e.info.previous.manifest.version, async () => {
          if (await ask('切换到历史版本', e.info.previous!.grants, '确认回退')) {
            await manage('rollback');
          }
        }),
      );
    }
    if (e.runtime) {
      row.append(
        button('停止扩展', async () => {
          await e.stop();
          e.failure = '已手动停止，可重新加载';
          return run(() => reg.refresh());
        }),
      );
    }
    row.append(
      button('卸载', async () => {
        if (await ask('卸载 ' + e.manifest.name, ['工程板件和配置会保留。'], '卸载')) {
          await manage('remove');
        }
      }),
    );
    return row;
  }
  // Preserve edits across tab changes and registry refreshes until applied or cancelled.
  let category = initial === 'security' ? 'security' : 'sources';
  let draft = reg.sources.join('\n');
  let saving = false;
  const sourceLines = () =>
    draft
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  const sourceChanged = () => JSON.stringify(sourceLines()) !== JSON.stringify(reg.sources);
  const displayDefault = () =>
    '扩展 API 1.4  ·  ' +
    reg.installed.size +
    ' 个已安装  ·  ' +
    (reg.safe ? '安全模式' : nativeHost() ? 'Windows 桌面' : '浏览器');
  const close = () => root.closest('dialog')?.close();
  function setupFooter() {
    footer.replaceChildren(foot);
    if (tab !== 'settings') {
      footer.append(button('关闭', close));
      foot.textContent = result || displayDefault();
      return;
    }
    const reset = button('恢复默认', () => {
      draft = DEFAULT_SOURCE;
      category = 'sources';
      notify('');
      render();
    });
    reset.dataset.resetAll = '';
    reset.title = '将扩展源还原为默认目录，点击应用后保存';
    const cancel = button('取消', () => {
      draft = reg.sources.join('\n');
      close();
    });
    const apply = button(
      '应用',
      async () => {
        if (!sourceChanged() || saving) {
          return;
        }
        const values = sourceLines();
        for (const address of values) {
          try {
            const u = new URL(address);
            if (
              u.username ||
              u.password ||
              u.hash ||
              !(
                u.protocol === 'https:' ||
                (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))
              )
            ) {
              throw Error();
            }
          } catch {
            category = 'sources';
            render();
            const field = detail.querySelector('textarea');
            field?.setAttribute('aria-invalid', 'true');
            field?.focus();
            notify('请输入有效的 HTTPS 目录或本机测试地址', true);
            return;
          }
        }
        saving = true;
        sync();
        notify('正在保存扩展源…');
        try {
          await setState('sources', values);
          reg.sources = values;
          draft = values.join('\n');
          notify('已保存，切换到浏览并刷新目录');
        } catch (e) {
          notify(String(e), true);
        } finally {
          saving = false;
          render();
        }
      },
      'primary',
    );
    apply.dataset.apply = '';
    const sync = () => {
      if (!saving) {
        apply.title = sourceChanged() ? '保存扩展源' : '没有待保存的更改';
      }
      apply.disabled = saving || !sourceChanged();
      reset.disabled = saving || JSON.stringify(sourceLines()) === JSON.stringify([DEFAULT_SOURCE]);
      cancel.disabled = saving;
    };
    footer.append(reset, cancel, apply);
    sync();
    foot.textContent = result || (sourceChanged() ? '有未应用的更改' : '');
    const field = detail.querySelector('textarea');
    if (field) {
      field.disabled = saving;
      field.oninput = () => {
        draft = field.value;
        field.removeAttribute('aria-invalid');
        sync();
        notify(sourceChanged() ? '有未应用的更改' : '');
      };
    }
  }
  function preferences() {
    const options = [
      ['sources', '扩展源', Globe],
      ['development', '开发模式', CodeXml],
      ['security', '安全模式', ShieldCheck],
      ['checks', '工程必检', ClipboardCheck],
    ] as const;
    for (const [id, label, shape] of options) {
      const entry = button(
        label,
        () => {
          category = id;
          notify('');
          render();
        },
        category === id ? 'active' : '',
        shape,
      );
      entry.setAttribute('aria-pressed', String(category === id));
      settingsNav.append(entry);
    }
    const section = (title: string, hint: string) => {
      detail.append(el('h3', '', title), el('p', '', hint));
    };
    if (category === 'sources') {
      section('扩展源', '浏览扩展时按下方地址读取目录。已安装的扩展可以离线使用。');
      const label = el('label', '', '扩展目录地址');
      const urls = el('textarea', 'settings-input');
      urls.id = 'kext-sources';
      label.htmlFor = urls.id;
      urls.rows = 4;
      urls.value = draft;
      urls.spellcheck = false;
      urls.placeholder = 'https://example.org/extensions/index.json';
      detail.append(
        label,
        urls,
        el('small', '', '每行一个 GitHub 原始文件地址或 HTTPS 索引地址。应用后在「浏览」中刷新。'),
      );
      if (nativeHost()) {
        const row = el('div', 'kext-setting-row');
        const copy = el('div');
        copy.append(
          el('span', '', '本地路径'),
          el('small', '', '在应用配置中更改扩展安装、缓存和开发目录。'),
        );
        row.append(
          copy,
          button('应用路径', () => paths?.(), '', FolderOpen),
        );
        detail.append(row);
      }
    } else if (category === 'development') {
      section(
        '开发模式',
        '将 .kaext 放入扩展开发目录，扫描后选择要载入的包。脚本更新时会自动重载，新增权限需要重新确认。',
      );
      if (nativeHost()) {
        const tools = el('div', 'kext-dev-list');
        const scan = button(
          '扫描开发目录',
          async () => {
            scan.disabled = true;
            tools.replaceChildren();
            try {
              const entries = await hostRequest(endpoint + 'dev-list');
              notify(Object.keys(entries).length ? '' : '开发目录中未发现 .kaext');
              for (const key of Object.keys(entries)) {
                tools.append(
                  button(
                    key,
                    () =>
                      run(async () =>
                        install(await binaryRequest('dev?key=' + encodeURIComponent(key)), key),
                      ),
                    '',
                    Package,
                  ),
                );
              }
            } catch (e) {
              notify(String(e), true);
            } finally {
              scan.disabled = false;
            }
          },
          '',
          RefreshCw,
        );
        const row = el('div', 'kext-actions');
        row.append(
          scan,
          button('应用路径', () => paths?.(), '', FolderOpen),
        );
        detail.append(row, tools);
      } else {
        detail.append(el('small', '', '扫描本地开发目录需要 Windows 桌面版。'));
      }
    } else if (category === 'security') {
      section(
        '安全模式',
        reg.safe
          ? '所有第三方扩展已暂停。退出后会恢复此前启用的扩展。'
          : '仅在本次会话中暂停所有第三方扩展。可用于排查启动或运行异常。',
      );
      detail.append(
        button(
          reg.safe ? '退出安全模式' : '进入安全模式',
          () =>
            run(async () => {
              if (reg.leases) {
                throw Error('生产任务正在运行');
              }
              reg.safe = !reg.safe;
              if (reg.safe) {
                for (const e of reg.installed.values()) {
                  e.kill();
                }
              }
              await reg.refresh();
              notify(reg.safe ? '已进入安全模式' : '已退出安全模式');
            }),
          '',
          ShieldCheck,
        ),
      );
    } else {
      const p = reg.engine?.activeProject;
      section(
        '当前工程的必检项',
        '必检扩展缺失或检查失败时，生产包不会导出。可在已安装扩展的「功能」中添加必检项。',
      );
      if (!p?.extensions?.requiredChecks?.length) {
        detail.append(el('small', '', p ? '当前工程没有扩展必检项。' : '请先打开工程。'));
      } else {
        for (const id of p.extensions.requiredChecks) {
          const row = el('div', 'kext-setting-row');
          row.append(
            el('span', '', id),
            button('取消必检', async () => {
              if (!(await ask('取消必检', [id, '此操作会修改工程，审核后再保存。'], '确认'))) {
                return;
              }
              await run(() =>
                reg.engine!.execute('kap_project_update', {
                  projectId: p.id,
                  expectedRevision: p.revision,
                  changes: {
                    extensions: {
                      ...p.extensions,
                      requiredChecks: p.extensions!.requiredChecks!.filter((v) => v !== id),
                    },
                  },
                }),
              );
            }),
          );
          detail.append(row);
        }
      }
    }
  }
  function render() {
    if (root.querySelector('.kext-review')) {
      return;
    }
    const editing = tab === 'settings';
    list.replaceChildren();
    nav.replaceChildren();
    detail.replaceChildren();
    settingsNav.replaceChildren();
    side.hidden = editing;
    settingsNav.hidden = !editing;
    header.hidden = editing;
    layout.classList.toggle('kext-catalog', !editing);
    layout.setAttribute('aria-label', editing ? '扩展设置' : '扩展列表与详情');
    detail.scrollTop = 0;
    for (const [key, title, shape] of [
      ['installed', '已安装', Package],
      ['market', '浏览', Globe],
      ['settings', '设置', Settings],
    ] as const) {
      const b = button(
        title,
        () => {
          if (tab !== key) {
            tab = key;
            page = '介绍';
            selected = '';
            notify('');
            render();
          }
        },
        tab === key ? 'active' : '',
        shape,
      );
      b.setAttribute('aria-pressed', String(tab === key));
      nav.append(b);
    }
    if (editing) {
      preferences();
      setupFooter();
      return;
    }
    setupFooter();
    const items = tab === 'market' ? reg.market : [...reg.installed.values()].map((e) => e.manifest);
    const rows = items.filter(
      (m) =>
        [m.id, m.name, m.publisher].join(' ').toLowerCase().includes(search.value.toLowerCase()) &&
        (!filter.value ||
          m.contributes?.[filter.value] ||
          (filter.value === 'exporters' && m.contributes?.printOutputs) ||
          (filter.value === 'tutorialTemplates' &&
            m.contributes?.tutorial?.some((v: Item) => v.type === 'template')) ||
          m.categories?.includes(filter.value)),
    );
    if (!rows.some((m) => m.id === selected)) {
      selected = rows[0]?.id || '';
    }
    for (const m of rows) {
      const e = reg.installed.get(m.id);
      const b = button(
        '',
        () => {
          selected = m.id;
          page = '介绍';
          render();
        },
        'kext-row settings-item ' + (selected === m.id ? 'selected' : ''),
      );
      const body = el('div');
      body.append(el('strong', '', m.name), el('small', '', m.publisher + ' · ' + m.version));
      b.append(icon(Package), body);
      b.setAttribute('aria-pressed', String(selected === m.id));
      list.append(b);
      if (selected !== m.id) {
        continue;
      }
      const title = el('div', 'kext-title');
      const meta = el('div');
      meta.append(
        el('h2', '', m.name),
        el('small', '', m.id + '  ·  v' + m.version + '  ·  ' + (m.license || '许可未声明')),
      );
      title.append(icon(Blocks), meta);
      if (e && tab === 'installed') {
        title.append(
          el(
            'span',
            'kext-state' + (reg.reason(e) ? ' off' : ''),
            reg.reason(e) ? '已停用' : e.runtime ? '运行中' : '已启用',
          ),
        );
      }
      detail.append(title);
      if (tab === 'market') {
        detail.append(
          el('p', '', m.description || ''),
          el('p', '', m.source),
          button('下载并检查', () => run(() => download(m)), 'primary', Download),
        );
        continue;
      }
      if (!e) {
        continue;
      }
      detail.append(actions(e));
      const tabs = el('div', 'kext-tabs settings-tabs');
      for (const label of ['介绍', '功能', '权限', '设置', '版本', '日志']) {
        tabs.append(
          button(
            label,
            () => {
              page = label;
              render();
            },
            label === page ? 'active' : '',
          ),
        );
      }
      detail.append(tabs);
      if (page === '介绍') {
        const blocked = reg.reason(e);
        const notes: Record<string, string> = {
          mcp: '统计当前工程的板件总数，支持按最小厚度筛选。AI 可调用此工具读取统计结果。',
          board: '按毫米生成可编辑的矩形底板。可在设置中调整宽度，板件和配方会随工程保存。',
          check: '检查薄于 2 mm 的板件。可在功能页将它设为当前工程的必检项。',
          measure: '在三维装配中依次点取两个表面位置，查看毫米距离。按 Esc 退出。',
          draw: '在二维刀模中拖动绘制矩形，自动对齐毫米网格。按 Esc 退出。',
          menu: '打开独立工具窗，通过消息通道更新状态栏。',
        };
        detail.append(
          el(
            'p',
            'kext-description',
            m.description ||
              notes[m.id.startsWith('examples.') ? m.id.split('.')[1] : ''] ||
              '此扩展已注册下列功能。',
          ),
        );
        if (blocked) {
          detail.append(el('p', 'kext-warning', '暂不可用 · ' + blocked));
        }
        const items = (e.manifest.contributes.commands || []).filter(
          (i) =>
            !(e.manifest.contributes.canvas2D || [])
              .concat(e.manifest.contributes.viewport3D || [])
              .some((v) => v.command === i.id),
        );
        if (items.length) {
          detail.append(el('h3', '', '可用命令'));
        }
        for (const i of items) {
          const row = el('div', 'kext-command');
          const info = el('div');
          info.append(el('strong', '', i.title!), el('small', '', i.id!));
          const result = el('pre', 'kext-result');
          const go = button(
            '运行',
            async () => {
              try {
                const value = await reg.run(e, i.id!);
                result.textContent = value == null ? '已执行' : JSON.stringify(value, null, 2);
                result.hidden = false;
              } catch (err) {
                notify(String(err));
              }
            },
            'primary',
          );
          go.disabled = !!blocked;
          result.hidden = true;
          row.append(info, go);
          detail.append(row, result);
        }
        const caps = Object.entries(e.manifest.contributes).filter(([k, v]) => v.length && k !== 'commands');
        if (caps.length) {
          detail.append(el('h3', '', '扩展能力'));
          const names: Record<string, string> = {
            mcp: 'MCP 工具',
            menus: '菜单与工具栏',
            keybindings: '快捷键',
            views: '视图',
            validators: '生产检查',
            productionPackage: '生产包附加文件',
            exporters: '导出格式',
            printOutputs: '印刷输出',
            tutorialTemplates: '说明书模板',
            nativeTools: '原生工具',
            tutorial: '说明书补充内容',
            configuration: '配置',
            canvas2D: '二维画布',
            viewport3D: '三维装配',
          };
          for (const [k, v] of caps) {
            const row = el('div', 'kext-cap');
            row.append(
              el('span', '', names[k] || k),
              el('span', '', v.map((a) => a.title || a.location || a.key || a.id).join('、')),
            );
            detail.append(row);
          }
        }
        const project = reg.engine?.activeProject;
        if (project) {
          for (const recipe of project.extensions?.recipes || []) {
            if (recipe.provider === e.id) {
              const editor = el('textarea', 'settings-input');
              editor.rows = 3;
              editor.value = JSON.stringify(recipe.parameters, null, 2);
              detail.append(
                el('h3', '', '配方 · ' + recipe.command + ' · ' + recipe.partIds.length + ' 片'),
                editor,
                button('预览差异并重新生成', () =>
                  run(() => reg.run(e, recipe.command, JSON.parse(editor.value), { recipeId: recipe.id })),
                ),
              );
            }
          }
        }
      } else if (page === '设置') {
        const profiles = (e.manifest.contributes.configuration ?? []).filter((i) => i.type === 'file');
        for (const item of profiles) {
          const selection = e.info.settings[item.id!] as { name: string } | undefined;
          const name = selection?.name || String(item.info?.placeholder ?? '尚未选择文件');
          const actions = el('div', 'kext-actions');
          const reset = button(
            '恢复内置配置',
            () =>
              run(async () => {
                await changeSettingFile(e, item);
                notify('已恢复默认配置');
              }),
            '',
            RefreshCw,
          );
          const choose = button(
            String(item.info?.choose ?? '选择文件…'),
            () =>
              pick(
                item.accept!,
                async (file) =>
                  run(async () => {
                    notify('正在校验 配置文件…');
                    await changeSettingFile(e, item, file);
                    notify('已应用配置');
                  }),
                detail.ownerDocument,
              ),
            'primary',
            FileUp,
          );
          reset.disabled = !selection || !!reg.reason(e);
          choose.disabled = !!reg.reason(e);
          actions.append(choose, reset);
          detail.append(
            el('h3', '', item.title ?? item.id!),
            el(
              'p',
              'kext-profile',
              (selection ? String(item.info?.customLabel ?? '自选文件') : '内置配置') + ' · ' + name,
            ),
            el('p', 'kext-description', item.description ?? ''),
            actions,
          );
        }
        const props = (e.manifest.contributes.configuration || []).filter((i) => i.type !== 'file');
        for (const cfg of props) {
          const input = el('input', cfg.type === 'boolean' ? '' : 'settings-input');
          input.value = String(e.info.settings[cfg.id!] ?? '');
          input.type = cfg.type === 'number' ? 'number' : cfg.type === 'boolean' ? 'checkbox' : 'text';
          input.checked = !!e.info.settings[cfg.id!];
          input.onchange = () =>
            void run(async () => {
              e.info.settings[cfg.id!] =
                cfg.type === 'number'
                  ? Number(input.value)
                  : cfg.type === 'boolean'
                    ? input.checked
                    : input.value;
              await reg.refresh();
              await reg.emit('onDidChangeConfiguration', { key: cfg.id }, undefined, e);
            });
          if (profiles.length && cfg.type === 'boolean') {
            const row = el('label', 'kext-profile-option');
            row.append(input, el('span', '', cfg.title || cfg.id));
            detail.append(row, el('p', 'kext-description', cfg.description ?? ''));
          } else {
            detail.append(el('h3', '', cfg.title || cfg.id), input);
          }
        }
        if (!props.length && !profiles.length) {
          detail.append(el('p', '', '该扩展没有配置项。'));
        }
      } else if (page === '权限') {
        detail.append(
          el('p', '', '发布者指纹  ' + (e.info.signer || '未签名')),
          el('p', '', e.info.grants.join('  ·  ')),
          el('p', '', '禁用会立即停止授权能力。更新增加权限会重新请求确认。'),
        );
      } else if (page === '版本') {
        detail.append(
          el('p', '', '当前版本  ' + m.version),
          el('p', '', '可回退版本  ' + (e.info.previous?.manifest.version || '无')),
          el('p', '', 'SHA-256  ' + e.info.digest),
        );
      } else if (page === '日志') {
        detail.append(
          el('p', '', e.calls + ' 次执行 · 最近 ' + e.lastMS.toFixed(1) + ' ms · 当前任务 ' + e.running),
          el('pre', '', e.logs.map((l) => l.time + ' ' + l.message).join('\n') || '暂无日志'),
          button('刷新日志', render),
        );
      } else {
        for (const [key, values] of Object.entries(e.manifest.contributes)) {
          detail.append(el('h3', '', key));
          for (const item of values) {
            detail.append(el('p', '', item.title || item.command || item.id));
            if (key === 'validators') {
              requiredControl(e, item);
            }
          }
        }
      }
    }
    if (!rows.length) {
      const empty = el('div', 'kext-empty');
      empty.append(
        icon(Blocks),
        el('h2', '', search.value ? '没有匹配项' : tab === 'installed' ? '安装第一个扩展' : '浏览扩展目录'),
        el(
          'p',
          '',
          tab === 'installed'
            ? '从本地 .kaext 文件安装，或在「浏览」中选择在线扩展。'
            : '点击刷新读取配置的目录。离线安装无需连接网络。',
        ),
        button(
          tab === 'market' ? '刷新目录' : '从文件安装',
          tab === 'market' ? () => run(refresh) : local,
          'primary',
          Download,
        ),
      );
      detail.append(empty);
    }
  }
  function requiredControl(e: Installed, item: Item) {
    const p = reg.engine?.activeProject;
    if (!p) {
      return;
    }
    const id = keyOf(e.id, item.id!);
    const checks = new Set(p.extensions?.requiredChecks);
    const field = el('label');
    const input = el('input');
    input.type = 'checkbox';
    input.checked = checks.has(id);
    input.onchange = () =>
      void run(async () => {
        if (input.checked) {
          checks.add(id);
        } else {
          checks.delete(id);
        }
        await reg.engine!.execute('kap_project_update', {
          projectId: p.id,
          expectedRevision: p.revision,
          changes: { extensions: { ...p.extensions, requiredChecks: [...checks] } },
        });
      });
    field.append(input, ' 设为当前工程必检');
    detail.append(field);
  }
  render();
  open('扩展中心', root, 940, 'extensions');
  if (initial === 'install') {
    local();
  }
  return { root, render };
}
