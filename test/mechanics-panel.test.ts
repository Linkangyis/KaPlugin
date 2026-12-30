import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test('机构参数UI使用同一领域命令：只读实时刀模/真实3D预览、可拖弹窗、一次写入与关闭释放', {}, async () => {
  const server = await startBrowserTestServer(
    'mechanics-panel',
    '/__mechanics_panel',
    `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#282828;color:#ddd"><div class="menu-bar" style="height:28px">编辑器测试</div><aside id="panel" style="width:360px;padding:10px"></aside><button id="outside" style="position:absolute;right:20px;top:45px">背景按钮</button><script type="module">
    import {EditorEngine} from '/src/core/engine.ts';
    import {mountMechanicsPanel} from '/src/editor/mechanics-panel.ts';
    import {makePartGeometry} from '/src/render/geometry.ts';
    const engine=new EditorEngine(); const created=await engine.execute('kap_project_create',{name:'机构UI验证'});
    const projectId=created.id; await engine.execute('kap_stock_create',{projectId,name:'3 mm 木板',manufacturing:{materialThickness:3,process:'laser',kerf:.12}});
    const calls=[]; let disposeCount=0,rafCount=0,dialogChanges=[]; const probe=makePartGeometry({outline:[[0,0],[1,0],[0,1]],holes:[],thickness:1});
    const geometryPrototype=Object.getPrototypeOf(Object.getPrototypeOf(probe)),originalDispose=geometryPrototype.dispose,raf=window.requestAnimationFrame;probe.dispose();
    geometryPrototype.dispose=function(){disposeCount++; return originalDispose.call(this);};
    window.requestAnimationFrame=function(callback){rafCount++;return raf.call(window,callback);};
    const execute=async(name,args)=>{calls.push({name,args});return engine.execute(name,args);};
    const controller=mountMechanicsPanel(document.querySelector('#panel'),{getProject:()=>engine.getProject(projectId),getSelection:()=>[],execute,onDialogStateChange:open=>dialogChanges.push(open)});
    engine.subscribe(()=>controller.refresh(),{transient:false});
    window.mechanicsUI={engine,controller,calls,projectId,get disposal(){return disposeCount},get rafCount(){return rafCount},dialogChanges};
  </script></body></html>`,
  );
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({
      channel: 'msedge',
      headless: true,
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    const page = await browser.newPage({ viewport: { width: 1200, height: 960 } });
    const errors: string[] = [];
    page.on('pageerror', (error) => {
      if (error.message !== 'WebSocket closed without opened.') {
        errors.push(error.message);
      }
    });
    await page.goto(server.url);
    try {
      await page.waitForFunction(() => !!(window as any).mechanicsUI, undefined, {});
    } catch (error) {
      throw new Error(`UI fixture failed: ${errors.join('; ')}; ${await page.locator('body').innerText()}`, {
        cause: error,
      });
    }
    await page.locator('[data-mc-action=new-gear]').click();
    await page.waitForFunction(() =>
      document.querySelector('.mechanics-dialog .mc-status')?.textContent?.includes('几何预览已更新'),
    );
    const initial = await page.evaluate(() => {
      const ui = (window as any).mechanicsUI;
      const p = ui.engine.getProject(ui.projectId);
      return {
        revision: p.revision,
        parts: p.parts.length,
        previews: ui.calls.filter((c: any) => c.name === 'kap_gear_preview').length,
        raf: ui.rafCount,
      };
    });
    assert.equal(initial.parts, 0);
    assert.equal(initial.revision, 1);
    assert.equal(await page.locator('.mechanics-dialog .mc-cut-preview path').count(), 1);
    assert.equal(
      await page.locator('.mechanics-dialog .mc-3d-preview canvas').count(),
      1,
      'a real WebGL preview must be produced',
    );
    await page.evaluate(() => {
      const field = document.querySelector<HTMLInputElement>('.mechanics-dialog [name=teeth]')!;
      for (const value of ['21', '22', '23', '24']) {
        field.value = value;
        field.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await page.waitForTimeout(350);
    await page.waitForFunction(() =>
      document.querySelector('.mechanics-dialog .mc-status')?.textContent?.includes('几何预览已更新'),
    );
    const preview = await page.evaluate(() => {
      const ui = (window as any).mechanicsUI;
      const p = ui.engine.getProject(ui.projectId);
      return {
        revision: p.revision,
        parts: p.parts.length,
        previews: ui.calls.filter((c: any) => c.name === 'kap_gear_preview').length,
      };
    });
    assert.equal(
      preview.previews,
      initial.previews + 1,
      'rapid edits must coalesce into the latest read-only preview',
    );
    assert.equal(preview.revision, 1);
    assert.equal(preview.parts, 0);
    const rect = await page.locator('.mechanics-dialog').boundingBox();
    assert.ok(rect);
    await page.mouse.move(rect.x + 140, rect.y + 20);
    await page.mouse.down();
    await page.mouse.move(rect.x + 240, rect.y + 90, { steps: 5 });
    await page.mouse.up();
    const moved = await page.locator('.mechanics-dialog').boundingBox();
    assert.ok(moved);
    assert.ok(moved.x > rect.x + 50);
    assert.ok(moved.y > rect.y + 30);
    const background = await page.evaluate(() => {
      const d = document.querySelector('dialog')!;
      const s = getComputedStyle(d, '::backdrop');
      return { modal: d.matches(':modal'), backdrop: s.backgroundColor, filter: s.backdropFilter };
    });
    assert.equal(background.modal, false);
    assert.equal(background.backdrop, 'rgba(0, 0, 0, 0)');
    assert.equal(background.filter, 'none');
    // Explicitly select the physical stock, so live thickness changes come from the shared handler.
    const stockId = await page.evaluate(
      () => (window as any).mechanicsUI.engine.getProject((window as any).mechanicsUI.projectId).stocks[0].id,
    );
    await page.locator('.mechanics-dialog [name=stockId]').selectOption(stockId);
    await page.waitForTimeout(220);
    await page.waitForFunction(
      () => document.querySelector<HTMLButtonElement>('.mechanics-dialog [type=submit]')?.disabled === false,
    );
    await page.locator('.mechanics-dialog [type=submit]').click();
    await page.waitForFunction(() => !document.querySelector('.mechanics-dialog'));
    const created = await page.evaluate(() => {
      const ui = (window as any).mechanicsUI;
      const p = ui.engine.getProject(ui.projectId);
      return {
        revision: p.revision,
        parts: p.parts.length,
        thickness: p.parts[0].thickness,
        teeth: p.mechanics.gears[0].parameters.teeth,
        writes: ui.calls.filter((c: any) => c.name === 'kap_gear_create').length,
        disposal: ui.disposal,
        dialogChanges: ui.dialogChanges,
      };
    });
    assert.equal(created.revision, 2);
    assert.equal(created.parts, 1);
    assert.equal(created.teeth, 24);
    assert.equal(created.thickness, 3);
    assert.equal(created.writes, 1);
    assert.ok(created.disposal >= 1);
    assert.deepEqual(created.dialogChanges, [true, false]);
    assert.equal(
      await page.locator('[data-mc-action=check-gear]').count(),
      0,
      'design panel must not expose a separate gear check button',
    );
    // Opening/closing a preview does not create history, and idle preview does not run a frame loop.
    await page.locator('[data-mc-action=edit-gear]').click();
    await page.waitForFunction(() =>
      document.querySelector('.mechanics-dialog .mc-status')?.textContent?.includes('几何预览已更新'),
    );
    const rafBefore = await page.evaluate(() => (window as any).mechanicsUI.rafCount);
    await page.waitForTimeout(200);
    const rafAfter = await page.evaluate(() => (window as any).mechanicsUI.rafCount);
    assert.equal(rafAfter, rafBefore);
    await page.evaluate(() => {
      const ui = (window as any).mechanicsUI;
      if (!ui.controller.hasOpenDialog()) {
        throw new Error('close guard cannot detect preview');
      }
      ui.controller.cancelPendingDialog();
    });
    assert.equal(await page.locator('.mechanics-dialog').count(), 0);
    const unchanged = await page.evaluate(() => {
      const ui = (window as any).mechanicsUI;
      return {
        revision: ui.engine.getProject(ui.projectId).revision,
        disposal: ui.disposal,
        open: ui.controller.hasOpenDialog(),
      };
    });
    assert.equal(unchanged.revision, 2);
    assert.equal(unchanged.open, false);
    assert.ok(unchanged.disposal > created.disposal);
    // Full-board template uses normalized stock-sensitive defaults and supports signed initial position.
    await page.locator('[data-mc-action=new-board]').click();
    await page.waitForFunction(() =>
      document.querySelector('.mechanics-dialog .mc-status')?.textContent?.includes('几何预览已更新'),
    );
    const cutTypes = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.mc-cut-preview [data-cut-count]')].map((f) =>
        Number(f.dataset.cutCount),
      ),
    );
    assert.ok(cutTypes.length >= 2, 'shaft discs and both collars must appear as distinct cut types');
    assert.equal(
      cutTypes.reduce((a, b) => a + b, 0),
      12,
      'all ten default shaft layers and two collars are represented',
    );
    await page.locator('.mechanics-dialog [name=recipeType]').selectOption('slider-guide');
    await page.waitForTimeout(240);
    await page.waitForFunction(
      () =>
        !!document.querySelector('.mechanics-dialog [name=initialPositionMm]') &&
        document.querySelector('.mechanics-dialog .mc-status')?.textContent?.includes('几何预览已更新'),
    );
    await page.locator('.mechanics-dialog [name=initialPositionMm]').fill('-5');
    await page.waitForTimeout(220);
    await page.waitForFunction(
      () => document.querySelector<HTMLButtonElement>('.mechanics-dialog [type=submit]')?.disabled === false,
    );
    await page.locator('.mechanics-dialog [type=submit]').click();
    try {
      await page.waitForFunction(() => !document.querySelector('.mechanics-dialog'), undefined, {});
    } catch (error) {
      throw new Error(
        JSON.stringify(
          await page.evaluate(() => ({
            status: document.querySelector('.mechanics-dialog .mc-status')?.textContent,
            invalid: [...document.querySelectorAll<HTMLInputElement>('.mechanics-dialog input:invalid')].map(
              (i) => ({ name: i.name, value: i.value, validation: i.validationMessage }),
            ),
            lastCall: (window as any).mechanicsUI.calls.at(-1),
          })),
        ),
        { cause: error },
      );
    }
    const board = await page.evaluate(() => {
      const ui = (window as any).mechanicsUI;
      const p = ui.engine.getProject(ui.projectId);
      return {
        parts: p.parts.length,
        modules: p.mechanics.generatedModules.length,
        recipe: p.mechanics.generatedModules[0].recipe,
        bodies: p.mechanics.bodies.length,
      };
    });
    assert.equal(board.parts, 9);
    assert.equal(board.modules, 1);
    assert.equal(board.recipe.initialPositionMm, -5);
    assert.equal(board.bodies, 0);
    assert.equal(
      await page.locator('[data-mc-action=check-board]').count(),
      0,
      'design panel must not expose a separate board-module check button',
    );
    await page.evaluate(() => (window as any).mechanicsUI.controller.dispose());
    assert.equal(await page.locator('#panel > *').count(), 0);
    assert.equal(await page.locator('.mechanics-dialog').count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await server.close();
  }
});
