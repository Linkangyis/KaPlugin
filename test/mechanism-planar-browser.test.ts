import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'actual Edge V8 completes both full-output-cycle board contact probes without crashing or changing Part data',
  {},
  async (t) => {
    const server = await startBrowserTestServer(
      'planar-board-contact',
      '/planar-board-contact',
      '<!doctype html><html><body>G0 board contact validation</body></html>',
    );
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('crash', () => errors.push('BROWSER_PROCESS_CRASH'));
      await page.addInitScript('globalThis.__name = (value) => value;');
      await page.goto(server.url);
      const results = await page.evaluate(async () => {
        const fixturePath = '/test/fixtures/mechanism-contact.ts';
        const solverPath = '/src/mechanics/planar-contact.ts';
        const { gearContactFixture } = await import(fixturePath);
        const { runPlanarContactProbe } = await import(solverPath);
        const results = [];
        for (const direction of [1, -1]) {
          const setup = gearContactFixture();
          const before = JSON.stringify(setup);
          const physical = runPlanarContactProbe({
            rotors: [
              { id: 'input', axisWorldMm: [0, 70], parts: setup[0].rotor.parts },
              { id: 'output', axisWorldMm: [60, 70], parts: setup[1].rotor.parts },
            ],
            motor: {
              rotorId: 'input',
              targetAngularVelocityRadPerSec: direction * 2 * Math.PI,
              velocityGainPerSec: 40,
              torqueLimitNmm: 2,
            },
            durationSec: 2.2,
            stepSec: 1 / 2000,
            contactSkinMm: 0.003,
            maximumCorrectionMm: 0.01,
          });
          results.push({
            direction,
            status: physical.status,
            problem: physical.problem,
            sourceUnchanged: JSON.stringify(setup) === before,
            partCounts: physical.partIds.map((ids: string[]) => ids.length),
            seconds: physical.simulatedSeconds,
            steps: physical.steps,
            angleDeltaRad: physical.angleDeltaRad,
            angularVelocityRadPerSec: physical.angularVelocityRadPerSec,
            maximumCorrectionMm: physical.maximumCorrectionMm,
            maximumAcceptedOverlapDepthMm: physical.maximumAcceptedOverlapDepthMm,
            certifiedTrajectorySegments: physical.certifiedTrajectorySegments,
            trajectoryCertification: physical.trajectoryCertification,
          });
        }
        return results;
      });
      assert.deepEqual(errors, []);
      for (const result of results) {
        assert.equal(result.status, 'passed', JSON.stringify(result));
        assert.equal(result.sourceUnchanged, true);
        assert.deepEqual(result.partCounts, [13, 13]);
        assert.equal(result.seconds, 2.2);
        assert.equal(result.steps, 4400);
        assert.equal(result.certifiedTrajectorySegments, result.steps);
        assert.equal(result.trajectoryCertification, 'complete');
        assert.equal(result.maximumAcceptedOverlapDepthMm, 0);
        assert.ok(result.maximumCorrectionMm < 0.003);
        assert.ok(result.direction * result.angleDeltaRad[0] > 4 * Math.PI);
        assert.ok(-result.direction * result.angleDeltaRad[1] > 2 * Math.PI);
        assert.ok(Math.abs(result.angleDeltaRad[1] + result.angleDeltaRad[0] / 2) < 0.002);
      }
      t.diagnostic(JSON.stringify(results));
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
