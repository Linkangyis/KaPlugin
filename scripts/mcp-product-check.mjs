/** Actual release EXE + authenticated HTTP bridge + browser frontend + MCP STDIO.
 * Run only after dist and its generated tool-catalog.json are ready.
 * The browser owns an isolated temporary context; user data and global MCP config are untouched.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import crypto from 'node:crypto';
import JSZip from 'jszip';
import Ajv from 'ajv';
import { chromium } from 'playwright';
import { verifyStagedEditing } from './mcp-staged-scenario.mjs';
import { verifyMaterialLayers } from './materials-mcp-scenario.mjs';
import { verifyAssemblyVideo } from './video-mcp-scenario.mjs';
import { verifyImageExports } from './image-mcp-scenario.mjs';
import { verifyDiagnostics } from './diagnostics-mcp-scenario.mjs';
import { verifyMultiStock } from './multi-stock-mcp-scenario.mjs';
import { verifyNormalMaps } from './normal-mcp-scenario.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? undefined : process.argv[i + 1];
};
const executable = path.resolve(arg('--executable') || path.join(root, 'release', 'KaPluginEditor.exe'));
const staticDir = path.resolve(arg('--static-dir') || path.join(root, 'dist'));
const runID = new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex');
const runDir = path.join(root, 'tmp', 'test-host', runID);
const dataDir = path.join(runDir, 'data');
const outputDir = path.join(runDir, 'exports');
const reportPath = path.join(root, 'test', 'mcp-product-report.json');
const scenario = JSON.parse(await fs.readFile(path.join(root, 'test', 'mcp-product-scenario.json'), 'utf8'));
const report = {
  startedAt: new Date().toISOString(),
  executable,
  staticDir,
  runDir,
  passed: false,
  checks: [],
  artifacts: [],
  transcript: [],
  browserErrors: [],
  consoleErrors: [],
  expectedConsoleErrors: [],
};
const expectedBlockedPaths = new Set();
let hostProcess;
let mcpProcess;
let browser;
let page;
let hostInfo;
let mcp;
let failed;
const childErrors = { host: '', mcp: '' };
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const check = (name, detail) => {
  report.checks.push({ name, passed: true, ...(detail === undefined ? {} : { detail }) });
  console.log('PASS ' + name);
};
function evidenceMessage(message) {
  const copy = structuredClone(message);
  for (const item of copy.result?.content || []) {
    if (item.type === 'image' && typeof item.data === 'string') {
      const bytes = Buffer.from(item.data, 'base64');
      item.data = '[image bytes omitted from transcript]';
      item.byteLength = bytes.length;
      item.sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    }
  }
  return copy;
}

class StdioClient {
  nextID = 1;
  pending = new Map();
  constructor(child) {
    this.child = child;
    this.lines = createInterface({ input: child.stdout });
    this.lines.on('line', (line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch (error) {
        this.abort(new Error('Non-protocol text on MCP stdout: ' + line.slice(0, 180)));
        return;
      }
      report.transcript.push({ direction: 'server_to_client', message: evidenceMessage(message) });
      if (message.id !== undefined) {
        const request = this.pending.get(message.id);
        if (request) {
          clearTimeout(request.timer);
          this.pending.delete(message.id);
          message.error
            ? request.reject(Object.assign(new Error(message.error.message), { rpcError: message.error }))
            : request.resolve(message.result);
        }
      }
    });
    child.once('error', (error) => this.abort(error));
    child.once('exit', (code, signal) => this.abort(new Error(`MCP exited code=${code} signal=${signal}`)));
  }
  abort(error) {
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    this.pending.clear();
  }
  send(message) {
    report.transcript.push({ direction: 'client_to_server', message });
    this.child.stdin.write(JSON.stringify(message) + '\n');
  }
  request(method, params = {}) {
    const id = this.nextID++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }
  notify(method, params) {
    this.send({ jsonrpc: '2.0', method, ...(params ? { params } : {}) });
  }
}
function launchHost(mode) {
  const child = spawn(executable, [mode, '--data-dir', dataDir, '--static-dir', staticDir], {
    cwd: path.dirname(executable),
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (chunk) => {
    childErrors[mode === '--mcp' ? 'mcp' : 'host'] += chunk.toString();
  });
  return child;
}
async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  child.stdin?.end();
  if (child === mcpProcess) {
    await Promise.race([once(child, 'exit').catch(() => {}), delay(1500)]);
  }
  if (child.exitCode === null && child.signalCode === null) {
    child.kill();
    await Promise.race([once(child, 'exit').catch(() => {}), delay(1500)]);
  }
}
async function status() {
  const response = await fetch(hostInfo.baseUrl + '/__kap/status', {
    headers: { Authorization: 'Bearer ' + hostInfo.token },
  });
  assert.equal(response.status, 200);
  return response.json();
}
async function waitForHost() {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (hostProcess.exitCode !== null) {
      throw new Error('Host exited: ' + childErrors.host);
    }
    try {
      hostInfo = JSON.parse(await fs.readFile(path.join(dataDir, 'session.json'), 'utf8'));
      if ((await status()).instanceId === hostInfo.instanceId) {
        return;
      }
    } catch {}
    await delay(80);
  }
  throw new Error('Host did not publish a live discovery record. ' + childErrors.host);
}
const hash = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');
function withoutAssetPayload(project) {
  const copy = structuredClone(project);
  for (const asset of copy.assets || []) {
    delete asset.dataUrl;
    delete asset.embeddedResource;
  }
  return copy;
}
function findOutputPath(result, extension) {
  if (result && typeof result === 'object') {
    if (typeof result.path === 'string' && result.path.toLowerCase().endsWith(extension)) {
      return result.path;
    }
    for (const value of Object.values(result)) {
      if (value && typeof value === 'object') {
        const found = findOutputPath(value, extension);
        if (found) {
          return found;
        }
      }
    }
  }
}
async function inspectArtifact(result, extension) {
  const actual = findOutputPath(result, extension);
  assert.ok(actual, `No ${extension} path in result ${JSON.stringify(result).slice(0, 400)}`);
  const relative = path.relative(outputDir, path.resolve(actual));
  assert.ok(
    relative && !relative.startsWith('..') && !path.isAbsolute(relative),
    'Output escaped test export directory',
  );
  const bytes = await fs.readFile(actual);
  assert.ok(bytes.length > 16, `Empty ${extension} artifact`);
  const record = { extension, path: actual, bytes: bytes.length, sha256: hash(bytes) };
  if (extension === '.png') {
    assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    record.width = bytes.readUInt32BE(16);
    record.height = bytes.readUInt32BE(20);
    assert.ok(record.width >= 256 && record.height >= 256);
    record.sampledColors = await page.evaluate(async (base64) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + base64;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 120;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0, 160, 120);
      const pixels = ctx.getImageData(0, 0, 160, 120).data;
      const colors = new Set();
      for (let i = 0; i < pixels.length; i += 4) {
        colors.add(pixels[i] + ',' + pixels[i + 1] + ',' + pixels[i + 2]);
      }
      return colors.size;
    }, bytes.toString('base64'));
    assert.ok(record.sampledColors > 50, 'PNG looks blank or has too few rendered colors');
  }
  if (extension === '.glb') {
    assert.equal(bytes.subarray(0, 4).toString(), 'glTF');
    assert.equal(bytes.readUInt32LE(4), 2);
    assert.equal(bytes.readUInt32LE(8), bytes.length);
    const size = bytes.readUInt32LE(12);
    const json = JSON.parse(
      bytes
        .subarray(20, 20 + size)
        .toString()
        .trim(),
    );
    assert.ok(json.meshes?.length >= 2, 'GLB should contain both panels');
    record.meshCount = json.meshes.length;
  }
  if (extension === '.pdf') {
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
    assert.ok(bytes.includes(Buffer.from('%%EOF')));
    record.pageCount = (bytes.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
    assert.ok(record.pageCount >= 2, 'Tutorial needs multiple actual PDF pages');
  }
  if (extension === '.svg') {
    const text = bytes.toString();
    assert.match(text, /<svg\b/);
    assert.match(text, /mm/);
    assert.ok(
      text.includes('OBS-B01') && text.includes('OBS-U01'),
      'SVG must label both user-created panels',
    );
  }
  if (extension === '.csv') {
    const text = bytes.toString('utf8');
    assert.ok(text.includes('OBS-B01') && text.includes('OBS-U01'), 'BOM must contain both panel codes');
  }
  if (extension === '.dxf') {
    assert.match(bytes.toString(), /SECTION/);
    assert.match(bytes.toString(), /LWPOLYLINE/);
    assert.match(bytes.toString(), /\$INSUNITS/);
  }
  if (extension === '.cdr') {
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
    assert.equal(bytes.toString('ascii', 8, 12), 'CDRX');
    assert.equal(bytes.readUInt32LE(4) + 8, bytes.length);
  }
  if (extension === '.kaproj' || extension === '.zip') {
    assert.equal(bytes.subarray(0, 2).toString(), 'PK');
    const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
    record.entries = Object.keys(zip.files).filter((name) => !zip.files[name].dir);
    if (extension === '.kaproj') {
      assert.ok(zip.file('project.json'));
      record.project = JSON.parse(await zip.file('project.json').async('string'));
      assert.equal(record.project.parts.length, 2);
      for (const asset of record.project.assets) {
        assert.ok(asset.dataUrl.startsWith('zip:'));
        const entry = zip.file(asset.dataUrl.slice(4));
        assert.ok(entry, 'Embedded asset missing from saved package');
        asset.dataUrl = 'data:' + asset.mime + ';base64,' + (await entry.async('base64'));
      }
    } else {
      for (const pattern of [/\.svg$/i, /\.dxf$/i, /\.csv$/i, /\.pdf$/i]) {
        assert.ok(
          record.entries.some((name) => pattern.test(name)),
          `Production ZIP missing ${pattern}`,
        );
      }
    }
  }
  report.artifacts.push(record);
  return record;
}

try {
  await fs.access(executable);
  await fs.access(path.join(staticDir, 'tool-catalog.json'));
  await fs.access(path.join(staticDir, 'index.html'));
  await fs.mkdir(outputDir, { recursive: true });
  hostProcess = launchHost('--serve');
  await waitForHost();
  check('Independent hidden host starts on loopback without a desktop window');
  let browserPath = process.env.KAP_CHROMIUM_PATH;
  if (!browserPath) {
    for (const candidate of [
      String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`,
      String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`,
    ]) {
      try {
        await fs.access(candidate);
        browserPath = candidate;
        break;
      } catch {}
    }
  }
  browser = await chromium.launch({
    headless: true,
    ...(browserPath ? { executablePath: browserPath } : {}),
    args: ['--disable-dev-shm-usage'],
  });
  const browserContext = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    deviceScaleFactor: 1,
    acceptDownloads: true,
  });
  page = await browserContext.newPage();
  page.on('pageerror', (error) => report.browserErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      const detail = { text: message.text(), location: message.location() };
      let expected = false;
      try {
        const location = new URL(detail.location.url);
        expected =
          location.origin === hostInfo.baseUrl &&
          location.pathname === '/__kap/files/export' &&
          expectedBlockedPaths.has(location.searchParams.get('outputPath')) &&
          detail.text.includes('400');
      } catch {}
      if (expected) {
        report.expectedConsoleErrors.push(detail);
      } else {
        report.consoleErrors.push(detail);
      }
    }
  });
  await page.goto(hostInfo.baseUrl + '/index.html?host=1', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => !!window.kapEditor?.execute, { timeout: 30000 });
  for (let attempts = 0; attempts < 100; attempts++) {
    if ((await status()).frontendConnected) {
      break;
    }
    await delay(100);
  }
  assert.equal((await status()).frontendConnected, true, 'Frontend did not connect to the native host');
  check('Browser loads the product editor and establishes its authenticated frontend session');
  mcpProcess = launchHost('--mcp');
  mcp = new StdioClient(mcpProcess);
  const initialized = await mcp.request('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'kap-product-e2e', version: '1.0.0' },
  });
  assert.equal(initialized.serverInfo.name, 'kaplugin-editor-local');
  mcp.notify('notifications/initialized');
  assert.match(initialized.instructions, /kap_scene_query/);
  assert.match(initialized.instructions, /kap_edit_stage/);
  const tools = [];
  let cursor;
  do {
    const listed = await mcp.request('tools/list', cursor ? { cursor } : {});
    tools.push(...listed.tools);
    cursor = listed.nextCursor;
  } while (cursor);
  const names = new Set(tools.map((tool) => tool.name));
  assert.equal(names.size, tools.length);
  assert.ok(tools.every((tool) => tool.name.startsWith('kap_')));
  const diskCatalog = JSON.parse(await fs.readFile(path.join(staticDir, 'tool-catalog.json'), 'utf8'));
  const expectedCatalog = Array.isArray(diskCatalog) ? diskCatalog : diskCatalog.tools;
  assert.deepEqual(
    [...names].sort(),
    expectedCatalog.map((tool) => tool.name).sort(),
    'STDIO catalog differs from the actual generated product catalog',
  );
  const required = [
    'kap_project_create',
    'kap_project_get',
    'kap_project_close',
    'kap_part_create',
    'kap_part_get',
    'kap_part_update',
    'kap_part_transform',
    'kap_connector_create',
    'kap_step_create',
    'kap_material_create',
    'kap_material_assign',
    'kap_module_create',
    'kap_module_assign',
    'kap_camera_create',
    'kap_view_set',
    'kap_selection_set',
    'kap_history_undo',
    'kap_history_redo',
    'kap_batch',
    'kap_project_save',
    'kap_project_open',
    'kap_import_image',
    'kap_part_texture_import',
    'kap_preview_texture',
    'kap_export_image',
    'kap_export_cut_svg',
    'kap_export_bom',
    'kap_export_glb',
    'kap_export_tutorial',
    'kap_preview_image',
    'kap_manufacturing_set',
    'kap_layout_pack',
    'kap_production_preflight',
    'kap_export_production',
    'kap_export_sheet',
  ];
  for (const name of required) {
    assert.ok(names.has(name), 'Required implemented tool missing: ' + name);
  }
  const ajv = new Ajv({ allErrors: true, strict: false });
  const validators = new Map(tools.map((tool) => [tool.name, ajv.compile(tool.inputSchema)]));
  check('STDIO initialization and every catalog page match generated product tools', {
    toolCount: tools.length,
  });
  async function call(name, args = {}, expectedError) {
    const validate = validators.get(name);
    assert.ok(validate, 'Unknown tool ' + name);
    assert.ok(validate(args), `${name}: ${ajv.errorsText(validate.errors)}`);
    const result = await mcp.request('tools/call', { name, arguments: args });
    let value = result.structuredContent;
    if (value === undefined) {
      const text = result.content?.find((item) => item.type === 'text')?.text;
      value = text ? JSON.parse(text) : {};
    }
    if (expectedError) {
      assert.equal(result.isError, true, `${name} should fail`);
      assert.equal(value.error?.code, expectedError, `${name}: ${JSON.stringify(value)}`);
      return value;
    }
    assert.notEqual(result.isError, true, `${name}: ${JSON.stringify(value)}`);
    assert.equal(value.error, undefined, `${name} returned an error`);
    return value;
  }
  await verifyStagedEditing({ call, page, check, runDir });
  await verifyMaterialLayers({ call, page, check, runDir });
  await verifyMultiStock({ call, page, check, runDir });
  await verifyNormalMaps({ call, mcp, page, check, runDir });
  await verifyDiagnostics({ call, page, check, runDir });
  const created = await call('kap_project_create', { name: scenario.name });
  const projectId = created.projectId;
  assert.ok(projectId);
  const invoke = (name, args = {}, expectedError) => call(name, { projectId, ...args }, expectedError);
  const base = await invoke('kap_part_create', scenario.parts.base);
  const upright = await invoke('kap_part_create', scenario.parts.upright);
  const material = await invoke('kap_material_create', scenario.material);
  await invoke('kap_material_assign', { materialId: material.id, partIds: [base.id, upright.id] });
  const imageSource = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 1024;
    const context = canvas.getContext('2d');
    context.fillStyle = '#367f92';
    context.fillRect(0, 0, 1024, 1024);
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, 512, 512);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const imagePath = path.join(runDir, 'print-test.png');
  await fs.writeFile(imagePath, Buffer.from(imageSource, 'base64'));
  await invoke('kap_import_image', { inputPath: imagePath, name: '验收印刷资源' });
  const summarized = (await invoke('kap_project_get')).project;
  assert.equal(summarized.assets.length, 1);
  assert.equal(summarized.assets[0].dataUrl, undefined);
  assert.equal(summarized.assets[0].embeddedResource.omitted, true);
  assert.ok(summarized.assets[0].embeddedResource.approximateBytes > 0);
  const summarizedState = await call('kap_get_state');
  assert.equal(summarizedState.projects.find((p) => p.id === projectId).assets[0].dataUrl, undefined);
  check('Ordinary project/state reads summarize embedded artwork instead of returning base64');
  const module = await invoke('kap_module_create', { name: '观测台插接组件', color: '#367f92' });
  await invoke('kap_module_assign', { moduleId: module.id, partIds: [base.id, upright.id] });
  const connector = await invoke('kap_connector_create', {
    partA: upright.id,
    partB: base.id,
    ...scenario.connector,
  });
  await invoke('kap_step_create', {
    name: '放置底座',
    partIds: [base.id],
    direction: [0, 1, 0],
    distance: 25,
    duration: 1.2,
    notes: '印刷面朝上放稳底座。',
  });
  await invoke('kap_step_create', {
    name: '插入观测立牌',
    partIds: [upright.id],
    direction: [0, 1, 0],
    distance: 65,
    duration: 1.5,
    notes: '将插舌对准底座槽口，竖直插入。',
  });
  const camera = await invoke('kap_camera_create', {
    name: '验收镜头',
    position: [190, 160, 230],
    target: [0, 24, 0],
    projection: 'perspective',
    zoom: 1,
  });
  await invoke('kap_view_set', {
    changes: { mode: 'split', cameraId: camera.id, materialMode: 'printed', labels: true },
  });
  let current = (await invoke('kap_project_get')).project;
  assert.equal(current.parts.length, 2);
  assert.equal(current.joints.length, 1);
  assert.equal(current.steps.length, 2);
  assert.equal(current.parts.find((p) => p.id === base.id).holes.length, 1);
  assert.ok(current.parts.find((p) => p.id === upright.id).outline.length > 4);
  assert.ok(current.parts.every((p) => p.materialId === material.id));
  check(
    'A new non-demo toy is created through MCP with orthogonal panels, real tab/slot geometry, material and two assembly steps',
    { projectId, partIds: [base.id, upright.id], connector },
  );
  await invoke('kap_part_texture_import', { partId: base.id, inputPath: imagePath, side: 'back' });
  current = (await invoke('kap_project_get')).project;
  const texturedBase = current.parts.find((p) => p.id === base.id);
  const untouchedUpright = current.parts.find((p) => p.id === upright.id);
  assert.notEqual(
    texturedBase.materialId,
    material.id,
    'Direct part texture import must isolate the shared material',
  );
  assert.equal(untouchedUpright.materialId, material.id, 'The other panel material changed unexpectedly');
  assert.ok(
    current.materials.find((m) => m.id === texturedBase.materialId).backTextureAssetId,
    'Back texture was not assigned',
  );
  const clipped = await mcp.request('tools/call', {
    name: 'kap_preview_texture',
    arguments: { projectId, partId: base.id, side: 'back', maxPixels: 640 },
  });
  assert.notEqual(clipped.isError, true, JSON.stringify(clipped.structuredContent));
  const clippedImage = clipped.content?.find((item) => item.type === 'image');
  assert.ok(clippedImage, 'Explicit texture preview did not return MCP ImageContent');
  assert.equal(clippedImage.mimeType, 'image/png');
  assert.equal(clipped.structuredContent.side, 'back');
  assert.equal(clipped.structuredContent._mcpImage, undefined);
  assert.ok(
    !clipped.content.filter((item) => item.type === 'text').some((item) => item.text.includes('_mcpImage')),
  );
  const clippedPixels = await page.evaluate(async (base64) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + base64;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let opaque = 0;
    let transparent = 0;
    for (let i = 3; i < pixels.length; i += 4) {
      if (pixels[i] === 0) {
        transparent++;
      }
      if (pixels[i] === 255) {
        opaque++;
      }
    }
    return {
      width: canvas.width,
      height: canvas.height,
      opaque,
      transparent,
      centerAlpha:
        pixels[(Math.floor(canvas.height / 2) * canvas.width + Math.floor(canvas.width / 2)) * 4 + 3],
    };
  }, clippedImage.data);
  assert.ok(clippedPixels.opaque > 100);
  assert.ok(clippedPixels.transparent > 0, 'Real slot transparency is missing from clipped texture preview');
  assert.equal(clippedPixels.centerAlpha, 0, 'The middle slot should remain transparent');
  check(
    'MCP imports a back texture through an explicit native path, isolates shared material and previews the real transparent slot',
    clippedPixels,
  );
  const beforeRename = current.parts.find((p) => p.id === upright.id).name;
  await invoke('kap_part_update', { partId: upright.id, changes: { name: '验收临时名称' } });
  const undo = await invoke('kap_history_undo');
  assert.equal(undo.project.parts.find((p) => p.id === upright.id).name, beforeRename);
  const redo = await invoke('kap_history_redo');
  assert.equal(redo.project.parts.find((p) => p.id === upright.id).name, '验收临时名称');
  assert.ok(redo.revision > undo.revision);
  await invoke('kap_part_update', { partId: upright.id, changes: { name: beforeRename } });
  await invoke('kap_part_update', { partId: upright.id, changes: { locked: true } });
  const locked = (await invoke('kap_project_get')).project;
  await invoke('kap_part_transform', { partId: upright.id, position: [999, 999, 999] }, 'LOCKED');
  assert.deepEqual(
    (await invoke('kap_project_get')).project,
    locked,
    'Rejected lock edit modified the project',
  );
  await invoke('kap_part_update', { partId: upright.id, changes: { locked: false } });
  current = (await invoke('kap_project_get')).project;
  await invoke(
    'kap_part_update',
    { partId: upright.id, expectedRevision: current.revision - 1, changes: { name: 'must-not-appear' } },
    'REVISION_CONFLICT',
  );
  await invoke(
    'kap_batch',
    {
      commands: [
        { name: 'kap_part_update', args: { partId: upright.id, changes: { name: 'rolled-back' } } },
        { name: 'kap_part_delete', args: { partId: 'missing-part' } },
      ],
    },
    'NOT_FOUND',
  );
  assert.deepEqual(
    (await invoke('kap_project_get')).project,
    current,
    'Rejected batch or stale edit modified the project',
  );
  check('Protocol-level undo/redo, locked edits, stale revisions and atomic rollback preserve state');
  for (const [part, data] of [
    [base, scenario.parts.base],
    [upright, scenario.parts.upright],
  ]) {
    await invoke('kap_part_transform', {
      partId: part.id,
      position: data.position.map((v, i) => (i === 1 ? v + 25 : v)),
    });
  }
  await invoke('kap_manufacturing_set', { changes: scenario.manufacturing });
  await invoke('kap_layout_pack');
  const out = (name) => path.join(outputDir, name);
  const loose = await invoke('kap_production_preflight');
  report.loosePhysics = loose.physics;
  assert.equal(loose.physics.passed, false);
  assert.ok(loose.physics.parts.some((part) => part.partId === upright.id && part.failed));
  const rejected = await invoke(
    'kap_export_production',
    { outputPath: out('loose-must-not-exist.zip'), includeTutorial: false },
    'PHYSICS_FAILED',
  );
  assert.ok(
    rejected.error.details.physics.modules.some((item) => item.moduleId === module.id && item.failed),
  );
  await assert.rejects(fs.access(out('loose-must-not-exist.zip')));
  check(
    'An actually unsupported tab/slot fixture falls; production gate reports its module and writes no ZIP',
  );
  for (const [part, data] of [
    [base, scenario.parts.base],
    [upright, scenario.parts.upright],
  ]) {
    await invoke('kap_part_transform', { partId: part.id, position: data.position });
  }
  // Deliberately amend only this test-created toy: a real adhesive joint at the shoulder, outside the slot.
  await invoke('kap_joint_create', {
    name: '立牌肩部与底座点胶',
    type: 'glue',
    partA: base.id,
    partB: upright.id,
    anchorA: [30, 0, 1],
    anchorB: [30, -30, 0],
    clearance: 0.15,
    notes: '装配时在立牌肩部与底座上表面的贴合处点胶，待胶固定后检查。',
  });
  const assembled = (await invoke('kap_project_get')).project;
  await invoke('kap_step_update', {
    stepId: assembled.steps.find((step) => step.partIds.includes(upright.id)).id,
    changes: { notes: '将插舌对准底座槽口竖直插入，在肩部与底座贴合处点胶并等待固化。' },
  });
  await invoke('kap_layout_pack');
  const preflight = await invoke('kap_production_preflight');
  report.preflight = preflight;
  assert.equal(preflight.valid, true, JSON.stringify(preflight.diagnostics));
  assert.equal(preflight.physics.fixedGlueCount, 1);
  check(
    'Explicit adhesive assembly correction passes a fresh real physics preflight; report is preserved in output',
  );
  const saved = await inspectArtifact(
    await invoke('kap_project_save', { format: 'kaproj', outputPath: out('observatory.kaproj') }),
    '.kaproj',
  );
  await inspectArtifact(
    await invoke('kap_export_image', {
      width: 960,
      height: 720,
      cameraId: camera.id,
      outputPath: out('observatory.png'),
    }),
    '.png',
  );
  await verifyImageExports({ call, mcp, page, check, outputDir, projectId });
  await verifyAssemblyVideo({ call, page, check, outputDir, projectId });
  const preview = await mcp.request('tools/call', {
    name: 'kap_preview_image',
    arguments: { projectId, width: 640, height: 480, cameraId: camera.id },
  });
  assert.notEqual(preview.isError, true);
  const previewImage = preview.content?.find((item) => item.type === 'image');
  assert.ok(previewImage, 'Explicit preview did not return MCP ImageContent');
  assert.equal(previewImage.mimeType, 'image/png');
  const previewBytes = Buffer.from(previewImage.data, 'base64');
  assert.equal(previewBytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(preview.structuredContent._mcpImage, undefined);
  assert.ok(
    !preview.content.filter((item) => item.type === 'text').some((item) => item.text.includes('_mcpImage')),
  );
  check('Explicit preview returns PNG MCP ImageContent without embedding base64 in text or structured JSON', {
    bytes: previewBytes.length,
    sha256: hash(previewBytes),
  });
  await inspectArtifact(
    await invoke('kap_export_cut_svg', { sheetWidth: 320, outputPath: out('observatory-cut.svg') }),
    '.svg',
  );
  await inspectArtifact(
    await invoke('kap_export_sheet', { sheet: 0, format: 'dxf', outputPath: out('observatory-sheet.dxf') }),
    '.dxf',
  );
  const cdrOutput = await invoke('kap_export_sheet', {
    sheet: 0,
    format: 'cdr',
    outputPath: out('observatory-sheet.cdr'),
  });
  assert.equal(cdrOutput.formatInfo.container, 'RIFF/CDRX');
  assert.equal(cdrOutput.formatInfo.native, false);
  await inspectArtifact(cdrOutput, '.cdr');
  check(
    'MCP exports a real offline CDRX file through the native .cdr save path and declares its CMX/CCX compatibility format',
  );
  await inspectArtifact(await invoke('kap_export_bom', { outputPath: out('observatory-bom.csv') }), '.csv');
  await inspectArtifact(await invoke('kap_export_glb', { outputPath: out('observatory.glb') }), '.glb');
  await inspectArtifact(
    await invoke('kap_export_tutorial', { format: 'pdf', outputPath: out('observatory-guide.pdf') }),
    '.pdf',
  );
  await inspectArtifact(
    await invoke('kap_export_production', { outputPath: out('observatory-production.zip') }),
    '.zip',
  );
  check(
    'KAPROJ, PNG, SVG, CSV, GLB, tutorial PDF and production ZIP are real files with valid signatures/content',
  );
  const forbidden = path.join(
    String.raw`D:\XListCom\EditorMOX\Ht`,
    'kap-product-write-protection-' + crypto.randomBytes(8).toString('hex') + '.csv',
  );
  expectedBlockedPaths.add(forbidden);
  await assert.rejects(fs.access(forbidden));
  await invoke('kap_export_bom', { outputPath: forbidden }, 'READ_ONLY_REFERENCE');
  await assert.rejects(fs.access(forbidden));
  check('Explicit export into the reference Ht directory is rejected before creating any file');
  await invoke('kap_project_close');
  const opened = await call('kap_project_open', { inputPath: saved.path });
  assert.equal(opened.projectId, projectId);
  const reopened = (await invoke('kap_project_get')).project;
  assert.deepEqual(
    withoutAssetPayload(reopened),
    withoutAssetPayload(saved.project),
    'Saved KAPROJ metadata did not round-trip exactly',
  );
  await invoke('kap_selection_set', { partIds: [upright.id] });
  const ui = await page.evaluate((id) => {
    const state = window.kapEditor.state;
    return {
      activeProjectId: state.activeProjectId,
      project: state.projects.find((p) => p.id === id),
      body: document.body.innerText,
    };
  }, projectId);
  assert.equal(ui.activeProjectId, projectId);
  assert.deepEqual(
    ui.project,
    saved.project,
    'Saved package did not restore exact project and artwork bytes in UI',
  );
  assert.ok(
    ui.body.includes(scenario.name) && ui.body.includes('观测台底座') && ui.body.includes('观测立牌'),
  );
  await page.screenshot({ path: path.join(runDir, 'mcp-created-product.png'), fullPage: true });
  check('Saved package reopens with identical IDs/data and the MCP-created product is visible in editor UI');
  assert.deepEqual(report.browserErrors, [], 'Browser runtime exceptions occurred');
  assert.deepEqual(report.consoleErrors, [], 'Browser console errors occurred');
  check('No browser runtime exceptions or console errors during the complete workflow');
  report.passed = true;
} catch (error) {
  failed = error;
  report.error = { message: error.message, stack: error.stack };
  console.error('FAIL', error.stack);
} finally {
  if (page && !page.isClosed() && !report.passed) {
    try {
      await page.screenshot({ path: path.join(runDir, 'failure.png'), fullPage: true });
    } catch {}
  }
  await browser?.close().catch(() => {});
  await stopChild(mcpProcess);
  await stopChild(hostProcess);
  if (hostInfo) {
    await fs.rm(path.join(dataDir, 'session.json'), { force: true }).catch(() => {});
  }
  report.finishedAt = new Date().toISOString();
  report.stderr = childErrors;
  const json = JSON.stringify(report, null, 2).replaceAll(
    hostInfo?.token || '__no_token_to_redact__',
    '[redacted]',
  );
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, json + '\n');
  console.log('Report: ' + reportPath);
}
if (failed) {
  process.exitCode = 1;
}
