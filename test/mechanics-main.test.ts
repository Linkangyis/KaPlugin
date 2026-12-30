import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';
import { mkdir } from 'node:fs/promises';
import { EditorEngine } from '../src/core/engine';
import { createEmptyMechanics } from '../src/mechanics/model';

test('主应用可分阶段建立107真实板件样件、运行/暂停/复位且无制造坐标、历史或空闲渲染增长', {}, async () => {
  const server = await startBrowserTestServer(
    'mechanics-main',
    '/__mechanics_main',
    '<!doctype html><html><head><meta charset="UTF-8"></head><body><div id="app"></div><script type="module" src="/src/main.ts"></script></body></html>',
  );
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({
      channel: 'msedge',
      headless: true,
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(server.url);
    await page.waitForFunction(() => !!(window as any).kapEditor?.state.projects.length, undefined, {});
    await page.locator('[data-kap-menu=file]').click();
    await page.locator('[data-submenu="样例"]').click();
    await page.locator('[data-action=gear-demo]').click();
    await page.waitForFunction(
      () => {
        const e = (window as any).kapEditor;
        return (
          e.engine.activeProject?.parts.length === 107 && !!document.querySelector('[data-mc-action=play]')
        );
      },
      undefined,
      {},
    );
    const initial = await page.evaluate(() => {
      const e = (window as any).kapEditor;
      return {
        project: JSON.stringify(e.engine.activeProject),
        revision: e.engine.activeProject.revision,
        geometries: e.viewport.renderer.info.memory.geometries,
      };
    });
    await page.locator('[data-mc-action=play]').click();
    await page.waitForFunction(
      () => (window as any).kapEditor.mechanismPlayback.state.timeSec > 0.5,
      undefined,
      {},
    );
    const running = await page.evaluate(() => {
      const e = (window as any).kapEditor;
      const s = e.mechanismPlayback.state;
      return {
        project: JSON.stringify(e.engine.activeProject),
        revision: e.engine.activeProject.revision,
        geometries: e.viewport.renderer.info.memory.geometries,
        status: s.status,
        period: s.periodSec,
        shaftRpms: s.sample.shafts.map((x: any) => x.rpm),
        sliderZ: s.sample.sliderCranks[0].sliderPinWorldMm[2],
        hasTransform: !!e.viewport.transform.object,
      };
    });
    assert.equal(running.project, initial.project);
    assert.equal(running.revision, initial.revision);
    assert.equal(running.geometries, initial.geometries);
    assert.equal(running.status, 'playing');
    assert.equal(running.period, 6);
    running.shaftRpms.forEach((rpm: number, i: number) => assert.ok(Math.abs(rpm - [60, -30, 10][i]) < 1e-9));
    assert.equal(running.sliderZ, 48);
    assert.equal(running.hasTransform, false);
    await mkdir('tmp/mechanics-ui', { recursive: true });
    await page.screenshot({ path: 'tmp/mechanics-ui/gear-demo-running.png' });
    await page.locator('[data-mc-action=pause]').click();
    await page.waitForTimeout(250);
    const frames = await page.evaluate(() => (window as any).kapEditor.viewport.renderer.info.render.frame);
    await page.waitForTimeout(350);
    assert.equal(
      await page.evaluate(() => (window as any).kapEditor.viewport.renderer.info.render.frame),
      frames,
      'paused UI must not run an idle rendering loop',
    );
    await page.locator('[data-action=mechanism-reset]').click();
    assert.equal(await page.locator('#mechanism-readout').count(), 0);
    assert.equal(
      await page.evaluate(() => JSON.stringify((window as any).kapEditor.engine.activeProject)),
      initial.project,
    );
    await page.locator('[data-kap-menu=production]').click();
    await page.locator('[data-submenu="检查"]').click();
    await page.locator('[data-action=mechanism-check]').click();
    await page.waitForSelector('.mechanics-report', {});
    assert.match(await page.locator('.mechanics-report h2').innerText(), /已通过/);
    assert.match(await page.locator('.mechanics-report').innerText(), /受载物理/);
    assert.equal(
      await page.evaluate(() => JSON.stringify((window as any).kapEditor.engine.activeProject)),
      initial.project,
    );
    await page.locator('#output-close').click();
    const protocol = await page.evaluate(async () => {
      const e = (window as any).kapEditor;
      const p = e.engine.activeProject;
      const id = p.mechanics.mechanisms[0].id;
      const base = { projectId: p.id, expectedRevision: p.revision };
      await e.execute(
        'kap_mechanism_playback_start',
        { ...base, mechanismId: id, direction: 'reverse', playbackRate: 2 },
        'mcp',
      );
      await e.execute('kap_mechanism_playback_pause', base, 'mcp');
      const zero = e.mechanismPlayback.state.sample.shafts.map((s: any) => s.rpm);
      const seek = await e.execute(
        'kap_mechanism_playback_seek',
        { ...base, inputAngleDeltaRad: Math.PI },
        'mcp',
      );
      const step = await e.execute('kap_mechanism_playback_step', { ...base, deltaAngleRad: -0.2 }, 'mcp');
      await e.execute('kap_mechanism_playback_reverse', base, 'mcp');
      const status = await e.execute(
        'kap_mechanism_playback_status',
        { ...base, partIds: [p.parts[0].id] },
        'mcp',
      );
      await e.execute('kap_mechanism_playback_reset', base, 'mcp');
      return { zero, seek, step, status, project: JSON.stringify(e.engine.activeProject) };
    });
    assert.ok(protocol.zero.every((rpm: number) => rpm === 0));
    assert.equal(protocol.seek.inputAngleDeltaRad, Math.PI);
    assert.ok(Math.abs(protocol.step.inputAngleDeltaRad - (Math.PI - 0.2)) < 1e-12);
    assert.equal(protocol.status.direction, 1);
    assert.equal(protocol.status.partPoses.length, 1);
    assert.equal(protocol.project, initial.project);
    await page.locator('[data-kap-menu=production]').click();
    await page.locator('[data-submenu="检查"]').click();
    await page.locator('[data-action=mechanism-cycle-check]').click();
    await page.waitForSelector('.mechanics-report', {});
    assert.match(await page.locator('.mechanics-report h2').innerText(), /完整周期 已通过/);
    assert.match(await page.locator('.mechanics-report').innerText(), /5481/);
    await page.locator('#output-close').click();
    await page.locator('[data-mc-action=new-gear]').click();
    await page.waitForSelector('.mechanics-dialog[open]');
    await page.locator('[data-right=part]').click();
    assert.equal(
      await page.locator('.mechanics-dialog[open]').count(),
      1,
      'tab changes must not discard a pending parameter dialog',
    );
    assert.equal(await page.locator('[data-right=mechanics]').getAttribute('class'), 'active');
    await page.locator('.mechanics-dialog [data-close]').click();
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await server.close();
  }
});

test('不能读取的未来机构恢复数据不被空白工程或后续编辑覆盖', {}, async () => {
  const engine = new EditorEngine();
  const created = await engine.execute('kap_project_create', { name: '需保留的未来工程' });
  const snapshot = engine.state;
  snapshot.projects[0].mechanics = { ...createEmptyMechanics(), schemaVersion: 99 as any };
  const original = JSON.stringify(snapshot);
  const server = await startBrowserTestServer(
    'mechanics-recovery',
    '/__mechanics_recovery',
    '<!doctype html><html><head><meta charset="UTF-8"></head><body><div id="app"></div><script type="module" src="/src/main.ts"></script></body></html>',
  );
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({
      channel: 'msedge',
      headless: true,
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    await page.addInitScript((value) => localStorage.setItem('kap-editor-workspace-v1', value), original);
    await page.goto(server.url);
    await page.waitForFunction(() => !!(window as any).kapEditor?.state.projects.length, undefined, {});
    assert.notEqual(await page.evaluate(() => (window as any).kapEditor.state.activeProjectId), created.id);
    assert.match(await page.locator('#dirty-status').innerText(), /恢复暂停/);
    await page.evaluate(async () => {
      const e = (window as any).kapEditor;
      await e.execute('kap_part_create', {
        projectId: e.state.activeProjectId,
        name: '仍可编辑',
        shape: 'rectangle',
        width: 20,
        height: 20,
      });
    });
    await page.waitForTimeout(1100);
    assert.equal(await page.evaluate(() => localStorage.getItem('kap-editor-workspace-v1')), original);
  } finally {
    await browser?.close();
    await server.close();
  }
});
