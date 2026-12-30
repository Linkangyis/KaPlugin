import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const browser = await chromium.launch({
  headless: true,
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
});
const page = await browser.newPage({ viewport: { width: 1440, height: 940 } });
await fs.mkdir('tmp', { recursive: true });
await page.route('**/src/main.ts*', async (route) => {
  await new Promise((r) => setTimeout(r, 3000));
  await route.continue();
});
await page.goto('http://127.0.0.1:4183/', { waitUntil: 'commit' });
await page.locator('#startup-loading').waitFor({ state: 'visible' });
await page.waitForTimeout(150);
assert.match(await page.locator('#startup-message').textContent(), /载入|初始化|恢复|准备/);
await page.screenshot({ path: 'tmp/startup-loading.png' });
await page.waitForFunction(() => window.kapEditor?.state.projects.length);
await page.locator('#startup-loading').waitFor({ state: 'detached', timeout: 15000 });
assert.equal(await page.locator('.document-tab').count(), 1);
const failed = await browser.newPage();
await failed.route(/\/src\/main\.ts(?:\?|$)/, (route) => route.abort());
await failed.goto('http://127.0.0.1:4183/', { waitUntil: 'networkidle' });
await failed.locator('#startup-loading.is-error').waitFor({ timeout: 5000 });
assert.ok(await failed.locator('#startup-retry').isVisible());
const reduced = await browser.newPage({ reducedMotion: 'reduce' });
await reduced.route(/\/src\/main\.ts(?:\?|$)/, async (route) => {
  await new Promise((r) => setTimeout(r, 2000));
  await route.continue();
});
await reduced.goto('http://127.0.0.1:4183/', { waitUntil: 'commit' });
await reduced.locator('.startup-mark span').first().waitFor();
assert.equal(
  await reduced
    .locator('.startup-mark span')
    .first()
    .evaluate((el) => getComputedStyle(el).animationName),
  'none',
);
await reduced.locator('#startup-loading').waitFor({ state: 'detached' });
console.log(
  'PASS: branded startup visible before editor module, ready fade/removal, load failure retry, reduced-motion support.',
);
await browser.close();
