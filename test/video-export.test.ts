import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, type Browser, type Route } from 'playwright';
import { Input, BufferSource, ALL_FORMATS, EncodedPacketSink } from 'mediabunny';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'real H.264 export preserves exact 60 fps, supports shared-card cancellation and keeps editor state intact',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'video-export',
      '/__video_export',
      '<!doctype html><html><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      const errors: string[] = [];
      const writes: Route[] = [];
      page.on('pageerror', (error) => {
        if (error.message === 'WebSocket closed without opened.' && error.stack?.includes('/@vite/client')) {
          return;
        }
        errors.push(error.message);
      });
      await page.route('**/__kap/bootstrap.js', (route) =>
        route.fulfill({
          contentType: 'application/javascript',
          body: 'window.__KAP_HOST__={baseUrl:location.origin,token:"video-export-test",instanceId:"video-export-test",appName:"KaPluginEditor",appVersion:"test",protocolVersion:1,exportDir:"isolated-test",maxExportBytes:2147483648};',
        }),
      );
      let acceptWrite: ((route: Route) => void) | undefined;
      await page.route('**/__kap/files/export?**', async (route) => {
        writes.push(route);
        const accept = acceptWrite;
        acceptWrite = undefined;
        if (accept) {
          accept(route);
        } else {
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: '{"error":{"code":"UNEXPECTED_WRITE","message":"取消的视频不应写入文件"}}',
          });
        }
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
            throw new Error('Video export must render in its own scene');
          },
          { progress() {}, tutorialReady() {} },
        );
        const projectId = (await service.execute('kap_project_create', { name: '装配视频测试' })).id;
        const first = (
          await service.execute('kap_part_create', {
            projectId,
            shape: 'rectangle',
            code: 'P01',
            name: '第一片',
            width: 80,
            height: 70,
            position: [-50, 2, 0],
          })
        ).id;
        const second = (
          await service.execute('kap_part_create', {
            projectId,
            shape: 'rectangle',
            code: 'P02',
            name: '第二片',
            width: 80,
            height: 70,
            position: [50, 2, 0],
          })
        ).id;
        await service.execute('kap_step_create', {
          projectId,
          name: '插入第一片',
          partIds: [first],
          direction: [0, 1, 0],
          distance: 150,
          duration: 2,
        });
        await service.execute('kap_step_create', {
          projectId,
          name: '插入第二片',
          partIds: [second],
          direction: [1, 0, 0],
          distance: 130,
          duration: 2,
        });
        await service.execute('kap_playback_set', {
          projectId,
          changes: { time: 0.5, playing: false, stepId: null },
        });
        const fixture = {
          engine,
          service,
          projectId,
          original: JSON.stringify(engine.state),
          active: [] as any[],
          ratios: [] as number[],
          result: null as any,
          error: null as any,
          settled: false,
          dispose: mountTaskProgress(),
          unsubscribe() {},
          start(endTime?: number) {
            this.result = this.error = null;
            this.settled = false;
            this.ratios = [];
            void service
              .execute('kap_export_video', {
                projectId,
                width: 640,
                height: 360,
                fps: 60,
                bitrateMbps: 2,
                ...(endTime === undefined ? {} : { endTime }),
                outputPath: 'D:\\isolated-test\\assembly.mp4',
                expectedRevision: engine.getProject(projectId).revision,
              })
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
        fixture.unsubscribe = subscribeExportActivity((jobs: any[]) => {
          fixture.active = jobs;
          if (typeof jobs[0]?.ratio === 'number') {
            fixture.ratios.push(jobs[0].ratio);
          }
        });
        (window as any).videoFixture = fixture;
        fixture.start();
      });
      await page.waitForFunction(() => {
        const f = (window as any).videoFixture;
        if (f.settled && f.error) {
          throw new Error(JSON.stringify(f.error));
        }
        return f.active[0]?.ratio > 0 && f.active[0]?.ratio < 1;
      });
      assert.equal(await page.locator('.physics-progress:not([hidden])').count(), 1);
      await page.locator('.physics-progress [data-cancel-export]').click();
      await page.waitForFunction(() => (window as any).videoFixture.settled);
      const cancelled = await page.evaluate(() => {
        const f = (window as any).videoFixture;
        return { error: f.error, active: f.active, unchanged: JSON.stringify(f.engine.state) === f.original };
      });
      assert.equal(cancelled.error?.code, 'VIDEO_CANCELLED');
      assert.deepEqual(cancelled.active, []);
      assert.equal(cancelled.unchanged, true);
      assert.equal(writes.length, 0, 'cancellation must happen before any native file write');
      assert.equal(await page.locator('.physics-progress:not([hidden])').count(), 0);

      const successfulWrite = new Promise<Route>((resolve) => {
        acceptWrite = resolve;
      });
      await page.evaluate(() => (window as any).videoFixture.start(1.2));
      const route = await successfulWrite;
      const bytes = route.request().postDataBuffer();
      assert.ok(bytes && bytes.length > 1000);
      assert.equal(route.request().headers()['content-type'], 'video/mp4');
      assert.equal(
        new URL(route.request().url()).searchParams.get('outputPath'),
        'D:\\isolated-test\\assembly.mp4',
      );
      assert.equal(
        await page.locator('.physics-progress:not([hidden])').count(),
        1,
        'saving remains covered by the shared progress card',
      );
      assert.equal(
        await page.locator('.physics-progress [data-cancel-export]').count(),
        0,
        'cancellation ends before writing starts',
      );
      const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });
      let metadata: {
        width: number;
        height: number;
        duration: number;
        frameCount: number;
        fps: number;
        codec: string | null;
      };
      try {
        const track = await input.getPrimaryVideoTrack();
        assert.ok(track);
        const stats = await track.computePacketStats();
        const packets = [];
        for await (const packet of new EncodedPacketSink(track).packets()) {
          packets.push(packet);
        }
        assert.equal(await track.getCodec(), 'avc');
        assert.equal(packets.length, 72);
        packets.forEach((packet, i) => {
          assert.ok(Math.abs(packet.timestamp - i / 60) < 1e-6);
          assert.ok(Math.abs(packet.duration - 1 / 60) < 1e-6);
        });
        metadata = {
          width: await track.getCodedWidth(),
          height: await track.getCodedHeight(),
          duration: await input.computeDuration(),
          frameCount: stats.packetCount,
          fps: stats.averagePacketRate,
          codec: await track.getCodec(),
        };
        assert.equal(metadata.width, 640);
        assert.equal(metadata.height, 360);
        assert.equal(metadata.frameCount, 72);
        assert.ok(Math.abs(metadata.fps - 60) < 1e-6);
        assert.ok(Math.abs(metadata.duration - 1.2) < 1e-6);
      } finally {
        input.dispose();
      }
      const decode = await page.evaluate(
        async (values) => {
          const url = URL.createObjectURL(new Blob([new Uint8Array(values)], { type: 'video/mp4' }));
          const video = document.createElement('video');
          video.muted = true;
          video.preload = 'auto';
          document.body.append(video);
          try {
            const loaded = new Promise<void>((resolve, reject) => {
              video.onloadeddata = () => resolve();
              video.onerror = () => reject(new Error(video.error?.message || 'MP4 playback failed'));
            });
            video.src = url;
            await loaded;
            const canvas = document.createElement('canvas');
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const ctx = canvas.getContext('2d')!;
            const frames: Uint8ClampedArray[] = [];
            for (const time of [0.001, 1.15]) {
              const seek = new Promise<void>((resolve) => {
                video.onseeked = () => resolve();
              });
              video.currentTime = time;
              await seek;
              ctx.drawImage(video, 0, 0);
              frames.push(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
            }
            const counts = frames.map((frame) => {
              let colored = 0;
              let white = 0;
              for (let i = 0; i < frame.length; i += 4) {
                if (
                  Math.min(frame[i], frame[i + 1], frame[i + 2]) < 220 &&
                  Math.max(frame[i], frame[i + 1], frame[i + 2]) > 40
                ) {
                  colored++;
                }
                if (Math.min(frame[i], frame[i + 1], frame[i + 2]) > 240) {
                  white++;
                }
              }
              return { colored, white };
            });
            let changed = 0;
            for (let i = 0; i < frames[0].length; i += 4) {
              if (
                Math.abs(frames[0][i] - frames[1][i]) +
                  Math.abs(frames[0][i + 1] - frames[1][i + 1]) +
                  Math.abs(frames[0][i + 2] - frames[1][i + 2]) >
                100
              ) {
                changed++;
              }
            }
            return {
              counts,
              changed,
              duration: video.duration,
              width: video.videoWidth,
              height: video.videoHeight,
            };
          } finally {
            video.removeAttribute('src');
            video.load();
            video.remove();
            URL.revokeObjectURL(url);
          }
        },
        [...bytes],
      );
      assert.equal(decode.width, 640);
      assert.equal(decode.height, 360);
      assert.ok(Math.abs(decode.duration - 1.2) < 1e-6);
      assert.ok(
        decode.counts.every((count) => count.colored > 500 && count.white > 5000),
        'first and late frames show the model on a white background',
      );
      assert.ok(decode.changed > 500, 'decoded frames show actual assembly motion');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ path: 'D:\\isolated-test\\assembly.mp4', bytes: bytes.length }),
      });
      await page.waitForFunction(() => (window as any).videoFixture.settled);
      const success = await page.evaluate(() => {
        const f = (window as any).videoFixture;
        const result = {
          error: f.error,
          result: f.result,
          ratios: f.ratios,
          active: f.active,
          unchanged: f.original === JSON.stringify(f.engine.state),
        };
        f.unsubscribe();
        f.dispose();
        return result;
      });
      assert.equal(success.error, null);
      assert.equal(success.unchanged, true);
      assert.deepEqual(success.active, []);
      assert.ok(success.ratios.some((ratio: number) => ratio > 0 && ratio < 1));
      assert.ok(success.ratios.includes(1));
      assert.equal(writes.length, 1);
      assert.deepEqual(errors, []);
      console.log(
        JSON.stringify({
          metadata,
          decode,
          bytes: bytes.length,
          cancellation: 'passed',
          stateUnchanged: success.unchanged,
        }),
      );
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
