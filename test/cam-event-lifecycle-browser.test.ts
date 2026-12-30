import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

test(
  'actual cam finite-edge event yields uncommitted progress and cancellation/stale source roll back the entire fixed tick',
  {},
  async (context) => {
    const files = [
      'src/mechanics/cam-floating-dynamics.ts',
      'src/mechanics/cam-finite-face-step.ts',
      'src/mechanics/cam-contact-continuation.ts',
      'src/mechanics/board-coordinate-path.ts',
    ];
    const hashes = async () =>
      Object.fromEntries(
        await Promise.all(
          files.map(async (file) => [
            file,
            createHash('sha256')
              .update(await readFile(file))
              .digest('hex'),
          ]),
        ),
      );
    const sourceHashes = await hashes();
    const bundle = await build({
      stdin: {
        contents: `import {getG2DesignPrototype} from './src/io/g2-demo';import {prepareCamPhysicalMechanism} from './src/mechanics/g2-cam-physical-preparation';import * as dynamics from './src/mechanics/cam-floating-dynamics';globalThis.api={getG2DesignPrototype,prepareCamPhysicalMechanism,...dynamics};`,
        resolveDir: process.cwd(),
      },
      bundle: true,
      platform: 'browser',
      format: 'esm',
      target: 'es2022',
      write: false,
    });
    const server = createServer((req, res) => {
      res.setHeader('Content-Type', req.url === '/entry.js' ? 'text/javascript' : 'text/html');
      res.end(
        req.url === '/entry.js'
          ? bundle.outputFiles[0].contents
          : '<script type="module" src="/entry.js"></script>',
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const browser = await chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true });
    context.signal.addEventListener(
      'abort',
      () => {
        void browser.close();
      },
      { once: true },
    );
    try {
      const page = await browser.newPage();
      await page.addInitScript('globalThis.__name=value=>value;');
      await page.goto('http://127.0.0.1:' + (server.address() as any).port);
      await page.waitForFunction(() => Boolean((window as any).api));
      const result = await page.evaluate(async () => {
        const a = (window as any).api;
        const project = await a.getG2DesignPrototype('cam');
        const before = JSON.stringify(project);
        const source = await a.prepareCamPhysicalMechanism(project, project.mechanics.mechanisms[0].id, {
          driveReaction: 'frame',
        });
        if (source.status !== 'ready') {
          return { status: source.status, reason: source.reason };
        }
        const prepared = a.prepareCamFloatingDynamics(project, source);
        // Actual accepted 0.0195s checkpoint from the original38 loaded run.
        // This is a captured regression state, not an ideal lift or fake velocity.
        const pose = {
          positionWorldMm: [...source.basePositionWorldMm],
          rotationWorld: [...source.baseRotationWorld],
          mechanism: {
            camAngleDeltaRad: 0.6237921384336427,
            followerDisplacementMm: 1.4580128445094087,
            rollerAngleDeltaRad: -0.034233643172787966,
          },
        };
        const velocity = [0, 0, 0, 0, 0, 0, 2.1558686507535483, 13.672194302873455, -1.936851431836247];
        const options = {
          durationSec: 0.0005,
          initialPose: pose,
          initialVelocity: velocity,
          targetAngularVelocityRadPerSec: 2 * Math.PI,
        };
        const complete = a.createCamFloatingStepper(project, prepared, options);
        const first = complete.advance(1);
        let finish = first;
        while (!finish.done) {
          finish = complete.advance(1);
        }
        const controller = new AbortController();
        const cancelled = a.createCamFloatingStepper(project, prepared, {
          ...options,
          signal: controller.signal,
        });
        const pending = cancelled.advance(1);
        const pendingCopy = structuredClone(pending);
        if (pending.pending?.lastCamFeatureEvent) {
          pending.pending.lastCamFeatureEvent.newOwnerEdgeIndex = 999;
        }
        controller.abort();
        const cancel = cancelled.advance(1);
        const stale = a.createCamFloatingStepper(project, prepared, options);
        const stalePending = stale.advance(1);
        const oldThickness = project.parts[0].thickness;
        project.parts[0].thickness += 0.001;
        const staleResult = stale.advance(1);
        project.parts[0].thickness = oldThickness;
        return {
          status: source.status,
          first,
          finish,
          pending: pendingCopy,
          cancel,
          stalePending,
          staleResult,
          pose,
          velocity,
          unchanged: JSON.stringify(project) === before,
        };
      });
      await mkdir('tmp/cam-floating-dynamics', { recursive: true });
      await writeFile(
        'tmp/cam-floating-dynamics/event-lifecycle-default-edge.json',
        JSON.stringify({ browser: browser.version(), sourceHashes, ...result }, null, 2),
      );
      assert.equal(result.status, 'ready', JSON.stringify(result));
      for (const item of [result.first!, result.pending!, result.stalePending!]) {
        assert.equal(item.done, false);
        assert.equal(item.consumedTicks, 0);
        assert.equal(item.sample, null);
        assert.equal(item.pending.kind, 'uncommitted-event-progress');
        assert.equal(item.pending.committedTimeSec, 0);
        assert.ok(item.pending.pendingTimeSec > 0 && item.pending.pendingTimeSec < 0.0005);
        assert.equal(item.pending.pendingCamFeatureEvents, 1);
        assert.equal(item.pending.lastCamFeatureEvent.kind, 'owner-edge-end');
      }
      assert.equal(result.finish!.done, true);
      assert.equal(result.finish!.report.status, 'passed');
      assert.equal(result.finish!.report.completedGridTicks, 1);
      assert.equal(result.finish!.report.acceptedCamFeatureEvents.length, 1);
      assert.equal(
        result.finish!.report.acceptedCamFeatureEvents[0].kineticChange,
        0,
        'An opening finite edge must not invent an impact impulse',
      );
      assert.equal(result.finish!.report.productionPassed, false);
      for (const item of [result.cancel!, result.staleResult!]) {
        assert.equal(item.done, true);
        assert.equal(item.report.steps, 0);
        assert.equal(item.report.simulatedSeconds, 0);
        assert.equal(item.report.acceptedCamFeatureEvents.length, 0);
        assert.equal(item.report.materialCertifiedSegments, 0);
        assert.deepEqual(item.report.finalPose, result.pose);
        assert.deepEqual(item.report.velocity, result.velocity);
        assert.equal(item.report.rejectedTick.verifiedCamFeatureEvents.length, 1);
        assert.equal(item.report.rejectedTick.verifiedCamFeatureEvents[0].newOwnerEdgeIndex, 243);
        assert.equal(item.report.productionPassed, false);
      }
      assert.equal(result.cancel!.report.status, 'cancelled');
      assert.equal(result.cancel!.report.problem.code, 'CANCELLED');
      assert.equal(result.staleResult!.report.status, 'incomplete');
      assert.equal(result.staleResult!.report.problem.code, 'SOURCE_STALE');
      assert.equal(result.unchanged, true);
      assert.deepEqual(await hashes(), sourceHashes);
    } finally {
      await browser.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);
