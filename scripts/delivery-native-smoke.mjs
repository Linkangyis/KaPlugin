import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import JSZip from 'jszip';

const appDir = path.resolve(process.argv[2] || 'release');
const executable = path.join(appDir, 'KaPluginEditor.exe');
const staticDir = path.join(appDir, 'static');
const manifest = JSON.parse(await fs.readFile(path.join(appDir, 'frontend-manifest.json'), 'utf8'));
const native = JSON.parse(await fs.readFile(path.join(appDir, 'runtime-manifest.json'), 'utf8'));
const expectedBuild = manifest.buildId;
const expectedExe = native.executableSHA256;
const runDir = path.resolve(
  'tmp/g1-production-acceptance',
  'native-delivery-' + expectedBuild + '-' + Date.now(),
);
const dataDir = path.join(runDir, 'data');
const report = {
  startedAt: new Date().toISOString(),
  executable,
  staticDir,
  runDir,
  dataDir,
  passed: false,
  checks: [],
  browserErrors: [],
  mode: 'actual-native-WebView2',
  buildId: expectedBuild,
  mechanismFullProductionAccepted: false,
  physicsRun: false,
};
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hash = (value) => createHash('sha256').update(value).digest('hex');
let host;
let mcp;
let browser;
let page;
let session;
let error;
const pending = new Map();
let nextId = 1;
const check = (name, detail) => {
  report.checks.push({ name, detail });
  console.log('PASS ' + name);
};
async function until(fn, label) {
  for (;;) {
    if (host?.exitCode !== null && host?.exitCode !== undefined) {
      throw new Error(label + ': owned host exited ' + host.exitCode);
    }
    try {
      const value = await fn();
      if (value) {
        return value;
      }
    } catch (error) {
      if (report.browserErrors.length) {
        throw error;
      }
    }
    await delay(100);
  }
}
async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const value = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return value;
}
async function rpc(method, params = {}) {
  if (mcp?.exitCode !== null) {
    throw new Error('MCP process is not running');
  }
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n', (error) => {
      if (error) {
        pending.delete(id);
        reject(error);
      }
    });
  });
}
async function tool(name, args = {}) {
  const result = await rpc('tools/call', { name, arguments: args });
  assert.notEqual(result.isError, true, JSON.stringify(result.structuredContent));
  return result.structuredContent;
}
async function terminateOwned(child) {
  if (!child || child.exitCode !== null) {
    return;
  }
  child.kill();
  await Promise.race([once(child, 'exit'), delay(3000)]);
}

