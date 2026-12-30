/** Full packaged frontend + isolated native host memory soak.
 * Never opens a desktop window or connects to the user's running instance.
 * Example: node scripts/idle-memory-check.mjs --duration 180 --edits 20 --label fixed
 * Baseline records threshold violations without failing the command.
 */
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const option = (name) => {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
};
const number = (name, fallback, min, max) => {
  const value = Number(option(name) ?? fallback);
  assert.ok(
    Number.isInteger(value) && value >= min && value <= max,
    `${name} must be an integer between ${min} and ${max}`,
  );
  return value;
};
const durationSeconds = number('--duration', 180, 1, 7200);
const editCount = number('--edits', 20, 0, 100);
const label = option('--label') || 'idle';
assert.match(label, /^[a-zA-Z0-9_-]{1,48}$/, '--label must be a short safe directory name');
const baseline = process.argv.includes('--baseline');
const staticDir = path.resolve(option('--static-dir') || path.join(root, 'dist'));
const executable = path.join(root, 'release', 'KaPluginEditor.exe');
const fixture = path.join(root, 'tmp', 'idle-memory', 'recovery.json');
const runID = `${label}-${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`;
const runDir = path.join(root, 'tmp', 'idle-memory', runID);
const dataDir = path.join(runDir, 'data');
const reportPath = path.join(runDir, 'report.json');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const runFile = promisify(execFile);
const MiB = 1048576;
const report = {
  startedAt: new Date().toISOString(),
  label,
  baseline,
  staticDir,
  executable,
  runDir,
  durationSeconds,
  editCount,
  passed: false,
  checks: [],
  samples: [],
  errors: [],
  requests: { polls: 0, controlPolls: 0, heartbeats: 0, diagnostics: 0, recoveryWrites: 0 },
};
let hostProcess;
let browser;
let page;
let pageCDP;
let browserCDP;
let hostInfo;
let fatal;
let hostStderr = '';
let pendingRecovery = 0;
let lastRecoveryFinished = 0;
function summary(value) {
  return String(value)
    .replace(/data:[^\s"'<>)]*/gi, '[embedded resource]')
    .replace(/\bBearer\s+[^\s"']+/gi, 'Bearer [redacted]')
    .replace(/\b(token|password|secret)\s*[:=]\s*[^\s,;]+/gi, '$1=[redacted]')
    .replace(/https?:\/\/[^\s"'<>)]*/gi, (text) => {
      try {
        const url = new URL(text);
        return url.origin + url.pathname;
      } catch {
        return '[URL]';
      }
    })
    .slice(0, 800);
}
function error(kind, message) {
  if (report.errors.length < 100) {
    report.errors.push({ kind, message: summary(message), timestamp: new Date().toISOString() });
  }
}
function check(name, passed, detail) {
  report.checks.push({ name, passed, detail });
  console.log(
    `${passed ? 'PASS' : baseline ? 'BASELINE' : 'FAIL'} ${name}${detail === undefined ? '' : ' ' + JSON.stringify(detail)}`,
  );
}
async function saveReport() {
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
}
async function hostStatus() {
  const response = await fetch(hostInfo.baseUrl + '/__kap/status', {
    headers: { Authorization: 'Bearer ' + hostInfo.token },
  });
  assert.equal(response.status, 200);
  return response.json();
}
async function waitForHost() {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (hostProcess.exitCode !== null) {
      throw new Error(`Isolated host exited (${hostProcess.exitCode}): ${summary(hostStderr)}`);
    }
    try {
      hostInfo = JSON.parse(await fs.readFile(path.join(dataDir, 'session.json'), 'utf8'));
      if ((await hostStatus()).instanceId === hostInfo.instanceId) {
        return;
      }
    } catch {}
    await delay(100);
  }
  throw new Error('Isolated host failed to publish its session');
}
async function processMemory() {
  try {
    const { processInfo } = await browserCDP.send('SystemInfo.getProcessInfo');
    const own = processInfo.filter((info) =>
      ['renderer', 'browser', 'GPU', 'GPU Process', 'gpu-process'].includes(info.type),
    );
    if (process.platform !== 'win32') {
      return { available: false, reason: 'Windows process counters unavailable' };
    }
    const ids = own.map((info) => Number(info.id)).filter((id) => Number.isInteger(id) && id > 0);
    if (!ids.length) {
      return { available: false, reason: 'No browser process IDs supplied by CDP' };
    }
    const command = `$ids = @(${ids.join(',')}); @(Get-Process -Id $ids -ErrorAction SilentlyContinue | Select-Object Id,PrivateMemorySize64,WorkingSet64) | ConvertTo-Json -Compress`;
    const { stdout } = await runFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', command],
      { windowsHide: true, timeout: 10000, maxBuffer: 1024 * 1024 },
    );
    const values = JSON.parse(stdout || '[]');
    const list = Array.isArray(values) ? values : [values];
    const processes = own.map((info) => {
      const found = list.find((item) => item.Id === info.id);
      return {
        pid: info.id,
        type: info.type,
        cpuTime: info.cpuTime,
        privateBytes: found?.PrivateMemorySize64 ?? null,
        workingSetBytes: found?.WorkingSet64 ?? null,
      };
    });
    const renderers = processes.filter((info) => info.type === 'renderer');
    return {
      available: true,
      rendererPrivateBytes: renderers.reduce((sum, item) => sum + (item.privateBytes || 0), 0),
      rendererWorkingSetBytes: renderers.reduce((sum, item) => sum + (item.workingSetBytes || 0), 0),
      processes,
    };
  } catch (cause) {
    return { available: false, reason: summary(cause.message || cause) };
  }
}
async function sample(phase, gc = false, idleElapsedSeconds) {
  if (gc) {
    await pageCDP.send('HeapProfiler.collectGarbage');
    await delay(150);
    await pageCDP.send('HeapProfiler.collectGarbage');
  }
  // These references are already installed by the renderer. Do NOT use engine.state,
  // engine.getProject(), or kapEditor.state here: those clone artwork in old builds.
  const app = await page.evaluate(() => {
    const editor = window.kapEditor;
    const viewport = editor.viewport;
    const project = viewport.project;
    const info = viewport.renderer.info;
    return {
      projectId: project?.id,
      revision: project?.revision,
      partCount: project?.parts.length,
      assetCount: project?.assets.length,
      assetCharacters: project?.assets.reduce((sum, asset) => sum + (asset.dataUrl?.length || 0), 0),
      gpu: {
        geometries: info.memory.geometries,
        textures: info.memory.textures,
        programs: info.programs?.length || 0,
      },
      sceneErrors: viewport.assembly?.errors || [],
      raf: { ...window.__idleMemoryRAF },
      decodeErrors: [...window.__idleMemoryDecodeErrors],
      documentVisible: document.visibilityState === 'visible',
    };
  });
  const [heap, dom, processes, status] = await Promise.all([
    pageCDP.send('Runtime.getHeapUsage'),
    pageCDP.send('Memory.getDOMCounters'),
    processMemory(),
    hostStatus(),
  ]);
  const item = {
    phase,
    timestamp: new Date().toISOString(),
    gc,
    ...(idleElapsedSeconds === undefined ? {} : { idleElapsedSeconds }),
    heap,
    dom,
    processes,
    app,
    bridge: { connected: status.frontendConnected, busy: status.busy, queued: status.queued },
  };
  report.samples.push(item);
  await saveReport();
  console.log(
    `SAMPLE ${phase} heap=${(heap.usedSize / MiB).toFixed(2)}MiB rendererPrivate=${processes.available ? (processes.rendererPrivateBytes / MiB).toFixed(2) : 'unavailable'}MiB RAF=${app.raf.callbacks} textures=${app.gpu.textures}`,
  );
  return item;
}
async function settle() {
  await page.evaluate(async () => {
    await window.kapEditor.viewport.whenReady();
  });
  // Allow the 800ms recovery debounce, image decode, camera damping and disk write
  // to finish. This does not force GC or touch playback/render state.
  const minimum = Date.now() + 4000;
  const deadline = Date.now() + 120000;
  do {
    await delay(200);
    if (!pendingRecovery && Date.now() >= minimum && Date.now() - lastRecoveryFinished > 1500) {
      return;
    }
  } while (Date.now() < deadline);
  throw new Error('Recovery writes did not settle');
}
async function call(name, args) {
  const response = await fetch(hostInfo.baseUrl + '/__kap/call', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + hostInfo.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, arguments: args }),
  });
  assert.equal(response.status, 200, `${name} HTTP status`);
  const value = await response.json();
  assert.equal(value.error, undefined, `${name}: ${summary(value.error?.message || '')}`);
  return value.result;
}
try {
  await fs.access(executable);
  await fs.access(path.join(staticDir, 'index.html'));
  await fs.access(fixture);
  await fs.mkdir(dataDir, { recursive: true });
  await fs.copyFile(fixture, path.join(dataDir, 'recovery.json'));
  report.fixtureBytes = (await fs.stat(fixture)).size;
  report.fixtureSHA256 = crypto
    .createHash('sha256')
    .update(await fs.readFile(fixture))
    .digest('hex');
  // --serve is this application's host-only mode; it never constructs a WebView.
  hostProcess = spawn(executable, ['--serve', '--data-dir', dataDir, '--static-dir', staticDir], {
    cwd: path.dirname(executable),
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  hostProcess.stderr.on('data', (chunk) => {
    hostStderr = (hostStderr + chunk.toString()).slice(-4096);
  });
  hostProcess.on('error', (cause) => error('host-process', cause.message));
  await waitForHost();
  browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--disable-dev-shm-usage'] });
  browserCDP = await browser.newBrowserCDPSession();
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  await context.addInitScript(() => {
    const request = window.requestAnimationFrame.bind(window);
    const cancel = window.cancelAnimationFrame.bind(window);
    const counts = (window.__idleMemoryRAF = { requested: 0, callbacks: 0, cancelled: 0 });
    window.requestAnimationFrame = (callback) => {
      counts.requested++;
      return request((time) => {
        counts.callbacks++;
        callback(time);
      });
    };
    window.cancelAnimationFrame = (id) => {
      counts.cancelled++;
      cancel(id);
    };
    const failures = (window.__idleMemoryDecodeErrors = []);
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = function (...args) {
      return decode.apply(this, args).catch((cause) => {
        if (failures.length < 100) {
          failures.push({ kind: 'decode', message: String(cause?.message || cause).slice(0, 300) });
        }
        throw cause;
      });
    };
    window.addEventListener(
      'error',
      (event) => {
        if (event.target instanceof HTMLImageElement && failures.length < 100) {
          failures.push({ kind: 'image-resource', message: 'Image resource failed to load' });
        }
      },
      true,
    );
  });
  page = await context.newPage();
  pageCDP = await context.newCDPSession(page);
  page.on('pageerror', (cause) => error('page-error', cause.message));
  page.on('crash', () => error('page-crash', 'Browser renderer crashed'));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      error('console-error', message.text());
    }
  });
  page.on('requestfailed', (request) =>
    error('request-failed', `${request.resourceType()}: ${request.failure()?.errorText} ${request.url()}`),
  );
  page.on('response', (response) => {
    if (response.status() >= 400) {
      error('http-error', `${response.status()} ${response.url()}`);
    }
  });
  page.on('request', (request) => {
    let endpoint;
    try {
      endpoint = new URL(request.url()).pathname;
    } catch {
      return;
    }
    const names = {
      '/__kap/poll': 'polls',
      '/__kap/control-poll': 'controlPolls',
      '/__kap/heartbeat': 'heartbeats',
      '/__kap/diagnostics/events': 'diagnostics',
    };
    if (names[endpoint]) {
      report.requests[names[endpoint]]++;
    }
    if (endpoint === '/__kap/recovery' && request.method() === 'PUT') {
      pendingRecovery++;
      report.requests.recoveryWrites++;
    }
  });
  const recoveryDone = (request) => {
    if (request.url().split('?')[0].endsWith('/__kap/recovery') && request.method() === 'PUT') {
      pendingRecovery = Math.max(0, pendingRecovery - 1);
      lastRecoveryFinished = Date.now();
    }
  };
  page.on('requestfinished', recoveryDone);
  page.on('requestfailed', recoveryDone);
  await page.goto(hostInfo.baseUrl + '/index.html?host=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(
    () => window.kapEditor?.viewport?.project && !document.getElementById('startup-loading'),
    undefined,
    { timeout: 120000 },
  );
  const connectedDeadline = Date.now() + 20000;
  while (!(await hostStatus()).frontendConnected && Date.now() < connectedDeadline) {
    await delay(100);
  }
  assert.equal((await hostStatus()).frontendConnected, true, 'Native bridge connected');
  await settle();
  const loaded = await sample('loaded-retained', true);
  assert.ok(loaded.app.assetCount > 0, 'The copied recovery must contain actual image assets');
  const target = await page.evaluate(() => {
    const project = window.kapEditor.viewport.project;
    const part = project.parts.find((value) => !value.locked);
    if (!part) {
      throw new Error('The fixture requires an unlocked part for edit stress');
    }
    return { projectId: project.id, partId: part.id, name: part.name, position: [...part.position] };
  });
  const startedEdits = Date.now();
  for (let index = 0; index < editCount; index++) {
    const last = index === editCount - 1;
    await call('kap_part_update', {
      projectId: target.projectId,
      partId: target.partId,
      changes: {
        name: last ? target.name : `内存验收 ${index + 1}`,
        position: last
          ? target.position
          : target.position.map((value, axis) => value + (axis === 0 ? (index + 1) * 0.01 : 0)),
      },
    });
  }
  report.editDurationMs = Date.now() - startedEdits;
  await settle();
  const edited = await sample('edited-retained', true, 0);
  const start = Date.now();
  const countersBefore = { ...report.requests };
  let next = Math.min(30, durationSeconds);
  while (next <= durationSeconds) {
    await delay(Math.max(0, start + next * 1000 - Date.now()));
    await sample('idle-natural', false, (Date.now() - start) / 1000);
    if (next === durationSeconds) {
      break;
    }
    next = Math.min(next + 30, durationSeconds);
  }
  const final = await sample('idle-final-retained', true, (Date.now() - start) / 1000);
  const editedDelta = edited.heap.usedSize - loaded.heap.usedSize;
  const idleDelta = final.heap.usedSize - edited.heap.usedSize;
  report.summary = {
    editedRetainedDeltaMiB: editedDelta / MiB,
    idleRetainedDeltaMiB: idleDelta / MiB,
    idleRAFCallbacks: final.app.raf.callbacks - edited.app.raf.callbacks,
    idleRequests: Object.fromEntries(
      Object.keys(countersBefore).map((key) => [key, report.requests[key] - countersBefore[key]]),
    ),
    maxNaturalHeapMiB:
      Math.max(
        ...report.samples
          .filter((value) => value.phase === 'idle-natural')
          .map((value) => value.heap.usedSize),
      ) / MiB,
  };
  check('20-style edits retain less than 64 MiB additional heap', editedDelta < 64 * MiB, {
    edits: editCount,
    deltaMiB: editedDelta / MiB,
  });
  check('Idle retained heap grows less than 8 MiB after GC', idleDelta < 8 * MiB, {
    seconds: durationSeconds,
    deltaMiB: idleDelta / MiB,
  });
  check('Idle schedules zero animation-frame callbacks', report.summary.idleRAFCallbacks === 0, {
    callbacks: report.summary.idleRAFCallbacks,
  });
  check(
    'Idle GPU geometry/texture/program counts stay unchanged',
    JSON.stringify(edited.app.gpu) === JSON.stringify(final.app.gpu),
    { before: edited.app.gpu, after: final.app.gpu },
  );
  check(
    'Workspace revision and source image sizes stay unchanged while idle',
    edited.app.revision === final.app.revision &&
      loaded.app.assetCharacters === final.app.assetCharacters &&
      loaded.app.assetCount === final.app.assetCount,
  );
  check(
    'Native bridge remains connected and idle',
    final.bridge.connected && !final.bridge.busy && final.bridge.queued === 0,
    final.bridge,
  );
  check(
    'Native polls and logs continue during idle',
    durationSeconds < 35 ||
      (report.summary.idleRequests.polls > 0 &&
        report.summary.idleRequests.controlPolls > 0 &&
        report.summary.idleRequests.heartbeats > 0 &&
        report.summary.idleRequests.diagnostics > 0),
    report.summary.idleRequests,
  );
  check(
    'No browser, texture decode, or resource errors',
    report.errors.length === 0 && final.app.sceneErrors.length === 0 && final.app.decodeErrors.length === 0,
    {
      browser: report.errors.length,
      scene: final.app.sceneErrors.length,
      decode: final.app.decodeErrors.length,
    },
  );
  report.passed = report.checks.every((item) => item.passed);
} catch (cause) {
  fatal = cause;
  error('test-failure', cause.message || cause);
} finally {
  report.finishedAt = new Date().toISOString();
  // Save before teardown: cancelled long-polls caused by closing our own browser
  // are expected shutdown events, not errors produced during the memory soak.
  await fs.mkdir(runDir, { recursive: true });
  await saveReport();
  page?.removeAllListeners();
  await browser?.close().catch(() => {});
  if (hostProcess && hostProcess.exitCode === null && hostProcess.signalCode === null) {
    hostProcess.kill();
    await Promise.race([new Promise((resolve) => hostProcess.once('exit', resolve)), delay(2000)]);
  }
}
console.log(`REPORT ${reportPath}`);
if (fatal || (!baseline && !report.passed)) {
  process.exitCode = 1;
}
