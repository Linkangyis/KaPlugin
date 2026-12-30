/** Isolated real-browser checks for the modeless floating windows; never touches user workspace storage. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'tmp', 'dialog-check');
const report = { startedAt: new Date().toISOString(), passed: false, checks: [], browserErrors: [] };
const check = (name, details = {}) => {
  report.checks.push({ name, passed: true, ...details });
  console.log(`PASS ${name}`);
};
const fixture = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/src/editor/style.css"><style>
body{background:#356c80} .menu-bar{position:fixed;left:0;right:0;top:0;height:28px;z-index:50}
#background-action{position:fixed;left:20px;top:60px;width:150px;height:50px;background:#e8c260;color:#12212a}
#untouched{position:fixed;left:15px;top:150px;width:120px;height:110px;background:repeating-linear-gradient(45deg,#4bd38a 0 10px,#5599e0 10px 20px)}
</style></head><body><nav class="menu-bar">主菜单 / 原生窗口按钮</nav><button id="background-action">主画布交互</button><div id="untouched"></div>
<dialog id="form-dialog"><form id="dialog-form" method="dialog"><header><b id="dialog-title">可拖动属性</b><button type="button" id="dialog-x">×</button></header><div id="dialog-fields"><label class="field"><span>名称</span><input name="name" value="测试片件"></label><p>标题在 form 内；按 Esc 取消而不提交。</p></div><footer><button type="button" id="dialog-cancel">取消</button><button id="dialog-submit" type="submit">确定</button></footer></form></dialog>
<dialog id="output-dialog"><header><b>可拖动输出</b><button id="output-close">×</button></header><div id="output-body"><p>直接 header；背景画布可继续操作。</p><div style="height:170px;background:#3f5668">浮动输出内容</div></div></dialog>
<script type="module">
import {installFloatingDialog,showFloatingDialog} from '/src/editor/floating-dialogs.ts';
const form=document.querySelector('#form-dialog'),out=document.querySelector('#output-dialog');
window.formDispose=installFloatingDialog(form);window.outputDispose=installFloatingDialog(out);window.sameInstall=window.formDispose===installFloatingDialog(form);
window.dialogAPI={installFloatingDialog,showFloatingDialog};window.backgroundClicks=0;window.submissions=0;window.cancellations=0;window.outputCancellations=0;window.backgroundEscapes=0;window.promptResult='pending';window.preventCancel=false;
document.querySelector('#background-action').onclick=()=>window.backgroundClicks++;
document.addEventListener('keydown',e=>{if(e.key==='Escape')window.backgroundEscapes++;});
window.startAsk=()=>{window.promptResult='pending';showFloatingDialog(form);return new Promise(resolve=>{const done=v=>{form.close();window.promptResult=v;resolve(v);};document.querySelector('#dialog-form').onsubmit=e=>{e.preventDefault();window.submissions++;done({name:new FormData(e.currentTarget).get('name')});};document.querySelector('#dialog-cancel').onclick=document.querySelector('#dialog-x').onclick=()=>done(null);form.oncancel=e=>{window.cancellations++;if(window.preventCancel){e.preventDefault();return;}window.promptResult=null;resolve(null);};});};
window.openOutput=()=>showFloatingDialog(out);out.oncancel=()=>window.outputCancellations++;document.querySelector('#output-close').onclick=()=>out.close();
window.ready=true;
</script></body></html>`;
const server = await createServer({
  root,
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, strictPort: true },
  plugins: [
    {
      name: 'dialog-check-fixture',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url?.split('?')[0] !== '/__dialog_check') {
            return next();
          }
          res.setHeader('Content-Type', 'text/html;charset=utf-8');
          res.end(fixture);
        });
      },
    },
  ],
});
let browser;
try {
  await fs.mkdir(output, { recursive: true });
  await server.listen();
  const address = server.httpServer.address();
  const origin = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (error) => report.browserErrors.push(error.message));
  await page.goto(`${origin}/__dialog_check`);
  await page.waitForFunction(() => window.ready);
  const form = page.locator('#form-dialog');
  const out = page.locator('#output-dialog');
  const settle = () =>
    page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
  const startAsk = async () => {
    await page.evaluate(() => {
      void window.startAsk();
    });
    await settle();
  };
  const drag = async (locator, dx, dy) => {
    const rect = await locator.boundingBox();
    await page.mouse.move(rect.x + 70, rect.y + 18);
    await page.mouse.down();
    await page.mouse.move(rect.x + 70 + dx, rect.y + 18 + dy, { steps: 8 });
    await page.mouse.up();
    await settle();
    return locator.boundingBox();
  };
  const untouchedBefore = await page.screenshot({ clip: { x: 20, y: 155, width: 105, height: 90 } });

  await startAsk();
  const initial = await form.boundingBox();
  const appearance = await form.evaluate((el) => ({
    modal: el.matches(':modal'),
    position: getComputedStyle(el).position,
    backdrop: getComputedStyle(el, '::backdrop').backgroundColor,
    blur: getComputedStyle(el, '::backdrop').backdropFilter,
    ariaModal: el.getAttribute('aria-modal'),
  }));
  assert.equal(appearance.modal, false);
  assert.equal(appearance.position, 'fixed');
  assert.equal(appearance.blur, 'none');
  assert.equal(appearance.backdrop, 'rgba(0, 0, 0, 0)');
  assert.equal(appearance.ariaModal, 'false');
  assert.ok(Math.abs(initial.x - (1440 - initial.width) / 2) < 2);
  assert.ok(Math.abs(initial.y - (900 - initial.height) / 2) < 2);
  assert.equal(await page.evaluate(() => window.sameInstall), true);
  const untouchedAfter = await page.screenshot({ clip: { x: 20, y: 155, width: 105, height: 90 } });
  assert.ok(
    untouchedBefore.equals(untouchedAfter),
    'Outside pixels changed: a mask, darkening, or blur was introduced',
  );
  check('opens explicitly centered as modeless, with identical unshaded outside pixels', {
    initial,
    appearance,
  });

  await page.locator('#background-action').click();
  assert.equal(await page.evaluate(() => window.backgroundClicks), 1);
  assert.equal(await form.evaluate((el) => el.open), true);
  check('background controls remain interactive and outside clicks do not dismiss the prompt');

  const moved = await drag(form, 170, -70);
  assert.ok(moved.x - initial.x > 150);
  assert.ok(initial.y - moved.y > 50);
  assert.equal(await page.evaluate(() => window.submissions), 0);
  check('nested form header drag changes real window coordinates without submitting', { moved });

  await page.evaluate(() => window.openOutput());
  await settle();
  assert.equal(await out.evaluate((el) => el.matches(':modal')), false);
  const outputBefore = await out.boundingBox();
  const outputAfter = await drag(out, -90, 90);
  assert.ok(Math.abs(outputAfter.x - outputBefore.x) > 70);
  assert.ok(Math.abs(outputAfter.y - outputBefore.y) > 70);
  check('output dialog with a direct header also drags', { outputBefore, outputAfter });

  const formRect = await form.boundingBox();
  await page.mouse.click(formRect.x + 70, formRect.y + 18);
  const z = await page.evaluate(() => ({
    form: +document.querySelector('#form-dialog').style.zIndex,
    output: +document.querySelector('#output-dialog').style.zIndex,
  }));
  assert.ok(z.form > z.output);
  await page.keyboard.press('Escape');
  await settle();
  assert.equal(await form.evaluate((el) => el.open), false);
  assert.equal(await out.evaluate((el) => el.open), true);
  assert.deepEqual(
    await page.evaluate(() => ({
      result: window.promptResult,
      submits: window.submissions,
      cancels: window.cancellations,
      escapedCanvas: window.backgroundEscapes,
    })),
    { result: null, submits: 0, cancels: 1, escapedCanvas: 0 },
  );
  await page.keyboard.press('Escape');
  assert.equal(await out.evaluate((el) => el.open), false);
  check(
    'activation raises the window; Esc cancels only the top ask without submitting or reaching the canvas',
  );

  await startAsk();
  const reopened = await form.boundingBox();
  assert.ok(Math.abs(reopened.x - moved.x) < 2);
  assert.ok(Math.abs(reopened.y - moved.y) < 2);
  await page.locator('#dialog-x').click();
  await settle();
  assert.equal(await form.evaluate((el) => el.open), false);
  assert.equal(await page.evaluate(() => window.promptResult), null);
  check('reopening remembers the dragged position and the existing close button still cancels');

  await startAsk();
  await page.evaluate(() => {
    window.preventCancel = true;
  });
  await page.keyboard.press('Escape');
  assert.equal(await form.evaluate((el) => el.open), true);
  await page.evaluate(() => {
    window.preventCancel = false;
  });
  await page.locator('#dialog-cancel').click();
  assert.equal(await form.evaluate((el) => el.open), false);
  check('cancel.preventDefault is respected; explicit cancel buttons retain their handler');

  await startAsk();
  await page.locator('#dialog-fields input').fill('确认编辑');
  await page.locator('#dialog-submit').click();
  assert.deepEqual(
    await page.evaluate(() => ({ submits: window.submissions, result: window.promptResult })),
    { submits: 1, result: { name: '确认编辑' } },
  );
  check('form controls and explicit submit remain functional');

  await startAsk();
  await drag(form, -3000, -3000);
  const upper = await form.boundingBox();
  assert.ok(upper.x >= 7);
  assert.ok(upper.y >= 31, 'Window covered the native menu/control strip');
  await drag(form, 5000, 5000);
  const lower = await form.boundingBox();
  assert.ok(lower.x + lower.width <= 1433);
  assert.ok(lower.y + lower.height <= 893);
  check('dragging beyond each screen edge clamps and preserves the native menu strip', { upper, lower });

  await page.evaluate(() => window.openOutput());
  await page.setViewportSize({ width: 640, height: 420 });
  await settle();
  for (const locator of [form, out]) {
    const rect = await locator.boundingBox();
    assert.ok(rect.x >= 7 && rect.y >= 31);
    assert.ok(rect.x + rect.width <= 633);
    assert.ok(rect.y + rect.height <= 413);
  }
  await page.locator('#output-close').click();
  const resized = await form.boundingBox();
  await page.locator('#dialog-x').click();
  await startAsk();
  const resizedReopen = await form.boundingBox();
  assert.ok(Math.abs(resized.x - resizedReopen.x) < 2 && Math.abs(resized.y - resizedReopen.y) < 2);
  check('viewport resizing constrains both window sizes/positions and reopening stays reachable');
  await page.screenshot({ path: path.join(output, 'component-small-viewport.png') });

  // --app also exercises the actual product's ask()/showOutput() integration.
  if (process.argv.includes('--app')) {
    const app = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    app.on('pageerror', (error) => report.browserErrors.push(error.message));
    await app.goto(origin);
    await app.waitForFunction(() => window.kapEditor?.state.projects.length > 0);
    await app.locator('#startup-loading').waitFor({ state: 'detached' });
    const beforeCount = await app.evaluate(() => window.kapEditor.state.projects.length);
    await app.locator('.document-tab-add').click();
    const actualForm = app.locator('#form-dialog');
    await actualForm.waitFor({ state: 'visible' });
    assert.equal(await actualForm.evaluate((el) => el.matches(':modal')), false);
    const beforeDrag = await actualForm.boundingBox();
    await app.mouse.move(beforeDrag.x + 100, beforeDrag.y + 18);
    await app.mouse.down();
    await app.mouse.move(beforeDrag.x + 230, beforeDrag.y + 100, { steps: 6 });
    await app.mouse.up();
    const afterDrag = await actualForm.boundingBox();
    assert.ok(afterDrag.x - beforeDrag.x > 100);
    await app.keyboard.press('Escape');
    await actualForm.waitFor({ state: 'hidden' });
    assert.equal(await app.evaluate(() => window.kapEditor.state.projects.length), beforeCount);
    await app.locator('.tool-rail [data-action="help"]').click();
    const actualOutput = app.locator('#output-dialog');
    await actualOutput.waitFor({ state: 'visible' });
    assert.equal(await actualOutput.evaluate((el) => el.matches(':modal')), false);
    await app.screenshot({ path: path.join(output, 'app-floating-help.png') });
    await app.locator('#output-close').click();
    await actualOutput.waitFor({ state: 'hidden' });
    check('actual app new-project prompt drags and cancels without creation; help opens modeless and closes');
    await app.close();
  }

  assert.deepEqual(report.browserErrors, []);
  report.passed = true;
} catch (error) {
  report.error = { message: error.message, stack: error.stack };
  process.exitCode = 1;
  console.error(error);
} finally {
  report.finishedAt = new Date().toISOString();
  await fs.mkdir(output, { recursive: true });
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  await browser?.close();
  await server.close();
}
