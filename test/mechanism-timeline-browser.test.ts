import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser, type Page } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startBrowserTestServer } from './render-browser-harness';

async function setup(page: Page, kind: string) {
  await page.addInitScript('globalThis.__name=(value)=>value');
  await page.evaluate('globalThis.__name=(value)=>value');
  await page.evaluate(async (kind) => {
    const enginePath = '/src/core/engine.ts';
    const demoPath = '/src/io/g2-demo.ts';
    const timelinePath = '/src/editor/mechanism-timeline.ts';
    const playbackPath = '/src/editor/mechanism-playback.ts';
    const runtimePath = '/src/mechanics/unified-runtime.ts';
    const { EditorEngine } = await import(enginePath);
    const { createG2MechanismDemo } = await import(demoPath);
    const { mountMechanismTimeline } = await import(timelinePath);
    const { createMechanismPlayback } = await import(playbackPath);
    const { prepareUnifiedMechanismRuntime } = await import(runtimePath);
    const engine = new EditorEngine();
    const demo = await createG2MechanismDemo(engine, kind);
    let project = engine.getProject(demo.projectId);
    if (kind === 'rack') {
      const { id, ...membership } = project.mechanics.mechanisms[0];
      await engine.execute('kap_mechanism_create', {
        projectId: project.id,
        ...membership,
        name: '同一实际板件的第二预览组',
      });
      project = engine.getProject(demo.projectId);
    }
    const original = JSON.stringify(engine.state);
    const frames = new Map<number, FrameRequestCallback>();
    const errors: string[] = [];
    const modes: string[] = [];
    const counters = { getProject: 0, prepare: 0, start: 0, present: 0, engineCommands: 0, seek: 0 };
    let frameId = 0;
    let timeline: any;
    let failNext = false;
    let preparationGate: Promise<void> | undefined;
    let releasePreparation: (() => void) | undefined;
    const execute = engine.execute.bind(engine);
    engine.execute = async (...args: any[]) => {
      counters.engineCommands++;
      return execute(...args);
    };
    const controller = createMechanismPlayback({
      getProject: () => project,
      blocked: () => false,
      present: () => counters.present++,
      changed: (state: any) => timeline?.update(state),
      onError: (error: any) => errors.push(error.message),
      prepare: async (...args: any[]) => {
        counters.prepare++;
        await preparationGate;
        if (failNext) {
          failNext = false;
          throw new Error('真实机构准备失败的可见反馈');
        }
        return prepareUnifiedMechanismRuntime(...args);
      },
      requestFrame: (callback: FrameRequestCallback) => {
        frames.set(++frameId, callback);
        return frameId;
      },
      cancelFrame: (id: number) => frames.delete(id),
    });
    const start = controller.start.bind(controller);
    controller.start = async (...args: any[]) => {
      counters.start++;
      return start(...args);
    };
    const seek = controller.seek.bind(controller);
    const seekTimes: number[] = [];
    controller.seek = (time: number) => {
      counters.seek++;
      seekTimes.push(time);
      seek(time);
    };
    timeline = mountMechanismTimeline(document.querySelector('#host'), {
      getProject: () => {
        counters.getProject++;
        return project;
      },
      getPlaybackController: () => controller,
      onModeChange: (mode: string, previous: string) => modes.push(previous + '→' + mode),
      onError: (error: any) => errors.push(error.message),
    });
    (window as any).timelineTest = {
      controller,
      timeline,
      frames,
      counters,
      seekTimes,
      errors,
      modes,
      engine,
      original,
      demo,
      tick(timestamp: number) {
        const entry = [...frames][0];
        if (!entry) {
          throw new Error('No actual playback frame');
        }
        frames.delete(entry[0]);
        entry[1](timestamp);
      },
      fail() {
        failNext = true;
      },
      holdPreparation() {
        preparationGate = new Promise<void>((resolve) => {
          releasePreparation = resolve;
        });
      },
      releasePreparation() {
        releasePreparation?.();
        preparationGate = undefined;
      },
      replaceProject() {
        project = { ...project, id: 'empty-project', revision: 0, parts: [], mechanics: undefined };
        controller.sync();
        timeline.refresh();
      },
      sameSource() {
        return JSON.stringify(engine.state) === original;
      },
    };
  }, kind);
}
const ready = (page: Page) =>
  page.waitForFunction(() => {
    const state = (window as any).timelineTest.controller.state;
    return state.status === 'playing' && state.sample !== null;
  });
