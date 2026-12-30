import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'scanned PBR channels share GPU sources, match composed UVs and survive side, display and lifecycle changes',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'scanned-pbr',
      '/__scanned-pbr',
      '<!doctype html><html><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      await page.addInitScript('globalThis.__name = (value) => value;');
      await page.goto(server.url);
      const result = await page.evaluate(async () => {
        const mp = '/src/materials/presets.ts';
        const ep = '/src/core/engine.ts';
        const sp = '/src/render/scene.ts';
        const tp = '/src/render/textures.ts';
        const cp = '/src/render/texture-source-cache.ts';
        const wp = '/src/render/material-swatches.ts';
        const xp = '/src/io/render-exports.ts';
        const gp = '/node_modules/three/examples/jsm/loaders/GLTFLoader.js';
        const threePath = '/node_modules/three/build/three.module.js';
        const { MATERIAL_PRESETS } = await import(mp);
        const { EditorEngine } = await import(ep);
        const { RenderAssembly, DEFAULT_VIEW, DEFAULT_PLAYBACK } = await import(sp);
        const { textureBundleFor, disposeFaceTextureBundle } = await import(tp);
        const { TextureSourceCache } = await import(cp);
        const { getMaterialSwatch, disposeMaterialSwatches } = await import(wp);
        const { exportGLB } = await import(xp);
        const { GLTFLoader } = await import(gp);
        const THREE = await import(threePath);
        const fixture: any = {
          id: 'scan-render-test',
          label: 'PBR fixture',
          category: '测试',
          type: 'image',
          pattern: 'scan',
          color: '#ffffff',
          backColor: '#ffffff',
          edgeColor: '#888888',
          roughness: 0.8,
          metalness: 0,
          tileSizeMm: [20, 10],
          colors: ['#000000', '#888888', '#ffffff'],
          seed: 0,
          scan: {},
        };
        const bytes = new Map<string, Uint8Array>();
        const requests: string[] = [];
        for (const kind of ['preview', 'normal', 'roughness']) {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 32;
          const ctx = canvas.getContext('2d')!;
          const pixels = ctx.createImageData(32, 32);
          for (let y = 0; y < 32; y++) {
            for (let x = 0; x < 32; x++) {
              const i = (y * 32 + x) * 4;
              if (kind === 'normal') {
                pixels.data[i] = 192;
                pixels.data[i + 1] = 128;
                pixels.data[i + 2] = 238;
              } else {
                pixels.data[i] =
                  pixels.data[i + 1] =
                  pixels.data[i + 2] =
                    32 + Math.floor(x / 8) * 48 + Math.floor(y / 8) * 8;
              }
              pixels.data[i + 3] = 255;
            }
          }
          ctx.putImageData(pixels, 0, 0);
          const blob = await new Promise<Blob>((resolve) =>
            canvas.toBlob((blob) => resolve(blob!), 'image/png'),
          );
          const data = new Uint8Array(await blob.arrayBuffer());
          const path = `/materials/polyhaven/scan_render_test/${kind}.png`;
          const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))]
            .map((n) => n.toString(16).padStart(2, '0'))
            .join('');
          bytes.set(path, data);
          fixture.scan[kind] = { path, width: 32, height: 32, sha256 };
          canvas.width = canvas.height = 1;
        }
        fixture.scan.color = {
          ...fixture.scan.preview,
          path: '/materials/polyhaven/scan_render_test/print-only.png',
        };
        (MATERIAL_PRESETS as any[]).push(fixture);
        const fetchOriginal = window.fetch;
        window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const path = new URL(input instanceof Request ? input.url : String(input), location.href).pathname;
          if (path.includes('/scan_render_test/')) {
            requests.push(path);
            const data = bytes.get(path);
            return new Response(data ? data.slice().buffer : 'missing', {
              status: data ? 200 : 404,
              headers: { 'content-type': 'image/png' },
            });
          }
          return fetchOriginal(input, init);
        }) as typeof fetch;
        try {
          const engine = new EditorEngine();
          const projectId = (await engine.execute('kap_project_create', {})).id;
          const materialId = (
            await engine.execute('kap_material_create', {
              projectId,
              presetId: fixture.id,
              backPresetId: fixture.id,
              texturePeriodMm: [20, 10],
              backTexturePeriodMm: [10, 20],
              textureOffset: [0.125, -0.125],
              backTextureOffset: [-0.25, 0.25],
              roughness: 0.7,
              backRoughness: 0.35,
            })
          ).id;
          await engine.execute('kap_part_create', { projectId, materialId, width: 40, height: 20 });
          const project = engine.getProject();
          const base = project.parts[0];
          const material = project.materials.find((item: any) => item.id === materialId);
          project.parts = Array.from({ length: 12 }, (_, index) => ({
            ...base,
            id: `scan-part-${index}`,
            code: `P${index + 1}`,
            position: [(index % 4) * 45, Math.floor(index / 4) * 25, 0],
            flipPrint: index === 1,
          }));
          const assembly = new RenderAssembly(project, false);
          await assembly.ready;
          const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true });
          renderer.setSize(256, 128);
          const scene = new THREE.Scene();
          const camera = new THREE.OrthographicCamera(-10, 190, 80, -15, 0.1, 200);
          camera.position.set(0, 0, 90);
          camera.lookAt(0, 0, 0);
          scene.add(assembly.root, new THREE.AmbientLight('#ffffff', 3));
          renderer.render(scene, camera);
          const records = [...assembly.parts.values()] as any[];
          const maps = records.flatMap((record) =>
            record.surfaceTextures.flatMap((bundle: any) => Object.values(bundle)),
          );
          const source = records[0].surfaceTextures[0].normalMap.source;
          const initial = {
            maps: maps.length,
            sources: new Set(maps.map((map: any) => map.source)).size,
            gpu: renderer.info.memory.textures,
            errors: assembly.errors,
            frontRepeat: records[0].surfaceTextures[0].normalMap.repeat.toArray(),
            backRepeat: records[0].surfaceTextures[1].normalMap.repeat.toArray(),
            spaces: records[0].surfaceTextures.map((bundle: any) => [
              bundle.map.colorSpace,
              bundle.normalMap.colorSpace,
              bundle.roughnessMap.colorSpace,
            ]),
            roughness: records[0].materials.slice(0, 2).map((m: any) => m.roughness),
            sameUV: records.every((record) =>
              record.surfaceTextures.every(
                (bundle: any) =>
                  JSON.stringify(bundle.map.repeat.toArray()) ===
                    JSON.stringify(bundle.normalMap.repeat.toArray()) &&
                  JSON.stringify(bundle.map.offset.toArray()) ===
                    JSON.stringify(bundle.roughnessMap.offset.toArray()),
              ),
            ),
          };
          const flipGroups = records[1].mesh.geometry.groups.map((group: any) => group.materialIndex);
          assembly.update({ ...DEFAULT_VIEW, materialMode: 'paper' }, DEFAULT_PLAYBACK);
          const paper = records[0].materials.every((m: any) => !m.map && !m.normalMap && !m.roughnessMap);
          assembly.update({ ...DEFAULT_VIEW, materialMode: 'modules' }, DEFAULT_PLAYBACK);
          const modules = records[0].materials.every((m: any) => !m.map && !m.normalMap && !m.roughnessMap);
          assembly.update(DEFAULT_VIEW, DEFAULT_PLAYBACK);
          assembly.select([base.id]);
          const restored = records[0].materials[0].normalMap === records[0].surfaceTextures[0].normalMap;
          assembly.illustrate(
            [],
            project.parts.map((part: any) => part.id),
            {},
          );
          const receiver = records[0].materials.every((m: any) => !m.map && !m.normalMap && !m.roughnessMap);
          assembly.update(DEFAULT_VIEW, DEFAULT_PLAYBACK);
          const geometry = records[0].mesh.geometry;
          const positions = Array.from(geometry.getAttribute('position').array);
          const sticker = document.createElement('canvas');
          sticker.width = sticker.height = 8;
          sticker.getContext('2d')!.fillStyle = '#174bef';
          sticker.getContext('2d')!.fillRect(0, 0, 8, 8);
          const overlayProject = structuredClone(project);
          overlayProject.assets.push({
            id: 'pbr-overlay',
            name: 'overlay',
            mime: 'image/png',
            dataUrl: sticker.toDataURL(),
            width: 8,
            height: 8,
          });
          const overlayMaterial = {
            ...material,
            textureLayers: [
              {
                id: 'layer',
                name: 'decal',
                assetId: 'pbr-overlay',
                visible: true,
                opacity: 1,
                position: [0, 0],
                size: [8, 8],
                rotation: 0,
                flipX: false,
                flipY: false,
                fit: 'stretch',
              },
            ],
          };
          const layered = await textureBundleFor(base, overlayMaterial, overlayProject);
          const layerPixel = (map: any, x: number, y: number) => [
            ...map.image.getContext('2d').getImageData(x, y, 1, 1).data,
          ];
          const overlay = {
            color: layerPixel(layered.map, 80, 40),
            normal: layerPixel(layered.normalMap, 80, 40),
            sameOutside:
              JSON.stringify(layerPixel(layered.map, 11, 9)) ===
              JSON.stringify(layerPixel(layered.roughnessMap, 11, 9)),
            allComposed: [layered.map, layered.normalMap, layered.roughnessMap].every(
              (map: any) =>
                map.repeat.x === 1 &&
                map.repeat.y === 1 &&
                map.image.width === 160 &&
                map.image.height === 80,
            ),
          };
          disposeFaceTextureBundle(layered);
          sticker.width = sticker.height = 1;
          const changed = structuredClone(project);
          changed.materials.find((m: any) => m.id === materialId).textureRotation = 90;
          changed.materials.find((m: any) => m.id === materialId).backTextureRotation = -90;
          changed.revision++;
          assembly.updateProject(changed);
          await assembly.ready;
          renderer.render(scene, camera);
          const pixel = (canvas: HTMLCanvasElement, x: number, y: number) => [
            ...canvas.getContext('2d')!.getImageData(x, y, 1, 1).data,
          ];
          const composed = records[0].surfaceTextures[0];
          const backComposed = records[0].surfaceTextures[1];
          const samplePositions = [
            [0.21, 0.22],
            [0.47, 0.73],
            [0.78, 0.41],
          ];
          const alignment = samplePositions.map(([x, y]) => ({
            color: pixel(
              composed.map.image,
              Math.floor(x * composed.map.image.width),
              Math.floor(y * composed.map.image.height),
            ),
            rough: pixel(
              composed.roughnessMap.image,
              Math.floor(x * composed.map.image.width),
              Math.floor(y * composed.map.image.height),
            ),
          }));
          const rotated = {
            alignment,
            frontNormal: pixel(composed.normalMap.image, 11, 11),
            backNormal: pixel(backComposed.normalMap.image, 11, 11),
            sameDimensions: [composed.map, composed.normalMap, composed.roughnessMap].map((t: any) => [
              t.image.width,
              t.image.height,
            ]),
            oldSourceReleased: source.data === null,
            geometryUnchanged:
              geometry === records[0].mesh.geometry &&
              JSON.stringify(positions) ===
                JSON.stringify(Array.from(geometry.getAttribute('position').array)),
          };
          const loaded = await new GLTFLoader().parseAsync(
            await (await exportGLB(changed)).arrayBuffer(),
            '',
          );
          const glb: any[] = [];
          loaded.scene.traverse((node: any) => {
            if (node.isMesh) {
              for (const m of Array.isArray(node.material) ? node.material : [node.material]) {
                if (m.map) {
                  glb.push({ normal: !!m.normalMap, rough: !!m.roughnessMap, roughness: m.roughness });
                }
              }
            }
          });
          const newest = structuredClone(changed);
          const nextMaterial = newest.materials.find((m: any) => m.id === materialId);
          nextMaterial.textureRotation = 13;
          newest.revision++;
          assembly.updateProject(newest);
          const final = structuredClone(newest);
          const finalMaterial = final.materials.find((m: any) => m.id === materialId);
          finalMaterial.presetId = 'oak';
          finalMaterial.backPresetId = 'oak';
          finalMaterial.textureRotation = 0;
          finalMaterial.backTextureRotation = 0;
          final.revision++;
          assembly.updateProject(final);
          await assembly.ready;
          await new Promise((resolve) => setTimeout(resolve, 150));
          renderer.render(scene, camera);
          const stale = records.every((record) =>
            record.materials.every((m: any) => !m.normalMap && !m.roughnessMap),
          );
          assembly.dispose();
          const afterDispose = renderer.info.memory.textures;
          renderer.dispose();
          renderer.forceContextLoss();
          const pool = new TextureSourceCache();
          const late = textureBundleFor(base, material, project, false, pool).then(
            (bundle: any) => {
              disposeFaceTextureBundle(bundle);
              return false;
            },
            () => true,
          );
          pool.dispose();
          const pendingRejected = await late;
          const prototype = HTMLCanvasElement.prototype;
          const originalContext = prototype.getContext;
          let contexts = 0;
          prototype.getContext = function (this: HTMLCanvasElement, ...args: any[]) {
            if (args[0] === 'webgl2' || args[0] === 'webgl') {
              contexts++;
            }
            return (originalContext as any).apply(this, args);
          } as any;
          let swatches: string[];
          try {
            swatches = await Promise.all([
              getMaterialSwatch(fixture.id),
              getMaterialSwatch('oak'),
              getMaterialSwatch(fixture.id),
            ]);
            await disposeMaterialSwatches();
          } finally {
            prototype.getContext = originalContext;
          }
          return {
            initial,
            flipGroups,
            paper,
            modules,
            restored,
            receiver,
            overlay,
            rotated,
            glb,
            stale,
            afterDispose,
            pendingRejected,
            contexts,
            swatchDistinct: swatches[0] !== swatches[1],
            swatchCached: swatches[0] === swatches[2],
            printFetched: requests.some((path) => path.includes('print-only')),
            requests: requests.length,
          };
        } finally {
          window.fetch = fetchOriginal;
          (MATERIAL_PRESETS as any[]).splice((MATERIAL_PRESETS as any[]).indexOf(fixture), 1);
        }
      });
      assert.equal(result.initial.maps, 72);
      assert.equal(result.initial.sources, 3);
      assert.equal(result.initial.gpu, 3);
      assert.deepEqual(result.initial.errors, []);
      assert.deepEqual(result.initial.frontRepeat, [2, 2]);
      assert.deepEqual(result.initial.backRepeat, [4, 1]);
      assert.ok(result.initial.sameUV);
      assert.deepEqual(result.initial.spaces, [
        ['srgb', '', ''],
        ['srgb', '', ''],
      ]);
      assert.deepEqual(result.initial.roughness, [0.7, 0.35]);
      assert.ok(result.flipGroups.includes(1) && result.flipGroups.includes(0));
      assert.ok(result.paper && result.modules && result.restored && result.receiver);
      assert.deepEqual(result.overlay.color, [23, 75, 239, 255]);
      assert.deepEqual(result.overlay.normal, [192, 128, 238, 255]);
      assert.ok(result.overlay.sameOutside && result.overlay.allComposed);
      for (const sample of result.rotated.alignment) {
        assert.deepEqual(sample.color, sample.rough);
      }
      assert.deepEqual(result.rotated.frontNormal, [127, 192, 238, 255]);
      assert.deepEqual(result.rotated.backNormal, [128, 63, 238, 255]);
      assert.equal(new Set(result.rotated.sameDimensions.map((dimensions) => dimensions.join('x'))).size, 1);
      assert.ok(result.rotated.oldSourceReleased && result.rotated.geometryUnchanged);
      assert.ok(
        result.glb.length >= 2 && result.glb.every((material: any) => material.normal && material.rough),
      );
      assert.ok(
        result.glb.some((m: any) => m.roughness === 0.7) && result.glb.some((m: any) => m.roughness === 0.35),
      );
      assert.ok(result.stale && result.pendingRejected);
      assert.equal(result.afterDispose, 0);
      assert.equal(result.contexts, 1);
      assert.ok(result.swatchDistinct && result.swatchCached);
      assert.equal(result.printFetched, false);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
