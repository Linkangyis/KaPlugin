import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'normal maps render relief, preserve default print, bake only on opt-in and respect physical faces, UVs, filters and lifetime',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'normal-maps',
      '/__normal-maps',
      '<!doctype html><html><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      await page.addInitScript('globalThis.__name = (value) => value;');
      await page.goto(server.url);
      const result = await page.evaluate(async () => {
        const ep = '/src/core/engine.ts';
        const tp = '/src/render/textures.ts';
        const np = '/src/render/normal-map-renderer.ts';
        const xp = '/src/io/render-exports.ts';
        const sp = '/src/render/scene.ts';
        const pp = '/src/editor/texture-panel.ts';
        const threePath = '/node_modules/three/build/three.module.js';
        const { EditorEngine } = await import(ep);
        const { textureBundleFor, disposeFaceTextureBundle } = await import(tp);
        const { createNormalFace, bakeNormalPrint } = await import(np);
        const { createPrintCanvas } = await import(xp);
        const { RenderAssembly } = await import(sp);
        const { renderClippedTexture } = await import(pp);
        const THREE = await import(threePath);
        const image = (paint: (ctx: CanvasRenderingContext2D) => void) => {
          const c = document.createElement('canvas');
          c.width = c.height = 64;
          paint(c.getContext('2d')!);
          const url = c.toDataURL();
          c.width = c.height = 1;
          return url;
        };
        const constant = (color: string) =>
          image((ctx) => {
            ctx.fillStyle = color;
            ctx.fillRect(0, 0, 64, 64);
          });
        const pixel = (canvas: HTMLCanvasElement, x = canvas.width * 0.5, y = canvas.height * 0.5) => [
          ...canvas.getContext('2d')!.getImageData(Math.floor(x), Math.floor(y), 1, 1).data,
        ];
        const bytes = (canvas: HTMLCanvasElement) => canvas.toDataURL();
        const drop = (...canvases: HTMLCanvasElement[]) =>
          canvases.forEach((canvas) => (canvas.width = canvas.height = 1));
        const engine = new EditorEngine();
        const { id: projectId } = await engine.execute('kap_project_create', {});
        const assets: any[] = [];
        for (const [name, dataUrl] of [
          ['base', constant('#909090')],
          ['normal', constant('rgb(218,128,218)')],
          ['backNormal', constant('rgb(38,128,218)')],
          [
            'height',
            image((ctx) => {
              const g = ctx.createLinearGradient(0, 0, 64, 0);
              g.addColorStop(0, '#000');
              g.addColorStop(1, '#fff');
              ctx.fillStyle = g;
              ctx.fillRect(0, 0, 64, 64);
            }),
          ],
          [
            'transparent',
            image((ctx) => {
              ctx.fillStyle = 'rgb(218,128,218)';
              ctx.fillRect(0, 0, 32, 64);
            }),
          ],
          ['decal', constant('#ee2200')],
        ] as [string, string][]) {
          assets.push(
            await engine.execute('kap_asset_create', { projectId, name, mime: 'image/png', dataUrl }),
          );
        }
        const { id: materialId } = await engine.execute('kap_material_create', {
          projectId,
          name: 'Relief',
          textureAssetId: assets[0].id,
          backTextureAssetId: assets[0].id,
        });
        await engine.execute('kap_part_create', { projectId, materialId, width: 80, height: 40 });
        const project = engine.getProject();
        const part = project.parts[0];
        const material = project.materials.find((m: any) => m.id === materialId);
        const geometryBefore = JSON.stringify([part.outline, part.holes, part.thickness]);
        const baseline = await createPrintCanvas(project, part, 'front', 80, 40, 127);
        material.normalMap = { source: 'normal', assetId: assets[1].id, strength: 1 };
        material.backNormalMap = { source: 'normal', assetId: assets[2].id, strength: 0.4 };
        const unbaked = await createPrintCanvas(project, part, 'front', 80, 40, 127);
        const defaultPrintUnchanged = bytes(baseline) === bytes(unbaked);
        const normal = await createNormalFace(part, material, project, false, { widthMm: 80, heightMm: 40 });
        const normalPixel = pixel(normal);
        material.textureFilters = { brightness: 0.2, contrast: 1.5, saturation: 0 };
        const filteredNormal = await createNormalFace(part, material, project, false, {
          widthMm: 80,
          heightMm: 40,
        });
        const normalFilterIndependent = bytes(normal) === bytes(filteredNormal);
        delete material.textureFilters;
        material.normalMap.printEnabled = true;
        material.normalMap.printStrength = 1;
        material.normalMap.lightAzimuth = -90;
        material.normalMap.lightElevation = 35;
        const baked = await createPrintCanvas(project, part, 'front', 80, 40, 127);
        const preview = await createPrintCanvas(project, part, 'front', 80, 40, 127, 'preview');
        const printPixel = pixel(baked);
        const baselinePixel = pixel(baseline);
        const previewSame = bytes(baked) === bytes(preview);
        const bundle = await textureBundleFor(part, material, project);
        const baseImage = await createImageBitmap(bundle.map.image);
        const raw = document.createElement('canvas');
        raw.width = raw.height = 64;
        raw.getContext('2d')!.drawImage(baseImage, 0, 0, 64, 64);
        baseImage.close();
        const rawColor = pixel(raw);
        const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true });
        renderer.setSize(96, 96);
        renderer.setClearColor('#000000');
        renderer.toneMapping = THREE.NoToneMapping;
        const scene = new THREE.Scene();
        const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
        camera.position.z = 3;
        const light = new THREE.DirectionalLight('#ffffff', 3);
        light.position.set(-3, 0, 3);
        scene.add(light);
        const meshMaterial = new THREE.MeshStandardMaterial({
          color: '#909090',
          roughness: 1,
          normalMap: bundle.normalMap,
        });
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), meshMaterial);
        scene.add(mesh);
        const rendered = () => {
          renderer.render(scene, camera);
          const c = document.createElement('canvas');
          c.width = c.height = 96;
          c.getContext('2d')!.drawImage(renderer.domElement, 0, 0);
          const p = pixel(c);
          drop(c);
          return p;
        };
        const reliefPixel = rendered();
        meshMaterial.normalMap = null;
        meshMaterial.needsUpdate = true;
        const flatPixel = rendered();
        mesh.geometry.dispose();
        meshMaterial.dispose();
        renderer.dispose();
        renderer.forceContextLoss();
        material.textureRotation = 90;
        const rotated = await createNormalFace(part, material, project, false, { widthMm: 80, heightMm: 40 });
        const rotationPixel = pixel(rotated);
        material.normalMap.convention = 'directx';
        const dxMaterial = {
          ...material,
          textureRotation: 0,
          normalMap: { ...material.normalMap, assetId: assets[1].id },
        };
        project.assets.find((a: any) => a.id === assets[1].id).dataUrl = constant('rgb(128,218,218)');
        const dx = await createNormalFace(part, dxMaterial, project, false, { widthMm: 80, heightMm: 40 });
        const directXPixel = pixel(dx);
        material.textureRotation = 0;
        material.normalMap.convention = 'opengl';
        material.normalMap.assetId = assets[4].id;
        const alpha = await createNormalFace(part, material, project, false, { widthMm: 80, heightMm: 40 });
        const transparentPixel = pixel(alpha, alpha.width * 0.75);
        const opaquePixel = pixel(alpha, alpha.width * 0.25);
        material.textureOffset = [0.5, 0];
        const shifted = await createNormalFace(part, material, project, false, { widthMm: 80, heightMm: 40 });
        const shiftedPixel = pixel(shifted, shifted.width * 0.25);
        material.textureOffset = [0, 0];
        material.textureScale = [2, 1];
        const scaled = await createNormalFace(part, material, project, false, { widthMm: 80, heightMm: 40 });
        const scalePixels = [0.1, 0.35, 0.6, 0.85].map((x) => pixel(scaled, scaled.width * x));
        material.textureScale = [1, 1];
        material.normalMap = { source: 'height', assetId: assets[3].id, heightMm: 4 };
        const height = await createNormalFace(part, material, project, false, {
          widthMm: 800,
          heightMm: 400,
          widthPx: 8000,
          heightPx: 4000,
        });
        const heightPixel = pixel(height);
        const heightSize = [height.width, height.height];
        material.normalMap = { source: 'height', heightMm: 1 };
        const baseHeight = await createNormalFace(part, material, project, false, {
          widthMm: 80,
          heightMm: 40,
        });
        const baseHeightPixels = bytes(baseHeight);
        material.textureFilters = { brightness: 1.8, contrast: 1.6, saturation: 0 };
        material.textureLayers = [
          {
            id: 'decal',
            name: 'decal',
            assetId: assets[5].id,
            position: [0, 0],
            size: [20, 12],
            opacity: 1,
            rotation: 0,
            flipX: false,
            flipY: false,
            fit: 'stretch',
            visible: true,
          },
        ];
        const filteredHeight = await createNormalFace(part, material, project, false, {
          widthMm: 80,
          heightMm: 40,
        });
        const heightFoundationIndependent = baseHeightPixels === bytes(filteredHeight);
        delete material.textureFilters;
        material.normalMap = {
          source: 'normal',
          assetId: assets[2].id,
          strength: 2,
          printEnabled: true,
          printStrength: 1,
          lightAzimuth: -90,
          lightElevation: 35,
        };
        const layered = await textureBundleFor(part, material, project);
        const decalPixel = pixel(layered.map.image);
        const layeredNormal = pixel(layered.normalMap.image);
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
        const holeAlpha = pixel(clipped)[3];
        material.textureLayers = [];
        const back = await createPrintCanvas(project, part, 'back', 80, 40, 127);
        part.flipPrint = true;
        const flipped = await createPrintCanvas(project, part, 'front', 80, 40, 127);
        const flipMatchesBack = bytes(back) === bytes(flipped);
        part.flipPrint = false;
        const assembly = new RenderAssembly(project, false);
        await assembly.ready;
        const record = assembly.parts.get(part.id);
        const old = record.surfaceTextures[0].normalMap;
        const oldSource = old.source;
        const oldNormal = pixel(old.image);
        const scales = record.materials.slice(0, 2).map((m: any) => m.normalScale.toArray());
        const changed = structuredClone(project);
        changed.assets.find((a: any) => a.id === assets[2].id).dataUrl = constant('rgb(128,38,218)');
        assembly.updateProject(changed);
        await assembly.ready;
        const replacement = record.surfaceTextures[0].normalMap;
        const newNormal = pixel(replacement.image);
        const replaced = old !== replacement;
        const oldReleased = oldSource.data === null;
        assembly.dispose();
        const released = replacement.source.data === null;
        const automatic = await textureBundleFor(
          part,
          { ...material, presetId: undefined, normalMap: undefined, backNormalMap: undefined },
          project,
        );
        const noAutomaticHeight = automatic.normalMap === null;
        const high = document.createElement('canvas');
        high.width = 4096;
        high.height = 32;
        const highCtx = high.getContext('2d')!;
        highCtx.fillStyle = '#b4b4b4';
        highCtx.fillRect(0, 0, high.width, high.height);
        material.normalMap = {
          source: 'normal',
          assetId: assets[1].id,
          strength: 1,
          printEnabled: true,
          printStrength: 1,
          lightAzimuth: 90,
          lightElevation: 60,
        };
        project.assets.find((a: any) => a.id === assets[1].id).dataUrl = image((ctx) => {
          ctx.fillStyle = 'rgb(38,128,218)';
          ctx.fillRect(0, 0, 32, 64);
          ctx.fillStyle = 'rgb(218,128,218)';
          ctx.fillRect(32, 0, 32, 64);
        });
        await bakeNormalPrint(high, part, material, project, false, { widthMm: 80, heightMm: 40 });
        const ramp = Array.from({ length: 48 }, (_, i) => pixel(high, high.width / 2 - 24 + i, 16)[0]);
        const smoothChanges = ramp.slice(1).filter((v, i) => v !== ramp[i]).length;
        project.assets.find((a: any) => a.id === assets[1].id).dataUrl = constant('rgb(128,128,255)');
        const beforeNeutral = bytes(high);
        await bakeNormalPrint(high, part, material, project, false, { widthMm: 80, heightMm: 40 });
        const neutralUnchanged = bytes(high) === beforeNeutral;
        drop(high);
        disposeFaceTextureBundle(automatic);
        disposeFaceTextureBundle(bundle);
        disposeFaceTextureBundle(layered);
        drop(
          baseline,
          unbaked,
          normal,
          filteredNormal,
          baked,
          preview,
          raw,
          rotated,
          dx,
          alpha,
          shifted,
          scaled,
          height,
          baseHeight,
          filteredHeight,
          clipped,
          back,
          flipped,
        );
        return {
          defaultPrintUnchanged,
          normalPixel,
          normalFilterIndependent,
          printPixel,
          baselinePixel,
          previewSame,
          rawColor,
          reliefPixel,
          flatPixel,
          rotationPixel,
          directXPixel,
          transparentPixel,
          opaquePixel,
          shiftedPixel,
          scalePixels,
          heightPixel,
          heightSize,
          heightFoundationIndependent,
          decalPixel,
          layeredNormal,
          holeAlpha,
          flipMatchesBack,
          scales,
          replaced,
          oldReleased,
          released,
          oldNormal,
          newNormal,
          noAutomaticHeight,
          smoothChanges,
          neutralUnchanged,
          geometryUnchanged: geometryBefore === JSON.stringify([part.outline, part.holes, part.thickness]),
        };
      });
      assert.ok(result.defaultPrintUnchanged && result.normalFilterIndependent && result.previewSame);
      assert.ok(result.normalPixel[0] > 210 && result.normalPixel[2] > 210);
      assert.ok(result.printPixel[0] < result.baselinePixel[0] - 30);
      assert.ok(result.rawColor[0] > 135 && result.rawColor[0] < 150);
      assert.ok(result.reliefPixel[0] < result.flatPixel[0] - 20, JSON.stringify(result));
      assert.ok(result.rotationPixel[1] > 210 && Math.abs(result.rotationPixel[0] - 128) < 2);
      assert.ok(result.directXPixel[1] < 45);
      assert.deepEqual(result.transparentPixel, [128, 128, 255, 255]);
      assert.ok(result.opaquePixel[0] > 210);
      assert.deepEqual(result.shiftedPixel, [128, 128, 255, 255]);
      assert.deepEqual(
        result.scalePixels.map((p) => p[0] > 200),
        [false, true, false, true],
      );
      assert.ok(result.heightPixel[0] < 128);
      assert.ok(Math.max(...result.heightSize) <= 1024);
      assert.ok(result.heightFoundationIndependent);
      assert.ok(result.decalPixel[0] > 220 && result.decalPixel[1] < 40);
      assert.ok(result.layeredNormal[0] < 45);
      assert.equal(result.holeAlpha, 0);
      assert.ok(result.flipMatchesBack);
      assert.deepEqual(result.scales, [
        [2, 2],
        [0.4, 0.4],
      ]);
      assert.ok(
        result.replaced &&
          result.oldReleased &&
          result.released &&
          result.noAutomaticHeight &&
          result.geometryUnchanged,
      );
      assert.notDeepEqual(result.oldNormal, result.newNormal);
      assert.ok(
        result.smoothChanges > 35,
        `High-DPI light transition must not repeat in four-pixel blocks: ${result.smoothChanges}`,
      );
      assert.ok(result.neutralUnchanged);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
