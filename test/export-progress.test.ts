import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { chromium, type Browser, type Route } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'resource packages report actual compression and keep the shared card until native writing succeeds or fails',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'resource-progress',
      '/__resource_progress',
      '<!doctype html><html><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      const pageErrors: string[] = [];
      page.on('pageerror', (error) => {
        if (error.message === 'WebSocket closed without opened.' && error.stack?.includes('/@vite/client')) {
          return;
        }
        pageErrors.push(error.message);
      });
      await page.route('**/__kap/bootstrap.js', (route) =>
        route.fulfill({
          contentType: 'application/javascript',
          body: 'window.__KAP_HOST__={baseUrl:location.origin,token:"progress-test",instanceId:"progress-test",appName:"KaPluginEditor",appVersion:"test",protocolVersion:1,exportDir:"isolated-test"};',
        }),
      );
      let acceptWrite: ((route: Route) => void) | undefined;
      await page.route('**/__kap/files/export?**', (route) => {
        const accept = acceptWrite;
        acceptWrite = undefined;
        if (!accept) {
          throw new Error('Unexpected native write');
        }
        accept(route);
      });
      await page.goto(server.url + '?host=1');
      await page.evaluate(async () => {
        const enginePath = '/src/core/engine.ts';
        const servicePath = '/src/io/service.ts';
        const bridgePath = '/src/bridge/desktop.ts';
        const panelPath = '/src/editor/task-progress.ts';
        const progressPath = '/src/io/export-progress.ts';
        const { EditorEngine } = await import(enginePath);
        const { createToolService } = await import(servicePath);
        const { initializeHost } = await import(bridgePath);
        const { mountTaskProgress } = await import(panelPath);
        const { subscribeExportActivity } = await import(progressPath);
        await initializeHost();
        const engine = new EditorEngine();
        const service = createToolService(
          engine,
          () => {
            throw new Error('Resource packaging must not use a viewport');
          },
          { progress() {}, tutorialReady() {} },
        );
        const projectId = (await service.execute('kap_project_create', { name: '资源包进度验证' })).id;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 128;
        const context = canvas.getContext('2d')!;
        const pixels = context.createImageData(128, 128);
        crypto.getRandomValues(pixels.data);
        for (let i = 3; i < pixels.data.length; i += 4) {
          pixels.data[i] = 255;
        }
        context.putImageData(pixels, 0, 0);
        for (let i = 0; i < 4; i++) {
          await service.execute('kap_asset_create', {
            projectId,
            name: `实测素材 ${i}.png`,
            mime: 'image/png',
            dataUrl: canvas.toDataURL('image/png'),
          });
        }
        const fixture = {
          engine,
          service,
          projectId,
          active: [] as any[],
          snapshots: [] as any[],
          result: null as any,
          error: null as any,
          settled: false,
          dispose: mountTaskProgress(),
          unsubscribe() {},
          snapshot() {
            const panel = document.querySelector<HTMLElement>('.physics-progress:not([hidden])');
            const button = panel?.querySelector<HTMLButtonElement>('button');
            return {
              visible: document.querySelectorAll('.physics-progress:not([hidden])').length,
              title: panel?.querySelector('b')?.textContent,
              message: panel?.querySelector('[role="status"]')?.textContent,
              kind: panel?.dataset.progressKind,
              determinate: panel?.querySelector('progress')?.hasAttribute('value'),
              cancelVisible: !!button && !button.hidden && getComputedStyle(button).display !== 'none',
              active: structuredClone(this.active),
              settled: this.settled,
            };
          },
          start() {
            this.result = this.error = null;
            this.settled = false;
            this.snapshots = [];
            void this.service
              .execute('kap_project_save', { projectId: this.projectId, format: 'kaproj' })
              .then(
                (result: any) => {
                  this.result = result;
                },
                (error: any) => {
                  this.error = { code: error.code, message: error.message };
                },
              )
              .finally(() => {
                this.settled = true;
              });
          },
        };
        (window as any).progressFixture = fixture;
        fixture.unsubscribe = subscribeExportActivity((jobs: any[]) => {
          fixture.active = jobs;
          if (jobs.length) {
            fixture.snapshots.push(fixture.snapshot());
          }
        });
      });

      const successWrite = new Promise<Route>((resolve) => {
        acceptWrite = resolve;
      });
      await page.evaluate(() => (window as any).progressFixture.start());
      const successRoute = await successWrite;
      const writing = await page.evaluate(() => (window as any).progressFixture.snapshot());
      assert.equal(writing.visible, 1, 'one existing-style progress card remains throughout the write');
      assert.equal(writing.kind, 'export');
      assert.equal(
        writing.determinate,
        false,
        'native HTTP writing has no byte progress, so it must not claim 100%',
      );
      assert.equal(writing.settled, false);
      assert.equal(
        writing.cancelVisible,
        false,
        'compression/writing must not offer an unsupported cancel action',
      );
      assert.equal(writing.active[0].projectName, '资源包进度验证');
      const bytes = successRoute.request().postDataBuffer();
      assert.ok(bytes);
      const zip = await JSZip.loadAsync(bytes);
      const manifest = JSON.parse(await zip.file('project.json')!.async('string'));
      assert.equal(manifest.assets.length, 4);
      for (const asset of manifest.assets) {
        assert.ok(
          zip.file(asset.dataUrl.slice(4)),
          'the observed compression must produce a real embedded resource archive',
        );
      }
      await successRoute.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ path: 'isolated-test/资源包进度验证.kaproj', bytes: bytes.length }),
      });
      await page.waitForFunction(() => (window as any).progressFixture.settled);
      const saved = await page.evaluate(() => {
        const f = (window as any).progressFixture;
        return {
          ...f.snapshot(),
          snapshots: f.snapshots,
          result: f.result,
          error: f.error,
          dirty: f.engine.isDirty(f.projectId),
        };
      });
      assert.equal(saved.visible, 0);
      assert.deepEqual(saved.active, []);
      assert.equal(saved.error, null);
      assert.equal(saved.dirty, false);
      assert.equal(saved.result.path, 'isolated-test/资源包进度验证.kaproj');
      const ratios = saved.snapshots
        .flatMap((item: any) => item.active.map((job: any) => job.ratio))
        .filter((ratio: unknown): ratio is number => typeof ratio === 'number');
      assert.ok(
        ratios.some((ratio: number) => ratio > 0 && ratio < 1),
        'JSZip compression reports intermediate work, not just start/end',
      );
      assert.ok(
        ratios.includes(1),
        'a completed compression stage reaches 100% before indeterminate native writing',
      );
      assert.ok(saved.snapshots.every((item: any) => item.visible === 1 && item.active.length === 1));

      const afterNonExport = await page.evaluate(async () => {
        const f = (window as any).progressFixture;
        const count = f.snapshots.length;
        await f.service.execute('kap_project_update', {
          projectId: f.projectId,
          changes: { name: '未成功保存的修改' },
        });
        return { count, after: f.snapshots.length, visible: f.snapshot().visible };
      });
      assert.equal(
        afterNonExport.after,
        afterNonExport.count,
        'normal domain commands must not flash an export card',
      );
      assert.equal(afterNonExport.visible, 0);
      const failedWrite = new Promise<Route>((resolve) => {
        acceptWrite = resolve;
      });
      await page.evaluate(() => (window as any).progressFixture.start());
      const failedRoute = await failedWrite;
      assert.equal((await page.evaluate(() => (window as any).progressFixture.snapshot())).visible, 1);
      await failedRoute.fulfill({
        status: 507,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'WRITE_FAILED', message: '测试写入失败' } }),
      });
      await page.waitForFunction(() => (window as any).progressFixture.settled);
      const failed = await page.evaluate(() => {
        const f = (window as any).progressFixture;
        const result = { ...f.snapshot(), error: f.error, dirty: f.engine.isDirty(f.projectId) };
        f.unsubscribe();
        f.dispose();
        return { ...result, panelsAfterDispose: document.querySelectorAll('.physics-progress').length };
      });
      assert.equal(failed.visible, 0);
      assert.deepEqual(failed.active, []);
      assert.equal(failed.error.code, 'WRITE_FAILED');
      assert.equal(failed.dirty, true, 'a failed write does not mark the project saved');
      assert.equal(failed.panelsAfterDispose, 0);
      assert.deepEqual(pageErrors, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);

