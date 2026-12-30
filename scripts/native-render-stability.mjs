/** Native WebView2 renderer soak, using an isolated data directory and a copied model.
 * Only processes launched by this script are stopped. No live recovery/profile is touched.
 */
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright';

const arg = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? fallback : process.argv[at + 1];
};
const executable = path.resolve(arg('--executable', 'D:/XListCom/KaPluginUserApp/KaPluginEditor.exe'));
const staticDir = path.resolve(arg('--static-dir', 'dist'));
const inputPath = path.resolve(
  arg('--input', 'tmp/crash-audit/project_e862fb43-790c-49c0-bccd-6c9a3f01c571.json'),
);
const duration = Number(arg('--duration', 600));
const editSeconds = Math.min(120, duration / 5);
if (!Number.isFinite(duration) || duration < 10) {
  throw new Error('Duration must be at least 10 seconds');
}
const runDir = path.resolve('tmp/native-render-stability', new Date().toISOString().replace(/[:.]/g, '-'));
const dataDir = path.join(runDir, 'data');
const report = {
  startedAt: new Date().toISOString(),
  executable,
  staticDir,
  duration,
  editSeconds,
  runDir,
  passed: false,
  browserErrors: [],
  requestFailures: [],
  samples: [],
  edits: 0,
  previews: 0,
};
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let host;
let mcp;
let browser;
let page;
let cdp;
let failure;
let session;
const pending = new Map();
let nextId = 1;
async function until(fn, title) {
  for (let i = 0; i < 600; i++) {
    try {
      const value = await fn();
      if (value) {
        return value;
      }
    } catch {}
    await delay(100);
  }
  throw new Error(title);
}
async function port() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const result = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return result;
}
async function rpc(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}
async function tool(name, args = {}) {
  const result = await rpc('tools/call', { name, arguments: args });
  assert.notEqual(result.isError, true, `${name}: ${JSON.stringify(result.structuredContent?.error)}`);
  return result.structuredContent;
}
async function sample(phase) {
  const ui = await page.evaluate(() => {
    const editor = window.kapEditor;
    const state = window.__renderSoak;
    const assembly = editor.viewport.assembly;
    return {
      draws: state.draws,
      gpu: { ...editor.viewport.renderer.info.memory },
      programs: editor.viewport.renderer.info.programs.length,
      heap: performance.memory?.usedJSHeapSize,
      parts: assembly?.parts.size,
      errors: assembly?.errors || [],
      lost: editor.viewport.renderer.getContext().isContextLost(),
      exportContexts: state.contexts.size,
    };
  });
  const info = await cdp.send('SystemInfo.getProcessInfo');
  const ids = info.processInfo
    .filter((process) => process.type === 'renderer')
    .map((process) => Math.round(process.id));
  const processes = ids.length
    ? JSON.parse(
        (
          await promisify(execFile)(
            'powershell.exe',
            [
              '-NoProfile',
              '-Command',
              `@(Get-Process -Id ${ids.join(',')} -ErrorAction SilentlyContinue | Select-Object Id,WorkingSet64,PrivateMemorySize64) | ConvertTo-Json -Compress`,
            ],
            { windowsHide: true },
          )
        ).stdout || '[]',
      )
    : [];
  const dumps = (await fs.readdir(dataDir, { recursive: true })).filter((name) =>
    name.endsWith('.dmp'),
  ).length;
  const value = {
    phase,
    elapsedSec: Math.round((Date.now() - report.soakStartedMs) / 1000),
    ...ui,
    rendererProcesses: Array.isArray(processes) ? processes : [processes],
    crashDumps: dumps,
  };
  report.samples.push(value);
  console.log(JSON.stringify(value));
  await fs.writeFile(path.join(runDir, 'report.json'), JSON.stringify(report, null, 2));
  return value;
}
try {
  await fs.mkdir(runDir, { recursive: true });
  const debug = await port();
  host = spawn(executable, ['--data-dir', dataDir, '--static-dir', staticDir], {
    cwd: path.dirname(executable),
    windowsHide: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-address=127.0.0.1 --remote-debugging-port=${debug}`,
    },
  });
  await until(
    async () => (await fetch(`http://127.0.0.1:${debug}/json/version`)).ok,
    'Native WebView2 did not start',
  );
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${debug}`);
  cdp = await browser.newBrowserCDPSession();
  session = await until(
    async () => JSON.parse(await fs.readFile(path.join(dataDir, 'session.json'), 'utf8')),
    'No native session',
  );
  page = await until(
    () =>
      browser
        .contexts()
        .flatMap((context) => context.pages())
        .find((value) => value.url().startsWith(session.baseUrl)),
    'No native app page',
  );
  page.setDefaultTimeout(0);
  page.setDefaultNavigationTimeout(0);
  page.on('pageerror', (error) => report.browserErrors.push(error.message));
  page.on('crash', () => {
    report.browserErrors.push('Native page crashed');
  });
  page.on('requestfailed', (request) => {
    if (!request.failure()?.errorText.includes('ERR_ABORTED')) {
      report.requestFailures.push({
        url: new URL(request.url()).pathname,
        error: request.failure()?.errorText,
      });
    }
  });
  await page.waitForFunction(() => !!window.kapEditor?.execute);
  await page.locator('#startup-loading').waitFor({ state: 'detached' });
  mcp = spawn(executable, ['--mcp', '--data-dir', dataDir, '--static-dir', staticDir], {
    cwd: path.dirname(executable),
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const abortRPC = (error) => {
    for (const request of pending.values()) {
      request.reject(error);
    }
    pending.clear();
  };
  mcp.once('error', abortRPC);
  mcp.once('exit', (code, signal) =>
    abortRPC(new Error('MCP process exited before acknowledgement: ' + code + ' / ' + signal)),
  );
  createInterface({ input: mcp.stdout }).on('line', (line) => {
    const message = JSON.parse(line);
    const request = pending.get(message.id);
    if (request) {
      clearTimeout(request.timer);
      pending.delete(message.id);
      message.error ? request.reject(new Error(message.error.message)) : request.resolve(message.result);
    }
  });
  await rpc('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'native-render-stability', version: '1' },
  });
  mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const project = JSON.parse(await fs.readFile(inputPath, 'utf8'));
  await tool('kap_project_import_data', { project });
  report.parts = project.parts.length;
  await page.evaluate(async () => {
    const editor = window.kapEditor;
    const viewport = editor.viewport;
    const original = viewport.renderer.render.bind(viewport.renderer);
    const state = (window.__renderSoak = { draws: 0, contexts: new Set() });
    viewport.renderer.render = (...args) => {
      state.draws++;
      return original(...args);
    };
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      if (kind.startsWith('webgl')) {
        state.contexts.add(this);
      }
      return getContext.call(this, kind, ...args);
    };
    await viewport.presentChanges();
  });
  report.soakStartedMs = Date.now();
  await sample('loaded');
  const part = project.parts.find((part) => !part.locked);
  const materialId = part.materialId;
  while (Date.now() - report.soakStartedMs < editSeconds * 1000) {
    const index = report.edits++;
    await tool('kap_material_update', {
      projectId: project.id,
      materialId,
      changes: { textureFilters: { brightness: index % 2 ? 0.95 : 1, contrast: 1, saturation: 1 } },
    });
    await tool('kap_part_transform', {
      projectId: project.id,
      partId: part.id,
      position: [part.position[0] + (index % 2 ? 0.01 : 0), part.position[1], part.position[2]],
    });
    await tool('kap_playback_set', {
      projectId: project.id,
      changes: { playing: false, time: index % 5, stepId: null },
    });
    await tool('kap_preview_image', { projectId: project.id, width: 256, height: 192, labels: false });
    report.previews++;
    if (index % 3 === 0) {
      await sample('editing');
    }
    await delay(1500);
  }
  await tool('kap_playback_set', {
    projectId: project.id,
    changes: { playing: false, time: 0, stepId: null },
  });
  await page.evaluate(async () => {
    await window.kapEditor.viewport.presentChanges();
  });
  await delay(1000);
  report.idleStart = await sample('idle-start');
  while (Date.now() - report.soakStartedMs < duration * 1000) {
    await delay(Math.min(30000, duration * 1000 - (Date.now() - report.soakStartedMs)));
    await sample('idle');
  }
  const end = report.samples.at(-1);
  report.idleGPUFrames = end.draws - report.idleStart.draws;
  assert.equal(report.idleGPUFrames, 0);
  assert.equal(end.crashDumps, 0);
  assert.equal(end.lost, false);
  assert.equal(end.parts, project.parts.length);
  assert.deepEqual(end.errors, []);
  assert.deepEqual(report.browserErrors, []);
  assert.deepEqual(report.requestFailures, []);
  assert.equal(end.exportContexts, 1);
  await page.screenshot({ path: path.join(runDir, 'native-after-soak.png') });
  report.passed = true;
} catch (error) {
  failure = error;
  report.error = { message: error.message, stack: error.stack };
  console.error(error.stack);
} finally {
  for (const item of pending.values()) {
    clearTimeout(item.timer);
  }
  if (mcp) {
    mcp.stdin.end();
    await Promise.race([once(mcp, 'exit').catch(() => {}), delay(1200)]);
    if (mcp.exitCode === null) {
      mcp.kill();
    }
  }
  if (host?.exitCode === null) {
    host.kill();
    await Promise.race([once(host, 'exit').catch(() => {}), delay(2000)]);
  }
  await browser?.close().catch(() => {});
  report.finishedAt = new Date().toISOString();
  await fs.writeFile(path.join(runDir, 'report.json'), JSON.stringify(report, null, 2));
  console.log('Report: ' + path.join(runDir, 'report.json'));
}
if (failure) {
  process.exitCode = 1;
}
