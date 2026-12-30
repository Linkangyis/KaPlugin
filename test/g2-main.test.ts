import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { EditorEngine } from '../src/core/engine';
import { rackProject } from './fixtures/g2-projects';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'actual main G2 menus, draft/close guards, finite playback, worker report and MCP current preview share real boards',
  {},
  async () => {
    const project = await rackProject();
    const engine = new EditorEngine();
    await engine.execute('kap_project_import_data', { project });
    const seed = JSON.stringify(engine.state);
    const server = await startBrowserTestServer(
      'g2-main',
      '/__g2_main',
      '<!doctype html><html><head><meta charset="UTF-8"></head><body><div id="app"></div><script type="module" src="/src/main.ts"></script></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({
        channel: 'msedge',
        headless: true,
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
      });
      const page = await browser.newPage({ viewport: { width: 1550, height: 1000 } });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.addInitScript((value) => {
        (window as any).__name = (value: any) => value;
        localStorage.setItem('kap-editor-workspace-v1', value);
      }, seed);
      await page.goto(server.url);
      await page.waitForFunction(() => !!(window as any).kapEditor?.state.projects.length, undefined, {});
      const before = await page.evaluate(() =>
        JSON.stringify((window as any).kapEditor.engine.activeProject),
      );
      await page.locator('[data-right=mechanics]').click();
      await page.locator('[data-mc-action=edit-mechanism]').click();
      assert.equal(await page.locator('.mechanics-dialog [data-member=rackIds]:checked').count(), 1);
      assert.equal(await page.locator('.mechanics-dialog [data-member=rackMeshIds]:checked').count(), 1);
      assert.equal(await page.locator('.mechanics-dialog [data-member=frameBodyIds]:checked').count(), 2);
      await page.locator('.mechanics-dialog [data-close]').first().click();
      await page.locator('[data-right=g2-mechanics]').click();
      assert.equal(await page.locator('[data-g2-action=edit][data-g2-kind=rack]').count(), 1);
      await page.locator('[data-g2-action=edit][data-g2-kind=rack]').click();
      await page.waitForSelector('[data-g2-dialog=rack][open]');
      await page.waitForFunction(
        () => document.querySelector('[data-g2-dialog=rack] .g2-3d-preview canvas') !== null,
        undefined,
        {},
      );
      await page.locator('[data-right=part]').click();
      assert.equal(await page.locator('[data-g2-dialog=rack][open]').count(), 1);
      const guard = await page.evaluate(async () => {
        const e = (window as any).kapEditor;
        try {
          await e.execute('kap_project_activate', { projectId: e.state.activeProjectId }, 'mcp');
          return 'not-rejected';
        } catch (error: any) {
          return error.code;
        }
      });
      assert.equal(guard, 'EDITOR_BUSY');
      await page.locator('[data-g2-dialog=rack] [data-g2-close]').first().click();
      const finite = await page.evaluate(async () => {
        const e = (window as any).kapEditor;
        const p = e.engine.activeProject;
        const base = { projectId: p.id, expectedRevision: p.revision };
        await e.execute('kap_mechanism_playback_start', { ...base, mechanismId: 'actual-rack' }, 'mcp');
        await e.execute('kap_mechanism_playback_seek', { ...base, inputAngleDeltaRad: -0.4 }, 'mcp');
        return e.execute('kap_mechanism_playback_status', base, 'mcp');
      });
      assert.equal(finite.cyclic, false);
      assert.equal(finite.fullPoseRepeatInputTurns, null);
      assert.equal(finite.rack.positionMm, -8);
      assert.match(await page.locator('[data-mt=cycle]').innerText(), /有限工作域/);
      const preview = await page.evaluate(async () => {
        const e = (window as any).kapEditor;
        const p = e.engine.activeProject;
        const r = await e.execute(
          'kap_preview_image',
          { projectId: p.id, expectedRevision: p.revision, pose: 'current', width: 400, height: 300 },
          'mcp',
        );
        return { ...r, _mcpImage: { mimeType: r._mcpImage.mimeType, byteLength: r._mcpImage.data.length } };
      });
      assert.equal(preview.poseMode, 'mechanism');
      assert.equal(preview.inputAngleDeltaRad, -0.4);
      assert.ok(preview.timeSec < 0);
      assert.ok(preview._mcpImage.byteLength > 1000);
      await page.evaluate(async () => {
        const e = (window as any).kapEditor;
        await e.execute('kap_mechanism_playback_reset', { projectId: e.state.activeProjectId }, 'mcp');
      });
      const check = await page.evaluate(async () => {
        const e = (window as any).kapEditor;
        const p = e.engine.activeProject;
        return e.execute(
          'kap_mechanism_check',
          { projectId: p.id, expectedRevision: p.revision, mechanismId: 'actual-rack', background: false },
          'mcp',
        );
      });
      assert.equal(check.report.status, 'passed');
      assert.equal(check.report.g2.completeWorkingRangeCertified, true);
      assert.equal(check.report.g2.completeCycleCertified, false);
      await page.locator('[data-kap-menu=export]').click();
      await page
        .locator('[data-kap-menu=export]')
        .locator('..')
        .locator('[data-action=export-video]')
        .click();
      await page.waitForFunction(
        () => {
          const input = document.querySelector<HTMLInputElement>('#form-dialog [name=startTime]');
          return !!input && Number(input.value) < 0;
        },
        undefined,
        {},
      );
      const range = await page.evaluate(() => {
        const form = document.querySelector('#form-dialog')!;
        return ['startTime', 'endTime'].map((name) =>
          Number(form.querySelector<HTMLInputElement>(`[name=${name}]`)!.value),
        );
      });
      assert.ok(Math.abs(range[0] + 0.5 / (2 * Math.PI)) < 1e-12);
      assert.ok(Math.abs(range[1] - 0.5 / (2 * Math.PI)) < 1e-12);
      await page.locator('#dialog-cancel').click();
      await page.locator('[data-right=part]').click();
      assert.equal(await page.locator('#properties.g2-mechanics-panel').count(), 0);
      assert.equal(
        await page.evaluate(() => JSON.stringify((window as any).kapEditor.engine.activeProject)),
        before,
      );
      await mkdir('tmp/g2-main', { recursive: true });
      await page.screenshot({ path: 'tmp/g2-main/finite-rack-main.png' });
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
