import './local-tools-panel.css';

export type LocalToolsConnection = 'connecting' | 'ready' | 'busy' | 'offline';
export interface LocalToolsPanelState {
  mode: 'desktop' | 'browser';
  connection: LocalToolsConnection;
  toolCount: number;
  detail?: string;
  executablePath?: string;
  dataDir?: string;
  exportDir?: string;
}
export interface LocalToolsPanelOptions {
  state: LocalToolsPanelState;
  onReconnect?: () => Promise<void>;
  onPaths?: () => void;
  onCopyConfig?: (configuration: string) => Promise<void>;
}
export interface LocalToolsPanel {
  element: HTMLElement;
  update(state: LocalToolsPanelState): void;
  dispose(): void;
}

export const LOCAL_TOOLS_DIALOG_WIDTH = 540;
const defaultExecutable = 'KaPluginEditor.exe';
export function localToolsConfiguration(
  state: Pick<LocalToolsPanelState, 'executablePath' | 'dataDir'>,
  format: 'toml' | 'json' = 'toml',
): string {
  const command = (state.executablePath || defaultExecutable).replaceAll('\\', '/');
  const args = state.dataDir ? ['--mcp', '--data-dir', state.dataDir.replaceAll('\\', '/')] : ['--mcp'];
  if (format === 'json') {
    return JSON.stringify({ mcpServers: { kaplugin_editor: { command, args } } }, null, 2);
  }
  return `[mcp_servers.kaplugin_editor]\ncommand = ${JSON.stringify(command)}\nargs = ${JSON.stringify(args)}\nstartup_timeout_sec = 30\ntool_timeout_sec = 300`;
}

