import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';
import { scheduleTextureWork } from '../src/render/texture-work';

test('texture workloads bound overlapping decodes and skip superseded queued edits', async () => {
  let active = 0;
  let peak = 0;
  let completed = 0;
  let current = true;
  const release: (() => void)[] = [];
  const run = async () => {
    active++;
    peak = Math.max(peak, active);
    await new Promise<void>((resolve) => release.push(resolve));
    active--;
    completed++;
    return 'pixels';
  };
  const pending = Array.from({ length: 40 }, () => scheduleTextureWork(run, () => current));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(active, 2);
  current = false;
  release.forEach((resolve) => resolve());
  const results = await Promise.all(pending);
  assert.equal(peak, 2);
  assert.equal(completed, 2);
  assert.equal(results.filter(Boolean).length, 2);
  assert.equal(
    await scheduleTextureWork(
      async () => 'latest',
      () => true,
    ),
    'latest',
  );
});

test(
  'stationary viewport stops GPU redraws while edits, playback, camera and restored contexts repaint',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'render-idle',
      '/__render-idle',
      '<!doctype html><div id="host" style="width:640px;height:480px"></div>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      await page.goto(server.url);
      const result = await page.evaluate(async () => {
        const ep = '/src/core/engine.ts';
        const vp = '/src/render/viewport.ts';
        const { EditorEngine } = await import(ep);
        const { EditorViewport } = await import(vp);
        const engine = new EditorEngine();
        const projectId = (await engine.execute('kap_project_create', {})).id;
        await engine.execute('kap_part_create', { projectId, width: 80, height: 60 });
        const project = engine.getProject(projectId);
        const host = document.querySelector('#host')!;
        const viewport = new EditorViewport(host, { onSelect() {}, onTransform() {} });
        const render = viewport.renderer.render.bind(viewport.renderer);
        let draws = 0;
        viewport.renderer.render = (...args: any[]) => {
          draws++;
          return render(...args);
        };
        const helpers = {
          wait(ms: number) {
            return new Promise((resolve) => setTimeout(resolve, ms));
          },
        };
        viewport.setProject(project);
        await viewport.presentChanges();
        await helpers.wait(150);
        const start = draws;
        await helpers.wait(400);
        const idle = draws - start;
        viewport.setSelection([project.parts[0].id]);
        await helpers.wait(60);
        const selection = draws > start;
        let before = draws;
        viewport.setPlayback({ playing: false, time: 1, stepId: null });
        await helpers.wait(60);
        const playback = draws > before;
        before = draws;
        viewport.controls.rotateLeft?.(0.1);
        viewport.controls.target.x += 3;
        viewport.controls.update();
        await helpers.wait(80);
        const camera = draws > before;
        before = draws;
        viewport.renderer.domElement.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
        viewport.setSelection([]);
        await helpers.wait(80);
        const lost = draws === before;
        viewport.renderer.domElement.dispatchEvent(new Event('webglcontextrestored'));
        await helpers.wait(80);
        const restored = draws > before;
        viewport.dispose();
        return { idle, selection, playback, camera, lost, restored };
      });
      assert.deepEqual(result, {
        idle: 0,
        selection: true,
        playback: true,
        camera: true,
        lost: true,
        restored: true,
      });
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);

