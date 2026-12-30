import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'production UI creates independent stocks, assigns modules, honors locks and preserves sheet stock identity',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'multi-stock-ui',
      '/__multi_stock_ui',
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
      await page.goto(server.url);
      await page.waitForFunction(() => (window as any).kapEditor?.state.projects.length === 1);
      const ids = await page.evaluate(async () => {
        const e = (window as any).kapEditor;
        const projectId = e.state.activeProjectId;
        const paper = await e.execute('kap_part_create', {
          projectId,
          name: '卡纸屋顶',
          width: 80,
          height: 60,
          position: [0, 100, 0],
        });
        const module = await e.execute('kap_module_create', { projectId, name: '木制底座' });
        const wood = await e.execute('kap_part_create', {
          projectId,
          name: '木底板',
          width: 110,
          height: 80,
          moduleId: module.id,
        });
        const wall = await e.execute('kap_part_create', {
          projectId,
          name: '木撑条',
          width: 80,
          height: 30,
          moduleId: module.id,
          position: [0, 30, 20],
        });
        await e.execute('kap_selection_set', { projectId, partIds: [wood.id] });
        return { projectId, paper: paper.id, module: module.id, wood: wood.id, wall: wall.id };
      });
      await page.locator('[data-kap-menu="production"]').click();
      await page.locator('[data-action="stock-manage"]').click();
      assert.match((await page.locator('#stock-inspect').textContent()) || '', /默认.*2 mm/);
      await page.locator('#properties [data-action="stock-create"]').click();
      await page.locator('#dialog-fields [name="name"]').fill('3 mm 椴木');
      await page.locator('#dialog-fields [name="materialThickness"]').fill('3');
      await page.locator('#dialog-fields [name="process"]').selectOption('laser');
      await page.locator('#dialog-fields [name="sheetWidth"]').fill('400');
      await page.locator('#dialog-fields [name="sheetHeight"]').fill('300');
      await page.locator('#dialog-form button[type="submit"]').click();
      await page.waitForFunction(() => (window as any).kapEditor.state.projects[0].stocks?.length === 1);
      const stockId = await page.evaluate(() => (window as any).kapEditor.state.projects[0].stocks[0].id);
      assert.equal(await page.locator('#stock-inspect').inputValue(), stockId);
      assert.match((await page.locator('.stock-summary').textContent()) || '', new RegExp(stockId));
      await page.locator('#properties [data-action="stock-copy"]').click();
      assert.equal(await page.locator('#dialog-fields [name="name"]').inputValue(), '3 mm 椴木 副本');
      assert.equal(await page.locator('#dialog-fields [name="materialThickness"]').inputValue(), '3');
      await page.locator('#dialog-form button[type="submit"]').click();
      await page.waitForFunction(() => (window as any).kapEditor.state.projects[0].stocks.length === 2);
      const copyId = await page.locator('#stock-inspect').inputValue();
      assert.notEqual(copyId, stockId);
      await page.locator('#properties [data-action="stock-delete"]').click();
      assert.equal(await page.locator('#dialog-fields [name="replacementStockId"]').count(), 0);
      await page.locator('#dialog-form button[type="submit"]').click();
      await page.waitForFunction(() => (window as any).kapEditor.state.projects[0].stocks.length === 1);
      assert.equal(
        await page.locator('[data-form="production"] [name="materialThickness"]').inputValue(),
        '2',
      );
      await page.locator('#stock-inspect').selectOption(stockId);
      assert.equal(
        await page.locator('[data-form="production"] [name="materialThickness"]').inputValue(),
        '3',
      );
      await page.locator('#stock-module-target').selectOption(ids.module);
      await page.locator('#properties [data-action="stock-assign-module"]').click();
      await page.waitForFunction(
        ({ wood, stockId }) =>
          (window as any).kapEditor.state.projects[0].parts.find((p: any) => p.id === wood).stockId ===
          stockId,
        { wood: ids.wood, stockId },
      );
      assert.deepEqual(
        await page.evaluate(() => {
          const p = (window as any).kapEditor.state.projects[0];
          return p.parts.map((part: any) => [part.stockId ?? null, part.thickness]);
        }),
        [
          [null, 2],
          [stockId, 3],
          [stockId, 3],
        ],
      );
      assert.match(
        (await page.locator(`[data-part="${ids.wood}"] .stock-part-note`).textContent()) || '',
        /椴木.*3 mm/,
      );

      // A stock edit and every bound thickness change form one undoable domain operation.
      await page.locator('[data-form="production"] [name="materialThickness"]').fill('3.2');
      await page.locator('[data-form="production"] button[type="submit"]').click();
      await page.waitForFunction(
        () => (window as any).kapEditor.state.projects[0].parts[1].thickness === 3.2,
      );
      await page.locator('.document-bar [data-action="undo"]').click();
      await page.waitForFunction(() => (window as any).kapEditor.state.projects[0].parts[1].thickness === 3);
      await page.evaluate(async (ids) => {
        const e = (window as any).kapEditor;
        await e.execute('kap_part_update', {
          projectId: ids.projectId,
          partId: ids.wall,
          changes: { locked: true },
        });
      }, ids);
      await page.locator('[data-form="production"] [name="sheetWidth"]').fill('450');
      await page.locator('[data-form="production"] button[type="submit"]').click();
      await page.waitForFunction(() => document.querySelector('#toast')?.textContent?.includes('已锁定'));
      assert.equal(
        await page.evaluate(
          () => (window as any).kapEditor.state.projects[0].stocks[0].manufacturing.sheetWidth,
        ),
        400,
      );
      await page.evaluate(async (ids) => {
        const e = (window as any).kapEditor;
        await e.execute('kap_part_update', {
          projectId: ids.projectId,
          partId: ids.wall,
          changes: { locked: false },
        });
      }, ids);

      // Selection adopts the stock default thickness, but explicit user input wins on apply.
      await page.locator('[data-right="part"]').click();
      await page.locator('[data-form="part"] [name="stockId"]').selectOption('');
      assert.equal(await page.locator('[data-form="part"] [name="thickness"]').inputValue(), '2');
      await page.locator('[data-form="part"] [name="stockId"]').selectOption(stockId);
      await page.locator('[data-form="part"] [name="thickness"]').fill('2.8');
      await page.locator('[data-form="part"] button[type="submit"]').click();
      await page.waitForFunction(
        () => (window as any).kapEditor.state.projects[0].parts[1].thickness === 2.8,
      );
      await page.locator('[data-form="part"] [name="thickness"]').fill('3');
      await page.locator('[data-form="part"] button[type="submit"]').click();
      await page.waitForFunction(() => (window as any).kapEditor.state.projects[0].parts[1].thickness === 3);
      await page.locator('[data-right="module"]').click();
      assert.equal(await page.locator('[data-form="module-stock"]').getAttribute('data-id'), ids.module);
      await page.locator('[data-form="module-stock"] [name="stockId"]').selectOption(stockId);
      await page.locator('[data-form="module-stock"] button[type="submit"]').click();

      await page.locator('[data-right="production"]').click();
      await page.locator('#properties [data-action="pack"]').click();
      await page.waitForFunction(() => document.querySelectorAll('.layout-preview figure').length === 2);
      const captions = await page.locator('.layout-preview figcaption').allTextContents();
      assert.ok(captions.some((text) => text.includes('default') && text.includes('2 mm')));
      assert.ok(
        captions.some(
          (text) => text.includes(stockId) && text.includes('3 mm') && text.includes('400 × 300'),
        ),
      );
      const sheetStockIds = await page.evaluate(
        () => (window as any).kapEditor.state.projects[0].layout.sheetStockIds,
      );
      assert.deepEqual(sheetStockIds, [null, stockId]);
      await page.locator('#output-close').click();
      await page.locator('#properties [data-action="layout-edit"]').click();
      assert.equal(await page.locator('#dialog-fields [name="sheet"] option').count(), 1);
      assert.match((await page.locator('#dialog-fields [name="sheet"]').textContent()) || '', /椴木/);
      await page.locator('#dialog-fields [name="partId"]').selectOption(ids.paper);
      assert.equal(await page.locator('#dialog-fields [name="sheet"] option').count(), 1);
      assert.match((await page.locator('#dialog-fields [name="sheet"]').textContent()) || '', /默认/);
      await page.locator('#dialog-form button[type="submit"]').click();
      await page.waitForFunction(() => document.querySelector('#output-dialog')?.hasAttribute('open'));
      assert.deepEqual(
        await page.evaluate(() => (window as any).kapEditor.state.projects[0].layout.sheetStockIds),
        sheetStockIds,
      );
      await page.locator('#output-close').click();

      // Deleting a referenced stock must never silently move the pieces.
      await page.locator('#properties [data-action="stock-delete"]').click();
      assert.equal(
        await page.locator('#dialog-fields [name="replacementStockId"]').inputValue(),
        '__choose__',
      );
      await page.locator('#dialog-form button[type="submit"]').click();
      await page.waitForFunction(() =>
        document.querySelector('#toast')?.textContent?.includes('未选择替换板材'),
      );
      assert.equal(await page.evaluate(() => (window as any).kapEditor.state.projects[0].stocks.length), 1);
      await page.locator('#properties [data-action="stock-delete"]').click();
      await page.locator('#dialog-fields [name="replacementStockId"]').selectOption('');
      await page.locator('#dialog-form button[type="submit"]').click();
      await page.waitForFunction(() => (window as any).kapEditor.state.projects[0].stocks.length === 0);
      assert.deepEqual(
        await page.evaluate(() =>
          (window as any).kapEditor.state.projects[0].parts.map((part: any) => [
            part.stockId ?? null,
            part.thickness,
          ]),
        ),
        [
          [null, 2],
          [null, 2],
          [null, 2],
        ],
      );
      await page.locator('.document-bar [data-action="undo"]').click();
      await page.waitForFunction(() => (window as any).kapEditor.state.projects[0].stocks.length === 1);
      assert.deepEqual(
        await page.evaluate(() => (window as any).kapEditor.state.projects[0].layout.sheetStockIds),
        sheetStockIds,
      );
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