/** Content only. The caller owns the window, its positioning and its close button. */
export function createLocalToolsPanel(options: LocalToolsPanelOptions): LocalToolsPanel {
  let state = { ...options.state };
  let format: 'toml' | 'json' = 'toml';
  let disposed = false;
  let reconnecting = false;
  const element = document.createElement('section');
  element.className = 'kap-local-tools';
  element.setAttribute('aria-label', '本地工具连接与配置');
  element.innerHTML = [
    `<div class="kap-local-tools__status-row">`,
    `<span class="kap-local-tools__status" role="status" aria-live="polite"><i aria-hidden="true"></i>`,
    `<span data-role="status"></span></span>`,
    `<span class="kap-local-tools__count" data-role="count"></span></div>\n`,
    `    <p class="kap-local-tools__description" data-role="description"></p>\n`,
    `    <p class="kap-local-tools__detail" data-role="detail" hidden></p>\n`,
    `    <div class="kap-local-tools__config-heading">`,
    `<span>连接配置</span>`,
    `<div class="kap-local-tools__formats" role="group" aria-label="配置格式">`,
    `<button type="button" data-format="toml" aria-pressed="true">Codex · TOML</button>`,
    `<button type="button" data-format="json" aria-pressed="false">通用 JSON</button></div></div>\n    `,
    `<pre class="kap-local-tools__config" tabindex="0" aria-label="可复制的 MCP 连接配置">`,
    `<code data-role="configuration"></code></pre>\n`,
    `    <dl class="kap-local-tools__metadata">`,
    `<div data-role="program-row">`,
    `<dt>MCP 程序</dt>`,
    `<dd data-role="program"></dd></div>`,
    `<div>`,
    `<dt>默认导出</dt>`,
    `<dd data-role="exports"></dd></div></dl>\n`,
    `    <p class="kap-local-tools__hint">先打开编辑器，再从 AI 客户端调用工具。断线后的操作不会自动重放。</p>\n`,
    `    <div class="kap-local-tools__actions">`,
    `<span class="kap-local-tools__feedback" data-role="feedback" role="status" aria-live="polite"></span>`,
    `<button type="button" class="kap-local-tools__button" data-action="copy">复制配置</button>`,
    `<button type="button" class="kap-local-tools__button kap-local-tools__button--reconnect" data-action="reconnect">重新连接</button></div>`,
  ].join('');

  const find = <T extends HTMLElement = HTMLElement>(selector: string) => element.querySelector<T>(selector)!;
  const text = (role: string, value: string) => {
    find(`[data-role="${role}"]`).textContent = value;
  };
  const reconnect = find<HTMLButtonElement>('[data-action="reconnect"]');
  const copy = find<HTMLButtonElement>('[data-action="copy"]');
  if (options.onPaths && state.mode === 'desktop') {
    const paths = document.createElement('button');
    paths.className = 'kap-local-tools__button';
    paths.type = 'button';
    paths.dataset.action = 'app-paths';
    paths.textContent = '配置路径…';
    paths.onclick = options.onPaths;
    copy.before(paths);
  }
  const formatButtons = [...element.querySelectorAll<HTMLButtonElement>('[data-format]')];
  function feedback(message: string, error = false) {
    text('feedback', message);
    find('[data-role="feedback"]').classList.toggle('is-error', error);
  }
  function render() {
    if (disposed) {
      return;
    }
    const connection = state.mode === 'browser' ? 'browser' : state.connection;
    element.dataset.connection = connection;
    text(
      'status',
      {
        browser: '浏览器模式',
        ready: '本地工具 · 就绪',
        connecting: '本地工具 · 连接中',
        busy: 'AI 操作中',
        offline: '本地工具 · 已断开',
      }[connection],
    );
    text(
      'count',
      `${Math.max(0, Math.trunc(Number.isFinite(state.toolCount) ? state.toolCount : 0))} 个工具`,
    );
    text(
      'description',
      state.mode === 'desktop'
        ? '在 AI 客户端添加 STDIO MCP，使用下方配置连接当前编辑器。'
        : '浏览器版尚未连接本机服务。请打开桌面客户端后使用本地工具。',
    );
    const detail = find('[data-role="detail"]');
    detail.textContent = state.detail || '';
    detail.hidden = !state.detail;
    text('configuration', localToolsConfiguration(state, format));
    text('program', state.executablePath || defaultExecutable);
    find('[data-role="program-row"]').hidden = state.mode !== 'desktop';
    text('exports', state.exportDir || '%LOCALAPPDATA%\\KaPluginEditor\\exports');
    reconnect.disabled =
      state.mode !== 'desktop' ||
      !options.onReconnect ||
      reconnecting ||
      state.connection === 'busy' ||
      state.connection === 'connecting';
    reconnect.textContent =
      state.mode === 'desktop' && (reconnecting || state.connection === 'connecting')
        ? '正在连接…'
        : '重新连接';
    reconnect.title =
      state.mode !== 'desktop'
        ? '请先打开桌面客户端'
        : state.connection === 'busy'
          ? '当前操作完成后可重新连接'
          : '重新建立编辑器工具连接';
    for (const button of formatButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.format === format));
    }
  }

  copy.onclick = async () => {
    if (disposed) {
      return;
    }
    const configuration = localToolsConfiguration(state, format);
    try {
      await (options.onCopyConfig
        ? options.onCopyConfig(configuration)
        : navigator.clipboard.writeText(configuration));
      if (!disposed) {
        feedback('已复制');
      }
    } catch {
      if (disposed) {
        return;
      }
      const range = element.ownerDocument.createRange();
      range.selectNodeContents(find('[data-role="configuration"]'));
      const selection = element.ownerDocument.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      find('pre').focus();
      feedback('请按 Ctrl+C 复制已选中的配置');
    }
  };
  reconnect.onclick = async () => {
    if (disposed || reconnect.disabled || !options.onReconnect) {
      return;
    }
    reconnecting = true;
    state = { ...state, connection: 'connecting' };
    feedback('');
    render();
    try {
      await options.onReconnect();
      if (!disposed && state.connection === 'connecting') {
        feedback('已发起连接，等待客户端回应');
      }
    } catch (error) {
      if (!disposed) {
        const message = error instanceof Error ? error.message : '连接未成功，请检查客户端是否仍在运行';
        state = { ...state, connection: 'offline', detail: message };
        feedback('连接失败', true);
      }
    } finally {
      reconnecting = false;
      render();
    }
  };
  for (const button of formatButtons) {
    button.onclick = () => {
      format = button.dataset.format === 'json' ? 'json' : 'toml';
      feedback('');
      render();
    };
  }
  render();
  return {
    element,
    update(next) {
      state = { ...next };
      render();
    },
    dispose() {
      disposed = true;
      copy.onclick = null;
      reconnect.onclick = null;
      for (const button of formatButtons) {
        button.onclick = null;
      }
    },
  };
}
