import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import JSZip from 'jszip';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'actual background production preserves the requested source, reports real ZIP write and supports immediate cancellation',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'manufacturing-jobs',
      '/__manufacturing_jobs',
      '<!doctype html><html><body></body></html>',
    );
    const directory = join(process.cwd(), 'tmp', 'manufacturing-jobs');
    await mkdir(directory, { recursive: true });
    const output = join(directory, `actual-production-${Date.now()}.zip`);
    let browser: Browser | undefined;
    let writes = 0;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      page.setDefaultTimeout(0);
      page.setDefaultNavigationTimeout(0);
      const errors: string[] = [];
      const harnessErrors: string[] = [];
      page.on('pageerror', (error) => {
        const stack = error.stack ?? error.message;
        if (
          error.message === 'WebSocket closed without opened.' &&
          stack.includes(server.origin + '/@vite/client:')
        ) {
          harnessErrors.push(stack);
        } else {
          errors.push(stack);
        }
      });
      await page.addInitScript('window.__name=value=>value');
      await page.route('**/__kap/bootstrap.js', (route) =>
        route.fulfill({
          contentType: 'application/javascript',
          body: 'window.__KAP_HOST__={baseUrl:location.origin,token:"manufacturing-test-only",instanceId:"manufacturing-jobs",appName:"KaPluginEditor",appVersion:"test",protocolVersion:1,exportDir:"isolated-test",maxExportBytes:268435456};',
        }),
      );
      await page.route('**/__kap/files/export?**', async (route) => {
        assert.equal(route.request().headers().authorization, 'Bearer manufacturing-test-only');
        assert.equal(new URL(route.request().url()).searchParams.get('outputPath'), output);
        assert.equal(new URL(route.request().url()).searchParams.get('overwrite'), 'false');
        const bytes = route.request().postDataBuffer();
        assert.ok(bytes);
        writes++;
        await writeFile(output, bytes);
        await route.fulfill({ json: { path: output, bytes: bytes.length, written: true } });
      });
      await page.goto(server.url + '?host=1');
      const result = await page.evaluate(async (output) => {
        const ep = '/src/core/engine.ts';
        const sp = '/src/io/service.ts';
        const hp = '/src/bridge/desktop.ts';
        const vp = '/src/io/validation-demo.ts';
        const { EditorEngine } = await import(ep);
        const { createToolService } = await import(sp);
        const { initializeHost } = await import(hp);
        const { createValidationDemo } = await import(vp);
        await initializeHost();
        const engine = new EditorEngine();
        const source = createValidationDemo();
        source.manufacturing.printDpi = 72;
        source.name = '生产快照 · 初始名称';
        await engine.execute('kap_project_import_data', { project: source });
        const revision = engine.getProjectRevision(source.id);
        const before = JSON.stringify(engine.getProject(source.id));
        const service = createToolService(engine, () => ({}) as any, {
          progress: () => {},
          tutorialReady: () => {},
        });
        const states: any[] = [];
        const wait = async (name: string, id: string) => {
          for (;;) {
            const state = await service.execute(name, {
              projectId: source.id,
              jobId: id,
              includeResult: true,
            });
            states.push({
              operation: state.operation,
              status: state.status,
              progress: state.progress,
              stale: state.stale,
            });
            if (!['running', 'writing', 'cancelling'].includes(state.status)) {
              return state;
            }
            await new Promise((r) => setTimeout(r, 20));
          }
        };
        try {
          const preflight = await service.execute('kap_production_preflight', {
            projectId: source.id,
            expectedRevision: revision,
            background: true,
          });
          const checked = await wait('kap_production_preflight_status', preflight.jobId);
          const start = await service.execute('kap_export_production', {
            projectId: source.id,
            expectedRevision: revision,
            includeTutorial: false,
            outputPath: output,
            overwrite: false,
            background: true,
          });
          await engine.execute('kap_project_update', {
            projectId: source.id,
            changes: { name: '导出启动后编辑的新名称' },
          });
          const completed = await wait('kap_export_production_status', start.jobId);
          const live = engine.getProject(source.id);
          const cancelStart = await service.execute('kap_production_preflight', {
            projectId: source.id,
            background: true,
          });
          const cancelling = await service.execute('kap_production_preflight_cancel', {
            projectId: source.id,
            jobId: cancelStart.jobId,
          });
          const cancelled = await wait('kap_production_preflight_status', cancelStart.jobId);
          return {
            source: JSON.parse(before),
            preflight,
            checked,
            start,
            completed,
            live: { name: live.name, revision: live.revision },
            cancelling,
            cancelled,
            states,
            controlNames: service.catalog
              .filter((tool: any) =>
                /^kap_(production_preflight|export_production)_(status|cancel)$/.test(tool.name),
              )
              .map((tool: any) => tool.name),
          };
        } finally {
          service.dispose();
        }
      }, output);
      const zip = await JSZip.loadAsync(await readFile(output), { checkCRC32: true });
      const project = JSON.parse(await zip.file('project.json')!.async('string'));
      const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'));
      await writeFile(
        join(directory, 'actual-job-evidence.json'),
        JSON.stringify(
          { browser: browser.version(), errors, harnessErrors, writes, output, ...result, manifest },
          null,
          2,
        ),
      );
      assert.deepEqual(errors, []);
      assert.equal(writes, 1);
      assert.equal(result.preflight.status, 'running');
      assert.equal(result.checked.status, 'completed');
      assert.equal(result.checked.result.valid, true);
      assert.equal(result.start.status, 'running');
      assert.equal(result.completed.status, 'completed');
      assert.equal(result.completed.stale, true);
      assert.equal(result.completed.result.path, output);
      assert.equal(result.completed.writeStarted, true);
      assert.equal(result.completed.cancellable, false);
      assert.equal(project.name, '生产快照 · 初始名称');
      assert.equal(project.revision, result.start.sourceRevision);
      assert.equal(manifest.projectRevision, project.revision);
      assert.equal(result.live.name, '导出启动后编辑的新名称');
      assert.ok(result.live.revision > project.revision);
      assert.equal(result.cancelled.status, 'cancelled');
      assert.equal(result.cancelled.result, undefined);
      assert.equal(result.controlNames.length, 4);
      for (const path of [
        'BOM.csv',
        'physics-report.json',
        'production-checks.json',
        'sheets/001/CUT.svg',
        'sheets/001/CUT.ai',
        'sheets/001/print-front.tif',
      ]) {
        assert.ok(zip.file(path), path);
      }
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
