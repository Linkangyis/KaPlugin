/** Final packaged Windows/WebView2 application validation through its own local CDP endpoint.
 * Only the test process receives debugging arguments. No global environment/config changes.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const position = process.argv.indexOf('--executable');
const executable = path.resolve(
  position < 0 ? String.raw`D:\XListCom\KaPluginUserApp\KaPluginEditor.exe` : process.argv[position + 1],
);
const runID = new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex');
const runDir = path.join(root, 'tmp', 'native-ui', runID);
const dataDir = path.join(runDir, 'data');
const reportPath = path.join(runDir, 'native-ui-report.json');
const connections = [];
const report = {
  startedAt: new Date().toISOString(),
  executable,
  runDir,
  dataDir,
  passed: false,
  checks: [],
  screenshots: [],
  sessions: [],
  browserErrors: [],
  consoleErrors: [],
};
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const check = (name, detail) => {
  report.checks.push({ name, passed: true, ...(detail === undefined ? {} : { detail }) });
  console.log('PASS ' + name);
};
const sessions = [];
let portGuard;
let failure;
function inspectFrames(
  session,
  mainMaximized = false,
  panelMaximized = null,
  { count = panelMaximized === null ? 0 : 1, messages = 0, raise = false } = {},
) {
  const args = [
    '-NoProfile',
    '-File',
    path.join(root, 'scripts', 'inspect-window-frame.ps1'),
    '-HostProcess',
    String(session.child.pid),
  ];
  if (raise) {
    args.push('-RaiseEditor');
  }
  const frames = JSON.parse(
    execFileSync('pwsh.exe', args, { windowsHide: true, encoding: 'utf8' }).replace(/^\uFEFF/, ''),
  );
  (report.nativeFrames ??= []).push(frames);
  assert.equal(
    frames.filter((item) => item.role === 'KaPluginEditor.Main').length,
    1,
    'expected one native editor frame',
  );
  assert.equal(frames.length, count + 1, 'unexpected top-level window count');
  const editor = frames.find((frame) => frame.role === 'KaPluginEditor.Main');
  assert.equal(frames.at(-1).handle, editor.handle, 'a visible popup is behind the main window');
  assert.equal(
    frames.filter((frame) => frame.role === 'KaPluginEditor.Panel' && !frame.minimizeBox).length,
    messages,
  );
  for (const frame of frames) {
    const detail = JSON.stringify(frame);
    const main = frame === editor;
    assert.equal(frame.owner, main ? 0 : editor.handle, detail);
    assert.equal(frame.topmost, false, detail);
    assert.equal(frame.minimizeBox, frame.maximizeBox, detail);
    if (main) {
      assert.equal(frame.maximizeBox, true, detail);
    }
    assert.equal(frame.caption, false, detail);
    assert.equal(frame.popup, true, detail);
    assert.equal(frame.resize, true, detail);
    assert.equal(
      frame.maximized,
      frame.role === 'KaPluginEditor.Main' ? mainMaximized : panelMaximized,
      detail,
    );
    if (frame.maximized) {
      // The visible client fills rcWork on the current monitor. An auto-hide
      // appbar can reserve up to two physical pixels to reveal itself.
      const gaps = frame.work.map((edge, i) => (frame.content[i] - edge) * (i < 2 ? 1 : -1));
      assert.ok(
        gaps.every((gap, i) => gap >= 0 && gap <= (frame.work[i] === frame.screen[i] ? 2 : 0)),
        detail,
      );
      assert.deepEqual(frame.windowRect, frame.content, detail);
    } else {
      assert.equal(frame.top, 0, detail);
    }
    assert.equal(frame.closeHit, 1, detail); // HTCLIENT, never HTCLOSE
    if (!frame.maximized) {
      assert.equal(frame.leftHit, 10, detail); // HTLEFT
      assert.equal(frame.rightHit, 11, detail); // HTRIGHT
    }
  }
  return frames;
}
async function reactivateOwner(session, expected) {
  // CDP clicks can focus the page while its top-level HWND is still inactive.
  // Exercise the actual native focus handler on this isolated test instance.
  const response = await fetch(session.info.baseUrl + '/__kap/focus', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + session.info.token, 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(response.status, 200);
  const frames = inspectFrames(session, false, false, expected);
  if (!frames.at(-1).foreground) {
    // Windows may keep another program active. Explicitly try raising the
    // editor HWND anyway and verify the complete native z-order a second time.
    const raised = inspectFrames(session, false, false, { ...expected, raise: true });
    assert.equal(raised.at(-1).handle, frames.at(-1).handle);
    report.nonActivatingRaises = (report.nonActivatingRaises ?? 0) + 1;
  }
}
async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
async function waitUntil(callback, message, timeout = 30000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      const result = await callback();
      if (result) {
        return result;
      }
    } catch (error) {
      last = error;
    }
    await delay(100);
  }
  throw new Error(message + (last ? ' · ' + last.message : ''));
}
async function screenshot(session, name) {
  const target = path.join(runDir, name + '.png');
  await session.page.screenshot({ path: target, fullPage: true });
  report.screenshots.push(target);
}
async function launch() {
  const cdpPort = await freePort();
  const child = spawn(executable, ['--data-dir', dataDir], {
    cwd: path.dirname(executable),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-address=127.0.0.1 --remote-debugging-port=${cdpPort}`,
    },
  });
  const session = { child, cdpPort, stderr: '', browser: null, page: null, info: null };
  sessions.push(session);
  child.stderr.on('data', (data) => (session.stderr += data.toString()));
  child.stdout.on('data', () => {});
  await waitUntil(async () => {
    if (child.exitCode !== null) {
      throw new Error('Native process exited ' + child.exitCode);
    }
    const response = await fetch(`http://127.0.0.1:${cdpPort}/json/version`);
    return response.ok;
  }, 'WebView2 CDP endpoint did not start');
  session.browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
  session.info = await waitUntil(async () => {
    const info = JSON.parse(await fs.readFile(path.join(dataDir, 'session.json'), 'utf8'));
    return info.pid === child.pid ? info : null;
  }, 'Native host discovery missing');
  session.page = await waitUntil(
    () =>
      session.browser
        .contexts()
        .flatMap((context) => context.pages())
        .find((page) => page.url().startsWith(session.info.baseUrl)),
    'Product page not found in WebView2',
  );
  session.page.on('pageerror', (error) => report.browserErrors.push(error.message));
  session.page.on('console', (message) => {
    if (message.type() === 'error') {
      report.consoleErrors.push({ text: message.text(), location: message.location() });
    }
  });
  session.page.setDefaultTimeout(15000);
  await session.page.waitForFunction(
    () => !!window.kapEditor?.execute && typeof window.kapHostWindowCommand === 'function',
  );
  await session.page.locator('#startup-loading').waitFor({ state: 'detached', timeout: 30000 });
  await waitUntil(async () => {
    const response = await fetch(session.info.baseUrl + '/__kap/status', {
      headers: { Authorization: 'Bearer ' + session.info.token },
    });
    const status = await response.json();
    return status.frontendConnected;
  }, 'Native frontend did not connect');
  const nativeBindings = await session.page.evaluate(() => ({
    close: typeof window.kapHostCloseApproved,
    window: typeof window.kapHostWindowCommand,
    save: typeof window.kapHostChooseSave,
    userAgent: navigator.userAgent,
  }));
  assert.equal(nativeBindings.close, 'function');
  assert.equal(nativeBindings.window, 'function');
  assert.equal(nativeBindings.save, 'function');
  report.sessions.push({ pid: child.pid, baseUrl: session.info.baseUrl, cdpPort, nativeBindings });
  return session;
}
async function state(session) {
  return session.page.evaluate(() => window.kapEditor.state);
}
async function inspectLoadingFrame(session) {
  // Reload this disposable instance with the editor bundle held back.
  // The first-party splash can run, but neither the editor nor MCP is ready.
  const page = session.page;
  let unblock;
  const gate = new Promise((resolve) => {
    unblock = resolve;
  });
  const matcher = '**/assets/index-*.js';
  const intercept = async (route) => {
    await gate;
    await route.continue();
  };
  await page.route(matcher, intercept, { times: 1 });
  try {
    await page.reload({ waitUntil: 'commit' });
    await page.locator('.startup-window [aria-label=关闭]').waitFor();
    assert.equal(await page.evaluate(() => typeof window.kapEditor), 'undefined');
    inspectFrames(session);
    // page.screenshot waits for document.fonts.ready, which can require the
    // held module. Capture the already-painted WebView surface directly.
    const cdp = await page.context().newCDPSession(page);
    try {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const target = path.join(runDir, '00-loading-frame.png');
      await fs.writeFile(target, Buffer.from(data, 'base64'));
      report.screenshots.push(target);
    } finally {
      await cdp.detach();
    }
  } finally {
    unblock();
  }
  await page.waitForFunction(() => !!window.kapEditor?.execute);
  await page.locator('#startup-loading').waitFor({ state: 'detached' });
  await page.unroute(matcher, intercept);
  await page.waitForFunction(() =>
    document.querySelector('#connection-status')?.textContent.includes('已连接'),
  );
  check('The native window has no system caption before the editor or MCP initializes');
}
async function readRecovery(session) {
  const response = await fetch(session.info.baseUrl + '/__kap/recovery', {
    headers: { Authorization: 'Bearer ' + session.info.token },
  });
  assert.equal(response.status, 200);
  return response.json();
}
// WebView2 swaps in the new controller when resolving NewWindowRequested.
// Discover the new target from this test process, never a user browser.
async function openPanel(session, selector, title, origin = session.page, message = false) {
  const endpoint = 'http://127.0.0.1:' + session.cdpPort;
  await origin.locator(selector).first().click();
  const target = await waitUntil(async () => {
    const list = await (await fetch(endpoint + '/json/list')).json();
    return list.find((item) => item.url.startsWith('about:blank#kap-') && item.title.includes(title));
  }, 'Missing child WebView2 ' + title);
  const browser = await chromium.connectOverCDP(endpoint);
  connections.push(browser);
  const panel = await waitUntil(
    () =>
      browser
        .contexts()
        .flatMap((c) => c.pages())
        .find((p) => p.url() === target.url),
    'Missing CDP panel',
  );
  panel.on('pageerror', (e) => report.browserErrors.push(e.message));
  panel.setDefaultTimeout(12000);
  await panel.locator('.panel-caption [data-window="close"]').waitFor();
  const buttons = await panel
    .locator('.panel-caption button')
    .evaluateAll((els) => els.map((el) => el.dataset.window));
  assert.deepEqual(buttons, message ? ['close'] : ['minimize', 'maximize', 'close']);
  assert.equal(await panel.locator('dialog header').first().isVisible(), false);
  assert.equal(await panel.evaluate(() => !!window.kapEditor || !!window.__KAP_HOST__), false);
  return panel;
}
async function finish(panel, selector) {
  await panel
    .locator(selector)
    .click()
    .catch((error) => {
      if (!/closed|destroyed/i.test(error.message)) {
        throw error;
      }
    });
  await waitUntil(() => panel.isClosed(), 'Child window should close');
}
async function requestClose(session) {
  const panel = await openPanel(
    session,
    '.native-controls [data-window="close"]',
    '退出编辑器',
    session.page,
    true,
  );
  for (const choice of ['save', 'discard', 'cancel']) {
    await panel.locator('[data-choice="' + choice + '"]').waitFor();
  }
  return panel;
}
async function discardAndClose(session) {
  const panel = await requestClose(session);
  const exited = once(session.child, 'exit');
  await panel
    .locator('.save-confirmation[open] [data-choice="discard"]')
    .click()
    .catch((error) => {
      if (!/closed|destroyed/i.test(error.message)) {
        throw error;
      }
    });
  const [code] = await Promise.race([
    exited,
    delay(10000).then(() => {
      throw new Error('Native window did not exit after explicit confirmation');
    }),
  ]);
  assert.equal(code, 0);
  await session.browser.close().catch(() => {});
}

