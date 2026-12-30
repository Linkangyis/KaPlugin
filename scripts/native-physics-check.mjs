/** Real packaged WebView2 + MCP STDIO physics acceptance. Only isolated test data is changed. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright';
import JSZip from 'jszip';
import { verifyProductionDemo } from './production-demo-acceptance.mjs';

const root = process.cwd();
const executable = 'D:/XListCom/KaPluginUserApp/KaPluginEditor.exe';
const staticAt = process.argv.indexOf('--static-dir');
const staticArgs = staticAt < 0 ? [] : ['--static-dir', path.resolve(process.argv[staticAt + 1])];
const runDir = path.join(root, 'tmp/native-physics', new Date().toISOString().replace(/[:.]/g, '-'));
const dataDir = path.join(runDir, 'data');
const report = {
  startedAt: new Date().toISOString(),
  executable,
  runDir,
  passed: false,
  checks: [],
  screenshots: [],
  errors: [],
  externalRequests: [],
};
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const check = (name, detail) => {
  report.checks.push({ name, detail });
  console.log('PASS ' + name);
};
async function until(fn, label) {
  for (let i = 0; i < 300; i++) {
    try {
      const value = await fn();
      if (value) {
        return value;
      }
    } catch {}
    await delay(100);
  }
  throw new Error(label);
}
async function port() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const result = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return result;
}
let host;
let mcp;
let browser;
let page;
let session;
let failure;
const pending = new Map();
let nextId = 1;
async function rpc(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}
async function tool(name, args = {}) {
  const result = await rpc('tools/call', { name, arguments: args });
  const value = result.structuredContent;
  assert.notEqual(result.isError, true, JSON.stringify(value));
  return value;
}
async function shot(name) {
  const file = path.join(runDir, name + '.png');
  await page.screenshot({ path: file });
  report.screenshots.push(file);
}
try {
  await fs.mkdir(runDir, { recursive: true });
  const debug = await port();
  host = spawn(executable, ['--data-dir', dataDir, ...staticArgs], {
    cwd: path.dirname(executable),
    windowsHide: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-address=127.0.0.1 --remote-debugging-port=${debug}`,
    },
  });
  await until(async () => {
    const r = await fetch(`http://127.0.0.1:${debug}/json/version`);
    return r.ok;
  }, 'Native WebView2 did not start');
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${debug}`);
  session = await until(
    async () => JSON.parse(await fs.readFile(path.join(dataDir, 'session.json'), 'utf8')),
    'No host session',
  );
  page = await until(
    () =>
      browser
        .contexts()
        .flatMap((c) => c.pages())
        .find((p) => p.url().startsWith(session.baseUrl)),
    'No app page',
  );
  page.setDefaultTimeout(0);
  page.setDefaultNavigationTimeout(0);
  page.on('pageerror', (e) => report.errors.push(e.message));
  page.on('request', (r) => {
    if (/^https?:/.test(r.url()) && !r.url().startsWith(session.baseUrl)) {
      report.externalRequests.push(r.url());
    }
  });
  await page.waitForFunction(() => !!window.kapEditor?.execute);
  await page.locator('#startup-loading').waitFor({ state: 'detached' });
  await until(async () => {
    const response = await fetch(session.baseUrl + '/__kap/status', {
      headers: { Authorization: 'Bearer ' + session.token },
    });
    return (await response.json()).frontendConnected;
  }, 'Frontend disconnected');
  mcp = spawn(executable, ['--mcp', '--data-dir', dataDir, ...staticArgs], {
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
  mcp.once('exit', (code, signal) => abortRPC(new Error(`MCP exited code=${code} signal=${signal}`)));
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
    clientInfo: { name: 'native-physics-test', version: '1' },
  });
  mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const names = [];
  let cursor;
  do {
    const r = await rpc('tools/list', cursor ? { cursor } : {});
    names.push(...r.tools.map((t) => t.name));
    cursor = r.nextCursor;
  } while (cursor);
  for (const name of [
    'kap_physics_check',
    'kap_physics_settings_get',
    'kap_physics_settings_set',
    'kap_assembly_check',
  ]) {
    assert.ok(names.includes(name));
  }
  assert.equal(names.length, 126);
  check('Final native client and MCP expose all 126 tools');
  const projectId = (await tool('kap_project_create', { name: '生产前物理检查验收' })).projectId;
  const moduleId = (await tool('kap_module_create', { projectId, name: '悬空屋顶模块' })).id;
  const partId = (
    await tool('kap_part_create', {
      projectId,
      name: '缺少支撑的屋面',
      code: 'ROOF-01',
      shape: 'rectangle',
      width: 70,
      height: 55,
      position: [0, 100, 0],
      rotation: [-90, 0, 0],
      moduleId,
      visible: false,
      locked: true,
    })
  ).id;
  const defaults = await tool('kap_physics_settings_get', { projectId });
  assert.equal(defaults.physics.durationSec, 3);
  assert.equal(defaults.physics.displacementThresholdMm, 5);
  await tool('kap_physics_settings_set', { projectId, changes: { durationSec: 1 } });
  const before = await page.evaluate(
    (id) => JSON.stringify(window.kapEditor.engine.getProject(id)),
    projectId,
  );
  const result = await tool('kap_physics_check', { projectId });
  assert.equal(result.valid, false);
  assert.ok(result.physics.maxDropMm > 95);
  assert.equal(result.physics.checkedHiddenParts, 1);
  assert.equal(result.physics.checkedLockedParts, 1);
  assert.deepEqual(result.physics.modules[0].movedPartIds, [partId]);
  report.failedPhysics = result.physics;
  assert.equal(
    await page.evaluate((id) => JSON.stringify(window.kapEditor.engine.getProject(id)), projectId),
    before,
  );
  check('Real MCP runs packaged WASM offline; hidden and locked roof falls with module attribution');
  // Changing a board profile is deliberately blocked while any assigned part is
  // locked. The read-only physics assertion above already verified locked parts.
  await tool('kap_part_update', { projectId, partId, changes: { locked: false } });
  await page.locator('[data-right="production"]').click();
  await page.locator('form[data-form="production"] input[name="spacing"]').fill('9');
  await page.locator('form[data-form="production"] input[name="labelFontSizeMm"]').fill('3');
  await page.locator('form[data-form="production"] input[name="partLabels"]').uncheck();
  await page.locator('form[data-form="physics"] input[name="durationSec"]').fill('1.5');
  await page.locator('[data-action="physics-check"]:visible').last().click();
  await page.locator('.physics-result-title.failed').waitFor();
  assert.match(await page.locator('.physics-report').innerText(), /悬空屋顶模块/);
  assert.match(await page.locator('.physics-report').innerText(), /ROOF-01/);
  const applied = await tool('kap_project_get', { projectId });
  assert.equal(applied.project.physics.durationSec, 1.5);
  assert.equal(applied.project.manufacturing.spacing, 9);
  assert.equal(applied.project.manufacturing.partLabels, false);
  assert.equal(applied.project.manufacturing.labelFontSizeMm, 3);
  check(
    'UI commits production/physics forms including external print-label controls before checking and displays abnormal modules',
  );
  await shot('01-failed-modules');
  await page.locator('.physics-section-title [data-action="physics-focus"]').click();
  assert.deepEqual(await page.evaluate(() => window.kapEditor.state.selection), [partId]);
  assert.ok(await page.locator(`#left-content [data-part="${partId}"].selected`).count());
  check('Locate selects the actual hidden part in the layer list without changing visibility');
  await tool('kap_manufacturing_set', { projectId, changes: { partLabels: true, labelFontSizeMm: 2.5 } });
  const labelSettings = await tool('kap_manufacturing_get', { projectId });
  assert.equal(labelSettings.manufacturing.partLabels, true);
  assert.equal(labelSettings.manufacturing.labelFontSizeMm, 2.5);
  assert.equal(await page.locator('input[name="partLabels"]').isChecked(), true);
  check('Real MCP exposes and changes print labels; the native production form synchronizes immediately');
  await tool('kap_part_update', { projectId, partId, changes: { name: '缺少支撑的屋面 · 修改后' } });
  await page.locator('.physics-stale:not([hidden])').waitFor();
  await tool('kap_layout_pack', { projectId });
  const blockedPath = path.join(runDir, 'must-not-exist.zip');
  const blocked = await rpc('tools/call', {
    name: 'kap_export_production',
    arguments: { projectId, outputPath: blockedPath, includeTutorial: false },
  });
  assert.equal(blocked.isError, true);
  assert.equal(blocked.structuredContent.error.code, 'PHYSICS_FAILED');
  assert.ok(blocked.structuredContent.error.details.physics.modules[0].movedPartIds.includes(partId));
  await assert.rejects(fs.access(blockedPath));
  check('MCP production export rejects an unstable model before writing a file; old UI report becomes stale');
  await tool('kap_part_transform', { projectId, partId, position: [0, 1, 0] });
  await tool('kap_part_update', { projectId, partId, changes: { visible: true } });
  await tool('kap_layout_pack', { projectId });
  const stable = await tool('kap_production_preflight', { projectId });
  assert.equal(stable.valid, true, JSON.stringify(stable.diagnostics));
  assert.equal(stable.physics.passed, true);
  report.stablePhysics = stable.physics;
  // Close the previous modeless report, then exercise the actual production preflight button.
  await page.locator('#output-close').click();
  await page.locator('#properties [data-action="preflight"]').click();
  await page.locator('.preflight-report > .physics-result-title.passed').waitFor();
  await shot('02-passed');
  await page.evaluate(() => {
    const evidence = { maxCards: 0, messages: [], observer: null };
    evidence.observer = new MutationObserver(() => {
      const cards = [...document.querySelectorAll('.physics-progress:not([hidden])')];
      evidence.maxCards = Math.max(evidence.maxCards, cards.length);
      const text = cards[0]?.querySelector('[role="status"]')?.textContent;
      if (text && !evidence.messages.includes(text)) {
        evidence.messages.push(text);
      }
    });
    evidence.observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    window.__exportProgressEvidence = evidence;
  });
  const outputPath = path.join(runDir, 'stable-production.zip');
  const exportJob = tool('kap_export_production', { projectId, outputPath, includeTutorial: false });
  await page.locator('.physics-progress[data-progress-kind="export"]:not([hidden])').waitFor();
  await shot('03-export-progress');
  await exportJob;
  await page.locator('.physics-progress').waitFor({ state: 'hidden' });
  const progressEvidence = await page.evaluate(() => {
    const evidence = window.__exportProgressEvidence;
    evidence.observer.disconnect();
    return { maxCards: evidence.maxCards, messages: evidence.messages };
  });
  assert.equal(progressEvidence.maxCards, 1);
  assert.ok(progressEvidence.messages.some((message) => message.includes('印刷')));
  assert.ok(progressEvidence.messages.some((message) => message.includes('封装生产 ZIP')));
  report.exportProgress = progressEvidence;
  check(
    'Real MCP production export uses one shared native progress card through printing, compression and write completion',
  );
  const zip = await JSZip.loadAsync(await fs.readFile(outputPath));
  const savedReport = JSON.parse(await zip.file('physics-report.json').async('string'));
  assert.equal(savedReport.passed, true);
  assert.equal(savedReport.projectId, projectId);
  check('Stable grounded sheet passes UI/MCP preflight and production ZIP contains its real physics report');
  const savedPath = path.join(runDir, 'physics.kaproj');
  await tool('kap_project_save', { projectId, outputPath: savedPath });
  await tool('kap_project_close', { projectId });
  await tool('kap_project_open', { inputPath: savedPath });
  assert.equal((await tool('kap_physics_settings_get', { projectId })).physics.durationSec, 1.5);
  check('Physics parameters survive saving and reopening the native project package');
  const demo = (await tool('kap_load_example')).projectId;
  const demoBefore = await page.evaluate(
    (id) => JSON.stringify(window.kapEditor.engine.getProject(id)),
    demo,
  );
  const demoResult = await tool('kap_physics_check', { projectId: demo });
  report.demoPhysics = demoResult.physics;
  assert.equal(demoResult.physics.bodyCount, 31);
  assert.equal(demoResult.valid, false);
  if (demoResult.physics.status === 'error') {
    assert.equal(demoResult.physics.error?.code, 'PHYSICS_CONTACT_QUALITY_ERROR');
    assert.ok(demoResult.physics.contactQuality.intersectionPairCount > 0);
  } else {
    assert.equal(demoResult.physics.status, 'failed');
    assert.equal(demoResult.physics.contactQuality.status, 'passed');
  }
  assert.equal(
    await page.evaluate((id) => JSON.stringify(window.kapEditor.engine.getProject(id)), demo),
    demoBefore,
  );
  check(
    'Unsafe legacy 31-piece demo is rejected without modifying its geometry, and any penetrating numerical result is explicitly marked unreliable',
    { status: demoResult.physics.status, pairs: demoResult.physics.contactQuality.intersectionPairCount },
  );
  const modelAt = process.argv.indexOf('--physics-model-input');
  if (modelAt >= 0) {
    const geometry = JSON.parse(await fs.readFile(process.argv[modelAt + 1], 'utf8'));
    const id = (await tool('kap_project_create', { name: '毫米插槽数值核验副本' })).projectId;
    const base = (await tool('kap_project_get', { projectId: id })).project;
    const copy = {
      ...base,
      ...geometry,
      id,
      name: '毫米插槽数值核验副本',
      parts: geometry.parts.map((p) => ({ ...p, materialId: base.materials[0].id })),
    };
    await tool('kap_project_import_data', { project: copy, replace: true });
    const initial = JSON.stringify((await tool('kap_project_get', { projectId: id })).project);
    const glued = (await tool('kap_physics_check', { projectId: id })).physics;
    assert.equal(glued.status, 'passed');
    assert.equal(glued.contactQuality.status, 'passed');
    assert.ok(glued.maxDisplacementMm < 0.5);
    assert.equal(glued.numerics.substeps, 4);
    assert.deepEqual(glued.glueAssumptions.glueOnlyParts.map((p) => p.code).sort(), ['C03', 'C04']);
    assert.equal(JSON.stringify((await tool('kap_project_get', { projectId: id })).project), initial);
    report.tightFitPhysics = {
      status: glued.status,
      parts: glued.bodyCount,
      maxDisplacementMm: glued.maxDisplacementMm,
      contactQuality: glued.contactQuality,
      numerics: glued.numerics,
      glueAssumptions: glued.glueAssumptions,
    };
    const unglued = structuredClone(copy);
    const ids = new Set(unglued.parts.filter((p) => ['C03', 'C04'].includes(p.code)).map((p) => p.id));
    unglued.joints = unglued.joints.filter(
      (j) => j.type !== 'glue' || (!ids.has(j.partA) && !ids.has(j.partB)),
    );
    await tool('kap_project_import_data', { project: unglued, replace: true });
    const invalid = (await tool('kap_physics_check', { projectId: id })).physics;
    assert.equal(invalid.status, 'error');
    assert.equal(invalid.passed, false);
    assert.equal(invalid.error.code, 'PHYSICS_CONTACT_QUALITY_ERROR');
    assert.equal(invalid.parts.length, 39);
    assert.ok(invalid.contactQuality.pairs.some((p) => [p.codeA, p.codeB].sort().join(',') === 'C04,R02'));
    report.ungluedPhysics = {
      status: invalid.status,
      error: invalid.error,
      contactQuality: invalid.contactQuality,
    };
    await page.locator('#output-close').click();
    await page.locator('[data-right="production"]').click();
    await page.locator('[data-action="physics-check"]:visible').last().click();
    await page.getByText('物理结果不可靠', { exact: true }).waitFor();
    assert.match(await page.locator('.physics-report').innerText(), /位移记录仅供排查计算问题/);
    assert.equal(await page.locator('.physics-result-title.passed').count(), 0);
    await shot('04-contact-quality');
    check(
      'Real native/MCP millimetre slots hold the recorded glued assembly; unglued end-state penetration stays unreliable and its diagnostic records never claim production approval',
      { gluedMaxMm: glued.maxDisplacementMm, ungluedStatus: invalid.status },
    );
  }
  const perfAt = process.argv.indexOf('--performance-input');
  if (perfAt >= 0) {
    const inputs = JSON.parse(await fs.readFile(process.argv[perfAt + 1], 'utf8'));
    const input = inputs.reduce((a, b) => (a.parts.length > b.parts.length ? a : b));
    const perfId = (
      await tool('kap_project_create', { name: '物理性能回归 · ' + input.parts.length + ' 片副本' })
    ).projectId;
    const clone = (await tool('kap_project_get', { projectId: perfId })).project;
    Object.assign(clone, {
      parts: input.parts.map((part) => ({ ...part, materialId: clone.materials[0].id, notes: '' })),
      modules: input.modules,
      joints: input.joints,
      physics: input.settings,
    });
    await tool('kap_project_import_data', { project: clone, replace: true });
    const cancellation = tool('kap_physics_check', { projectId: perfId });
    await page.locator('.physics-progress:not([hidden])').waitFor();
    await shot('03-performance-progress');
    const cancelStart = Date.now();
    await page.locator('[data-cancel-physics]').click();
    const cancelled = await cancellation;
    const cancelMs = Date.now() - cancelStart;
    assert.equal(cancelled.physics.error.code, 'PHYSICS_CANCELLED');
    assert.ok(cancelMs < 2500, 'UI cancellation failed to release the command promptly');
    await page.locator('.physics-progress').waitFor({ state: 'hidden' });
    check(
      'Progress panel cancels an active native/MCP simulation immediately without blocking the command queue',
      { cancelMs },
    );
    const start = Date.now();
    const fresh = await tool('kap_physics_check', { projectId: perfId });
    const freshMs = Date.now() - start;
    assert.notEqual(fresh.physics.status, 'error');
    assert.equal(fresh.physics.cache.hit, false);
    assert.equal(fresh.physics.steps, 360);
    const repeatedAt = Date.now();
    const cached = await tool('kap_physics_check', { projectId: perfId });
    const cacheMs = Date.now() - repeatedAt;
    assert.equal(cached.physics.cache.hit, true);
    assert.deepEqual(cached.physics.parts, fresh.physics.parts);
    assert.ok(cacheMs < 2000, 'Unchanged structure should not be simulated again');
    report.performance = {
      parts: input.parts.length,
      colliders: fresh.physics.colliderCount,
      cancelMs,
      freshMs,
      cacheMs,
      status: fresh.physics.status,
      steps: fresh.physics.steps,
    };
    check(
      'The user scene copy finishes its full simulation in the packaged client and immediately reuses an identical result',
      report.performance,
    );
  }
  if (process.argv.includes('--production-demo')) {
    await verifyProductionDemo({ tool, rpc, page, runDir, report, root });
  }
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.externalRequests, []);
  check('No page exceptions or external network requests');
  report.passed = true;
} catch (error) {
  failure = error;
  report.error = { message: error.message, stack: error.stack };
  console.error(error.stack);
  if (page && !page.isClosed()) {
    await shot('failure').catch(() => {});
  }
} finally {
  for (const request of pending.values()) {
    clearTimeout(request.timer);
  }
  if (mcp) {
    mcp.stdin.end();
    await Promise.race([once(mcp, 'exit').catch(() => {}), delay(1200)]);
    if (mcp.exitCode === null) {
      mcp.kill();
    }
  }
  if (host && host.exitCode === null) {
    host.kill();
    await Promise.race([once(host, 'exit').catch(() => {}), delay(2000)]);
  }
  await browser?.close().catch(() => {});
  report.finishedAt = new Date().toISOString();
  await fs.writeFile(
    path.join(root, 'test/native-physics-report.json'),
    JSON.stringify(report, null, 2) + '\n',
  );
  console.log('Report: test/native-physics-report.json');
}
if (failure) {
  process.exitCode = 1;
}
