import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'filters preserve alpha and agree in print, preview, procedural textures and exported GLB',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'filters',
      '/__filters',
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
      const r = await page.evaluate(async () => {
        const epath = '/src/core/engine.ts';
        const tpath = '/src/render/textures.ts';
        const fpath = '/src/render/texture-filters.ts';
        const xpath = '/src/io/render-exports.ts';
        const panelPath = '/src/editor/texture-panel.ts';
        const loaderPath = '/node_modules/three/examples/jsm/loaders/GLTFLoader.js';
        const { EditorEngine } = await import(epath);
        const { textureFor } = await import(tpath);
        const { filteredTextureSource } = await import(fpath);
        const { exportFlatPart, exportPNG, exportGLB } = await import(xpath);
        const { renderClippedTexture } = await import(panelPath);
        const { GLTFLoader } = await import(loaderPath);
        const source = document.createElement('canvas');
        source.width = source.height = 16;
        const ctx = source.getContext('2d')!;
        ctx.fillStyle = 'rgba(100,140,180,0.5)';
        ctx.fillRect(0, 0, 16, 16);
        const dataUrl = source.toDataURL();
        const original = [...ctx.getImageData(8, 8, 1, 1).data];
        const neutral = filteredTextureSource(source, { brightness: 1, contrast: 1, saturation: 1 });
        const dark = filteredTextureSource(source, { brightness: 0.5, contrast: 1, saturation: 1 });
        const grey = filteredTextureSource(source, { brightness: 1, contrast: 1, saturation: 0 });
        const contrast = filteredTextureSource(source, { brightness: 1, contrast: 0.5, saturation: 1 });
        const pixels = {
          at(c: HTMLCanvasElement) {
            return [
              ...c.getContext('2d')!.getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 1, 1)
                .data,
            ];
          },
          async blob(blob: Blob) {
            const bitmap = await createImageBitmap(blob);
            const c = document.createElement('canvas');
            c.width = bitmap.width;
            c.height = bitmap.height;
            c.getContext('2d')!.drawImage(bitmap, 0, 0);
            bitmap.close();
            return this.at(c);
          },
        };
        const engine = new EditorEngine();
        const { id: projectId } = await engine.execute('kap_project_create', {});
        const { id: assetId } = await engine.execute('kap_asset_create', {
          projectId,
          name: 'Color chart',
          mime: 'image/png',
          dataUrl,
        });
        const { id: materialId } = await engine.execute('kap_material_create', {
          projectId,
          textureAssetId: assetId,
          backTextureAssetId: assetId,
          textureFilters: { brightness: 0.5, contrast: 1, saturation: 1 },
          backTextureFilters: { brightness: 1.5 },
        });
        const { id: partId } = await engine.execute('kap_part_create', {
          projectId,
          materialId,
          outline: [
            [0, 0],
            [40, 0],
            [40, 40],
            [0, 40],
          ],
          holes: [
            [
              [4, 4],
              [12, 4],
              [12, 12],
              [4, 12],
            ],
          ],
          position: [0, 0, 0],
        });
        const project = engine.getProject();
        const part = project.parts[0];
        const material = project.materials.find((m: any) => m.id === materialId);
        const front = await pixels.blob(
          (await exportFlatPart(project, partId, { side: 'front', dpi: 127 })).blob,
        );
        const back = await pixels.blob(
          (await exportFlatPart(project, partId, { side: 'back', dpi: 127 })).blob,
        );
        const previewCanvas = await renderClippedTexture(project, part, 'front', 200);
        const preview = pixels.at(previewCanvas);
        const previewHoleAlpha = previewCanvas
          .getContext('2d')!
          .getImageData(Math.round(previewCanvas.width * 0.2), Math.round(previewCanvas.height * 0.8), 1, 1)
          .data[3];
        const glb = await exportGLB(project);
        const loaded = await new GLTFLoader().parseAsync(await glb.arrayBuffer(), '');
        const glbPixels: { normalZ: number; pixel: number[] }[] = [];
        loaded.scene.traverse((node: any) => {
          if (node.isMesh) {
            const materials = Array.isArray(node.material) ? node.material : [node.material];
            for (const m of materials) {
              if (m.map?.image) {
                const c = document.createElement('canvas');
                c.width = c.height = 16;
                c.getContext('2d')!.drawImage(m.map.image, 0, 0, 16, 16);
                glbPixels.push({
                  normalZ: node.geometry.getAttribute('normal').getZ(node.geometry.index?.getX(0) ?? 0),
                  pixel: pixels.at(c),
                });
              }
            }
          }
        });
        part.flipPrint = true;
        const flipped = await pixels.blob(
          (await exportFlatPart(project, partId, { side: 'front', dpi: 127 })).blob,
        );
        part.flipPrint = false;
        const options = {
          width: 200,
          height: 200,
          transparent: true,
          labels: false,
          fit: false,
          camera: {
            id: 'test',
            name: 'Test',
            position: [20, 20, 100],
            target: [20, 20, 0],
            projection: 'orthographic',
            zoom: 5,
          },
        };
        const renderedDark = await pixels.blob(await exportPNG(project, options));
        material.textureFilters = { brightness: 1 };
        const renderedNeutral = await pixels.blob(await exportPNG(project, options));
        material.textureAssetId = null;
        material.color = '#808080';
        material.type = 'paper';
        material.textureFilters = { brightness: 0 };
        const procedural = await textureFor(part, material, project);
        const proceduralBlack = pixels.at(procedural.image);
        procedural.dispose();
        return {
          neutralIdentity: neutral === source,
          original,
          dark: pixels.at(dark),
          grey: pixels.at(grey),
          contrast: pixels.at(contrast),
          front,
          back,
          preview,
          previewHoleAlpha,
          glbPixels,
          flipped,
          renderedDark,
          renderedNeutral,
          proceduralBlack,
          originalUnchanged: source.toDataURL() === dataUrl && project.assets[0].dataUrl === dataUrl,
        };
      });
      assert.ok(r.neutralIdentity && r.originalUnchanged);
      for (let i = 0; i < 3; i++) {
        assert.ok(Math.abs(r.dark[i] - r.original[i] * 0.5) <= 2);
      }
      assert.equal(r.dark[3], r.original[3]);
      assert.equal(r.grey[3], r.original[3]);
      assert.ok(Math.max(...r.grey.slice(0, 3)) - Math.min(...r.grey.slice(0, 3)) <= 1);
      for (let i = 0; i < 3; i++) {
        assert.ok(Math.abs(r.contrast[i] - (r.original[i] * 0.5 + 255 * 0.25)) <= 2);
      }
      assert.equal(r.contrast[3], r.original[3]);
      for (const pixel of [r.front, r.preview]) {
        for (let i = 0; i < 3; i++) {
          assert.ok(Math.abs(pixel[i] - r.dark[i]) <= 3, JSON.stringify({ pixel, dark: r.dark }));
        }
        assert.equal(pixel[3], 255);
      }
      assert.equal(r.previewHoleAlpha, 0);
      assert.equal(r.glbPixels.length, 2);
      const glbFront = r.glbPixels.find((cap) => cap.normalZ > 0.9)!.pixel;
      const glbBack = r.glbPixels.find((cap) => cap.normalZ < -0.9)!.pixel;
      for (let i = 0; i < 4; i++) {
        assert.ok(Math.abs(glbFront[i] - r.dark[i]) <= 3);
      }
      for (let i = 0; i < 3; i++) {
        assert.ok(Math.abs(glbBack[i] - r.back[i]) <= 3);
      }
      assert.equal(glbBack[3], r.original[3]);
      assert.ok(glbBack[0] > glbFront[0] * 2);
      assert.deepEqual(r.flipped, r.back);
      assert.ok(r.back[0] > r.front[0] * 2);
      assert.ok(r.renderedNeutral[0] > r.renderedDark[0] + 10);
      assert.deepEqual(r.proceduralBlack.slice(0, 3), [0, 0, 0]);
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);

