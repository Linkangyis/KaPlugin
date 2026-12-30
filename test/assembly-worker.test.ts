import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'large geometry work remains cancellable, a cancelled result cannot pass, and the next worker succeeds',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'assembly-worker',
      '/__assembly-worker',
      '<!doctype html><div id="report"></div>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      await page.goto(server.url);
      const result = await page.evaluate(async () => {
        const workerPath = '/src/manufacturing/assembly-check.ts';
        const demoPath = '/src/io/validation-demo.ts';
        const solidPath = '/src/manufacturing/solid-inspection.ts';
        const panelPath = '/src/editor/preflight-panel.ts';
        const { checkAssembly, cancelAssemblyChecks, subscribeAssemblyActivity } = await import(workerPath);
        const { createValidationDemo } = await import(demoPath);
        const { inspectSolidIntersections } = await import(solidPath);
        const { preflightPanelHTML, preflightPartIds } = await import(panelPath);
        const project = createValidationDemo();
        const original = project.parts[0];
        project.parts = Array.from({ length: 20001 }, (_, i) => ({
          ...original,
          id: `large${i}`,
          code: `large${i}`,
          position: [i * 100, 0, 0],
        }));
        let didCancel = false;
        const unsubscribe = subscribeAssemblyActivity((jobs: any[]) => {
          if (!didCancel && jobs.some((j) => j.ratio > 0)) {
            didCancel = true;
            cancelAssemblyChecks();
          }
        });
        const before = performance.now();
        const cancelled = await checkAssembly(project);
        const cancelMs = performance.now() - before;
        unsubscribe();
        const valid = createValidationDemo();
        const recovered = await checkAssembly(valid);
        const invalid = createValidationDemo();
        invalid.parts = Array.from({ length: 70 }, (_, i) => ({
          ...original,
          id: `overlap${i}`,
          code: `overlap${i}`,
        }));
        const solids = inspectSolidIntersections(invalid);
        const report = {
          projectId: invalid.id,
          revision: invalid.revision,
          valid: false,
          assembly: { solids },
          diagnostics: solids.diagnostics,
        };
        document.querySelector('#report')!.innerHTML = preflightPanelHTML(report);
        const summaryIndex = solids.diagnostics.findIndex(
          (d: any) => d.code === 'SOLID_INTERSECTION_SUMMARY',
        );
        return {
          didCancel,
          cancelMs,
          cancelled: {
            status: cancelled.status,
            passed: cancelled.passed,
            codes: cancelled.diagnostics.map((d: any) => d.code),
          },
          recovered: recovered.passed,
          summary: document.querySelector('.preflight-note')!.textContent,
          focused: preflightPartIds(report, summaryIndex, invalid).length,
          focusButton: !!document.querySelector(`[data-action="preflight-focus"][data-id="${summaryIndex}"]`),
        };
      });
      assert.equal(result.didCancel, true);
      assert.equal(result.cancelled.passed, false);
      assert.equal(result.cancelled.status, 'error');
      assert.ok(result.cancelled.codes.includes('ASSEMBLY_CANCELLED'));
      assert.ok(result.cancelMs < 5000);
      assert.equal(result.recovered, true);
      assert.match(result.summary!, /2415 对实体穿插/);
      assert.match(result.summary!, /前 2000 对/);
      assert.match(result.summary!, /其余 415 对同样计入不通过/);
      assert.equal(result.focused, 70);
      assert.equal(result.focusButton, true);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
