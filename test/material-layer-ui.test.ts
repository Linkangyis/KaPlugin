import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test('material library and two-image editor share commands, isolate parts and commit one change per drag', { timeout: 120000 }, async () => {
  const server = await startBrowserTestServer('material-layers-ui', '/__material-layers-ui', '<!doctype html><html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="connect-src \'self\'"><body style="background:#303030"><main id="panel" style="width:360px"></main></body></html>');
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 850, height: 1200 } }), errors: string[] = [];
    page.on('pageerror', error => { if (error.message === 'WebSocket closed without opened.' && error.stack?.includes('/@vite/client')) return; errors.push(error.message); });
    page.on('console', message => {
      const text = message.text();
      // Vite's injected development client probes its disabled default HMR
      // port; production has no such client. Keep CSP errors from app assets.
      if (/Connecting to 'ws:\/\/127\.0\.0\.1:24678\//.test(text)) return;
      if (message.type() === 'error' && /content security policy|connect-src/i.test(text)) errors.push(text.slice(0, 240));
    });
    await page.goto(server.url);
    const initial = await page.evaluate(async () => {
      const enginePath = '/src/core/engine.ts', servicePath = '/src/io/service.ts', panelPath = '/src/editor/texture-panel.ts';
      const { EditorEngine } = await import(enginePath), { createToolService } = await import(servicePath), { mountTexturePanel } = await import(panelPath);
      const engine = new EditorEngine(), { id: projectId } = await engine.execute('kap_project_create', { name: '材质图层实际交互' });
      const { id: materialId } = await engine.execute('kap_material_create', { name: '共享空白', projectId, color: '#ffffff' });
      const { id: partId } = await engine.execute('kap_part_create', { projectId, materialId, width: 100, height: 80 });
      const { id: peerId } = await engine.execute('kap_part_create', { projectId, materialId, width: 50, height: 60 });
      const service = createToolService(engine, () => { throw new Error('本测试不请求三维视口'); }, { progress() {}, tutorialReady() {} });
      const host = document.querySelector<HTMLElement>('#panel')!; let cleanup: (() => void) | undefined;
      const harness = {
        engine, service, projectId, partId, peerId, calls: [] as { name: string; args: any }[],
        render() { cleanup?.(); const project = engine.getProject(projectId); cleanup = mountTexturePanel(host, { project, part: project.parts.find((item: any) => item.id === partId), async execute(name: string, args: any) { harness.calls.push({ name, args: structuredClone(args) }); return service.execute(name, args); }, showPreview() {} }); },
        state() { const project = engine.getProject(projectId), part = project.parts.find((item: any) => item.id === partId), peer = project.parts.find((item: any) => item.id === peerId); return { revision: project.revision, material: project.materials.find((item: any) => item.id === part.materialId), peerMaterial: project.materials.find((item: any) => item.id === peer.materialId), calls: this.calls }; },
        async undo() { await service.execute('kap_history_undo', { projectId }); },
      };
      (window as any).layerUI = harness; engine.subscribe(() => harness.render()); harness.render();
      const canvas = document.createElement('canvas'); canvas.width = 100; canvas.height = 60; const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#ef4020'; ctx.fillRect(0, 0, 100, 60); const red = canvas.toDataURL(); ctx.fillStyle = '#2055ed'; ctx.fillRect(0, 0, 100, 60); const blue = canvas.toDataURL();
      return { red, blue };
    });
    await page.waitForSelector('#panel[data-preview-state="ready"]');
    await page.locator('.tp-material-library summary').click();
    await page.locator('[data-material-category]').selectOption('木材');
    assert.equal(await page.locator('[data-material-preset]').count(), 7);
    if (process.env.KAP_MATERIAL_UI_SCREENSHOT) { await page.waitForFunction(() => document.querySelectorAll('.ml-sphere img').length === 7); await page.screenshot({ path: process.env.KAP_MATERIAL_UI_SCREENSHOT + '-presets.png', fullPage: true }); }
    await page.locator('[data-material-preset="oak"]').click();
    await page.waitForFunction(() => (window as any).layerUI.state().material.presetId === 'oak');
    assert.equal((await page.evaluate(() => (window as any).layerUI.state())).peerMaterial.presetId, undefined);
    await page.locator('[data-texture-mode="layers"]').click();
    const before = await page.evaluate(() => (window as any).layerUI.state().revision);
    await page.locator('[data-layer-files]').setInputFiles([
      { name: '红色招牌.png', mimeType: 'image/png', buffer: Buffer.from(initial.red.split(',')[1], 'base64') },
      { name: '蓝色污渍.png', mimeType: 'image/png', buffer: Buffer.from(initial.blue.split(',')[1], 'base64') },
    ]);
    await page.waitForFunction(() => (window as any).layerUI.state().material.textureLayers?.length === 2);
    await page.waitForSelector('#panel[data-preview-state="ready"][data-texture-busy="false"]');
    const added = await page.evaluate(() => (window as any).layerUI.state());
    assert.equal(added.revision, before + 1, 'two imports must be one atomic history entry');
    assert.equal(added.peerMaterial.textureLayers, undefined, 'editing a part must not affect its peer');
    assert.equal(await page.locator('.tp-layer-row').count(), 2);
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('[data-layer-thumbnail]')].every(image => image.complete && image.naturalWidth === 64));
    assert.deepEqual(await page.locator('.tp-layer-select span').allTextContents(), ['蓝色污渍.png', '红色招牌.png']);
    if (process.env.KAP_MATERIAL_UI_SCREENSHOT) await page.screenshot({ path: process.env.KAP_MATERIAL_UI_SCREENSHOT + '-layers.png', fullPage: true });
    const outline = await page.locator('.tp-layer-outline').boundingBox(); assert.ok(outline);
    const start = { x: outline.x + outline.width / 2, y: outline.y + outline.height / 2 };
    await page.mouse.move(start.x, start.y); await page.mouse.down(); await page.mouse.move(start.x + 20, start.y - 10, { steps: 4 });
    assert.equal(await page.evaluate(() => (window as any).layerUI.state().revision), added.revision, 'drag preview must not create history entries');
    await page.mouse.up();
    await page.waitForFunction((revision: number) => (window as any).layerUI.state().revision === revision + 1, added.revision);
    await page.waitForSelector('#panel[data-preview-state="ready"][data-texture-busy="false"]');
    const moved = await page.evaluate(() => (window as any).layerUI.state());
    assert.ok(moved.material.textureLayers[1].position[0] > added.material.textureLayers[1].position[0]);
    assert.ok(moved.material.textureLayers[1].position[1] > added.material.textureLayers[1].position[1]);
    assert.equal(moved.calls.filter((call: any) => call.name === 'kap_texture_layer_update').length, 1);
    const handle = await page.locator('[data-layer-resize]').boundingBox(); assert.ok(handle);
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2); await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2 + 8, handle.y + handle.height / 2 + 6);
    assert.equal(await page.evaluate(() => (window as any).layerUI.state().revision), moved.revision);
    await page.mouse.up();
    await page.waitForFunction((revision: number) => (window as any).layerUI.state().revision === revision + 1, moved.revision);
    await page.waitForSelector('#panel[data-texture-busy="false"]');
    const resized = await page.evaluate(() => (window as any).layerUI.state());
    assert.ok(resized.material.textureLayers[1].size[0] > moved.material.textureLayers[1].size[0]);
    assert.ok(Math.abs(resized.material.textureLayers[1].size[0] / resized.material.textureLayers[1].size[1] - moved.material.textureLayers[1].size[0] / moved.material.textureLayers[1].size[1]) < .00001);
    await page.locator('[data-layer-action="down"]').click();
    await page.waitForFunction((id: string) => (window as any).layerUI.state().material.textureLayers[0].id === id, added.material.textureLayers[1].id);
    await page.locator('[data-layer-action="duplicate"]').click();
    await page.waitForFunction(() => (window as any).layerUI.state().material.textureLayers.length === 3);
    await page.waitForSelector('#panel[data-texture-busy="false"]');
    await page.evaluate(() => (window as any).layerUI.undo());
    await page.waitForFunction(() => (window as any).layerUI.state().material.textureLayers.length === 2);
    await page.locator('[data-texture-side="back"]').click();
    assert.equal(await page.locator('.tp-layer-row').count(), 0);
    await page.locator('[data-layer-resource]').selectOption({ label: '红色招牌.png' });
    await page.waitForFunction(() => (window as any).layerUI.state().material.backTextureLayers?.length === 1);
    const final = await page.evaluate(() => (window as any).layerUI.state());
    assert.equal(final.material.textureLayers.length, 2);
    assert.equal(final.peerMaterial.backTextureLayers, undefined);
    await page.locator('[data-texture-side="front"]').click();
    await page.locator('[data-texture-mode="base"]').click();
    await page.locator('[data-texture-action="clear-preset"]').click();
    await page.waitForFunction(() => (window as any).layerUI.state().material.presetId === null);
    assert.equal((await page.evaluate(() => (window as any).layerUI.state())).material.textureLayers.length, 2);
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await server.close(); }
});
