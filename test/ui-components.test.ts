import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { build } from 'esbuild';
import { actionButton, escapeHtml, field, select } from '../src/ui/fields';

test('field components encode dynamic content and preserve explicit numeric steps', () => {
  const unsafe = 'A " <x> & B';
  assert.equal(escapeHtml(unsafe), 'A &quot; &lt;x&gt; &amp; B');
  assert.equal(field(unsafe, 'width', '9', 'number', 'step="1"').match(/step=/g)?.length, 1);
  assert.match(field('宽度', 'width', 9), /step="any"/);
  assert.match(select('选项', 'id', unsafe, [[unsafe, unsafe]]), /&amp; B" selected>/);
  assert.ok(!actionButton('edit', unsafe, unsafe).includes('<x>'));
});

test('prompts preserve Enter, replacement, stale-source and cancel behavior, save failure can retry', async () => {
  // Bundle the real dialog modules in memory. There is no dev-server or HMR socket in this fixture.
  const bundle = await build({
    stdin: {
      contents: `
     export * from './src/ui/form-dialog'
     export * from './src/ui/dialog'
     export * from './src/editor/save-confirmation'
   `,
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    format: 'iife',
    globalName: 'dialogKit',
    bundle: true,
    write: false,
    outfile: 'tmp/components.js',
    loader: { '.ico': 'dataurl' },
  });
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setContent('<!doctype html><html><body></body></html>');
    for (const file of bundle.outputFiles) {
      if (file.path.endsWith('.css')) {
        await page.addStyleTag({ content: file.text });
      }
      if (file.path.endsWith('.js')) {
        await page.addScriptTag({ content: file.text });
      }
    }
    await page.addScriptTag({ content: 'window.__name = value => value;' });
    const results = await page.evaluate(async () => {
      const { formDialog, formDialogMarkup, inspectorDialog, dialogHeader, confirmSave } = (window as any)
        .dialogKit;
      document.body.innerHTML = formDialogMarkup;
      const dialog = document.querySelector('dialog')!;
      const controller = formDialog(dialog);
      const input = '<input type="text" name="name" value="原值">';
      const replaced = controller.ask('first', input);
      const stale = controller.ask('second', input, { canSubmit: () => false });
      dialog.querySelector('form')!.requestSubmit();
      const closed = controller.ask('third', input);
      dialog.querySelector<HTMLButtonElement>('#dialog-cancel')!.click();
      const states: boolean[] = [];
      let releases = 0;
      const inspector = inspectorDialog({
        className: 'probe',
        html: dialogHeader('<test>'),
        onDispose: () => releases++,
        onOpenChange: (value: boolean) => states.push(value),
      });
      inspector.show();
      inspector.element.querySelector('button').click();
      inspector.close();
      const w = window as any;
      w.enter = controller.ask('fourth', input);
      w.retry = () => {
        w.saves = 0;
        w.changes = [];
        w.result = confirmSave({
          title: '有改动',
          message: '是否保存',
          saveLabel: '保存',
          discardLabel: '放弃',
          onPending: (v: boolean) => w.changes.push(v),
          save: async () => {
            w.saves++;
            if (w.saves === 1) {
              throw Error('示例写入失败');
            }
            if (w.saves === 2) {
              return false;
            }
            return new Promise((resolve) => {
              w.complete = resolve;
            });
          },
          discard: async () => {
            throw Error('unexpected discard');
          },
        });
      };
      return [await replaced, await stale, await closed, states, releases, inspector.signal.aborted];
    });
    assert.deepEqual(results, [null, null, null, [true, false], 1, true]);
    const input = page.locator('#dialog-fields input');
    await input.fill('新值');
    await input.press('Enter');
    assert.deepEqual(await page.evaluate(() => (window as any).enter), { name: '新值' });
    await page.evaluate(() => (window as any).retry());
    const save = page.locator('[data-choice=save]');
    const message = page.locator('.save-confirmation p');
    await save.click();
    assert.match(await message.innerText(), /示例写入失败/);
    await save.click();
    assert.match(await message.innerText(), /已取消/);
    await save.click();
    await page.keyboard.press('Escape');
    assert.ok(await save.isVisible());
    assert.ok(await save.isDisabled());
    assert.ok(await page.locator('[data-choice=cancel]').isDisabled());
    await page.evaluate(() => (window as any).complete(true));
    assert.equal(await page.evaluate(() => (window as any).result), true);
    assert.deepEqual(await page.evaluate(() => (window as any).changes), [true, false]);
    assert.equal(await page.locator('dialog[open]').count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
