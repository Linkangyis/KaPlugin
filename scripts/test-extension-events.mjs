import { preview } from 'vite';
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
const folder = 'tmp/hook-acceptance';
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
const names = [
  'onDidChangeParts',
  'onWillCommit',
  'onDidChangeHistory',
  'onDidChangeContours',
  'onDidChangeProductionSettings',
  'onDidChangeLayout',
  'onDidChangeTime',
  'onDidStartScrub',
  'onDidScrub',
  'onDidEndScrub',
  'onDidPointer2D',
  'onDidPointer3D',
  'onDidWheel2D',
  'onDidChangeDieView',
  'onDidChangePanel',
  'onWillPrint',
  'onDidRenderPrintTile',
  'onDidConvertPrintTile',
  'onDidPrint',
  'onDidWriteProductionFile',
  'onDidPackageProduction',
];
function activate(ctx) {
  const events = {};
  let deny;
  let tracking;
  ctx.commands.register('probe', ({ mode }) => {
    if (mode === 'start') {
      if (
        ctx.workbench().document !== document ||
        !ctx.workbench().viewport.scene.isScene ||
        !(ctx.workbench().die instanceof SVGSVGElement)
      ) {
        throw Error('Expected in-app DOM and scene');
      }
      document.documentElement.dataset.nativeHook = 'registered';
      ctx.subscriptions.add({
        dispose() {
          delete document.documentElement.dataset.nativeHook;
        },
      });

      for (const name of names) {
        ctx.hooks.register(name, (payload) => {
          const live = ctx.hooks.context();
          events[name] = {
            ...payload,
            observedSelection: ctx.selection.get(),
            contextSelection: live.selection,
            observedProject: ctx.projects.active().id,
            observedTime: live.assembly.time,
          };
        });
      }
      tracking = ctx.hooks.on('onDidChangeSelection', () => {
        events.selection = (events.selection || 0) + 1;
      });
    }
    if (mode === 'pause') {
      tracking.dispose();
    }
    if (mode === 'deny') {
      deny = ctx.hooks.register('onWillCommit', () => ({ cancel: true, message: 'blocked-by-probe' }), 10);
    }
    if (mode === 'allow') {
      deny.dispose();
    }
    return { events, context: ctx.hooks.context() };
  });
  ctx.commands.register('gray', ({ phase, pixels }) => {
    if (phase === 'setup') {
      return {};
    }
    const out = new Uint8Array(pixels.length / 4);
    for (let i = 0; i < out.length; i++) {
      out[i] = pixels[4 * i];
    }
    return out;
  });
}
async function createProbe() {
  const manifest = {
    id: 'examples.events',
    publisher: 'KaPlugin',
    name: 'Hook probe',
    version: '1.0.0',
    license: 'MIT',
    engines: { kaplugin: '^0.2.1', api: '^1.2.0' },
    main: 'dist/extension.js',
    permissions: [
      'production.inspect',
      'project.read',
      'production.write',
      'print.pixels',
      'mcp',
      'ui.contribute',
    ],
    contributes: {
      commands: [
        { id: 'probe', title: 'Probe', readOnly: true },
        { id: 'gray', title: 'Gray', readOnly: true },
      ],
      printOutputs: [
        {
          id: 'gray',
          title: 'Red channel',
          type: 'pixels',
          format: 'Gray',
          command: 'gray',
          enabledByDefault: true,
        },
      ],
      mcp: [
        {
          id: 'stats',
          title: 'Statistics',
          description: 'Hook probe',
          command: 'probe',
          readOnly: true,
          inputSchema: {
            type: 'object',
            properties: { mode: { type: 'string' } },
            additionalProperties: false,
          },
        },
      ],
    },
  };
  const zip = new JSZip();
  zip.file('extension.json', JSON.stringify(manifest));
  zip.file(
    manifest.main,
    'const names=' + JSON.stringify(names) + '; module.exports={activate:' + activate.toString() + '}',
  );
  const file = path.join(folder, 'examples.events.kaext');
  await fs.writeFile(file, await zip.generateAsync({ type: 'nodebuffer' }));
  return file;
}
const probe = (mode = 'read') => run('ext_examples_events_stats', { mode });
try {
  await fs.mkdir(folder, { recursive: true });
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator('#ext-center').waitFor();
  const { projectId } = await run('load_example', { preset: 'projection' });
  const [a, b] = (await run('project_get', { projectId })).project.parts;
  const { revision } = await run('scene_query', { projectId });
  await install(await createProbe());
  await installed('examples.events');
  await close();
  await probe('start');
  await probe('deny');
  const join = { projectId, partA: a.id, partB: b.id, connect: true, expectedRevision: revision };
  await assert.rejects(run('projection_apply', join), /blocked-by-probe/);
  assert.equal((await run('scene_query', { projectId })).revision, revision);
  await probe('allow');
  await run('projection_apply', join);
  await run('selection_set', { projectId, partIds: [b.id] });
  const count = (await probe('pause')).events.selection;
  assert.ok(count);
  await run('selection_set', { projectId, partIds: [a.id] });
  await run('view_set', { projectId, changes: { mode: 'split' } });
  await page.locator('[data-right]:visible').nth(1).click();
  await page.locator('#viewport canvas').first().hover();
  await page.locator('.flat-svg').hover();
  await page.mouse.wheel(0, -100);
  const scrub = page.locator('#scrubber');
  await scrub.evaluate((el) => {
    el.value = String(Number(el.max) / 2);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await run('manufacturing_set', {
    projectId,
    changes: { sheetWidth: 200, sheetHeight: 160, printDpi: 150 },
  });
  await run('layout_pack', { projectId });
  const download = page.waitForEvent('download', { timeout: 0 });
  const { manifest } = await run('export_production', {
    projectId,
    includeTutorial: false,
    requiredFormats: ['gray'],
  });
  const zip = await JSZip.loadAsync(await fs.readFile(await (await download).path()), { checkCRC32: true });
  for (const stock of manifest.stocks) {
    const pdf = await zip.file(stock.printVariants.gray.front).async('nodebuffer');
    assert.ok(pdf.includes('/DeviceGray'));
  }
  const { events, context } = await probe();
  console.log(Object.keys(events));
  assert.equal(context.projectId, projectId);
  assert.equal(events.selection, count);
  assert.deepEqual(
    names.filter((key) => !events[key]),
    [],
  );
  assert.ok(!('pixels' in events.onDidConvertPrintTile));
  assert.equal(events.onDidConvertPrintTile.projectId, projectId);
  assert.equal(await page.locator('html').getAttribute('data-native-hook'), 'registered');
  for (const key of ['onDidPointer2D', 'onDidPointer3D', 'onDidStartScrub', 'onDidScrub', 'onDidEndScrub']) {
    assert.equal(events[key].observedProject, projectId);
    assert.deepEqual(events[key].observedSelection, [a.id]);
    assert.deepEqual(events[key].contextSelection, [a.id]);
    if (key.includes('Scrub')) {
      assert.equal(events[key].observedTime, events[key].time);
    }
  }
  await page.locator('#ext-center').click();
  await center.getByText('禁用', { exact: true }).click();
  await page.waitForFunction(() => !document.documentElement.dataset.nativeHook);
  assert.deepEqual(errors, []);
  console.log('PASS editor events, registration, unsubscribe, pre-commit veto and pixel export');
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
