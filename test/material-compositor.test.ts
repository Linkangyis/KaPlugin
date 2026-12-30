import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium, type Browser } from 'playwright';
import { MATERIAL_PRESETS } from '../src/materials/presets';
import { startBrowserTestServer } from './render-browser-harness';

test('offline material library exposes 78 stable physical presets across twelve categories', () => {
  assert.equal(MATERIAL_PRESETS.length, 78);
  assert.equal(new Set(MATERIAL_PRESETS.map((item) => item.id)).size, 78);
  assert.ok(new Set(MATERIAL_PRESETS.map((item) => item.category)).size >= 12);
  for (const preset of MATERIAL_PRESETS) {
    assert.ok(preset.tileSizeMm.every((value) => value > 0));
    assert.ok(preset.roughness >= 0 && preset.roughness <= 1);
    assert.ok(preset.metalness >= 0 && preset.metalness <= 1);
    assert.equal(preset.colors.length, 3);
  }
});

test(
  'composited surfaces preserve old UVs, physical sides, image placement, alpha order and shared source lifetime',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'materials',
      '/__materials',
      '<!doctype html><html><meta charset="utf-8"><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => {
        if (error.message === 'WebSocket closed without opened.' && error.stack?.includes('/@vite/client')) {
          return;
        }
        errors.push(error.message);
      });
      await page.goto(server.url);
      const result = await page.evaluate(async () => {
        const ep = '/src/core/engine.ts';
        const tp = '/src/render/textures.ts';
        const xp = '/src/io/render-exports.ts';
        const sp = '/src/render/scene.ts';
        const cp = '/src/render/texture-source-cache.ts';
        const gp = '/node_modules/three/examples/jsm/loaders/GLTFLoader.js';
        const pp = '/src/editor/texture-panel.ts';
        const { EditorEngine } = await import(ep);
        const { textureFor, composeTextureFace } = await import(tp);
        const { createPrintCanvas, exportGLB } = await import(xp);
        const { RenderAssembly } = await import(sp);
        const { TextureSourceCache } = await import(cp);
        const { GLTFLoader } = await import(gp);
        const { renderClippedTexture } = await import(pp);
        const helpers = {
          image(colors: string[]) {
            const c = document.createElement('canvas');
            c.width = c.height = 32;
            const ctx = c.getContext('2d')!;
            colors.forEach((color, i) => {
              ctx.fillStyle = color;
              ctx.fillRect((i % 2) * 16, Math.floor(i / 2) * 16, 16, 16);
            });
            return c.toDataURL();
          },
          pixel(c: HTMLCanvasElement, x: number, y: number) {
            return [...c.getContext('2d')!.getImageData(Math.floor(x), Math.floor(y), 1, 1).data];
          },
          sample(c: HTMLCanvasElement) {
            return [
              [0.09, 0.11],
              [0.33, 0.22],
              [0.59, 0.16],
              [0.91, 0.37],
              [0.16, 0.7],
              [0.43, 0.54],
              [0.75, 0.83],
              [0.95, 0.92],
            ].map(([x, y]) => this.pixel(c, c.width * x, c.height * y));
          },
          layer(id: string, assetId: string, changes: Record<string, unknown> = {}) {
            return {
              id,
              name: id,
              assetId,
              visible: true,
              opacity: 1,
              position: [0, 0],
              size: [20, 12],
              rotation: 0,
              flipX: false,
              flipY: false,
              fit: 'stretch',
              ...changes,
            };
          },
        };
        const engine = new EditorEngine();
        const { id: projectId } = await engine.execute('kap_project_create', {});
        const assets: { id: string }[] = [];
        for (const [name, colors] of [
          ['chart', ['#ef2525', '#17be39', '#164bec', '#e4c721']],
          ['red', ['#ee2020', '#ee2020', '#ee2020', '#ee2020']],
          ['blue', ['#2040ee', '#2040ee', '#2040ee', '#2040ee']],
        ] as [string, string[]][]) {
          assets.push(
            await engine.execute('kap_asset_create', {
              projectId,
              name,
              mime: 'image/png',
              dataUrl: helpers.image(colors),
            }),
          );
        }
        const { id: materialId } = await engine.execute('kap_material_create', {
          projectId,
          name: 'UV comparison',
          textureAssetId: assets[0].id,
          backTextureAssetId: assets[0].id,
          textureScale: [1.4, 0.8],
          textureOffset: [0.12, -0.08],
          textureRotation: 37,
          backTextureScale: [0.8, 1.1],
          backTextureOffset: [-0.17, 0.2],
          backTextureRotation: -23,
        });
        await engine.execute('kap_part_create', { projectId, materialId, width: 80, height: 40 });
        const project = engine.getProject();
        const part = project.parts[0];
        const material = project.materials.find((item: any) => item.id === materialId);
        const baselineF = await createPrintCanvas(project, part, 'front', 80, 40, 127);
        const baselineB = await createPrintCanvas(project, part, 'back', 80, 40, 127);
        material.textureLayers = [helpers.layer('outside', assets[1].id, { position: [300, 300] })];
        material.backTextureLayers = [helpers.layer('outside', assets[1].id, { position: [300, 300] })];
        const composedF = await createPrintCanvas(project, part, 'front', 80, 40, 127);
        const composedB = await createPrintCanvas(project, part, 'back', 80, 40, 127);
        const uv = {
          legacyFront: helpers.sample(baselineF),
          composedFront: helpers.sample(composedF),
          legacyBack: helpers.sample(baselineB),
          composedBack: helpers.sample(composedB),
        };
        part.flipPrint = true;
        const flip = await createPrintCanvas(project, part, 'front', 80, 40, 127);
        const flipSamples = helpers.sample(flip);
        part.flipPrint = false;
        material.textureAssetId = null;
        material.backTextureAssetId = null;
        material.type = 'image';
        material.color = '#ffffff';
        material.backColor = '#ffffff';
        material.textureScale = [1, 1];
        material.textureOffset = [0, 0];
        material.textureRotation = 0;
        // The legacy paper foundation contains ID-seeded fibres even with a white base colour.
        // Compare untouched pixels against that exact foundation, rather than assuming solid white.
        const background = await composeTextureFace(
          part,
          { ...material, textureLayers: [] },
          project,
          false,
          { widthPx: 400, heightPx: 200, widthMm: 80, heightMm: 40 },
        );
        const backgroundOutside = helpers.pixel(background, 40, 75);
        material.textureLayers = [
          helpers.layer('red', assets[1].id, { position: [10, 5] }),
          helpers.layer('blue', assets[2].id, { position: [10, 5], opacity: 0.5 }),
        ];
        material.backTextureLayers = [];
        const overlay = await createPrintCanvas(project, part, 'front', 80, 40, 127);
        const overlayCenter = helpers.pixel(overlay, 250, 75);
        const outside = helpers.pixel(overlay, 40, 75);
        material.textureLayers.reverse();
        const reverse = await createPrintCanvas(project, part, 'front', 80, 40, 127);
        const reversed = helpers.pixel(reverse, 250, 75);
        material.textureLayers = [
          helpers.layer('chart', assets[0].id, {
            position: [-10, -5],
            size: [20, 10],
            rotation: 90,
            flipX: true,
            fit: 'stretch',
          }),
        ];
        const transformed = await createPrintCanvas(project, part, 'front', 80, 40, 127);
        const transformSamples = [
          [157, 92],
          [157, 157],
          [142, 92],
          [142, 157],
        ].map(([x, y]) => helpers.pixel(transformed, x, y));
        material.textureAssetId = assets[1].id;
        material.textureLayers = [helpers.layer('fit', assets[2].id, { size: [20, 10], fit: 'contain' })];
        const contain = await createPrintCanvas(project, part, 'front', 80, 40, 127);
        const containMargin = helpers.pixel(contain, 160, 100);
        material.textureLayers[0].fit = 'cover';
        const cover = await createPrintCanvas(project, part, 'front', 80, 40, 127);
        const coverMargin = helpers.pixel(cover, 160, 100);
        const nonRepeating = helpers.pixel(cover, 60, 100);
        const clipped = await renderClippedTexture(
          project,
          {
            ...part,
            holes: [
              [
                [-5, -5],
                [5, -5],
                [5, 5],
                [-5, 5],
              ],
            ],
          },
          'front',
          400,
        );
        const holeAlpha = helpers.pixel(clipped, clipped.width / 2, clipped.height / 2)[3];
        material.textureAssetId = null;
        material.presetId = 'ivory-paper';
        const pool = new TextureSourceCache();
        const copy = { ...part, id: 'copied', code: 'P02' };
        const [sharedA, sharedB] = await Promise.all([
          textureFor(part, material, project, false, pool),
          textureFor(copy, material, project, false, pool),
        ]);
        const sharedSource = sharedA.source === sharedB.source;
        const sharedWidth = sharedB.image.width;
        sharedA.dispose();
        const retainedWidth = sharedB.image.width;
        sharedB.dispose();
        const retiredWidth = sharedB.source.data === null;
        pool.dispose();
        material.textureLayers = [helpers.layer('blue', assets[2].id)];
        const assembly = new RenderAssembly(project);
        await assembly.ready;
        const oldTexture = assembly.parts.get(part.id).textures[0];
        const oldBlue = helpers.pixel(
          oldTexture.image,
          oldTexture.image.width / 2,
          oldTexture.image.height / 2,
        );
        const updated = structuredClone(project);
        updated.assets.find((asset: any) => asset.id === assets[2].id).dataUrl = helpers.image([
          '#f7ed22',
          '#f7ed22',
          '#f7ed22',
          '#f7ed22',
        ]);
        assembly.updateProject(updated);
        await assembly.ready;
        const newTexture = assembly.parts.get(part.id).textures[0];
        const newYellow = helpers.pixel(
          newTexture.image,
          newTexture.image.width / 2,
          newTexture.image.height / 2,
        );
        const replaced = oldTexture !== newTexture;
        assembly.dispose();
        material.roughness = 0.61;
        material.metalness = 0.12;
        material.backRoughness = 0.25;
        material.backMetalness = 0.7;
        const loaded = await new GLTFLoader().parseAsync(await (await exportGLB(project)).arrayBuffer(), '');
        const glb: any[] = [];
        loaded.scene.traverse((node: any) => {
          if (node.isMesh) {
            const normalZ = node.geometry.getAttribute('normal').getZ(node.geometry.index?.getX(0) ?? 0);
            for (const m of Array.isArray(node.material) ? node.material : [node.material]) {
              if (m.map) {
                const c = document.createElement('canvas');
                c.width = c.height = 32;
                c.getContext('2d')!.drawImage(m.map.image, 0, 0, 32, 32);
                glb.push({
                  normalZ,
                  pixel: helpers.pixel(c, 16, 16),
                  roughness: m.roughness,
                  metalness: m.metalness,
                });
              }
            }
          }
        });
        return {
          uv,
          flipSamples,
          overlayCenter,
          outside,
          backgroundOutside,
          reversed,
          transformSamples,
          containMargin,
          coverMargin,
          nonRepeating,
          holeAlpha,
          sharedSource,
          sharedWidth,
          retainedWidth,
          retiredWidth,
          oldBlue,
          newYellow,
          replaced,
          glb,
        };
      });
      // Compare interior colour patches; Canvas and WebGL interpolate sRGB boundary pixels differently.
      for (const side of ['Front', 'Back'] as const) {
        for (const i of [1, 4, 6, 7]) {
          for (let c = 0; c < 4; c++) {
            assert.ok(
              Math.abs(result.uv[`legacy${side}`][i][c] - result.uv[`composed${side}`][i][c]) <= 5,
              JSON.stringify({ side, index: i, ...result.uv }),
            );
          }
        }
      }
      assert.deepEqual(result.flipSamples, result.uv.composedBack);
      assert.ok(result.overlayCenter[0] > 110 && result.overlayCenter[0] < 145);
      assert.ok(result.overlayCenter[2] > 115 && result.overlayCenter[2] < 145);
      assert.deepEqual(result.outside, result.backgroundOutside);
      assert.ok(result.reversed[0] > 225 && result.reversed[2] < 45);
      assert.deepEqual(
        result.transformSamples.map((pixel) => pixel.slice(0, 3)),
        [
          [23, 190, 57],
          [239, 37, 37],
          [228, 199, 33],
          [22, 75, 236],
        ],
      );
      assert.ok(result.containMargin[0] > 230 && result.containMargin[2] < 40);
      assert.ok(result.coverMargin[2] > 230 && result.coverMargin[0] < 40);
      assert.deepEqual(result.nonRepeating, result.containMargin);
      assert.equal(result.holeAlpha, 0);
      assert.ok(result.sharedSource);
      assert.equal(result.sharedWidth, result.retainedWidth);
      assert.ok(result.retiredWidth);
      assert.ok(
        result.replaced && result.oldBlue[2] > 220 && result.newYellow[0] > 230 && result.newYellow[2] < 50,
      );
      const front = result.glb.find((item) => item.normalZ > 0.9);
      assert.ok(front);
      assert.ok(front.pixel[2] > 220);
      assert.equal(front.roughness, 0.61);
      assert.equal(front.metalness, 0.12);
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);

