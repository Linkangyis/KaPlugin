import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

const examples = [
  'projection-example',
  'validated-example',
  'example',
  'gear-demo',
  'g2-demo-internal',
  'g2-demo-rack',
  'g2-demo-planetary',
  'g2-demo-fourbar',
  'g2-demo-cam',
];
const checks = [
  'preflight',
  'validate',
  'assembly-check',
  'physics-check',
  'mechanism-check',
  'mechanism-cycle-check',
  'mechanism-load-check',
];

test(
  'static real menu module routes nine examples through 文件→样例 and seven checks through 生产→检查, then closes every menu level',
  {},
  async () => {
    const [source, css] = await Promise.all([
      readFile('src/editor/menus.ts', 'utf8'),
      readFile('src/editor/menus.css', 'utf8'),
    ]);
    // Native browser DOM test of the actual menu module; no Vite, app fixture,
    // manufacture operation or injected replacement menu definitions are used.
    const javascript = ts.transpileModule(source.replace("import './menus.css';", ''), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
    }).outputText;
    const browser = await chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true });
    try {
      const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.setContent(
        '<!doctype html><html><body style="margin:0;background:#282828"><nav class="menu-bar" style="display:flex;height:30px"><span>K</span><div class="window-drag"></div></nav><button id="outside" style="position:absolute;left:800px;top:600px">背景</button></body></html>',
      );
      await page.addStyleTag({ content: css });
      await page.addScriptTag({
        type: 'module',
        content:
          javascript +
          '\nwindow.menuCalls=[];document.addEventListener("click",event=>{const button=event.target.closest("button[data-action]");if(button)window.menuCalls.push({action:button.dataset.action,visiblePanels:document.querySelectorAll(".kap-menu-panel:not([hidden])").length,expanded:document.querySelectorAll("[aria-expanded=true]").length});});window.menuController=installMenus(document.querySelector("nav"));',
      });
      const structure = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLButtonElement>('.kap-menu-panel button[data-action]')].map(
          (button) => ({
            action: button.dataset.action,
            top: button.closest('.kap-menu-entry')?.querySelector<HTMLElement>('[data-kap-menu]')?.dataset
              .kapMenu,
            branch: button.closest('.kap-menu-branch')?.querySelector<HTMLElement>(':scope > [data-submenu]')
              ?.dataset.submenu,
          }),
        ),
      );
      for (const action of examples) {
        const matches = structure.filter((item) => item.action === action);
        assert.deepEqual(matches, [{ action, top: 'file', branch: '样例' }]);
      }
      for (const action of checks) {
        const matches = structure.filter((item) => item.action === action);
        assert.deepEqual(matches, [{ action, top: 'production', branch: '检查' }]);
      }
      assert.equal(structure.filter((item) => item.branch === '样例').length, examples.length);
      assert.equal(structure.filter((item) => item.branch === '检查').length, 7);
      assert.ok(
        structure
          .filter((item) => item.top === 'mechanics')
          .every((item) => !examples.includes(item.action!) && !checks.includes(item.action!)),
      );
      const sequence = [
        ...examples.map((action) => ({ top: 'file', branch: '样例', action })),
        ...checks.map((action) => ({ top: 'production', branch: '检查', action })),
      ];
      for (const entry of sequence) {
        await page.locator(`[data-kap-menu="${entry.top}"]`).click();
        await page.locator(`[data-submenu="${entry.branch}"]`).click();
        await page.locator(`.kap-menu-panel [data-action="${entry.action}"]`).click();
        assert.equal(await page.locator('.kap-menu-panel:visible').count(), 0);
      }
      const actual = await page.evaluate(() => (window as any).menuCalls);
      assert.deepEqual(
        actual.map((item: any) => item.action),
        sequence.map((item) => item.action),
      );
      assert.ok(
        actual.every((item: any) => item.visiblePanels === 0 && item.expanded === 0),
        'the real action listener must observe already-closed menu ancestors',
      );
      await page.locator('[data-kap-menu=file]').click();
      await page.locator('[data-submenu="样例"]').click();
      await page.locator('#outside').click();
      assert.equal(await page.locator('.kap-menu-panel:visible').count(), 0);
      await page.evaluate(() => (window as any).menuController.dispose());
      assert.equal(await page.locator('.kap-menubar-items').count(), 0);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);

