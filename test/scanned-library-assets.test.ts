import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, relative, isAbsolute } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { MATERIAL_PRESETS } from '../src/materials/presets';
import { startBrowserTestServer } from './render-browser-harness';

function jpegDimensions(bytes: Buffer): [number, number] {
  assert.equal(bytes.readUInt16BE(0), 0xffd8, 'JPEG SOI');
  let position = 2;
  while (position + 4 < bytes.length) {
    assert.equal(bytes[position++], 0xff, 'JPEG marker');
    while (bytes[position] === 0xff) {
      position++;
    }
    const marker = bytes[position++];
    if (marker === 0xd9 || marker === 0xda) {
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    const length = bytes.readUInt16BE(position);
    assert.ok(length >= 2 && position + length <= bytes.length);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return [bytes.readUInt16BE(position + 5), bytes.readUInt16BE(position + 3)];
    }
    position += length;
  }
  throw new Error('JPEG has no supported SOF dimensions');
}

test('all 72 bundled scan maps match their SHA-256, actual JPEG dimensions and CC0 provenance', async () => {
  const presets = MATERIAL_PRESETS.filter((preset) => preset.scan);
  const paths = new Set<string>();
  const root = resolve('public');
  assert.equal(presets.length, 18);
  for (const preset of presets) {
    assert.equal(preset.source?.provider, 'Poly Haven');
    assert.equal(preset.source?.license, 'CC0-1.0');
    assert.equal(preset.source?.url, `https://polyhaven.com/a/${preset.source?.assetId}`);
    assert.ok(preset.source?.authors.length);
    assert.equal(preset.source?.licenseUrl, 'https://polyhaven.com/license');
    assert.ok(preset.tileSizeMm.every((value) => Number.isFinite(value) && value > 0));
    for (const key of ['color', 'preview', 'normal', 'roughness'] as const) {
      const entry = preset.scan![key]!;
      assert.ok(entry, `${preset.id} ${key}`);
      assert.match(entry.path, /^\/materials\/polyhaven\/[a-z0-9_]+\/[a-z0-9_]+\.jpg$/);
      const path = resolve(root, '.' + entry.path);
      const child = relative(root, path);
      assert.ok(!child.startsWith('..') && !isAbsolute(child));
      assert.ok(!paths.has(path));
      paths.add(path);
      const bytes = await readFile(path);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256, entry.path);
      assert.deepEqual(jpegDimensions(bytes), [entry.width, entry.height], entry.path);
      assert.deepEqual([entry.width, entry.height], key === 'color' ? [4096, 4096] : [1024, 1024]);
      if (key === 'normal') {
        assert.match(entry.path, /_nor_gl_1k\.jpg$/);
      }
    }
  }
  assert.equal(paths.size, 72);
});

