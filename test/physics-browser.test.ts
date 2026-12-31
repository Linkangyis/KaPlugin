import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';
test('worker physics is used by preflight and blocks unstable production exports with module detail', async () => {
  const server = await startBrowserTestServer(
    'physics',
    '/physics-test',
    '<!doctype html><html><body>Physics worker test</body></html>',
  );
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto(server.url);
    await page.addScriptTag({ url: server.origin + '/node_modules/jszip/dist/jszip.min.js' });
    const result = await page.evaluate(async () => {
      const enginePath = '/src/core/engine.ts';
      const toolsPath = '/src/manufacturing/tools.ts';
      const exportPath = '/src/manufacturing/export-production.ts';
      const { EditorEngine } = await import(enginePath);
      const { manufacturingExecute } = await import(toolsPath);
      const { exportProduction } = await import(exportPath);
      const engine = new EditorEngine();
      const projectId = (await engine.execute('kap_project_create', { name: '物理端到端' })).id;
      const moduleId = (await engine.execute('kap_module_create', { projectId, name: '悬空屋顶' })).id;
      const partId = (
        await engine.execute('kap_part_create', {
          projectId,
          name: '没有支撑的屋面',
          code: 'ROOF-01',
          shape: 'rectangle',
          width: 70,
          height: 55,
          position: [0, 100, 0],
          rotation: [-90, 0, 0],
          moduleId,
          visible: false,
          locked: true,
        })
      ).id;
      await manufacturingExecute(
        engine,
        'kap_physics_settings_set',
        { projectId, changes: { durationSec: 1 } },
        () => {},
      );
      await manufacturingExecute(engine, 'kap_layout_pack', { projectId }, () => {});
      const before = JSON.stringify(engine.getProject(projectId));
      const progress: string[] = [];
      const preflight = await manufacturingExecute(
        engine,
        'kap_production_preflight',
        { projectId },
        (text: string) => progress.push(text),
      );
      let blocked: any;
      try {
        await exportProduction(engine.getProject(projectId), { includeTutorial: false });
      } catch (e: any) {
        blocked = {
          code: e.code,
          hasPhysics: !!e.details?.physics,
          moved: e.details?.physics?.modules?.find((m: any) => m.moduleId === moduleId)?.movedPartIds,
        };
      }
      const unchanged = before === JSON.stringify(engine.getProject(projectId));
      await engine.execute('kap_part_update', { projectId, partId, changes: { locked: false } });
      await engine.execute('kap_part_transform', { projectId, partId, position: [0, 1, 0] });
      await manufacturingExecute(engine, 'kap_layout_pack', { projectId }, () => {});
      const stable = await manufacturingExecute(engine, 'kap_production_preflight', { projectId }, () => {});
      const exported = await exportProduction(engine.getProject(projectId), { includeTutorial: false });
      const JSZip = (window as any).JSZip;
      const zip = await JSZip.loadAsync(await exported.blob.arrayBuffer());
      const saved = JSON.parse(await zip.file('physics-report.json')!.async('string'));
      return {
        partId,
        moduleId,
        preflight,
        blocked,
        unchanged,
        progress,
        stable: stable.physics,
        reportSaved: saved.passed,
        physicsFile: !!zip.file('physics-report.json'),
      };
    });
    assert.equal(result.preflight.valid, false);
    assert.equal(result.preflight.physics.status, 'failed');
    assert.equal(result.preflight.physics.checkedHiddenParts, 1);
    assert.equal(result.preflight.physics.checkedLockedParts, 1);
    assert.ok(result.preflight.physics.maxDropMm > 90);
    assert.deepEqual(
      result.preflight.physics.modules.find((m: any) => m.moduleId === result.moduleId).movedPartIds,
      [result.partId],
    );
    assert.equal(result.blocked.code, 'PHYSICS_FAILED');
    assert.ok(result.blocked.hasPhysics);
    assert.equal(result.unchanged, true);
    assert.ok(result.progress.some((p: string) => p.includes('重力模拟')));
    assert.equal(result.stable.passed, true);
    assert.equal(result.physicsFile, true);
    assert.equal(result.reportSaved, true);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await server.close();
  }
});

