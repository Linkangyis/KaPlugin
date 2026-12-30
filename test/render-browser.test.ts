import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, type Browser } from 'playwright';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdir } from 'node:fs/promises';
import { startBrowserTestServer } from './render-browser-harness';

test('WebGL viewport, actual GLB/PNG/A3 tutorial and production artwork render offline', {}, async () => {
  const server = await startBrowserTestServer(
    'render',
    '/__render_test',
    '<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#202020"><div id="viewport" style="width:1100px;height:760px"></div></body></html>',
  );
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1100, height: 760 }, deviceScaleFactor: 1 });
    const errors: string[] = [];
    page.on('response', (response) => {
      if (response.status() >= 400) {
        console.error('render HTTP', response.status(), response.url());
      }
    });
    page.on('requestfailed', (request) =>
      console.error('render request failed', request.failure()?.errorText, request.url()),
    );
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(server.url);
    const result = await page.evaluate(async () => {
      const viewportPath = '/src/render/viewport.ts';
      const exportPath = '/src/io/render-exports.ts';
      const examplePath = '/src/io/example.ts';
      const { EditorViewport } = await import(viewportPath);
      const exports = await import(exportPath);
      const { loadExample } = await import(examplePath);
      const project = await loadExample();
      const original = JSON.stringify(project);
      const viewport = new EditorViewport(document.getElementById('viewport'), {
        onSelect() {},
        onTransform() {},
      });
      viewport.setProject(project);
      viewport.setSelection([project.parts[0].id]);
      await new Promise((resolve) => setTimeout(resolve, 700));
      (window as any).__renderViewport = viewport;
      const camera = viewport.getCamera();
      viewport.setCamera({ ...camera, projection: 'orthographic' });
      viewport.fit();
      const png = await exports.exportPNG(project, { width: 800, height: 600, labels: true });
      const glb = await exports.exportGLB(project);
      const bytes = await glb.arrayBuffer();
      const header = new DataView(bytes);
      const flat = await exports.exportFlatPart(project, project.parts[0].id, {
        side: 'front',
        dpi: 150,
        bleed: 3,
      });
      const back = await exports.exportFlatPart(project, project.parts[0].id, {
        side: 'back',
        dpi: 150,
        bleed: 3,
      });
      const small = structuredClone(project);
      small.parts = small.parts.slice(0, 3);
      small.modules = [];
      small.joints = [];
      small.steps = [];
      for (const part of small.parts) {
        part.moduleId = null;
        part.position = [0, 0, 0];
        part.rotation = [0, 0, 0];
      }
      let lastProgress = 0;
      const tutorial = await exports.generateTutorial(small, { dpi: 72 }, (value: number) => {
        lastProgress = value;
      });
      const pdf = await tutorial.pdf.text();
      const fullTutorial = await exports.generateTutorial(project, { dpi: 72 });
      (window as any).__renderTutorialHTML = fullTutorial.html;
      const uvProject = structuredClone(small);
      uvProject.parts = [uvProject.parts[0]];
      const uvPart = uvProject.parts[0];
      uvPart.outline = [
        [0, 0],
        [40, 0],
        [40, 20],
        [0, 20],
      ];
      uvPart.holes = [];
      uvPart.flipPrint = false;
      uvPart.printFeatures = [];
      const atlas = document.createElement('canvas');
      atlas.width = atlas.height = 100;
      const atlasContext = atlas.getContext('2d')!;
      for (const [color, x, y] of [
        ['#ff0000', 0, 0],
        ['#0000ff', 50, 0],
        ['#ffff00', 0, 50],
        ['#ff00ff', 50, 50],
      ] as const) {
        atlasContext.fillStyle = color;
        atlasContext.fillRect(x, y, 50, 50);
      }
      uvProject.assets = [
        { id: 'atlas', name: '四色方向检查', mime: 'image/png', dataUrl: atlas.toDataURL() },
      ];
      const uvMaterial = uvProject.materials.find((m: any) => m.id === uvPart.materialId)!;
      uvMaterial.textureAssetId = 'atlas';
      uvMaterial.backTextureAssetId = null;
      uvMaterial.backColor = '#00ff00';
      uvMaterial.textureScale = [1, 1];
      uvMaterial.textureRotation = 0;
      const productionFront = await exports.exportFlatPart(uvProject, uvPart.id, { side: 'front', dpi: 127 });
      const renderedFront = await exports.exportPNG(uvProject, {
        width: 200,
        height: 100,
        transparent: true,
        labels: false,
        fit: false,
        camera: {
          id: 'front',
          name: '正面',
          position: [20, 10, 100],
          target: [20, 10, 0],
          projection: 'orthographic',
          zoom: 20,
        },
      });
      uvPart.flipPrint = true;
      const flippedFront = await exports.exportFlatPart(uvProject, uvPart.id, { side: 'front', dpi: 127 });
      const productionBack = await exports.exportFlatPart(uvProject, uvPart.id, { side: 'back', dpi: 127 });
      const renderedBack = await exports.exportPNG(uvProject, {
        width: 200,
        height: 100,
        transparent: true,
        labels: false,
        fit: false,
        camera: {
          id: 'back',
          name: '背面',
          position: [20, 10, -100],
          target: [20, 10, 0],
          projection: 'orthographic',
          zoom: 20,
        },
      });
      const pixels = await Promise.all(
        [productionFront.blob, renderedFront, flippedFront.blob, productionBack.blob, renderedBack].map(
          async (blob: Blob) => {
            const bitmap = await createImageBitmap(blob);
            const canvas = document.createElement('canvas');
            canvas.width = bitmap.width;
            canvas.height = bitmap.height;
            const ctx = canvas.getContext('2d')!;
            ctx.drawImage(bitmap, 0, 0);
            const pixel = [
              ...ctx.getImageData(Math.floor(canvas.width * 0.25), Math.floor(canvas.height * 0.25), 1, 1)
                .data,
            ];
            bitmap.close();
            canvas.width = canvas.height = 1;
            return pixel;
          },
        ),
      );
      const uv = {
        productionFront: pixels[0],
        renderedFront: pixels[1],
        flippedFront: pixels[2],
        productionBack: pixels[3],
        renderedBack: pixels[4],
      };
      return {
        parts: project.parts.length,
        unchanged: JSON.stringify(project) === original,
        png: { type: png.type, bytes: png.size },
        glb: {
          magic: header.getUint32(0, true),
          version: header.getUint32(4, true),
          declared: header.getUint32(8, true),
          bytes: bytes.byteLength,
        },
        front: { bytes: flat.blob.size, width: flat.widthMm, height: flat.heightMm },
        back: back.blob.size,
        tutorial: {
          pdf: tutorial.pdf.size,
          pdfPages: [...pdf.matchAll(/\/Type \/Page\b/g)].length,
          htmlPages: [...tutorial.html.matchAll(/<section class="tutorial-sheet">/g)].length,
          a3: pdf.includes('841.89') || pdf.includes('841.889'),
          images: Object.keys(tutorial.images),
          lastProgress,
        },
        fullTutorial: {
          htmlPages: [...fullTutorial.html.matchAll(/<section class="tutorial-sheet">/g)].length,
          images: Object.keys(fullTutorial.images).length,
          pdfBytes: fullTutorial.pdf.size,
        },
        uv,
      };
    });
    assert.ok(result.parts > 3);
    assert.equal(result.unchanged, true);
    assert.equal(result.png.type, 'image/png');
    assert.ok(result.png.bytes > 10000);
    assert.equal(result.glb.magic, 0x46546c67);
    assert.equal(result.glb.version, 2);
    assert.equal(result.glb.declared, result.glb.bytes);
    assert.ok(result.front.bytes > 1000 && result.back > 1000);
    assert.ok(result.front.width > 6 && result.front.height > 6);
    assert.equal(result.tutorial.pdfPages, 3);
    assert.equal(result.tutorial.htmlPages, 3);
    assert.equal(result.tutorial.lastProgress, 1);
    assert.ok(result.tutorial.pdf > 10000);
    assert.ok(result.tutorial.a3);
    assert.equal(result.fullTutorial.htmlPages, 6);
    assert.equal(result.fullTutorial.images, 18);
    for (const key of ['productionFront', 'renderedFront', 'productionBack', 'renderedBack'] as const) {
      const p = result.uv[key];
      assert.ok(p[0] > p[1] * 2 && p[0] > p[2] * 2, `${key} must show the atlas top-left red quadrant`);
    }
    assert.deepEqual(result.uv.flippedFront, [0, 255, 0, 255]);
    assert.deepEqual(errors, []);
    const output = join(tmpdir(), 'kap-render-check');
    await mkdir(output, { recursive: true });
    await page.screenshot({ path: join(output, 'viewport.png') });
    console.log(JSON.stringify({ ...result, screenshot: join(output, 'viewport.png') }));
    await page.evaluate(() => (window as any).__renderViewport.dispose());
    const tutorialHTML = await page.evaluate(() => (window as any).__renderTutorialHTML as string);
    await page.setContent(tutorialHTML);
    await page.locator('.tutorial-sheet img').first().waitFor();
    await page
      .locator('.tutorial-sheet')
      .nth(1)
      .screenshot({ path: join(output, 'tutorial-modules.png') });
    await page
      .locator('.tutorial-sheet')
      .nth(4)
      .screenshot({ path: join(output, 'tutorial-steps.png') });
  } finally {
    await browser?.close();
    await server.close();
  }
});
