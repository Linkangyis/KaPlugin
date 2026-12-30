import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { EditorEngine } from '../src/core/engine';
import { createGearMechanismDemo } from '../src/io/gear-demo';
import { startBrowserTestServer } from './render-browser-harness';

test('图片窗口选择真实机构/current/独立秒数，PNG质量明确灰态并丢弃过期预览', {}, async () => {
  const engine = new EditorEngine();
  const demo = await createGearMechanismDemo(engine);
  const project = engine.getProject(demo.projectId);
  const server = await startBrowserTestServer(
    'mechanism-image-dialog',
    '/__mechanism_image_dialog',
    '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/src/editor/style.css"></head><body></body></html>',
  );
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1200, height: 950 } });
    await page.addInitScript('window.__name=value=>value;');
    await page.goto(server.url);
    await page.evaluate(
      async ({ project, mechanismId }) => {
        const path = '/src/editor/image-export-dialog.ts';
        const { showImageExportDialog } = await import(path);
        const requests: any[] = [];
        const fixture = { request: null as any, settled: false, release: null as any };
        const options = {
          project,
          selection: [],
          viewportSize: { width: 900, height: 600 },
          currentTime: 3,
          playback: { time: 3, playing: false, stepId: null },
          camera: {
            id: 'current',
            name: '当前',
            position: [500, 350, 650],
            target: [0, 0, 0],
            projection: 'orthographic',
            zoom: 1,
          },
          currentMechanism: { mechanismId, timeSec: 0.37, inputAngleDeltaRad: -1.2 },
          preview: (request: any) => {
            requests.push(request);
            return new Promise((resolve) => {
              fixture.release = () =>
                resolve({
                  _mcpImage: {
                    mimeType: 'image/png',
                    data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jrWkAAAAASUVORK5CYII=',
                  },
                });
            });
          },
        };
        showImageExportDialog(options).then((request: any) => {
          fixture.request = request;
          fixture.settled = true;
        });
        (window as any).imageDialogFixture = { fixture, requests };
      },
      { project, mechanismId: demo.mechanismId },
    );
    assert.equal(await page.locator('#image-export-dialog [name=poseMode]').inputValue(), 'mechanism');
    assert.equal(
      await page.locator('#image-export-dialog [name=mechanismId]').inputValue(),
      demo.mechanismId,
    );
    assert.equal(await page.locator('#image-export-dialog [name=quality]').isDisabled(), true);
    assert.equal(
      await page.locator('#image-export-dialog [name=quality]').locator('..').getAttribute('aria-disabled'),
      'true',
    );
    const colors = await page.locator('#image-export-dialog [name=quality]').evaluate((input) => ({
      color: getComputedStyle(input).color,
      background: getComputedStyle(input).backgroundColor,
      cursor: getComputedStyle(input).cursor,
    }));
    assert.equal(colors.cursor, 'not-allowed');
    await page.locator('#image-export-dialog [data-preview]').click();
    await page.waitForFunction(() => (window as any).imageDialogFixture.requests.length === 1);
    assert.equal((await page.evaluate(() => (window as any).imageDialogFixture.requests[0])).pose, 'current');
    await page.locator('#image-export-dialog [name=pose]').selectOption('time');
    await page.locator('#image-export-dialog [name=time]').fill('123.375');
    assert.equal(
      await page.locator('#image-export-dialog [name=time]').getAttribute('max'),
      null,
      'mechanism seconds do not inherit assembly maximum',
    );
    await page.evaluate(() => (window as any).imageDialogFixture.fixture.release());
    await page.waitForFunction(() =>
      document.querySelector('[data-message]')?.textContent?.includes('旧结果已丢弃'),
    );
    assert.equal(await page.locator('#image-export-dialog img').isHidden(), true);
    await page.locator('#image-export-dialog [data-preview]').click();
    await page.waitForFunction(() => (window as any).imageDialogFixture.requests.length === 2);
    const request = await page.evaluate(() => (window as any).imageDialogFixture.requests[1]);
    assert.equal(request.timeSec, 123.375);
    assert.equal(request.time, undefined);
    assert.equal(request.quality, undefined);
    assert.equal(request.mechanismId, demo.mechanismId);
    await page.evaluate(() => (window as any).imageDialogFixture.fixture.release());
    await page.waitForFunction(
      () => !document.querySelector<HTMLImageElement>('#image-export-dialog img')?.hidden,
    );
    await page.locator('#image-export-dialog [name=format]').selectOption('jpeg');
    assert.equal(await page.locator('#image-export-dialog [name=quality]').isDisabled(), false);
    await page.locator('#image-export-dialog [type=submit]').click();
    await page.waitForFunction(() => (window as any).imageDialogFixture.fixture.settled);
    const returned = await page.evaluate(() => (window as any).imageDialogFixture.fixture.request);
    assert.equal(returned.poseMode, 'mechanism');
    assert.equal(returned.timeSec, 123.375);
    assert.equal(returned.format, 'jpeg');
    assert.equal(returned.expectedRevision, project.revision);
    assert.equal(await page.locator('#image-export-dialog').count(), 0);
  } finally {
    await browser?.close();
    await server.close();
  }
});
