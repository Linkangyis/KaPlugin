import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser = await chromium.launch({
  headless: true,
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
});
const page = await browser.newPage({ viewport: { width: 1440, height: 940 } });
await page.goto('http://127.0.0.1:4183/', { waitUntil: 'networkidle' });
await page.locator('#startup-loading').waitFor({ state: 'detached' });
await page.evaluate(() => {
  document.querySelector('.native-controls').hidden = false;
  window.dispatchEvent(new CustomEvent('kap-host-window-state', { detail: { maximized: false } }));
});
const bounds = await page.locator('.native-controls button svg').evaluateAll((icons) =>
  icons.map((icon) => {
    const r = icon.getBoundingClientRect();
    const b = icon.parentElement.getBoundingClientRect();
    return {
      w: r.width,
      h: r.height,
      cx: r.x + r.width / 2,
      cy: r.y + r.height / 2,
      bx: b.x + b.width / 2,
      by: b.y + b.height / 2,
    };
  }),
);
assert.equal(bounds.length, 3);
for (const r of bounds) {
  assert.equal(r.w, 12);
  assert.equal(r.h, 12);
  assert.ok(Math.abs(r.cx - r.bx) < 0.01);
  assert.ok(Math.abs(r.cy - r.by) < 0.01);
}
assert.ok(bounds.every((r) => r.cy === bounds[0].cy));
await page.locator('.menu-bar').screenshot({ path: 'tmp/window-controls.png' });
await page.evaluate(() =>
  window.dispatchEvent(new CustomEvent('kap-host-window-state', { detail: { maximized: true } })),
);
assert.equal(await page.locator('.native-controls [data-window="restore"]').count(), 1);
assert.equal(await page.locator('.native-controls [data-window="restore"] svg rect').count(), 1);
console.log(
  'PASS: all 3 caption icons are 12px, geometrically centered at the same Y; maximize changes to restore.',
);
await browser.close();
