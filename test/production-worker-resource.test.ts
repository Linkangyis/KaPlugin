import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { join, resolve, relative } from 'node:path';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { chromium, type Browser } from 'playwright';
import { startOwnedResourceMonitor } from './g1-owned-resource-monitor';

const sha = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const chain = [
  'src/core/engine.ts',
  'src/io/service.ts',
  'src/io/manufacturing-jobs.ts',
  'src/io/gear-demo.ts',
  'src/manufacturing/preflight.ts',
  'src/manufacturing/export-production.ts',
  'src/mechanics/production-check.ts',
  'src/mechanics/ground-physics-coverage.ts',
  'src/mechanics/floating-physics-report.ts',
  'src/mechanics/physics.worker.ts',
  'src/mechanics/floating-base-physics.ts',
  'src/mechanics/floating-friction.ts',
  'src/mechanics/floating-ground-kkt.ts',
  'src/mechanics/floating-nullspace.ts',
  'src/mechanics/floating-energy.ts',
  'src/mechanics/planar-contact.ts',
  'src/mechanics/planar-train-physics.ts',
];
const sourceHashes = () =>
  Promise.all(chain.map(async (path) => ({ path, sha256: sha(await fs.readFile(path)) })));
async function inventory(directory: string): Promise<{ path: string; bytes: number; sha256: string }[]> {
  const result: { path: string; bytes: number; sha256: string }[] = [];
  for (const entry of (await fs.readdir(directory, { withFileTypes: true })).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      result.push(...(await inventory(path)));
    } else if (entry.isFile()) {
      const bytes = await fs.readFile(path);
      result.push({
        path: relative(process.cwd(), path).replaceAll('\\', '/'),
        bytes: bytes.length,
        sha256: sha(bytes),
      });
    }
  }
  return result;
}

