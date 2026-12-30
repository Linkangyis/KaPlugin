import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { Input, BufferSource, ALL_FORMATS, EncodedPacketSink } from 'mediabunny';
import { internalProject, rackProject, planetaryProject } from './fixtures/g2-projects';
import { fourBarProject } from './fixtures/fourbar-project';
import { camProject } from './fixtures/cam-project';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'all five real board G2 types render changing PNG and fixed whole envelopes; finite rack and nonrepeating cam encode real AVC files',
  {},
  async () => {
    const sources = await Promise.all([
      internalProject(),
      rackProject(),
      planetaryProject(),
      fourBarProject(),
      camProject(),
    ]);
    const server = await startBrowserTestServer(
      'g2-media',
      '/__g2_media',
      '<!doctype html><html><head><meta charset="UTF-8"></head><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({
        channel: 'msedge',
        headless: true,
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
      });
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.addInitScript('window.__name=value=>value');
      await page.goto(server.url);
      const result = await page.evaluate(async (sources) => {
        const ip = '/src/io/image-export.ts';
        const pp = '/src/io/image-plan.ts';
        const vp = '/src/io/video-export.ts';
        const rp = '/src/render/video-frame-renderer.ts';
        const { renderImage } = await import(ip);
        const { planImage } = await import(pp);
        const { exportAssemblyVideo } = await import(vp);
        const { AssemblyVideoRenderer } = await import(rp);
        const rows: any[] = [];
        const pixels = async (blob: Blob) => {
          const b = await createImageBitmap(blob);
          const c = document.createElement('canvas');
          c.width = b.width;
          c.height = b.height;
          const ctx = c.getContext('2d')!;
          ctx.drawImage(b, 0, 0);
          b.close();
          const pixels = ctx.getImageData(0, 0, c.width, c.height).data;
          c.width = c.height = 1;
          return pixels;
        };
        for (const p of sources) {
          const before = JSON.stringify(p);
          const id = p.mechanics!.mechanisms[0].id;
          const request = {
            poseMode: 'mechanism' as const,
            mechanismId: id,
            width: 480,
            height: 360,
            transparent: true,
          };
          const a = await pixels(await renderImage(p, planImage(p, { ...request, inputAngleDeltaRad: 0 })));
          const b = await pixels(await renderImage(p, planImage(p, { ...request, inputAngleDeltaRad: 0.4 })));
          let changed = 0;
          let transparent = 0;
          for (let i = 0; i < a.length; i += 4) {
            if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 40) {
              changed++;
            }
            if (a[i + 3] === 0) {
              transparent++;
            }
          }
          const renderer = new AssemblyVideoRenderer(p, {
            poseMode: 'mechanism',
            mechanismId: id,
            width: 384,
            height: 288,
          });
          await renderer.ready();
          let maxClip = 0;
          const matrix = JSON.stringify(renderer.camera.matrixWorld.elements);
          const projection = JSON.stringify(renderer.camera.projectionMatrix.elements);
          const times =
            id === 'actual-rack' ? [-0.5 / (2 * Math.PI), 0, 0.5 / (2 * Math.PI)] : [0, 0.13, 0.5, 0.9];
          for (const time of times) {
            renderer.render(time);
            for (const record of renderer.assembly.parts.values()) {
              if (record.group.visible) {
                const attr = record.mesh.geometry.getAttribute('position');
                const pt = record.group.position.clone();
                for (let i = 0; i < attr.count; i++) {
                  pt.set(attr.getX(i), attr.getY(i), attr.getZ(i))
                    .applyMatrix4(record.group.matrixWorld)
                    .project(renderer.camera);
                  maxClip = Math.max(maxClip, Math.abs(pt.x), Math.abs(pt.y), Math.abs(pt.z));
                }
              }
            }
          }
          const fixed =
            matrix === JSON.stringify(renderer.camera.matrixWorld.elements) &&
            projection === JSON.stringify(renderer.camera.projectionMatrix.elements);
          const visible = renderer.assembly.parts.size;
          renderer.dispose();
          let bytes: number[] | undefined;
          if (id === 'actual-rack' || id === 'actual-cam') {
            const blob = await exportAssemblyVideo(p, {
              poseMode: 'mechanism',
              mechanismId: id,
              width: 384,
              height: 288,
              fps: 24,
              bitrateMbps: 2,
            });
            bytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
          }
          rows.push({
            id,
            changed,
            transparent,
            maxClip,
            fixed,
            visible,
            actual: p.parts.length,
            bytes,
            unchanged: before === JSON.stringify(p),
          });
        }
        return rows;
      }, sources);
      for (const row of result) {
        assert.ok(row.changed > 25, `${row.id}: ${row.changed} changed pixels`);
        assert.ok(row.transparent > 1000);
        assert.ok(row.maxClip < 1, `${row.id}: material left fixed envelope ${row.maxClip}`);
        assert.equal(row.fixed, true);
        assert.equal(row.visible, row.actual);
        assert.equal(row.unchanged, true);
        if (row.bytes) {
          const input = new Input({
            source: new BufferSource(new Uint8Array(row.bytes)),
            formats: ALL_FORMATS,
          });
          try {
            const track = await input.getPrimaryVideoTrack();
            assert.ok(track);
            assert.equal(await track.getCodec(), 'avc');
            let count = 0;
            for await (const packet of new EncodedPacketSink(track).packets()) {
              assert.ok(Math.abs(packet.timestamp - count / 24) < 1e-6);
              count++;
            }
            assert.equal(count, row.id === 'actual-rack' ? 4 : 24);
          } finally {
            input.dispose();
          }
        }
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
