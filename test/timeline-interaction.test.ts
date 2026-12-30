import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'timeline scrubbing coalesces pointer input without copying embedded assets or rebuilding editor surfaces',
  {},
  async (t) => {
    const server = await startBrowserTestServer(
      'timeline-interaction',
      '/__timeline_interaction',
      '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div><script type="module" src="/src/main.ts"></script></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
      const errors: string[] = [];
      page.on('pageerror', (error) => {
        if (error.message === 'WebSocket closed without opened.' && error.stack?.includes('/@vite/client')) {
          return;
        }
        errors.push(error.message);
      });
      await page.goto(server.url);
      await page.waitForFunction(() => !!(window as any).kapEditor?.execute);
      const fixture = await page.evaluate(async () => {
        const editor = (window as any).kapEditor;
        const path = '/src/core/defaults.ts';
        const defaults = await import(path);
        const project = defaults.createProject('高清贴图时间轴验证');
        // Real, decodable PNG data, generated deterministically. The same image is
        // referenced by all pieces; unused sources still travel in project snapshots.
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 768;
        const context = canvas.getContext('2d')!;
        const pixels = context.createImageData(768, 768);
        let seed = 71923;
        for (let offset = 0; offset < pixels.data.length; offset += 4) {
          seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
          pixels.data[offset] = seed & 255;
          pixels.data[offset + 1] = (seed >>> 8) & 255;
          pixels.data[offset + 2] = (seed >>> 16) & 255;
          pixels.data[offset + 3] = 255;
        }
        context.putImageData(pixels, 0, 0);
        const dataUrl = canvas.toDataURL('image/png');
        project.assets = Array.from({ length: 8 }, (_, index) => ({
          id: 'timeline_asset_' + index,
          name: '印刷原图 ' + index,
          mime: 'image/png',
          dataUrl,
        }));
        Object.assign(project.materials[0], {
          type: 'image',
          textureAssetId: project.assets[0].id,
          backTextureAssetId: project.assets[0].id,
        });
        project.parts = Array.from({ length: 12 }, (_, index) => ({
          id: 'timeline_part_' + index,
          code: 'P' + String(index + 1).padStart(2, '0'),
          name: '零件 ' + index,
          outline: [
            [0, 0],
            [25, 0],
            [25, 25],
            [0, 25],
          ],
          holes: [],
          thickness: 2,
          position: [(index % 4) * 30, 0, Math.floor(index / 4) * 30],
          rotation: [-90, 0, 0],
          moduleId: null,
          materialId: project.materials[0].id,
          visible: true,
          locked: false,
          notes: '',
        }));
        project.steps = project.parts.map((part: any, index: number) => ({
          id: 'timeline_step_' + index,
          name: '装配 ' + (index + 1),
          partIds: [part.id],
          direction: [0, 1, 0],
          distance: 40,
          duration: 0.5,
          notes: '',
          cameraId: null,
        }));
        const alternate = defaults.createProject('切换工程验证');
        await editor.execute('kap_project_import_data', { project: alternate });
        await editor.execute('kap_project_import_data', { project });
        await editor.execute('kap_selection_set', { projectId: project.id, partIds: [project.parts[0].id] });
        await editor.viewport.presentChanges();
        (window as any).timelineFixture = {
          projectId: project.id,
          alternateId: alternate.id,
          revision: project.revision,
          total: 6,
        };
        return { bytes: dataUrl.length * 8, projectId: project.id, revision: project.revision };
      });
      assert.ok(
        fixture.bytes > 15_000_000,
        'the interaction regression must carry genuinely large embedded image strings',
      );
      // Let startup/fixture recovery finish before observing playback-only changes.
      await page.waitForTimeout(1200);
      await page.evaluate(async () => {
        const editor = (window as any).kapEditor;
        const fixture = (window as any).timelineFixture;
        fixture.history = await editor.execute('kap_history_get', { projectId: fixture.projectId });
        fixture.nodes = [
          '#project-tabs .document-tab',
          '#timeline-lanes .step-lane',
          '#flat-viewport .flat-svg > defs',
          '#properties form',
          '#left-content [data-part]',
        ].map((selector) => document.querySelector(selector));
        fixture.resources = [...editor.viewport.assembly.parts.values()].map((record: any) => ({
          record,
          geometry: record.mesh.geometry,
          textures: [...record.textures],
        }));
        fixture.counts = {
          bigClones: 0,
          decodes: 0,
          widthWrites: 0,
          heightWrites: 0,
          playbackCalls: 0,
          recoveryWrites: 0,
        };
        editor.engine.subscribeTransient((change: any) => {
          if (change.command === 'kap_playback_set') {
            fixture.lastPlayback = change.playback;
          }
        });
        const clone = window.structuredClone;
        const decode = window.atob;
        const execute = editor.service.execute;
        const store = Storage.prototype.setItem;
        Object.assign(window, {
          structuredClone(value: any, options?: StructuredSerializeOptions) {
            if (
              value?.projects?.some((project: any) =>
                project.assets?.some((asset: any) => asset.dataUrl?.length > 100000),
              ) ||
              value?.assets?.some((asset: any) => asset.dataUrl?.length > 100000)
            ) {
              fixture.counts.bigClones++;
            }
            return clone(value, options);
          },
          atob(value: string) {
            fixture.counts.decodes++;
            return decode(value);
          },
        });
        Object.assign(editor.service, {
          async execute(name: string, args: any) {
            if (name === 'kap_playback_set') {
              fixture.counts.playbackCalls++;
            }
            return execute.call(editor.service, name, args);
          },
        });
        Object.assign(Storage.prototype, {
          setItem(key: string, value: string) {
            if (key === 'kap-editor-workspace-v1') {
              fixture.counts.recoveryWrites++;
            }
            return store.call(this, key, value);
          },
        });
        for (const axis of ['width', 'height'] as const) {
          const descriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, axis)!;
          Object.defineProperty(HTMLCanvasElement.prototype, axis, {
            ...descriptor,
            set(value: number) {
              if (this.closest('#viewport')) {
                fixture.counts[axis + 'Writes']++;
              }
              descriptor.set!.call(this, value);
            },
          });
        }
      });
      const duration = await page.evaluate(async () => {
        const slider = document.querySelector<HTMLInputElement>('#scrubber')!;
        const started = performance.now();
        slider.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }));
        for (let index = 1; index <= 100; index++) {
          slider.value = String(index * 0.05);
          slider.dispatchEvent(new Event('input', { bubbles: true }));
        }
        slider.dispatchEvent(new Event('change', { bubbles: true }));
        slider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        await (window as any).kapEditor.execute('kap_history_get', {
          projectId: (window as any).timelineFixture.projectId,
        });
        return performance.now() - started;
      });
      await page.waitForFunction(() =>
        document.querySelector('#time-readout')?.textContent?.startsWith('5.00s'),
      );
      await page.waitForTimeout(1000);
      const result = await page.evaluate(async () => {
        const editor = (window as any).kapEditor;
        const fixture = (window as any).timelineFixture;
        const history = await editor.execute('kap_history_get', { projectId: fixture.projectId });
        return {
          counts: { ...fixture.counts },
          history,
          originalHistory: fixture.history,
          sameNodes: fixture.nodes.map((node: Node | null) => !!node?.isConnected),
          sameResources: fixture.resources.every(
            ({ record, geometry, textures }: any) =>
              editor.viewport.assembly.parts.get(record.part.id) === record &&
              record.mesh.geometry === geometry &&
              textures.every((texture: any, index: number) => record.textures[index] === texture),
          ),
          time: +document.querySelector<HTMLInputElement>('#scrubber')!.value,
          authoritativeTime: fixture.lastPlayback?.time,
          geometryPositionY: editor.viewport.assembly.parts.get('timeline_part_10').group.position.y,
        };
      });
      assert.equal(
        result.counts.bigClones,
        0,
        'playback must not copy the full image-bearing project/workspace',
      );
      assert.equal(result.counts.decodes, 0, 'scrubbing must not decode textures again');
      assert.equal(
        result.counts.widthWrites + result.counts.heightWrites,
        0,
        'scrubbing must not reset the WebGL drawing buffer dimensions',
      );
      assert.equal(
        result.counts.recoveryWrites,
        0,
        'transient playback must not schedule whole-project recovery serialization',
      );
      assert.ok(
        result.counts.playbackCalls <= 3,
        `100 synchronous inputs produced ${result.counts.playbackCalls} queued commands`,
      );
      assert.deepEqual(result.sameNodes, [true, true, true, true, true]);
      assert.equal(result.sameResources, true);
      assert.equal(result.time, 5);
      assert.equal(result.authoritativeTime, 5);
      assert.ok(
        result.geometryPositionY > 0,
        'the existing meshes actually move to the requested assembly time',
      );
      assert.deepEqual(result.history, result.originalHistory);
      assert.equal(result.history.revision, fixture.revision);
      assert.ok(duration < 2500, `100-input flush took ${duration.toFixed(0)} ms`);

      // Automatic playback must update at the available display cadence instead
      // of imposing the old 70 ms / 14 fps command timer on an otherwise fast GPU.
      const playback = await page.evaluate(async () => {
        const editor = (window as any).kapEditor;
        const fixture = (window as any).timelineFixture;
        let updates = 0;
        let frames = 0;
        let lastTime = 0;
        const unsubscribe = editor.engine.subscribeTransient((change: any) => {
          if (change.command === 'kap_playback_set' && change.playback.playing) {
            updates++;
            lastTime = change.playback.time;
          }
        });
        await editor.execute('kap_playback_set', {
          projectId: fixture.projectId,
          changes: { time: 0, playing: true, stepId: null },
        });
        const start = performance.now();
        do {
          await new Promise<number>((resolve) => requestAnimationFrame(resolve));
          frames++;
        } while (performance.now() - start < 750);
        const elapsed = (performance.now() - start) / 1000;
        await editor.execute('kap_playback_set', {
          projectId: fixture.projectId,
          changes: { playing: false },
        });
        unsubscribe();
        return { updates, frames, lastTime, elapsed, counts: { ...fixture.counts } };
      });
      assert.ok(
        playback.updates >= Math.floor(playback.frames * 0.7),
        `${playback.updates} playback updates across ${playback.frames} display frames`,
      );
      assert.ok(
        Math.abs(playback.lastTime - playback.elapsed) < 0.18,
        'automatic playback must follow elapsed time without accumulating command delays',
      );
      assert.equal(playback.counts.bigClones, 0);
      assert.equal(playback.counts.decodes, 0);
      assert.equal(playback.counts.widthWrites + playback.counts.heightWrites, 0);
      t.diagnostic(
        `Automatic playback: ${playback.updates} updates / ${playback.frames} display frames in ${playback.elapsed.toFixed(3)} s; no asset clones, image decodes, or drawing-buffer resets.`,
      );

      // Real range keyboard input, explicit MCP playback command, and UI playback
      // all converge on the same authoritative time without committing history.
      await page.evaluate(async () =>
        (window as any).kapEditor.execute('kap_playback_set', {
          projectId: (window as any).timelineFixture.projectId,
          changes: { time: 5, playing: false, stepId: null },
        }),
      );
      await page.locator('#scrubber').focus();
      await page.keyboard.press('ArrowLeft');
      await page.waitForFunction(() =>
        document.querySelector('#time-readout')?.textContent?.startsWith('4.99s'),
      );
      const mcp = await page.evaluate(async () =>
        (window as any).kapEditor.execute(
          'kap_playback_set',
          {
            projectId: (window as any).timelineFixture.projectId,
            changes: { time: 4.5, playing: false, stepId: null },
          },
          'mcp',
        ),
      );
      assert.equal(mcp.playback.time, 4.5);
      assert.equal(await page.locator('#scrubber').inputValue(), '4.5');
      await page.locator('#play-button').click();
      await page.waitForTimeout(80);
      await page.locator('#play-button').click();
      const paused = await page.locator('#scrubber').inputValue();
      await page.waitForTimeout(180);
      assert.equal(await page.locator('#scrubber').inputValue(), paused, 'pause stops progression');
      await page.evaluate(async () =>
        (window as any).kapEditor.execute(
          'kap_playback_set',
          {
            projectId: (window as any).timelineFixture.projectId,
            changes: { time: 5.8, playing: false, stepId: null },
          },
          'mcp',
        ),
      );
      await page.locator('#play-button').click();
      await page.waitForFunction(() =>
        document.querySelector('#time-readout')?.textContent?.startsWith('6.00s'),
      );
      assert.match(
        (await page.locator('#play-button').getAttribute('title')) ||
          (await page.locator('#play-button').innerText()),
        /播放/,
      );

      await page.evaluate(async () => {
        const editor = (window as any).kapEditor;
        const fixture = (window as any).timelineFixture;
        const slider = document.querySelector<HTMLInputElement>('#scrubber')!;
        slider.value = '4';
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        await editor.execute('kap_project_activate', { projectId: fixture.alternateId });
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        await editor.execute('kap_history_get', { projectId: fixture.alternateId });
      });
      assert.equal(
        await page.locator('#scrubber').inputValue(),
        '0',
        'a queued scrub from the previous project cannot move the newly activated project',
      );
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
