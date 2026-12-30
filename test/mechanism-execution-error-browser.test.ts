import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test('caught simulation TypeError remains incomplete and exposes stack, progress and focus targets', async () => {
  const server = await startBrowserTestServer(
    'mechanism-runtime-error',
    '/mechanism-runtime-error',
    '<!doctype html><body>Exception boundary</body>',
  );
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(0);
    page.setDefaultNavigationTimeout(0);
    await page.addInitScript('globalThis.__name=(value)=>value;');
    await page.goto(server.url);
    const result = await page.evaluate(async () => {
      const enginePath = '/src/core/engine.ts';
      const demoPath = '/src/io/gear-demo.ts';
      const physicsPath = '/src/mechanics/floating-physics-report.ts';
      const panelPath = '/src/editor/mechanics-physics-report.ts';
      const focusPath = '/src/editor/preflight-panel.ts';
      const { EditorEngine } = await import(enginePath);
      const { createGearMechanismDemo } = await import(demoPath);
      const { inspectGroundMechanismDynamics } = await import(physicsPath);
      const { mechanismPhysicsHTML } = await import(panelPath);
      const { preflightPartIds } = await import(focusPath);
      const engine = new EditorEngine();
      const demo = await createGearMechanismDemo(engine);
      const project = engine.getProject(demo.projectId);
      const before = JSON.stringify(project);
      // Inject a programmer exception after an accepted tick, not a bad material result.
      const report = await inspectGroundMechanismDynamics(project, demo.mechanismId, {
        direction: 'forward',
        durationSec: 0.001,
        minimumInputTurns: 0.00001,
        onProgress: (ratio: number) => {
          if (ratio > 0.2) {
            throw new TypeError('t.reduce is not a function');
          }
        },
      });
      const focus = preflightPartIds(
        { diagnostics: [{ code: report.executionError?.code, mechanismId: demo.mechanismId }] },
        0,
        project,
      );
      return {
        status: report.status,
        reason: report.reason,
        error: report.executionError,
        support: report.freeWorldFrameSupport,
        unchanged: JSON.stringify(project) === before,
        html: mechanismPhysicsHTML(report),
        focusCount: focus.length,
      };
    });
    assert.equal(result.status, 'incomplete');
    assert.equal(result.support, 'not-validated');
    assert.equal(result.unchanged, true);
    assert.equal(result.focusCount, 107);
    assert.equal(result.error.code, 'MECHANISM_PHYSICS_RUNTIME_ERROR');
    assert.equal(result.error.phase, 'simulation');
    assert.equal(result.error.direction, 'forward');
    assert.equal(result.error.steps, 1);
    assert.equal(result.error.simulatedSeconds, 0.0005);
    assert.match(result.error.stack, /TypeError: t.reduce/);
    assert.match(result.html, /程序异常详情/);
    assert.match(result.reason, /尚不能判断模型是否通过/);
  } finally {
    await browser.close();
    await server.close();
  }
});
