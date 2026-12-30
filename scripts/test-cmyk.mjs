import { preview } from 'vite';
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import crypto from 'node:crypto';
const folder = 'tmp/cmyk-acceptance';
const packagePath = process.argv[2];
if (!packagePath) {
  throw Error('Pass the signed CMYK .kaext file');
}
const server = await preview({
  configFile: false,
  preview: { host: '127.0.0.1', port: 0, strictPort: false },
});
const browser = await chromium.launch({
  channel: 'msedge',
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1560, height: 976 }, acceptDownloads: true });
const errors = [];
page.on('pageerror', (error) => {
  console.log(error.message);
  errors.push(error.message);
});
const run = (name, args = {}) =>
  page.evaluate(([name, args]) => window.kapEditor.execute('kap_' + name, args), [name, args]);
const center = page.locator('.kext-center:visible');
const install = async (file) => {
  if (!(await center.count())) {
    await page.locator('#ext-center').click();
  }
  const chooser = page.waitForEvent('filechooser');
  await center.locator('.kext-header').getByRole('button', { name: '从文件安装' }).click();
  await (await chooser).setFiles(path.resolve(file));
  await center.getByText('授权并安装', { exact: true }).click();
};
const close = () => page.locator('#output-close:visible').click();
const installed = async (id) =>
  page.waitForFunction(
    async (id) =>
      (await window.kapEditor.execute('kap_extension_list', {})).extensions.some((e) => e.id === id),
    id,
  );
async function exportZip(projectId, name, formats) {
  const download = page.waitForEvent('download', { timeout: 0 });
  const data = await run('export_production', {
    projectId,
    includeTutorial: false,
    requiredFormats: formats,
  });
  if (!data.manifest) {
    throw Error(JSON.stringify(data).slice(0, 410));
  }
  const file = path.join(folder, name + '.zip');
  await (await download).saveAs(file);
  const zip = await JSZip.loadAsync(await fs.readFile(file), { checkCRC32: true });
  const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
  for (const f of manifest.files) {
    const payload = await zip.file(f.path).async('nodebuffer');
    assert.equal(f.sha256, crypto.createHash('sha256').update(payload).digest('hex'));
  }
  console.log(name, manifest.printing.variants, manifest.files.length);
  for (const s of manifest.sheets) {
    for (const side of ['front', 'back']) {
      assert.ok(zip.file(s[side + 'TIFF']));
      assert.ok(zip.file(s[side + 'PDF']));
      if (formats.includes('cmyk')) {
        assert.ok(zip.file(s.printVariants.cmyk[side]));
        const pdf = await zip
          .file(manifest.stocks.find((st) => st.stockId === s.stockId).printVariants.cmyk[side])
          .async('nodebuffer');
        assert.ok(pdf.includes('/ICCBased') && pdf.includes('/DeviceCMYK') && !pdf.includes('/DeviceRGB'));
      }
    }
  }
  return { manifest, zip };
}
try {
  await fs.mkdir(folder, { recursive: true });
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator('#ext-center').waitFor();
  const { projectId } = await run('load_example', { preset: 'projection' });
  const [a, b] = (await run('project_get', { projectId })).project.parts;
  const { revision } = await run('scene_query', { projectId });
  await run('projection_apply', {
    projectId,
    partA: a.id,
    partB: b.id,
    connect: true,
    expectedRevision: revision,
  });
  await run('manufacturing_set', {
    projectId,
    changes: { sheetWidth: 200, sheetHeight: 160, printDpi: 300 },
  });
  await run('layout_pack', { projectId });
  await assert.rejects(run('export_production', { projectId, requiredFormats: ['cmyk'] }));
  await install(packagePath);
  await installed('kaplugin.cmyk');
  await center.locator('.kext-tabs').getByText('设置', { exact: true }).click();
  await center.locator('.kext-profile').waitFor();
  await page.mouse.move(0, 0);
  await page.locator('#output-dialog').screenshot({ path: path.join(folder, 'profile.png') });
  assert.ok((await run('export_formats', { scope: 'production' })).formats.some((f) => f.id === 'cmyk'));
  assert.ok(!(await run('export_formats', { scope: 'sheet' })).formats.some((f) => f.id === 'cmyk'));
  assert.equal((await run('ext_kaplugin_cmyk_settings')).profile, 'FOGRA39L Coated');
  await close();
  const standard = await exportZip(projectId, 'coated', ['cmyk']);
  assert.equal(standard.manifest.printing.variants[0].profile.name, 'FOGRA39L Coated');
  if (process.argv[3]) {
    await page.locator('#ext-center').click();
    await center.locator('.kext-tabs').getByText('设置', { exact: true }).click();
    const choose = async (file) => {
      const chooser = page.waitForEvent('filechooser');
      await center.getByText('导入印厂 ICC…', { exact: true }).click();
      await (await chooser).setFiles(file);
    };
    await choose({ name: 'bad.icc', mimeType: 'application/vnd.iccprofile', buffer: Buffer.alloc(400) });
    await center.locator('.kext-feedback.error').waitFor();
    await choose(path.resolve(process.argv[3]));
    await center.locator('.kext-profile').filter({ hasText: '印厂配置' }).waitFor();
    await close();
    const custom = await exportZip(projectId, 'custom', ['cmyk']);
    assert.equal(
      custom.manifest.printing.variants[0].profile.sha256,
      crypto
        .createHash('sha256')
        .update(await fs.readFile(process.argv[3]))
        .digest('hex'),
    );
    await page.reload();
    await page.locator('#ext-center').waitFor();
    await installed('kaplugin.cmyk');
    const settings = await run('ext_kaplugin_cmyk_settings');
    assert.equal(settings.sha256, custom.manifest.printing.variants[0].profile.sha256);
    await page.locator('#ext-center').click();
    await center.locator('.kext-tabs').getByText('设置', { exact: true }).click();
    await center.getByText('恢复内置配置', { exact: true }).click();
    await center.locator('.kext-profile').filter({ hasText: '内置配置' }).waitFor();
    await center.getByText('禁用', { exact: true }).click();
    await center.getByText('启用', { exact: true }).first().waitFor();
    await close();
    assert.ok(!(await run('export_formats', { scope: 'production' })).formats.some((f) => f.id === 'cmyk'));
  }
  assert.deepEqual(errors, []);
  console.log('PASS print file pairs, profile, permissions and digest checks');
} catch (e) {
  console.error(e.stack?.slice(0, 880));
  console.error((await page.locator('#toast,.kext-feedback').allTextContents()).join(' ').slice(0, 256));
  await page.screenshot({ path: path.join(folder, 'failure.png') });
  process.exitCode = 1;
} finally {
  await browser.close();
  server.httpServer.closeAllConnections();
  server.httpServer.close();
}
