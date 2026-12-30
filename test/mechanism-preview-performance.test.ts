import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

const requested = process.env.KAP_MECHANISM_PERFORMANCE_RUN;
/** An explicit acceptance probe. Ordinary CI does not silently spend ten minutes.
 * Wall-clock duration is measured, never replaced by synthetic input timestamps. */
test(
  '107 actual boards: ten real minutes of transient mechanism viewport FPS and heap/GPU evidence',
  { skip: requested !== '107' },
  async (t) => {
    const output = 'tmp/mechanism-preview-performance';
    await fs.mkdir(output, { recursive: true });
    const hardware = JSON.parse(
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          '$cpu=Get-CimInstance Win32_Processor; $cs=Get-CimInstance Win32_ComputerSystem; $gpu=Get-CimInstance Win32_VideoController; @{cpu=$cpu|Select-Object Name,NumberOfCores,NumberOfLogicalProcessors; memoryBytes=$cs.TotalPhysicalMemory; graphics=$gpu|Select-Object Name,DriverVersion,AdapterRAM} | ConvertTo-Json -Depth 5',
        ],
        { encoding: 'utf8' },
      ),
    );
    const machine = {
      hostname: os.hostname(),
      platform: os.platform(),
      release: os.release(),
      arch: os.arch(),
      totalMemoryBytes: os.totalmem(),
      hardware,
    };
    const server = await startBrowserTestServer(
      'mechanism-ten-minutes',
      '/mechanism-performance',
      '<!doctype html><html><body style="margin:0;background:#282828;color:#ddd"><div id="viewport" style="width:1100px;height:760px"></div><p id="readout"></p></body></html>',
    );
    let browser: Browser | undefined;
    const importedSources: Record<string, string> = {};
    const errors: string[] = [];
    const checkpoints: any[] = [];
    const evidence: any = {
      status: 'running',
      test: '107-real-board-transient-viewport',
      startedAt: new Date().toISOString(),
      requestedWallDurationMs: 600000,
      nominalTargetFps: 60,
      machine,
      checkpoints,
    };
    const save = async () =>
      fs.writeFile(
        `${output}/107-ten-minute.json`,
        JSON.stringify({ ...evidence, importedSources, errors }, null, 2),
      );
    try {
      browser = await chromium.launch({
        channel: 'msedge',
        headless: true,
        args: ['--enable-precise-memory-info'],
      });
      const page = await browser.newPage({ viewport: { width: 1100, height: 820 }, deviceScaleFactor: 1 });
      t.signal.addEventListener(
        'abort',
        () => {
          void browser?.close();
        },
        { once: true },
      );
      page.on('pageerror', (error) => {
        if (error.message !== 'WebSocket closed without opened.') {
          errors.push(error.message);
        }
      });
      page.on('response', (response) => {
        const url = response.url();
        if (/\.(ts|js|css)(\?|$)/.test(url)) {
          void response
            .text()
            .then((source) => {
              importedSources[new URL(url).pathname] = createHash('sha256').update(source).digest('hex');
            })
            .catch(() => {});
        }
      });
      await page.addInitScript('globalThis.__name=(value)=>value;');
      await page.goto(server.url);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Performance.enable');
      evidence.browserVersion = browser.version();
      const setup = await page.evaluate(async () => {
        const paths = {
          engine: '/src/core/engine.ts',
          demo: '/src/io/gear-demo.ts',
          runtime: '/src/mechanics/unified-runtime.ts',
          clock: '/src/editor/mechanism-playback.ts',
          viewport: '/src/render/viewport.ts',
          scene: '/src/render/scene.ts',
        };
        const { EditorEngine } = await import(paths.engine);
        const { createGearMechanismDemo } = await import(paths.demo);
        const { prepareUnifiedMechanismRuntime } = await import(paths.runtime);
        const { createMechanismPlayback } = await import(paths.clock);
        const { EditorViewport } = await import(paths.viewport);
        const { DEFAULT_VIEW } = await import(paths.scene);
        const engine = new EditorEngine();
        const demo = await createGearMechanismDemo(engine);
        const project = engine.getProject(demo.projectId);
        const source = JSON.stringify(project);
        const history = await engine.execute('kap_history_get', { projectId: project.id });
        const runtime = await prepareUnifiedMechanismRuntime(project, demo.mechanismId);
        const viewport = new EditorViewport(document.getElementById('viewport')!, {
          onSelect() {},
          onTransform() {
            throw new Error('Performance preview attempted a manufacturing transform');
          },
        });
        viewport.setProject(project);
        viewport.setViewState({ ...DEFAULT_VIEW, tool: 'select' });
        await viewport.whenReady();
        const gl = viewport.renderer.getContext();
        const extension = gl.getExtension('WEBGL_debug_renderer_info');
        const gpu = {
          vendor: extension ? gl.getParameter(extension.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
          renderer: extension
            ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL)
            : gl.getParameter(gl.RENDERER),
          version: gl.getParameter(gl.VERSION),
        };
        let drawCount = 0;
        let windowDraws = 0;
        let previousDraw = 0;
        let drawMilliseconds: number[] = [];
        let frameGaps: number[] = [];
        let start = 0;
        const render = viewport.renderer.render.bind(viewport.renderer);
        viewport.renderer.render = (...args: Parameters<typeof render>) => {
          const before = performance.now();
          render(...args);
          const after = performance.now();
          if (start) {
            drawCount++;
            windowDraws++;
            drawMilliseconds.push(after - before);
            if (previousDraw) {
              frameGaps.push(before - previousDraw);
            }
            previousDraw = before;
          }
        };
        const playback = createMechanismPlayback({
          getProject: () => project,
          blocked: () => false,
          prepare: async () => runtime,
          present: (sample: any) => {
            viewport.setMechanismSample(sample);
            document.getElementById('readout')!.textContent = sample
              ? sample.shafts.map((item: any) => `${item.rpm.toFixed(2)} rpm`).join(' / ')
              : 'paused';
          },
        });
        await playback.start(demo.mechanismId);
        await new Promise((resolve) => setTimeout(resolve, 3000));
        const sha = async (text: string) =>
          Array.from(
            new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
            (n) => n.toString(16).padStart(2, '0'),
          ).join('');
        const capture = () => {
          const now = performance.now();
          const memory = (performance as any).memory;
          const result = {
            elapsedMs: start ? now - start : 0,
            drawCount,
            windowDraws,
            geometryCount: viewport.renderer.info.memory.geometries,
            textureCount: viewport.renderer.info.memory.textures,
            drawCalls: viewport.renderer.info.render.calls,
            triangles: viewport.renderer.info.render.triangles,
            heap: memory
              ? {
                  usedJSHeapSize: memory.usedJSHeapSize,
                  totalJSHeapSize: memory.totalJSHeapSize,
                  jsHeapSizeLimit: memory.jsHeapSizeLimit,
                }
              : null,
            drawMilliseconds,
            frameGaps,
            revision: project.revision,
            partCount: project.parts.length,
            renderError: document.getElementById('viewport')!.dataset.renderError ?? null,
          };
          windowDraws = 0;
          drawMilliseconds = [];
          frameGaps = [];
          return result;
        };
        (window as any).__mechanismPerformance = {
          begin() {
            start = performance.now();
            drawCount = 0;
            windowDraws = 0;
            previousDraw = 0;
            drawMilliseconds = [];
            frameGaps = [];
            return capture();
          },
          capture,
          async finish() {
            playback.pause();
            const final = capture();
            const sourceUnchanged = JSON.stringify(project) === source;
            const engineUnchanged = JSON.stringify(engine.getProject(project.id)) === source;
            const historyUnchanged =
              JSON.stringify(await engine.execute('kap_history_get', { projectId: project.id })) ===
              JSON.stringify(history);
            playback.reset();
            viewport.dispose();
            return {
              final,
              sourceUnchanged,
              engineUnchanged,
              historyUnchanged,
              sourceSha: await sha(source),
            };
          },
          viewport,
          playback,
        };
        return {
          projectId: project.id,
          sourceRevision: project.revision,
          sourceProjectSha: await sha(source),
          mechanismId: demo.mechanismId,
          partCount: project.parts.length,
          gearCount: project.mechanics!.gears.length,
          shaftCount: project.mechanics!.shafts.length,
          gpu,
          viewport: {
            width: 1100,
            height: 760,
            pixelRatio: viewport.renderer.getPixelRatio(),
            shadows: viewport.renderer.shadowMap.enabled,
            labels: true,
            textures: 'printed',
          },
          model: runtime.kind ?? 'G1 ideal kinematics',
        };
      });
      Object.assign(evidence, setup);
      assert.equal(setup.partCount, 107);
      await cdp.send('HeapProfiler.collectGarbage');
      const first = await page.evaluate(() => (window as any).__mechanismPerformance.begin());
      checkpoints.push({
        at: new Date().toISOString(),
        ...first,
        cdpMetrics: (await cdp.send('Performance.getMetrics')).metrics,
      });
      evidence.loadedModuleGraphSha = createHash('sha256')
        .update(JSON.stringify(Object.entries(importedSources).sort()))
        .digest('hex');
      await save();
      console.log(
        'MECHANISM_PERF started ' +
          JSON.stringify({
            partCount: setup.partCount,
            gpu: setup.gpu,
            sourceSha: setup.sourceProjectSha,
            heap: first.heap,
          }),
      );
      const wallStart = performance.now();
      let nextCheckpoint = 30000;
      while (performance.now() - wallStart < 600000) {
        await new Promise((resolve) =>
          setTimeout(resolve, Math.min(15000, 600000 - (performance.now() - wallStart))),
        );
        const elapsed = performance.now() - wallStart;
        if (elapsed >= nextCheckpoint || elapsed >= 600000) {
          const sample = await page.evaluate(() => (window as any).__mechanismPerformance.capture());
          checkpoints.push({
            at: new Date().toISOString(),
            ...sample,
            cdpMetrics: (await cdp.send('Performance.getMetrics')).metrics,
          });
          nextCheckpoint += 30000;
          await save();
          console.log(
            'MECHANISM_PERF checkpoint ' +
              JSON.stringify({
                elapsedMs: sample.elapsedMs,
                drawCount: sample.drawCount,
                heap: sample.heap,
                gpu: { geometries: sample.geometryCount, textures: sample.textureCount },
              }),
          );
        }
      }
      await cdp.send('HeapProfiler.collectGarbage');
      const finished = await page.evaluate(() => (window as any).__mechanismPerformance.finish());
      evidence.finishedAt = new Date().toISOString();
      evidence.wallElapsedMs = performance.now() - wallStart;
      evidence.result = finished;
      const final = finished.final;
      const fps = (final.drawCount * 1000) / final.elapsedMs;
      const geometryStable = checkpoints.every((item) => item.geometryCount === first.geometryCount);
      const texturesStable = checkpoints.every((item) => item.textureCount === first.textureCount);
      evidence.summary = {
        observedFps: fps,
        targetMet: fps >= 60,
        geometryStable,
        texturesStable,
        heapAfterGcFirst: first.heap?.usedJSHeapSize ?? null,
        heapAfterGcLast: final.heap?.usedJSHeapSize ?? null,
        heapDeltaBytes: (final.heap?.usedJSHeapSize ?? 0) - (first.heap?.usedJSHeapSize ?? 0),
      };
      evidence.status = 'completed';
      await save();
      assert.ok(final.elapsedMs >= 600000, 'ten minutes must be actual wall time');
      assert.equal(finished.sourceUnchanged, true);
      assert.equal(finished.engineUnchanged, true);
      assert.equal(finished.historyUnchanged, true);
      assert.equal(finished.sourceSha, setup.sourceProjectSha);
      assert.equal(geometryStable, true);
      assert.equal(texturesStable, true);
      assert.deepEqual(errors, []);
      t.diagnostic(JSON.stringify(evidence.summary));
    } catch (error) {
      evidence.status = 'incomplete';
      evidence.failure = error instanceof Error ? error.message : String(error);
      await save();
      throw error;
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);