test(
  'real filter sliders preview during drag, commit once through the shared tool router, and persist with history',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'filter-panel',
      '/__filter-panel',
      '<!doctype html><html><meta charset="utf-8"><body style="background:#303030"><main id="panel" style="width:360px"></main></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage({ viewport: { width: 800, height: 1100 } });
      const errors: string[] = [];
      page.on('pageerror', (error) => {
        if (error.message === 'WebSocket closed without opened.' && error.stack?.includes('/@vite/client')) {
          return;
        }
        errors.push(error.message);
      });
      await page.goto(server.url);
      const initial = await page.evaluate(async () => {
        const enginePath = '/src/core/engine.ts';
        const servicePath = '/src/io/service.ts';
        const panelPath = '/src/editor/texture-panel.ts';
        const { EditorEngine } = await import(enginePath);
        const { createToolService } = await import(servicePath);
        const { mountTexturePanel } = await import(panelPath);
        const engine = new EditorEngine();
        const { id: projectId } = await engine.execute('kap_project_create', { name: '滤镜滑块真实交互' });
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 16;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = 'rgb(120,160,200)';
        ctx.fillRect(0, 0, 16, 16);
        const dataUrl = canvas.toDataURL();
        const { id: assetId } = await engine.execute('kap_asset_create', {
          projectId,
          name: '原始颜色.png',
          mime: 'image/png',
          dataUrl,
        });
        const { id: materialId } = await engine.execute('kap_material_create', {
          projectId,
          name: '双面图像',
          textureAssetId: assetId,
          backTextureAssetId: assetId,
          backTextureFilters: { brightness: 1.25 },
        });
        const { id: partId } = await engine.execute('kap_part_create', {
          projectId,
          materialId,
          width: 40,
          height: 40,
        });
        const service = createToolService(
          engine,
          () => {
            throw new Error('本测试不请求三维视口');
          },
          { progress() {}, tutorialReady() {} },
        );
        const host = document.querySelector<HTMLElement>('#panel')!;
        let dispose: (() => void) | undefined;
        const harness = {
          engine,
          service,
          projectId,
          partId,
          materialId,
          dataUrl,
          calls: [] as { name: string; args: Record<string, unknown> }[],
          render() {
            dispose?.();
            const project = engine.getProject(projectId);
            dispose = mountTexturePanel(host, {
              project,
              part: project.parts.find((part: any) => part.id === partId),
              async execute(name: string, args: Record<string, unknown>) {
                harness.calls.push({ name, args: structuredClone(args) });
                return service.execute(name, args);
              },
              showPreview() {},
            });
          },
          state() {
            const project = engine.getProject(projectId);
            const material = project.materials.find((item: any) => item.id === materialId);
            return {
              revision: project.revision,
              material,
              calls: this.calls,
              sourceUnchanged: project.assets[0].dataUrl === dataUrl,
            };
          },
          pixel() {
            const image = host.querySelector('canvas')!;
            return [...image.getContext('2d')!.getImageData(image.width / 2, image.height / 2, 1, 1).data];
          },
        };
        (window as any).filters = harness;
        engine.subscribe(() => harness.render());
        harness.render();
        return { projectId, partId, materialId, revision: engine.getProject().revision };
      });
      await page.waitForSelector('#panel[data-preview-state="ready"]');
      const original = await page.evaluate(() => (window as any).filters.pixel());
      const slider = page.locator('input[type="range"][data-texture-filter="brightness"]');
      const box = await slider.boundingBox();
      assert.ok(box);
      // A real pointer drag leaves the mouse pressed while the derived preview renders.
      await page.mouse.move(box.x + 8 + (box.width - 16) / 3, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + 8 + (box.width - 16) / 6, box.y + box.height / 2, { steps: 6 });
      await page.waitForFunction((red) => (window as any).filters.pixel()[0] < red * 0.75, original[0]);
      const during = await page.evaluate(() => (window as any).filters.state());
      assert.equal(during.revision, initial.revision);
      assert.equal(during.calls.filter((call: any) => call.name === 'kap_material_update').length, 0);
      await page.mouse.up();
      await page.waitForFunction(
        (revision) => (window as any).filters.state().revision === revision + 1,
        initial.revision,
      );
      await page.waitForSelector('#panel[data-preview-state="ready"][data-texture-busy="false"]');
      const committed = await page.evaluate(() => (window as any).filters.state());
      const frontBrightness = committed.material.textureFilters.brightness;
      assert.ok(frontBrightness >= 0.45 && frontBrightness <= 0.55);
      assert.equal(committed.material.backTextureFilters.brightness, 1.25);
      assert.equal(committed.calls.filter((call: any) => call.name === 'kap_material_update').length, 1);
      assert.ok(committed.sourceUnchanged);
      await page.locator('[data-texture-side="back"]').click();
      await page.waitForSelector('#panel[data-texture-side="back"][data-preview-state="ready"]');
      const backInput = page.locator('input[type="number"][data-texture-filter="brightness"]');
      assert.equal(await backInput.inputValue(), '125');
      await backInput.fill('140');
      await backInput.blur();
      await page.waitForFunction(
        (revision) => (window as any).filters.state().revision === revision + 1,
        committed.revision,
      );
      const both = await page.evaluate(() => (window as any).filters.state());
      assert.equal(both.material.backTextureFilters.brightness, 1.4);
      assert.equal(both.material.textureFilters.brightness, frontBrightness);
      await page.evaluate(async () => {
        const fixture = (window as any).filters;
        await fixture.service.execute('kap_history_undo', { projectId: fixture.projectId });
      });
      const undone = await page.evaluate(() => (window as any).filters.state());
      assert.equal(undone.material.backTextureFilters.brightness, 1.25);
      assert.equal(undone.material.textureFilters.brightness, frontBrightness);
      await page.evaluate(async () => {
        const fixture = (window as any).filters;
        await fixture.service.execute('kap_history_redo', { projectId: fixture.projectId });
      });
      assert.equal(
        (await page.evaluate(() => (window as any).filters.state())).material.backTextureFilters.brightness,
        1.4,
      );
      const downloaded = page.waitForEvent('download');
      await page.evaluate(async () => {
        const fixture = (window as any).filters;
        await fixture.service.execute('kap_project_save', { projectId: fixture.projectId, format: 'kaproj' });
      });
      const download = await downloaded;
      const file = await download.path();
      assert.ok(file);
      const saved = await page.evaluate(
        async ({ bytes, name }) => {
          const projectPath = '/src/io/project.ts';
          const { decodeProject } = await import(projectPath);
          return decodeProject(new Blob([new Uint8Array(bytes)]), name);
        },
        { bytes: [...(await readFile(file))], name: download.suggestedFilename() },
      );
      const savedMaterial = saved.materials.find((material: any) => material.id === initial.materialId)!;
      assert.equal(savedMaterial.textureFilters!.brightness, frontBrightness);
      assert.equal(savedMaterial.backTextureFilters!.brightness, 1.4);
      assert.equal(saved.assets[0].dataUrl, await page.evaluate(() => (window as any).filters.dataUrl));
      await page.waitForSelector('#panel[data-texture-busy="false"]');
      await page.locator('[data-texture-action="reset-filters"]').click();
      await page.waitForFunction(
        () => (window as any).filters.state().material.backTextureFilters.brightness === 1,
      );
      assert.equal(
        (await page.evaluate(() => (window as any).filters.state())).material.textureFilters.brightness,
        frontBrightness,
      );
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