test('completed results are reused by structure; edits invalidate; immediate cancellation kills worker and never caches errors', async () => {
  const server = await startBrowserTestServer(
    'physics-cache',
    '/physics-cache',
    '<!doctype html><html><body></body></html>',
  );
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage();
  try {
    await page.goto(server.url);
    const result = await page.evaluate(async () => {
      const corePath = '/src/core/defaults.ts';
      const physicsPath = '/src/physics/check.ts';
      const { createProject } = await import(corePath);
      const { checkPhysics, clearPhysicsCache, subscribePhysicsActivity, cancelPhysicsChecks } = await import(
        physicsPath
      );
      const p = createProject('缓存检验');
      p.parts = [
        {
          id: 'p',
          code: 'P',
          name: '纸片',
          outline: [
            [-30, -20],
            [30, -20],
            [30, 20],
            [-30, 20],
          ],
          holes: [],
          thickness: 2,
          position: [0, 1, 0],
          rotation: [-90, 0, 0],
          visible: true,
          locked: false,
          moduleId: null,
          materialId: p.materials[0].id,
          notes: '',
        },
      ];
      p.physics = {
        durationSec: 1,
        displacementThresholdMm: 5,
        dropThresholdMm: 5,
        rotationThresholdDeg: 15,
        groundYmm: 0,
        friction: 0.6,
        densityKgM3: 700,
      };
      const fresh = await checkPhysics(p);
      fresh.parts[0].name = '外部修改';
      p.revision = 17;
      p.materials[0].color = '#ff00ff';
      const cached = await checkPhysics(p);
      p.parts[0].position[1] = 80;
      const moved = await checkPhysics(p);
      p.physics.displacementThresholdMm = 90;
      p.physics.dropThresholdMm = 90;
      const threshold = await checkPhysics(p);
      clearPhysicsCache();
      let triggered = false;
      const off = subscribePhysicsActivity((jobs: any[]) => {
        if (jobs.length && !triggered) {
          triggered = true;
          cancelPhysicsChecks(p.id);
        }
      });
      const cancelled = await checkPhysics(p);
      off();
      const retry = await checkPhysics(p);
      clearPhysicsCache();
      const controller = new AbortController();
      let phase = '';
      const activeCancel = await checkPhysics(p, {
        signal: controller.signal,
        onProgress: Object.assign((item: any) => {
          phase = item.phase;
          if (item.phase === 'building') {
            controller.abort();
          }
        }, {}),
      });
      const after = await checkPhysics(p);
      clearPhysicsCache();
      return {
        freshHit: fresh.cache.hit,
        cachedHit: cached.cache.hit,
        revision: cached.revision,
        name: cached.parts[0].name,
        movedHit: moved.cache.hit,
        movedPass: moved.passed,
        thresholdHit: threshold.cache.hit,
        trajectoryReused: threshold.cache.trajectoryReused,
        thresholdPass: threshold.passed,
        cancelled: cancelled.error?.code,
        retryHit: retry.cache.hit,
        activeCancelled: activeCancel.error?.code,
        afterHit: after.cache.hit,
        phase,
      };
    });
    assert.equal(result.freshHit, false);
    assert.equal(result.cachedHit, true);
    assert.equal(result.revision, 17);
    assert.equal(result.name, '纸片');
    assert.equal(result.movedHit, false);
    assert.equal(result.movedPass, false);
    assert.equal(result.thresholdHit, false);
    assert.equal(result.trajectoryReused, true);
    assert.equal(result.thresholdPass, true);
    assert.equal(result.cancelled, 'PHYSICS_CANCELLED');
    assert.equal(result.retryHit, false);
    assert.equal(result.activeCancelled, 'PHYSICS_CANCELLED');
    assert.equal(result.afterHit, false);
    assert.equal(result.phase, 'building');
  } finally {
    await browser.close();
    await server.close();
  }
});