test(
  'every real scanned material prints and renders offline; shared swatches and GLB retain PBR maps',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'scan-assets',
      '/__scan-assets',
      '<!doctype html><html><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      const external: string[] = [];
      await page.addInitScript('globalThis.__name=(value)=>value;');
      await page.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (['http:', 'https:'].includes(url.protocol) && url.origin !== server.origin) {
          external.push(url.href);
          void route.abort();
        } else {
          void route.continue();
        }
      });
      await page.goto(server.url);
      const result = await page.evaluate(async () => {
        const mp = '/src/materials/presets.ts';
        const ip = '/src/render/preset-images.ts';
        const wp = '/src/render/material-swatches.ts';
        const ep = '/src/core/engine.ts';
        const xp = '/src/io/render-exports.ts';
        const { MATERIAL_PRESETS } = await import(mp);
        const { loadPresetImage } = await import(ip);
        const { getMaterialSwatch, disposeMaterialSwatches } = await import(wp);
        const { EditorEngine } = await import(ep);
        const { exportGLB, createPrintCanvas } = await import(xp);
        const presets = MATERIAL_PRESETS.filter((preset: any) => preset.scan);
        const sourceSizes: any[] = [];
        const swatches: any[] = [];
        const sourcePixelStats: any[] = [];
        let contexts = 0;
        const prototype = HTMLCanvasElement.prototype;
        const original = prototype.getContext;
        prototype.getContext = function (this: HTMLCanvasElement, ...args: any[]) {
          if (args[0] === 'webgl2' || args[0] === 'webgl') {
            contexts++;
          }
          return (original as any).apply(this, args);
        } as any;
        try {
          for (const preset of presets) {
            const source = await loadPresetImage(preset, 'print');
            sourceSizes.push([source.width, source.height]);
            const sample = document.createElement('canvas');
            sample.width = sample.height = 48;
            sample.getContext('2d')!.drawImage(source, 0, 0, 48, 48);
            source.width = source.height = 1;
            const pixels = sample.getContext('2d')!.getImageData(0, 0, 48, 48).data;
            const values = new Set<number>();
            for (let index = 0; index < pixels.length; index += 4) {
              values.add(pixels[index] * 65536 + pixels[index + 1] * 256 + pixels[index + 2]);
            }
            sourcePixelStats.push(values.size);
            const url = await getMaterialSwatch(preset.id);
            const image = new Image();
            image.src = url;
            await image.decode();
            sample.width = image.naturalWidth;
            sample.height = image.naturalHeight;
            sample.getContext('2d')!.drawImage(image, 0, 0);
            const data = sample.getContext('2d')!.getImageData(0, 0, sample.width, sample.height).data;
            let opaque = 0;
            for (let index = 3; index < data.length; index += 4) {
              if (data[index] > 128) {
                opaque++;
              }
            }
            swatches.push({ id: preset.id, url, width: sample.width, height: sample.height, opaque });
            sample.width = sample.height = 1;
            image.removeAttribute('src');
          }
          await disposeMaterialSwatches();
        } finally {
          prototype.getContext = original;
        }
        const engine = new EditorEngine();
        const projectId = (
          await engine.execute('kap_project_create', { name: 'Offline scanned GLB verification' })
        ).id;
        for (const [index, presetId] of [
          'ph-muddy-tracks',
          'ph-rubble',
          'ph-wood-floor-worn',
          'ph-red-brick-plaster-patch-02',
        ].entries()) {
          const materialId = (
            await engine.execute('kap_material_create', {
              projectId,
              presetId,
              backPresetId: presetId,
              textureRotation: index === 1 ? 25 : 0,
              backTextureRotation: index === 2 ? -15 : 0,
            })
          ).id;
          await engine.execute('kap_part_create', {
            projectId,
            materialId,
            width: 65,
            height: 50,
            position: [index * 70, 0, 0],
            rotation: [-90, 0, 0],
          });
        }
        const project = engine.getProject();
        const printed = await createPrintCanvas(project, project.parts[0], 'front', 65, 50, 300);
        const printSize = [printed.width, printed.height];
        printed.width = printed.height = 1;
        const blob = await exportGLB(project);
        const bytes = await blob.arrayBuffer();
        const header = new DataView(bytes);
        if (header.getUint32(0, true) !== 0x46546c67) {
          throw new Error('Invalid GLB magic');
        }
        const jsonLength = header.getUint32(12, true);
        const json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, jsonLength)));
        const surfaceMaterials = json.materials.filter(
          (material: any) => material.pbrMetallicRoughness?.baseColorTexture,
        );
        return {
          sourceSizes,
          sourcePixelStats,
          contexts,
          swatches: swatches.map(({ url, ...item }: any) => item),
          uniqueSwatches: new Set(swatches.map((item: any) => item.url)).size,
          printSize,
          glb: {
            bytes: blob.size,
            materials: surfaceMaterials.length,
            pbr: surfaceMaterials.every(
              (material: any) =>
                material.normalTexture && material.pbrMetallicRoughness.metallicRoughnessTexture,
            ),
            embeddedImages: json.images.every(
              (image: any) => Number.isInteger(image.bufferView) && !image.uri,
            ),
            imageCount: json.images.length,
          },
        };
      });
      assert.equal(result.sourceSizes.length, 18);
      for (const size of result.sourceSizes) {
        assert.deepEqual(size, [4096, 4096]);
      }
      assert.ok(result.sourcePixelStats.every((count: number) => count > 128));
      assert.equal(result.contexts, 1);
      assert.equal(result.swatches.length, 18);
      assert.equal(result.uniqueSwatches, 18);
      assert.ok(
        result.swatches.every(
          (swatch: any) => swatch.width === 176 && swatch.height === 176 && swatch.opaque > 10000,
        ),
      );
      assert.deepEqual(result.printSize, [768, 591]);
      assert.equal(result.glb.materials, 8);
      assert.ok(
        result.glb.bytes > 1000000 &&
          result.glb.pbr &&
          result.glb.embeddedImages &&
          result.glb.imageCount >= 12,
      );
      assert.deepEqual(external, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
