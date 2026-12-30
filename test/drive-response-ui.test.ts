import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'drive response UI displays the legacy default without migration and applies the same atomic MCP field',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'drive-response-ui',
      '/__drive_response_ui',
      `<!doctype html><html><head><meta charset="utf-8"></head><body style="background:#292929;color:#ddd"><div id="panel" style="width:380px"></div><script type="module">
    import {EditorEngine} from '/src/core/engine.ts';import {getG2DesignPrototype} from '/src/io/g2-demo.ts';import {mountMechanicsPanel} from '/src/editor/mechanics-panel.ts';
    const engine=new EditorEngine(),project=await getG2DesignPrototype('internal');await engine.execute('kap_project_import_data',{project});const calls=[];
    const controller=mountMechanicsPanel(document.querySelector('#panel'),{getProject:()=>engine.getProject(project.id),getSelection:()=>[],execute:async(name,args)=>{calls.push({name,args});return engine.execute(name,args);}});engine.subscribe(()=>controller.refresh(),{transient:false});
    window.driveUI={engine,controller,calls,id:project.id,driveId:project.mechanics.drives[0].id};
  </script></body></html>`,
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
      const errors: string[] = [];
      const harnessErrors: string[] = [];
      page.on('pageerror', (error) => {
        const text = error.stack ?? error.message;
        if (error.message === 'WebSocket closed without opened.' && text.includes('/@vite/client:')) {
          harnessErrors.push(text);
        } else {
          errors.push(text);
        }
      });
      await page.goto(server.url);
      await page.waitForFunction(() => Boolean((window as any).driveUI));
      const start = await page.evaluate(() => {
        const ui = (window as any).driveUI;
        return {
          revision: ui.engine.getProjectRevision(ui.id),
          serialized: JSON.stringify(ui.engine.getProject(ui.id)),
        };
      });
      await page.locator('[data-mc-action=edit-drive]').first().click();
      const field = page.locator('.mechanics-dialog [name=velocityGainPerSec]');
      assert.equal(await field.inputValue(), '40');
      assert.equal(await field.getAttribute('step'), 'any');
      assert.equal(await page.locator('.mechanics-dialog [name=rpm]').inputValue(), '60');
      await mkdir('tmp/drive-response', { recursive: true });
      await page.locator('.mechanics-dialog').screenshot({ path: 'tmp/drive-response/drive-dialog.png' });
      assert.match(
        await page.locator('.mechanics-dialog .mc-note').first().innerText(),
        /实际扭矩始终受上限限制/,
      );
      const afterRead = await page.evaluate(() => {
        const ui = (window as any).driveUI;
        return {
          revision: ui.engine.getProjectRevision(ui.id),
          serialized: JSON.stringify(ui.engine.getProject(ui.id)),
        };
      });
      assert.deepEqual(afterRead, start);
      await field.fill('0');
      await page.locator('.mechanics-dialog [type=submit]').click();
      await page.waitForFunction(() =>
        document.querySelector('.mechanics-dialog .mc-status')?.textContent?.includes('有限正数'),
      );
      assert.equal(
        await page.evaluate(() =>
          (window as any).driveUI.engine.getProjectRevision((window as any).driveUI.id),
        ),
        start.revision,
      );
      await field.fill('400.5');
      await page.locator('.mechanics-dialog [type=submit]').click();
      await page.waitForFunction(() => !document.querySelector('.mechanics-dialog'));
      const result = await page.evaluate(() => {
        const ui = (window as any).driveUI;
        const project = ui.engine.getProject(ui.id);
        const writes = ui.calls.filter((call: any) => call.name === 'kap_drive_update');
        return {
          revision: project.revision,
          gain: project.mechanics.drives[0].velocityGainPerSec,
          angularVelocity: project.mechanics.drives[0].angularVelocityRadPerSec,
          writes,
        };
      });
      assert.equal(result.revision, start.revision + 1);
      assert.equal(result.gain, 400.5);
      assert.equal(result.writes.length, 1);
      assert.equal(result.writes[0].args.changes.velocityGainPerSec, 400.5);
      assert.equal(result.writes[0].args.expectedRevision, start.revision);
      assert.deepEqual(errors, []);
      assert.equal(
        result.angularVelocity,
        2 * Math.PI,
        'Changing response must not round or rewrite an untouched source angular speed.',
      );
      await writeFile(
        'tmp/drive-response/ui-evidence.json',
        JSON.stringify(
          {
            browser: browser.version(),
            errors,
            harnessErrors,
            legacyReadUnchanged: JSON.stringify(afterRead) === JSON.stringify(start),
            ...result,
          },
          null,
          2,
        ),
      );
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
