import { chromium } from 'playwright';
import fs from 'node:fs/promises';
const browser = await chromium.launch({
  headless: true,
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1512, height: 982 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') {
    errors.push(m.text());
  }
});
await page.goto('http://127.0.0.1:4183/', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.kapEditor?.state.projects.length > 0);
await fs.mkdir('tmp', { recursive: true });
await page.screenshot({ path: 'tmp/editor-empty.png' });
await page.locator('.empty-overlay [data-action="example"]').click();
await page.waitForFunction(
  () =>
    window.kapEditor.state.projects.find((p) => p.id === window.kapEditor.state.activeProjectId)?.parts
      .length === 31,
);
await page.waitForTimeout(600);
await page.screenshot({ path: 'tmp/editor-example.png' });
await page.locator('[data-part="ruin_P06"]').click();
await page.locator('#mode-split').click();
await page.waitForTimeout(350);
await page.screenshot({ path: 'tmp/editor-split.png' });
await page.locator('[data-right="production"]').click();
await page.locator('#properties [data-action="pack"]').click();
await page.waitForTimeout(400);
await page.screenshot({ path: 'tmp/editor-layout.png' });
console.log(
  JSON.stringify({ errors, tools: await page.evaluate(() => window.kapEditor.catalog.length) }, null, 2),
);
await browser.close();
