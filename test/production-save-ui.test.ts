import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { chromium, type Browser, type Route } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'production export UI chooses a ZIP destination before changing drafts or packing; cancellation and failure allow a deliberate retry',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'production-save-ui',
      '/__production_save_ui',
      '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div><script type="module" src="/src/main.ts"></script></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
      const errors: string[] = [];
      const writes: Route[] = [];
      const downloads: string[] = [];
      page.on('pageerror', (error) => {
        if (error.message === 'WebSocket closed without opened.' && error.stack?.includes('/@vite/client')) {
          return;
        }
        errors.push(error.message);
      });
      page.on('download', (download) => downloads.push(download.suggestedFilename()));
      let receiveWrite: ((route: Route) => void) | undefined;
      await page.route('**/__kap/**', async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path === '/__kap/bootstrap.js') {
          await route.fulfill({
            contentType: 'application/javascript',
            body: 'window.__KAP_HOST__={baseUrl:location.origin,token:"save-ui-test",instanceId:"save-ui-test",appName:"KaPluginEditor",appVersion:"test",protocolVersion:1,exportDir:"isolated-test",maxExportBytes:2147483648};',
          });
        } else if (path === '/__kap/files/export') {
          writes.push(route);
          const receive = receiveWrite;
          receiveWrite = undefined;
          if (receive) {
            receive(route);
          } else {
            await route.fulfill({
              status: 500,
              contentType: 'application/json',
              body: '{"error":{"code":"UNEXPECTED_WRITE","message":"没有确认保存位置"}}',
            });
          }
        } else {
          // This is an isolated native-host contract stub; it never accesses the
          // user's recovery directory and never supplies any MCP command.
          if (path === '/__kap/poll') {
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
        const projectId = (await editor.execute('kap_project_create', { name: '保存位置验证' })).id;
        const partId = (
          await editor.execute('kap_part_create', {
            projectId,
            shape: 'rectangle',
            code: 'P01',
            name: '接地底片',
            width: 20,
            height: 20,
            thickness: 2,
            position: [0, 1, 0],
            rotation: [-90, 0, 0],
          })
        ).id;
        await editor.execute('kap_step_create', {
          projectId,
          name: '放置底片',
          partIds: [partId],
          direction: [0, 1, 0],
          distance: 20,
        });
        await editor.execute('kap_manufacturing_set', {
          projectId,
          changes: { sheetWidth: 100, sheetHeight: 100, printDpi: 72, margin: 8, bleed: 1 },
        });
        await editor.execute('kap_physics_settings_set', { projectId, changes: { durationSec: 0.5 } });
        const fixture = {
          projectId,
          commands: [] as any[],
          prompts: [] as any[],
          installDialog() {
            Object.assign(window, {
              async kapHostChooseSave(filename: string, requestId: string) {
                fixture.prompts.push({ filename, requestId, commandCount: fixture.commands.length });
              },
            });
          },
          respond(detail: { path?: string; error?: string }) {
            const prompt = this.prompts.at(-1);
            window.dispatchEvent(
              new CustomEvent('kap-host-save-result', { detail: { id: prompt.requestId, ...detail } }),
            );
          },
          snapshot() {
            const form = document.querySelector<HTMLFormElement>('#properties form[data-form="production"]')!;
            return {
              project: JSON.stringify(editor.engine.getProject(this.projectId)),
              dirty: form.dataset.dirty,
              inputs: [...new FormData(form).entries()],
              commands: structuredClone(this.commands),
              progress: document.querySelectorAll('.physics-progress:not([hidden])').length,
            };
          },
        };
        // Observe the public service without bypassing its shared schema, domain,
        // preflight, physics, rendering, archive or write implementations.
        const originalExecute = editor.service.execute;
        Object.assign(editor.service, {
          async execute(name: string, args: any) {
            fixture.commands.push({ name, args: structuredClone(args) });
            return originalExecute.call(editor.service, name, args);
          },
        });
        fixture.installDialog();
        (window as any).saveFixture = fixture;
      });
      await page.locator('[data-right="production"]').click();
      await page.locator('form[data-form="production"] input[name="sheetWidth"]').fill('105');
      const initial = await page.evaluate(() => (window as any).saveFixture.snapshot());
      assert.equal(initial.dirty, 'true');
      assert.deepEqual(initial.commands, []);
      assert.equal(JSON.parse(initial.project).layout, undefined);

      // Two clicks while the OS dialog is pending must still ask exactly once.
      await page
        .locator('.document-bar [data-action="production-export"]')
        .evaluate((button: HTMLElement) => {
          button.click();
          button.click();
        });
      await page.waitForFunction(() => (window as any).saveFixture.prompts.length === 1);
      const prompt = await page.evaluate(() => (window as any).saveFixture.prompts[0]);
      assert.equal(prompt.filename, '保存位置验证-production.zip');
      assert.equal(prompt.commandCount, 0);
      assert.deepEqual(await page.evaluate(() => (window as any).saveFixture.snapshot()), initial);
      assert.equal(writes.length, 0);
      await page.evaluate(() => (window as any).saveFixture.respond({}));
      assert.deepEqual(
        await page.evaluate(() => (window as any).saveFixture.snapshot()),
        initial,
        'cancel leaves the project revision, layout and unapplied property inputs intact',
      );

      await page.evaluate(() => {
        delete window.kapHostChooseSave;
      });
      await page.locator('.document-bar [data-action="production-export"]').click();
      await page.waitForFunction(() =>
        document.querySelector('#toast')?.textContent?.includes('保存路径对话框不可用'),
      );
      assert.deepEqual(await page.evaluate(() => (window as any).saveFixture.snapshot()), initial);
      assert.equal(writes.length, 0, 'missing native dialog must not silently write to a default folder');
      await page.evaluate(() => (window as any).saveFixture.installDialog());
      await page.locator('.document-bar [data-action="production-export"]').click();
      await page.waitForFunction(() => (window as any).saveFixture.prompts.length === 2);
      await page.evaluate(() => (window as any).saveFixture.respond({ error: '测试选择失败' }));
      await page.waitForFunction(() => document.querySelector('#toast')?.textContent === '测试选择失败');
      assert.deepEqual(await page.evaluate(() => (window as any).saveFixture.snapshot()), initial);

      const firstWrite = new Promise<Route>((resolve) => {
        receiveWrite = resolve;
      });
      await page.locator('.document-bar [data-action="production-export"]').click();
      await page.waitForFunction(() => (window as any).saveFixture.prompts.length === 3);
      assert.equal((await page.evaluate(() => (window as any).saveFixture.prompts.at(-1))).commandCount, 0);
      const chosen = 'D:\\isolated-output\\选定位置\\底片-production.zip';
      await page.evaluate((path) => (window as any).saveFixture.respond({ path }), chosen);
      const firstRoute = await firstWrite;
      const firstURL = new URL(firstRoute.request().url());
      assert.equal(firstURL.searchParams.get('outputPath'), chosen);
      assert.equal(firstURL.searchParams.get('overwrite'), 'true');
      assert.equal(firstRoute.request().method(), 'POST');
      assert.equal(firstRoute.request().headers().authorization, 'Bearer save-ui-test');
      const bytes = firstRoute.request().postDataBuffer();
      assert.ok(bytes);
      const zip = await JSZip.loadAsync(bytes);
      const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'));
      assert.equal(manifest.format, 'kaplugin-production');
      assert.equal(manifest.partCount, 1);
      assert.equal(
        manifest.settings.sheetWidth,
        105,
        'the draft is applied only after the chosen destination is accepted',
      );
      for (const file of [
        'project.kaproj',
        'print-front.pdf',
        'print-back.pdf',
        'physics-report.json',
        'sheets/001/CUT.svg',
        'tutorial/assembly.pdf',
      ]) {
        assert.ok(zip.file(file), file);
      }
      assert.equal(JSON.parse(await zip.file('physics-report.json')!.async('string')).status, 'passed');
      const commands = await page.evaluate(() => (window as any).saveFixture.commands);
      assert.deepEqual(
        commands.map((command: any) => command.name),
        ['kap_batch', 'kap_layout_pack', 'kap_export_production'],
      );
      assert.equal(commands[0].args.commands[0].name, 'kap_stock_update');
      assert.equal(commands[0].args.commands[0].args.stockId, null);
      assert.equal(commands[0].args.commands[0].args.changes.manufacturing.sheetWidth, 105);
      assert.equal(commands.at(-1).args.outputPath, chosen);
      assert.equal(commands.at(-1).args.overwrite, true);
      await firstRoute.fulfill({
        status: 507,
        contentType: 'application/json',
        body: '{"error":{"code":"WRITE_FAILED","message":"测试写入失败"}}',
      });
      await page.waitForFunction(() => document.querySelector('#toast')?.textContent === '测试写入失败');
      assert.equal(writes.length, 1, 'a failed native write is not automatically replayed');

      const secondWrite = new Promise<Route>((resolve) => {
        receiveWrite = resolve;
      });
      await page.locator('#properties [data-action="production-export"]').click();
      await page.waitForFunction(() => (window as any).saveFixture.prompts.length === 4);
      const retryPath = 'D:\\isolated-output\\用户重新选择-production.zip';
      await page.evaluate((path) => (window as any).saveFixture.respond({ path }), retryPath);
      const secondRoute = await secondWrite;
      assert.equal(new URL(secondRoute.request().url()).searchParams.get('outputPath'), retryPath);
      await secondRoute.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ path: retryPath, bytes: secondRoute.request().postDataBuffer()!.length }),
      });
      await page.waitForFunction(
        (path) =>
          document.querySelector('#toast')?.textContent ===
          '生产包已保存：' + path + ' · 未生成 CDR，请在扩展中心启用',
        retryPath,
      );
      assert.equal(writes.length, 2);
      assert.deepEqual(downloads, []);
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);

