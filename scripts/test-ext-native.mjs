/** Final packaged Windows/WebView2 application validation through its own local CDP endpoint.
 * Only the test process receives debugging arguments. No global environment/config changes.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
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
import JSZip from 'jszip';
import { createInterface } from 'node:readline';
import { createServer } from 'node:http';
let child;
let server;
const pack = path.resolve(process.env.KA_CDR_PACKAGE);
const packageBytes = await fs.readFile(pack);
assert.equal(
  crypto.createHash('sha256').update(packageBytes).digest('hex'),
  process.env.KA_CDR_SHA256,
  'Set KA_CDR_SHA256 to a trusted package digest',
);
try {
  await fs.mkdir(runDir, { recursive: true });
  const s = await launch();
  const page = s.page;
  const pending = new Map();
  let seq = 0;
  let changed = 0;
  child = spawn(executable, ['--mcp', '--data-dir', dataDir], {
    cwd: path.dirname(executable),
    windowsHide: true,
    stdio: 'pipe',
  });
  createInterface({ input: child.stdout }).on('line', (line) => {
    const msg = JSON.parse(line);
    if (msg.method === 'notifications/tools/list_changed') {
      changed++;
    }
    const p = pending.get(msg.id);
    if (!p) {
      return;
    }
    pending.delete(msg.id);
    if (msg.error) {
      p.reject(new Error(msg.error.message));
    } else {
      p.resolve(msg.result);
    }
  });
  child.once('exit', () => {
    for (const p of pending.values()) {
      p.reject(new Error('MCP closed'));
    }
  });
  const rpc = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  const tool = async (name, args = {}, failure = false) => {
    const r = await rpc('tools/call', { name, arguments: args });
    if (failure) {
      assert.ok(r.isError, 'expected ' + name + ' to fail');
      return r;
    }
    if (r.isError) {
      throw Error(name + ' ' + JSON.stringify(r.structuredContent || r.content).slice(0, 280));
    }
    return r.structuredContent;
  };
  await rpc('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'extension-verifier', version: '1' },
  });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const listTools = async () => {
    const tools = [];
    let cursor;
    do {
      const r = await rpc('tools/list', cursor ? { cursor } : {});
      tools.push(...r.tools.map((t) => t.name));
      cursor = r.nextCursor;
    } while (cursor);
    return tools;
  };
  const builtinNames = await page.evaluate(() => window.kapEditor.catalog.map((t) => t.name));
  assert.deepEqual((await listTools()).sort(), builtinNames.sort());
  const cdr = async () =>
    (await tool('kap_export_formats', { scope: 'sheet', includeUnavailable: true })).formats.find(
      (v) => v.id === 'cdr',
    );
  assert.equal(await cdr(), undefined);
  const opened = await tool('kap_project_open', { inputPath: path.resolve('docs/mixed-stock-house.kaproj') });
  const projectId = opened.projectId;
  await tool('kap_layout_pack', { projectId });
  await tool(
    'kap_export_production',
    { projectId, requiredFormats: ['cdr'], outputPath: path.join(runDir, 'missing.zip') },
    true,
  );
  assert.equal(await fs.stat(path.join(runDir, 'missing.zip')).catch(() => null), null);
  check('real stdio missing optional format and required-format failure');
  async function checkSheetPicker(withCdr) {
    await page.locator('[data-kap-menu="export"]').click();
    const sheet = await openPanel(
      s,
      '.kap-menu-panel:not([hidden]) [data-action="export-sheet"]',
      '导出单板刀线',
    );
    const format = sheet.locator('#dialog-fields [name=format]');
    const options = await format.locator('option').evaluateAll((list) => list.map((o) => o.value));
    assert.deepEqual(options, withCdr ? ['svg', 'dxf', 'ai', 'cdr'] : ['svg', 'dxf', 'ai']);
    assert.equal(await format.inputValue(), withCdr ? 'cdr' : 'svg');
    await finish(sheet, '#dialog-cancel');
  }
  await checkSheetPicker(false);
  let center = await openPanel(s, '#ext-center', '扩展中心');
  const approve = async () => {
    await center.locator('.kext-review .primary').click({ timeout: 0 });
    await center.waitForFunction(
      () =>
        !document.querySelector('.kext-review') &&
        !/^正在/.test(document.querySelector('.kext-feedback').textContent),
      null,
      { timeout: 0 },
    );
    assert.match(await center.locator('.kext-feedback').textContent(), /扩展 API/);
  };
  const install = async (file) => {
    const choose = center.waitForEvent('filechooser');
    await center.locator('.kext-header').getByRole('button', { name: '从文件安装' }).click();
    await (await choose).setFiles(file);
    await approve();
  };
  await install(path.resolve('tmp/examples/examples.mcp.kaext'));
  await waitUntil(
    async () => (await listTools()).includes('kap_ext_examples_mcp_count'),
    'extension tool not listed',
  );
  const stats = await tool('kap_ext_examples_mcp_count', { minThickness: 2 });
  assert.equal(stats.count, 6);
  assert.ok(changed > 0);
  check('dynamic MCP list_changed and typed stats call');
  await install(path.resolve('tmp/examples/examples.check.kaext'));
  if (process.env.KA_CDR_CATALOG === '1') {
    const zip = await JSZip.loadAsync(packageBytes);
    const manifest = JSON.parse(await zip.file('extension.json').async('text'));
    const key = JSON.parse(await zip.file('signature.json').async('text')).publicKey;
    const ext = {
      ...manifest,
      sha256: process.env.KA_CDR_SHA256,
      signer: crypto.createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex'),
      url: 'writer.kaext',
    };
    server = createServer((r, w) => {
      w.setHeader('Access-Control-Allow-Origin', '*');
      w.end(r.url === '/writer.kaext' ? packageBytes : JSON.stringify({ extensions: [ext] }));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    await center.locator('.kext-nav').getByText('设置').click();
    const apply = center.getByRole('button', { name: '应用', exact: true });
    const sources = center.locator('#kext-sources');
    assert.ok(await apply.isDisabled());
    const pathWindow = await openPanel(s, '.kext-setting-row button', '应用配置', center);
    await pathWindow.locator('.global-tree button.active').waitFor();
    // Compare live controls, including the shared muted primary button.
    const metrics = (win, selectors) =>
      win.evaluate(
        (list) =>
          list.map((selector) => {
            const node = document.querySelector(selector);
            const style = getComputedStyle(node);
            return [
              style.backgroundColor,
              style.color,
              style.fontSize,
              style.fontFamily,
              style.borderColor,
              style.borderRadius,
              style.opacity,
            ];
          }),
        selectors,
      );
    const reference = await metrics(pathWindow, [
      '.global-tree',
      '.global-tree button.active',
      '.global-content',
      '.global-content .setting-wide input',
      'footer',
      '[data-save]',
      '[data-cancel]',
    ]);
    const extension = await metrics(center, [
      '.kext-categories',
      '.kext-categories button.active',
      '.kext-detail',
      '#kext-sources',
      '.kext-center>footer',
      '[data-apply]',
      '.kext-center>footer button:nth-last-child(2)',
    ]);
    assert.deepEqual(extension, reference);
    await finish(pathWindow, '[data-cancel]');
    check('Extension and application settings share Win32 panel layout and control styles');
    await sources.fill('http://example.invalid/index.json');
    await apply.click();
    await center.locator('#kext-sources[aria-invalid=true]').waitFor();
    const source = 'http://127.0.0.1:' + server.address().port + '/index.json';
    await sources.fill(source);
    await center.locator('.kext-categories').getByText('开发模式').click();
    await center.getByRole('button', { name: '扫描开发目录' }).waitFor();
    await center.locator('.kext-categories').getByText('扩展源').click();
    assert.equal(await sources.inputValue(), source);
    assert.ok(await apply.isEnabled());
    await apply.click();
    await center.locator('.kext-feedback').filter({ hasText: '已保存' }).waitFor();
    await center.locator('.kext-nav').getByText('浏览').click();
    await center.locator('.kext-header').getByText('刷新').click();
    await center.getByText('下载并检查').click();
    await approve();
    check('Local catalog and pinned publisher download');
  } else {
    await install(pack);
  }
  assert.equal((await cdr()).available, true);
  await center.locator('.kext-row').filter({ hasText: 'CorelDRAW' }).click();
  await center.screenshot({ path: path.join(runDir, 'extensions.png') });
  const dimensions = await center.evaluate(() => {
    const b = document.querySelector('.kext-center').getBoundingClientRect();
    const c = document.querySelector('.panel-caption').getBoundingClientRect();
    return [b.left, innerWidth - b.right, innerHeight - b.bottom, b.top - c.bottom];
  });
  assert.ok(
    dimensions.every((n) => Math.abs(n) <= 1),
    JSON.stringify(dimensions),
  );
  await finish(center, '.panel-caption [data-window=close]');
  check('signed independent desktop extension installed');
  await checkSheetPicker(true);
  check('Single-sheet form retains SVG default without extensions and CDR with the signed exporter');
  {
    const sample = await tool('kap_load_example', { preset: 'projection' });
    const pid = sample.projectId;
    const full = await tool('kap_project_get', { projectId: pid });
    const [a, b] = full.project.parts;
    const ids = { projectId: pid, partA: a.id, partB: b.id };
    const tabs = await tool('kap_tab_detect', { projectId: pid, partA: a.id });
    assert.equal(tabs.features.length, 5);
    const snapshot = await tool('kap_projection_preview', ids);
    assert.ok(snapshot.fits && snapshot.cuttable);
    await tool('kap_selection_set', { projectId: pid, partIds: [a.id, b.id] });
    const panel = await openPanel(s, '.tool-rail [data-action="projection"]', '插舌与开槽');
    await panel.locator('[data-do="apply"]:enabled').waitFor();
    assert.equal(await panel.locator('.pj-space canvas').count(), 1);
    assert.equal(await panel.locator('tbody tr').count(), 5);
    await panel.screenshot({ path: path.join(runDir, 'projection.png') });
    await panel.locator('[data-degree="45"]').click();
    await panel.locator('[data-do="apply"]:enabled').waitFor();
    await panel.screenshot({ path: path.join(runDir, 'projection-trial.png') });
    await finish(panel, '[data-do="cancel"]:visible');
    const applied = await tool('kap_projection_apply', {
      ...ids,
      connect: true,
      expectedRevision: full.project.revision,
    });
    assert.equal(applied.jointIds.length, 5);
    const validation = await tool('kap_projection_check', { projectId: pid, projectionId: applied.id });
    assert.equal(validation.items[0].fits, true);
    assert.equal(validation.items[0].state, 'synced');
    const checked = await tool('kap_assembly_check', { projectId: pid });
    assert.equal(checked.assembly.passed, true);
    await tool('kap_layout_pack', { projectId: pid });
    for (const format of ['svg', 'ai', 'dxf', 'cdr']) {
      const outputPath = path.join(runDir, 'five.' + format);
      await tool('kap_export_sheet', { projectId: pid, format, sheet: 0, outputPath });
      const bytes = await fs.readFile(outputPath);
      assert.ok(bytes.length > 120);
      if (format === 'cdr') {
        assert.equal(bytes.toString('ascii', 8, 12), 'CDRX');
      }
      if (format === 'dxf') {
        assert.equal((bytes.toString().match(/LWPOLYLINE/g) || []).length, 7);
      }
    }
    const outputPath = path.join(runDir, 'five-production.zip');
    const job = await tool('kap_export_production', {
      projectId: pid,
      background: true,
      includeTutorial: true,
      requiredFormats: ['cdr'],
      outputPath,
    });
    for (;;) {
      const result = await tool('kap_export_production_status', {
        projectId: pid,
        jobId: job.jobId,
        includeResult: true,
      });
      if (result.status === 'completed') {
        break;
      }
      if (result.status === 'failed' || result.status === 'cancelled') {
        throw Error(JSON.stringify(result.error).slice(0, 460));
      }
      await delay(300);
    }
    const production = await JSZip.loadAsync(await fs.readFile(outputPath), { checkCRC32: true });
    const paths = Object.keys(production.files);
    for (const ext of ['svg', 'ai', 'dxf', 'cdr']) {
      assert.ok(paths.some((v) => v.endsWith('/CUT.' + ext)));
    }
    assert.ok(production.file('tutorial/assembly.pdf') && production.file('tutorial/assembly.html'));
    await tool('kap_project_save', {
      projectId: pid,
      format: 'kaproj',
      outputPath: path.join(runDir, 'five.kaproj'),
    });
    // Separate disposable project, so the saved five-tab production sample stays intact.
    const second = await tool('kap_load_example', { preset: 'projection' });
    const sid = second.projectId;
    const [wall, host] = (await tool('kap_project_get', { projectId: sid })).project.parts;
    const outline = [
      wall.outline[0],
      [-47, 0],
      [-47, -6],
      [-33, -6],
      [-33, 0],
      [32, 0],
      [32, -6],
      [44, -6],
      [44, 0],
      ...wall.outline.slice(1),
    ];
    await tool('kap_profile_set', { projectId: sid, partId: wall.id, outline });
    const rows = await tool('kap_tab_detect', { projectId: sid, partA: wall.id });
    const group = rows.edges.find((edge) => edge.label === '下边');
    assert.equal(group.tabIds.length, 2);
    const trial = await tool('kap_projection_preview', {
      projectId: sid,
      partA: wall.id,
      partB: host.id,
      tabIds: group.tabIds,
      placement: { point: [0, 0] },
    });
    assert.deepEqual(trial.selectedTabIds, group.tabIds);
    assert.ok(trial.fits && trial.cuttable);
    await tool('kap_selection_set', { projectId: sid, partIds: [wall.id, host.id] });
    const pick = await openPanel(s, '.tool-rail [data-action="projection"]', '插舌与开槽');
    await pick.locator('[data-do="apply"]:enabled').waitFor();
    await pick.locator('.pj-edge-labels').getByRole('button', { name: '下边', exact: true }).click();
    await pick.locator('[data-do="apply"]:enabled').waitFor();
    assert.equal(await pick.locator('[name="tabEdge"] option:checked').textContent(), '下边 · 2 舌');
    assert.equal(await pick.locator('tbody input:checked').count(), 2);
    await pick.screenshot({ path: path.join(runDir, 'projection-bottom.png') });
    await finish(pick, '[data-do="apply"]:enabled');
    const changed = (await tool('kap_project_get', { projectId: sid })).project;
    assert.equal(changed.parts[1].holes.length, 2);
    assert.deepEqual(changed.parts[0].position, wall.position);
    assert.deepEqual(changed.parts[0].rotation, wall.rotation);
    check('Native source edge switching matches MCP and cuts just the two bottom tongues');
    await tool('kap_history_undo', { projectId: sid });
    await tool('kap_profile_set', {
      projectId: sid,
      partId: wall.id,
      outline: [
        [-63, 0],
        [63, 0],
        [63, 36],
        [-63, 36],
      ],
    });
    const fresh = await tool('kap_tab_detect', { projectId: sid, partA: wall.id });
    const topEdge = fresh.straightEdges.find((edge) => edge.label === '上边');
    const draft = {
      projectId: sid,
      partA: wall.id,
      partB: host.id,
      newTab: { edgeIndex: topEdge.index, width: 9, depth: 4, count: 3, pitch: 27 },
    };
    const generated = await tool('kap_projection_preview', draft);
    assert.ok(generated.fits && generated.placed && generated.slots.length === 3);
    await tool('kap_selection_set', { projectId: sid, partIds: [wall.id, host.id] });
    const create = await openPanel(s, '.tool-rail [data-action="projection"]', '插舌与开槽');
    await create.locator('[data-op="pair"].active').waitFor();
    await create.locator('[name=count]').fill('3');
    await create.locator('[name=pitch]').fill('27');
    await create.locator('[data-do="apply"]:enabled').waitFor();
    await create.screenshot({ path: path.join(runDir, 'projection-create.png') });
    await finish(create, '[data-do="apply"]:enabled');
    const paired = (await tool('kap_project_get', { projectId: sid })).project;
    assert.deepEqual(paired.parts[0].outline, generated.sourceAfter.outline);
    assert.deepEqual(paired.parts[1].holes, generated.after.holes);
    assert.equal(paired.joints.length, 3);
    assert.equal((await tool('kap_projection_check', { projectId: sid })).items[0].fits, true);
    await tool('kap_history_undo', { projectId: sid });
    const undone = (await tool('kap_project_get', { projectId: sid })).project;
    assert.equal(undone.parts[0].outline.length, 4);
    assert.equal(undone.parts[1].holes.length, 0);
    assert.equal(undone.joints.length, 0);
    check('Unified native insert and cut matches three-tab MCP preview, actual joints and atomic undo');
    await tool('kap_project_activate', { projectId });
    check('Native projection panel and real MCP preview, five joints, assembly and four cutting formats');
  }
  const one = path.join(runDir, 'single.cdr');
  await tool('kap_export_sheet', { projectId, format: 'cdr', sheet: 0, outputPath: one });
  const bytes = await fs.readFile(one);
  assert.equal(bytes.toString('ascii', 8, 12), 'CDRX');
  const out = path.join(runDir, 'two.zip');
  const job = await tool('kap_export_production', {
    projectId,
    background: true,
    requiredFormats: ['cdr'],
    outputPath: out,
  });
  for (;;) {
    const result = await tool('kap_export_production_status', {
      projectId,
      jobId: job.jobId,
      includeResult: true,
    });
    if (result.status === 'completed') {
      break;
    }
    if (result.status === 'failed' || result.status === 'cancelled') {
      throw Error(JSON.stringify(result.error).slice(0, 300));
    }
    await delay(300);
  }
  const zip = await JSZip.loadAsync(await fs.readFile(out), { checkCRC32: true });
  const manifest = JSON.parse(await zip.file('manifest.json').async('text'));
  assert.equal(manifest.sheets.length, 2);
  assert.ok(manifest.cutting.formats.includes('cdr'));
  assert.ok(zip.file('extensions/examples.check/inventory/parts.txt'));
  for (const sheet of manifest.sheets) {
    const data = await zip.file(sheet.cutCDR).async('nodebuffer');
    assert.equal(data.toString('ascii', 8, 12), 'CDRX');
    assert.equal(data.readUInt32LE(4) + 8, data.length);
    if (sheet.sheet === 0) {
      assert.deepEqual(bytes, data);
    }
    await fs.writeFile(path.join(runDir, sheet.sheet + '.cdr'), data);
  }
  check('single sheet matches ZIP, both stocks and extra files verified');
  center = await openPanel(s, '#ext-center', '扩展中心');
  await center.locator('.kext-row').filter({ hasText: 'CorelDRAW' }).click();
  await center.getByRole('button', { name: '禁用', exact: true }).click();
  await center.getByRole('button', { name: '启用', exact: true }).waitFor();
  assert.equal((await cdr())?.available, false);
  await center.locator('.kext-row').filter({ hasText: 'AI 板件统计' }).click();
  await center.getByRole('button', { name: '禁用', exact: true }).click();
  await waitUntil(
    async () => !(await listTools()).includes('kap_ext_examples_mcp_count'),
    'extension tool not removed',
  );
  check('disabled plugin withdrawn from format list and stdio');
  await finish(center, '.panel-caption [data-window=close]');
  await page.reload();
  await page.waitForFunction(() => window.kapEditor?.catalog?.some((t) => t.name === 'kap_tool_search'));
  await page.locator('#ext-center').waitFor();
  await waitUntil(
    async () =>
      (await page.evaluate(() => window.kapEditor.execute('kap_extension_list', {}))).extensions.length === 3,
    'restore registry',
  );
  const restored = await page.evaluate(() => window.kapEditor.execute('kap_extension_list', {}));
  assert.equal(restored.extensions.find((e) => e.id === 'kaplugin.coreldraw').enabled, false);
  check('extension grants and disabled flags persisted in SQLite');
  assert.deepEqual(report.browserErrors, []);
  console.log('Artifacts', runDir);
} catch (e) {
  console.error(String(e.stack).slice(0, 550));
  for (const b of connections) {
    for (const p of b.contexts().flatMap((c) => c.pages())) {
      if (p.url().startsWith('about:blank#kap-') && !p.isClosed()) {
        console.log(
          'extension status',
          await p
            .locator('.kext-feedback')
            .first()
            .textContent({ timeout: 600 })
            .catch(() => '-'),
        );
      }
    }
  }
  process.exitCode = 1;
} finally {
  child?.stdin.end();
  server?.close();
  for (const b of connections) {
    await b.close().catch(() => {});
  }
  for (const s of sessions) {
    await s.browser?.close().catch(() => {});
    if (s.child.exitCode === null) {
      s.child.kill();
    }
  }
}
