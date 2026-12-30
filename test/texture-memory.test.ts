import test from 'node:test';
import assert from 'node:assert/strict';
import { randomFillSync } from 'node:crypto';
import JSZip from 'jszip';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';
import { zipBlob } from '../src/io/project';

test(
  '54 textured faces share one real GPU allocation while UVs, filters and updated assets stay independent',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'texture-memory',
      '/__texture-memory',
      '<!doctype html><html><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      await page.goto(server.url);
      const result = await page.evaluate(async () => {
        const enginePath = '/src/core/engine.ts';
        const scenePath = '/src/render/scene.ts';
        const threePath = '/node_modules/three/build/three.module.js';
        const { EditorEngine } = await import(enginePath);
        const { RenderAssembly } = await import(scenePath);
        const THREE = await import(threePath);
        const helpers = {
          image(color: string) {
            const c = document.createElement('canvas');
            c.width = c.height = 32;
            const ctx = c.getContext('2d')!;
            ctx.fillStyle = color;
            ctx.fillRect(0, 0, 32, 32);
            return c.toDataURL();
          },
          pixel(image: CanvasImageSource) {
            const c = document.createElement('canvas');
            c.width = c.height = 1;
            c.getContext('2d')!.drawImage(image, 0, 0, 1, 1);
            return [...c.getContext('2d')!.getImageData(0, 0, 1, 1).data];
          },
        };
        const engine = new EditorEngine();
        const projectId = (await engine.execute('kap_project_create', {})).id;
        const assetId = (
          await engine.execute('kap_asset_create', {
            projectId,
            name: 'Shared wood',
            mime: 'image/png',
            dataUrl: helpers.image('#c86432'),
          })
        ).id;
        const materialId = (
          await engine.execute('kap_material_create', {
            projectId,
            textureAssetId: assetId,
            backTextureAssetId: assetId,
            backTextureScale: [2, 3],
            backTextureOffset: [0.25, 0.3],
          })
        ).id;
        await engine.execute('kap_part_create', { projectId, materialId, width: 10, height: 10 });
        const project = engine.getProject(projectId);
        const template = project.parts[0];
        const material = project.materials.find((m: any) => m.id === materialId);
        project.materials.push({ ...material, id: 'alternate', textureScale: [4, 5], textureRotation: 37 });
        project.parts = Array.from({ length: 27 }, (_, index) => ({
          ...template,
          id: `part-${index}`,
          code: `P${index}`,
          materialId: index % 2 ? 'alternate' : materialId,
          position: [(index % 9) * 12, Math.floor(index / 9) * 12, 0],
        }));
        const assembly = new RenderAssembly(project, false);
        await assembly.ready;
        const textures = [...assembly.parts.values()].flatMap((record: any) => record.textures);
        const source = textures[0].source;
        const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true });
        renderer.setSize(256, 128);
        const scene = new THREE.Scene();
        scene.add(assembly.root, new THREE.AmbientLight('#ffffff', 3));
        const camera = new THREE.OrthographicCamera(-10, 110, 45, -15, 0.1, 100);
        camera.position.set(0, 0, 50);
        camera.lookAt(0, 0, 0);
        renderer.render(scene, camera);
        const before = {
          wrappers: new Set(textures).size,
          sources: new Set(textures.map((texture: any) => texture.source)).size,
          gpu: renderer.info.memory.textures,
          width: source.data.naturalWidth,
          frontRepeat: textures[0].repeat.toArray(),
          backRepeat: textures[1].repeat.toArray(),
          alternateRepeat: textures[2].repeat.toArray(),
          alternateRotation: textures[2].rotation,
        };
        const removed = assembly.parts.get('part-0');
        project.parts = project.parts.slice(1);
        project.revision++;
        assembly.updateProject(project);
        await assembly.ready;
        renderer.render(scene, camera);
        const afterDelete = {
          gpu: renderer.info.memory.textures,
          width: source.data.naturalWidth,
          removed: removed.textures.every((value: any) => value === null),
        };
        const alternate = project.materials.find((m: any) => m.id === 'alternate');
        alternate.textureFilters = { brightness: 0.5, contrast: 1, saturation: 1 };
        project.revision++;
        assembly.updateProject(project);
        await assembly.ready;
        renderer.render(scene, camera);
        const current = assembly.parts.get('part-1');
        const afterFilter = {
          gpu: renderer.info.memory.textures,
          front: helpers.pixel(current.textures[0].image),
          back: helpers.pixel(current.textures[1].image),
          separate: current.textures[0].source !== current.textures[1].source,
        };
        project.assets[0].dataUrl = helpers.image('#0000ff');
        project.revision++;
        assembly.updateProject(project);
        await assembly.ready;
        renderer.render(scene, camera);
        const afterReplace = {
          gpu: renderer.info.memory.textures,
          front: helpers.pixel(current.textures[0].image),
          back: helpers.pixel(current.textures[1].image),
          oldPixelsReleased: source.data === null,
        };
        const newest = structuredClone(project);
        newest.assets[0].dataUrl = helpers.image('#00ff00');
        newest.revision++;
        assembly.updateProject(newest);
        const final = structuredClone(newest);
        final.assets[0].dataUrl = helpers.image('#ff00ff');
        final.revision++;
        assembly.updateProject(final);
        await assembly.ready;
        await new Promise((resolve) => setTimeout(resolve, 20));
        renderer.render(scene, camera);
        const afterRace = {
          gpu: renderer.info.memory.textures,
          front: helpers.pixel(current.textures[0].image),
          back: helpers.pixel(current.textures[1].image),
        };
        assembly.dispose();
        const afterDispose = renderer.info.memory.textures;
        renderer.dispose();
        renderer.forceContextLoss();
        return { before, afterDelete, afterFilter, afterReplace, afterRace, afterDispose };
      });
      assert.equal(result.before.wrappers, 54);
      assert.equal(result.before.sources, 1);
      assert.equal(result.before.gpu, 1);
      assert.equal(result.before.width, 32);
      assert.deepEqual(result.before.frontRepeat, [1, 1]);
      assert.deepEqual(result.before.backRepeat, [2, 3]);
      assert.deepEqual(result.before.alternateRepeat, [4, 5]);
      assert.ok(Math.abs(result.before.alternateRotation - (37 * Math.PI) / 180) < 1e-8);
      assert.deepEqual(result.afterDelete, { gpu: 1, width: 32, removed: true });
      assert.equal(result.afterFilter.gpu, 2);
      assert.ok(result.afterFilter.separate);
      assert.deepEqual(result.afterFilter.front, [100, 50, 25, 255]);
      assert.deepEqual(result.afterFilter.back, [200, 100, 50, 255]);
      assert.equal(result.afterReplace.gpu, 2);
      assert.ok(result.afterReplace.oldPixelsReleased);
      assert.deepEqual(result.afterReplace.front.slice(0, 2), [0, 0]);
      assert.ok(Math.abs(result.afterReplace.front[2] - 127.5) <= 0.5);
      assert.equal(result.afterReplace.front[3], 255);
      assert.deepEqual(result.afterReplace.back, [0, 0, 255, 255]);
      assert.equal(result.afterRace.gpu, 2);
      assert.ok(
        Math.abs(result.afterRace.front[0] - 127.5) <= 0.5 &&
          Math.abs(result.afterRace.front[2] - 127.5) <= 0.5,
      );
      assert.equal(result.afterRace.front[1], 0);
      assert.equal(result.afterRace.front[3], 255);
      assert.deepEqual(result.afterRace.back, [255, 0, 255, 255]);
      assert.equal(result.afterDispose, 0);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);

