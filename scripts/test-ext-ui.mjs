import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { preview } from 'vite';
import path from 'node:path';
import JSZip from 'jszip';
import fs from 'node:fs/promises';
const server = await preview({
  configFile: false,
  preview: { port: 0, host: '127.0.0.1', strictPort: false },
});
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1520, height: 960 } });
const errors = [];
page.on('pageerror', (e) => {
  errors.push(e.message);
  console.error('browser', e.message.slice(0, 220));
});
page.on('console', (msg) => {
  if (msg.type() === 'error') {
    console.error('console', msg.text().slice(0, 200));
  }
});
page.setDefaultTimeout(8500);
const run = (name, args = {}) =>
  page.evaluate(([name, args]) => window.kapEditor.execute(name, args), [name, args]);
const center = () => page.locator('.kext-center:visible');
const open = async () => {
  if (!(await center().count())) {
    await page.locator('#ext-center').click();
  }
  await center().waitFor();
};
const close = async () => {
  if (await center().count()) {
    await page.locator('#output-close:visible').click();
  }
};
const install = async (id, file) => {
  await open();
  const choose = page.waitForEvent('filechooser');
  await center().locator('.kext-header').getByRole('button', { name: '从文件安装' }).click();
  await (await choose).setFiles(file || path.resolve('tmp/examples/examples.' + id + '.kaext'));
  await center().getByText('授权并安装', { exact: true }).click();
  await page.waitForFunction(
    async (id) =>
      (await window.kapEditor.execute('kap_extension_list', {})).extensions.some(
        (e) => e.id === 'examples.' + id,
      ),
    id,
  );
  console.log('installed', id);
};
try {
  await fs.mkdir('tmp/proof', { recursive: true });
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator('#ext-center').waitFor();
  await open();
  await center().locator('.kext-nav').getByText('设置').click();
  const field = center().locator('#kext-sources');
  const original = await field.inputValue();
  const apply = center().locator('[data-apply]');
  assert.ok(await apply.isDisabled());
  await field.fill('https://example.org/modified');
  await center().locator('.kext-categories').getByText('开发模式').click();
  await center().locator('.kext-categories').getByText('扩展源').click();
  assert.equal(await field.inputValue(), 'https://example.org/modified');
  await center().locator('[data-reset-all]').click();
  assert.equal(await field.inputValue(), original);
  assert.ok(await apply.isDisabled());
  await field.fill('https://example.org/not-saved');
  await center().locator('footer').getByText('取消').click();
  await open();
  await center().locator('.kext-nav').getByText('设置').click();
  assert.equal(await field.inputValue(), original);
  for (const width of [760, 540, 390]) {
    await page.setViewportSize({ width, height: 690 });
    const metrics = await center().evaluate((root) =>
      [root, ...root.querySelectorAll('.kext-top,.kext-detail,footer')].map(
        (e) => e.scrollWidth - e.clientWidth,
      ),
    );
    assert.ok(
      metrics.every((x) => x <= 1),
      width + ': ' + metrics,
    );
  }
  await page.setViewportSize({ width: 1520, height: 960 });
  await close();
  console.log('settings layout, draft, reset and cancellation OK');
  const p = await page.evaluate(() => window.kapEditor.engine.activeProjectId);
  assert.deepEqual(
    (await run('kap_export_formats', { scope: 'sheet', includeUnavailable: true })).formats.map((f) => f.id),
    ['svg', 'dxf', 'ai'],
  );
  const extensionsMenu = page
    .locator('.kap-menu-entry')
    .filter({ has: page.locator('[data-kap-menu="extensions"]') });
  const exampleBranch = extensionsMenu.locator('[data-submenu="示例工具"]');
  const openMenu = async () => {
    await extensionsMenu.locator('[data-kap-menu="extensions"]').click();
    await exampleBranch.hover();
  };
  assert.equal(await page.locator('[data-action="ext-import"]').count(), 0);
  assert.equal(await exampleBranch.count(), 0);
  for (const id of ['board', 'mcp', 'draw', 'measure', 'check', 'menu']) {
    await install(id);
  }
  await center().locator('.kext-row').filter({ hasText: 'AI 板件统计' }).click();
  await center().screenshot({ path: 'tmp/proof/extensions.png' });
  await close();
  await page.locator('[data-kap-menu=parts]').click();
  await page.locator('.kap-menu-item:visible').filter({ hasText: '参数化底板' }).click();
  await page.waitForFunction(() => window.kapEditor.engine.activeProject.parts.length === 1);
  const result = await run('kap_ext_examples_mcp_count', { minThickness: 2 });
  assert.equal(result.count, 1);
  assert.equal(
    await page.evaluate(() => window.kapEditor.engine.activeProject.extensions.recipes[0].partIds.length),
    1,
  );
  await run('kap_history_undo', { projectId: p });
  assert.equal((await run('kap_extension_invoke', { id: 'examples.mcp', command: 'count' })).count, 0);
  await run('kap_history_redo', { projectId: p });
  console.log('board, recipe, dynamic tools, undo and redo OK');
  const getProject = () => page.evaluate(() => window.kapEditor.engine.activeProject);
  const pid = (await getProject()).parts[0].id;
  page.on('dialog', (d) => d.accept());
  await open();
  await center().locator('.kext-row').filter({ hasText: '参数化底板' }).click();
  await center().locator('.kext-detail textarea').fill('{"width":86}');
  await center().getByText('预览差异并重新生成').click();
  await page.waitForFunction(() =>
    window.kapEditor.engine.activeProject.parts[0].outline.some(([x]) => Math.abs(x) === 43),
  );
  assert.equal((await getProject()).parts[0].id, pid);
  await center().locator('.kext-row').filter({ hasText: '最小板厚检查' }).click();
  await center().getByText('功能', { exact: true }).click();
  await center().locator('input[type=checkbox]').check();
  await page.waitForFunction(
    () => window.kapEditor.engine.activeProject.extensions.requiredChecks?.length === 1,
  );
  await center().getByRole('button', { name: '禁用', exact: true }).click();
  await center().getByRole('button', { name: '启用', exact: true }).waitFor();
  await close();
  const check = await run('kap_production_preflight', { projectId: p });
  assert.equal(check.valid, false);
  assert.ok(check.diagnostics.some((d) => d.code === 'REQUIRED_EXTENSION_MISSING'));
  console.log('stable IDs and missing mandatory check OK');
  await page.locator('#mode-2d').click();
  await page.locator('button[title="网格矩形"]').click();
  const canvas = await page.locator('#flat-viewport').boundingBox();
  const x = canvas.x + canvas.width * 0.35;
  const y = canvas.y + canvas.height * 0.4;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 92, y + 64, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(() => window.kapEditor.engine.activeProject.parts.length === 2);
  await page.keyboard.press('Escape');
  await page.locator('#mode-3d').click();
  await page.evaluate(async () => {
    window.kapEditor.viewport.fit();
    await window.kapEditor.viewport.whenReady();
  });
  await page.locator('button[title="测量两点距离"]').click();
  const point = await page.evaluate(() => {
    const v = window.kapEditor.viewport;
    const r = document.querySelector('#viewport').getBoundingClientRect();
    for (let i = 10; i < 80; i += 5) {
      for (let j = 20; j < 80; j += 5) {
        const ev = { clientX: r.left + (r.width * i) / 100, clientY: r.top + (r.height * j) / 100 };
        if (v.partAt(ev) && v.partAt({ ...ev, clientX: ev.clientX + 28 })) {
          return ev;
        }
      }
    }
  });
  assert.ok(point);
  await page.mouse.click(point.clientX, point.clientY);
  await page.locator('#viewport .kext-overlay circle').waitFor({ state: 'attached' });
  await page.mouse.click(point.clientX + 28, point.clientY);
  await page.locator('#viewport .kext-overlay text').waitFor({ state: 'attached' });
  await page.keyboard.press('Escape');
  console.log('3D measurement, ray picking and overlays OK');
  console.log('2D tool created a real board');

  await page.keyboard.press('Control+Shift+p');
  await page.locator('.kext-palette input').fill('AI 板件');
  await page.keyboard.press('Escape');
  // Menu paths must be present before the extension's first activation.
  assert.equal(await exampleBranch.count(), 1);
  await openMenu();
  await extensionsMenu.getByText('打开工具窗…', { exact: true }).click();
  assert.equal(await extensionsMenu.locator('.kap-menu-panel:visible').count(), 0);
  const iframe = page.frameLocator('.kext-view iframe');
  await iframe.locator('button').click();
  await iframe.getByText('点击次数 1').waitFor();
  await openMenu();
  await extensionsMenu.locator('[data-submenu="计数器"]').hover();
  await extensionsMenu.getByText('重置计数', { exact: true }).click();
  await iframe.getByText('点击次数 0').waitFor();
  assert.equal(await extensionsMenu.locator('.kap-menu-panel:visible').count(), 0);
  await page.locator('#output-close:visible').click();
  await page.keyboard.press('Control+Alt+k');
  // The browser reuses this dialog. Even a late close event from its previous view must not clear it.
  await page.locator('.kext-view iframe').waitFor({ state: 'attached' });
  await page.locator('#output-dialog[open]').dispatchEvent('close');
  await iframe.locator('button').click();
  await iframe.getByText('点击次数 1').waitFor();
  console.log('manifest menu levels, message channel and keyboard shortcut OK');
  await page.locator('#output-close:visible').click();
  await page.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem('kap-editor-workspace-v1') || '{}').projects?.[0]?.extensions?.recipes
        ?.length === 1,
  );
  await page.reload();
  await page.locator('#ext-center').waitFor();
  assert.equal((await run('kap_extension_list')).extensions.length, 6);
  await exampleBranch.waitFor({ state: 'attached' });
  await open();
  await center().locator('.kext-row').filter({ hasText: '菜单与工具窗' }).click();
  await center().getByRole('button', { name: '禁用', exact: true }).click();
  await exampleBranch.waitFor({ state: 'detached' });
  await center().getByRole('button', { name: '启用', exact: true }).click();
  await exampleBranch.waitFor({ state: 'attached' });
  assert.equal(await exampleBranch.count(), 1);
  await center().locator('.kext-row').filter({ hasText: 'AI 板件统计' }).click();
  await center().getByRole('button', { name: '禁用', exact: true }).click();
  await center().getByRole('button', { name: '启用', exact: true }).waitFor();
  assert.equal((await run('kap_extension_tools')).tools.length, 0);
  await center().getByRole('button', { name: '卸载', exact: true }).click();
  await center().locator('.kext-review button.primary').click();
  await page.waitForFunction(
    async () => (await window.kapEditor.execute('kap_extension_list', {})).extensions.length === 5,
  );
  assert.deepEqual(errors, []);
  console.log('persistence, disable, uninstall OK');
  const demo = await JSZip.loadAsync(await fs.readFile('tmp/examples/examples.board.kaext'));
  const metadata = JSON.parse(await demo.file('extension.json').async('text'));
  metadata.version = '1.0.1';
  demo.file('extension.json', JSON.stringify(metadata));
  const next = 'tmp/proof/board-v2.kaext';
  await fs.writeFile(next, await demo.generateAsync({ type: 'nodebuffer' }));
  await install('board', next);
  await center().getByRole('button', { name: '回退 1.0.0' }).click();
  await center().locator('.kext-review .primary').click();
  await center().getByRole('button', { name: '回退 1.0.1' }).waitFor();
  await close();
  assert.equal((await run('kap_extension_get', { id: 'examples.board' })).version, '1.0.0');
  await page.reload();
  await page.locator('#ext-center').waitFor();
  assert.equal((await getProject()).extensions.recipes[0].partIds[0], pid);
  console.log('upgrade, rollback and saved recipe OK');
  const failing = new JSZip();
  failing.file(
    'extension.json',
    JSON.stringify({
      ...metadata,
      id: 'examples.failure',
      permissions: ['production.write'],
      contributes: {
        commands: [{ id: 'bad', title: 'Invalid output' }],
        exporters: [{ id: 'plt', command: 'bad' }],
      },
    }),
  );
  failing.file(
    metadata.main,
    "module.exports={activate(ctx){ctx.commands.register('bad',()=>{throw Error('conversion failed')})}}",
  );
  await fs.writeFile('tmp/proof/failure.kaext', await failing.generateAsync({ type: 'nodebuffer' }));
  await install('failure', 'tmp/proof/failure.kaext');
  await close();
  const house = await run('kap_load_example', { preset: 'validated-house' });
  await run('kap_layout_pack', { projectId: house.projectId });
  await assert.rejects(
    run('kap_export_production', {
      projectId: house.projectId,
      includeTutorial: false,
      requiredFormats: ['plt'],
    }),
    /conversion failed/,
  );
  console.log('failed converter prevents production delivery');
  const trackZip = new JSZip();
  trackZip.file(
    'extension.json',
    JSON.stringify({
      ...metadata,
      id: 'examples.timeline',
      permissions: ['ui.contribute'],
      contributes: {
        commands: [{ id: 'points', title: '事件点' }],
        timeline: [{ id: 'notes', title: '扩展事件', command: 'points' }],
      },
    }),
  );
  trackZip.file(
    metadata.main,
    "module.exports={activate(ctx){ctx.commands.register('points',()=>[{time:1.5,label:'Checkpoint'}])}}",
  );
  const trackPath = 'tmp/proof/timeline.kaext';
  await fs.writeFile(trackPath, await trackZip.generateAsync({ type: 'nodebuffer' }));
  await install('timeline', trackPath);
  await close();
  await page.locator('[data-kext-track] .kext-marker').click();
  await page.waitForFunction(() => window.kapEditor.state.playback.time === 1.5);
  console.log('extension timeline seek OK');
  await open();
  await center().locator('.kext-nav').getByText('设置').click();
  await center().locator('.kext-categories').getByText('安全模式').click();
  await center().getByText('进入安全模式').click();
  await page.waitForFunction(async () => (await window.kapEditor.execute('kap_extension_list', {})).safeMode);
  await page.locator('[data-kext-track]').waitFor({ state: 'detached' });
  assert.equal(await page.locator('[data-kext-track]').count(), 0);
  assert.equal((await run('kap_extension_tools')).tools.length, 0);
  console.log('disabled all extension tracks and tools OK');
  assert.deepEqual(errors, []);
} catch (e) {
  await page.screenshot({ path: 'tmp/proof/failure.png' });
  console.error('failure', String(e).slice(0, 350));
  console.error(
    (
      await page
        .locator('#toast')
        .textContent()
        .catch(() => '')
    )?.slice(0, 210),
  );
  console.error(JSON.stringify(await run('kap_extension_diagnostics').catch(() => null)).slice(-900));
  process.exitCode = 1;
} finally {
  await browser.close();
  server.httpServer.closeAllConnections();
  server.httpServer.close();
}
