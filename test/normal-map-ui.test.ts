import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'normal editor applies physical faces atomically, separates print settings, and protects drafts and locked parts',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'normal-ui',
      '/__normal-ui',
      '<!doctype html><html><meta charset="utf-8"><body style="background:#303030"><main id="panel" style="width:300px"></main></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage({ viewport: { width: 660, height: 1100 } });
      const errors: string[] = [];
      page.on('pageerror', (error) => {
        if (error.message === 'WebSocket closed without opened.' && error.stack?.includes('/@vite/client')) {
          return;
        }
        errors.push(error.message);
      });
      await page.goto(server.url);
      const initial = await page.evaluate(async () => {
        const enginePath = '/src/core/engine.ts';
        const servicePath = '/src/io/service.ts';
        const panelPath = '/src/editor/texture-panel.ts';
        const { EditorEngine } = await import(enginePath);
        const { createToolService } = await import(servicePath);
        const { mountTexturePanel } = await import(panelPath);
        const engine = new EditorEngine();
        const { id: projectId } = await engine.execute('kap_project_create', { name: '法线 UI 测试' });
        const { id: materialId } = await engine.execute('kap_material_create', {
          name: '共享灰色纸面',
          projectId,
          color: '#a7a7a7',
          backColor: '#a7a7a7',
        });
        const { id: partId } = await engine.execute('kap_part_create', {
          projectId,
          materialId,
          width: 80,
          height: 60,
        });
        const { id: peerId } = await engine.execute('kap_part_create', {
          projectId,
          materialId,
          width: 80,
          height: 60,
        });
        const c = document.createElement('canvas');
        c.width = c.height = 32;
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = '#8080ff';
        ctx.fillRect(0, 0, 16, 32);
        ctx.fillStyle = '#d080d0';
        ctx.fillRect(16, 0, 16, 32);
        const dataUrl = c.toDataURL();
        c.width = c.height = 1;
        const service = createToolService(
          engine,
          () => {
            throw new Error('Test does not request viewport');
          },
          { progress() {}, tutorialReady() {} },
        );
        const host = document.querySelector<HTMLElement>('#panel')!;
        let dispose: (() => void) | undefined;
        const harness = {
          engine,
          service,
          projectId,
          partId,
          peerId,
          calls: [] as { name: string; args: Record<string, unknown> }[],
          render() {
            dispose?.();
            const project = engine.getProject(projectId);
            dispose = mountTexturePanel(host, {
              project,
              part: project.parts.find((p: any) => p.id === partId),
              async execute(name: string, args: Record<string, unknown>) {
                harness.calls.push({ name, args: structuredClone(args) });
                return service.execute(name, args);
              },
              showPreview() {},
            });
          },
          state() {
            const project = engine.getProject(projectId);
            const part = project.parts.find((p: any) => p.id === partId);
            const peer = project.parts.find((p: any) => p.id === peerId);
            return {
              revision: project.revision,
              assets: project.assets.length,
              material: project.materials.find((m: any) => m.id === part.materialId),
              peerMaterial: project.materials.find((m: any) => m.id === peer.materialId),
              calls: this.calls,
            };
          },
        };
        (window as any).normalUI = harness;
        engine.subscribe(() => harness.render());
        harness.render();
        return { dataUrl, revision: engine.getProject(projectId).revision };
      });
      const ready = () =>
        page.waitForSelector('#panel[data-preview-state="ready"][data-texture-busy="false"]');
      const state = () => page.evaluate(() => (window as any).normalUI.state());
      await ready();
      await page.locator('[data-texture-mode="normal"]').click();
      assert.match(await page.locator('.tp-drop-hint').innerText(), /印刷图预览/);
      assert.equal(await page.locator('[data-normal-field="printEnabled"]').isChecked(), false);
      await page.locator('[data-normal-field="source"]').selectOption('normal');
      assert.equal((await state()).revision, initial.revision);
      await page.locator('[data-normal-action="apply"]').click();
      assert.match(await page.locator('.tp-status').innerText(), /请先选择法线/);
      assert.equal((await state()).revision, initial.revision);
      await page.locator('[data-normal-file="normal"]').setInputFiles({
        name: '表面法线.png',
        mimeType: 'image/png',
        buffer: Buffer.from(initial.dataUrl.split(',')[1], 'base64'),
      });
      await page.waitForFunction(
        () => (window as any).normalUI.state().material.normalMap?.source === 'normal',
      );
      await ready();
      const imported = await state();
      assert.equal(
        imported.revision,
        initial.revision + 1,
        'image import and assignment share one history entry',
      );
      assert.equal(imported.assets, 1);
      assert.equal(imported.material.normalMap.printEnabled ?? false, false);
      assert.equal(imported.peerMaterial.normalMap, undefined, 'shared material peer stays unchanged');
      await page.locator('[data-normal-field="convention"]').selectOption('directx');
      await page.locator('[data-normal-field="strength"]').fill('1.8');
      await page.locator('[data-normal-field="printEnabled"]').check();
      await page.locator('[data-normal-field="lightAzimuth"]').fill('35');
      await page.locator('[data-normal-field="printStrength"]').fill('0.7');
      assert.equal((await state()).revision, imported.revision, 'editing controls only changes a draft');
      await page.locator('[data-normal-action="apply"]').click();
      await page.waitForFunction(() => (window as any).normalUI.state().material.normalMap?.printEnabled);
      await ready();
      const applied = await state();
      assert.equal(applied.revision, imported.revision + 1);
      assert.equal(applied.material.normalMap.convention, 'directx');
      assert.equal(applied.material.normalMap.strength, 1.8);
      assert.equal(applied.material.normalMap.lightAzimuth, 35);
      assert.equal(applied.material.normalMap.printStrength, 0.7);
      assert.equal(applied.material.backNormalMap, undefined);
      assert.match(await page.locator('.tp-normal-print .tp-note').first().innerText(), /摸起来仍是平面/);
      const panelFits = await page
        .locator('[data-normal-panel]')
        .evaluate((node) => node.scrollWidth <= node.clientWidth + 1);
      assert.ok(panelFits, '300 px inspector should not overflow horizontally');
      if (process.env.KAP_NORMAL_UI_SCREENSHOT) {
        await page.screenshot({ path: process.env.KAP_NORMAL_UI_SCREENSHOT, fullPage: true });
      }
      await page.locator('[data-texture-side="back"]').click();
      assert.equal(await page.locator('[data-normal-field="printEnabled"]').isChecked(), false);
      await page.locator('[data-normal-field="source"]').selectOption('height');
      await page.locator('[data-normal-field="heightMm"]').fill('0.6');
      await page.locator('[data-normal-action="apply"]').click();
      await page.waitForFunction(
        () => (window as any).normalUI.state().material.backNormalMap?.source === 'height',
      );
      await ready();
      const back = await state();
      assert.equal(back.material.backNormalMap.assetId, null);
      assert.equal(back.material.backNormalMap.heightMm, 0.6);
      assert.deepEqual(back.material.normalMap, applied.material.normalMap);
      await page.locator('[data-normal-field="heightMm"]').fill('12');
      await page.locator('[data-normal-action="apply"]').click();
      assert.match(await page.locator('.tp-status').innerText(), /0.01–10/);
      assert.equal((await state()).revision, back.revision);
      await page.locator('[data-normal-action="reset"]').click();
      await page.waitForFunction(
        () => (window as any).normalUI.state().material.backNormalMap?.source === 'auto',
      );
      await ready();
      assert.deepEqual((await state()).material.normalMap, applied.material.normalMap);
      const beforeInvalid = await state();
      await page.locator('[data-normal-file="height"]').setInputFiles({
        name: 'broken.png',
        mimeType: 'image/png',
        buffer: Buffer.from('invalid image bytes'),
      });
      await page.waitForSelector('#panel[data-texture-busy="false"]');
      assert.match(await page.locator('.tp-status').innerText(), /有效的 PNG/);
      assert.equal((await state()).revision, beforeInvalid.revision);
      assert.equal((await state()).assets, beforeInvalid.assets);
      await page.evaluate(async () => {
        const h = (window as any).normalUI;
        await h.service.execute('kap_part_update', {
          projectId: h.projectId,
          partId: h.partId,
          changes: { locked: true },
        });
      });
      assert.equal(await page.locator('[data-normal-action="apply"]').isDisabled(), true);
      assert.equal(await page.locator('[data-normal-action="import-normal"]').isDisabled(), true);
      assert.match(await page.locator('.tp-status').innerText(), /已锁定/);
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