test(
  'shared source leases coalesce pending loads and release rejected or disposed pending work',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'texture-leases',
      '/__texture-leases',
      '<!doctype html><html><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      await page.goto(server.url);
      const result = await page.evaluate(async () => {
        const poolPath = '/src/render/texture-source-cache.ts';
        const threePath = '/node_modules/three/build/three.module.js';
        const { TextureSourceCache } = await import(poolPath);
        const THREE = await import(threePath);
        const pool = new TextureSourceCache();
        const helper = {
          count: 0,
          create() {
            this.count++;
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 16;
            return Promise.resolve(new THREE.Source(canvas));
          },
        };
        const [first, second] = await Promise.all([
          pool.acquire('source', 'neutral', () => helper.create()),
          pool.acquire('source', 'neutral', () => helper.create()),
        ]);
        const shared = first.source === second.source;
        const canvas = second.image;
        first.dispose();
        const liveWidth = canvas.width;
        second.dispose();
        const releasedWidth = canvas.width;
        const third = await pool.acquire('source', 'neutral', () => helper.create());
        const recreated = third.source !== first.source;
        third.dispose();
        pool.dispose();
        const pendingPool = new TextureSourceCache();
        const gate = { resolve: undefined as undefined | ((value: any) => void) };
        const pendingCanvas = document.createElement('canvas');
        pendingCanvas.width = 64;
        const source = new THREE.Source(pendingCanvas);
        const ready = new Promise((resolve) => {
          gate.resolve = resolve;
        });
        const pending = pendingPool
          .acquire('late', 'neutral', async () => {
            await ready;
            return source;
          })
          .then(
            () => false,
            () => true,
          );
        pendingPool.dispose();
        gate.resolve!(null);
        const rejected = await pending;
        return {
          count: helper.count,
          shared,
          liveWidth,
          releasedWidth,
          recreated,
          rejected,
          pendingWidth: pendingCanvas.width,
          pendingReleased: source.data === null,
        };
      });
      assert.deepEqual(result, {
        count: 2,
        shared: true,
        liveWidth: 16,
        releasedWidth: 1,
        recreated: true,
        rejected: true,
        pendingWidth: 1,
        pendingReleased: true,
      });
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);

test('streamed ZIP Blob keeps exact bytes, Unicode paths, CRCs and progress without full output accumulation', async () => {
  const zip = new JSZip();
  const bytes = randomFillSync(new Uint8Array(5 * 1024 * 1024 + 123));
  const progress: number[] = [];
  zip.file('assets/高清木纹.bin', bytes);
  zip.file('empty.txt', '');
  zip.file('目录/说明.txt', '逐块压缩并保持原始数据');
  zip.generateAsync = () => {
    throw new Error('Full-archive accumulation must not be used');
  };
  const blob = await zipBlob(zip, (metadata) => progress.push(metadata.percent));
  assert.equal(blob.type, 'application/zip');
  assert.ok(blob.size > 5 * 1024 * 1024);
  const decoded = await JSZip.loadAsync(await blob.arrayBuffer(), { checkCRC32: true });
  assert.deepEqual(await decoded.file('assets/高清木纹.bin')!.async('uint8array'), bytes);
  assert.equal(await decoded.file('empty.txt')!.async('string'), '');
  assert.equal(await decoded.file('目录/说明.txt')!.async('string'), '逐块压缩并保持原始数据');
  assert.equal(progress.at(-1), 100);
  assert.ok(progress.length > 10);
  assert.ok(progress.every((value, index) => !index || value >= progress[index - 1]));
});
