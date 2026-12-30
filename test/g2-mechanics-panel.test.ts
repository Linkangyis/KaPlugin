import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, type Browser } from 'playwright';
import fs from 'node:fs/promises';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'G2 workbench previews actual cut geometry without old schema writes; stock, rapid draft edits, dragging, atomic update and detach share real Engine',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'g2-panel',
      '/g2-panel',
      `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#282828;color:#ddd"><div class="menu-bar" style="height:28px">G2真实UI</div><aside id="panel" style="width:350px;padding:10px"></aside><script type="module">
    import {EditorEngine} from '/src/core/engine.ts'; import {mountG2MechanicsPanel,renderG2MechanicsPanel,buildG2WorkbenchCommand} from '/src/editor/g2-mechanics-panel.ts';
    import {makePartGeometry} from '/src/render/geometry.ts';
    const engine=new EditorEngine(),created=await engine.execute('kap_project_create',{name:'G2工作台'}),projectId=created.id;
    const stock=await engine.execute('kap_stock_create',{projectId,name:'3 mm 木板',manufacturing:{materialThickness:3,minBridge:1,minFeature:.2}});
    const calls=[],dialogChanges=[];let disposal=0,rafCount=0;const probe=makePartGeometry({outline:[[0,0],[1,0],[0,1]],holes:[],thickness:1});
    const proto=Object.getPrototypeOf(Object.getPrototypeOf(probe)),dispose=proto.dispose,raf=requestAnimationFrame;probe.dispose();proto.dispose=function(){disposal++;return dispose.call(this)};window.requestAnimationFrame=function(cb){rafCount++;return raf.call(window,cb)};
    const controller=mountG2MechanicsPanel(document.querySelector('#panel'),{getProject:()=>engine.getProject(projectId),getSelection:()=>[],execute:async(name,args)=>{calls.push({name,args});return engine.execute(name,args)},onDialogStateChange:open=>dialogChanges.push(open)});
    engine.subscribe(()=>controller.refresh(),{transient:false});window.g2UI={engine,controller,projectId,stockId:stock.id,calls,dialogChanges,renderG2MechanicsPanel,buildG2WorkbenchCommand,get disposal(){return disposal},get rafCount(){return rafCount}};
  </script></body></html>`,
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({
        channel: 'msedge',
        headless: true,
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
      });
      const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
      const errors: string[] = [];
      page.on('pageerror', (error) => {
        if (error.message !== 'WebSocket closed without opened.') {
          errors.push(error.message);
        }
      });
      await page.goto(server.url);
      await page.waitForFunction(() => !!(window as any).g2UI);
      const old = await page.evaluate(() => {
        const ui = (window as any).g2UI;
        const p = ui.engine.getProject(ui.projectId);
        const before = JSON.stringify(p);
        ui.renderG2MechanicsPanel(p);
        ui.controller.refresh();
        return { unchanged: before === JSON.stringify(p), hasMechanics: !!p.mechanics, revision: p.revision };
      });
      assert.equal(old.unchanged, true);
      assert.equal(old.hasMechanics, false);
      assert.equal(old.revision, 1);
      await page.locator('[data-g2-action=new][data-g2-kind=internal_gear]').click();
      await page.waitForFunction(() =>
        document.querySelector('.g2-mechanics-dialog .mc-status')?.textContent?.includes('草稿预览已更新'),
      );
      assert.equal(await page.locator('.g2-cut-preview path').count(), 1);
      assert.equal(await page.locator('.g2-3d-preview canvas').count(), 1);
      await fs.mkdir('tmp/g2-workbench', { recursive: true });
      await page.screenshot({ path: 'tmp/g2-workbench/internal-ring-window.png' });
      const baseline = await page.evaluate(() => {
        const ui = (window as any).g2UI;
        const p = ui.engine.getProject(ui.projectId);
        return {
          parts: p.parts.length,
          revision: p.revision,
          mechanics: !!p.mechanics,
          previews: ui.calls.filter((item: any) => item.name === 'kap_internal_gear_preview').length,
        };
      });
      assert.equal(baseline.parts, 0);
      assert.equal(baseline.mechanics, false);
      assert.equal(baseline.revision, 1);
      await page.evaluate(() => {
        const field = document.querySelector<HTMLInputElement>('[name="parameters.teeth"]')!;
        for (const value of ['61', '62', '63', '64']) {
          field.value = value;
          field.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
      await page.waitForTimeout(240);
      await page.waitForFunction(
        () =>
          document.querySelector<HTMLButtonElement>('.g2-mechanics-dialog [type=submit]')?.disabled === false,
      );
      const coalesced = await page.evaluate(() => {
        const ui = (window as any).g2UI;
        return ui.calls.filter((item: any) => item.name === 'kap_internal_gear_preview').length;
      });
      assert.equal(coalesced, baseline.previews + 1);
      const rect = await page.locator('.g2-mechanics-dialog').boundingBox();
      assert.ok(rect);
      await page.mouse.move(rect.x + 130, rect.y + 18);
      await page.mouse.down();
      await page.mouse.move(rect.x + 230, rect.y + 65, { steps: 4 });
      await page.mouse.up();
      const moved = await page.locator('.g2-mechanics-dialog').boundingBox();
      assert.ok(moved);
      assert.ok(moved.x > rect.x + 50);
      const transparent = await page.evaluate(() => {
        const d = document.querySelector('.g2-mechanics-dialog')!;
        return {
          modal: d.matches(':modal'),
          background: getComputedStyle(d, '::backdrop').backgroundColor,
          filter: getComputedStyle(d, '::backdrop').backdropFilter,
        };
      });
      assert.equal(transparent.modal, false);
      assert.equal(transparent.background, 'rgba(0, 0, 0, 0)');
      assert.equal(transparent.filter, 'none');
      const stockId = await page.evaluate(() => (window as any).g2UI.stockId);
      await page.locator('[name=stockId]').selectOption(stockId);
      await page.waitForTimeout(220);
      await page.waitForFunction(
        () =>
          document.querySelector<HTMLButtonElement>('.g2-mechanics-dialog [type=submit]')?.disabled === false,
      );
      await page.locator('.g2-mechanics-dialog [type=submit]').click();
      await page.waitForFunction(() => !document.querySelector('.g2-mechanics-dialog'));
      const created = await page.evaluate(() => {
        const ui = (window as any).g2UI;
        const p = ui.engine.getProject(ui.projectId);
        return {
          revision: p.revision,
          count: p.parts.length,
          thickness: p.parts[0].thickness,
          stock: p.parts[0].stockId,
          teeth: p.mechanics.g2.internalGears[0].parameters.teeth,
          writes: ui.calls.filter((item: any) => item.name === 'kap_internal_gear_create').length,
          disposal: ui.disposal,
        };
      });
      assert.equal(created.revision, 2);
      assert.equal(created.count, 1);
      assert.equal(created.thickness, 3);
      assert.equal(created.stock, stockId);
      assert.equal(created.teeth, 64);
      assert.equal(created.writes, 1);
      assert.ok(created.disposal > 0);
      await page.locator('[data-g2-action=edit][data-g2-kind=internal_gear]').click();
      await page.waitForFunction(() =>
        document.querySelector('.g2-mechanics-dialog .mc-status')?.textContent?.includes('草稿预览已更新'),
      );
      assert.equal(await page.locator('[name="parameters.teeth"]').inputValue(), '64');
      const raf = await page.evaluate(() => (window as any).g2UI.rafCount);
      await page.waitForTimeout(180);
      assert.equal(await page.evaluate(() => (window as any).g2UI.rafCount), raf);
      await page.locator('[name=name]').fill('已审查齿圈');
      await page.waitForTimeout(220);
      await page.waitForFunction(
        () =>
          document.querySelector<HTMLButtonElement>('.g2-mechanics-dialog [type=submit]')?.disabled === false,
      );
      await page.locator('.g2-mechanics-dialog [type=submit]').click();
      await page.waitForFunction(() => !document.querySelector('.g2-mechanics-dialog'));
      const update = await page.evaluate(() => {
        const ui = (window as any).g2UI;
        const call = ui.calls.findLast((item: any) => item.name === 'kap_internal_gear_update');
        return { changes: call.args.changes, count: ui.engine.getProject(ui.projectId).parts.length };
      });
      assert.deepEqual(update.changes, { name: '已审查齿圈' });
      assert.equal(update.count, 1);
      await page.locator('[data-g2-action=detach]').click();
      await page.waitForFunction(
        () =>
          (window as any).g2UI.engine.getProject((window as any).g2UI.projectId).mechanics.g2.internalGears[0]
            .generation.attachment === 'detached',
      );
      await page.evaluate(async () => {
        const ui = (window as any).g2UI;
        const p = ui.engine.getProject(ui.projectId);
        await ui.engine.execute('kap_profile_set', {
          projectId: p.id,
          partId: p.parts[0].id,
          outline: [
            [-4, -4],
            [4, -4],
            [4, 4],
            [-4, 4],
          ],
          holes: [],
        });
      });
      await page.locator('[data-g2-action=edit][data-g2-kind=internal_gear]').click();
      await page.waitForFunction(() =>
        document.querySelector('.g2-mechanics-dialog .mc-status')?.textContent?.includes('草稿预览已更新'),
      );
      const nominal = await page.locator('.g2-cut-preview path').getAttribute('d');
      await page.locator('[data-g2-preview-view=saved]').click();
      const actual = await page.locator('.g2-cut-preview path').getAttribute('d');
      assert.equal(
        (actual!.match(/L/g) ?? []).length,
        3,
        'saved-view must render actual hand-edited Part geometry',
      );
      assert.notEqual(actual, nominal);
      await page.locator('[data-g2-preview-view=draft]').click();
      assert.equal(await page.locator('.g2-cut-preview path').getAttribute('d'), nominal);
      await page.locator('[name="parameters.teeth"]').fill('66');
      await page.waitForTimeout(220);
      await page.waitForFunction(
        () =>
          document.querySelector<HTMLButtonElement>('.g2-mechanics-dialog [type=submit]')?.disabled === false,
      );
      await page.locator('.g2-mechanics-dialog [type=submit]').click();
      await page.waitForFunction(() =>
        document.querySelector('.g2-mechanics-dialog .mc-status')?.textContent?.includes('regenerate=true'),
      );
      await page.locator('[name=regenerate]').check();
      await page.waitForTimeout(220);
      await page.waitForFunction(
        () =>
          document.querySelector<HTMLButtonElement>('.g2-mechanics-dialog [type=submit]')?.disabled === false,
      );
      await page.locator('.g2-mechanics-dialog [type=submit]').click();
      await page.waitForFunction(() => !document.querySelector('.g2-mechanics-dialog'));
      const restored = await page.evaluate(async () => {
        const ui = (window as any).g2UI;
        const p = ui.engine.getProject(ui.projectId);
        const g = p.mechanics.g2.internalGears[0];
        const got = await ui.engine.execute('kap_internal_gear_get', {
          projectId: p.id,
          internalGearId: g.id,
        });
        return {
          count: p.parts.length,
          teeth: g.parameters.teeth,
          association: got.internal_gear.association,
        };
      });
      assert.equal(restored.count, 1);
      assert.equal(restored.teeth, 66);
      assert.equal(restored.association, 'recipe-and-geometry-verified');
      // Other profile kinds share actual stock-sensitive preview and one real write.
      for (const kind of ['rack', 'cam']) {
        await page.locator(`[data-g2-action=new][data-g2-kind=${kind}]`).click();
        await page.waitForFunction(() =>
          document.querySelector('.g2-mechanics-dialog .mc-status')?.textContent?.includes('草稿预览已更新'),
        );
        await page.locator('[name=stockId]').selectOption(stockId);
        await page.waitForTimeout(220);
        await page.waitForFunction(
          () =>
            document.querySelector<HTMLButtonElement>('.g2-mechanics-dialog [type=submit]')?.disabled ===
            false,
        );
        await page.locator('.g2-mechanics-dialog [type=submit]').click();
        await page.waitForFunction(() => !document.querySelector('.g2-mechanics-dialog'));
      }
      await page.locator('[data-g2-action=delete][data-g2-kind=rack]').click();
      await page.locator('.g2-delete-dialog [data-confirm]').click();
      await page.waitForFunction(() => !document.querySelector('.g2-delete-dialog'));
      const retained = await page.evaluate(() => {
        const ui = (window as any).g2UI;
        const p = ui.engine.getProject(ui.projectId);
        return { parts: p.parts.length, racks: p.mechanics.g2.racks.length };
      });
      assert.equal(retained.parts, 3);
      assert.equal(retained.racks, 0);
      await page.evaluate(() => (window as any).g2UI.controller.dispose());
      assert.equal(await page.locator('#panel>*').count(), 0);
      assert.equal(await page.locator('dialog').count(), 0);
      assert.equal(
        await page
          .locator('#panel.mechanics-panel,#panel.g2-mechanics-panel,#panel[data-g2-mechanics-panel]')
          .count(),
        0,
        'disposing must restore document click handling for later property tabs',
      );
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);

test(
  'all six relational workbench forms expose actual IDs and nested physical refs, preserve records and reject a stale revision atomically',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'g2-ref-panel',
      '/g2-refs',
      `<!doctype html><html><head><meta charset="utf-8"></head><body style="background:#282828;color:#ddd"><div id="panel" style="width:350px"></div><script type="module">
    import {EditorEngine} from '/src/core/engine.ts';import {mountG2MechanicsPanel} from '/src/editor/g2-mechanics-panel.ts';
    const engine=new EditorEngine(),made=await engine.execute('kap_project_create',{name:'G2真实引用UI'}),projectId=made.id,call=(name,args={})=>engine.execute(name,{projectId,...args});
    const stock=await call('kap_stock_create',{name:'3mm',manufacturing:{materialThickness:3,minBridge:1,minFeature:.2}}),gear=await call('kap_gear_create',{parameters:{teeth:20,moduleMm:2},stockId:stock.id});
    const body=await call('kap_body_create',{partIds:[gear.partId],role:'frame'});const calls=[],controller=mountG2MechanicsPanel(document.querySelector('#panel'),{getProject:()=>engine.getProject(projectId),getSelection:()=>[gear.partId],execute:async(name,args)=>{calls.push({name,args});return engine.execute(name,args)}});engine.subscribe(()=>controller.refresh(),{transient:false});window.g2Refs={engine,controller,projectId,gear,body,calls,call};
  </script></body></html>`,
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({
        channel: 'msedge',
        headless: true,
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
      });
      const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
      await page.goto(server.url);
      await page.waitForFunction(() => !!(window as any).g2Refs);
      for (const kind of [
        'fixed_gear_binding',
        'internal_mesh',
        'rack_mesh',
        'planetary',
        'cam_follower',
        'four_bar',
      ]) {
        await page.evaluate((kind) => (window as any).g2Refs.controller.open(kind), kind);
        assert.equal(await page.locator(`dialog[data-g2-dialog=${kind}]`).count(), 1);
        assert.equal(
          await page.locator('.g2-mechanics-dialog textarea').count(),
          0,
          'designers edit real refs through controls rather than JSON',
        );
        if (kind === 'planetary') {
          assert.equal(await page.locator('[name="planets.0.gearId"]').count(), 1);
          assert.equal(await page.locator('[name="planets.0.carrierHoleIndex"]').count(), 1);
        }
        if (kind === 'cam_follower') {
          assert.ok(await page.locator('[data-g2-ids=rollerPartIds]').count());
          await page.locator('[name="closure.type"]').selectOption('closed-track');
          assert.equal(await page.locator('[name="closure.slots.0.partId"]').count(), 1);
        }
        if (kind === 'four_bar') {
          assert.equal(await page.locator('[name="inputAngleRangeRad.0"]').count(), 1);
        }
        await page.evaluate(() => (window as any).g2Refs.controller.cancelPendingDialog());
      }
      const ids = await page.evaluate(() => ({
        gear: (window as any).g2Refs.gear.id,
        body: (window as any).g2Refs.body.id,
      }));
      await page.evaluate(() => (window as any).g2Refs.controller.open('fixed_gear_binding'));
      await page.locator('[name=gearId]').selectOption(ids.gear);
      await page.locator('[name=fixedBodyId]').selectOption(ids.body);
      await page.waitForTimeout(220);
      await page.waitForFunction(
        () =>
          document.querySelector<HTMLButtonElement>('.g2-mechanics-dialog [type=submit]')?.disabled === false,
      );
      await page.locator('.g2-mechanics-dialog [type=submit]').click();
      await page.waitForFunction(() => !document.querySelector('.g2-mechanics-dialog'));
      const baseline = await page.evaluate(() => {
        const ui = (window as any).g2Refs;
        const p = ui.engine.getProject(ui.projectId);
        return {
          partCount: p.parts.length,
          jointCount: p.joints.length,
          id: p.mechanics.g2.fixedGearBindings[0].id,
          revision: p.revision,
        };
      });
      assert.equal(baseline.partCount, 1);
      assert.equal(baseline.jointCount, 0, 'binding never manufactures glue or frame');
      await page.locator('[data-g2-action=edit][data-g2-kind=fixed_gear_binding]').click();
      assert.equal(await page.locator('[name=gearId]').inputValue(), ids.gear);
      await page.locator('[name=name]').fill('已选择真实机架');
      await page.waitForTimeout(220);
      await page.waitForFunction(
        () =>
          document.querySelector<HTMLButtonElement>('.g2-mechanics-dialog [type=submit]')?.disabled === false,
      );
      await page.evaluate(async () => {
        const ui = (window as any).g2Refs;
        await ui.call('kap_body_update', { bodyId: ui.body.id, changes: { name: '外部修改' } });
      });
      await page.locator('.g2-mechanics-dialog [type=submit]').click();
      await page.waitForFunction(() =>
        document.querySelector('.g2-mechanics-dialog .mc-status')?.textContent?.includes('工程已发生变化'),
      );
      const unchanged = await page.evaluate(() => {
        const ui = (window as any).g2Refs;
        const p = ui.engine.getProject(ui.projectId);
        return { parts: p.parts.length, name: p.mechanics.g2.fixedGearBindings[0].name };
      });
      assert.equal(unchanged.parts, 1);
      assert.notEqual(unchanged.name, '已选择真实机架');
      await page.evaluate(() => (window as any).g2Refs.controller.dispose());
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