function monitorErrors(page: Page, origin: string) {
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
async function errorEvidence(name: string, errors: ReturnType<typeof monitorErrors>) {
  const directory = join(process.cwd(), 'tmp', 'mechanism-timeline');
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, name + '-errors.json'),
    JSON.stringify(
      {
        application: errors.application,
        knownViteTransportInfrastructure: errors.infrastructure,
        scope:
          'Only exact known development @vite/client transport stacks are separated; no application or solver error is discarded.',
      },
      null,
      2,
    ),
  );
  assert.deepEqual(errors.application, []);
}

test(
  'real bounded rack timeline coalesces drag seeks, keeps negative endpoints, stops at limits and never writes Engine/history',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'mechanism-timeline',
      '/__timeline',
      '<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#1d1d1d"><div id="host" style="height:248px"></div></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage({ viewport: { width: 1100, height: 340 } });
      const pageErrors = monitorErrors(page, server.origin);
      await page.goto(server.url);
      await setup(page, 'rack');
      assert.equal(await page.locator('[data-mt=operation]').isVisible(), false);
      assert.equal(await page.locator('[data-mt=mechanism] option').count(), 2);
      await page.locator('[data-mt-mode=mechanism]').click();
      const toggle = page.locator('[data-mt-action=play]');
      assert.equal(await toggle.count(), 1);
      assert.equal(await page.locator('[data-mt-action=pause]').count(), 0);
      assert.equal(await toggle.getAttribute('aria-label'), '播放');
      assert.equal(await toggle.innerText(), '播放');
      assert.equal(await toggle.locator('svg.lucide-play').getAttribute('fill'), 'none');
      await page.evaluate(() => {
        (window as any).originalPlaybackButton = document.querySelector('[data-mt-action=play]');
      });
      await toggle.click();
      await ready(page);
      assert.equal(await toggle.isDisabled(), false);
      assert.equal(await toggle.getAttribute('aria-label'), '暂停');
      assert.equal(await toggle.innerText(), '暂停');
      assert.equal(await toggle.locator('svg.lucide-pause').count(), 1);
      assert.equal(
        await page.evaluate(
          () => (window as any).originalPlaybackButton === document.querySelector('[data-mt-action=play]'),
        ),
        true,
      );
      assert.match(await page.locator('[data-mt=cycle]').innerText(), /有限工作域/);
      await page.evaluate(() => {
        const w = (window as any).timelineTest;
        w.tick(0);
        w.tick(10);
      });
      const pausedAngle = await page.evaluate(
        () => (window as any).timelineTest.controller.state.inputAngleDeltaRad,
      );
      await toggle.click();
      assert.equal(await toggle.getAttribute('aria-label'), '播放');
      assert.equal(await page.evaluate(() => (window as any).timelineTest.controller.state.status), 'paused');
      await toggle.click();
      await ready(page);
      assert.equal(
        await page.evaluate(() => (window as any).timelineTest.controller.state.inputAngleDeltaRad),
        pausedAngle,
      );
      assert.equal(await page.evaluate(() => (window as any).timelineTest.counters.prepare), 1);
      const iconStyle = await toggle.locator('svg').evaluate((svg) => ({
        width: getComputedStyle(svg).width,
        height: getComputedStyle(svg).height,
        stroke: svg.getAttribute('stroke-width'),
        gap: getComputedStyle(svg.parentElement!).gap,
      }));
      assert.deepEqual(iconStyle, { width: '11px', height: '11px', stroke: '1.5', gap: '4px' });
      const bounds = await page.evaluate(() => {
        const range = (window as any).timelineTest.controller.state.timeRangeSec;
        return {
          range,
          min: document.querySelector<HTMLInputElement>('[data-mt=scrubber]')!.min,
          max: document.querySelector<HTMLInputElement>('[data-mt=scrubber]')!.max,
        };
      });
      assert.ok(bounds.range[0] < 0 && bounds.range[1] > 0);
      assert.equal(Number(bounds.min), bounds.range[0]);
      assert.equal(Number(bounds.max), bounds.range[1]);
      const drag = await page.evaluate(async () => {
        const w = (window as any).timelineTest;
        const input = document.querySelector<HTMLInputElement>('[data-mt=scrubber]')!;
        const range = w.controller.state.timeRangeSec;
        const prior = w.counters.seek;
        const values: number[] = [];
        for (let index = 0; index < 100; index++) {
          input.value = String(range[0] + ((range[1] - range[0]) * index) / 99);
          input.dispatchEvent(new Event('input', { bubbles: true }));
          values.push(Number(input.value));
        }
        input.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        const track = document.querySelector('.mt-scrub-track')!.getBoundingClientRect();
        const slider = input.getBoundingClientRect();
        const head = document.querySelector('[data-mt=playhead]')!.getBoundingClientRect();
        return {
          seeks: w.counters.seek - prior,
          values,
          seekTimes: w.seekTimes,
          errors: w.errors,
          state: w.controller.state,
          track: { left: track.left, right: track.right },
          slider: { left: slider.left, right: slider.right },
          head: head.left,
        };
      });
      assert.equal(drag.seeks, 1, '100 pointer samples must become one latest transient seek');
      assert.equal(drag.state.timeSec, bounds.range[1], JSON.stringify(drag));
      assert.equal(drag.state.status, 'paused');
      assert.ok(Math.abs(drag.head - drag.track.right) < 1);
      assert.ok(Math.abs(drag.slider.left + 7 - drag.track.left) < 1);
      assert.ok(Math.abs(drag.slider.right - 7 - drag.track.right) < 1);
      assert.match(await page.locator('[data-mt=limit]').innerText(), /行程限位/);
      assert.equal(await toggle.getAttribute('aria-label'), '播放');
      assert.equal(await toggle.isDisabled(), false);
      await toggle.click();
      await ready(page);
      await page.evaluate(() => {
        const w = (window as any).timelineTest;
        w.tick(0);
        w.tick(1000);
      });
      assert.equal(await page.evaluate(() => (window as any).timelineTest.controller.state.status), 'paused');
      assert.equal(await toggle.getAttribute('aria-label'), '播放');
      assert.equal(await toggle.isDisabled(), false);
      assert.equal(await page.evaluate(() => (window as any).timelineTest.frames.size), 0);
      await page.locator('[data-mt-action=reverse]').click();
      await page.locator('[data-mt-action=play]').click();
      await ready(page);
      await page.evaluate(() => {
        const w = (window as any).timelineTest;
        w.tick(2000);
        w.tick(3000);
      });
      assert.equal(
        await page.evaluate(() => (window as any).timelineTest.controller.state.timeSec),
        bounds.range[0],
      );
      assert.equal(await page.evaluate(() => (window as any).timelineTest.controller.state.status), 'paused');
      await page.locator('[data-mt-action=reset]').click();
      await page.waitForFunction(
        () => (window as any).timelineTest.controller.state.inputAngleDeltaRad === 0,
      );
      assert.equal(await page.evaluate(() => (window as any).timelineTest.controller.state.status), 'paused');
      assert.equal(await page.evaluate(() => (window as any).timelineTest.counters.prepare), 1);
      await page.locator('[data-mt=step]').fill('.03');
      await page.locator('[data-mt-action=forward]').click();
      assert.ok(
        Math.abs((await page.evaluate(() => (window as any).timelineTest.controller.state.timeSec)) - 0.03) <
          1e-10,
      );
      await page.locator('[data-mt=time]').fill(String(bounds.range[1] - 0.005));
      await page.locator('[data-mt=time]').dispatchEvent('change');
      await page.locator('[data-mt-action=forward]').click();
      assert.equal(
        await page.evaluate(() => (window as any).timelineTest.controller.state.timeSec),
        bounds.range[1],
      );
      const purity = await page.evaluate(() => {
        const w = (window as any).timelineTest;
        const host = document.querySelector('#host')!;
        const row = host.querySelector('[data-mt-readout^="rack:"]');
        const button = host.querySelector('[data-mt-action=play]');
        const svg = button!.querySelector('svg');
        const label = button!.querySelector('span');
        const reads = w.counters.getProject;
        Object.defineProperty(host, 'innerHTML', {
          set() {
            throw new Error('Frame update reconstructed timeline DOM');
          },
        });
        for (let index = 0; index < 200; index++) {
          w.timeline.update(w.controller.state);
        }
        return {
          getProject: w.counters.getProject - reads,
          sameRow: row === host.querySelector('[data-mt-readout^="rack:"]'),
          sameButton: button === host.querySelector('[data-mt-action=play]'),
          sameIcon: svg === button!.querySelector('svg'),
          sameLabel: label === button!.querySelector('span'),
          commands: w.counters.engineCommands,
          source: w.sameSource(),
        };
      });
      assert.deepEqual(purity, {
        getProject: 0,
        sameRow: true,
        sameButton: true,
        sameIcon: true,
        sameLabel: true,
        commands: 0,
        source: true,
      });
      const beforeMode = await page.evaluate(
        () => (window as any).timelineTest.controller.state.inputAngleDeltaRad,
      );
      await page.locator('[data-mt-mode=assembly]').click();
      assert.equal(
        await page.evaluate(() => (window as any).timelineTest.controller.state.inputAngleDeltaRad),
        beforeMode,
      );
      assert.equal(await page.locator('[data-mt=operation]').isVisible(), false);
      await page.locator('[data-mt-mode=mechanism]').click();
      assert.equal(
        await page.evaluate(() => (window as any).timelineTest.controller.state.inputAngleDeltaRad),
        beforeMode,
      );
      const next = await page.locator('[data-mt=mechanism] option').nth(1).getAttribute('value');
      const first = await page.locator('[data-mt=mechanism] option').first().getAttribute('value');
      await page.evaluate(async (id) => {
        const w = (window as any).timelineTest;
        await w.controller.start(id);
        w.controller.seek(0.02);
      }, next!);
      assert.equal(await page.locator('[data-mt=mechanism]').inputValue(), next);
      assert.equal(await page.locator('[data-mt=time]').inputValue(), '.02'.replace(/^\./, '0.'));
      assert.equal(await page.locator('[data-mt=scrubber]').isDisabled(), false);
      await page.locator('[data-mt=mechanism]').selectOption(first!);
      await page.waitForFunction(() => (window as any).timelineTest.controller.state.status === 'idle');
      assert.equal(
        await page.locator('[data-mt=mechanism]').inputValue(),
        first,
        'local clear must not let the old sample reclaim selection',
      );
      assert.equal(await page.locator('[data-mt=scrubber]').isDisabled(), true);
      assert.equal(await page.locator('[data-mt-action=play]').isDisabled(), false);
      await toggle.click();
      await ready(page);
      await toggle.click();
      await page.locator('[data-mt=rate]').selectOption('2');
      await page.waitForFunction(() => (window as any).timelineTest.controller.state.playbackRate === 2);
      assert.equal(await page.evaluate(() => (window as any).timelineTest.controller.state.status), 'paused');
      await toggle.click();
      await ready(page);
      assert.ok(
        Math.abs(
          (await page.evaluate(() => (window as any).timelineTest.controller.state.sample.shafts[0].rpm)) -
            120,
        ) < 1e-8,
      );
      const directory = join(process.cwd(), 'tmp', 'mechanism-timeline');
      await mkdir(directory, { recursive: true });
      await page.screenshot({ path: join(directory, 'finite-rack.png') });
      const cleanup = await page.evaluate(async () => {
        const w = (window as any).timelineTest;
        const input = document.querySelector<HTMLInputElement>('[data-mt=scrubber]')!;
        const seek = w.counters.seek;
        input.value = '0';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        w.timeline.dispose();
        input.dispatchEvent(new Event('change', { bubbles: true }));
        window.dispatchEvent(new PointerEvent('pointerup'));
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        return {
          extraSeek: w.counters.seek - seek,
          frames: w.frames.size,
          status: w.controller.state.status,
          children: document.querySelector('#host')!.childElementCount,
          marked: document.querySelector('#host')!.hasAttribute('data-mechanism-timeline'),
          errors: w.errors,
          source: w.sameSource(),
        };
      });
      assert.deepEqual(cleanup, {
        extraSeek: 0,
        frames: 0,
        status: 'paused',
        children: 0,
        marked: false,
        errors: [],
        source: true,
      });
      await errorEvidence('finite-rack', pageErrors);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);