test(
  'native blob output rejects advertised size overflow before sending and reports connection loss without replaying',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'output-transport-errors',
      '/__output_transport_errors',
      '<!doctype html><html><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      let requests = 0;
      await page.route('**/__kap/bootstrap.js', (route) =>
        route.fulfill({
          contentType: 'application/javascript',
          body: 'window.__KAP_HOST__={baseUrl:location.origin,token:"output-test",instanceId:"output-test",appName:"KaPluginEditor",appVersion:"test",protocolVersion:1,exportDir:"isolated-test",maxExportBytes:8};',
        }),
      );
      await page.route('**/__kap/files/export?**', async (route) => {
        requests++;
        await route.abort('connectionclosed');
      });
      await page.goto(server.url + '?host=1');
      const oversized = await page.evaluate(async () => {
        const modulePath = '/src/bridge/desktop.ts';
        const bridge = await import(modulePath);
        await bridge.initializeHost();
        try {
          await bridge.writeOutput(new Blob(['123456789']), 'too-large.zip', {
            outputPath: 'D:\\isolated-test\\too-large.zip',
          });
          return null;
        } catch (error: any) {
          return { code: error.code, message: error.message, details: error.details };
        }
      });
      assert.equal(oversized?.code, 'FILE_TOO_LARGE');
      assert.deepEqual(oversized?.details, { bytes: 9, maxExportBytes: 8 });
      assert.match(oversized!.message, /超过.*写出上限/);
      assert.equal(requests, 0);
      const disconnected = await page.evaluate(async () => {
        const modulePath = '/src/bridge/desktop.ts';
        const bridge = await import(modulePath);
        try {
          await bridge.writeOutput(new Blob(['12345678']), 'connection.zip', {
            outputPath: 'D:\\isolated-test\\connection.zip',
            overwrite: true,
          });
          return null;
        } catch (error: any) {
          return { code: error.code, message: error.message };
        }
      });
      assert.equal(disconnected?.code, 'HOST_CONNECTION_LOST');
      assert.match(disconnected!.message, /本地文件服务连接中断/);
      assert.match(disconnected!.message, /尚未确认操作是否完成/);
      assert.equal(requests, 1, 'lost native write acknowledgement must never trigger an automatic replay');
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
