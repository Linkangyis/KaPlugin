// Compare stable UI at the same viewport using two offline builds on the same machine.
import { preview } from 'vite';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
const [outDir = 'dist', folder = 'tmp/dialog-parity', reference] = process.argv.slice(2);
await fs.mkdir(folder, { recursive: true });
const server = await preview({
  configFile: false,
  build: { outDir },
  preview: { host: '127.0.0.1', port: 0, strictPort: false },
});
const browser = await chromium.launch({
  channel: 'msedge',
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1520, height: 960 }, deviceScaleFactor: 1 });
const errors = [];
const report = {};
page.on('pageerror', (error) => errors.push(error.message));
const action = async (name) =>
  page
    .locator('.kap-menubar-items [data-action="' + name + '"]')
    .first()
    .evaluate((el) => el.click());
const exec = (name, args) => page.evaluate(([n, a]) => window.kapEditor.execute(n, a), [name, args]);
const root = page.locator('dialog[open]').last();
async function capture(name) {
  await root.waitFor();
  await page.mouse.move(2, 2);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  const details = await root.evaluate((el) => {
    const metric = (node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      const s = getComputedStyle(node);
      return [
        node.tagName,
        node.id || node.getAttribute('name') || '',
        x,
        y,
        width,
        height,
        s.color,
        s.backgroundColor,
        s.fontSize,
        s.padding,
        node.disabled ?? false,
      ];
    };
    return {
      rect: metric(el),
      modal: el.matches(':modal'),
      title: el.querySelector('header')?.innerText,
      focus:
        document.activeElement?.getAttribute('name') ||
        document.activeElement?.id ||
        document.activeElement?.tagName,
      controls: [...el.querySelectorAll('header,footer,button,input,select,textarea')]
        .filter((n) => n.getClientRects().length)
        .map(metric),
    };
  });
  const png = await root.screenshot({
    animations: 'disabled',
    caret: 'hide',
    // A fractional dialog origin includes one row of the live viewport in a screenshot.
    // Stabilize the background only, keeping all controls and preview canvases visible.
    style: '.editor-app canvas { visibility: hidden !important; }',
    path: path.join(folder, name + '.png'),
  });
  report[name] = { ...details, hash: createHash('sha256').update(png).digest('hex') };
  console.log(name, details.rect.slice(2, 6), details.focus, report[name].hash.slice(0, 10));
}
async function escape() {
  await page.keyboard.press('Escape');
  await root.waitFor({ state: 'hidden' });
}
try {
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator('#ext-center').waitFor();
  const { id: projectId } = await exec('kap_project_create', { name: '弹窗体验对照' });
  await action('add-rectangle');
  await capture('rectangle');
  await root.locator('input[name=name]').fill('测试板');
  await root.locator('[type=submit]').click();
  await page.waitForFunction(() => window.kapEditor.engine.activeProject.parts.length === 1);
  await action('add-circle');
  await capture('circle');
  await escape();
  assert.equal(await page.evaluate(() => window.kapEditor.engine.activeProject.parts.length), 1);
  await page.locator('#connection-status').click();
  await capture('tools');
  await escape();
  await page.keyboard.press('Control+,');
  await page.locator('.application-settings').waitFor();
  await capture('settings');
  await escape();
  await page.locator('#ext-center').click();
  await page.locator('.kext-center').waitFor();
  await capture('extensions');
  await escape();
  await action('export-png');
  await page.locator('#image-export-dialog').waitFor();
  await capture('image');
  await root.locator('[name=format]').selectOption('jpeg');
  assert.ok(await root.locator('[name=quality]').isEnabled());
  await capture('jpeg');
  await escape();
  await action('new-gear');
  await root.locator('.mc-dialog-body').waitFor();
  await root.locator('button[type=submit]:enabled').first().waitFor();
  await capture('gear');
  await escape();
  await action('new-g2-rack');
  await root.locator('.g2-fields').waitFor();
  await root.locator('button[type=submit]:enabled').first().waitFor();
  await capture('rack');
  await escape();
  await action('close-project');
  await page.locator('.save-confirmation').waitFor();
  await capture('save');
  await escape();
  assert.equal(await page.evaluate(() => window.kapEditor.engine.activeProject.id), projectId);
  await action('projection-example');
  await page.locator('.pj-dialog [data-do=apply]:enabled').waitFor();
  await capture('projection');
  await escape();
  // Use the real property panels on a fixed fixture, normalize only per-run object IDs.
  const proj = await page.evaluate(() => window.kapEditor.engine.activeProject);
  const [a, b] = proj.parts;
  await exec('kap_projection_apply', {
    projectId: proj.id,
    partA: a.id,
    partB: b.id,
    connect: true,
    expectedRevision: proj.revision,
  });
  await exec('kap_module_create', { projectId: proj.id, name: '试装组件', partIds: [a.id, b.id] });
  await exec('kap_selection_set', { projectId: proj.id, partIds: [a.id] });
  for (const tab of [
    'part',
    'profile',
    'module',
    'joint',
    'texture',
    'material',
    'step',
    'production',
    'project',
  ]) {
    await page.locator('.right-tabs [data-right="' + tab + '"]').evaluate((el) => el.click());
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    const panel = page.locator('#properties');
    const content = await panel.evaluate((root) => {
      const scrub = (s) =>
        s
          .replace(/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/gi, '<id>')
          .replace(/blob:http[^"]+/g, 'blob:<image>');
      const items = Array.from(root.querySelectorAll('button,input,select,textarea')).map((el) => {
        const { width, height, x, y } = el.getBoundingClientRect();
        return [
          el.tagName,
          el.name,
          el.type,
          el.dataset.action,
          el.disabled,
          el.checked,
          scrub(el.value ?? ''),
          x,
          y,
          width,
          height,
        ];
      });
      return { text: scrub(root.innerText), items };
    });
    assert.ok(content.items.length > 0, tab);
    report['panel-' + tab] = JSON.parse(JSON.stringify(content));
    console.log(tab, content.items.length + ' controls');
  }
  assert.deepEqual(errors, []);
  await fs.writeFile(path.join(folder, 'metrics.json'), JSON.stringify(report, null, 2));
  if (reference) {
    const base = JSON.parse(await fs.readFile(path.join(reference, 'metrics.json'), 'utf8'));
    const different = Object.keys(base).filter((k) => base[k].hash !== report[k]?.hash);
    console.log('Pixel differences:', different);
    assert.deepEqual(report, base);
  }
} finally {
  await browser.close();
  server.httpServer.closeAllConnections();
  server.httpServer.close();
}