test(
  'real full-pose and cam drive-cycle timelines show their true periods and preserve expanded angles across assembly mode',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'mechanism-timeline-periods',
      '/__timeline_periods',
      '<!doctype html><html><body style="margin:0;background:#1d1d1d"><div id="host" style="height:248px"></div></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      for (const [kind, cycle] of [
        ['internal', 'full-pose'],
        ['cam', 'drive'],
      ]) {
        const page = await browser.newPage({ viewport: { width: 1100, height: 330 } });
        const errors = monitorErrors(page, server.origin);
        await page.goto(server.url);
        await setup(page, kind);
        // Host/MCP start is already running before the mode callback. Opening the
        // operation strip must not silently pause it.
        await page.evaluate(async () => {
          const w = (window as any).timelineTest;
          await w.controller.start(w.demo.mechanismId);
          await w.timeline.setMode('mechanism');
        });
        assert.equal(
          await page.evaluate(() => (window as any).timelineTest.controller.state.status),
          'playing',
        );
        assert.equal(
          await page.evaluate(() => (window as any).timelineTest.controller.state.cycleKind),
          cycle,
        );
        assert.match(
          await page.locator('[data-mt=cycle]').innerText(),
          cycle === 'drive' ? /驱动周期.*滚轮累计姿态/ : /完整姿态循环/,
        );
        await page.locator('[data-mt=angle]').fill('1080');
        await page.locator('[data-mt=angle]').dispatchEvent('change');
        assert.ok(
          Math.abs(
            (await page.evaluate(() => (window as any).timelineTest.controller.state.inputAngleDeltaRad)) -
              6 * Math.PI,
          ) < 1e-8,
        );
        await page.locator('[data-mt-mode=assembly]').click();
        await page.locator('[data-mt-mode=mechanism]').click();
        assert.ok(
          Math.abs(
            (await page.evaluate(() => (window as any).timelineTest.controller.state.inputAngleDeltaRad)) -
              6 * Math.PI,
          ) < 1e-8,
        );
        if (kind === 'cam') {
          assert.match(await page.locator('[data-mt-readout^="cam:"]').innerText(), /升程.*位移.*mm\/s/);
        }
        await page.locator('[data-mt-action=reset]').click();
        await page.waitForFunction(
          () => (window as any).timelineTest.controller.state.inputAngleDeltaRad === 0,
        );
        assert.equal(await page.evaluate(() => (window as any).timelineTest.counters.prepare), 1);
        assert.equal(await page.evaluate(() => (window as any).timelineTest.sameSource()), true);
        await page.evaluate(() => {
          const w = (window as any).timelineTest;
          w.replaceProject();
        });
        assert.equal(await page.locator('[data-mt=mechanism]').isDisabled(), true);
        assert.equal(await page.locator('[data-mt-action=play]').isDisabled(), true);
        assert.equal(await page.locator('[data-mt=scrubber]').isDisabled(), true);
        assert.equal(await page.locator('[data-mt-readout]').count(), 0);
        assert.equal(await page.evaluate(() => (window as any).timelineTest.frames.size), 0);
        await page.evaluate(() => (window as any).timelineTest.timeline.dispose());
        await errorEvidence(kind + '-period', errors);
        await page.close();
      }
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);

