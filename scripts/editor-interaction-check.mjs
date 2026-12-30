import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const browser = await chromium.launch({
  headless: true,
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
});
const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, acceptDownloads: true });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto('http://127.0.0.1:4183/', { waitUntil: 'networkidle' });
await page.locator('#startup-loading').waitFor({ state: 'detached' });
await page.evaluate(async () => {
  const api = window.kapEditor;
  const p = api.engine.activeProject;
  const created = await api.execute('kap_part_create', {
    projectId: p.id,
    name: '坐标测试',
    shape: 'rectangle',
    width: 80,
    height: 60,
    rotation: [0, 0, 35],
  });
  await api.execute('kap_selection_set', { projectId: p.id, partIds: [created.id] });
  return { projectId: p.id, partId: created.id };
});
await page.locator('.options-bar [data-tool="translate"]').click();
await page.locator('[data-space="world"]').click();
assert.equal(await page.evaluate(() => window.kapEditor.viewport.transform.space), 'world');
assert.equal(await page.locator('[data-space="world"]').getAttribute('aria-pressed'), 'true');
await page.locator('[data-space="local"]').click();
assert.equal(await page.evaluate(() => window.kapEditor.viewport.transform.space), 'local');
await page.locator('#show-transform').uncheck();
assert.equal(await page.evaluate(() => !!window.kapEditor.viewport.transform.object), false);
await page.locator('#show-transform').check();
assert.equal(await page.evaluate(() => !!window.kapEditor.viewport.transform.object), true);
await page.locator('#auto-select').uncheck();
assert.equal(await page.evaluate(() => window.kapEditor.state.view.autoSelect), false);
await page.locator('#auto-select').check();
await page.locator('.document-tab.active .document-tab-close').click();
await page.locator('.save-confirmation').waitFor();
assert.equal(await page.locator('.save-confirmation select').count(), 0);
assert.equal(await page.locator('.save-confirmation [data-choice]').count(), 3);
await page.locator('.save-confirmation [data-choice="cancel"]').click();
assert.equal(await page.evaluate(() => window.kapEditor.state.projects.length), 1);
await page.evaluate(() => {
  window.__originalSaveTool = window.kapEditor.service.execute;
  window.kapEditor.service.execute = async (name, args) => {
    if (name === 'kap_project_save') {
      throw new Error('测试写入失败');
    }
    return window.__originalSaveTool(name, args);
  };
});
await page.locator('.document-tab.active .document-tab-close').click();
await page.locator('.save-confirmation [data-choice="save"]').click();
await page.waitForFunction(() =>
  document.querySelector('.save-confirmation p')?.textContent.includes('保存失败'),
);
assert.equal(await page.evaluate(() => window.kapEditor.state.projects.length), 1);
assert.equal(await page.locator('.save-confirmation [data-choice="cancel"]').isEnabled(), true);
await page.locator('.save-confirmation [data-choice="cancel"]').click();
await page.evaluate(() => (window.kapEditor.service.execute = window.__originalSaveTool));
await page.locator('#connection-status').click();
await page.locator('.kap-local-tools').waitFor();
const width = await page.locator('#output-dialog').evaluate((el) => el.getBoundingClientRect().width);
assert.equal(Math.round(width), 540);
assert.match(await page.locator('.kap-local-tools').textContent(), /95 个工具/);
await fs.mkdir('tmp', { recursive: true });
await page.screenshot({ path: 'tmp/local-tools-after.png' });
await page.locator('#output-close').click();
await page.locator('.document-tab.active .document-tab-close').click();
const download = page.waitForEvent('download');
await page.locator('.save-confirmation [data-choice="save"]').click();
await download;
await page.waitForFunction(() => window.kapEditor.state.projects.length === 0);
assert.deepEqual(errors, []);
console.log(
  'PASS: world/local real TransformControls state, gizmo visibility, auto-select option, three-choice close, cancelled/failed saves retain work, successful save closes, compact local tools panel.',
);
await browser.close();