test(
  'viewport stops all frame and control work while idle and wakes for drag, zoom, visibility and resize',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'render-demand',
      '/__render-demand',
      '<!doctype html><body style="margin:0"><div id="host" style="width:640px;height:480px"></div></body>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
      await page.addInitScript('globalThis.__name = (value) => value;');
      await page.goto(server.url);
      await page.evaluate(async () => {
        const ep = '/src/core/engine.ts';
        const vp = '/src/render/viewport.ts';
        const { EditorEngine } = await import(ep);
        const { EditorViewport } = await import(vp);
        const engine = new EditorEngine();
        const { id: projectId } = await engine.execute('kap_project_create', {});
        await engine.execute('kap_part_create', { projectId, width: 80, height: 60 });
        const state = ((window as any).__demandViewport = {
          requests: 0,
          controls: 0,
          draws: 0,
          viewport: null as any,
        });
        const request = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (callback) => {
          state.requests++;
          return request(callback);
        };
        const viewport = (state.viewport = new EditorViewport(document.getElementById('host')!, {
          onSelect() {},
          onTransform() {},
        }));
        const controls = viewport.controls.update.bind(viewport.controls);
        const render = viewport.renderer.render.bind(viewport.renderer);
        viewport.controls.update = (...args: any[]) => {
          state.controls++;
          return controls(...args);
        };
        viewport.renderer.render = (...args: any[]) => {
          state.draws++;
          return render(...args);
        };
        viewport.setProject(engine.getProject(projectId));
        await viewport.presentChanges();
      });
      const settled = async () => {
        await page.waitForFunction(() => !(window as any).__demandViewport.viewport.frame);
        return page.evaluate(() => {
          const s = (window as any).__demandViewport;
          return {
            requests: s.requests,
            controls: s.controls,
            draws: s.draws,
            camera: s.viewport.getCamera(),
          };
        });
      };
      const idle = await settled();
      await page.waitForTimeout(200);
      assert.deepEqual(
        await settled(),
        idle,
        'A stationary viewport must schedule no RAF callbacks or OrbitControls updates',
      );
      await page.mouse.move(320, 220);
      await page.mouse.down({ button: 'left' });
      await page.mouse.move(430, 265, { steps: 6 });
      await page.mouse.up({ button: 'left' });
      const dragged = await settled();
      assert.ok(dragged.draws > idle.draws);
      assert.notDeepEqual(dragged.camera.position, idle.camera.position);
      await page.waitForTimeout(150);
      assert.deepEqual(await settled(), dragged, 'Damping must finish without leaving an idle frame loop');
      await page.mouse.wheel(0, 180);
      await page.waitForTimeout(60);
      const zoomed = await settled();
      assert.ok(zoomed.draws > dragged.draws);
      assert.notDeepEqual(zoomed.camera.position, dragged.camera.position);
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
        (window as any).__demandViewport.viewport.setSelection([]);
      });
      const hidden = await settled();
      await page.waitForTimeout(100);
      assert.deepEqual(await settled(), hidden);
      await page.evaluate(() => {
        delete (document as any).hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      const shown = await settled();
      assert.ok(shown.draws > hidden.draws);
      await page.evaluate(() => {
        document.getElementById('host')!.style.width = '700px';
      });
      await page.waitForFunction(
        () => (window as any).__demandViewport.viewport.renderer.domElement.width === 700,
      );
      const resized = await settled();
      assert.ok(resized.draws > shown.draws);
      await page.evaluate(() => (window as any).__demandViewport.viewport.dispose());
      const disposed = await settled();
      await page.waitForTimeout(100);
      assert.deepEqual(await settled(), disposed);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);

test(
  'repeated snapshots and legacy print reuse one offscreen context and leave only a tiny framebuffer',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'render-reuse',
      '/__render-reuse',
      '<!doctype html><body></body>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      await page.goto(server.url);
      const result = await page.evaluate(async () => {
        const ep = '/src/core/engine.ts';
        const sp = '/src/render/snapshot.ts';
        const xp = '/src/io/render-exports.ts';
        const rp = '/src/render/export-renderer.ts';
        const { EditorEngine } = await import(ep);
        const { SnapshotRenderer } = await import(sp);
        const { createPrintCanvas } = await import(xp);
        const { acquireExportRenderer } = await import(rp);
        const engine = new EditorEngine();
        const projectId = (await engine.execute('kap_project_create', {})).id;
        const partId = (await engine.execute('kap_part_create', { projectId, width: 50, height: 40 })).id;
        const project = engine.getProject(projectId);
        const original = HTMLCanvasElement.prototype.getContext;
        const contexts = new Set<HTMLCanvasElement>();
        HTMLCanvasElement.prototype.getContext = function (
          this: HTMLCanvasElement,
          name: string,
          ...args: any[]
        ) {
          if (name.startsWith('webgl')) {
            contexts.add(this);
          }
          return original.call(this, name as any, ...args);
        } as any;
        let lastSize = 0;
        try {
          for (let i = 0; i < 24; i++) {
            const snapshot = new SnapshotRenderer(project);
            try {
              const canvas = await snapshot.render({ width: 192, height: 128, labels: false });
              const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
              lastSize = blob?.size || 0;
              canvas.width = canvas.height = 1;
            } finally {
              snapshot.dispose();
            }
            const print = await createPrintCanvas(
              project,
              project.parts.find((part: any) => part.id === partId),
              'front',
              50,
              40,
              72,
            );
            print.width = print.height = 1;
          }
          const lease = await acquireExportRenderer();
          const renderer = lease.renderer;
          const state = {
            contexts: contexts.size,
            pixels: renderer.domElement.width * renderer.domElement.height,
            textures: renderer.info.memory.textures,
            geometries: renderer.info.memory.geometries,
            programs: renderer.info.programs.length,
            lastSize,
          };
          lease.release();
          return state;
        } finally {
          HTMLCanvasElement.prototype.getContext = original;
        }
      });
      assert.equal(result.contexts, 1);
      assert.equal(result.pixels, 1);
      assert.equal(result.textures, 0);
      assert.equal(result.geometries, 0);
      assert.ok(
        result.programs <= 1,
        `Only the renderer-owned shadow material may remain: ${JSON.stringify(result)}`,
      );
      assert.ok(result.lastSize > 500);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
