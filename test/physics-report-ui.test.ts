import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test('an unfinished physics check shows no fabricated zero motion or empty records; completed reports keep results', async () => {
  const server = await startBrowserTestServer(
    'physics-report-ui',
    '/__physics_report_ui',
    '<!doctype html><html><body><main></main></body></html>',
  );
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage();
  try {
    await page.addInitScript('globalThis.__name = (value) => value;');
    await page.goto(server.url);
    const states = await page.evaluate(async () => {
      const panelPath = '/src/editor/physics-panel.ts';
      const defaultsPath = '/src/core/defaults.ts';
      const typesPath = '/src/physics/types.ts';
      const checkPath = '/src/physics/check.ts';
      const { physicsReportHTML } = await import(panelPath);
      const { createProject } = await import(defaultsPath);
      const { makePhysicsInput, physicsError } = await import(typesPath);
      const { checkPhysics } = await import(checkPath);
      const project = createProject('错误态展示');
      project.parts = [
        {
          id: 'test-part',
          code: 'P01',
          name: '平板',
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
          materialId: project.materials[0].id,
          notes: '',
        },
      ];
      const read = (report: any) => {
        document.querySelector('main')!.innerHTML = physicsReportHTML(report);
        return {
          text: document.querySelector('main')!.textContent,
          title: document.querySelector('.physics-result-title')!.textContent,
          summary: document.querySelector('.physics-summary')?.textContent,
          details: Array.from(document.querySelectorAll('summary'), (el) => el.textContent),
          rows: document.querySelectorAll('.physics-table tbody tr').length,
          focus: document.querySelectorAll('[data-action="physics-focus"]').length,
          passed: !!document.querySelector('.physics-result-title.passed'),
          passNote: !!document.querySelector('.physics-pass-note'),
          alert: document.querySelector('[role="alert"]')?.textContent,
          verdicts: Array.from(
            document.querySelectorAll('.physics-table tbody tr'),
            (row) => row.children[5]?.textContent,
          ),
          unsafeMarkup: !!document.querySelector('script,img'),
        };
      };
      const error = read(
        physicsError(
          makePhysicsInput(project),
          new Error('attempted to take ownership of Rust value while it was borrowed'),
        ),
      );
      const complete = await checkPhysics(project, { settings: { durationSec: 0.5 } });
      const passed = read(complete);
      project.parts[0].position[1] = 30;
      const failed = read(await checkPhysics(project, { settings: { durationSec: 0.5 } }));
      // Even a stale result object with leftover movements must not present a partial run as completed.
      const interrupted = read({
        ...complete,
        status: 'error',
        error: { code: 'PHYSICS_CANCELLED', message: '已取消' },
      });
      const unreliable = read({
        ...complete,
        status: 'error',
        passed: false,
        error: { code: 'PHYSICS_CONTACT_QUALITY_ERROR', message: '末态发生数值穿模' },
        contactQuality: { ...complete.contactQuality, status: 'error' },
        glueAssumptions: {
          jointCount: 4,
          glueOnlyParts: [
            { partId: 'c03', code: 'C03', name: '左封片' },
            { partId: 'c04', code: 'C04', name: '<img src=x onerror=alert(1)>' },
          ],
        },
      });
      return { error, passed, failed, interrupted, unreliable };
    });
    for (const state of [states.error, states.interrupted]) {
      assert.match(state.title || '', /物理模拟未完成.*待检查 1 片.*计划模拟/);
      assert.match(state.alert || '', /尚无完整位移结果.*不能视为通过.*禁止导出生产包/);
      assert.equal(state.summary, undefined);
      assert.deepEqual(state.details, ['模拟条件与计算范围']);
      assert.equal(state.rows, 0);
      assert.equal(state.focus, 0);
      assert.equal(state.passed, false);
      assert.equal(state.passNote, false);
      assert.doesNotMatch(state.text || '', /0\.00 mm|查看全部 0 片|有效胶接 0 处/);
    }
    assert.match(states.error.text || '', /attempted to take ownership of Rust value while it was borrowed/);
    assert.equal(states.passed.passed, true);
    assert.equal(states.passed.passNote, true);
    assert.match(states.passed.summary || '', /最大位移.*最大下落.*最大转动/);
    assert.ok(states.passed.details.includes('查看全部 1 片的位移记录'));
    assert.equal(states.passed.rows, 1);
    assert.match(states.failed.title || '', /物理模拟不通过/);
    assert.equal(states.failed.passed, false);
    assert.match(states.failed.summary || '', /最大位移/);
    assert.ok(states.failed.focus > 0);
    assert.match(states.unreliable.title || '', /物理结果不可靠.*1 片/);
    assert.match(
      states.unreliable.alert || '',
      /仅供排查计算问题.*不能据此判断实物松脱或结构稳定.*禁止导出生产包/,
    );
    assert.match(states.unreliable.summary || '', /仅供诊断的数值结果/);
    assert.equal(states.unreliable.passed, false);
    assert.equal(states.unreliable.passNote, false);
    assert.ok(states.unreliable.details.includes('查看全部 1 片的位移记录（仅供诊断）'));
    assert.equal(states.unreliable.rows, 1);
    assert.equal(states.unreliable.focus, 1);
    assert.deepEqual(states.unreliable.verdicts, ['数值不可靠，暂不判定']);
    assert.match(states.unreliable.text || '', /4 处按已涂胶并固化计算.*C03 左封片.*C04/);
    assert.match(states.unreliable.text || '', /如果实物没有涂胶.*没有插槽的片件不会自动获得固定/);
    assert.match(
      states.unreliable.text || '',
      /末态接触复核：结果不可靠.*内部步长 2\.08 ms.*不是刀线或插接加工公差/,
    );
    assert.equal(states.unreliable.unsafeMarkup, false);
  } finally {
    await browser.close();
    await server.close();
  }
});
