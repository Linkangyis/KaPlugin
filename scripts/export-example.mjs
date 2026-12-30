import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import JSZip from 'jszip';
const output = 'release/examples';
await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1512, height: 982 }, acceptDownloads: true });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto('http://127.0.0.1:4183/', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.kapEditor?.state.projects.length);
const result = await page.evaluate(() => window.kapEditor.execute('kap_load_example'));
const projectId = result.projectId;
await page.evaluate((projectId) => window.kapEditor.execute('kap_layout_pack', { projectId }), projectId);
for (const [tool, path] of [
  ['kap_project_save', 'ruined-townhouse.kaproj'],
  ['kap_export_production', 'ruined-townhouse-production.zip'],
]) {
  const download = page.waitForEvent('download', { timeout: 180000 });
  await page.evaluate(({ tool, projectId }) => window.kapEditor.execute(tool, { projectId }), {
    tool,
    projectId,
  });
  await (await download).saveAs(`${output}/${path}`);
}
await page.evaluate(
  (projectId) =>
    window.kapEditor.execute('kap_view_set', { projectId, changes: { mode: '3d', labels: false } }),
  projectId,
);
await page.waitForTimeout(250);
await page.screenshot({ path: 'release/examples/editor-preview.png' });
const zip = await JSZip.loadAsync(await fs.readFile(output + '/ruined-townhouse-production.zip'));
await fs.mkdir('tmp/example-qa', { recursive: true });
for (const path of [
  'print-front.pdf',
  'print-back.pdf',
  'tutorial/assembly.pdf',
  'manifest.json',
  'diagnostics.json',
  'sheets/001/print-front-preview.png',
  'sheets/001/print-back-preview.png',
]) {
  const file = zip.file(path);
  if (file) {
    await fs.writeFile('tmp/example-qa/' + path.replaceAll('/', '-'), await file.async('nodebuffer'));
  }
}
console.log(
  JSON.stringify(
    {
      projectId,
      errors,
      files: Object.keys(zip.files),
      zipBytes: (await fs.stat(output + '/ruined-townhouse-production.zip')).size,
    },
    null,
    2,
  ),
);
await browser.close();
