import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { MATERIAL_PRESETS } from '../src/materials/presets';
import { startBrowserTestServer } from './render-browser-harness';

const categories = ['战场地面', '废墟地坪', '战损表面'];

test('battlefield catalogue provides 36 distinct physical materials discoverable by MCP category', async () => {
  const { EditorEngine } = await import('../src/core/engine');
  const engine = new EditorEngine();
  for (const category of categories) {
    const result = await engine.execute('kap_material_preset_list', { category });
    assert.equal(result.presets.length, 12, category);
    assert.ok(
      result.presets.every(
        (preset: any) =>
          preset.category === category && preset.tileSizeMm.every((size: number) => size >= 20),
      ),
      category,
    );
    assert.ok(
      result.presets.every((preset: any) => preset.roughness >= 0.5),
      'battlefield surfaces must not accidentally inherit glossy ceramic finishes',
    );
  }
  const all = MATERIAL_PRESETS.filter((preset) => categories.includes(preset.category));
  assert.equal(new Set(all.map((preset) => preset.id)).size, 36);
  assert.equal(
    new Set(all.map((preset) => `${preset.pattern}/${preset.seed}/${preset.colors.join('/')}`)).size,
    36,
  );
});

test(
  'battlefield images are opaque, varied and tile continuously; print evaluates real pixels and joins its strips exactly',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'battlefield-sampling',
      '/__battlefield-sampling',
      '<!doctype html><html><meta charset="utf-8"><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      await page.addInitScript('globalThis.__name = (value) => value;');
      await page.goto(server.url);
      const results = await page.evaluate(async () => {
        const presetsPath = '/src/materials/presets.ts';
        const compositorPath = '/src/render/material-compositor.ts';
        const enginePath = '/src/core/engine.ts';
        const { MATERIAL_PRESETS } = await import(presetsPath);
        const { createPresetTile, composeMaterialFace, faceSampling } = await import(compositorPath);
        const { EditorEngine } = await import(enginePath);
        const presets = MATERIAL_PRESETS.filter((preset: any) =>
          ['战场地面', '废墟地坪', '战损表面'].includes(preset.category),
        );
        const pixels = (canvas: HTMLCanvasElement) =>
          canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
        const result: any[] = [];
        for (const preset of presets) {
          const tile = createPresetTile(preset, 96);
          const rgba = pixels(tile);
          let opaque = true;
          let sum = 0;
          let sum2 = 0;
          const colours = new Set<number>();
          for (let i = 0; i < rgba.length; i += 4) {
            opaque &&= rgba[i + 3] === 255;
            const value = (rgba[i] + rgba[i + 1] + rgba[i + 2]) / 3;
            sum += value;
            sum2 += value * value;
            colours.add((rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2]);
          }
          const count = rgba.length / 4;
          const deviation = Math.sqrt(sum2 / count - (sum / count) ** 2);
          const hashBytes = new Uint8Array(await crypto.subtle.digest('SHA-256', rgba));
          const digest = [...hashBytes].map((value) => value.toString(16).padStart(2, '0')).join('');
          // Sample either side of the actual modulo boundary, a millionth-period
          // apart, instead of comparing unrelated first/last pixel centres.
          let seamMax = 0;
          let seamTotal = 0;
          let seamSamples = 0;
          for (const axis of [0, 1]) {
            const edge = createPresetTile(preset, axis === 0 ? 2 : 96, {
              height: axis === 0 ? 96 : 2,
              widthMm: preset.tileSizeMm[0] * (axis === 0 ? 0.000002 : 1),
              heightMm: preset.tileSizeMm[1] * (axis === 1 ? 0.000002 : 1),
              sampling: [
                1 / preset.tileSizeMm[0],
                0,
                0,
                1 / preset.tileSizeMm[1],
                axis === 0 ? 0 : 0.5,
                axis === 1 ? 0 : 0.5,
              ],
            });
            const data = pixels(edge);
            for (let position = 0; position < 96; position++) {
              for (let c = 0; c < 3; c++) {
                const a = axis === 0 ? position * 2 * 4 + c : position * 4 + c;
                const b = axis === 0 ? a + 4 : a + 96 * 4;
                const delta = Math.abs(data[a] - data[b]);
                seamMax = Math.max(seamMax, delta);
                seamTotal += delta;
                seamSamples++;
              }
            }
            edge.width = edge.height = 1;
          }
          result.push({
            id: preset.id,
            opaque,
            deviation,
            colours: colours.size,
            digest,
            seamMax,
            seamMean: seamTotal / seamSamples,
          });
          tile.width = tile.height = 1;
        }
        const engine = new EditorEngine();
        const { id: projectId } = await engine.execute('kap_project_create', {});
        const { id: materialId } = await engine.execute('kap_material_create', {
          projectId,
          presetId: presets[0].id,
        });
        await engine.execute('kap_part_create', { projectId, materialId, width: 81, height: 117 });
        const project = engine.getProject();
        const part = project.parts[0];
        const material = project.materials.find((entry: any) => entry.id === materialId);
        const samplingResults = [];
        for (const category of ['战场地面', '废墟地坪', '战损表面']) {
          const preset = presets.find((entry: any) => entry.category === category);
          material.presetId = preset.id;
          material.texturePeriodMm = [83, 91];
          material.textureScale = [1.37, 0.83];
          material.textureOffset = [0.27, -0.14];
          material.textureRotation = 31;
          const options = { widthPx: 259, heightPx: 391, widthMm: 81, heightMm: 117 };
          const sampling = faceSampling(part, material, false);
          const full = createPresetTile(preset, options.widthPx, {
            height: options.heightPx,
            widthMm: options.widthMm,
            heightMm: options.heightMm,
            sampling,
          });
          const striped = await composeMaterialFace(part, material, project, false, options);
          const a = pixels(full);
          const b = pixels(striped);
          let differences = 0;
          for (let i = 0; i < a.length; i++) {
            if (a[i] !== b[i]) {
              differences++;
            }
          }
          const low = await composeMaterialFace(part, material, project, false, {
            ...options,
            widthPx: 171,
            heightPx: 213,
          });
          const high = await composeMaterialFace(part, material, project, false, {
            ...options,
            widthPx: 513,
            heightPx: 639,
          });
          const lo = pixels(low);
          const hi = pixels(high);
          let centreMismatches = 0;
          // Odd 3x scaling preserves exact physical sample centres. The extra
          // samples must contain detail absent from bilinear enlargement.
          for (let y = 0; y < 213; y += 7) {
            for (let x = 0; x < 171; x += 7) {
              for (let c = 0; c < 4; c++) {
                if (lo[(y * 171 + x) * 4 + c] !== hi[((y * 3 + 1) * 513 + x * 3 + 1) * 4 + c]) {
                  centreMismatches++;
                }
              }
            }
          }
          const enlarged = document.createElement('canvas');
          enlarged.width = 513;
          enlarged.height = 639;
          enlarged.getContext('2d')!.drawImage(low, 0, 0, 513, 639);
          const interpolation = pixels(enlarged);
          let detailedPixels = 0;
          for (let i = 0; i < hi.length; i += 4) {
            if (
              Math.abs(hi[i] - interpolation[i]) +
                Math.abs(hi[i + 1] - interpolation[i + 1]) +
                Math.abs(hi[i + 2] - interpolation[i + 2]) >=
              9
            ) {
              detailedPixels++;
            }
          }
          samplingResults.push({
            id: preset.id,
            differences,
            centreMismatches,
            detailedPixels,
            width: high.width,
            height: high.height,
          });
          for (const canvas of [full, striped, low, high, enlarged]) {
            canvas.width = canvas.height = 1;
          }
        }
        return { result, samplingResults };
      });
      assert.equal(results.result.length, 36);
      assert.equal(
        new Set(results.result.map((item) => item.digest)).size,
        36,
        'every new material must produce a different surface',
      );
      for (const item of results.result) {
        assert.ok(item.opaque, item.id);
        assert.ok(item.deviation > 5, `${item.id}: visually blank deviation ${item.deviation}`);
        assert.ok(item.colours > 32, `${item.id}: missing surface texture`);
      }
      const discontinuities = results.result
        .filter((item) => item.seamMax > 2 || item.seamMean >= 0.1)
        .map(({ id, seamMax, seamMean }) => ({ id, seamMax, seamMean }));
      assert.deepEqual(discontinuities, [], 'printed adjacent repetitions must not reveal seams');
      for (const item of results.samplingResults) {
        assert.equal(item.differences, 0, `${item.id}: print strip seams`);
        assert.equal(item.centreMismatches, 0, `${item.id}: physical scale changes with output DPI`);
        assert.ok(item.detailedPixels > 500, `${item.id}: high DPI is only a resized thumbnail`);
        assert.deepEqual([item.width, item.height], [513, 639]);
      }
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);