test(
  'production rendering, nested checks and rejected preflight reuse one progress card and release it',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'production-progress',
      '/__production_progress',
      '<!doctype html><html><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      const pageErrors: string[] = [];
      const downloads: string[] = [];
      page.on('download', (download) => downloads.push(download.suggestedFilename()));
      page.on('pageerror', (error) => {
        if (error.message === 'WebSocket closed without opened.' && error.stack?.includes('/@vite/client')) {
          return;
        }
        pageErrors.push(error.message);
      });
      await page.goto(server.url);
      const firstDownload = page.waitForEvent('download');
      const result = await page.evaluate(async () => {
        const enginePath = '/src/core/engine.ts';
        const servicePath = '/src/io/service.ts';
        const panelPath = '/src/editor/task-progress.ts';
        const progressPath = '/src/io/export-progress.ts';
        const physicsPath = '/src/physics/check.ts';
        const assemblyPath = '/src/manufacturing/assembly-check.ts';
        const { EditorEngine } = await import(enginePath);
        const { createToolService } = await import(servicePath);
        const { mountTaskProgress } = await import(panelPath);
        const { subscribeExportActivity } = await import(progressPath);
        const { subscribePhysicsActivity, clearPhysicsCache } = await import(physicsPath);
        const { subscribeAssemblyActivity } = await import(assemblyPath);
        const engine = new EditorEngine();
        const service = createToolService(
          engine,
          () => {
            throw new Error('Production output uses its private renderer');
          },
          { progress() {}, tutorialReady() {} },
        );
        const projectId = (await service.execute('kap_project_create', { name: '生产导出共用进度验证' })).id;
        const partId = (
          await service.execute('kap_part_create', {
            projectId,
            shape: 'rectangle',
            code: 'P01',
            name: '接地纸片',
            width: 20,
            height: 20,
            thickness: 2,
            position: [0, 1, 0],
            rotation: [-90, 0, 0],
          })
        ).id;
        await service.execute('kap_step_create', {
          projectId,
          name: '放置底片',
          partIds: [partId],
          direction: [0, 1, 0],
          distance: 20,
        });
        await service.execute('kap_manufacturing_set', {
          projectId,
          changes: { sheetWidth: 100, sheetHeight: 100, printDpi: 72, margin: 8, bleed: 1 },
        });
        await service.execute('kap_physics_settings_set', { projectId, changes: { durationSec: 0.5 } });
        await service.execute('kap_layout_pack', { projectId });
        clearPhysicsCache();
        const fixture = {
          active: [] as any[],
          events: [] as any[],
          cancellationArmed: false,
          cancelledClicks: 0,
          capture(source: string) {
            const panels = [...document.querySelectorAll<HTMLElement>('.physics-progress:not([hidden])')];
            const panel = panels[0];
            this.events.push({
              source,
              visible: panels.length,
              title: panel?.querySelector('b')?.textContent,
              kind: panel?.dataset.progressKind,
              text: panel?.textContent,
              active: structuredClone(this.active),
            });
          },
        };
        const dispose = mountTaskProgress();
        const offExport = subscribeExportActivity((jobs: any[]) => {
          fixture.active = jobs;
          fixture.capture('export');
        });
        const offPhysics = subscribePhysicsActivity((jobs: any[]) => {
          if (!jobs.length) {
            return;
          }
          fixture.capture('physics');
          if (fixture.cancellationArmed && jobs[0].progress.phase === 'building') {
            const button = document.querySelector<HTMLButtonElement>('[data-cancel-physics]');
            if (!button || button.hidden) {
              return;
            }
            fixture.cancellationArmed = false;
            fixture.cancelledClicks++;
            button.click();
          }
        });
        const offAssembly = subscribeAssemblyActivity((jobs: any[]) => {
          if (jobs.length) {
            fixture.capture('assembly');
          }
        });
        try {
          const output = await service.execute('kap_export_production', {
            projectId,
            includeTutorial: false,
          });
          const successful = fixture.events.slice();
          const successfulActive = fixture.active.length;
          const successfulVisible = document.querySelectorAll('.physics-progress:not([hidden])').length;
          // Force a new real worker rather than the valid result cached above,
          // then press the reused card's actual cancellation button once running.
          fixture.events = [];
          fixture.cancellationArmed = true;
          clearPhysicsCache();
          let cancelledError: any = null;
          try {
            await service.execute('kap_export_production', { projectId, includeTutorial: false });
          } catch (e: any) {
            cancelledError = { code: e.code, physicsCode: e.details?.physics?.error?.code };
          }
          const cancelled = {
            events: fixture.events.slice(),
            clicks: fixture.cancelledClicks,
            error: cancelledError,
            active: fixture.active.length,
            visible: document.querySelectorAll('.physics-progress:not([hidden])').length,
          };
          fixture.events = [];
          // A manufacturing edit invalidates the existing sheet revision and must
          // fail before rendering or saving another production package.
          await service.execute('kap_manufacturing_set', { projectId, changes: { sheetWidth: 110 } });
          let error: any = null;
          try {
            await service.execute('kap_export_production', { projectId, includeTutorial: false });
          } catch (e: any) {
            error = { code: e.code, message: e.message };
          }
          return {
            output,
            successful,
            successfulActive,
            successfulVisible,
            cancelled,
            failed: fixture.events,
            failedActive: fixture.active.length,
            failedVisible: document.querySelectorAll('.physics-progress:not([hidden])').length,
            error,
          };
        } finally {
          offExport();
          offPhysics();
          offAssembly();
          dispose();
          clearPhysicsCache();
        }
      });
      await firstDownload;
      assert.ok(result.output.size > 1000, 'the real production package must be built');
      assert.equal(result.output.manifest.printing.dpi, 72);
      assert.equal(result.successfulActive, 0);
      assert.equal(result.successfulVisible, 0);
      const active = result.successful.filter((event: any) => event.active.length);
      assert.ok(active.length > 5);
      assert.ok(active.every((event: any) => event.visible === 1));
      const title = active[0].title;
      for (const source of ['assembly', 'physics']) {
        const nested = active.filter((event: any) => event.source === source);
        assert.ok(nested.length, `real ${source} worker activity must be observed inside the export`);
        assert.ok(
          nested.every((event: any) => event.title === title),
          'nested checks retain the parent export title',
        );
      }
      assert.ok(active.some((event: any) => event.active[0].message.includes('正面')));
      assert.ok(active.some((event: any) => event.active[0].message.includes('背面')));
      assert.ok(
        active.some(
          (event: any) =>
            /ZIP/i.test(event.active[0].message) && event.active[0].ratio > 0 && event.active[0].ratio <= 1,
        ),
      );
      assert.equal(
        result.cancelled.clicks,
        1,
        'the live physics worker is cancelled through the shared card button',
      );
      assert.deepEqual(result.cancelled.error, { code: 'PHYSICS_FAILED', physicsCode: 'PHYSICS_CANCELLED' });
      assert.equal(result.cancelled.active, 0);
      assert.equal(result.cancelled.visible, 0);
      assert.ok(
        result.cancelled.events
          .filter((event: any) => event.active.length)
          .every((event: any) => event.visible === 1 && event.title === title),
      );
      assert.equal(
        downloads.length,
        1,
        'cancelled checks and rejected preflight must never write a second production package',
      );
      assert.equal(result.error?.code, 'PRODUCTION_PREFLIGHT_FAILED');
      assert.ok(result.failed.some((event: any) => event.active.length));
      assert.equal(result.failedActive, 0);
      assert.equal(result.failedVisible, 0);
      assert.deepEqual(pageErrors, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
