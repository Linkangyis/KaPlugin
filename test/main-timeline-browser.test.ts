import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser, type Page } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startBrowserTestServer } from './render-browser-harness';

const html =
  '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div><script type="module" src="/src/main.ts"></script></body></html>';
const directory = join(process.cwd(), 'tmp', 'main-timeline');
function monitor(page: Page, origin: string) {
  const application: string[] = [];
  const infrastructure: string[] = [];
  page.on('pageerror', (error) => {
    const stack = error.stack ?? error.message;
    if (error.message === 'WebSocket closed without opened.' && stack.includes(origin + '/@vite/client:')) {
      infrastructure.push(stack);
    } else {
      application.push(stack);
    }
  });
  return { application, infrastructure };
}
async function open(page: Page, url: string) {
  await page.addInitScript('globalThis.__name=(value)=>value;localStorage.clear()');
  await page.goto(url);
  await page.waitForFunction(() => !!(window as any).kapEditor?.mechanismTimeline, undefined, {});
}
async function save(name: string, data: unknown, errors: ReturnType<typeof monitor>) {
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, name + '.json'), JSON.stringify({ data, ...errors }, null, 2));
  assert.deepEqual(errors.application, []);
}

test(
  'actual main MCP finite seek and timeline mode switching retain the same true board pose while hidden paused preview permits assembly clock',
  {},
  async () => {
    const server = await startBrowserTestServer('main-timeline', '/__main_timeline', html);
    let browser: Browser | undefined;
    let page: Page | undefined;
    try {
      browser = await chromium.launch({
        channel: 'msedge',
        headless: true,
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
      });
      page = await browser.newPage({ viewport: { width: 1550, height: 1000 } });
      page.setDefaultTimeout(8000);
      const errors = monitor(page, server.origin);
      await open(page, server.url);
      const initial = await page.evaluate(async () => {
        const e = (window as any).kapEditor;
        const result = await e.execute('kap_load_example', { preset: 'gear-rack' }, 'mcp');
        const p = e.engine.activeProject;
        await e.viewport.whenReady();
        return {
          projectId: p.id,
          revision: p.revision,
          mechanismId: p.mechanics.mechanisms[0].id,
          rackPartId: p.mechanics.g2.racks[0].partId,
          result,
          source: JSON.stringify(p),
          history: await e.execute('kap_history_get', { projectId: p.id }, 'mcp'),
        };
      });
      assert.equal(initial.result.partCount, 30);
      assert.equal(initial.result.assembly.status, 'passed');
      assert.equal(await page.evaluate(() => (window as any).kapEditor.mechanismTimeline.mode), 'assembly');
      const sought = await page.evaluate(async (data) => {
        const e = (window as any).kapEditor;
        const args = { projectId: data.projectId, expectedRevision: data.revision };
        await e.execute('kap_mechanism_playback_start', { ...args, mechanismId: data.mechanismId }, 'mcp');
        const startedMode = e.mechanismTimeline.mode;
        const seek = await e.execute(
          'kap_mechanism_playback_seek',
          { ...args, timeSec: -0.25 / (2 * Math.PI) },
          'mcp',
        );
        await e.viewport.whenReady();
        const record = e.viewport.assembly.parts.get(data.rackPartId);
        return {
          startedMode,
          seek,
          mode: e.mechanismTimeline.mode,
          preview: e.viewport.getMechanismPreview(),
          position: record.group.position.toArray(),
          quaternion: record.group.quaternion.toArray(),
          geometryId: record.mesh.geometry.uuid,
          stored: e.engine.activeProject.parts.find((part: any) => part.id === data.rackPartId).position,
        };
      }, initial);
      assert.equal(sought.startedMode, 'mechanism');
      assert.equal(sought.mode, 'mechanism');
      assert.equal(sought.seek.status, 'paused');
      assert.ok(sought.seek.timeSec < 0);
      assert.equal(sought.seek.inputAngleDeltaRad, -0.25);
      assert.equal(sought.seek.rack.displacementMm, -5);
      assert.ok(Math.abs(sought.position[0] - sought.stored[0] + 5) < 1e-10);
      assert.equal(await page.locator('.timeline-title').isVisible(), false);
      assert.equal(await page.locator('[data-mt=operation]').isVisible(), true);
      assert.equal(Number(await page.locator('[data-mt=time]').inputValue()), sought.seek.timeSec);
      await page.locator('[data-mt-mode=assembly]').click();
      await page.waitForFunction(() => (window as any).kapEditor.mechanismTimeline.mode === 'assembly');
      const assembly = await page.evaluate((data) => {
        const e = (window as any).kapEditor;
        const record = e.viewport.assembly.parts.get(data.rackPartId);
        return {
          preview: e.viewport.getMechanismPreview(),
          state: {
            status: e.mechanismPlayback.state.status,
            input: e.mechanismPlayback.state.inputAngleDeltaRad,
            time: e.mechanismPlayback.state.timeSec,
            hasSample: !!e.mechanismPlayback.state.sample,
          },
          position: record.group.position.toArray(),
          readoutRemoved: document.querySelector('#mechanism-readout') === null,
        };
      }, initial);
      assert.equal(assembly.preview, null);
      assert.equal(assembly.state.status, 'paused');
      assert.equal(assembly.state.input, -0.25);
      assert.equal(assembly.state.time, sought.seek.timeSec);
      assert.equal(assembly.state.hasSample, true);
      assert.deepEqual(assembly.position, sought.stored);
      assert.equal(assembly.readoutRemoved, true);
      assert.equal(await page.locator('.timeline-title').isVisible(), true);
      await page.locator('[data-mt-mode=mechanism]').click();
      const restored = await page.evaluate((data) => {
        const e = (window as any).kapEditor;
        const record = e.viewport.assembly.parts.get(data.rackPartId);
        return {
          preview: e.viewport.getMechanismPreview(),
          position: record.group.position.toArray(),
          quaternion: record.group.quaternion.toArray(),
          geometryId: record.mesh.geometry.uuid,
        };
      }, initial);
      assert.deepEqual(restored.position, sought.position);
      assert.deepEqual(restored.quaternion, sought.quaternion);
      assert.equal(restored.geometryId, sought.geometryId);
      assert.equal(restored.preview.inputAngleDeltaRad, -0.25);
      await page.locator('[data-mt-mode=assembly]').click();
      await page.locator('#play-button').click();
      await page.waitForFunction(
        () => {
          const e = (window as any).kapEditor;
          return e.state.playback.playing && e.state.playback.time > 0.03;
        },
        undefined,
        {},
      );
      const moving = await page.evaluate(() => {
        const e = (window as any).kapEditor;
        return {
          assemblyTime: e.state.playback.time,
          mode: e.mechanismTimeline.mode,
          preview: e.viewport.getMechanismPreview(),
          sample: !!e.mechanismPlayback.state.sample,
          input: e.mechanismPlayback.state.inputAngleDeltaRad,
          status: e.mechanismPlayback.state.status,
        };
      });
      assert.equal(moving.mode, 'assembly');
      assert.equal(moving.preview, null);
      assert.equal(
        moving.sample,
        true,
        'paused hidden sample must remain reusable while the actual assembly clock advances',
      );
      assert.equal(moving.status, 'paused');
      assert.equal(moving.input, -0.25);
      await page.locator('#play-button').click();
      await page.waitForFunction(() => (window as any).kapEditor.state.playback.playing === false);
      await page.locator('[data-mt-mode=mechanism]').click();
      const again = await page.evaluate((data) => {
        const e = (window as any).kapEditor;
        const record = e.viewport.assembly.parts.get(data.rackPartId);
        return { position: record.group.position.toArray(), preview: e.viewport.getMechanismPreview() };
      }, initial);
      assert.deepEqual(again.position, sought.position);
      assert.equal(again.preview.inputAngleDeltaRad, -0.25);
      // The old mechanics panel shares the same controller and opens the same
      // operation strip. No separate clock or copied manufacturing pose is used.
      await page.locator('[data-mt-mode=assembly]').click();
      await page.locator('[data-right=mechanics]').click();
      await page.locator('[data-mc-action=play]').click();
      await page.waitForFunction(() => {
        const e = (window as any).kapEditor;
        return e.mechanismTimeline.mode === 'mechanism' && e.mechanismPlayback.state.status === 'playing';
      });
      await page.evaluate(async () => {
        const e = (window as any).kapEditor;
        await e.execute('kap_mechanism_playback_pause', { projectId: e.state.activeProjectId }, 'mcp');
      });
      const final = await page.evaluate(async (data) => {
        const e = (window as any).kapEditor;
        return {
          source: JSON.stringify(e.engine.activeProject),
          history: await e.execute('kap_history_get', { projectId: data.projectId }, 'mcp'),
          mode: e.mechanismTimeline.mode,
        };
      }, initial);
      assert.equal(final.source, initial.source);
      assert.deepEqual(final.history, initial.history);
      assert.equal(final.mode, 'mechanism');
      await mkdir(directory, { recursive: true });
      await page.screenshot({ path: join(directory, 'actual-main-finite.png') });
      await save('actual-main-finite', { initial, sought, assembly, restored, moving, again, final }, errors);
    } catch (error) {
      await mkdir(directory, { recursive: true });
      if (page) {
        await page.screenshot({ path: join(directory, 'actual-main-failed.png') });
        const layout = await page.evaluate(() => {
          const selectors = ['#mechanism-timeline-dock', '[data-mt-mode=mechanism]', '.timeline-title'];
          return Object.fromEntries(
            selectors.map((selector) => {
              const element = document.querySelector<HTMLElement>(selector)!;
              const box = element.getBoundingClientRect();
              return [
                selector,
                {
                  flex: element.style.flex,
                  computedFlex: getComputedStyle(element).flex,
                  hidden: element.hidden,
                  box: { x: box.x, y: box.y, width: box.width, height: box.height },
                },
              ];
            }),
          );
        });
        await writeFile(
          join(directory, 'actual-main-failed.json'),
          JSON.stringify({ error: String(error), layout }, null, 2),
        );
      }
      throw error;
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);

test(
  'five actual MCP sample enums visibly use staged real handlers and their complete Part/stock/BOM/CUT inventories agree',
  {},
  async () => {
    const server = await startBrowserTestServer('main-g2-sample-enums', '/__main_g2_samples', html);
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({
        channel: 'msedge',
        headless: true,
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
      });
      for (const [kind, count] of [
        ['internal', 35],
        ['rack', 30],
        ['planetary', 71],
        ['fourbar', 56],
        ['cam', 38],
      ] as const) {
        const page = await browser.newPage({ viewport: { width: 1550, height: 1000 } });
        const errors = monitor(page, server.origin);
        await open(page, server.url);
        const result = await page.evaluate(
          async ({ kind, count }) => {
            const e = (window as any).kapEditor;
            const calls: any[] = [];
            const frames: any[] = [];
            const execute = e.engine.execute.bind(e.engine);
            e.engine.execute = async (name: string, args: any) => {
              const result = await execute(name, args);
              calls.push({
                name,
                ...(name === 'kap_edit_stage'
                  ? {
                      label: args.label,
                      commands: args.commands.map((command: any) => ({ name: command.name, as: command.as })),
                      createdPartIds: result.createdPartIds,
                      revision: result.revision,
                      idMap: result.idMap,
                    }
                  : {}),
              });
              if (name === 'kap_edit_stage') {
                const expectedRevision = result.revision;
                requestAnimationFrame(() => {
                  const p = e.engine.activeProject;
                  frames.push({
                    expectedRevision,
                    revision: p.revision,
                    parts: p.parts.length,
                    sceneParts: e.viewport.assembly.parts.size,
                  });
                });
              }
              return result;
            };
            const loaded = await e.execute('kap_load_example', { preset: 'gear-' + kind }, 'mcp');
            const p = e.engine.activeProject;
            await e.viewport.whenReady();
            const stages = calls.filter((call) => call.name === 'kap_edit_stage');
            const created = stages.flatMap((stage) => stage.createdPartIds);
            const projectNames = e.state.projects.map((project: any) => project.name);
            const packed = await e.execute(
              'kap_layout_pack',
              { projectId: p.id, expectedRevision: p.revision },
              'mcp',
            );
            const project = e.engine.activeProject;
            const modelPath = '/src/manufacturing/model.ts';
            const stockPath = '/src/manufacturing/stocks.ts';
            const projectPath = '/src/io/project.ts';
            const { sheetSVG, sheetDXF, productionPreflight } = await import(modelPath);
            const { getSheetStockId } = await import(stockPath);
            const { bom } = await import(projectPath);
            const layout = project.layout;
            const sheets = Array.from({ length: layout.sheetCount }, (_, sheet) => {
              const placements = layout.placements.filter((placement: any) => placement.sheet === sheet);
              const stockId = getSheetStockId(layout, sheet);
              const parts = placements.map((placement: any) =>
                project.parts.find((part: any) => part.id === placement.partId),
              );
              const svg = sheetSVG(project, layout, sheet);
              const dxf = sheetDXF(project, layout, sheet);
              return {
                sheet,
                stockId,
                ids: placements.map((placement: any) => placement.partId),
                allStockMatches: parts.every((part: any) => part.stockId === stockId),
                svgIds: [...svg.matchAll(/data-part-id="([^"]+)"/g)].map((match) => match[1]),
                dxfRings: (dxf.match(/LWPOLYLINE/g) || []).length,
                expectedRings: parts.reduce((sum: number, part: any) => sum + 1 + part.holes.length, 0),
              };
            });
            return {
              kind,
              count,
              loaded,
              stages,
              frames,
              created,
              projectNames,
              parts: project.parts.map((part: any) => ({
                id: part.id,
                code: part.code,
                stockId: part.stockId,
                thickness: part.thickness,
                vertices: part.outline.length,
                holes: part.holes.length,
              })),
              stocks: project.stocks,
              steps: project.steps.map((step: any) => ({ id: step.id, partIds: step.partIds })),
              importCalls: calls.filter((call) => call.name === 'kap_project_import_data'),
              layout: packed.layout,
              sheets,
              bom: bom(project),
              layoutErrors: productionPreflight(project, layout, false).filter(
                (diagnostic: any) => diagnostic.severity === 'error',
              ),
              catalogEnum: e.catalog.find((tool: any) => tool.name === 'kap_load_example').inputSchema
                .properties.preset.enum,
              mode: e.mechanismTimeline.mode,
            };
          },
          { kind, count },
        );
        assert.equal(result.parts.length, count);
        assert.equal(result.loaded.partCount, count);
        assert.equal(result.loaded.assembly.status, 'passed');
        assert.equal(result.stages.length, result.loaded.stageCount);
        assert.equal(result.importCalls.length, 0);
        assert.equal(new Set(result.created).size, count);
        assert.deepEqual(
          [...new Set(result.created)].sort(),
          result.parts.map((part: any) => part.id).sort(),
        );
        assert.equal(result.frames.length, result.stages.length);
        assert.ok(
          result.frames.every(
            (frame: any) => frame.revision === frame.expectedRevision && frame.parts === frame.sceneParts,
          ),
          'each actual stage must reach its own scene frame before the next revision',
        );
        assert.ok(result.stages.every((stage: any) => stage.commands.length <= 50));
        assert.ok(
          result.parts.every((part: any) => part.stockId && part.thickness === 3 && part.vertices >= 3),
        );
        const steps = result.steps.flatMap((step: any) => step.partIds);
        assert.equal(steps.length, count);
        assert.equal(new Set(steps).size, count);
        assert.equal(result.layout.placements.length, count);
        assert.deepEqual(result.layoutErrors, []);
        const cutIds = result.sheets.flatMap((sheet: any) => sheet.svgIds);
        assert.deepEqual([...cutIds].sort(), result.parts.map((part: any) => part.id).sort());
        assert.ok(
          result.sheets.every(
            (sheet: any) => sheet.allStockMatches && sheet.dxfRings === sheet.expectedRings,
          ),
        );
        for (const part of result.parts) {
          assert.ok(result.bom.includes('"' + part.code + '"'));
        }
        for (const preset of [
          'gear-slider',
          'gear-internal',
          'gear-rack',
          'gear-planetary',
          'gear-fourbar',
          'gear-cam',
        ]) {
          assert.ok(result.catalogEnum.includes(preset));
        }
        assert.equal(result.mode, 'assembly');
        await save(kind + '-actual-main-stages', result, errors);
        await page.close();
      }
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
