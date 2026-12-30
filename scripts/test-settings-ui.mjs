import { preview } from 'vite';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const server = await preview({
  configFile: false,
  preview: { host: '127.0.0.1', port: 0, strictPort: false },
});
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const p = await browser.newPage({ viewport: { width: 1450, height: 960 } });
const errors = [];
p.on('pageerror', (e) => errors.push(e.message));
const gui = p.locator('.application-settings');
const run = (name, args = {}) =>
  p.evaluate(([name, args]) => window.kapEditor.execute(name, args), [name, args]);
const field = (key) => gui.locator('[name="' + key + '"]');
const search = gui.getByLabel('搜索设置', { exact: true });
const cat = (id) => gui.locator('[data-section="' + id + '"]').click();
const submit = async () => {
  await gui.locator('[data-save]').click();
  await gui.locator('[role=status]').filter({ hasText: '已应用' }).waitFor();
};
const close = async () => {
  await gui.locator('[data-cancel]').click();
  await gui.waitFor({ state: 'detached' });
};
const open = async () => {
  await p.keyboard.press('Control+,');
  await gui.waitFor();
};
try {
  await fs.mkdir('tmp/settings-test', { recursive: true });
  await p.goto(server.resolvedUrls.local[0]);
  await p.locator('#ext-center').waitFor();
  await open();
  const w = await p.evaluate(() => window.kapEditor.state.activeProjectId);
  assert.ok(await gui.locator('[data-save]').isDisabled());
  await search.fill('配合间隙');
  await field('stock.fitClearance').fill('0.21');
  await search.fill('打印不匹配此词');
  await gui.locator('.setting-empty').waitFor();
  await gui.getByText('清除筛选').click();
  await field('ui.font').fill('14');
  await field('view.space').selectOption('world');
  await field('stock.materialThickness').fill('3');
  await cat('output');
  await field('output.requiredFormats').fill('sample,plot');
  await field('output.requiredFormats').fill('');
  await cat('keyboard');
  await field('keys.translate').selectOption('q');
  await gui.locator('[data-save]').click();
  await gui.locator('[role=status].error').waitFor();
  await field('keys.translate').selectOption('g');
  await cat('image');
  assert.ok(await field('image.quality').isDisabled());
  await field('image.format').selectOption('jpeg');
  assert.ok(await field('image.transparent').isDisabled());
  await field('image.quality').fill('83');
  await cat('video');
  await field('video.width').fill('1023');
  await gui.locator('[data-save]').click();
  await gui.locator('[role=status].error').waitFor();
  await field('video.width').fill('1024');
  await submit();
  assert.equal((await run('kap_project_get', { projectId: w })).project.settings.defaultThickness, 2);
  assert.equal(await p.evaluate(() => window.kapEditor.state.view.space), 'world');
  await gui.getByRole('button', { name: '仅显示已修改' }).click();
  assert.ok((await gui.locator('.setting-row').count()) >= 6);
  const output = p.waitForEvent('download');
  await gui.getByText('备份设置', { exact: true }).click();
  const file = await output;
  const config = JSON.parse(await fs.readFile(await file.path(), 'utf8'));
  assert.equal(config.values['ui.font'], 14);
  assert.ok(!Object.keys(config.values).some((key) => key.startsWith('paths.') || key.startsWith('plugin:')));
  await gui.locator('[data-reset-all]').click();
  await submit();
  const chooser = p.waitForEvent('filechooser');
  await gui.getByText('导入设置', { exact: true }).click();
  await (
    await chooser
  ).setFiles({
    name: 'editor.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(config)),
  });
  await gui.locator('[role=status]').filter({ hasText: '已载入' }).waitFor();
  await submit();
  await close();
  await p.reload();
  await p.locator('#ext-center').waitFor();
  assert.equal(await p.evaluate(() => window.kapEditor.state.view.space), 'world');
  assert.equal(await p.evaluate(() => window.kapEditor.state.activeProjectId), w);
  await p.keyboard.press('g');
  await p.waitForFunction(() => window.kapEditor.state.view.tool === 'translate');
  const created = await run('kap_project_create', { name: 'Defaults' });
  assert.equal(created.project.settings.defaultThickness, 3);
  assert.equal(created.project.manufacturing.fitClearance, 0.21);
  console.log('PASS backup, import, default inheritance, shortcuts and validation');
  const fileInput = await fs.readFile('docs/mixed-stock-house.kaproj');
  const before = await p.evaluate(
    async (bytes) => {
      const f = new File([Uint8Array.from(bytes)], 'mixed-stock-house.kaproj');
      await window.kapEditor.service.openFile(f);
      return window.kapEditor.engine.activeProject;
    },
    [...fileInput],
  );
  await p.locator('.tool-rail [data-action=global-settings]').click();
  await gui.getByRole('button', { name: '当前工程', exact: true }).click();
  await gui.getByLabel('生产板材').selectOption(before.stocks[0].id);
  await cat('stock');
  await field('stock.fitClearance').fill('0.31');
  await cat('mechanism');
  await field('physics.mechanismDurationSec').fill('0.5');
  await cat('design');
  await field('settings.gridSize').fill('12');
  await submit();
  const after = (await run('kap_project_get', { projectId: before.id })).project;
  assert.equal(after.settings.gridSize, 12);
  assert.equal(after.physics.mechanismDurationSec, 0.5);
  assert.equal(after.stocks[0].manufacturing.fitClearance, 0.31);
  assert.deepEqual(after.manufacturing, before.manufacturing);
  assert.equal(after.revision, before.revision + 1);
  assert.equal(after.layout, undefined);
  await run('kap_history_undo', { projectId: before.id });
  const undone = (await run('kap_project_get', { projectId: before.id })).project;
  assert.deepEqual(undone.settings, before.settings);
  assert.deepEqual(undone.stocks, before.stocks);
  assert.deepEqual(undone.layout, before.layout);
  await field('settings.gridSize').fill('18');
  await run('kap_part_create', { projectId: before.id, name: 'Concurrent' });
  await gui.locator('[data-save]').click();
  assert.equal(
    (await run('kap_project_get', { projectId: before.id })).project.settings.gridSize,
    before.settings.gridSize,
  );
  await gui.getByRole('button', { name: '重新读取工程', exact: true }).click();
  console.log('PASS multi-stock, undo, stale revisions and reload');
  await close();
  await open();
  await search.fill('video.width');
  await field('video.width').fill('1200');
  await close();
  await open();
  await cat('video');
  assert.equal(await field('video.width').inputValue(), '1024');
  await cat('paths');
  assert.ok(await field('export').isDisabled());
  for (const width of [1100, 800, 540, 410]) {
    await p.setViewportSize({ width, height: 760 });
    await cat('common');
    const metrics = await gui.evaluate((d) =>
      [d, ...d.querySelectorAll('.global-scope,.global-content,.settings-search-row,footer')].map(
        (e) => e.scrollWidth - e.clientWidth,
      ),
    );
    assert.ok(
      metrics.every((v) => v <= 1),
      width + ': ' + metrics,
    );
  }
  assert.deepEqual(errors, []);
  console.log('PASS cancel, disabled desktop paths and narrow layouts');
} catch (e) {
  console.error(String(e.stack).slice(0, 620), errors);
  await p.screenshot({ path: 'tmp/settings-test/error.png' });
  process.exitCode = 1;
} finally {
  await browser.close();
  server.httpServer.closeAllConnections();
  server.httpServer.close();
}