try {
  await fs.mkdir(runDir, { recursive: true });
  assert.equal(hash(await fs.readFile(executable)), expectedExe);
  report.executableSHA256 = expectedExe;
  const debugPort = await freePort();
  report.debugPort = debugPort;
  host = spawn(executable, ['--data-dir', dataDir, '--static-dir', staticDir], {
    cwd: path.dirname(executable),
    windowsHide: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-address=127.0.0.1 --remote-debugging-port=${debugPort}`,
    },
  });
  report.hostPID = host.pid;
  await fs.writeFile(
    path.join(runDir, 'started.json'),
    JSON.stringify({ hostPID: host.pid, debugPort, dataDir, executable, staticDir }, null, 2),
  );
  await until(async () => {
    if (host.exitCode !== null) {
      throw new Error('Owned native process exited ' + host.exitCode);
    }
    return (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok;
  }, 'Native WebView2 debug endpoint unavailable');
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`);
  report.browserVersion = browser.version();
  session = await until(async () => {
    const value = JSON.parse(await fs.readFile(path.join(dataDir, 'session.json'), 'utf8'));
    return value.pid === host.pid ? value : null;
  }, 'Isolated host discovery not ready');
  // The isolation token stays in process memory and the host-owned data file.
  // It is never copied to the report, console, request logs or a remote service.
  page = await until(
    () =>
      browser
        .contexts()
        .flatMap((context) => context.pages())
        .find((page) => page.url().startsWith(session.baseUrl)),
    'Native application page unavailable',
  );
  page.setDefaultTimeout(0);
  page.setDefaultNavigationTimeout(0);
  page.on('pageerror', (value) => report.browserErrors.push(value.message));
  page.on('crash', () => report.browserErrors.push('Native WebView page crash'));
  await page.waitForFunction(
    () => !!window.kapEditor?.execute && typeof window.kapHostWindowCommand === 'function',
  );
  await page.locator('#startup-loading').waitFor({ state: 'detached', timeout: 0 });
  await until(async () => {
    const status = await (
      await fetch(session.baseUrl + '/__kap/status', {
        headers: { Authorization: 'Bearer ' + session.token },
      })
    ).json();
    return status.frontendConnected;
  }, 'Real native frontend did not connect');
  const ready = await page.evaluate(() => ({
    footer: document.getElementById('model-status').textContent,
    tools: window.kapEditor.catalog.length,
    projectCount: window.kapEditor.state.projects.length,
    parts: window.kapEditor.state.projects.flatMap((project) => project.parts).length,
    nativeBindings: [
      typeof window.kapHostWindowCommand,
      typeof window.kapHostCloseApproved,
      typeof window.kapHostChooseSave,
    ],
    visibility: document.visibilityState,
  }));
  assert.equal(manifest.version, native.version);
  assert.equal(session.appVersion, manifest.version);
  assert.ok(ready.footer.includes('v' + manifest.version + ' · build ' + expectedBuild));
  assert.equal(ready.tools, manifest.toolCount);
  assert.equal(ready.parts, 0);
  assert.deepEqual(ready.nativeBindings, ['function', 'function', 'function']);
  check(
    'Final executable opens isolated real native WebView2 and shows the declared build and tool count',
    ready,
  );
  await page.locator('[data-kap-menu="file"]').click();
  await page.locator('[data-submenu="样例"]').click();
  const samplesPanel = await page.locator('[data-submenu="样例"]').getAttribute('aria-controls');
  const samples = await page.locator('#' + samplesPanel + ' [data-action]').allTextContents();
  assert.equal(samples.length, 9);
  assert.ok(samples.some((t) => t.includes('五舌插接')));
  assert.equal(await page.locator('#' + samplesPanel).isVisible(), true);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.locator('[data-kap-menu="production"]').click();
  await page.locator('[data-submenu="检查"]').click();
  const checksPanel = await page.locator('[data-submenu="检查"]').getAttribute('aria-controls');
  const checks = await page.locator('#' + checksPanel + ' [data-action]').allTextContents();
  assert.equal(checks.length, 7);
  assert.equal(await page.locator('#' + checksPanel).isVisible(), true);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  const mechanismMenu = await page.locator('[data-kap-menu="mechanics"]').getAttribute('aria-controls');
  const mechanismActions = await page
    .locator('#' + mechanismMenu + ' [data-action]')
    .evaluateAll((items) => items.map((item) => item.dataset.action));
  assert.ok(mechanismActions.every((name) => !name.includes('demo') && !name.includes('check')));
  check(
    'Native hierarchical menus contain eight File samples and seven Production checks; mechanism menu contains neither',
    { samples, checks, mechanismActions },
  );
  mcp = spawn(executable, ['--mcp', '--data-dir', dataDir, '--static-dir', staticDir], {
    cwd: path.dirname(executable),
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  report.mcpPID = mcp.pid;
  const rejectPending = (error) => {
    for (const request of pending.values()) {
      request.reject(error);
    }
    pending.clear();
  };
  mcp.once('error', rejectPending);
  mcp.once('exit', (code, signal) => rejectPending(new Error('MCP exited: ' + code + ' ' + signal)));
  host.once('exit', (code, signal) => rejectPending(new Error('Host exited: ' + code + ' ' + signal)));
  createInterface({ input: mcp.stdout }).on('line', (line) => {
    try {
      const message = JSON.parse(line);
      const request = pending.get(message.id);
      if (!request) {
        return;
      }
      clearTimeout(request.timer);
      pending.delete(message.id);
      message.error ? request.reject(new Error(message.error.message)) : request.resolve(message.result);
    } catch (cause) {
      report.browserErrors.push('MCP decode: ' + cause.message);
    }
  });
  await rpc('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'isolated-final-native-smoke', version: '1' },
  });
  mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const tools = [];
  let cursor;
  do {
    const listed = await rpc('tools/list', cursor ? { cursor } : {});
    tools.push(...listed.tools);
    cursor = listed.nextCursor;
  } while (cursor);
  assert.equal(tools.length, manifest.toolCount);
  assert.equal(new Set(tools.map((value) => value.name)).size, manifest.toolCount);
  for (const name of [
    'kap_folder_list',
    'kap_folder_create',
    'kap_folder_update',
    'kap_folder_move',
    'kap_folder_delete',
    'kap_folder_set_state',
    'kap_load_example',
    'kap_scene_query',
    'kap_mechanism_playback_start',
    'kap_mechanism_playback_pause',
    'kap_mechanism_playback_reset',
    'kap_production_preflight',
    'kap_export_production',
    'kap_export_image',
  ]) {
    assert.ok(tools.some((value) => value.name === name));
  }
  check('New packaged MCP stdio process exposes the full tool catalog', { count: tools.length });
  const workspace = await tool('kap_project_create', { name: '层级与右键验收' });
  const pid = workspace.projectId;
  const initial = await tool('kap_part_create', { projectId: pid, name: '板件' });
  const outer = await tool('kap_folder_create', { projectId: pid, name: '总成', partIds: [initial.id] });
  const inner = await tool('kap_folder_create', { projectId: pid, name: '内组', parentId: outer.id });
  await tool('kap_folder_move', { projectId: pid, partIds: [initial.id], parentId: inner.id });
  await tool('kap_folder_update', { projectId: pid, folderId: inner.id, name: '支架' });
  await tool('kap_folder_set_state', { projectId: pid, folderId: outer.id, visible: false });
  const grouped = await tool('kap_scene_query', { projectId: pid, folderId: outer.id });
  assert.equal(grouped.parts[0].folderId, inner.id);
  assert.equal(grouped.parts[0].visible, false);
  await tool('kap_folder_delete', { projectId: pid, folderId: inner.id });
  const folders = await tool('kap_folder_list', { projectId: pid });
  assert.deepEqual(folders.folders[0].partIds, [initial.id]);
  assert.equal(folders.folders.length, 1);
  check('Native MCP edits nested folders, resolves descendants and preserves parts on ungroup', { tools: 6 });
  const loaded = await tool('kap_load_example', { preset: 'gear-slider' });
  assert.equal(loaded.partCount, 107);
  const projectId = loaded.projectId;
  const mechanismId = loaded.mechanismId;
  const before = await page.evaluate(
    async (projectId) => ({
      source: window.kapEditor.engine.getProject(projectId),
      history: await window.kapEditor.execute('kap_history_get', { projectId }),
    }),
    projectId,
  );
  assert.equal(before.source.parts.length, 107);
  assert.equal(before.source.mechanics.mechanisms[0].id, mechanismId);
  const first = before.source.parts[0];
  const read = await tool('kap_scene_query', {
    projectId,
    partIds: [first.id],
    includeGeometry: true,
    limit: 1,
  });
  assert.equal(read.counts.parts, 107);
  assert.deepEqual(read.parts[0].outline, first.outline);
  assert.deepEqual(read.parts[0].holes, first.holes);
  assert.equal(read.parts[0].thickness, first.thickness);
  assert.deepEqual(read.parts[0].position, first.position);
  check('Real MCP stages the 107-board G1 example and reads exact source profile/hole/pose data', {
    projectId,
    mechanismId,
    revision: before.source.revision,
    parts: read.counts.parts,
    readPartId: first.id,
    sourceSHA256: hash(JSON.stringify(before.source)),
  });
  assert.equal(await page.locator('#mechanism-readout').count(), 0);
  await page.locator('[data-left="mechanics"]').click();
  const body = before.source.mechanics.bodies.find(
    (body) => body.id === before.source.mechanics.mechanisms[0].frameBodyIds[0],
  );
  const treeMetrics = await page.evaluate(
    ({ mechanismId, bodyId, partId }) => {
      const measure = (key) => {
        const row = document.querySelector('[data-tree-node="' + key + '"]');
        const rect = row.getBoundingClientRect();
        return {
          depth: Number(row.dataset.treeDepth),
          left: rect.left,
          width: rect.width,
          labelX: row.querySelector('.mechanism-tree-label').getBoundingClientRect().left,
        };
      };
      return {
        root: measure('mechanism:' + mechanismId),
        body: measure('body:' + bodyId),
        part: measure('part:' + partId),
        toolbarButtons: document.querySelectorAll('.mechanism-tree-toolbar [data-action="mechanism-graph"]')
          .length,
        nodeButtons: document.querySelectorAll('.mechanism-tree-branch [data-action="mechanism-graph"]')
          .length,
      };
    },
    { mechanismId, bodyId: body.id, partId: body.partIds[0] },
  );
  assert.deepEqual([treeMetrics.root.depth, treeMetrics.body.depth, treeMetrics.part.depth], [0, 1, 2]);
  assert.equal(treeMetrics.body.labelX - treeMetrics.root.labelX, 16);
  assert.equal(treeMetrics.part.labelX - treeMetrics.body.labelX, 16);
  assert.equal(treeMetrics.root.width, treeMetrics.body.width);
  assert.equal(treeMetrics.root.width, treeMetrics.part.width);
  assert.equal(treeMetrics.root.left, treeMetrics.part.left);
  assert.equal(treeMetrics.toolbarButtons, 1);
  assert.equal(treeMetrics.nodeButtons, 0);
  check(
    'Native real-axis tree indents root/body/board by 16px, preserves full row width and has one toolbar graph button',
    treeMetrics,
  );
  await page.bringToFront();
  const started = await tool('kap_mechanism_playback_start', {
    projectId,
    expectedRevision: before.source.revision,
    mechanismId,
  });
  assert.equal(started.status, 'playing');
  await delay(650);
  const playing = await tool('kap_mechanism_playback_status', { projectId });
  const toggle = page.locator('[data-mt-action="play"]');
  assert.equal(await toggle.count(), 1);
  assert.equal(await page.locator('[data-mt-action="pause"]').count(), 0);
  assert.equal(await toggle.getAttribute('aria-label'), '暂停');
  assert.equal(await toggle.locator('svg.lucide-pause').count(), 1);
  assert.equal(await toggle.isDisabled(), false);
  await toggle.click();
  const paused = await tool('kap_mechanism_playback_status', { projectId });
  assert.equal(paused.status, 'paused');
  assert.equal(await toggle.getAttribute('aria-label'), '播放');
  assert.equal(await toggle.locator('svg.lucide-play').count(), 1);
  assert.ok(
    playing.inputAngleDeltaRad > started.inputAngleDeltaRad,
    'Actual visible native preview clock advances',
  );
  await toggle.click();
  await page.waitForFunction(() => window.kapEditor.mechanismPlayback.state.status === 'playing');
  await toggle.click();
  assert.equal((await tool('kap_mechanism_playback_status', { projectId })).status, 'paused');
  check('One native hollow-icon playback button toggles play/pause/resume with state labels', {
    buttonCount: 1,
    removedPauseButtons: 0,
    playingLabel: '暂停',
    pausedLabel: '播放',
  });
  const after = await page.evaluate(
    async (projectId) => ({
      source: window.kapEditor.engine.getProject(projectId),
      history: await window.kapEditor.execute('kap_history_get', { projectId }),
      footer: document.getElementById('model-status').textContent,
    }),
    projectId,
  );
  assert.deepEqual(after.source, before.source);
  assert.deepEqual(after.history, before.history);
  assert.ok(after.footer.includes('v' + manifest.version + ' · build ' + expectedBuild));
  assert.match(after.footer, /107 零件/);
  check('Real native mechanism preview plays and pauses without source/history changes', {
    startAngle: started.inputAngleDeltaRad,
    playingAngle: playing.inputAngleDeltaRad,
    pausedAngle: paused.inputAngleDeltaRad,
    sourceUnchanged: true,
    historyUnchanged: true,
    footer: after.footer,
  });
  await tool('kap_mechanism_playback_reset', { projectId });
  report.screenshot = path.join(runDir, 'native-mechanism.png');
  await page.screenshot({ path: report.screenshot });
  await verifyStaticDelivery();
  assert.deepEqual(report.browserErrors, []);
  assert.equal(hash(await fs.readFile(executable)), expectedExe);
  report.passed = true;
} catch (cause) {
  error = cause;
  report.error = String(cause);
  report.stack = cause.stack;
  console.error('Final native smoke failed: ' + cause.message);
} finally {
  for (const request of pending.values()) {
    clearTimeout(request.timer);
  }
  pending.clear();
  if (mcp && mcp.exitCode === null) {
    mcp.stdin.end();
    await Promise.race([once(mcp, 'exit'), delay(3000)]);
    await terminateOwned(mcp);
  }
  if (page && !page.isClosed() && host?.exitCode === null) {
    await page.evaluate(() => window.kapHostCloseApproved?.()).catch(() => {});
    await Promise.race([once(host, 'exit'), delay(5000)]);
  }
  await browser?.close().catch(() => {});
  await terminateOwned(host);
  report.hostExitCode = host?.exitCode;
  report.mcpExitCode = mcp?.exitCode;
  report.completedAt = new Date().toISOString();
  await fs.mkdir(runDir, { recursive: true });
  await fs.writeFile(path.join(runDir, 'report.json'), JSON.stringify(report, null, 2));
  console.log(
    JSON.stringify({
      passed: report.passed,
      reportPath: path.join(runDir, 'report.json'),
      checks: report.checks.length,
      hostExitCode: report.hostExitCode,
      mcpExitCode: report.mcpExitCode,
    }),
  );
}
if (error) {
  process.exitCode = 1;
}

async function verifyStaticDelivery() {
  // This host has a disposable data directory. The MCP proxy never receives
  // permission to mutate application preferences.
  const routed = {
    export: path.join(runDir, '导出'),
    production: path.join(runDir, '生产包'),
    image: path.join(runDir, '预览图'),
  };
  const settingsURL = new URL('/__kap/paths', session.baseUrl);
  const headers = { Authorization: 'Bearer ' + session.token, 'Content-Type': 'application/json' };
  const prefs = await (await fetch(settingsURL, { headers })).json();
  const response = await fetch(settingsURL, {
    headers,
    method: 'PUT',
    body: JSON.stringify({ revision: prefs.revision, overrides: { ...prefs.overrides, ...routed } }),
  });
  assert.equal(response.status, 200);
  const loaded = await tool('kap_load_example', { preset: 'validated-house' });
  const projectId = loaded.projectId;
  const original = await page.evaluate(
    (projectId) => window.kapEditor.engine.getProject(projectId),
    projectId,
  );
  assert.equal(original.parts.length, 6);
  // Two real stock identities and both processes, keeping the actual sample geometry.
  const created = await tool('kap_stock_create', {
    projectId,
    name: '交付样件 · 2mm 激光板',
    manufacturing: {
      ...original.manufacturing,
      process: 'laser',
      materialName: '2mm 激光板',
      materialThickness: 2,
      kerf: 0.12,
      printDpi: 300,
    },
  });
  const stockId = created.stockId ?? created.stock?.id ?? created.id;
  assert.ok(stockId, JSON.stringify(created));
  await tool('kap_stock_assign', {
    projectId,
    stockId,
    partIds: [original.parts[0].id, original.parts[5].id],
    syncThickness: true,
  });
  await tool('kap_layout_pack', { projectId });
  async function waitJob(name, jobId) {
    let last = '';
    for (;;) {
      const state = await tool(name, { projectId, jobId, includeResult: true });
      const summary = JSON.stringify({ status: state.status, progress: state.progress });
      if (summary !== last) {
        last = summary;
        console.log('PROGRESS ' + name + ' ' + summary);
      }
      if (!['running', 'writing', 'cancelling'].includes(state.status)) {
        return state;
      }
      await delay(250);
    }
  }
  const start = await tool('kap_production_preflight', { projectId, background: true });
  const preflight = await waitJob('kap_production_preflight_status', start.jobId);
  assert.equal(preflight.status, 'completed', JSON.stringify(preflight));
  assert.equal(preflight.result.valid, true, JSON.stringify(preflight.result.diagnostics));
  report.physicsRun = true;
  const exportStart = await tool('kap_export_production', {
    projectId,
    background: true,
    includeTutorial: true,
    overwrite: false,
  });
  const exported = await waitJob('kap_export_production_status', exportStart.jobId);
  assert.equal(exported.status, 'completed', JSON.stringify(exported));
  const zipPath = exported.result.path;
  assert.equal(path.dirname(zipPath), routed.production);
  const bytes = await fs.readFile(zipPath);
  const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
  const project = JSON.parse(await zip.file('project.json').async('string'));
  const checks = JSON.parse(await zip.file('production-checks.json').async('string'));
  assert.equal(checks.valid, true);
  for (const file of manifest.files) {
    const value = await zip.file(file.path).async('nodebuffer');
    assert.equal(value.length, file.bytes, file.path);
    assert.equal(hash(value), file.sha256, file.path);
  }
  const cuts = Object.keys(zip.files).filter((name) => name.endsWith('/CUT.svg'));
  assert.ok(cuts.length >= 2);
  const folders = new Set();
  const cutPartIds = [];
  for (const name of cuts) {
    assert.ok(name.startsWith('stocks/'));
    const folder = name.split('/').slice(0, 2).join('/');
    const cut = await zip.file(name).async('string');
    folders.add(folder);
    const ids = [...cut.matchAll(/data-part-id="([^"]+)"/g)].map((match) => match[1]);
    assert.ok(ids.length);
    for (const id of ids) {
      const part = project.parts.find((part) => part.id === id);
      assert.ok(part);
      assert.equal(folder === 'stocks/default', !part.stockId);
      if (part.stockId) {
        assert.equal(part.stockId, stockId);
      }
      cutPartIds.push(id);
    }
    for (const extension of ['ai', 'dxf']) {
      assert.ok(zip.file(name.replace(/svg$/, extension)));
    }
    const caps = await tool('kap_export_formats', { scope: 'sheet', includeUnavailable: true });
    assert.equal(caps.formats.find((f) => f.id === 'cdr').available, false);
    assert.equal(zip.file(name.replace(/svg$/, 'cdr')), null);
    for (const side of ['front', 'back']) {
      const tif = await zip.file(name.replace('CUT.svg', 'print-' + side + '.tif')).async('nodebuffer');
      assert.equal(tif.toString('ascii', 0, 2), 'II');
      assert.equal(tif.readUInt16LE(2), 42);
    }
  }
  assert.equal(folders.size, 2);
  assert.deepEqual(cutPartIds.sort(), project.parts.map((part) => part.id).sort());
  for (const folder of folders) {
    for (const side of ['front', 'back']) {
      const pdf = await zip.file(folder + '/print-' + side + '.pdf').async('nodebuffer');
      assert.equal(pdf.toString('ascii', 0, 5), '%PDF-');
    }
  }
  for (const name of ['BOM.csv', 'project.kaproj', 'tutorial/assembly.html', 'tutorial/assembly.pdf']) {
    assert.ok(zip.file(name), name);
  }
  const guide = await zip.file('tutorial/assembly.pdf').async('nodebuffer');
  assert.equal(guide.toString('ascii', 0, 5), '%PDF-');
  const projectPath = path.join(runDir, 'mixed-stock-house.kaproj');
  await tool('kap_project_save', { projectId, outputPath: projectPath, overwrite: false });
  assert.ok((await fs.stat(projectPath)).size > 0);
  const imagePath = path.join(runDir, 'mixed-stock-house.png');
  await tool('kap_export_image', {
    projectId,
    outputPath: imagePath,
    width: 1200,
    height: 900,
    labels: true,
  });
  const image = await fs.readFile(imagePath);
  assert.equal(image.readUInt32BE(16), 1200);
  assert.equal(image.readUInt32BE(20), 900);
  const autoImage = await tool('kap_export_image', { projectId, width: 320, height: 240 });
  const autoList = await tool('kap_export_bom', { projectId });
  assert.equal(path.dirname(autoImage.path), routed.image);
  assert.equal(path.dirname(autoList.path), routed.export);
  for (const file of [autoImage.path, autoList.path]) {
    assert.ok((await fs.stat(file)).size > 0);
  }
  check('MCP uses configured output and production directories and respects explicit overrides');
  const after = await page.evaluate((projectId) => window.kapEditor.engine.getProject(projectId), projectId);
  assert.equal(after.revision, project.revision);
  assert.deepEqual(after, project);
  check('Actual native MCP writes mixed-stock 300 DPI package, tutorial, saved project and preview', {
    zipPath,
    bytes: bytes.length,
    sha256: hash(bytes),
    projectId,
    revision: project.revision,
    partCount: project.parts.length,
    folders: [...folders],
    filesVerified: manifest.files.length,
    projectPath,
    imagePath,
    physicalPrototypeTested: false,
  });
}
