import { chooseNativeSave, hostRequest, nativeHost, writeOutput } from '../bridge/desktop';
import { flushDiagnosticLogs, getDiagnosticEvents, type ClientLogEvent } from '../diagnostics/client-log';
import './diagnostic-panel.css';

export function createDiagnosticPanel(initialFilter = 'all') {
  const panel = document.createElement('section');
  panel.className = 'diagnostic-panel';
  panel.innerHTML = [
    '<p class="diagnostic-directory"></p>',
    '<div class="diagnostic-actions">',
    '<button data-log-refresh>刷新</button>',
    '<select data-log-level aria-label="日志级别">',
    '<option value="all">全部级别</option>',
    '<option value="error">错误</option>',
    '<option value="warn">警告与错误</option></select>',
    '<button data-log-export>导出日志 ZIP…</button>',
    '<span role="status"></span></div>',
    '<div class="diagnostic-rows" role="log" aria-label="诊断日志"></div>',
  ].join('');
  let entries: ClientLogEvent[] = [];
  let busy = false;
  const status = panel.querySelector<HTMLElement>('[role=status]')!;
  const rows = panel.querySelector<HTMLElement>('.diagnostic-rows')!;
  const directory = panel.querySelector<HTMLElement>('.diagnostic-directory')!;
  const level = panel.querySelector<HTMLSelectElement>('select')!;
  level.value = initialFilter;
  const show = () => {
    const filtered = entries.filter(
      (entry) =>
        level.value === 'all' ||
        (level.value === 'error' && entry.level === 'error') ||
        (level.value === 'warn' && ['warn', 'error'].includes(entry.level)),
    );
    rows.replaceChildren();
    for (const entry of [...filtered].reverse()) {
      const row = document.createElement('div');
      row.className = 'diagnostic-row';
      row.dataset.level = entry.level;
      const title = document.createElement('b');
      title.textContent = `${new Date(entry.timestamp).toLocaleString()} · ${entry.level.toUpperCase()} · ${entry.category}/${entry.event}`;
      const text = document.createElement('p');
      text.textContent = entry.message || '';
      const detail = document.createElement('pre');
      detail.textContent = entry.context ? JSON.stringify(entry.context, null, 2) : '';
      row.append(title, text, detail);
      rows.append(row);
    }
    if (!filtered.length) {
      rows.textContent = '没有符合条件的记录。';
    }
  };
  const refresh = async () => {
    if (busy) {
      return;
    }
    busy = true;
    status.textContent = '读取中…';
    try {
      await flushDiagnosticLogs();
      if (nativeHost()?.logDir) {
        const result = await hostRequest<{ directory: string; events: ClientLogEvent[] }>(
          '/__kap/diagnostics?limit=300',
        );
        entries = result.events;
        directory.textContent = result.directory;
      } else {
        entries = getDiagnosticEvents();
        directory.textContent = nativeHost()
          ? '请重新打开已更新的客户端以启用日志落盘。'
          : '浏览器模式：当前会话日志；桌面客户端会自动保存并轮转。';
      }
      show();
      status.textContent = `最近 ${entries.length} 条`;
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
    }
  };
  level.onchange = show;
  panel.querySelector<HTMLButtonElement>('[data-log-refresh]')!.onclick = () => {
    void refresh();
  };
  const exportButton = panel.querySelector<HTMLButtonElement>('[data-log-export]')!;
  exportButton.disabled = !nativeHost()?.logDir;
  exportButton.onclick = () => {
    void (async () => {
      if (busy) {
        return;
      }
      busy = true;
      exportButton.disabled = true;
      try {
        const chosen = await chooseNativeSave('KaPluginEditor-logs.zip');
        if (!chosen) {
          status.textContent = '已取消';
          return;
        }
        if (!/\.zip$/i.test(chosen)) {
          throw new Error('日志包应保存为 .zip 文件');
        }
        status.textContent = '收集并保存日志…';
        await flushDiagnosticLogs();
        const host = nativeHost()!;
        const response = await fetch(new URL('/__kap/diagnostics/export', host.baseUrl), {
          headers: { Authorization: `Bearer ${host.token}` },
        });
        if (!response.ok) {
          throw new Error('日志打包失败');
        }
        const blob = await response.blob();
        if (blob.type !== 'application/zip') {
          throw new Error('日志服务返回了错误的文件格式');
        }
        await writeOutput(blob, 'KaPluginEditor-logs.zip', { outputPath: chosen, overwrite: true });
        status.textContent = '日志包已保存';
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : String(error);
      } finally {
        busy = false;
        exportButton.disabled = false;
      }
    })();
  };
  void refresh();
  return panel;
}
