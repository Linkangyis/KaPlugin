import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'video frames use fixed motion framing, correct first-step visibility and one disposable canvas',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'video-frames',
      '/__video_frames',
      '<!doctype html><html><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(server.url);
      const result = await page.evaluate(async () => {
        const rendererPath = '/src/render/video-frame-renderer.ts';
        const defaultPath = '/src/core/defaults.ts';
        const { AssemblyVideoRenderer } = await import(rendererPath);
        const { createProject } = await import(defaultPath);
        const project = createProject('视频取景验证');
        project.parts = [
          ['a', 850],
          ['b', 960],
        ].map(([id, x]) => ({
          id,
          name: id,
          code: id,
          outline: [
            [0, 0],
            [100, 0],
            [100, 80],
            [0, 80],
          ],
          holes: [],
          thickness: 2,
          position: [x, 10, 50],
          rotation: [0, 30, 10],
          moduleId: null,
          materialId: project.materials[0].id,
          visible: true,
          locked: false,
          notes: '',
        }));
        project.steps = [
          {
            id: 'one',
            name: '先插第一片',
            partIds: ['a'],
            direction: [-4, 1, 0],
            distance: 300,
            duration: 1,
            notes: '',
            cameraId: null,
          },
          {
            id: 'two',
            name: '再插第二片',
            partIds: ['b'],
            direction: [0, 2, 1],
            distance: 480,
            duration: 2,
            notes: '',
            cameraId: null,
          },
          {
            id: 'three',
            name: '重复第一片',
            partIds: ['a'],
            direction: [3, 0, -1],
            distance: 260,
            duration: 1,
            notes: '',
            cameraId: null,
          },
        ];
        const original = JSON.stringify(project);
        const reports: any[] = [];
        for (const projection of ['orthographic', 'perspective']) {
          for (const [width, height] of [
            [640, 360],
            [240, 480],
          ]) {
            const renderer = new AssemblyVideoRenderer(project, {
              width,
              height,
              camera: {
                id: 'test',
                name: '选定方向',
                position: [500, 350, 650],
                target: [0, 0, 0],
                projection,
                zoom: 4,
              },
            });
            await renderer.ready();
            const first = renderer.render(0);
            const camera = renderer.camera;
            const projectionBefore = [...camera.projectionMatrix.elements];
            const poseBefore = [...camera.matrixWorld.elements];
            const firstVisible = [...renderer.assembly.parts.values()]
              .filter((record: any) => record.group.visible)
              .map((record: any) => record.part.id);
            const firstPosition = renderer.assembly.parts.get('a').group.position.toArray();
            let maxClip = 0;
            let reused = true;
            for (const time of [0, 0.5, 0.999, 1, 2, 2.999, 3, 3.5, 4]) {
              reused &&= renderer.render(time) === first;
              for (const record of renderer.assembly.parts.values()) {
                if (record.group.visible) {
                  const box = record.mesh.geometry.boundingBox;
                  for (const x of [box.min.x, box.max.x]) {
                    for (const y of [box.min.y, box.max.y]) {
                      for (const z of [box.min.z, box.max.z]) {
                        const point = record.group.position
                          .clone()
                          .set(x, y, z)
                          .applyMatrix4(record.group.matrixWorld)
                          .project(camera);
                        maxClip = Math.max(maxClip, Math.abs(point.x), Math.abs(point.y), Math.abs(point.z));
                      }
                    }
                  }
                }
              }
            }
            const surface = document.createElement('canvas');
            surface.width = width;
            surface.height = height;
            const ctx = surface.getContext('2d')!;
            ctx.drawImage(first, 0, 0);
            const pixels = ctx.getImageData(0, 0, width, height).data;
            let coloredPixels = 0;
            for (let i = 0; i < pixels.length; i += 4) {
              if (Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) < 220) {
                coloredPixels++;
              }
            }
            const stable =
              JSON.stringify(projectionBefore) === JSON.stringify(camera.projectionMatrix.elements) &&
              JSON.stringify(poseBefore) === JSON.stringify(camera.matrixWorld.elements);
            const dimensions = [first.width, first.height];
            renderer.dispose();
            renderer.dispose();
            let closed = false;
            try {
              renderer.render(1);
            } catch {
              closed = true;
            }
            reports.push({
              projection,
              width,
              height,
              dimensions,
              firstVisible,
              firstPosition,
              maxClip,
              reused,
              stable,
              coloredPixels,
              closed,
              released: first.width === 1 && first.height === 1,
            });
          }
        }
        const cancelled = new AssemblyVideoRenderer(project, { width: 320, height: 240 });
        const preparing = cancelled.ready();
        cancelled.dispose();
        let cancelRejected = false;
        try {
          await preparing;
        } catch {
          cancelRejected = true;
        }
        const corrupt = structuredClone(project);
        corrupt.materials[0].textureAssetId = 'invalid';
        corrupt.assets = [
          { id: 'invalid', name: '损坏图片', mime: 'image/png', dataUrl: 'data:image/png;base64,AAAA' },
        ];
        const failed = new AssemblyVideoRenderer(corrupt, { width: 320, height: 240 });
        let failedReleased = false;
        try {
          await failed.ready();
        } catch {
          failedReleased = failed.disposed && !failed.renderer && !failed.assembly;
        }
        return { reports, unchanged: original === JSON.stringify(project), cancelRejected, failedReleased };
      });
      assert.equal(result.unchanged, true);
      assert.equal(result.cancelRejected, true);
      assert.equal(result.failedReleased, true);
      for (const report of result.reports) {
        assert.deepEqual(report.dimensions, [report.width, report.height]);
        assert.deepEqual(report.firstVisible, ['a']);
        assert.ok(report.firstPosition[0] < 600, 'first frame starts at the insertion offset');
        assert.ok(
          report.maxClip < 1,
          `${report.projection} ${report.width}×${report.height} contains all motion`,
        );
        assert.ok(report.stable && report.reused, 'camera and canvas remain fixed across timeline samples');
        assert.ok(report.coloredPixels > 200, 'actual WebGL pixels contain the model');
        assert.ok(report.closed && report.released, 'dispose clears drawing buffer and rejects new frames');
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