test('actual production-bundled G1 Worker resource diagnostic in explicit sandboxed default-JS Edge', async (t) => {
  const directory = resolve('tmp/g1-production-acceptance', `production-worker-${Date.now()}`);
  await fs.mkdir(directory, { recursive: true });
  const fixturePath = resolve('tmp/g1-production-acceptance/run-default-1791809176347/source.json');
  const fixtureBytes = await fs.readFile(fixturePath);
  const project = JSON.parse(fixtureBytes.toString('utf8'));
  assert.equal(project.parts.length, 107);
  assert.equal(project.revision, 20);
  assert.equal(project.mechanics.mechanisms.length, 1);
  const originalSetup = JSON.parse(await fs.readFile(join(fixturePath, '..', 'setup.json'), 'utf8'));
  assert.equal(originalSetup.frames.length, 19);
  assert.deepEqual(originalSetup.project, project);
  const hashes = await sourceHashes();
  const distStart = await inventory(resolve('dist'));
  const candidates = [];
  for (const file of distStart.filter((file) =>
    /^dist\/assets\/physics\.worker-[^/]+\.js$/.test(file.path),
  )) {
    const bytes = await fs.readFile(file.path);
    const text = bytes.toString('utf8');
    if (text.includes('ideal-free-ground-board-mechanism-boundary-contact')) {
      candidates.push({ ...file, bytesContent: bytes, text });
    }
  }
  assert.equal(candidates.length, 1, 'Identify the real mechanism Worker, not the separate Rapier Worker');
  const worker = candidates[0];
  const forbidden = ['/@vite/client', 'import.meta.hot', 'createHotContext', 'vite-hmr'];
  assert.ok(forbidden.every((marker) => !worker.text.includes(marker)));
  const request = {
    mode: 'free-ground',
    driveReaction: 'frame',
    direction: 'forward',
    durationSec: 4,
    minimumInputTurns: 0.001,
  };
  const payload = { project, mechanismId: project.mechanics.mechanisms[0].id, request };
  const sourceDigest = sha(JSON.stringify({ ...project, assets: [] }));
  const setup = {
    scope:
      'Production-bundled Worker resource diagnostic only; not a full-cycle production/physical-prototype acceptance.',
    fixturePath,
    fixtureFileSHA256: sha(fixtureBytes),
    fixtureSourceDigest: sourceDigest,
    projectId: project.id,
    revision: project.revision,
    parts: project.parts.length,
    actualStageCount: originalSetup.frames.length,
    request,
    physicsSettings: project.physics,
    worker: {
      path: worker.path,
      bytes: worker.bytes,
      sha256: worker.sha256,
      forbiddenDevelopmentMarkers: forbidden,
    },
    hashes,
    distStart,
  };
  await fs.writeFile(join(directory, 'setup.json'), JSON.stringify(setup, null, 2));
  const requests: { path: string; at: string }[] = [];
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    requests.push({ path, at: new Date().toISOString() });
    res.setHeader('cache-control', 'no-store');
    if (path === '/' + worker.path) {
      res.setHeader('content-type', 'application/javascript');
      res.end(worker.bytesContent);
    } else if (path === '/') {
      res.setHeader('content-type', 'text/html;charset=utf-8');
      res.end(
        '<!doctype html><meta charset="utf-8"><title>Production worker resource diagnosis</title><div id="progress">Preparing actual source</div>',
      );
    } else if (path === '/favicon.ico') {
      res.statusCode = 204;
      res.end();
    } else {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise<void>((resolveValue, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolveValue();
    });
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const launchOptions = {
    channel: 'msedge' as const,
    headless: true,
    chromiumSandbox: true,
    ignoreDefaultArgs: ['--disable-breakpad'],
  };
  const errors: string[] = [];
  let browser: Browser | undefined;
  let resources: Awaited<ReturnType<typeof startOwnedResourceMonitor>> | undefined;
  let terminal: string | undefined;
  let lastState: any;
  async function observed<T>(operation: () => Promise<T>): Promise<T> {
    const pending = operation().then((value) => ({ done: true as const, value }));
    for (;;) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let result: { done: true; value: T } | { done: false };
      try {
        result = await Promise.race([
          pending,
          new Promise<{ done: false }>((resolveValue) => {
            timer = setTimeout(() => resolveValue({ done: false }), 30000);
          }),
        ]);
      } finally {
        if (timer) {
          clearTimeout(timer);
        }
      }
      if (result.done) {
        return result.value;
      }
      await fs.writeFile(
        join(directory, 'driver-wait.json'),
        JSON.stringify(
          {
            at: new Date().toISOString(),
            terminal,
            lastState,
            note: 'Observation only; same operation remains pending.',
          },
          null,
          2,
        ),
      );
      if (terminal) {
        throw new Error(terminal);
      }
    }
  }
  try {
    browser = await chromium.launch(launchOptions);
    browser.on('disconnected', () => {
      terminal ??= 'browser disconnected';
    });
    const page = await browser.newPage();
    page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
    page.on('crash', () => {
      terminal = 'page crash event';
      errors.push(terminal);
    });
    resources = await startOwnedResourceMonitor(browser, page, directory);
    const environment = JSON.parse(await fs.readFile(join(directory, 'browser-environment.json'), 'utf8'));
    assert.ok(!environment.commandLine.includes('--no-sandbox'));
    assert.ok(!environment.commandLine.includes('--disable-breakpad'));
    assert.ok(!environment.commandLine.some((argument: string) => argument.startsWith('--js-flags')));
    await page.addInitScript('globalThis.__name=(value)=>value;');
    await page.goto(origin);
    await page.evaluate(
      ({ url, payload }) => {
        const state: any = ((globalThis as any).__productionWorker = {
          status: 'running',
          message: 'Starting actual production Worker',
          progress: 0,
          report: null,
          error: null,
          sourceBefore: JSON.stringify(payload.project),
          project: payload.project,
          createdWorkers: 1,
        });
        const worker = new Worker(url, { type: 'module' });
        state.worker = worker;
        worker.onmessage = (event) => {
          const message = event.data;
          if (message.type === 'progress') {
            state.progress = message.ratio;
            state.message = message.message;
            document.getElementById('progress')!.textContent = message.message;
          } else if (message.type === 'result') {
            state.status = 'completed';
            state.report = message.report;
            worker.terminate();
          } else if (message.type === 'error') {
            state.status = 'failed';
            state.error = message;
            worker.terminate();
          }
        };
        worker.onerror = (event) => {
          state.status = 'failed';
          state.error = { message: event.message };
        };
        worker.onmessageerror = () => {
          state.status = 'failed';
          state.error = { message: 'Worker message could not be read' };
        };
        worker.postMessage(payload);
      },
      { url: '/' + worker.path, payload },
    );
    let previous = '';
    for (;;) {
      lastState = await observed(() =>
        page.evaluate(() => {
          const s = (globalThis as any).__productionWorker;
          return {
            status: s.status,
            progress: s.progress,
            message: s.message,
            error: s.error,
            createdWorkers: s.createdWorkers,
          };
        }),
      );
      const marker = JSON.stringify(lastState);
      if (marker !== previous) {
        await fs.appendFile(
          join(directory, 'job-states.ndjson'),
          JSON.stringify({ at: new Date().toISOString(), ...lastState }) + '\n',
        );
        await fs.writeFile(join(directory, 'latest-job.json'), JSON.stringify(lastState, null, 2));
        previous = marker;
      }
      if (lastState.status !== 'running') {
        break;
      }
      await new Promise((resolveValue) => setTimeout(resolveValue, 1000));
    }
    const result = await page.evaluate(() => {
      const s = (globalThis as any).__productionWorker;
      return {
        report: s.report,
        error: s.error,
        sourceUnchanged: JSON.stringify(s.project) === s.sourceBefore,
      };
    });
    const hashesEnd = await sourceHashes();
    const distEnd = await inventory(resolve('dist'));
    await fs.writeFile(
      join(directory, 'result.json'),
      JSON.stringify(
        {
          setup,
          launchOptions,
          browserVersion: browser.version(),
          lastState,
          result,
          hashesEnd,
          distEnd,
          requests,
          errors,
        },
        null,
        2,
      ),
    );
    assert.equal(lastState.status, 'completed', JSON.stringify(result.error));
    assert.equal(result.report.status, 'passed', result.report.reason);
    assert.equal(result.report.sourceDigest, sourceDigest);
    assert.equal(result.report.projectId, project.id);
    assert.equal(result.report.revision, project.revision);
    assert.equal(result.report.directions.length, 1);
    assert.equal(result.sourceUnchanged, true);
    assert.deepEqual(hashesEnd, hashes);
    assert.deepEqual(distEnd, distStart);
    assert.deepEqual(errors, []);
    assert.equal(
      requests.some((request) => request.path.includes('/@vite/')),
      false,
    );
    const physical = result.report.directions[0].physical;
    assert.equal(physical.simulatedSeconds, 4);
    assert.equal(physical.steps, 8000);
    assert.equal(physical.groundCertifiedIntervals, 8000);
    assert.equal(physical.materialCertifiedIntervals, 8000);
    assert.equal(physical.singleStepEnergyCertifiedIntervals, 8000);
    assert.equal(physical.trajectoryWorkCertifiedIntervals, 8000);
    assert.equal(physical.conditions.stepSec, 1 / 2000);
    assert.equal(physical.conditions.maximumCorrectionMm, 0.01);
    assert.equal(physical.conditions.maximumRelativeEnergyResidual, 0.02);
    assert.equal(physical.conditions.maximumRelativeProjectionEnergyAdded, 0.0005);
    assert.deepEqual(physical.sourcePartIds.slice().sort(), project.parts.map((part: any) => part.id).sort());
    t.diagnostic(
      JSON.stringify({
        diagnosticOnly: true,
        directory,
        browserVersion: browser.version(),
        acceptedSteps: physical.steps,
        inputTurns: physical.inputTurns,
        workerSHA256: worker.sha256,
        sandbox: true,
        defaultJavascript: true,
      }),
    );
  } catch (error) {
    if (terminal) {
      await new Promise((resolveValue) => setTimeout(resolveValue, 3000));
    }
    await resources?.crashes().catch(async (cause) => {
      await fs.writeFile(join(directory, 'crash-read-error.txt'), String(cause));
    });
    await fs.writeFile(
      join(directory, 'failure.json'),
      JSON.stringify(
        {
          at: new Date().toISOString(),
          setup,
          launchOptions,
          lastState,
          terminal,
          errors,
          requests,
          error: String(error),
          stack: error instanceof Error ? error.stack : undefined,
          hashesEnd: await sourceHashes(),
          distEnd: await inventory(resolve('dist')),
        },
        null,
        2,
      ),
    );
    throw error;
  } finally {
    resources?.stop();
    await browser?.close();
    await new Promise<void>((resolveValue, reject) =>
      server.close((error) => (error ? reject(error) : resolveValue())),
    );
  }
});
