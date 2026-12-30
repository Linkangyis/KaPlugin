import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'video UI accepts frame settings, asks for a native path before exporting, and keeps cancellation outside the serial lane',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'video-export-ui',
      '/__video_export_ui',
      '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div><script type="module" src="/src/main.ts"></script></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
      const errors: string[] = [];
      page.on('pageerror', (error) => {
        if (error.message !== 'WebSocket closed without opened.' || !error.stack?.includes('/@vite/client')) {
          errors.push(error.message);
        }
      });
      await page.route('**/__kap/**', async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path === '/__kap/bootstrap.js') {
          await route.fulfill({
            contentType: 'application/javascript',
            body: 'window.__KAP_HOST__={baseUrl:location.origin,token:"video-ui-test",instanceId:"video-ui-test",appName:"KaPluginEditor",appVersion:"test",protocolVersion:1,exportDir:"isolated-test",maxExportBytes:2147483648};',
          });
        } else {
          if (path === '/__kap/poll' || path === '/__kap/control-poll') {
            await new Promise((resolve) => setTimeout(resolve, 250));
          }
          if (!page.isClosed()) {
            await route.fulfill({ contentType: 'application/json', body: '{}' }).catch(() => {});
          }
        }
      });
      await page.goto(server.url + '?host=1');
      await page.waitForFunction(
        () =>
          (window as any).kapEditor?.state.projects.length === 1 &&
          document.querySelector('#connection-status')?.textContent?.includes('已连接'),
      );
      await page.evaluate(async () => {
        const editor = (window as any).kapEditor;
        const projectId = (await editor.execute('kap_project_create', { name: '视频导出验证' })).id;
        const partId = (
          await editor.execute('kap_part_create', {
            projectId,
            shape: 'rectangle',
            code: 'P01',
            name: '底片',
            width: 20,
            height: 20,
          })
        ).id;
        await editor.execute('kap_step_create', {
          projectId,
          name: '放置底片',
          partIds: [partId],
          duration: 3,
        });
        const fixture = {
          projectId,
          prompts: [] as any[],
          exports: [] as any[],
          controls: [] as string[],
          finish: undefined as ((value: any) => void) | undefined,
          respond(path?: string) {
            window.dispatchEvent(
              new CustomEvent('kap-host-save-result', {
                detail: { id: this.prompts.at(-1).requestId, path },
              }),
            );
          },
        };
        Object.assign(window, {
          async kapHostChooseSave(filename: string, requestId: string) {
            fixture.prompts.push({ filename, requestId, exportCount: fixture.exports.length });
          },
        });
        const original = editor.service.execute;
        Object.assign(editor.service, {
          async execute(name: string, args: any) {
            // Test only the UI-to-service boundary. Actual encoder, output bytes,
            // shared schema and native file handling have their own integration tests.
            if (name === 'kap_export_video') {
              fixture.exports.push(structuredClone(args));
              return new Promise((resolve) => {
                fixture.finish = resolve;
              });
            }
            if (name === 'kap_export_video_cancel' || name === 'kap_export_video_status') {
              fixture.controls.push(name);
              return { projectId, status: 'running', cancelled: 1 };
            }
            return original.call(editor.service, name, args);
          },
        });
        (window as any).videoUI = fixture;
      });
      const open = page.locator('.timeline [data-action="export-video"]');
      await open.click();
      assert.equal(await page.locator('#dialog-title').textContent(), '导出装配视频 MP4');
      assert.equal(await page.locator('#dialog-fields [name="fps"]').inputValue(), '30');
      assert.equal(await page.locator('#dialog-fields [name="endTime"]').inputValue(), '3');
      await page.locator('#dialog-cancel').click();
      assert.deepEqual(
        await page.evaluate(() => ({
          prompts: (window as any).videoUI.prompts,
          exports: (window as any).videoUI.exports,
        })),
        { prompts: [], exports: [] },
      );

      await open.click();
      await page.locator('#dialog-form button[type="submit"]').click();
      await page.waitForFunction(() => (window as any).videoUI.prompts.length === 1);
      assert.deepEqual(await page.evaluate(() => (window as any).videoUI.exports), []);
      assert.equal(
        (await page.evaluate(() => (window as any).videoUI.prompts[0])).filename,
        '视频导出验证-assembly.mp4',
      );
      await page.evaluate(() => (window as any).videoUI.respond());
      assert.deepEqual(
        await page.evaluate(() => (window as any).videoUI.exports),
        [],
        'native cancellation must not start the renderer',
      );

      await open.click();
      await page.locator('#dialog-fields [name="resolution"]').selectOption('1920x1080');
      assert.equal(await page.locator('#dialog-fields [name="width"]').inputValue(), '1920');
      await page.locator('#dialog-fields [name="resolution"]').selectOption('custom');
      await page.locator('#dialog-fields [name="width"]').fill('1024');
      await page.locator('#dialog-fields [name="height"]').fill('768');
      await page.locator('#dialog-fields [name="fps"]').selectOption('60');
      await page.locator('#dialog-fields [name="bitrateMbps"]').fill('18');
      await page.locator('#dialog-fields [name="cameraId"]').selectOption('current');
      await page.locator('#dialog-fields [name="startTime"]').fill('.5');
      await page.locator('#dialog-fields [name="endTime"]').fill('2.5');
      await page.locator('#dialog-form button[type="submit"]').click();
      await page.waitForFunction(() => (window as any).videoUI.prompts.length === 2);
      const chosen = 'D:\\isolated-test\\装配视频.mp4';
      await page.evaluate((path) => (window as any).videoUI.respond(path), chosen);
      await page.waitForFunction(() => (window as any).videoUI.exports.length === 1);
      const args = await page.evaluate(() => (window as any).videoUI.exports[0]);
      assert.deepEqual(
        { ...args, projectId: undefined, expectedRevision: undefined },
        {
          projectId: undefined,
          expectedRevision: undefined,
          poseMode: 'assembly',
          width: 1024,
          height: 768,
          fps: 60,
          bitrateMbps: 18,
          startTime: 0.5,
          endTime: 2.5,
          cameraId: 'current',
          outputPath: chosen,
          overwrite: true,
        },
      );
      const control = await page.evaluate(async () => {
        const editor = (window as any).kapEditor;
        const fixture = (window as any).videoUI;
        return Promise.race([
          Promise.all(
            ['kap_export_video_status', 'kap_export_video_cancel'].map((name) =>
              editor.execute(name, { projectId: fixture.projectId }, 'mcp'),
            ),
          ).then(() => 'handled'),
          new Promise((resolve) => setTimeout(() => resolve('blocked'), 1000)),
        ]);
      });
      assert.equal(control, 'handled', 'status/cancel cannot be queued behind the long-running export');
      await page.evaluate((path) => (window as any).videoUI.finish({ path }), chosen);
      await page.waitForFunction(
        (path) => document.querySelector('#toast')?.textContent === '装配视频已保存：' + path,
        chosen,
      );
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
