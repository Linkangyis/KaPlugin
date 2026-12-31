import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser, type Route } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'desktop cancellation reaches the UI during a busy video while ordinary MCP edits stay serial',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'video-mcp-cancel',
      '/__video_mcp',
      '<!doctype html><html><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      const acknowledgements: string[] = [];
      const polls: string[] = [];
      let mainPolls = 0;
      let controlPolls = 0;
      let receiveCancel: ((route: Route) => void) | undefined;
      const cancelPoll = new Promise<Route>((resolve) => {
        receiveCancel = resolve;
      });
      await page.route('**/__kap/bootstrap.js', (route) =>
        route.fulfill({
          contentType: 'application/javascript',
          body: 'window.__KAP_HOST__={baseUrl:location.origin,token:"test-only",instanceId:"cancel-test",appName:"KaPluginEditor",appVersion:"test",protocolVersion:1,exportDir:"isolated-test"};',
        }),
      );
      await page.route('**/__kap/connect', (route) => route.fulfill({ json: { ok: true } }));
      await page.route('**/__kap/heartbeat', (route) => route.fulfill({ json: { ok: true } }));
      await page.route('**/__kap/poll?**', async (route) => {
        polls.push('main');
        mainPolls++;
        if (mainPolls === 1) {
          return route.fulfill({
            json: { command: { id: 'video-1', name: 'kap_export_video', arguments: { projectId: 'p1' } } },
          });
        }
        if (mainPolls === 2) {
          assert.ok(
            acknowledgements.includes('video-1'),
            'ordinary poll may resume only after export acknowledgement',
          );
          return route.fulfill({
            json: { command: { id: 'edit-1', name: 'kap_part_update', arguments: { projectId: 'p1' } } },
          });
        }
        // Keep the long poll pending until browser cleanup, as the real host does.
      });
      await page.route('**/__kap/control-poll?**', (route) => {
        polls.push('control');
        controlPolls++;
        if (controlPolls === 1) {
          receiveCancel!(route);
          receiveCancel = undefined;
        }
      });
      await page.route('**/__kap/result', (route) => {
        acknowledgements.push(route.request().postDataJSON().id);
        return route.fulfill({ json: { ok: true } });
      });
      await page.goto(server.url + '?host=1');
      await page.evaluate(async () => {
        const path = '/src/bridge/desktop.ts';
        const { initializeHost, DesktopBridge } = await import(path);
        await initializeHost();
        const state = {
          events: [] as string[],
          videoActive: false,
          release: null as (() => void) | null,
          bridge: null as any,
        };
        state.bridge = new DesktopBridge(
          async (name: string) => {
            if (name === 'kap_export_video') {
              state.events.push('video-start');
              state.videoActive = true;
              await new Promise<void>((resolve) => {
                state.release = resolve;
              });
              state.events.push('video-finish');
              state.videoActive = false;
              return { cancelled: true };
            }
            if (name === 'kap_export_video_cancel') {
              state.events.push(state.videoActive ? 'cancel-during-video' : 'cancel-too-late');
              state.release!();
              return { cancelled: 1 };
            }
            state.events.push(state.videoActive ? 'edit-overlap' : 'edit-after-video');
            return {};
          },
          () => {},
        );
        (window as any).videoCancelBridge = state;
        await state.bridge.start();
      });
      await page.waitForFunction(() => (window as any).videoCancelBridge.videoActive);
      const control = await cancelPoll;
      assert.equal(mainPolls, 1, 'ordinary loop must still be waiting for the video');
      await control.fulfill({
        json: {
          command: { id: 'cancel-1', name: 'kap_export_video_cancel', arguments: { projectId: 'p1' } },
        },
      });
      await page.waitForFunction(() => (window as any).videoCancelBridge.events.includes('edit-after-video'));
      const events = await page.evaluate(() => {
        const state = (window as any).videoCancelBridge;
        state.bridge.stop();
        return state.events;
      });
      assert.deepEqual(events, ['video-start', 'cancel-during-video', 'video-finish', 'edit-after-video']);
      assert.ok(acknowledgements.includes('cancel-1'));
      assert.ok(polls.includes('control'));
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);

