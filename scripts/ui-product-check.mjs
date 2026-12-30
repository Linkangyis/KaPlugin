import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import JSZip from 'jszip';
const browser = await chromium.launch({
  headless: true,
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, acceptDownloads: true });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto('http://127.0.0.1:4183/', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.kapEditor?.state.projects.length);
const current = () =>
  page.evaluate(() =>
    window.kapEditor.state.projects.find((p) => p.id === window.kapEditor.state.activeProjectId),
  );
await page.locator('.empty-overlay [data-action="add-rectangle"]').click();
await page.locator('#dialog-fields [name="name"]').fill('手工编辑玩具墙片');
await page.locator('#dialog-fields [name="width"]').fill('80');
await page.locator('#dialog-fields [name="height"]').fill('60');
await page.locator('#dialog-form button[type="submit"]').click();
await page.waitForFunction(() => window.kapEditor.state.selection.length === 1);
const p = await current();
assert.equal(p.parts.length, 1);
await page.locator('#properties [name="width"]').fill('95');
await page.locator('#properties form button[type="submit"]').click();
await page.waitForFunction(() => {
  const p = window.kapEditor.state.projects.find((p) => p.id === window.kapEditor.state.activeProjectId);
  return (
    Math.max(...p.parts[0].outline.map((v) => v[0])) - Math.min(...p.parts[0].outline.map((v) => v[0])) === 95
  );
});
await page.locator('.tool-rail [data-action="add-hole"]').click();
await page.locator('#dialog-fields [name="y"]').fill('0');
await page.locator('#dialog-fields [name="width"]').fill('18');
await page.locator('#dialog-fields [name="depth"]').fill('14');
await page.locator('#dialog-form button[type="submit"]').click();
await page.waitForFunction(() => window.kapEditor.engine.activeProject.parts[0].holes.length === 1);
const good = await current();
await page.locator('#properties textarea[name="outline"]').fill('[[0,0],[30,30],[0,30],[30,0]]');
await page.locator('#properties form button[type="submit"]').click();
await page.waitForTimeout(200);
assert.equal((await current()).revision, good.revision);
assert.match(await page.locator('#toast').textContent(), /轮廓|相交|面积|闭合/);
await page.locator('[data-right="part"]').click();
await page.locator('.document-bar [data-action="undo"]').click();
await page.waitForFunction(() => window.kapEditor.engine.activeProject.parts[0].holes.length === 0);
await page.locator('.document-bar [data-action="redo"]').click();
await page.waitForFunction(() => window.kapEditor.engine.activeProject.parts[0].holes.length === 1);
await page.locator('#mode-split').click();
await page.locator('[data-right="material"]').click();
await page.locator('#properties [name="type"]').selectOption('brick');
await page.locator('#properties form button[type="submit"]').click();
await page.waitForTimeout(200);
await page.locator('.timeline [data-action="add-step"]').click();
await page.locator('#dialog-fields [name="name"]').fill('装入墙片');
await page.locator('#dialog-form button[type="submit"]').click();
await page.waitForFunction(() => window.kapEditor.engine.activeProject.steps.length === 1);
await page.locator('.timeline [data-action="assemble"]').click();
await page.locator('[data-right="production"]').click();
await page.locator('#properties [name="sheetWidth"]').fill('210');
await page.locator('#properties [name="sheetHeight"]').fill('148');
await page.locator('#properties [name="printDpi"]').fill('150');
await page.locator('#properties form button[type="submit"]').click();
await page.locator('#properties [data-action="pack"]').click();
await page.waitForSelector('#output-dialog[open]');
await page.locator('#output-close').click();
const saveEvent = page.waitForEvent('download');
await page.locator('.document-bar [data-action="save"]').click();
const saved = await saveEvent;
await fs.mkdir('tmp/ui-output', { recursive: true });
await saved.saveAs('tmp/ui-output/manual.kaproj');
const parsed = await JSZip.loadAsync(await fs.readFile('tmp/ui-output/manual.kaproj'));
const doc = JSON.parse(await parsed.file('project.json').async('string'));
assert.equal(doc.parts[0].name, '手工编辑玩具墙片');
assert.equal(doc.parts[0].holes.length, 1);
assert.equal(doc.steps.length, 1);
assert.ok(doc.layout.placements.length === 1);
const productionEvent = page.waitForEvent('download', { timeout: 120000 });
await page.locator('.document-bar [data-action="production-export"]').click();
const production = await productionEvent;
await production.saveAs('tmp/ui-output/manual-production.zip');
const zip = await JSZip.loadAsync(await fs.readFile('tmp/ui-output/manual-production.zip'));
assert.ok(zip.file('print-front.pdf'));
assert.ok(zip.file('print-back.pdf'));
assert.ok(zip.file('tutorial/assembly.pdf'));
assert.ok(zip.file('sheets/001/CUT.dxf'));
await page.locator('#mode-3d').click();
await page.screenshot({ path: 'tmp/ui-output/manual-editor.png' });
assert.deepEqual(errors, []);
console.log(
  'PASS: hand-authored product, dimensions, true hole, invalid outline rollback, undo/redo, material, step, split view, manufacturing settings, layout, project ZIP and complete production ZIP.',
);
await browser.close();