test(
  'physical preset period, full print resolution and 78 sphere thumbnails share bounded graphics resources',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'preset-swatches',
      '/__preset-swatches',
      '<!doctype html><html><meta charset="utf-8"><body style="background:#282b30;color:#ddd;font:14px sans-serif;display:grid;grid-template-columns:repeat(6,160px);gap:12px"></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage({ viewport: { width: 1040, height: 920 } });
      await page.goto(server.url);
      const result = await page.evaluate(async () => {
        const ep = '/src/core/engine.ts';
        const mp = '/src/materials/presets.ts';
        const tp = '/src/render/textures.ts';
        const xp = '/src/io/render-exports.ts';
        const sp = '/src/render/material-swatches.ts';
        const cp = '/src/render/texture-source-cache.ts';
        const { EditorEngine } = await import(ep);
        const { MATERIAL_PRESETS } = await import(mp);
        const { textureFor } = await import(tp);
        const { createPrintCanvas } = await import(xp);
        const { getMaterialSwatch, disposeMaterialSwatches } = await import(sp);
        const { TextureSourceCache } = await import(cp);
        const engine = new EditorEngine();
        const { id: projectId } = await engine.execute('kap_project_create', {});
        const { id: materialId } = await engine.execute('kap_material_create', {
          projectId,
          presetId: 'oak',
          texturePeriodMm: [20, 20],
        });
        await engine.execute('kap_part_create', { projectId, materialId, width: 200, height: 120 });
        const project = engine.getProject();
        const part = project.parts[0];
        const material = project.materials.find((item: any) => item.id === materialId);
        const pool = new TextureSourceCache();
        const textures: any[] = [];
        for (let i = 0; i < 54; i++) {
          textures.push(await textureFor({ ...part, id: 'copy' + i }, material, project, false, pool));
        }
        const sameSource = textures.every((texture) => texture.source === textures[0].source);
        const tilePixels = textures[0].image.width * textures[0].image.height;
        const repeats = textures[0].repeat.toArray();
        for (const texture of textures) {
          texture.dispose();
        }
        pool.dispose();
        const high = await createPrintCanvas(project, part, 'front', 206, 126, 300);
        const pixels = high.getContext('2d')!;
        const dx = (20 * 300) / 25.4;
        const samples = [];
        for (let y = 80; y < high.height; y += 200) {
          const x = 100;
          samples.push({
            a: [...pixels.getImageData(x, y, 1, 1).data],
            b: [...pixels.getImageData(Math.round(x + dx), y, 1, 1).data],
          });
        }
        const size = [high.width, high.height];
        high.width = high.height = 1;
        const prototype = HTMLCanvasElement.prototype;
        const original = prototype.getContext;
        let contexts = 0;
        prototype.getContext = function (this: HTMLCanvasElement, ...args: any[]) {
          if (args[0] === 'webgl2' || args[0] === 'webgl') {
            contexts++;
          }
          return (original as any).apply(this, args);
        } as any;
        try {
          const images = await Promise.all(
            MATERIAL_PRESETS.map(async (preset: any) => ({
              preset,
              url: await getMaterialSwatch(preset.id),
            })),
          );
          for (const { preset, url } of images) {
            const card = document.createElement('div');
            const image = document.createElement('img');
            image.width = image.height = 150;
            image.src = url;
            card.append(image, document.createTextNode(preset.label));
            document.body.append(card);
          }
          await Promise.all([...document.images].map((image) => image.decode()));
          await disposeMaterialSwatches();
          return {
            sameSource,
            tilePixels,
            repeats,
            size,
            samples,
            contexts,
            swatches: images.length,
            distinct: new Set(images.map((item) => item.url)).size,
          };
        } finally {
          prototype.getContext = original;
        }
      });
      assert.ok(result.sameSource);
      assert.equal(result.tilePixels, 512 * 512);
      assert.deepEqual(result.repeats, [10, 6]);
      assert.deepEqual(result.size, [2433, 1488]);
      assert.equal(result.contexts, 1);
      assert.equal(result.swatches, 78);
      assert.equal(result.distinct, 78);
      for (const pair of result.samples) {
        for (let c = 0; c < 3; c++) {
          assert.ok(Math.abs(pair.a[c] - pair.b[c]) <= 20, JSON.stringify(pair));
        }
      }
      await mkdir('tmp', { recursive: true });
      await page.screenshot({ path: 'tmp/material-library-preview.png', fullPage: true });
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
