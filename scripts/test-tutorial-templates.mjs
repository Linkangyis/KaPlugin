import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { preview } from 'vite';
import JSZip from 'jszip';
function checkPdfPaper(bytes, w, h, expected) {
  const boxes = [
    ...bytes.toString('latin1').matchAll(/\/MediaBox\s*\[\s*0\.?\s+0\.?\s+([\d.]+)\s+([\d.]+)\s*\]/g),
  ];
  assert.equal(boxes.length, expected);
  for (const [, x, y] of boxes) {
    assert.ok(Math.abs((Number(x) * 25.4) / 72 - w) < 0.001);
    assert.ok(Math.abs((Number(y) * 25.4) / 72 - h) < 0.001);
  }
}
const server = await preview({
  configFile: false,
  preview: { port: 0, host: '127.0.0.1', strictPort: false },
});
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1540, height: 1000 } });
const errors = [];
page.on('pageerror', (err) => errors.push(err.message));
const run = (name, args = {}) =>
  page.evaluate(([tool, args]) => window.kapEditor.execute(tool, args), [name, args]);
const gui = page.locator('.application-settings');
const right = page.locator('#properties');
const center = page.locator('.kext-center:visible');
const dir = path.resolve('tmp/guide-proof');
const id = 'examples.fieldguide:handbook';
const close = () => page.locator('#output-close:visible').click();
async function install(file) {
  await page.locator('#ext-center').click();
  const picker = page.waitForEvent('filechooser');
  await center.locator('.kext-header').getByRole('button', { name: '从文件安装' }).click();
  await (await picker).setFiles(file);
  await center.getByText('授权并安装', { exact: true }).click();
  await center.locator('.kext-review').waitFor({ state: 'detached' });
  await center.getByRole('button', { name: '禁用', exact: true }).waitFor();
  await close();
}
async function save(name, args, file) {
  const pending = page.waitForEvent('download', { timeout: 0 });
  const response = await run(name, args);
  const download = await pending;
  const dest = path.join(dir, file);
  await download.saveAs(dest);
  return { response, bytes: await fs.readFile(dest) };
}
try {
  await fs.mkdir(dir, { recursive: true });
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator('#ext-center').waitFor();
  const { projectId, revision } = await run('kap_load_example', { preset: 'validated-house' });
  const options = { projectId };
  const list = () => run('kap_tutorial_templates', options);
  const selection = async () => (await list()).current;
  assert.equal((await selection()).templateId, 'builtin');
  assert.deepEqual(
    (await list()).templates.map((t) => t.id),
    ['builtin'],
  );
  const demo = process.env.KA_GUIDE_PACKAGE || path.resolve('tmp/examples/examples.fieldguide.kaext');
  await install(demo);
  const installed = await list();
  assert.equal(installed.templates.find((t) => t.id === id).parameters.length, 4);
  assert.equal(installed.current.templateId, 'builtin');
  const project = async () => (await run('kap_project_get', options)).project;
  assert.equal((await project()).settings.tutorial, undefined);
  await page.locator('[data-right=project]').click();
  const template = right.locator('[name=tutorialTemplate]');
  assert.equal(await template.inputValue(), 'builtin');
  const paper = right.locator('[name=tutorialPaper]');
  const ids = () => paper.locator('option').evaluateAll((els) => els.map((el) => el.value));
  assert.deepEqual(await ids(), ['a3', 'a4', 'a4-wide']);
  assert.equal(await right.locator('[name=tutorialWidthMm],[name=tutorialHeightMm]').count(), 0);
  const style = async (locator) =>
    locator.evaluate((el) => {
      const c = getComputedStyle(el);
      return [c.fontSize, c.backgroundColor, c.borderRadius, c.minHeight, c.padding];
    });
  assert.deepEqual(await style(template), await style(right.locator('[name=name]')));
  assert.deepEqual(
    await style(right.locator('.guide-buttons button').first()),
    await style(right.getByText('校验工程', { exact: true })),
  );
  await right.screenshot({ path: path.join(dir, 'default-settings.png') });
  await template.selectOption(id);
  assert.deepEqual(await ids(), ['a4', 'square', 'wide']);
  await paper.selectOption('wide');
  await template.selectOption('builtin');
  assert.equal(await paper.inputValue(), 'a3');
  await template.selectOption(id);
  assert.equal(await paper.inputValue(), 'wide');
  await paper.selectOption('a4');
  await right.locator('[name="tutorial.cover"]').fill('工作室样册');
  await right.locator('[name="tutorial.density"]').selectOption('1');
  await right.getByRole('button', { name: '更多参数…' }).click();
  const palette = page.frameLocator('.kext-view iframe');
  await palette.getByText('松针绿').click();
  await palette.getByText('使用配色').click();
  await page.locator('.kext-view iframe').waitFor({ state: 'detached' });
  assert.equal(await right.locator('[name="tutorial.accent"]').inputValue(), '#236653');
  await right.screenshot({ path: path.join(dir, 'project.png') });
  const downloads = [];
  page.on('download', (d) => downloads.push(d.suggestedFilename()));
  await right.getByText('预览说明书', { exact: true }).click();
  const previewFrame = page.frameLocator('iframe.tutorial-frame');
  await previewFrame.locator('.tutorial-sheet img').first().waitFor({ timeout: 0 });
  assert.equal(await previewFrame.locator('.tutorial-sheet').count(), 5);
  assert.equal(downloads.length, 0);
  assert.equal((await project()).revision, revision);
  assert.equal((await selection()).templateId, 'builtin');
  await close();
  await right.getByText('应用设置', { exact: true }).click();
  await page.waitForFunction(() => !!window.kapEditor.engine.activeProject.settings.tutorial);
  const saved = await project();
  assert.equal(saved.revision, revision + 1);
  assert.equal(saved.layout.sourceRevision, saved.revision);
  assert.equal(saved.settings.tutorial.templateId, id);
  assert.equal(saved.settings.tutorial.paperId, 'a4');
  assert.equal(saved.settings.tutorial.parameters.cover, '工作室样册');
  assert.equal(saved.settings.tutorial.parameters.density, '1');
  await run('kap_history_undo', options);
  assert.equal((await selection()).templateId, 'builtin');
  await run('kap_history_redo', options);
  assert.equal((await selection()).templateId, id);
  console.log('PASS default, independent extension, project draft preview, palette, apply and undo/redo');
  await page.locator('.tool-rail [data-action=global-settings]').click();
  await gui.getByRole('button', { name: '当前工程', exact: true }).click();
  await gui.locator('[data-section=tutorial]').click();
  await gui.locator('[name="tutorial.cover"]').fill('木构小屋');
  await gui.locator('[name="tutorial.density"]').selectOption('2');
  await gui.locator('[name="tutorial.accent"]').fill('#b94729');
  await gui.screenshot({ path: path.join(dir, 'settings.png') });
  await gui.locator('[data-save]').click();
  await gui.locator('[role=status]').filter({ hasText: '已应用' }).waitFor();
  await gui.locator('[data-cancel]').click();
  const active = await project();
  assert.equal(active.settings.tutorial.parameters.cover, '木构小屋');
  assert.equal(active.settings.tutorial.parameters.density, '2');
  assert.equal(active.layout.sourceRevision, active.revision);
  const args = { ...options, expectedRevision: active.revision };
  const other = await run('kap_project_create', { name: '其他工程' });
  assert.equal((await run('kap_tutorial_templates', { projectId: other.id })).current.templateId, 'builtin');
  assert.equal((await selection()).templateId, id);
  await run('kap_project_activate', options);
  await assert.rejects(
    run('kap_settings_update', {
      ...args,
      changes: { tutorial: { templateId: id, parameters: { density: '50' } } },
    }),
    /参数/,
  );
  await assert.rejects(run('kap_preview_tutorial', { ...args, expectedRevision: 0 }), /工程已更新/);
  assert.equal((await project()).revision, active.revision);
  const png = await run('kap_preview_tutorial', { ...args, page: 2 });
  assert.equal(png.pageCount, 4);
  assert.equal(png.widthMm, 210);
  assert.equal(png.heightMm, 297);
  assert.equal(png.templateId, id);
  assert.equal(png._mcpImage.mimeType, 'image/png');
  assert.ok(png._mcpImage.data.startsWith('iVBOR'));
  await assert.rejects(run('kap_preview_tutorial', { ...args, page: 9 }), /页码超出/);
  const defaultCover = await run('kap_preview_tutorial', { ...args, tutorial: { templateId: 'builtin' } });
  assert.equal(defaultCover.widthMm, 297);
  assert.equal(defaultCover.pageCount, 3);
  assert.equal(defaultCover.paperId, 'a3');
  await assert.rejects(
    run('kap_settings_update', { ...args, changes: { tutorial: { templateId: id, paperId: 'a3' } } }),
    /不支持纸张/,
  );
  await assert.rejects(
    run('kap_preview_tutorial', { ...args, tutorial: { templateId: 'builtin', paperId: 'square' } }),
    /不支持纸张/,
  );
  assert.equal((await list()).paper.id, 'a4');
  assert.equal((await project()).revision, active.revision);
  assert.equal((await selection()).templateId, id);
  console.log(
    'PASS both settings surfaces, multi-project isolation, preview pages, stale and invalid parameters',
  );
  const { bytes: html, response: meta } = await save(
    'kap_export_tutorial',
    { ...args, format: 'html', dpi: 96 },
    'fieldguide.html',
  );
  assert.equal(meta.pageCount, 4);
  assert.equal(meta.parameters.cover, '木构小屋');
  const markup = html.toString();
  assert.ok(markup.includes('content="' + id + '"'));
  assert.ok(markup.includes('href="#sheet-3"'));
  assert.ok(!markup.includes('<script'));
  assert.equal(markup.match(/class="tutorial-sheet"/g)?.length, 4);
  const { bytes: pdf } = await save(
    'kap_export_tutorial',
    { ...args, format: 'pdf', dpi: 96 },
    'fieldguide.pdf',
  );
  assert.ok(pdf.toString('latin1').startsWith('%PDF-'));
  assert.equal(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length, 4);
  assert.ok(pdf.toString('latin1').includes('/Subtype /Link'));
  checkPdfPaper(pdf, 210, 297, 4);
  const proof = await browser.newPage({ viewport: { width: 880, height: 1220 } });
  await proof.setContent(markup);
  await proof.evaluate(async () => Promise.all([...document.images].map((i) => i.decode())));
  await proof
    .locator('.tutorial-sheet')
    .first()
    .screenshot({ path: path.join(dir, 'cover.png') });
  await proof
    .locator('.tutorial-sheet')
    .nth(1)
    .screenshot({ path: path.join(dir, 'index.png') });
  await proof
    .locator('.tutorial-sheet')
    .nth(2)
    .screenshot({ path: path.join(dir, 'steps.png') });
  for (const [templateId, paperId, w, h] of [
    [id, 'square', 180, 180],
    [id, 'wide', 240, 160],
    ['builtin', 'a4-wide', 297, 210],
    ['builtin', 'a4', 210, 297],
  ]) {
    const opts = { ...args, tutorial: { templateId, paperId }, dpi: 96 };
    const { bytes, response } = await save(
      'kap_export_tutorial',
      { ...opts, format: 'html' },
      paperId + '.html',
    );
    assert.equal(response.paperId, paperId);
    assert.equal(response.widthMm, w);
    assert.equal(response.heightMm, h);
    assert.ok(bytes.toString().includes('@page{size:' + w + 'mm ' + h + 'mm;margin:0}'));
    await proof.setContent(bytes.toString());
    await proof.evaluate(async () => Promise.all([...document.images].map((el) => el.decode())));
    const rects = await proof.evaluate(() =>
      [...document.querySelectorAll('section')].map((el) => {
        const img = el.querySelector('img');
        const box = el.getBoundingClientRect();
        return {
          width: img.naturalWidth,
          height: img.naturalHeight,
          ok: [...el.querySelectorAll('a')].every((a) => {
            const r = a.getBoundingClientRect();
            return (
              !!document.querySelector(a.hash) &&
              r.left >= box.left - 0.01 &&
              r.right <= box.right + 0.01 &&
              r.top >= box.top - 0.01 &&
              r.bottom <= box.bottom + 0.01
            );
          }),
        };
      }),
    );
    assert.equal(rects.length, response.pageCount);
    for (const rect of rects) {
      assert.deepEqual(rect, {
        width: Math.round((w / 25.4) * 96),
        height: Math.round((h / 25.4) * 96),
        ok: true,
      });
    }
    const sheets = proof.locator('.tutorial-sheet');
    for (const i of [0, 1, Math.max(2, response.pageCount - 2)]) {
      await sheets.nth(i).screenshot({ path: path.join(dir, paperId + '-' + i + '.png') });
    }
    if (templateId === id) {
      const { bytes: pdf } = await save('kap_export_tutorial', { ...opts, format: 'pdf' }, paperId + '.pdf');
      checkPdfPaper(pdf, w, h, response.pageCount);
    }
    assert.equal((await list()).paper.id, 'a4');
  }
  await proof.close();
  const { bytes: zipFile } = await save('kap_project_save', args, 'fieldguide.kaproj');
  const archive = await JSZip.loadAsync(zipFile);
  const data = JSON.parse(await archive.file('project.json').async('string'));
  assert.deepEqual(data.settings.tutorial, active.settings.tutorial);
  const { bytes: prod } = await save(
    'kap_export_production',
    { ...args, includeTutorial: true },
    'production.zip',
  );
  const zip = await JSZip.loadAsync(prod, { checkCRC32: true });
  const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
  assert.equal(manifest.tutorial.templateId, id);
  assert.equal(manifest.tutorial.paperId, 'a4');
  assert.equal(manifest.tutorial.pageCount, 4);
  assert.ok((await zip.file('tutorial/assembly.html').async('string')).includes('content="' + id + '"'));
  assert.equal(
    (await zip.file('tutorial/assembly.pdf').async('nodebuffer'))
      .toString('latin1')
      .match(/\/Type\s*\/Page\b/g)?.length,
    4,
  );
  assert.equal((await project()).revision, active.revision);
  console.log('PASS offline HTML, linked PDF, KAPROJ, production ZIP and manifest');
  await page.locator('#ext-center').click();
  await center.locator('.kext-row').filter({ hasText: '纸构手册' }).click();
  await center.getByRole('button', { name: '禁用', exact: true }).click();
  await center.getByRole('button', { name: '启用', exact: true }).waitFor();
  assert.equal((await list()).available, false);
  await assert.rejects(run('kap_preview_tutorial', args), /不可用/);
  await assert.rejects(run('kap_export_production', { ...args, includeTutorial: true }), /不可用/);
  const { bytes: without } = await save(
    'kap_export_production',
    { ...args, includeTutorial: false },
    'without.zip',
  );
  assert.ok(!(await JSZip.loadAsync(without)).file('tutorial/assembly.pdf'));
  await center.getByRole('button', { name: '启用', exact: true }).click();
  await center.getByRole('button', { name: '禁用', exact: true }).waitFor();
  assert.equal((await list()).available, true);
  await center.getByRole('button', { name: '卸载', exact: true }).click();
  await center.locator('.kext-review button.primary').click();
  await center.locator('.kext-row').filter({ hasText: '纸构手册' }).waitFor({ state: 'detached' });
  await close();
  assert.equal((await selection()).templateId, id);
  assert.equal((await list()).available, false);
  await run('kap_settings_update', { ...args, changes: { tutorial: { templateId: 'builtin' } } });
  assert.equal((await list()).available, true);
  console.log('PASS unavailable blocks only the guide, explicit reset, extension re-enable and uninstall');
  // Build a separate, multi-template probe entirely from its public contract.
  const probe = new JSZip();
  const probeManifest = {
    id: 'example.lifecycle',
    name: 'Lifecycle',
    publisher: 'Examples',
    version: '1.0.0',
    license: 'MIT',
    engines: { kaplugin: '^0.2.3', api: '^1.4.0' },
    permissions: ['project.read', 'production.write', 'project.write'],
    main: 'dist/extension.js',
    activationEvents: ['onDidStart'],
    contributes: {
      commands: [{ id: 'legacy', title: 'Legacy' }],
      tutorial: [{ id: 'annotations', type: 'template', command: 'legacy', title: 'Legacy annotations' }],
      tutorialTemplates: [
        {
          id: 'proof',
          title: 'Proof',
          papers: [
            { id: 'landscape', title: 'A4', widthMm: 297, heightMm: 210 },
            { id: 'fractional', title: '折页', widthMm: 311.75, heightMm: 220.5 },
          ],
        },
        { id: 'bad', title: 'No pages', papers: [{ id: 'only', title: '卡片', widthMm: 110, heightMm: 83 }] },
        {
          id: 'wrong',
          title: 'Illegal mutation',
          papers: [{ id: 'only', title: '卡片', widthMm: 110, heightMm: 83 }],
        },
      ],
    },
  };
  probe.file('extension.json', JSON.stringify(probeManifest));
  probe.file(
    'dist/extension.js',
    `module.exports={activate(ctx){
   const events=globalThis.__guideEvents=[]
   for(const key of ['onWillRenderTutorial','onDidRenderTutorialPage','onDidRenderTutorial','onDidFailTutorial','onDidChangeTutorialTemplate'])ctx.hooks.register(key,e=>{events.push([key,e.templateId,e.pageNumber])})
   ctx.commands.register('legacy',()=>{events.push(['legacy']);return {title:'Legacy',annotations:{}}})
   ctx.tutorial.register('proof',async book=>{
     if(book.width!==book.paper.widthMm*6 || book.height!==book.paper.heightMm*6 || book.paperId!==book.paper.id)throw Error('Invalid paper context')
     const c=book.newPage('Custom view')
     const part=book.project.parts[0]
     const shot=await book.snapshot({partIds:[part.id],width:480,height:320,labels:true})
     await book.drawImage(c,shot,40,20,720,550)
     const art=await book.artwork(part.id,'front',256)
     await book.drawImage(c,art,820,20,720,550)
     const step=book.steps.at(-1)
     const plan=book.connectionPlan(step.partIds,step.id)
     if(!plan.connections.length)throw Error('no contact')
     await book.drawImage(c,await book.assembly(step.partIds,{width:600,height:400,stepId:step.id}),40,650,800,500)
   })
   ctx.tutorial.register('bad',()=>{})
   ctx.tutorial.register('wrong',async book=>{
     book.newPage('forbidden')
     await ctx.workspace.edit('invalid',{expectedRevision:book.project.revision},e=>e.parts.createRectangle({width:20,height:20}))
   })
 }}`,
  );
  const probePath = path.join(dir, 'probe.kaext');
  await fs.writeFile(probePath, await probe.generateAsync({ type: 'nodebuffer' }));
  await install(probePath);
  const value = await project();
  const trial = (which) =>
    run('kap_preview_tutorial', { projectId, tutorial: { templateId: 'example.lifecycle:' + which } });
  const landscape = await trial('proof');
  assert.equal(landscape.pageCount, 1);
  assert.equal(landscape.widthMm, 297);
  assert.equal(landscape.heightMm, 210);
  const events = () => page.evaluate(() => globalThis.__guideEvents);
  assert.deepEqual(
    (await events()).map((a) => a[0]),
    ['onWillRenderTutorial', 'onDidRenderTutorialPage', 'onDidRenderTutorial'],
  );
  const fraction = { templateId: 'example.lifecycle:proof', paperId: 'fractional' };
  const { bytes: exact } = await save(
    'kap_export_tutorial',
    { projectId, tutorial: fraction, format: 'pdf', dpi: 72 },
    'fraction.pdf',
  );
  checkPdfPaper(exact, 311.75, 220.5, 1);
  await template.selectOption('example.lifecycle:bad');
  assert.equal(await right.locator('.guide-template .guide-issue').textContent(), '');
  assert.equal(await paper.isVisible(), false);
  assert.match(await right.locator('[aria-label="固定纸张规格 mm"]').inputValue(), /110 × 83/);
  await template.selectOption('builtin');
  await assert.rejects(trial('bad'), /未绘制/);
  await assert.rejects(trial('wrong'), /只读回调/);
  assert.equal((await events()).filter((e) => e[0] === 'onDidFailTutorial').length, 2);
  assert.deepEqual(await project(), value);
  await trial('annotations');
  assert.equal((await events()).filter((e) => e[0] === 'legacy').length, 1);
  await run('kap_settings_update', {
    projectId,
    changes: { tutorial: { templateId: 'example.lifecycle:proof' } },
  });
  await page.waitForFunction(() =>
    globalThis.__guideEvents.some((e) => e[0] === 'onDidChangeTutorialTemplate'),
  );
  assert.deepEqual(errors, []);
  console.log(
    'PASS multiple templates, isolation, custom snapshots and artwork, hooks, invalid pages and forbidden edits',
  );
} catch (e) {
  console.error(e.stack?.slice(0, 660), errors);
  await page.screenshot({ path: path.join(dir, 'error.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
  server.httpServer.closeAllConnections();
  server.httpServer.close();
}