try {
  await fs.access(executable);
  await fs.access(path.join(path.dirname(executable), 'static', 'tool-catalog.json'));
  await fs.mkdir(runDir, { recursive: true });
  const first = await launch();
  check('Final packaged EXE opens its real WebView2 with native window/save/close bindings');
  await inspectLoadingFrame(first);
  inspectFrames(first);
  check('Startup loading overlay is removed only after the editor becomes ready');
  const tools = await openPanel(first, '#connection-status', '本地工具');
  await tools.locator('[data-format=json]').click();
  assert.match(await tools.locator('code').textContent(), /mcpServers/);
  const original = await tools.evaluate(() => [innerWidth, innerHeight]);
  inspectFrames(first, false, false);
  await tools.locator('#output-body').click({ button: 'right', position: { x: 25, y: 45 } });
  await tools.locator('.kap-context-menu').waitFor();
  await tools.keyboard.press('Escape');
  assert.equal(await tools.locator('.kap-context-menu').count(), 0);
  await tools.locator('.window-drag').dblclick({ position: { x: 90, y: 15 } });
  await tools.locator('[data-window=restore]').waitFor();
  inspectFrames(first, false, true);
  await tools.locator('.window-drag').dblclick({ position: { x: 90, y: 15 } });
  await tools.locator('[data-window=maximize]').waitFor();
  await tools.waitForFunction((size) => innerWidth === size[0] && innerHeight === size[1], original);
  await tools.locator('[data-window=maximize]').click();
  await tools.locator('[data-window=restore]').waitFor();
  assert.ok((await tools.evaluate(() => innerWidth)) > original[0]);
  await tools.locator('[data-window=restore]').click();
  await tools.locator('[data-window=maximize]').waitFor();
  await tools.waitForFunction((size) => innerWidth === size[0] && innerHeight === size[1], original);
  await first.page.evaluate(() => {
    window.panelStates = [];
    window.addEventListener('kap-host-panel', (e) => {
      if (e.detail.event === 'state') {
        window.panelStates.push(e.detail.state);
      }
    });
  });
  await tools.locator('[data-window=minimize]').click();
  await first.page.waitForFunction(() => window.panelStates.at(-1)?.minimized);
  await first.page.locator('#connection-status').click();
  await first.page.waitForFunction(() => window.panelStates.at(-1)?.minimized === false);
  const draft = await openPanel(first, '.document-tab-add', '新建卡纸');
  await draft.locator('input[name=name]').fill('不要提交');
  await finish(draft, '.native-controls [data-window=close]');
  assert.ok(!(await state(first)).projects.some((p) => p.name === '不要提交'));
  assert.equal(tools.isClosed(), false);
  await screenshot({ page: tools }, '00-native-tools');
  const preferences = await openPanel(first, '[data-action=app-paths]', '应用配置', tools);
  await first.page.bringToFront();
  await first.page.locator('#part-search').click();
  await reactivateOwner(first, { count: 2 });
  await first.page.evaluate(() => window.kapHostWindowCommand('minimize'));
  await waitUntil(
    () => first.page.evaluate(async () => !!(await window.kapHostWindowCommand('ready')).minimized),
    'owner did not minimize',
  );
  await first.page.evaluate(() => window.kapHostWindowCommand('restore'));
  await waitUntil(
    () => first.page.evaluate(async () => !(await window.kapHostWindowCommand('ready')).minimized),
    'owner did not restore',
  );
  inspectFrames(first, false, false, { count: 2 });
  check(
    'Two independent tools remain above the main frame when returning to the editor without global topmost',
  );
  const exportsDir = path.join(runDir, '分类导出');
  const imagesDir = path.join(runDir, '图片预览');
  const recoveryDir = path.join(runDir, '恢复文件');
  const profileDir = path.join(runDir, '新环境');
  await preferences.locator('input[name=export]').fill('relative');
  await preferences.locator('[data-save]').click();
  await preferences.locator('[role=status].error').waitFor();
  assert.equal(await tools.locator('[data-role=exports]').textContent(), path.join(dataDir, 'exports'));
  await preferences.locator('input[name=export]').fill(exportsDir);
  await preferences.locator('input[name=executable]').fill(executable);
  await preferences.locator('[data-category="1"]').click();
  await preferences.locator('input[name=image]').fill(imagesDir);
  await preferences.locator('[data-category="2"]').click();
  await preferences.locator('input[name=profile]').fill(profileDir);
  await preferences.locator('input[name=workspace]').fill(recoveryDir);
  await preferences.locator('[data-save]').click();
  await preferences.waitForFunction(() =>
    document.querySelector('[role=status]').textContent.includes('已应用'),
  );
  assert.equal(await tools.locator('[data-role=exports]').textContent(), exportsDir);
  const config = JSON.parse(await tools.locator('code').textContent()).mcpServers.kaplugin_editor;
  assert.equal(config.command, executable.replaceAll('\\', '/'));
  assert.deepEqual(config.args, ['--mcp', '--data-dir', dataDir.replaceAll('\\', '/')]);
  await preferences.locator('[data-category="0"]').click();
  await screenshot({ page: preferences }, '00-native-paths');
  await finish(preferences, '[data-window=close]');
  check('Path validation protects old preferences and valid changes update the open MCP panel');
  await finish(tools, '.native-controls [data-window=close]');
  check(
    'Independent Go-framed WebViews minimize, refocus and restore. Closing a draft leaves other windows intact',
  );
  await first.page.locator('[data-kap-menu=production]').click();
  await first.page.locator('[data-action=stock-manage]:visible').click();
  const addStock = await openPanel(first, '#properties [data-action=stock-create]', '新增生产板材');
  await finish(addStock, '#dialog-form button[type=submit]');
  await first.page.waitForFunction(() => !!document.querySelector('#stock-inspect')?.value);
  const stockPrompt = await openPanel(
    first,
    '#properties [data-action=stock-delete]',
    '删除生产板材',
    first.page,
    true,
  );
  inspectFrames(first, false, false, { messages: 1 });
  await finish(stockPrompt, '#dialog-cancel');
  assert.equal(await first.page.evaluate(() => window.kapEditor.engine.activeProject.stocks.length), 1);
  // The child target can close before Windows returns input to the owner.
  await first.page.bringToFront();
  await first.page.locator('#part-search').click();
  await first.page.evaluate(() => window.kapHostWindowCommand('minimize'));
  await waitUntil(
    () => first.page.evaluate(async () => !!(await window.kapHostWindowCommand('ready')).minimized),
    'test host was not minimized',
  );
  try {
    const loaded = await first.page.evaluate(() =>
      window.kapEditor.execute('kap_load_example', { preset: 'gear-rack' }),
    );
    assert.ok(loaded.partCount > 0);
    assert.equal(
      await first.page.evaluate(async () => !!(await window.kapHostWindowCommand('ready')).minimized),
      true,
    );
    check('Staged rack construction completes with the native editor minimized');
  } finally {
    await first.page.evaluate(() => window.kapHostWindowCommand('restore'));
    await waitUntil(
      () => first.page.evaluate(async () => !(await window.kapHostWindowCommand('ready')).minimized),
      'test host did not restore',
    );
  }
  await first.page.locator('[data-right=g2-mechanics]').click();
  const rackPrompt = await openPanel(
    first,
    '[data-g2-action=delete][data-g2-kind=rack]',
    '删除',
    first.page,
    true,
  );
  inspectFrames(first, false, false, { messages: 1 });
  await finish(rackPrompt, '[data-window=close]');
  assert.equal(await first.page.locator('[data-g2-action=delete][data-g2-kind=rack]').count(), 1);
  check('Stock and mechanism delete prompts offer only close and cancellation preserves the objects');
  const create = await openPanel(first, '.document-tab-add', '新建卡纸');
  await create.locator('input[name=name]').fill('原生客户端重启恢复玩具');
  await finish(create, '#dialog-form button[type=submit]');
  await first.page.waitForFunction(
    () => window.kapEditor.engine.activeProject?.name === '原生客户端重启恢复玩具',
  );
  const rectangle = await openPanel(first, '[data-action="add-rectangle"]:visible', '新建矩形卡纸');
  await rectangle.locator('input[name=name]').fill('自动恢复卡纸');
  await rectangle.locator('input[name=width]').fill('92');
  await rectangle.locator('input[name=height]').fill('58');
  await finish(rectangle, '#dialog-form button[type=submit]');
  await waitUntil(async () => {
    const current = await state(first);
    return current.projects.find((project) => project.id === current.activeProjectId)?.parts.length === 1;
  }, 'UI-created panel missing');
  const baseline = await state(first);
  const project = baseline.projects.find((project) => project.id === baseline.activeProjectId);
  const projectId = project.id;
  const partId = project.parts[0].id;
  assert.equal(project.name, '原生客户端重启恢复玩具');
  assert.equal(project.parts[0].name, '自动恢复卡纸');
  assert.equal(project.parts[0].thickness, 2);
  await first.page.evaluate(
    async ({ projectId, partId }) => {
      await window.kapEditor.execute('kap_part_update', {
        projectId,
        partId,
        changes: { notes: '本机窗口创建，跨端口恢复验收' },
      });
      await window.kapEditor.execute('kap_part_transform', {
        projectId,
        partId,
        position: [12, 29, 5],
        rotation: [0, 0, 15],
      });
      window.kapEditor.viewport.fit();
    },
    { projectId, partId },
  );
  const expected = await state(first);
  report.expectedProject = expected.projects.find((project) => project.id === projectId);
  await waitUntil(async () => {
    const recovery = await readRecovery(first);
    return (
      recovery.snapshot?.workspace?.projects.find((project) => project.id === projectId)?.revision ===
      report.expectedProject.revision
    );
  }, 'Debounced recovery was not persisted');
  check('A new toy is created and changed in the native UI; host recovery persists the workspace');
  const exported = await first.page.evaluate(async (id) => {
    const app = window.kapEditor;
    return [
      (await app.execute('kap_export_bom', { projectId: id })).path,
      (await app.execute('kap_export_image', { projectId: id, width: 480, height: 320 })).path,
    ];
  }, projectId);
  for (const [i, dir] of [exportsDir, imagesDir].entries()) {
    assert.equal(path.dirname(exported[i]), dir);
    assert.ok((await fs.stat(exported[i])).size > 0);
  }
  check('Default output and a per-format override write CSV and PNG to distinct chosen directories');
  await first.page.locator('[data-space="local"]').click();
  await first.page.waitForFunction(() => window.kapEditor.state.view.space === 'local');
  await first.page.locator('[data-space="world"]').click();
  await first.page.waitForFunction(() => window.kapEditor.state.view.space === 'world');
  await first.page.locator('#show-transform').uncheck();
  await first.page.waitForFunction(() => window.kapEditor.state.view.showTransform === false);
  await first.page.locator('#show-transform').check();
  await first.page.waitForFunction(() => window.kapEditor.state.view.showTransform === true);
  check('Native toolbar switches world/local coordinates and hides/restores transform controls');
  await first.page.locator('[data-right="texture"]').click();
  await first.page.locator('button[data-texture-side="front"]').waitFor();
  await first.page.locator('button[data-texture-side="back"]').waitFor();
  assert.match(await first.page.locator('#properties').innerText(), /纸片贴图/);
  assert.match(await first.page.locator('#properties').innerText(), /横向偏移/);
  assert.match(await first.page.locator('#properties').innerText(), /导入图片/);
  await first.page.locator('button[data-texture-side="back"]').click();
  await first.page.waitForFunction(
    () =>
      document.querySelector('button[data-texture-side="back"]')?.getAttribute('aria-selected') === 'true',
  );
  await screenshot(first, '01b-native-texture-panel');
  await first.page.locator('[data-right="part"]').click();
  check('Native texture tab exposes front/back, direct import, preview and UV placement controls');
  await first.page.locator('[data-kap-menu=export]').click();
  const image = await openPanel(first, '[data-action=export-png]:visible', '导出图片');
  await image.locator('[data-preview]').click();
  await image.locator('.image-export-preview img:visible').waitFor();
  await finish(image, '[data-window=close]');
  await first.page.locator('[data-kap-menu=mechanics]').click();
  await first.page.locator('[data-submenu=新建机构构件]').click();
  const gear = await openPanel(first, '[data-action=new-gear]:visible', '新建外直齿轮');
  await gear.locator('.mc-cut-preview svg').waitFor();
  await gear.locator('input[name=teeth]').fill('26');
  await gear.waitForFunction(() => document.querySelector('.mc-readouts')?.textContent.includes('52.00 mm'));
  assert.equal(await gear.locator('canvas').count(), 1);
  await screenshot({ page: gear }, '01c-native-gear');
  await gear.keyboard.press('Escape').catch((error) => {
    if (!/closed|destroyed/i.test(error.message)) {
      throw error;
    }
  });
  await waitUntil(() => gear.isClosed(), 'Escape did not close the parameter window');
  assert.deepEqual(
    (await state(first)).projects.find((p) => p.id === projectId),
    report.expectedProject,
  );
  check('Image preview and 2D/3D gear previews work in child windows. Escape leaves geometry untouched');
  await screenshot(first, '01-native-created-product');
  await first.page.locator('.menu-bar .window-drag').dblclick();
  await first.page.waitForFunction(async () =>
    Boolean((await window.kapHostWindowCommand('ready')).maximized),
  );
  inspectFrames(first, true);
  await first.page.locator('.native-controls [data-window=restore]').click();
  await first.page.waitForFunction(async () => !(await window.kapHostWindowCommand('ready')).maximized);
  inspectFrames(first);
  check(
    'Main and panel HWNDs have no caption, keep resize borders and target the custom controls before and after maximize',
  );
  check('Maximized main and panel HWNDs fill the monitor work area without covering the taskbar');
  const projectPrompt = await openPanel(
    first,
    '.document-tab.active .document-tab-close',
    '关闭工程',
    first.page,
    true,
  );
  inspectFrames(first, false, false, { messages: 1 });
  await finish(projectPrompt, '.native-controls [data-window=close]');
  assert.equal((await state(first)).activeProjectId, projectId);
  check('Closing a project prompt with its only caption button cancels the operation');
  const confirmation = await requestClose(first);
  const beforeSize = await confirmation.evaluate(() => [innerWidth, innerHeight]);
  await confirmation.locator('.window-drag').dblclick({ position: { x: 95, y: 14 } });
  await first.page.bringToFront();
  await first.page.locator('.app-mark').click();
  await reactivateOwner(first, { messages: 1 });
  assert.deepEqual(await confirmation.evaluate(() => [innerWidth, innerHeight]), beforeSize);
  check('Exit confirmation stays above its owner and ignores title double-click');
  await screenshot({ page: confirmation }, '02-native-close-confirmation');
  await finish(confirmation, '[data-choice="cancel"]');
  assert.equal(first.child.exitCode, null);
  assert.deepEqual(
    (await state(first)).projects.find((project) => project.id === projectId),
    report.expectedProject,
  );
  check('Native close shows the unsaved-work confirmation; Cancel leaves window and project intact');
  await discardAndClose(first);
  assert.ok((await fs.stat(path.join(dataDir, 'workspace.sqlite3'))).size > 0);
  await assert.rejects(fs.access(path.join(dataDir, 'recovery.json')), { code: 'ENOENT' });
  check('Explicit exit without saving a project file closes normally and flushes automatic recovery');
  // Hold the first HTTP port so the second launch must prove recovery across a different origin.
  const oldPort = Number(new URL(first.info.baseUrl).port);
  portGuard = net.createServer();
  portGuard.listen(oldPort, '127.0.0.1');
  await once(portGuard, 'listening');
  const second = await launch();
  assert.notEqual(second.info.baseUrl, first.info.baseUrl);
  const restored = await waitUntil(async () => {
    const current = await state(second);
    return current.projects.find((project) => project.id === projectId);
  }, 'Saved project did not return on restart');
  assert.deepEqual(restored, report.expectedProject);
  assert.equal((await state(second)).activeProjectId, projectId);
  assert.ok(
    await second.page
      .locator('body')
      .innerText()
      .then((text) => text.includes('原生客户端重启恢复玩具') && text.includes('自动恢复卡纸')),
  );
  await screenshot(second, '03-native-restored-after-restart');
  const reopened = await openPanel(second, '#connection-status', '本地工具');
  assert.equal(await reopened.locator('[data-role=exports]').textContent(), exportsDir);
  await second.page.locator('[data-kap-menu=file]').click();
  const paths = await openPanel(second, '[data-action=app-paths]:visible', '应用配置');
  await paths.locator('.settings-search input').fill('stock.materialThickness');
  await paths.locator('[name="stock.materialThickness"]').waitFor();
  await paths.locator('.settings-search input').fill('');
  await paths.locator('[data-category="3"]').click();
  assert.equal(await paths.locator('[data-current=profile]').textContent(), profileDir);
  assert.equal(path.dirname(await paths.locator('[data-current=db]').textContent()), recoveryDir);
  await paths.locator('[data-reset-all]').click();
  await paths.locator('[data-save]').click();
  await paths.waitForFunction(() => document.querySelector('[role=status]').textContent.includes('已应用'));
  assert.equal(await reopened.locator('[data-role=exports]').textContent(), path.join(dataDir, 'exports'));
  assert.equal(path.dirname(await paths.locator('[data-current=db]').textContent()), dataDir);
  await finish(paths, '[data-cancel]');
  check('Path preferences survive restart, use the new WebView profile and reset without losing work');
  assert.deepEqual(await reopened.evaluate(() => [innerWidth, innerHeight]), original);
  const savedLayout = await (
    await fetch(second.info.baseUrl + '/__kap/windows', {
      headers: { Authorization: 'Bearer ' + second.info.token },
    })
  ).json();
  assert.ok(savedLayout.windows.some((w) => w.kind === 'tools'));
  check('SQLite layout and recovery persist across different loopback ports');
  check('Restart on a different HTTP port restores the same project ID, part ID, geometry and metadata', {
    oldBaseUrl: first.info.baseUrl,
    newBaseUrl: second.info.baseUrl,
    projectId,
    partId,
  });
  await discardAndClose(second);
  check('Restored native window also exits cleanly with no abandoned test window');
  assert.deepEqual(report.browserErrors, []);
  assert.deepEqual(report.consoleErrors, []);
  check('Native WebView2 reports no runtime exceptions or console errors');
  report.passed = true;
} catch (error) {
  failure = error;
  report.error = { message: error.message, stack: error.stack };
  console.error('FAIL', error.stack);
  const active = sessions.at(-1);
  if (active?.page && !active.page.isClosed()) {
    try {
      await screenshot(active, 'failure');
    } catch {}
  }
} finally {
  if (portGuard) {
    await new Promise((resolve) => portGuard.close(resolve));
  }
  for (const connection of connections) {
    await connection.close().catch(() => {});
  }
  for (const session of sessions) {
    if (session.child.exitCode === null && session.child.signalCode === null) {
      session.child.kill();
      await Promise.race([once(session.child, 'exit').catch(() => {}), delay(3000)]);
    }
    await session.browser?.close().catch(() => {});
  }
  report.finishedAt = new Date().toISOString();
  report.stderr = sessions.map((session, index) => ({
    session: index + 1,
    stderr: session.stderr,
    exitCode: session.child.exitCode,
  }));
  let encoded = JSON.stringify(report, null, 2);
  for (const session of sessions) {
    if (session.info?.token) {
      encoded = encoded.replaceAll(session.info.token, '[redacted]');
    }
  }
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, encoded + '\n');
  console.log('Report: ' + reportPath);
}
if (failure) {
  process.exitCode = 1;
}
