import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const browser = await chromium.launch({
  headless: true,
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
});
const page = await browser.newPage({ viewport: { width: 1440, height: 940 } });
await page.goto('http://127.0.0.1:4183/', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.kapEditor?.state.projects.length === 1);
await page.locator('.document-tab-add').click();
await page.locator('#dialog-fields [name="name"]').fill('测试玩具');
await page.locator('#dialog-form button[type="submit"]').click();
await page.waitForFunction(() => window.kapEditor.state.projects.length === 2);
const initial = await page.evaluate(() => window.kapEditor.state);
assert.match(await page.locator('.document-tab.active').textContent(), /测试玩具\.kaproj/);
await page.locator('.document-tab.active .document-tab-close').click();
await page.waitForSelector('.save-confirmation[open]');
await page.locator('.save-confirmation [data-choice="cancel"]').click();
assert.equal(await page.evaluate(() => window.kapEditor.state.projects.length), 2);
await page.locator('.document-tab.active .document-tab-close').click();
await page.locator('.save-confirmation [data-choice="discard"]').click();
await page.waitForFunction(() => window.kapEditor.state.projects.length === 1);
assert.equal(await page.evaluate(() => window.kapEditor.state.activeProjectId), initial.projects[0].id);
await fs.mkdir('tmp', { recursive: true });
await page.locator('.document-bar').screenshot({ path: 'tmp/document-tabs.png' });
console.log(
  'PASS: reference-style tabs, + creates, close can cancel/discard, active project restores correctly.',
);
await browser.close();
