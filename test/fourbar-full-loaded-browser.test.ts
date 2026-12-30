import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium, type Browser } from 'playwright';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

test(
  'actual56 four-bar completes requested positive and negative loaded turns through the production coverage boundary',
  {},
  async (t) => {
    const files = [
      'src/mechanics/floating-base-physics.ts',
      'src/mechanics/floating-ground-kkt.ts',
      'src/mechanics/floating-friction.ts',
      'src/mechanics/floating-nullspace.ts',
      'src/mechanics/floating-energy.ts',
      'src/mechanics/floating-contact-continuation.ts',
      'src/mechanics/g2-fourbar-physical-preparation.ts',
      'src/mechanics/g2-fourbar-floating-adapter.ts',
      'src/mechanics/actual-board-stock.ts',
      'src/mechanics/floating-physics-report.ts',
      'src/mechanics/ground-physics-coverage.ts',
    ];
    const hashes = async () =>
      Object.fromEntries(
        await Promise.all(
          files.map(async (path) => [
            path,
            createHash('sha256')
              .update(await readFile(path))
              .digest('hex'),
          ]),
        ),
      );
    const sourceHashes = await hashes();
    const path = 'tmp/g2-fourbar-physical-preparation/edge-full-loaded-' + Date.now() + '.json';
    const bundle = await build({
      stdin: {
        contents: `import {getG2DesignPrototype} from './src/io/g2-demo'; import {inspectGroundMechanismDynamics} from './src/mechanics/floating-physics-report'; import {groundPhysicalCoverageProblem} from './src/mechanics/ground-physics-coverage'; import {getDiagnosticEvents} from './src/diagnostics/client-log'; globalThis.fourbarTest={getG2DesignPrototype,inspectGroundMechanismDynamics,groundPhysicalCoverageProblem,getDiagnosticEvents};`,
        resolveDir: process.cwd(),
      },
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      write: false,
    });
    const javascript = bundle.outputFiles[0].contents;
    const server = createServer((req, res) => {
      res.setHeader('Content-Type', req.url === '/entry.js' ? 'text/javascript' : 'text/html');
      res.end(
        req.url === '/entry.js'
          ? javascript
          : '<!doctype html><html><body>Actual four-bar full loaded cycle<script type="module" src="/entry.js"></script></body></html>',
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    let browser: Browser | undefined;
    const errors: string[] = [];
    const phases: string[] = [];
    const stopOwnedBrowser = () => {
      void browser?.close();
    };
    t.signal.addEventListener('abort', stopOwnedBrowser, { once: true });
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true });
      const page = await browser.newPage();
      page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
      page.on('console', (message) => {
        if (message.text().startsWith('FOURBAR_PHASE ')) {
          phases.push(message.text());
          console.log(message.text());
        }
      });
      await page.addInitScript('globalThis.__name = value => value;');
      await page.goto('http://127.0.0.1:' + (server.address() as any).port + '/');
      await page.waitForFunction(() => Boolean((window as any).fourbarTest));
      const result = await page.evaluate(async () => {
        const api = (window as any).fourbarTest;
        const project = await api.getG2DesignPrototype('fourbar');
        const before = JSON.stringify(project);
        const options = { direction: 'both', durationSec: 2.5, minimumInputTurns: 1, driveReaction: 'frame' };
        console.log('FOURBAR_PHASE source');
        let last = -1;
        const report = await api.inspectGroundMechanismDynamics(project, project.mechanics.mechanisms[0].id, {
          ...options,
          onProgress: (ratio: number, message: string) => {
            const next = Math.floor(ratio * 20);
            if (next !== last) {
              last = next;
              console.log('FOURBAR_PHASE ' + message);
            }
          },
        });
        return {
          report,
          project,
          requested: options,
          sourceUnchanged: JSON.stringify(project) === before,
          coverageProblem: api.groundPhysicalCoverageProblem(report, project, options),
          logs: api.getDiagnosticEvents(),
        };
      });
      const sourceHashesEnd = await hashes();
      await mkdir('tmp/g2-fourbar-physical-preparation', { recursive: true });
      await writeFile(
        path,
        JSON.stringify(
          {
            environment: 'Default Edge static browser bundle, sandbox true, no JavaScript flags',
            browser: browser.version(),
            sourceHashes,
            sourceHashesEnd,
            errors,
            phases,
            ...result,
          },
          null,
          2,
        ),
      );
      assert.equal(result.project.parts.length, 56);
      assert.deepEqual(sourceHashesEnd, sourceHashes);
      assert.deepEqual(errors, []);
      assert.equal(result.sourceUnchanged, true);
      assert.equal(
        result.report.status,
        'passed',
        JSON.stringify({
          reason: result.report.reason,
          directions: result.report.directions.map((item: any) => ({
            direction: item.direction,
            status: item.physical.status,
            steps: item.physical.steps,
            problem: item.physical.problem,
            inputTurns: item.physical.inputTurns,
          })),
        }),
      );
      assert.equal(result.coverageProblem, null);
      assert.equal(result.report.freeWorldFrameSupport, 'validated-declared-model');
      assert.equal(result.report.directions.length, 2);
      for (const { direction, physical: p } of result.report.directions) {
        assert.equal(p.steps, 5000);
        assert.equal(p.simulatedSeconds, 2.5);
        assert.ok((direction === 'forward' ? 1 : -1) * p.inputTurns >= 1);
        assert.equal(p.pinClosure.certifiedIntervals, 5000);
        assert.equal(p.materialCertifiedIntervals, 5000);
        assert.equal(p.groundCertifiedIntervals, 5000);
        assert.equal(p.singleStepEnergyCertifiedIntervals, 5000);
        assert.equal(p.trajectoryWorkCertifiedIntervals, 5000);
        assert.equal(p.acceptedToothImpulseTicks, 0);
        assert.equal(p.sourcePartIds.length, 56);
      }
    } catch (error) {
      await mkdir('tmp/g2-fourbar-physical-preparation', { recursive: true });
      await writeFile(
        path + '.error.json',
        JSON.stringify(
          { sourceHashes, phases, errors, error: error instanceof Error ? error.stack : String(error) },
          null,
          2,
        ),
      );
      throw error;
    } finally {
      t.signal.removeEventListener('abort', stopOwnedBrowser);
      await browser?.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);
