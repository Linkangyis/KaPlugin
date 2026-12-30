import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'single-sheet export selects a material board and format, preserves cancellation, and applies drafts before exporting',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'sheet-export-ui',
      '/__sheet_export_ui',
      '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div><script type="module" src="/src/main.ts"></script></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage({ viewport: { width: 1520, height: 1040 } });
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
            body: 'window.__KAP_HOST__={baseUrl:location.origin,token:"sheet-ui-test",instanceId:"sheet-ui-test",appName:"KaPluginEditor",appVersion:"test",protocolVersion:1,exportDir:"isolated-test",maxExportBytes:2147483648};',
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
      const stockId = await page.evaluate(async () => {
        const editor = (window as any).kapEditor;
        const projectId = (await editor.execute('kap_project_create', { name: '单板保存验证' })).id;
        await editor.execute('kap_manufacturing_set', {
          projectId,
          changes: { sheetWidth: 100, sheetHeight: 90, margin: 8, bleed: 1 },
        });
        await editor.execute('kap_part_create', {
          projectId,
          name: '纸板底片',
          code: 'P01',
          width: 20,
          height: 20,
        });
        const stockId = (
          await editor.execute('kap_stock_create', {
            projectId,
            name: '木制板材',
            manufacturing: {
              sheetWidth: 160,
              sheetHeight: 120,
              materialThickness: 3,
              process: 'laser',
              kerf: 0.1,
            },
          })
        ).id;
        const wood = (
          await editor.execute('kap_part_create', {
            projectId,
            name: '木底片',
            code: 'P02',
            width: 20,
            height: 20,
          })
        ).id;
        await editor.execute('kap_stock_assign', { projectId, stockId, partIds: [wood] });
        await editor.execute('kap_layout_pack', { projectId });
        const fixture = {
          projectId,
          stockId,
          prompts: [] as any[],
          commands: [] as any[],
          exports: [] as any[],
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
            fixture.prompts.push({ filename, requestId, commandCount: fixture.commands.length });
          },
        });
        const original = editor.service.execute;
        Object.assign(editor.service, {
          async execute(name: string, args: any) {
            fixture.commands.push({ name, args: structuredClone(args) });
            if (name === 'kap_export_sheet') {
              fixture.exports.push({
                args: structuredClone(args),
                project: structuredClone(editor.engine.getProject(projectId)),
              });
              return { path: args.outputPath };
            }
            return original.call(editor.service, name, args);
          },
        });
        (window as any).sheetUI = fixture;
        return stockId;
      });
      await page.locator('[data-right="production"]').click();
      await page.locator('#stock-inspect').selectOption(stockId);
      await page.locator('[data-form="production"] [name="sheetWidth"]').fill('170');
      const before = await page.evaluate(() =>
        JSON.stringify((window as any).kapEditor.engine.getProject((window as any).sheetUI.projectId)),
      );
      const open = page.locator('#properties [data-action="export-sheet"]');
      await open.click();
      assert.equal(await page.locator('#dialog-title').textContent(), '导出单板刀线');
      const labels = await page.locator('#dialog-fields [name="sheet"] option').allTextContents();
      assert.ok(labels.some((label) => label.includes('default') && label.includes('100 × 90')));
      assert.ok(labels.some((label) => label.includes(stockId) && label.includes('160 × 120')));
      assert.deepEqual(
        await page
          .locator('#dialog-fields [name="format"] option')
          .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value)),
        // This fixture has no native extensions. CDR is covered by test-ext-native.
        ['svg', 'dxf', 'ai'],
      );
      assert.equal(await page.locator('#dialog-fields [name="format"]').inputValue(), 'svg');
      await page.locator('#dialog-cancel').click();
      assert.deepEqual(await page.evaluate(() => (window as any).sheetUI.prompts), []);
      await open.click();
      await page.locator('#dialog-fields [name="sheet"]').selectOption('1');
      await page.locator('#dialog-form button[type="submit"]').click();
      await page.waitForFunction(() => (window as any).sheetUI.prompts.length === 1);
      assert.equal(
        await page.evaluate(() => (window as any).sheetUI.prompts[0].filename),
        '单板保存验证-sheet-2.svg',
      );
      await page.evaluate(() => (window as any).sheetUI.respond());
      assert.equal(
        await page.evaluate(() =>
          JSON.stringify((window as any).kapEditor.engine.getProject((window as any).sheetUI.projectId)),
        ),
        before,
      );
      assert.deepEqual(
        await page.evaluate(() => (window as any).sheetUI.commands),
        [],
        'cancelling the native picker must not apply drafts or export',
      );
      assert.equal(await page.locator('[data-form="production"] [name="sheetWidth"]').inputValue(), '170');
      await open.click();
      await page.locator('#dialog-fields [name="sheet"]').selectOption('1');
      await page.locator('#dialog-form button[type="submit"]').click();
      await page.waitForFunction(() => (window as any).sheetUI.prompts.length === 2);
      const chosen = 'D:\\isolated-output\\木板切割.svg';
      await page.evaluate((path) => (window as any).sheetUI.respond(path), chosen);
      await page.waitForFunction(() => (window as any).sheetUI.exports.length === 1);
      const result = await page.evaluate(() => (window as any).sheetUI.exports[0]);
      assert.equal(result.args.format, 'svg');
      assert.equal(result.args.sheet, 1);
      assert.equal(result.args.outputPath, chosen);
      assert.equal(result.args.overwrite, true);
      assert.equal(result.args.expectedRevision, result.project.revision);
      assert.equal(result.project.stocks[0].manufacturing.sheetWidth, 170);
      assert.deepEqual(result.project.layout.sheetStockIds, [null, stockId]);
      assert.equal(result.project.layout.sourceRevision, result.project.revision);
      assert.deepEqual(
        await page.evaluate(() => (window as any).sheetUI.commands.map((command: any) => command.name)),
        ['kap_batch', 'kap_layout_set', 'kap_export_sheet'],
      );
      await page.waitForFunction(
        (path) => document.querySelector('#toast')?.textContent === '单板刀线已保存：' + path,
        chosen,
      );
      await page.locator('[data-kap-menu="export"]').click();
      assert.equal(
        await page.locator('.kap-menu-panel:not([hidden]) [data-action="export-sheet"]').count(),
        1,
      );
      await page.locator('.kap-menu-panel:not([hidden]) [data-action="export-sheet"]').click();
      await page.locator('#dialog-fields [name="format"]').selectOption('ai');
      await page.locator('#dialog-form button[type="submit"]').click();
      await page.waitForFunction(() => (window as any).sheetUI.prompts.length === 3);
      assert.match(await page.evaluate(() => (window as any).sheetUI.prompts[2].filename), /\.ai$/);
      await page.evaluate(() => (window as any).sheetUI.respond());
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
