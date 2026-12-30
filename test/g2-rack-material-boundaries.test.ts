import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { chromium, type Browser } from 'playwright';
import { build } from 'esbuild';
import { createServer } from 'node:http';
import type { runRackMaterialBoundaryProbe } from './rack-material-boundary-probe';

test(
  'actual staged rack contacts and finite guide stops use original material, independent coordinates and coupled reactions',
  {},
  async () => {
    // Static ESM has no development client/HMR injection and uses normal browser
    // JavaScript plus the sandbox. It does not alter the deployed application.
    const built = await build({
      stdin: {
        contents:
          "import {runRackMaterialBoundaryProbe} from './test/rack-material-boundary-probe'; (window as any).rackPromise=runRackMaterialBoundaryProbe();",
        resolveDir: process.cwd(),
        sourcefile: 'rack-material-static.ts',
        loader: 'ts',
      },
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
    });
    const script = Buffer.from(built.outputFiles[0].contents);
    const server = createServer((req, res) => {
      res.setHeader('Content-Type', req.url === '/entry.js' ? 'text/javascript' : 'text/html');
      res.end(
        req.url === '/entry.js'
          ? script
          : '<!doctype html><html><body>Actual mixed-unit material<script type="module" src="/entry.js"></script></body></html>',
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Static test server address missing.');
    }
    const serverUrl = 'http://127.0.0.1:' + address.port + '/';
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true });
      const page = await browser.newPage();
      const errors: string[] = [];
      const harnessErrors: string[] = [];
      const phases: string[] = [];
      let rejectCrash: (e: Error) => void = () => {};
      const crashed = new Promise<never>((_, reject) => {
        rejectCrash = reject;
      });
      page.on('pageerror', (error) => {
        const s = error.stack ?? error.message;
        if (error.message === 'WebSocket closed without opened.' && s.includes('/@vite/client:')) {
          harnessErrors.push(s);
        } else {
          errors.push(s);
        }
      });
      page.on('crash', () => {
        errors.push('renderer crashed');
        rejectCrash(new Error('Actual rack renderer native crash; no material/physics result.'));
      });
      page.on('console', (message) => {
        if (message.text().startsWith('RACK_PHASE ')) {
          phases.push(message.text());
          console.log(message.text());
        }
      });
      await page.goto(serverUrl);
      await page.waitForFunction(() => Boolean((window as any).rackPromise));
      const result = await Promise.race([
        page.evaluate(() => (window as any).rackPromise) as Promise<
          Awaited<ReturnType<typeof runRackMaterialBoundaryProbe>>
        >,
        crashed,
      ]);
      const files = [
        'src/mechanics/mixed-board-boundaries.ts',
        'src/mechanics/g2-rack-material-boundaries.ts',
        'src/mechanics/floating-base-physics.ts',
      ];
      const sourceHashes = Object.fromEntries(
        await Promise.all(
          files.map(async (p) => [
            p,
            createHash('sha256')
              .update(await readFile(p))
              .digest('hex'),
          ]),
        ),
      );
      await mkdir('tmp/g2-rack-material-boundaries', { recursive: true });
      await writeFile(
        'tmp/g2-rack-material-boundaries/edge-actual-material.json',
        JSON.stringify(
          {
            browser: browser.version(),
            browserFlags: [],
            chromiumSandbox: true,
            staticBundle: true,
            sourceHashes,
            errors,
            harnessErrors,
            phases,
            ...result,
          },
          null,
          2,
        ),
      );
      assert.deepEqual(errors, []);
      assert.equal(result.status, 'ready', JSON.stringify(result));
      assert.equal(result.physicalPassed, false);
      assert.equal(result.partCount, 30);
      assert.equal(result.sourcePartIds!.length, 30);
      assert.deepEqual(result.units, ['rad', 'mm']);
      assert.equal(result.initialOverlap, false);
      assert.ok(result.toothContactCount! > 0);
      assert.ok(result.jacobianError! < 1e-6);
      for (const stop of result.stops!) {
        assert.ok(Math.abs(stop.gap) < 1e-8);
        assert.ok(Math.abs(stop.jacobian[6]) < 1e-12);
        assert.ok(Math.abs(stop.jacobian[7] - (stop.side === 'upper' ? -1 : 1)) < 1e-12);
        assert.equal(stop.solved.status, 'passed');
        assert.ok(stop.solved.impulseKgMmPerSec[0] > 0);
        assert.ok(stop.solved.kineticEnergyChangeKgMm2PerSec2 <= 0);
        assert.equal(stop.baseResponded, true);
      }
      assert.equal(result.stationary!.status, 'passed', JSON.stringify(result.stationary));
      assert.equal(result.stationary!.checkedBoardPairs, 435);
      assert.equal(result.safe!.status, 'passed', JSON.stringify(result.safe));
      assert.equal(result.wrongPhase!.status, 'failed', JSON.stringify(result.wrongPhase));
      assert.equal(result.wrongPhase!.code, 'ACTUAL_MATERIAL_OVERLAP');
      assert.equal(result.outside!.status, 'failed');
      assert.equal(result.cancelled!.status, 'incomplete');
      for (const flag of [
        'copiedRejected',
        'fakeSourceRejected',
        'staleRejected',
        'snapshotIsolated',
        'sourceUnchanged',
      ]) {
        assert.equal((result as any)[flag], true, flag);
      }
      assert.equal(result.trial!.physicalPassed, false);
      assert.equal(result.trial!.withinDeclaredTravel, false);
      assert.equal(result.trial!.dimension, 8);
      assert.ok(Math.abs(result.trial!.negativeGap + 0.001) < 1e-8);
      assert.equal(result.trial!.acceptedTrialRejected, true);
    } finally {
      await browser?.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);
