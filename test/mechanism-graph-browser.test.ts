import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser, type Page } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startBrowserTestServer } from './render-browser-harness';
const directory = join(process.cwd(), 'tmp', 'mechanism-graph');
function monitor(page: Page, origin: string) {
  const errors: string[] = [];
  const infrastructure: string[] = [];
  page.on('pageerror', (error) => {
    const stack = error.stack ?? error.message;
    if (error.message === 'WebSocket closed without opened.' && stack.includes(origin + '/@vite/client:')) {
      infrastructure.push(stack);
    } else {
      errors.push(stack);
    }
  });
  return { errors, infrastructure };
}
async function setup(page: Page, kind: string) {
  await page.evaluate(async (kind) => {
    const graphPath = '/src/editor/mechanism-graph-panel.ts';
    const runtimePath = '/src/mechanics/unified-runtime.ts';
    const { mountMechanismGraphPanel } = await import(graphPath);
    const { prepareIsolatedUnifiedMechanismRuntime } = await import(runtimePath);
    let project: any;
    if (kind === 'g1') {
      const enginePath = '/src/core/engine.ts';
      const demoPath = '/src/io/gear-demo.ts';
      const { EditorEngine } = await import(enginePath);
      const { createGearMechanismDemo } = await import(demoPath);
      const engine = new EditorEngine();
      const demo = await createGearMechanismDemo(engine);
      project = engine.getProject(demo.projectId);
    } else if (kind === 'composed-rack') {
      const path = '/test/fixtures/composed-project.ts';
      project = await (await import(path)).composedProject('rack');
    } else {
      const path = '/src/io/g2-demo.ts';
      project = await (await import(path)).getG2DesignPrototype(kind);
    }
    const before = JSON.stringify(project);
    const id = project.mechanics.mechanisms[0].id;
    const runtime = await prepareIsolatedUnifiedMechanismRuntime(project, id);
    const focus: any[] = [];
    const errors: string[] = [];
    const counters = { getProject: 0 };
    const graph = mountMechanismGraphPanel(document.querySelector('#host'), {
      getProject: () => {
        counters.getProject++;
        return project;
      },
      onFocus: (target: any) => focus.push(target),
      onError: (error: any) => errors.push(error.message),
    });
    const update = (angle: number, omega = 2 * Math.PI) => {
      const sample = runtime.sampleAtInputAngle(angle, omega, angle / (2 * Math.PI));
      const repeat = sample.fullPoseRepeatInputTurns ?? sample.driveCycleInputTurns;
      const cyclic = repeat != null;
      const range = sample.inputWorkingRangeRad ?? runtime.inputWorkingRangeRad ?? null;
      const period = cyclic ? Number(repeat) : range ? Math.abs(range[1] - range[0]) / (2 * Math.PI) : 0;
      const state = {
        projectId: project.id,
        revision: project.revision,
        mechanismId: id,
        status: omega === 0 ? 'paused' : 'playing',
        timeSec: sample.timeSec,
        periodSec: period,
        inputAngleDeltaRad: angle,
        direction: omega < 0 ? -1 : 1,
        playbackRate: 1,
        cyclic,
        timeRangeSec: cyclic
          ? [0, period]
          : range
            ? range.map((value: number) => value / (2 * Math.PI))
            : [0, 0],
        inputWorkingRangeRad: range,
        cycleKind: cyclic ? (sample.fullPoseRepeatInputTurns == null ? 'drive' : 'full-pose') : 'finite',
        sample,
      };
      graph.update(state);
      return state;
    };
    (window as any).graphTest = {
      project,
      runtime,
      graph,
      focus,
      errors,
      counters,
      before,
      update,
      sameSource() {
        return JSON.stringify(project) === before;
      },
    };
  }, kind);
}

