import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Locator } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test('layer groups and shortcuts target the clicked entity without stealing selection, typing or right-drag', async () => {
  const server = await startBrowserTestServer(
    'folders',
    '/folder-test',
    '<!doctype html><meta charset="utf-8"><div id="app"></div><script type="module" src="/src/main.ts"></script>',
  );
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1450, height: 940 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => {
      if (!e.stack?.includes('/@vite/client')) {
        errors.push(e.message);
      }
    });
    await page.addInitScript('globalThis.__name=(value)=>value;');
    await page.goto(server.url);
    await page.waitForFunction(() => (window as any).kapEditor?.state.projects.length === 1);
    await page.evaluate(async () => {
      const e = (window as any).kapEditor;
      const projectId = e.state.activeProjectId;
      for (let i = 1; i <= 3; i++) {
        await e.execute('kap_part_create', {
          projectId,
          name: '墙面' + i,
          code: 'P0' + i,
          position: [(i - 2) * 85, 0, 0],
          width: 72,
          height: 70,
        });
      }
      await e.execute('kap_step_create', {
        projectId,
        name: '墙面安装',
        partIds: e.engine.getProject(projectId).parts.map((p: any) => p.id),
      });
      e.viewport.fit();
    });
    const row = (code: string) => page.locator('.tree-row').filter({ hasText: code });
    const folder = (name: string) => page.locator('.folder-row').filter({ hasText: name });
    const context = page.locator('.kap-context-menu');
    const right = async (loc: Locator) => {
      await loc.click({ button: 'right' });
      await context.waitFor({ state: 'visible' });
    };
    const choose = async (label: string) =>
      context.locator('.kap-menu-item').filter({ hasText: label }).first().click();
    const name = async (value: string) => {
      await page.locator('#dialog-fields [name=name]').fill(value);
      await page.locator('#dialog-form [type=submit]').click();
    };
    const project = () => page.evaluate(() => (window as any).kapEditor.engine.activeProject);
    await row('P01').click();
    await row('P02').click({ modifiers: ['Control'] });
    await right(row('P01'));
    await choose('将所选零件编组');
    await name('外墙');
    await folder('外墙').waitFor();
    assert.equal((await project()).folders[0].partIds.length, 2);
    await right(folder('外墙'));
    await choose('新建子文件夹');
    await name('南侧');
    await folder('南侧').waitFor();
    assert.equal((await project()).folders[1].parentId, (await project()).folders[0].id);
    await row('P03').dragTo(folder('南侧'));
    await page.waitForFunction(
      () => (window as any).kapEditor.engine.activeProject.folders[1].partIds.length === 1,
    );
    await folder('外墙').locator('.folder-toggle').click();
    assert.equal(await row('P03').count(), 0);
    await page.locator('#part-search').fill('P03');
    assert.equal(await row('P03').count(), 1);
    assert.equal(await folder('南侧').count(), 1);
    assert.equal(await row('P02').count(), 0);
    await page.locator('#part-search').fill('');
    assert.equal(await row('P03').count(), 0);
    await folder('外墙').locator('.folder-toggle').click();
    await folder('外墙').locator('[data-folder-visible]').click();
    assert.ok((await project()).parts.every((p: any) => !p.visible));
    await folder('外墙').locator('[data-folder-visible]').click();
    await right(folder('南侧'));
    await choose('解散文件夹');
    assert.equal((await project()).folders.length, 1);
    assert.equal((await project()).parts.length, 3);
    await page.keyboard.press('Control+z');
    assert.equal((await project()).folders.length, 2);
    await right(row('P03'));
    await choose('重命名零件');
    await name('南侧窗框');
    assert.equal((await project()).parts[2].name, '南侧窗框');
    await right(page.locator('.step-lane'));
    await choose('选择本步零件');
    assert.equal(await page.locator('.tree-row.selected').count(), 3);
    await right(page.locator('.document-tab'));
    await page.keyboard.press('Escape');
    assert.equal(await context.count(), 0);
    await page.locator('#part-search').click({ button: 'right' });
    assert.equal(await context.count(), 0);
    const canvas = page.locator('#viewport canvas');
    await canvas.click({ button: 'right', position: { x: 8, y: 8 } });
    await choose('参考网格');
    assert.equal(await page.locator('#show-grid').isChecked(), false);
    await page.locator('#mode-2d').click();
    const flat = page.locator('.flat-svg');
    const rect = (await flat.boundingBox())!;
    await page.mouse.move(rect.x + 25, rect.y + 25);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(rect.x + 110, rect.y + 75, { steps: 4 });
    await page.mouse.up({ button: 'right' });
    assert.equal(await context.count(), 0);
    await flat.click({ button: 'right', position: { x: 20, y: 20 } });
    await choose('重置刀模视角');
    await right(page.locator('.status-bar'));
    const box = (await context.boundingBox())!;
    assert.ok(box.x >= 0 && box.y >= 0 && box.y + box.height <= 940);
    await page.locator('#active-title').click();
    assert.equal(await context.count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await server.close();
  }
});