test(
  '60 actual board gears and shafts prepare a real 104-edge transmission graph; optional actual viewport throughput probe',
  { skip: !['60', '60-prepare'].includes(requested ?? '') },
  async (t) => {
    const output = 'tmp/mechanism-preview-performance';
    await fs.mkdir(output, { recursive: true });
    const server = await startBrowserTestServer(
      'sixty-real-board-gears',
      '/sixty-board-gears',
      '<!doctype html><html><body style="margin:0;background:#282828"><div id="viewport" style="width:1100px;height:760px"></div></body></html>',
    );
    let browser: Browser | undefined;
    const evidence: any = {
      status: 'running',
      startedAt: new Date().toISOString(),
      scope:
        'Real 783-board/60-shaft/104-mesh constrained kinematic rendering performance. Bench-supported actual frame; no loaded or production pass claim.',
      nominalTargetFps: 30,
      machine: {
        hostname: os.hostname(),
        cpus: os.cpus().map((cpu) => cpu.model),
        totalMemoryBytes: os.totalmem(),
        release: os.release(),
      },
    };
    const attemptFile = `${output}/60-real-gears-${Date.now()}-${requested}.json`;
    const moduleHashes: Record<string, string> = {};
    evidence.attemptFile = attemptFile;
    evidence.moduleHashes = moduleHashes;
    try {
      await fs.copyFile(`${output}/60-real-gears.json`, `${output}/60-prior-attempt-${Date.now()}.json`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
    const save = async () => {
      const text = JSON.stringify(evidence, null, 2);
      await fs.writeFile(attemptFile, text);
      await fs.writeFile(`${output}/60-real-gears.json`, text);
    };
    try {
      browser = await chromium.launch({
        channel: 'msedge',
        headless: true,
        args: ['--enable-precise-memory-info'],
      });
      evidence.browserVersion = browser.version();
      const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
      await page.addInitScript('globalThis.__name=(value)=>value;');
      await page.goto(server.url);
      page.on('console', (message) => {
        if (message.text().startsWith('SIXTY_SETUP')) {
          console.log(message.text());
        }
      });
      page.on('response', (response) => {
        if (/\.(ts|js)(\?|$)/.test(response.url())) {
          void response
            .text()
            .then((text) => {
              moduleHashes[new URL(response.url()).pathname] = createHash('sha256')
                .update(text)
                .digest('hex');
            })
            .catch(() => {});
        }
      });
      const setup = await page.evaluate(async () => {
        const paths = {
          fixture: '/test/fixtures/sixty-board-gears.ts',
          engine: '/src/core/engine.ts',
          runtime: '/src/mechanics/unified-runtime.ts',
          inspection: '/src/mechanics/inspection.ts',
        };
        let phase = 'imports';
        try {
          const { createSixtyBoardGearTrain } = await import(paths.fixture);
          const { EditorEngine } = await import(paths.engine);
          const { prepareUnifiedMechanismRuntime } = await import(paths.runtime);
          const { inspectMechanismConstruction } = await import(paths.inspection);
          phase = 'actual-fixture';
          console.log('SIXTY_SETUP ' + phase);
          const built = await createSixtyBoardGearTrain();
          const engine = new EditorEngine();
          phase = 'engine-import';
          console.log('SIXTY_SETUP ' + phase);
          await engine.execute('kap_project_import_data', { project: built.project });
          const project = engine.getProject(built.project.id);
          phase = 'construction';
          console.log('SIXTY_SETUP ' + phase);
          const construction = await inspectMechanismConstruction(project, built.mechanismId);
          if (construction.status !== 'passed') {
            return { status: 'incomplete', phase, construction };
          }
          phase = 'runtime-prepare';
          console.log('SIXTY_SETUP ' + phase);
          const runtime = await prepareUnifiedMechanismRuntime(project, built.mechanismId);
          phase = 'actual-sample';
          console.log('SIXTY_SETUP ' + phase);
          const sample = runtime.sampleAtInputAngle(0.7);
          const source = JSON.stringify(project);
          phase = 'source-sha';
          console.log('SIXTY_SETUP ' + phase);
          const sourceSha = Array.from(
            new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source))),
            (n) => n.toString(16).padStart(2, '0'),
          ).join('');
          (window as any).__sixtyBoardPerformance = {
            project,
            runtime,
            source,
            mechanismId: built.mechanismId,
          };
          return {
            status: 'ready',
            construction,
            sourceSha,
            partCount: project.parts.length,
            gearCount: project.mechanics.gears.length,
            shaftCount: project.mechanics.shafts.length,
            meshCount: project.mechanics.meshes.length,
            poseCount: sample.poses.size,
            rpm: sample.shafts.map((shaft: any) => shaft.rpm),
          };
        } catch (error) {
          return {
            status: 'runtime-error',
            phase,
            error: {
              message: error instanceof Error ? error.message : String(error),
              stack: error instanceof Error ? error.stack : undefined,
            },
          };
        }
      });
      Object.assign(evidence, setup);
      await save();
      assert.equal(
        setup.status,
        'ready',
        JSON.stringify({
          phase: setup.phase,
          error: setup.error,
          status: setup.construction?.status,
          diagnostics: setup.construction?.diagnostics.slice(0, 6),
        }),
      );
      assert.equal(setup.partCount, 783);
      assert.equal(setup.gearCount, 60);
      assert.equal(setup.shaftCount, 60);
      assert.equal(setup.meshCount, 104);
      assert.equal(setup.poseCount, 783);
      assert.ok(setup.rpm!.every((rpm: number) => Math.abs(Math.abs(rpm) - 60) < 1e-9));
      console.log(
        'SIXTY_GEAR_PERF prepared ' +
          JSON.stringify({
            parts: setup.partCount,
            gears: setup.gearCount,
            axes: setup.shaftCount,
            meshes: setup.meshCount,
            sourceSha: setup.sourceSha,
          }),
      );
      if (requested === '60-prepare') {
        evidence.status = 'construction-and-runtime-verified';
        evidence.performanceMeasured = false;
        await page.evaluate(() => (window as any).__sixtyBoardPerformance.runtime.dispose());
        await save();
        return;
      }
      const result = await page.evaluate(async () => {
        const paths = {
          viewport: '/src/render/viewport.ts',
          scene: '/src/render/scene.ts',
          clock: '/src/editor/mechanism-playback.ts',
        };
        const { EditorViewport } = await import(paths.viewport);
        const { DEFAULT_VIEW } = await import(paths.scene);
        const { createMechanismPlayback } = await import(paths.clock);
        const fixture = (window as any).__sixtyBoardPerformance;
        const viewport = new EditorViewport(document.getElementById('viewport')!, {
          onSelect() {},
          onTransform() {
            throw new Error('performance probe tried to mutate manufactured Parts');
          },
        });
        viewport.setProject(fixture.project);
        viewport.setViewState({ ...DEFAULT_VIEW, tool: 'select' });
        await viewport.whenReady();
        const gl = viewport.renderer.getContext();
        const extension = gl.getExtension('WEBGL_debug_renderer_info');
        const gpu = {
          vendor: extension ? gl.getParameter(extension.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
          renderer: extension
            ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL)
            : gl.getParameter(gl.RENDERER),
        };
        let frames = 0;
        let start = 0;
        let previous = 0;
        const gaps: number[] = [];
        const renderMs: number[] = [];
        const original = viewport.renderer.render.bind(viewport.renderer);
        viewport.renderer.render = (...args: any[]) => {
          const before = performance.now();
          original(...args);
          if (start) {
            frames++;
            renderMs.push(performance.now() - before);
            if (previous) {
              gaps.push(before - previous);
            }
            previous = before;
          }
        };
        const playback = createMechanismPlayback({
          getProject: () => fixture.project,
          blocked: () => false,
          prepare: async () => fixture.runtime,
          present: (sample: any) => viewport.setMechanismSample(sample),
        });
        await playback.start(fixture.mechanismId);
        await new Promise((resolve) => setTimeout(resolve, 3000));
        start = performance.now();
        const first = {
          memory: { ...viewport.renderer.info.memory },
          heap: (performance as any).memory?.usedJSHeapSize,
        };
        await new Promise((resolve) => setTimeout(resolve, 60000));
        playback.pause();
        const elapsedMs = performance.now() - start;
        const last = {
          memory: { ...viewport.renderer.info.memory },
          heap: (performance as any).memory?.usedJSHeapSize,
        };
        const unchanged = JSON.stringify(fixture.project) === fixture.source;
        playback.reset();
        viewport.dispose();
        return {
          gpu,
          elapsedMs,
          frames,
          fps: (frames * 1000) / elapsedMs,
          gaps,
          renderMs,
          first,
          last,
          sourceUnchanged: unchanged,
          viewport: { width: 1100, height: 760, shadows: true, labels: true, textures: 'printed' },
        };
      });
      evidence.result = result;
      evidence.status = 'completed';
      evidence.performanceMeasured = true;
      evidence.targetMet = result.fps >= 30;
      await save();
      assert.ok(result.elapsedMs >= 60000);
      assert.equal(result.sourceUnchanged, true);
      assert.deepEqual(result.first.memory, result.last.memory);
      t.diagnostic(
        JSON.stringify({
          frames: result.frames,
          fps: result.fps,
          targetMet: evidence.targetMet,
          gpu: result.gpu,
          memory: result.last.memory,
        }),
      );
    } catch (error) {
      evidence.status = 'incomplete';
      evidence.reason = error instanceof Error ? error.message : String(error);
      await save();
      throw error;
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