test(
  'battlefield categories apply through the actual library UI and MCP without discarding layered artwork',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'battlefield-ui',
      '/__battlefield-ui',
      '<!doctype html><html><meta charset="utf-8"><body><main id="library" style="width:400px"></main></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      await page.addInitScript('globalThis.__name = (value) => value;');
      await page.goto(server.url);
      const ids = await page.evaluate(async () => {
        const ep = '/src/core/engine.ts';
        const lp = '/src/editor/material-library.ts';
        const sp = '/src/io/service.ts';
        const { EditorEngine } = await import(ep);
        const { mountMaterialLibrary } = await import(lp);
        const { createToolService } = await import(sp);
        const engine = new EditorEngine();
        const { id: projectId } = await engine.execute('kap_project_create', {});
        const { id: materialId } = await engine.execute('kap_material_create', {
          projectId,
          presetId: 'oak',
          backPresetId: 'walnut',
        });
        const { id: partId } = await engine.execute('kap_part_create', {
          projectId,
          materialId,
          width: 80,
          height: 60,
        });
        const c = document.createElement('canvas');
        c.width = c.height = 2;
        c.getContext('2d')!.fillRect(0, 0, 2, 2);
        const { id: assetId } = await engine.execute('kap_asset_create', {
          projectId,
          name: '保留的招牌',
          mime: 'image/png',
          dataUrl: c.toDataURL(),
        });
        await engine.execute('kap_texture_layer_add', {
          projectId,
          partId,
          assetId,
          side: 'front',
          name: '独立旧招牌',
          size: [12, 8],
        });
        const service = createToolService(
          engine,
          () => {
            throw new Error('No viewport required for preset selection');
          },
          { progress() {}, tutorialReady() {} },
        );
        const project = engine.getProject();
        const initial = project.materials.find((entry: any) => entry.id === project.parts[0].materialId);
        const dispose = mountMaterialLibrary(document.querySelector('#library')!, {
          project,
          partIds: [partId],
          side: 'front',
          execute: (name: string, args: any) => service.execute(name, args),
        });
        (window as any).battlefieldHarness = {
          engine,
          service,
          projectId,
          partId,
          dispose,
          state() {
            const p = engine.getProject();
            return p.materials.find((m: any) => m.id === p.parts[0].materialId);
          },
        };
        return { layerId: initial.textureLayers[0].id, backPresetId: initial.backPresetId };
      });
      for (const category of categories) {
        await page.locator('[data-material-category]').selectOption(category);
        assert.equal(await page.locator('[data-material-preset]').count(), 12);
        const first = page.locator('[data-material-preset]').first();
        const id = await first.getAttribute('data-material-preset');
        await first.click();
        await page.waitForFunction(
          (id: string) => (window as any).battlefieldHarness.state().presetId === id,
          id!,
        );
        await page.waitForFunction(() =>
          document.querySelector('.ml-status')?.textContent?.includes('材质已应用'),
        );
        const state = await page.evaluate(() => (window as any).battlefieldHarness.state());
        assert.equal(state.backPresetId, ids.backPresetId);
        assert.equal(state.textureLayers[0].id, ids.layerId);
      }
      const back = await page.evaluate(async () => {
        const h = (window as any).battlefieldHarness;
        const list = await h.service.execute('kap_material_preset_list', { category: '战场地面' });
        await h.service.execute('kap_material_preset_apply', {
          projectId: h.projectId,
          partIds: [h.partId],
          presetId: list.presets[1].id,
          side: 'back',
        });
        const state = h.state();
        h.dispose();
        const swatchesPath = '/src/render/material-swatches.ts';
        await (await import(swatchesPath)).disposeMaterialSwatches();
        return { state, expected: list.presets[1].id };
      });
      assert.equal(back.state.backPresetId, back.expected);
      assert.equal(back.state.textureLayers[0].id, ids.layerId);
      assert.notEqual(back.state.presetId, back.state.backPresetId);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