test(
  'video public service validates revision, camera and dimensions and shares the cancellable export task',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'video-service-contract',
      '/__video_service',
      '<!doctype html><html><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      await page.goto(server.url);
      const result = await page.evaluate(async () => {
        const enginePath = '/src/core/engine.ts';
        const servicePath = '/src/io/service.ts';
        const progressPath = '/src/io/export-progress.ts';
        const { EditorEngine } = await import(enginePath);
        const { createToolService } = await import(servicePath);
        const { beginExportProgress } = await import(progressPath);
        const engine = new EditorEngine();
        const service = createToolService(
          engine,
          () => {
            throw new Error('Invalid requests must not access a renderer');
          },
          { progress() {}, tutorialReady() {} },
        );
        const projectId = (await service.execute('kap_project_create', { name: '视频工具验证' })).id;
        const revision = engine.getProject(projectId).revision;
        const failures: any[] = [];
        for (const args of [
          { width: 1279 },
          { height: 721 },
          { fps: 60.5 },
          { fps: 61 },
          { width: 3842 },
          { height: 2162 },
          { bitrateMbps: 51 },
          { startTime: -1 },
          { endTime: 0 },
          { expectedRevision: revision + 1 },
          { cameraId: 'missing' },
        ]) {
          try {
            await service.execute('kap_export_video', { projectId, ...args });
            failures.push({ unexpectedSuccess: args });
          } catch (error: any) {
            failures.push({ args, code: error.code });
          }
        }
        // A same-project progress card is not a video job. Check cancellation
        // against a real job ID with a second cancellable export still active.
        const other = beginExportProgress(engine.getProject(projectId), '生产检查', { cancellable: true });
        const part = await service.execute('kap_part_create', { projectId });
        await service.execute('kap_step_create', { projectId, partIds: [part.id], duration: 1 });
        const sourceRevision = engine.getProject(projectId).revision;
        const job = await service.execute('kap_export_video', { projectId, background: true });
        let missingId = '';
        try {
          await service.execute('kap_export_video_cancel', { projectId, jobId: 'missing' });
        } catch (error: any) {
          missingId = error.code;
        }
        const first = await service.execute('kap_export_video_cancel', { projectId, jobId: job.jobId });
        const second = await service.execute('kap_export_video_cancel', { projectId, jobId: job.jobId });
        let status;
        do {
          await new Promise((resolve) => setTimeout(resolve, 0));
          status = await service.execute('kap_export_video_status', { projectId, jobId: job.jobId });
        } while (status.status === 'running' || status.status === 'writing');
        const aborted = status.status === 'cancelled';
        const otherAborted = other.signal.aborted;
        other.finish();
        const idle = await service.execute('kap_export_video_cancel', { projectId });
        await service.execute('kap_project_create', { name: '其他工程' });
        let inactiveCode = '';
        try {
          await service.execute('kap_export_video', { projectId, cameraId: 'current' });
        } catch (error: any) {
          inactiveCode = error.code;
        }
        return {
          failures,
          first,
          second,
          idle,
          aborted,
          otherAborted,
          missingId,
          revision: sourceRevision,
          currentRevision: engine.getProject(projectId).revision,
          inactiveCode,
          tools: service.catalog
            .filter((entry: any) => entry.name.startsWith('kap_export_video'))
            .map((entry: any) => entry.name),
        };
      });
      assert.equal(result.failures.length, 11);
      assert.ok(result.failures.slice(0, 9).every((value: any) => value.code === 'INVALID_ARGUMENT'));
      assert.equal(result.failures[9].code, 'REVISION_CONFLICT');
      assert.equal(result.failures[10].code, 'NOT_FOUND');
      assert.equal(result.inactiveCode, 'PROJECT_NOT_ACTIVE');
      assert.equal(result.first.cancelled, 1);
      assert.equal(result.second.cancelled, 0);
      assert.equal(result.idle.cancelled, 0);
      assert.equal(result.aborted, true);
      assert.equal(result.otherAborted, false);
      assert.equal(result.missingId, 'NOT_FOUND');
      assert.equal(result.currentRevision, result.revision);
      assert.deepEqual(result.tools, [
        'kap_export_video',
        'kap_export_video_cancel',
        'kap_export_video_status',
      ]);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);

