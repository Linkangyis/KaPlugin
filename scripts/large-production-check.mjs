/** Reproduce the user's large production export in a wholly isolated host.
 * Only opens a pre-copied source file; never reads live recovery or edits input.
 * Usage: node scripts/large-production-check.mjs [--source path] [--executable path] [--static-dir path]
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name) => {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
};
const sourcePath = path.resolve(arg('--source') || path.join(root, 'tmp/export-save-repro/source-copy.json'));
const executable = path.resolve(arg('--executable') || path.join(root, 'release/KaPluginEditor.exe'));
const staticDir = path.resolve(arg('--static-dir') || path.join(root, 'dist'));
const runDir = path.join(
  root,
  'tmp/large-production-check',
  new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex'),
);
const dataDir = path.join(runDir, 'data');
const outputDir = path.join(runDir, 'output');
const outputPath = path.join(outputDir, 'large-production.zip');
const reportPath = path.join(runDir, 'report.json');
const report = {
  startedAt: new Date().toISOString(),
  sourcePath,
  executable,
  staticDir,
  runDir,
  passed: false,
  checks: [],
  progress: [],
  browserErrors: [],
  consoleErrors: [],
  requestFailures: [],
};
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const check = (name, detail) => {
  report.checks.push({ name, passed: true, ...(detail === undefined ? {} : { detail }) });
  console.log('PASS ' + name);
};
async function fileHash(filename) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of createReadStream(filename)) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}
async function sourceMetadata() {
  const project = JSON.parse(await fs.readFile(sourcePath, 'utf8'));
  return {
    id: project.id,
    revision: project.revision,
    parts: project.parts.length,
    assets: project.assets.length,
    steps: project.steps.length,
    sheetCount: project.layout?.sheetCount,
    dpi: project.manufacturing?.printDpi,
    bytes: (await fs.stat(sourcePath)).size,
  };
}
let hostProcess;
let browser;
let page;
let hostInfo;
let progressTimer;
let failed;
let stderr = '';
let lastPrinted = '';
let latestProgress = '';
async function stopOwnChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  child.kill();
  await Promise.race([new Promise((resolve) => child.once('exit', resolve)), delay(3000)]);
}
async function waitForHost() {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (hostProcess.exitCode !== null) {
      throw new Error('Isolated host exited before startup');
    }
    try {
      hostInfo = JSON.parse(await fs.readFile(path.join(dataDir, 'session.json'), 'utf8'));
      const response = await fetch(hostInfo.baseUrl + '/__kap/status', {
        headers: { Authorization: 'Bearer ' + hostInfo.token },
      });
      if (response.ok && (await response.json()).instanceId === hostInfo.instanceId) {
        return;
      }
    } catch {}
    await delay(100);
  }
  throw new Error('Isolated host did not start');
}
async function sceneStats() {
  return page.evaluate(async () => {
    const editor = window.kapEditor;
    await editor.viewport.presentChanges();
    const viewport = editor.viewport;
    const assembly = viewport.assembly;
    const textures = [...assembly.parts.values()].flatMap((record) => record.textures).filter(Boolean);
    const sources = [...new Set(textures.map((texture) => texture.source))];
    return {
      partCount: assembly.parts.size,
      mappedFaceTextures: textures.length,
      uniqueTextureSources: sources.length,
      sourcePixels: sources.reduce(
        (total, source) => total + (source.data?.width || 0) * (source.data?.height || 0),
        0,
      ),
      gpuTextures: viewport.renderer.info.memory.textures,
      gpuGeometries: viewport.renderer.info.memory.geometries,
      usedJSHeapBytes: performance.memory?.usedJSHeapSize,
      heapLimitBytes: performance.memory?.jsHeapSizeLimit,
      renderErrors: assembly.errors,
    };
  });
}
async function verifyZip() {
  const bundledPython =
    'C:/Users/Aa196/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe';
  let python = arg('--python') || bundledPython;
  try {
    await fs.access(python);
  } catch {
    python = 'python';
  }
  const program = String.raw`import sys,json,zipfile,hashlib
archive,source=sys.argv[1:3]
with zipfile.ZipFile(archive) as z:
    names=z.namelist()
    assert len(names)==len(set(names)), 'Duplicate archive paths'
    assert all(not name.startswith(('/',chr(92))) and '..' not in name.replace(chr(92),'/').split('/') for name in names), 'Unsafe archive path'
    manifest=json.loads(z.read('manifest.json'))
    expected={item['path']:item for item in manifest['files']}
    records=[]
    for info in z.infolist():
        if info.is_dir(): continue
        digest=hashlib.sha256(); size=0
        with z.open(info) as entry:
            while True:
                chunk=entry.read(1024*1024)
                if not chunk: break
                size+=len(chunk);digest.update(chunk)
        if info.filename!='manifest.json':
            assert info.filename in expected, 'Unmanifested file '+info.filename
            item=expected[info.filename]
            assert item['bytes']==size and item['sha256']==digest.hexdigest(), 'Manifest mismatch '+info.filename
        records.append({'path':info.filename,'bytes':size,'sha256':digest.hexdigest()})
    assert set(expected)=={item['path'] for item in records if item['path']!='manifest.json'}, 'Manifest contains missing files'
    for required in ['print-front.pdf','print-back.pdf','tutorial/assembly.pdf','tutorial/assembly.html','project.kaproj','project.json','production-checks.json','physics-report.json','print-labels.json']:
        assert required in names, 'Missing required production file '+required
    project=json.loads(z.read('project.json'))
    with open(source,encoding='utf-8-sig') as f: original=json.load(f)
    # Only in-memory layout provenance/revision may have been refreshed; model,
    # artwork, assembly, print resolution and actual placements must be intact.
    for key in ['parts','modules','joints','materials','assets','steps','cameras','manufacturing','settings']:
        assert project.get(key)==original.get(key), 'Model data changed: '+key
    assert project['layout']['placements']==original['layout']['placements'], 'Packing coordinates changed'
    assert project['layout']['sheetCount']==original['layout']['sheetCount'], 'Sheet count changed'
    assert manifest['sheetCount']==original['layout']['sheetCount'], 'Manifest sheet count changed'
    physics=json.loads(z.read('physics-report.json'))
    preflight=json.loads(z.read('production-checks.json'))
    assert preflight['valid'] and physics['passed'], 'Production package did not pass its gates'
    print(json.dumps({'entries':records,'manifestFileCount':len(expected),'sheetCount':manifest['sheetCount'],'partCount':manifest['partCount'],'dpi':manifest['printing']['dpi'],'sourceModelUnchanged':True,'preflightValid':preflight['valid'],'physicsPassed':physics['passed']},ensure_ascii=False))
`;
  return await new Promise((resolve, reject) => {
    let stdout = '';
    let errors = '';
    const child = spawn(python, ['-c', program, outputPath, sourcePath], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (data) => (stdout += data));
    child.stderr.on('data', (data) => (errors += data));
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code !== 0) {
        reject(new Error('ZIP integrity verification failed: ' + errors.trim()));
      } else {
        try {
          resolve(JSON.parse(stdout));
        } catch (error) {
          reject(error);
        }
      }
    });
  });
}

try {
  await fs.access(executable);
  await fs.access(path.join(staticDir, 'index.html'));
  await fs.mkdir(outputDir, { recursive: true });
  report.sourceHashBefore = await fileHash(sourcePath);
  report.source = await sourceMetadata();
  hostProcess = spawn(executable, ['--serve', '--data-dir', dataDir, '--static-dir', staticDir], {
    cwd: path.dirname(executable),
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  hostProcess.stderr.on('data', (data) => {
    stderr = (stderr + data.toString()).slice(-16000);
  });
  await waitForHost();
  assert.equal(hostInfo.maxExportBytes, 2 ** 31, 'Test must use new native export limit');
  check('Isolated native host advertises 2 GiB export capacity');
  browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--disable-dev-shm-usage'] });
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(0);
  page.setDefaultNavigationTimeout(0);
  page.on('pageerror', (error) => report.browserErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      report.consoleErrors.push(message.text().slice(0, 1200));
    }
  });
  page.on('requestfailed', (request) => {
    const url = new URL(request.url());
    report.requestFailures.push({ path: url.pathname, error: request.failure()?.errorText });
  });
  page.on('crash', () => {
    report.browserErrors.push('PAGE_CRASHED');
  });
  await page.exposeFunction('kapLargeExportProgress', (payload) => {
    latestProgress = payload.message;
    report.progress.push({ ...payload, at: new Date().toISOString() });
  });
  await page.goto(hostInfo.baseUrl + '/index.html?host=1');
  await page.waitForFunction(() => Boolean(window.kapEditor));
  await page.evaluate(() => {
    let previous = '';
    const sample = () => {
      const panel = document.querySelector('.physics-progress:not([hidden])');
      const message =
        panel?.querySelector('.physics-progress-message')?.textContent ||
        document.getElementById('action-status')?.textContent ||
        '';
      if (!message || message === previous) {
        return;
      }
      previous = message;
      const bar = panel?.querySelector('progress');
      void window.kapLargeExportProgress({
        message,
        ratio: bar?.hasAttribute('value') ? bar.value : undefined,
        usedJSHeapBytes: performance.memory?.usedJSHeapSize,
      });
    };
    window.kapLargeAuditObserver = new MutationObserver(sample);
    window.kapLargeAuditObserver.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['value', 'hidden'],
    });
    sample();
  });
  progressTimer = setInterval(() => {
    if (latestProgress && latestProgress !== lastPrinted) {
      lastPrinted = latestProgress;
      console.log('PROGRESS ' + latestProgress);
    }
  }, 5000);
  const opened = await page.evaluate(async (inputPath) => {
    const result = await window.kapEditor.execute('kap_project_open', { inputPath }, 'mcp');
    const project = window.kapEditor.engine.activeProject;
    return {
      projectId: result.projectId,
      revision: project.revision,
      partCount: project.parts.length,
      assetCount: project.assets.length,
    };
  }, sourcePath);
  assert.equal(opened.projectId, report.source.id);
  assert.equal(opened.partCount, report.source.parts);
  report.opened = opened;
  check('Copied user project opened through the native file service with original stable IDs');
  report.before = await sceneStats();
  assert.deepEqual(report.before.renderErrors, []);
  assert.equal(report.before.partCount, report.source.parts);
  if (report.before.mappedFaceTextures > report.source.assets * 2) {
    assert.ok(
      report.before.uniqueTextureSources < report.before.mappedFaceTextures / 2,
      'Image sources were duplicated per piece face',
    );
  }
  check('Rendered high resolution images share sources across piece faces', report.before);
  report.layoutRefresh = await page.evaluate(async (projectId) => {
    const editor = window.kapEditor;
    const project = editor.engine.getProject(projectId);
    if (project.layout.sourceRevision === project.revision) {
      return { changed: false, revision: project.revision };
    }
    const result = await editor.execute(
      'kap_layout_set',
      { projectId, placements: project.layout.placements, sheetCount: project.layout.sheetCount },
      'mcp',
    );
    return {
      changed: true,
      previousRevision: project.revision,
      previousSourceRevision: project.layout.sourceRevision,
      revision: result.revision,
    };
  }, opened.projectId);
  check(
    'Only stale layout revision provenance is refreshed in the isolated in-memory copy',
    report.layoutRefresh,
  );
  const started = Date.now();
  const result = await page.evaluate(
    async ({ projectId, outputPath }) => {
      try {
        const result = await window.kapEditor.execute(
          'kap_export_production',
          { projectId, outputPath, overwrite: false, includeTutorial: true },
          'mcp',
        );
        return {
          path: result.path,
          size: result.size,
          projectId: result.projectId,
          revision: result.revision,
        };
      } catch (error) {
        return { error: { code: error.code, message: error.message, details: error.details } };
      }
    },
    { projectId: opened.projectId, outputPath },
  );
  report.exportMs = Date.now() - started;
  report.export = result;
  assert.ok(!result.error, JSON.stringify(result.error));
  assert.equal(path.resolve(result.path), outputPath);
  const stat = await fs.stat(outputPath);
  assert.equal(result.size, stat.size);
  assert.ok(stat.size > 0);
  report.archive = { path: outputPath, bytes: stat.size, sha256: await fileHash(outputPath) };
  check('Full physical check, all print pages, tutorial and ZIP save succeed at the exact selected path', {
    bytes: stat.size,
    elapsedMs: report.exportMs,
  });
  report.after = await sceneStats();
  assert.deepEqual(report.after.renderErrors, []);
  assert.equal(report.after.partCount, report.source.parts);
  assert.equal(report.after.uniqueTextureSources, report.before.uniqueTextureSources);
  assert.ok(
    report.after.gpuTextures <= report.before.gpuTextures + 2,
    'Export leaked textures into the live viewport',
  );
  check('Viewport remains intact after the complete export', report.after);
  if (stat.size <= 256 * 1024 * 1024) {
    const fallbackPath = path.join(outputDir, 'transport-280MiB.zip');
    report.transportFallback = await page.evaluate(
      async ({ token, outputPath }) => {
        const chunk = new Uint8Array(1024 * 1024);
        const blob = new Blob(Array(280).fill(chunk), { type: 'application/zip' });
        const query = new URLSearchParams({
          filename: 'transport-280MiB.zip',
          outputPath,
          overwrite: 'false',
        });
        const response = await fetch('/__kap/files/export?' + query, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token },
          body: blob,
        });
        const result = await response.json();
        return { status: response.status, ...result };
      },
      { token: hostInfo.token, outputPath: fallbackPath },
    );
    assert.equal(report.transportFallback.status, 200);
    assert.equal(report.transportFallback.size, 280 * 1024 * 1024);
    assert.equal((await fs.stat(fallbackPath)).size, 280 * 1024 * 1024);
    check(
      'Production ZIP is compact; additional 280 MiB native browser upload verifies the removed 256 MiB save barrier',
    );
  } else {
    check('Actual production ZIP exceeds the former 256 MiB save limit');
  }
  report.zip = await verifyZip();
  check(
    'Every ZIP entry passes CRC and manifest SHA-256; model, print DPI, assembly and sheet placements match input',
  );
  assert.deepEqual(report.browserErrors, []);
  assert.deepEqual(report.consoleErrors, []);
  assert.deepEqual(report.requestFailures, []);
  report.passed = true;
} catch (error) {
  failed = error;
  report.error = { message: error.message, stack: error.stack };
} finally {
  clearInterval(progressTimer);
  try {
    report.sourceHashAfter = await fileHash(sourcePath);
    assert.equal(report.sourceHashAfter, report.sourceHashBefore, 'Source copy changed during audit');
    check('Input source file hash is unchanged');
  } catch (error) {
    failed ??= error;
    report.passed = false;
    report.sourceIntegrityError = error.message;
  }
  await browser?.close().catch(() => {});
  await stopOwnChild(hostProcess);
  report.finishedAt = new Date().toISOString();
  if (failed) {
    report.passed = false;
  }
  // Session credentials are never written into the report or the console.
  report.hostErrors = stderr.replaceAll(hostInfo?.token || '__no_token__', '[redacted]');
  await fs.mkdir(runDir, { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log('REPORT ' + reportPath);
}
if (failed) {
  console.error(failed.stack || failed);
  process.exitCode = 1;
}
