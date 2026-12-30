import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium, type Browser } from 'playwright';
import { planetaryProject, internalProject, profilePart, rackProject } from './fixtures/g2-projects';
import { startBrowserTestServer } from './render-browser-harness';
import { fourBarProject } from './fixtures/fourbar-project';
import { camProject } from './fixtures/cam-project';

test(
  'real Edge preserves saved board sources and proves full internal/planetary world ranges, including a thin mid-orbit counterexample',
  {},
  async () => {
    const projects = [
      await internalProject(),
      await planetaryProject(),
      await rackProject(),
      await fourBarProject(),
      await camProject(),
    ];
    const server = await startBrowserTestServer(
      'g2-full-world',
      '/__g2_world',
      '<!doctype html><html><body>G2 actual board ranges</body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
      page.on('crash', () => errors.push('browser renderer crashed'));
      await page.addInitScript('window.__name = value => value;');
      await page.goto(server.url);
      const theta = 0.43123 * 2 * Math.PI;
      const obstacle = profilePart(
        'REAL-THIN-ORBIT-OBSTACLE',
        [
          [-0.025, -0.025],
          [0.025, -0.025],
          [0.025, 0.025],
          [-0.025, 0.025],
        ],
        [],
        [60 * Math.cos(theta), 123 + 60 * Math.sin(theta), 34.5],
      );
      obstacle.thickness = 0.1;
      const result = await page.evaluate(
        async ({ projects, obstacle }) => {
          const inspectionPath = '/src/mechanics/g2-inspection.ts';
          const runtimePath = '/src/mechanics/g2-runtime.ts';
          const { inspectG2Mechanism } = await import(inspectionPath);
          const { prepareIsolatedG2Runtime } = await import(runtimePath);
          const positive = [];
          for (const project of projects) {
            const before = JSON.stringify(project);
            const id = project.mechanics!.mechanisms[0].id;
            let runtime;
            try {
              runtime = await prepareIsolatedG2Runtime(project, id);
            } catch (error) {
              const e = error as { message: string; code?: string; details?: unknown };
              throw new Error(JSON.stringify({ id, code: e.code, message: e.message, details: e.details }), {
                cause: error,
              });
            }
            const count = runtime.reset().poses.size;
            const zero = runtime.reset();
            for (const sign of [-1, 1]) {
              for (let i = 0; i <= 256; i++) {
                const turns = zero.fullPoseRepeatInputTurns ?? zero.driveCycleInputTurns;
                const input = turns
                  ? (sign * Number(turns) * Math.PI * 2 * i) / 256
                  : zero.inputWorkingRangeRad![0] +
                    ((zero.inputWorkingRangeRad![1] - zero.inputWorkingRangeRad![0]) * i) / 256;
                const sample = runtime.sampleAtInputAngle(input, sign * Math.PI * 2);
                if (sample.poses.size !== count) {
                  throw new Error('partial board pose map');
                }
                for (const pose of sample.poses.values()) {
                  if (![...pose.position, ...pose.rotation, ...pose.quaternion].every(Number.isFinite)) {
                    throw new Error('nonfinite actual board pose');
                  }
                }
              }
            }
            runtime.dispose();
            const report = await inspectG2Mechanism(project, id);
            positive.push({ report, unchanged: before === JSON.stringify(project), boardCount: count });
          }
          projects[1].parts.push(obstacle);
          const negative = await inspectG2Mechanism(projects[1], projects[1].mechanics!.mechanisms[0].id);
          return { positive, negative };
        },
        { projects, obstacle },
      );
      await mkdir('tmp/g2-runtime', { recursive: true });
      await writeFile(
        'tmp/g2-runtime/edge-full-world.json',
        JSON.stringify({ browser: browser.version(), errors, ...result }, null, 2),
      );
      assert.deepEqual(errors, []);
      for (const { report, unchanged, boardCount } of result.positive) {
        assert.equal(unchanged, true);
        assert.ok(boardCount >= 25);
        assert.equal(report.status, 'passed', report.reason);
        assert.equal(report.completeWorkingRangeCertified, true);
        assert.equal(report.completeCycleCertified, report.repeatInputTurns !== null);
        assert.equal(report.checkedPairs, report.consideredPairs);
        assert.equal(report.proofs.unresolved, 0);
      }
      assert.equal(result.positive[0].report.repeatInputTurns, '4');
      assert.equal(result.positive[1].report.repeatInputTurns, '3');
      assert.equal(result.positive[4].report.completeDriveCycleCertified, true);
      assert.equal(result.positive[4].report.completeCycleCertified, false);
      assert.equal(result.negative.status, 'failed', result.negative.reason);
      assert.equal(result.negative.gearMaterial!.status, 'passed');
      assert.equal(result.negative.completeCycleCertified, false);
      assert.ok(result.negative.affectedPartIds.includes(obstacle.id));
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