test(
  'background video keeps a stable snapshot, rejects concurrent GPU exports, and remains cancellable after its project closes',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'video-background',
      '/__video_background',
      '<!doctype html><html><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      const downloads: string[] = [];
      page.on('download', (download) => downloads.push(download.suggestedFilename()));
      await page.goto(server.url);
      const result = await page.evaluate(async () => {
        const enginePath = '/src/core/engine.ts';
        const servicePath = '/src/io/service.ts';
        const { EditorEngine } = await import(enginePath);
        const { createToolService } = await import(servicePath);
        const engine = new EditorEngine();
        const service = createToolService(
          engine,
          () => {
            throw new Error('Automatic export needs no editor viewport');
          },
          { progress() {}, tutorialReady() {} },
        );
        const projectId = (await service.execute('kap_project_create', { name: '后台快照原名' })).id;
        const partId = (
          await service.execute('kap_part_create', {
            projectId,
            shape: 'rectangle',
            name: '纸片',
            width: 30,
            height: 30,
          })
        ).id;
        await service.execute('kap_step_create', {
          projectId,
          name: '安装',
          partIds: [partId],
          direction: [0, 1, 0],
          distance: 20,
          duration: 1,
        });
        const revision = engine.getProject(projectId).revision;
        const first = await service.execute('kap_export_video', {
          projectId,
          expectedRevision: revision,
          background: true,
          width: 256,
          height: 256,
          fps: 10,
          bitrateMbps: 1,
          endTime: 0.3,
        });
        await service.execute('kap_project_update', { projectId, changes: { name: '后台期间改名' } });
        const other = (await service.execute('kap_project_create', { name: '另一个工程' })).id;
        let busy = '';
        try {
          await service.execute('kap_export_video', { projectId: other, background: true });
        } catch (error: any) {
          busy = error.code;
        }
        let complete = await service.execute('kap_export_video_status', { projectId, jobId: first.jobId });
        while (['running', 'writing'].includes(complete.status)) {
          await new Promise((resolve) => setTimeout(resolve, 30));
          complete = await service.execute('kap_export_video_status', { projectId, jobId: first.jobId });
        }
        const second = await service.execute('kap_export_video', {
          projectId,
          background: true,
          width: 256,
          height: 256,
          fps: 30,
          bitrateMbps: 1,
        });
        await service.execute('kap_project_close', { projectId });
        // A control query must not touch the large engineering snapshot getters.
        engine.getProject = () => {
          throw new Error('Control operation cloned the project');
        };
        Object.defineProperty(engine, 'state', {
          get() {
            throw new Error('Control operation cloned the workspace');
          },
        });
        const cancelled = await service.execute('kap_export_video_cancel', { projectId });
        let cancellation = await service.execute('kap_export_video_status', {
          projectId,
          jobId: second.jobId,
        });
        while (['running', 'writing'].includes(cancellation.status)) {
          await new Promise((resolve) => setTimeout(resolve, 10));
          cancellation = await service.execute('kap_export_video_status', { projectId, jobId: second.jobId });
        }
        return { revision, first, busy, complete, cancelled, cancellation };
      });
      assert.equal(result.first.status, 'running');
      assert.equal(result.first.result, undefined);
      assert.equal(result.busy, 'VIDEO_EXPORT_BUSY');
      assert.equal(result.complete.status, 'completed', JSON.stringify(result.complete));
      assert.equal(result.complete.result.revision, result.revision);
      assert.equal(result.complete.result.filename, '后台快照原名-assembly.mp4');
      assert.ok(result.complete.result.size > 1000);
      assert.equal(result.cancelled.cancelled, 1);
      assert.equal(result.cancellation.status, 'cancelled');
      assert.equal(result.cancellation.error.code, 'VIDEO_CANCELLED');
      assert.deepEqual(downloads, ['后台快照原名-assembly.mp4']);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
