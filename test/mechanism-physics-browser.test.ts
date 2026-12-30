import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { EditorEngine } from '../src/core/engine';
import { createGearMechanismDemo } from '../src/io/gear-demo';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'real public physics Worker reports actual accepted material/energy and can cancel a long request without full-world or production claims',
  {},
  async () => {
    const engine = new EditorEngine();
    const demo = await createGearMechanismDemo(engine);
    const project = engine.getProject(demo.projectId);
    const server = await startBrowserTestServer(
      'physics-public-worker',
      '/__physics_public',
      '<!doctype html><html><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => {
        if (e.message !== 'WebSocket closed without opened.') {
          errors.push(e.message);
        }
      });
      await page.addInitScript('window.__name=value=>value');
      await page.goto(server.url);
      const result = await page.evaluate(
        async ({ project, id }) => {
          const ep = '/src/core/engine.ts';
          const sp = '/src/io/service.ts';
          const ap = '/src/io/export-progress.ts';
          const { EditorEngine } = await import(ep);
          const { createToolService } = await import(sp);
          const { subscribeExportActivity } = await import(ap);
          const engine = new EditorEngine();
          await engine.execute('kap_project_import_data', { project });
          const before = JSON.stringify(engine.getProject(project.id));
          const progress: any[] = [];
          const off = subscribeExportActivity((jobs: any) => progress.push(jobs));
          const service = createToolService(engine, () => ({}) as any, {
            progress: () => {},
            tutorialReady: () => {},
          });
          try {
            const done = await service.execute('kap_mechanism_physics_check', {
              projectId: project.id,
              expectedRevision: engine.getProjectRevision(project.id),
              mechanismId: id,
              mode: 'supported-frame',
              durationSec: 0.15,
              minimumInputTurns: 0.005,
              direction: 'forward',
              background: false,
            });
            const unchanged = JSON.stringify(engine.getProject(project.id)) === before;
            const started = await service.execute('kap_mechanism_physics_check', {
              projectId: project.id,
              mechanismId: id,
              durationSec: 120,
              minimumInputTurns: 10,
            });
            const status = await service.execute('kap_mechanism_physics_status', {
              projectId: project.id,
              jobId: started.jobId,
            });
            const cancelled = await service.execute('kap_mechanism_physics_cancel', {
              projectId: project.id,
              jobId: started.jobId,
            });
            return {
              done,
              unchanged,
              started,
              status,
              cancelled,
              activityCount: progress.at(-1).length,
              toolCount: service.catalog.filter((t: any) => t.name.startsWith('kap_mechanism_physics_'))
                .length,
            };
          } finally {
            service.dispose();
            off();
          }
        },
        { project, id: demo.mechanismId },
      );
      assert.equal(result.done.status, 'completed');
      assert.equal(result.done.mode, 'supported-frame');
      assert.equal(result.done.report.status, 'passed', result.done.report.reason);
      assert.equal(result.done.result.freeWorldFrameSupport, 'not-validated');
      assert.equal(result.done.result.materialStrength, 'not-validated');
      assert.equal(result.done.report.sourcePartIds.length, 107);
      const physical = result.done.report.directions[0].physical;
      assert.equal(physical.steps, 300);
      assert.equal(physical.trajectoryCertification, 'complete');
      assert.ok(physical.acceptedMaterialChecks >= 300);
      assert.ok(Number.isFinite(physical.energyBalanceResidualKgMm2PerSec2));
      assert.ok(!JSON.stringify(result.done.report).includes('"outline"'));
      assert.ok(!JSON.stringify(result.done.report).includes('dataUrl'));
      assert.equal(result.unchanged, true);
      assert.equal(result.started.status, 'running');
      assert.equal(result.status.report, undefined);
      assert.equal(result.cancelled.status, 'cancelled');
      assert.equal(result.cancelled.result, undefined);
      assert.equal(result.activityCount, 0);
      assert.equal(result.toolCount, 3);
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
