import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 940 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const checks = [];
const top = (id) => page.locator(`.kap-menu-trigger[data-kap-menu="${id}"]`);
const openCount = () => page.locator('.kap-menu-trigger[aria-expanded="true"]').count();
const panelFor = async (button) => page.locator(`#${await button.getAttribute('aria-controls')}`);
try {
  await page.goto(process.env.KAP_URL || 'http://127.0.0.1:4183/', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.kapEditor?.state.projects.length > 0);
  await page.waitForSelector('.menu-bar[data-menu-controller="hierarchical"]');
  assert.equal(await page.locator('.menu-bar > details.menu-entry').count(), 0);
  for (const selector of ['.app-mark', '.window-drag', '#menu-project', '.native-controls']) {
    assert.equal(await page.locator(`.menu-bar > ${selector}`).count(), 1);
  }
  const actions = await page
    .locator('.kap-menubar-items [data-action]')
    .evaluateAll((nodes) => [...new Set(nodes.map((node) => node.dataset.action))]);
  for (const action of [
    'new',
    'open',
    'save',
    'save-as',
    'save-json',
    'example',
    'close-project',
    'undo',
    'redo',
    'duplicate',
    'delete',
    'select-all',
    'add-rectangle',
    'add-circle',
    'draw-polygon',
    'add-hole',
    'projection',
    'add-module',
    'module-from-selection',
    'duplicate-module',
    'import-svg',
    'import-image',
    'add-material',
    'view-3d',
    'view-2d',
    'view-split',
    'fit',
    'camera-save',
    'production-panel',
    'pack',
    'preflight',
    'production-export',
    'calibration',
    'export-svg',
    'export-bom',
    'export-glb',
    'export-png',
    'tutorial',
    'help',
  ]) {
    assert.ok(actions.includes(action), `missing original action ${action}`);
  }
  assert.equal(await page.locator('.kap-menubar-items [data-action=projection]').count(), 1);
  assert.ok(!actions.some((a) => ['add-tab', 'add-slot', 'connect-pair'].includes(a)));
  checks.push('插舌与开槽入口统一，原生窗口区域保持原位');

  await top('file').click();
  assert.equal(await openCount(), 1);
  await top('edit').hover();
  assert.equal(await top('edit').getAttribute('aria-expanded'), 'true');
  assert.equal(await top('file').getAttribute('aria-expanded'), 'false');
  await top('parts').click();
  assert.equal(await openCount(), 1);
  assert.equal(await top('parts').getAttribute('aria-expanded'), 'true');
  checks.push('一级互斥，悬停切换后点击保持正确展开');
  const partsPanel = await panelFor(top('parts'));
  const createBranch = partsPanel.locator('[data-submenu="新建零件"]');
  await createBranch.hover();
  const createPanel = await panelFor(createBranch);
  await createPanel.waitFor({ state: 'visible' });
  const previousParts = await page.evaluate(
    () =>
      window.kapEditor.state.projects.find((p) => p.id === window.kapEditor.state.activeProjectId).parts
        .length,
  );
  await createPanel.locator('[data-action="add-rectangle"]').click();
  await page.waitForSelector('#form-dialog[open]');
  assert.equal(await page.locator('#dialog-title').textContent(), '新建矩形卡纸');
  assert.equal(await openCount(), 0);
  assert.equal(await page.locator('.kap-menu-panel:visible').count(), 0);
  await page.locator('#dialog-cancel').click();
  assert.equal(
    await page.evaluate(
      () =>
        window.kapEditor.state.projects.find((p) => p.id === window.kapEditor.state.activeProjectId).parts
          .length,
    ),
    previousParts,
  );
  checks.push('二级鼠标选择触发真实新建对话框，取消不创建零件');

  await top('parts').click();
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator(':focus').getAttribute('data-submenu'), '新建零件');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator(':focus').getAttribute('data-action'), 'add-rectangle');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await page.locator(':focus').getAttribute('data-submenu'), '新建零件');
  assert.equal(await createBranch.getAttribute('aria-expanded'), 'false');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#form-dialog[open]');
  assert.equal(await page.locator('#dialog-title').textContent(), '新建圆形卡纸');
  await page.locator('#dialog-fields [name="name"]').fill('菜单键盘测试零件');
  await page.locator('#dialog-fields [name="radius"]').fill('12');
  await page.locator('#dialog-form button[type="submit"]').click();
  await page.waitForFunction(
    (count) =>
      window.kapEditor.state.projects.find((p) => p.id === window.kapEditor.state.activeProjectId).parts
        .length ===
      count + 1,
    previousParts,
  );
  checks.push('方向键进入/返回二级，Enter执行真实圆形创建');

  await top('file').click();
  await page.locator('#dirty-status').click();
  assert.equal(await openCount(), 0);
  await top('file').click();
  await page.keyboard.press('Escape');
  assert.equal(await openCount(), 0);
  assert.equal(await page.locator(':focus').getAttribute('data-kap-menu'), 'file');
  await top('file').click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Tab');
  assert.equal(await openCount(), 0);
  checks.push('外部点击、Esc、Tab关闭菜单，Esc恢复标题焦点');

  // Headless Chromium keeps tabs logically focused. Deliver its lifecycle event
  // to the real installed listener; the remaining interactions use real clicks.
  await top('file').click();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  assert.equal(await openCount(), 0);
  checks.push('窗口失焦生命周期事件关闭');

  await top('file').click();
  const filePanel = await panelFor(top('file'));
  await filePanel.locator('[data-submenu="导入"]').hover();
  const importPanel = await panelFor(filePanel.locator('[data-submenu="导入"]'));
  assert.equal(await importPanel.locator('[data-action]').count(), 3);
  await filePanel.locator('[data-submenu="导出"]').hover();
  assert.equal(await importPanel.isVisible(), false);
  const exportPanel = await panelFor(filePanel.locator('[data-submenu="导出"]'));
  assert.deepEqual(
    await exportPanel.locator('[data-action]').evaluateAll((nodes) => nodes.map((n) => n.dataset.action)),
    [
      'save-json',
      'export-sheet',
      'export-svg',
      'export-bom',
      'export-glb',
      'export-png',
      'export-video',
      'tutorial',
      'production-export',
    ],
  );
  await fs.mkdir('tmp', { recursive: true });
  await page.screenshot({ path: 'tmp/menu-check-open.png' });
  checks.push('文件导入/导出二级完整，兄弟子菜单互斥');

  await page.setViewportSize({ width: 520, height: 820 });
  await top('parts').click();
  await createBranch.hover();
  const bounds = await createPanel.boundingBox();
  assert.ok(
    bounds &&
      bounds.x >= 5 &&
      bounds.y >= 5 &&
      bounds.x + bounds.width <= 515 &&
      bounds.y + bounds.height <= 815,
  );
  assert.equal(await createPanel.getAttribute('data-side'), 'left');
  await page.screenshot({ path: 'tmp/menu-check-narrow.png' });
  await page.keyboard.press('Escape');
  checks.push('窄窗口二级自动向左展开，保持视口内');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: checks.length, checks, errors }, null, 2));
} catch (error) {
  await fs.mkdir('tmp', { recursive: true });
  await page.screenshot({ path: 'tmp/menu-check-failed.png' });
  throw error;
} finally {
  await browser.close();
}