test(
  'actual main unified preflight route invokes kap_production_preflight and independent MCP inspection tools remain available',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'production-menu-route',
      '/__production_menu_route',
      '<!doctype html><html><head><meta charset="UTF-8"></head><body><div id="app"></div><script type="module" src="/src/main.ts"></script></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true });
      const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
      await page.addInitScript('globalThis.__name=(value)=>value;localStorage.clear()');
      await page.goto(server.url, {});
      await page.waitForFunction(() => !!(window as any).kapEditor?.service, undefined, {});
      const initial = await page.evaluate(() => {
        const e = (window as any).kapEditor;
        const original = e.service.execute.bind(e.service);
        const calls: any[] = [];
        (window as any).__productionRouteCalls = calls;
        e.service.execute = async (name: string, args: any) => {
          const call = { name, args: structuredClone(args), result: null as any, finished: false };
          calls.push(call);
          const result = await original(name, args);
          call.result = result;
          call.finished = true;
          return result;
        };
        return {
          projectId: e.engine.activeProject.id,
          source: JSON.stringify(e.engine.activeProject),
          tools: e.catalog.map((tool: any) => tool.name),
        };
      });
      for (const name of [
        'kap_project_validate',
        'kap_assembly_check',
        'kap_physics_check',
        'kap_mechanism_check',
        'kap_mechanism_check_status',
        'kap_mechanism_check_cancel',
        'kap_mechanism_physics_check',
        'kap_mechanism_physics_status',
        'kap_mechanism_physics_cancel',
      ]) {
        assert.ok(initial.tools.includes(name), `${name} must remain independently callable by MCP`);
      }
      for (const action of examples) {
        assert.equal(
          await page.locator(`[data-action="${action}"]`).count(),
          1,
          `${action} must appear only in 文件→样例`,
        );
      }
      await page.locator('[data-kap-menu=production]').click();
      await page.locator('[data-submenu="检查"]').click();
      await page.locator('.kap-menu-panel [data-action=preflight]').click();
      await page.waitForFunction(
        () =>
          (window as any).__productionRouteCalls.some(
            (call: any) => call.name === 'kap_production_preflight' && call.finished,
          ),
        undefined,
        {},
      );
      await page.waitForSelector('#output-dialog[open]', {});
      const result = await page.evaluate(() => ({
        calls: (window as any).__productionRouteCalls,
        source: JSON.stringify((window as any).kapEditor.engine.activeProject),
        openMenus: document.querySelectorAll('.kap-menu-panel:not([hidden])').length,
      }));
      const inspections = result.calls.filter((call: any) =>
        [
          'kap_production_preflight',
          'kap_mechanism_check',
          'kap_mechanism_physics_check',
          'kap_physics_check',
        ].includes(call.name),
      );
      assert.equal(inspections.length, 1);
      assert.equal(inspections[0].name, 'kap_production_preflight');
      assert.equal(inspections[0].args.projectId, initial.projectId);
      assert.equal(inspections[0].result.projectId, initial.projectId);
      assert.equal(inspections[0].result.valid, false, 'an empty fixture must not become a production pass');
      assert.equal(result.openMenus, 0);
      assert.equal(result.source, initial.source);
      assert.match(await page.locator('#output-dialog header').innerText(), /生产前完整检查/);
      await page.locator('#output-close').click();
      await page.locator('[data-right=mechanics]').click();
      assert.equal(await page.locator('[data-mc-action^="check-"]').count(), 0);
      assert.equal(await page.locator('#mechanism-readout').count(), 0);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
