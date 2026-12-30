import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'bundled scan tiles load only trusted catalog resources, release decoded images and preserve print UV/layers',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'scanned-compositor',
      '/__scanned-compositor',
      '<!doctype html><html><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      await page.addInitScript('globalThis.__name = (value) => value;');
      await page.goto(server.url);
      const fixture = await page.evaluate(async () => {
        const make = async (size: number) => {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = size;
          const ctx = canvas.getContext('2d')!;
          ['#ff0000', '#00ff00', '#0000ff', '#ffff00'].forEach((color, i) => {
            ctx.fillStyle = color;
            ctx.fillRect(((i % 2) * size) / 2, (Math.floor(i / 2) * size) / 2, size / 2, size / 2);
          });
          const dataUrl = canvas.toDataURL();
          const buffer = Uint8Array.from(atob(dataUrl.split(',')[1]), (c) => c.charCodeAt(0));
          const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer)), (byte) =>
            byte.toString(16).padStart(2, '0'),
          ).join('');
          canvas.width = canvas.height = 1;
          return { dataUrl, sha256, width: size, height: size };
        };
        return { color: await make(128), preview: await make(32) };
      });
      const requests: string[] = [];
      await page.route('**/materials/polyhaven/scan_loader_test/*', async (route) => {
        const file = new URL(route.request().url()).pathname.split('/').at(-1)!;
        requests.push(file);
        if (file === 'missing.png') {
          await route.fulfill({ status: 404, body: 'missing' });
          return;
        }
        const content =
          file === 'broken.png'
            ? Buffer.from('not an image')
            : Buffer.from(
                (file === 'color.png' ? fixture.color : fixture.preview).dataUrl.split(',')[1],
                'base64',
              );
        await route.fulfill({ status: 200, contentType: 'image/png', body: content });
      });
      const result = await page.evaluate(async (fixture) => {
        const catalogPath = '/src/materials/presets.ts';
        const loaderPath = '/src/render/preset-images.ts';
        const compositorPath = '/src/render/material-compositor.ts';
        const enginePath = '/src/core/engine.ts';
        const { MATERIAL_PRESETS } = await import(catalogPath);
        const { loadPresetImage, loadPresetMap } = await import(loaderPath);
        const { composeMaterialFace, createPresetTile } = await import(compositorPath);
        const { EditorEngine } = await import(enginePath);
        const entry = (name: string, data: any) => ({
          path: `/materials/polyhaven/scan_loader_test/${name}.png`,
          width: data.width,
          height: data.height,
          sha256: data.sha256,
        });
        const preset = {
          ...MATERIAL_PRESETS[0],
          id: 'scan-loader-test',
          label: 'Scan loader fixture',
          pattern: 'scan',
          tileSizeMm: [40, 40],
          scan: {
            color: entry('color', fixture.color),
            preview: entry('preview', fixture.preview),
            normal: entry('normal', fixture.preview),
          },
        };
        MATERIAL_PRESETS.push(preset);
        const failures: Record<string, string> = {};
        const fails = async (name: string, action: () => unknown) => {
          try {
            await action();
            failures[name] = 'NO ERROR';
          } catch (error) {
            failures[name] = String(error);
          }
        };
        let closed = 0;
        const originalClose = ImageBitmap.prototype.close;
        ImageBitmap.prototype.close = function () {
          closed++;
          return originalClose.call(this);
        };
        const owned: HTMLCanvasElement[] = [];
        try {
          const print = await loadPresetImage(preset, 'print');
          const preview = await loadPresetImage(preset);
          const copy = await loadPresetImage({
            ...preset,
            scan: {
              ...preset.scan,
              preview: { ...preset.scan.preview, path: 'https://invalid.example/texture.png' },
            },
          });
          owned.push(print, preview, copy);
          const dimensions = [print.width, preview.width, copy.width];
          preview.width = preview.height = 1;
          const independent = copy.width === 32;
          const normal = await loadPresetMap(preset, 'normal');
          owned.push(normal);
          const absent = await loadPresetMap(preset, 'roughness');
          await fails('unknown', () => loadPresetImage({ ...preset, id: 'unknown-scan' }));
          await fails('sync', () => createPresetTile(preset));
          const saved = { ...preset.scan.color };
          for (const [name, changes] of [
            ['external', { path: 'https://invalid.example/texture.png' }],
            ['traversal', { path: '/materials/polyhaven/scan_loader_test/../color.png' }],
            ['hash', { sha256: '0'.repeat(64) }],
            ['dimensions', { width: 127 }],
            ['missing', { path: '/materials/polyhaven/scan_loader_test/missing.png' }],
          ] as const) {
            Object.assign(preset.scan.color, saved, changes);
            await fails(name, () => loadPresetImage(preset, 'print'));
          }
          const badData = new TextEncoder().encode('not an image');
          const badHash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', badData)), (byte) =>
            byte.toString(16).padStart(2, '0'),
          ).join('');
          Object.assign(preset.scan.color, saved, {
            path: '/materials/polyhaven/scan_loader_test/broken.png',
            sha256: badHash,
          });
          await fails('decode', () => loadPresetImage(preset, 'print'));
          Object.assign(preset.scan.color, saved);
          const engine = new EditorEngine();
          const { id: projectId } = await engine.execute('kap_project_create', {});
          const { id: materialId } = await engine.execute('kap_material_create', {
            projectId,
            presetId: preset.id,
            backPresetId: preset.id,
          });
          await engine.execute('kap_part_create', { projectId, materialId, width: 80, height: 40 });
          const project = engine.getProject();
          const part = project.parts[0];
          const material = project.materials.find((item: any) => item.id === materialId);
          const options = { widthPx: 800, heightPx: 400, widthMm: 80, heightMm: 40 };
          const pixel = (canvas: HTMLCanvasElement, x: number, y: number) =>
            [...canvas.getContext('2d')!.getImageData(x, y, 1, 1).data].slice(0, 3);
          const plain = await composeMaterialFace(part, material, project, false, options);
          owned.push(plain);
          const samples = [100, 300, 500, 700].map((x) => pixel(plain, x, 100));
          material.textureRotation = 90;
          const rotated = await composeMaterialFace(part, material, project, false, {
            ...options,
            purpose: 'preview',
          });
          owned.push(rotated);
          const rotatedPixel = pixel(rotated, 100, 100);
          material.textureRotation = 0;
          material.backTextureRotation = -90;
          const back = await composeMaterialFace(part, material, project, true, options);
          owned.push(back);
          const backPixel = pixel(back, 100, 100);
          const overlay = document.createElement('canvas');
          overlay.width = overlay.height = 4;
          overlay.getContext('2d')!.fillStyle = '#ffffff';
          overlay.getContext('2d')!.fillRect(0, 0, 4, 4);
          const dataUrl = overlay.toDataURL();
          overlay.width = overlay.height = 1;
          project.assets.push({ id: 'white', name: 'white', mime: 'image/png', dataUrl });
          material.textureLayers = [
            {
              id: 'overlay',
              name: 'overlay',
              assetId: 'white',
              visible: true,
              opacity: 1,
              position: [0, 0],
              size: [20, 20],
              rotation: 0,
              flipX: false,
              flipY: false,
              fit: 'stretch',
            },
          ];
          material.textureFilters = { brightness: 0.5 };
          const layered = await composeMaterialFace(part, material, project, false, options);
          owned.push(layered);
          return {
            dimensions,
            independent,
            normalSize: normal.width,
            absent: absent === undefined,
            failures,
            samples,
            rotatedPixel,
            backPixel,
            overlayPixel: pixel(layered, 400, 200),
            filteredPixel: pixel(layered, 100, 100),
            closed,
          };
        } finally {
          ImageBitmap.prototype.close = originalClose;
          for (const canvas of owned) {
            canvas.width = canvas.height = 1;
          }
          MATERIAL_PRESETS.pop();
        }
      }, fixture);
      assert.deepEqual(result.dimensions, [128, 32, 32]);
      assert.ok(result.independent);
      assert.equal(result.normalSize, 32);
      assert.ok(result.absent);
      assert.ok(result.closed >= 9);
      assert.match(result.failures.unknown, /不是已安装/);
      assert.match(result.failures.sync, /异步/);
      assert.match(result.failures.external, /路径无效/);
      assert.match(result.failures.traversal, /路径无效/);
      assert.match(result.failures.hash, /校验失败/);
      assert.match(result.failures.dimensions, /尺寸不符/);
      assert.match(result.failures.missing, /HTTP 404/);
      assert.match(result.failures.decode, /无法解码/);
      assert.deepEqual(result.samples, [
        [0, 255, 0],
        [255, 0, 0],
        [0, 255, 0],
        [255, 0, 0],
      ]);
      assert.deepEqual(result.rotatedPixel, [255, 255, 0]);
      assert.deepEqual(result.backPixel, [255, 0, 0]);
      for (const value of result.overlayPixel) {
        assert.ok(value >= 127 && value <= 128);
      }
      assert.equal(result.filteredPixel[0], 0);
      assert.ok(result.filteredPixel[1] >= 127 && result.filteredPixel[1] <= 128);
      assert.equal(result.filteredPixel[2], 0);
      assert.ok(
        requests.includes('color.png') && requests.includes('preview.png') && requests.includes('normal.png'),
      );
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