test(
  'rapid toggle clicks prepare once and failed preparation restores the shared play button without a false clock',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'mechanism-timeline-failure',
      '/__timeline_failure',
      '<!doctype html><html><body><div id="host" style="height:248px"></div></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      const errors = monitorErrors(page, server.origin);
      await page.goto(server.url);
      await setup(page, 'cam');
      await page.evaluate(() => {
        const w = (window as any).timelineTest;
        w.fail();
        w.holdPreparation();
      });
      await page.locator('[data-mt-mode=mechanism]').click();
      const toggle = page.locator('[data-mt-action=play]');
      await toggle.evaluate((button) => {
        (button as HTMLButtonElement).click();
        (button as HTMLButtonElement).click();
      });
      await page.waitForFunction(() => (window as any).timelineTest.counters.prepare === 1);
      assert.equal(await toggle.isDisabled(), true);
      assert.equal(await toggle.getAttribute('aria-label'), '播放');
      assert.equal(await page.evaluate(() => (window as any).timelineTest.counters.start), 1);
      assert.match(await page.locator('[data-mt=status]').innerText(), /正在准备/);
      await page.evaluate(() => (window as any).timelineTest.releasePreparation());
      await page.waitForFunction(() => (window as any).timelineTest.errors.length === 1);
      assert.equal(await toggle.isDisabled(), false);
      assert.equal(await toggle.getAttribute('aria-label'), '播放');
      assert.equal(await toggle.locator('svg.lucide-play').count(), 1);
      assert.equal(await page.locator('[data-mt-action=pause]').count(), 0);
      assert.equal(await page.locator('[data-mt=scrubber]').isDisabled(), true);
      assert.equal(await page.evaluate(() => (window as any).timelineTest.controller.state.sample), null);
      assert.equal(await page.evaluate(() => (window as any).timelineTest.frames.size), 0);
      await toggle.click();
      await ready(page);
      assert.equal(await toggle.getAttribute('aria-label'), '暂停');
      assert.equal(await page.evaluate(() => (window as any).timelineTest.counters.prepare), 2);
      await toggle.click();
      assert.equal(await toggle.getAttribute('aria-label'), '播放');
      assert.equal(await page.evaluate(() => (window as any).timelineTest.sameSource()), true);
      await page.evaluate(() => (window as any).timelineTest.timeline.dispose());
      await errorEvidence('preparation-failure', errors);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
