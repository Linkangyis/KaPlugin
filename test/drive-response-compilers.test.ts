import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'G1, rotating internal and four-pin physical compilers consume the actual saved response without mutating legacy records',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'drive-response-compilers',
      '/__drive_response_compilers',
      '<!doctype html><html><body>Actual drive compiler values</body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
      await page.addInitScript('window.__name = value => value;');
      await page.goto(server.url);
      const result = await page.evaluate(async () => {
        const enginePath = '/src/core/engine.ts';
        const g1DemoPath = '/src/io/gear-demo.ts';
        const g2DemoPath = '/src/io/g2-demo.ts';
        const g1CompilerPath = '/src/mechanics/planar-train-physics.ts';
        const internalPath = '/src/mechanics/g2-physical-preparation.ts';
        const fourPath = '/src/mechanics/g2-fourbar-physical-preparation.ts';
        const { EditorEngine } = await import(enginePath);
        const { createGearMechanismDemo } = await import(g1DemoPath);
        const { getG2DesignPrototype } = await import(g2DemoPath);
        const { prepareMechanismTrainPhysics } = await import(g1CompilerPath);
        const { prepareG2PhysicalMechanism } = await import(internalPath);
        const { prepareFourBarPhysicalMechanism } = await import(fourPath);
        const engine = new EditorEngine();
        const demo = await createGearMechanismDemo(engine);
        const g1 = engine.getProject(demo.projectId);
        const internal = await getG2DesignPrototype('internal');
        const four = await getG2DesignPrototype('fourbar');
        const rows = [];
        for (const [kind, project, prepare] of [
          [
            'g1',
            g1,
            (p: any, id: string) => prepareMechanismTrainPhysics(p, id, { includeSliderCrankLoads: true }),
          ],
          [
            'internal',
            internal,
            (p: any, id: string) => prepareG2PhysicalMechanism(p, id, { driveReaction: 'frame' }),
          ],
          [
            'fourbar',
            four,
            (p: any, id: string) => prepareFourBarPhysicalMechanism(p, id, { driveReaction: 'frame' }),
          ],
        ] as const) {
          const before = JSON.stringify(project);
          const id = project.mechanics.mechanisms[0].id;
          const baseline = await prepare(project, id);
          const stored = project.mechanics.drives[0].velocityGainPerSec;
          if (baseline.status !== 'ready') {
            throw new Error(kind + ': ' + baseline.reason);
          }
          const originalUnchanged = JSON.stringify(project) === before;
          project.mechanics.drives[0].velocityGainPerSec = 123.25;
          const configuredBefore = JSON.stringify(project);
          const configured = await prepare(project, id);
          rows.push({
            kind,
            baseline: baseline.motor.velocityGainPerSec,
            stored: stored ?? null,
            configured: configured.motor?.velocityGainPerSec,
            status: configured.status,
            reason: configured.reason,
            originalUnchanged,
            configuredUnchanged: JSON.stringify(project) === configuredBefore,
          });
        }
        return rows;
      });
      assert.deepEqual(errors, []);
      assert.deepEqual(
        result.map((row) => row.baseline),
        [40, 40, 400],
      );
      assert.deepEqual(
        result.map((row) => row.stored),
        [null, null, 400],
      );
      for (const row of result) {
        assert.equal(row.status, 'ready', row.kind + ': ' + row.reason);
        assert.equal(row.configured, 123.25, row.kind);
        assert.equal(row.originalUnchanged, true, row.kind);
        assert.equal(row.configuredUnchanged, true, row.kind);
      }
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
