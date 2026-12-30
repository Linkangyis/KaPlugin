import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test('二维刀模画布滚轮按光标位置缩放并可用0键恢复', async () => {
  const server = await startBrowserTestServer(
    'flat-editor-zoom',
    '/__flat_zoom',
    '<!doctype html><html><body><main></main></body></html>',
  );
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
  try {
    await page.addInitScript('globalThis.__name = (value) => value;');
    await page.goto(server.url);
    const result = await page.evaluate(async () => {
      const flatPath = '/src/editor/flat-editor.ts';
      const { FlatEditor } = await import(flatPath);
      const host = document.querySelector('main')!;
      const execute = async () => ({});
      const editor = new FlatEditor(host, execute);
      const project: any = {
        id: 'zoom-project',
        revision: 1,
        settings: { snap: false, gridSize: 10 },
        parts: [],
        materials: [],
        assets: [],
        modules: [],
        joints: [],
        steps: [],
      };
      const part: any = {
        id: 'p1',
        code: 'P01',
        name: '测试片',
        outline: [
          [-50, -30],
          [50, -30],
          [50, 30],
          [-50, 30],
        ],
        holes: [],
        thickness: 2,
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        locked: false,
      };
      project.parts = [part];
      editor.setPart(part, project);
      const svg = host.querySelector('svg')!;
      const initial = svg.getAttribute('viewBox')!;
      svg.dispatchEvent(
        new WheelEvent('wheel', {
          deltaY: -120,
          clientX: 450,
          clientY: 300,
          bubbles: true,
          cancelable: true,
        }),
      );
      const zoomed = svg.getAttribute('viewBox')!;
      const beforePan = svg.getAttribute('viewBox')!;
      svg.dispatchEvent(
        new PointerEvent('pointerdown', {
          button: 2,
          pointerId: 7,
          clientX: 450,
          clientY: 300,
          bubbles: true,
        }),
      );
      svg.dispatchEvent(
        new PointerEvent('pointermove', {
          button: 2,
          pointerId: 7,
          clientX: 510,
          clientY: 330,
          bubbles: true,
        }),
      );
      svg.dispatchEvent(
        new PointerEvent('pointerup', { button: 2, pointerId: 7, clientX: 510, clientY: 330, bubbles: true }),
      );
      const panned = svg.getAttribute('viewBox')!;
      svg.dispatchEvent(new KeyboardEvent('keydown', { key: '0', bubbles: true }));
      const reset = svg.getAttribute('viewBox')!;
      const hint = host.querySelector('.flat-hint')?.textContent;
      editor.dispose();
      return { initial, zoomed, beforePan, panned, reset, hint };
    });
    assert.notEqual(result.zoomed, result.initial);
    assert.notEqual(result.panned, result.beforePan);
    assert.match(result.hint || '', /右键拖拽平移/);
    assert.equal(result.reset, result.initial);
  } finally {
    await browser.close();
    await server.close();
  }
});