test(
  'actual G1 multistage graph has live signed total ratios, real shaft/Part focus and stable DOM without per-frame source reads',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'mechanism-graph-g1',
      '/__graph_g1',
      '<!doctype html><html><body style="margin:0;background:#202426"><div id="host" style="width:1250px"></div></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
      const issues = monitor(page, server.origin);
      await page.addInitScript('globalThis.__name=(value)=>value');
      await page.goto(server.url);
      await setup(page, 'g1');
      const sampled = await page.evaluate(() => {
        const w = (window as any).graphTest;
        const state = w.update(0.8);
        const shaftId = w.project.mechanics.sliderCranks[0].crankShaftId;
        const input = w.project.mechanics.drives[0].shaftId;
        const omega = state.sample.shafts.find((shaft: any) => shaft.id === input).angularVelocityRadPerSec;
        const out = state.sample.shafts.find((shaft: any) => shaft.id === shaftId).angularVelocityRadPerSec;
        const node = document.querySelector<SVGGElement>(`[data-mg-node="shaft:${shaftId}"]`)!;
        return {
          shaftId,
          input,
          expected: out / omega,
          ratio: Number(node.dataset.ratio),
          text: node.textContent,
          parts: w.project.parts.length,
          treeParts: document.querySelectorAll('[data-mg-tree^="part:"]').length,
          rodBodyId: w.project.mechanics.sliderCranks[0].rodBodyId,
        };
      });
      assert.ok(Math.abs(sampled.ratio - sampled.expected) < 1e-10);
      assert.ok(Math.abs(sampled.ratio - 1 / 6) < 1e-10);
      assert.match(sampled.text!, /rpm.*正向/);
      assert.equal(sampled.treeParts, sampled.parts);
      await page.locator(`[data-mg-row="shaft:${sampled.shaftId}"] button`).click();
      let focus = await page.evaluate(() => (window as any).graphTest.focus.at(-1));
      assert.equal(focus.kind, 'shaft');
      assert.equal(focus.id, sampled.shaftId);
      assert.ok(focus.partIds.length > 0);
      assert.equal(
        await page.evaluate(
          (ids) =>
            ids.every((id: string) =>
              (window as any).graphTest.project.parts.some((part: any) => part.id === id),
            ),
          focus.partIds,
        ),
        true,
      );
      const leaf = page.locator('[data-mg-tree^="part:"] button').first();
      const partId = (await leaf.getAttribute('data-mg-focus'))!.slice(5);
      await leaf.click();
      focus = await page.evaluate(() => (window as any).graphTest.focus.at(-1));
      assert.deepEqual(focus.partIds, [partId]);
      assert.equal(focus.kind, 'part');
      const stable = await page.evaluate(() => {
        const w = (window as any).graphTest;
        const host = document.querySelector('#host')!;
        const node = host.querySelector('[data-mg-node]');
        const count = w.counters.getProject;
        Object.defineProperty(host, 'innerHTML', {
          set() {
            throw new Error('Runtime rebuilt graph DOM');
          },
        });
        for (let index = 0; index < 150; index++) {
          w.update(0.8 + index * 0.001);
        }
        w.update(0.8, 0);
        const rod = host.querySelector<SVGGElement>(
          `[data-mg-node="body:${w.project.mechanics.sliderCranks[0].rodBodyId}"]`,
        )!;
        w.update(1.1, 0);
        return {
          reads: w.counters.getProject - count,
          sameNode: node === host.querySelector('[data-mg-node]'),
          rodRatio: rod.dataset.ratio,
          rodText: rod.textContent,
          source: w.sameSource(),
        };
      });
      assert.equal(stable.reads, 0);
      assert.equal(stable.sameNode, true);
      assert.equal(stable.rodRatio, undefined);
      assert.match(stable.rodText!, /瞬时速比待运行/);
      assert.equal(stable.source, true);
      await page.evaluate(() => (window as any).graphTest.update(0.8, -2 * Math.PI));
      assert.equal(
        await page.locator(`[data-mg-node="shaft:${sampled.shaftId}"]`).getAttribute('data-direction'),
        'reverse',
      );
      await page.locator('[data-mg=search]').fill(sampled.shaftId);
      assert.equal(await page.locator(`[data-mg-row="shaft:${sampled.shaftId}"]`).isVisible(), true);
      await page.locator('[data-mg=search]').fill('');
      await page.locator('[data-mg=zoom]').focus();
      for (let step = 0; step < 3; step++) {
        await page.keyboard.press('ArrowLeft');
      }
      assert.equal(Number(await page.locator('[data-mg=zoom]').inputValue()), 0.7);
      await mkdir(directory, { recursive: true });
      await page.screenshot({ path: join(directory, 'g1-real-relationships.png') });
      const cleanup = await page.evaluate(() => {
        const w = (window as any).graphTest;
        const button = document.querySelector<HTMLElement>('[data-mg-row] button')!;
        const before = w.focus.length;
        w.graph.dispose();
        button.click();
        w.runtime.dispose();
        return {
          focus: w.focus.length - before,
          children: document.querySelector('#host')!.childElementCount,
          tagged: document.querySelector('#host')!.hasAttribute('data-mechanism-graph-panel'),
          errors: w.errors,
          source: w.sameSource(),
        };
      });
      assert.deepEqual(cleanup, { focus: 0, children: 0, tagged: false, errors: [], source: true });
      await writeFile(join(directory, 'g1-errors.json'), JSON.stringify(issues, null, 2));
      assert.deepEqual(issues.errors, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);

test(
  'all actual G2 and shared-shaft families expose the correct graph, nonlinear readouts and source-version invalidation',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'mechanism-graph-g2',
      '/__graph_g2',
      '<!doctype html><html><body style="margin:0;background:#202426"><div id="host" style="width:1250px"></div></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      for (const kind of ['internal', 'rack', 'planetary', 'fourbar', 'cam', 'composed-rack']) {
        const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
        const issues = monitor(page, server.origin);
        await page.addInitScript('globalThis.__name=(value)=>value');
        await page.goto(server.url);
        await setup(page, kind);
        const result = await page.evaluate((kind) => {
          const w = (window as any).graphTest;
          const state = w.update(0.1);
          const rows = [...document.querySelectorAll<HTMLElement>('[data-mg-row]')].map((row) => ({
            key: row.dataset.mgRow,
            text: row.textContent,
          }));
          const counts = {
            nodes: document.querySelectorAll('[data-mg-node]').length,
            edges: document.querySelectorAll('[data-mg-edge]').length,
            parts: document.querySelectorAll('[data-mg-tree^="part:"]').length,
          };
          return {
            kind,
            counts,
            partCount: w.project.parts.length,
            rows,
            boundary: document.querySelector<HTMLElement>('[data-mg=boundary]')!.hidden
              ? null
              : document.querySelector('[data-mg=boundary]')!.textContent,
            source: w.sameSource(),
            shaftRatio: [...document.querySelectorAll<SVGGElement>('[data-mg-node^="shaft:"]')].map(
              (node) => ({ key: node.dataset.mgNode, ratio: node.dataset.ratio }),
            ),
            sample: state.sample.rack ?? state.sample.camFollower ?? null,
          };
        }, kind);
        assert.equal(result.counts.parts, result.partCount);
        assert.equal(result.source, true);
        assert.ok(result.counts.nodes > 0 && result.counts.edges > 0);
        if (kind === 'rack' || kind === 'composed-rack') {
          assert.ok(
            result.rows.some((row) => row.key?.startsWith('rack:') && /位移.*mm\/s/.test(row.text ?? '')),
          );
        }
        if (kind === 'cam') {
          assert.ok(result.rows.some((row) => /凸轮从动|升程/.test(row.text ?? '')));
        }
        if (kind === 'planetary') {
          assert.ok(result.rows.some((row) => /行星关系/.test(row.text ?? '')));
        }
        if (kind === 'fourbar') {
          const stale = await page.evaluate(() => {
            const w = (window as any).graphTest;
            const id = w.project.mechanics.g2.fourBars[0].outputShaftId;
            w.update(0.2, 0);
            const node = document.querySelector<SVGGElement>(`[data-mg-node="shaft:${id}"]`)!;
            return { ratio: node.dataset.ratio, text: node.textContent };
          });
          assert.equal(stale.ratio, undefined);
          assert.match(stale.text!, /瞬时速比待运行/);
        }
        if (kind === 'composed-rack') {
          assert.match(result.boundary!, /共享轴.*-1\/2/);
        }
        await mkdir(directory, { recursive: true });
        await page.screenshot({ path: join(directory, kind + '-real-relationships.png') });
        const stale = await page.evaluate(() => {
          const w = (window as any).graphTest;
          w.project.revision++;
          w.graph.refresh();
          return {
            stale: document.querySelector('[data-mg=status]')!.textContent,
            ratios: document.querySelectorAll('[data-mg-node][data-ratio]').length,
          };
        });
        assert.equal(stale.ratios, 0);
        assert.match(stale.stale!, /源版本已变化/);
        await page.evaluate(() => {
          const w = (window as any).graphTest;
          w.graph.dispose();
          w.runtime.dispose();
        });
        await writeFile(join(directory, kind + '-errors.json'), JSON.stringify(issues, null, 2));
        assert.deepEqual(issues.errors, []);
        await page.close();
      }
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
