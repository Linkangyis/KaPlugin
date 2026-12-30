import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import { containedImageRect } from '../src/render/tutorial-snapshot';
import { startBrowserTestServer } from './render-browser-harness';

test('tutorial image placement contains rather than anisotropically stretching cover/module/step images', () => {
  for (const [sw, sh, w, h] of [
    [1100, 740, 1100, 570],
    [1300, 900, 1590, 1080],
    [1155, 885, 770, 590],
  ]) {
    const r = containedImageRect(sw, sh, 10, 20, w, h);
    assert.ok(Math.abs(r.width / r.height - sw / sh) < 1e-12);
    assert.ok(r.width <= w && r.height <= h);
    assert.ok(r.x >= 10 && r.y >= 20);
  }
});
test('tutorial renders stationary receiving material, actual hole markers and connection closeups without changing project data', async () => {
  const server = await startBrowserTestServer(
    'tutorial-targets',
    '/tutorial-targets',
    '<!doctype html><html><body></body></html>',
  );
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(server.url);
    const result = await page.evaluate(async () => {
      const defaultsPath = '/src/core/defaults.ts';
      const scenePath = '/src/render/snapshot.ts';
      const tutorialPath = '/src/render/tutorial-snapshot.ts';
      const planningPath = '/src/render/tutorial-context.ts';
      const { createProject } = await import(defaultsPath);
      const { SnapshotRenderer } = await import(scenePath);
      const { renderTutorialSnapshot } = await import(tutorialPath);
      const { planTutorialContext } = await import(planningPath);
      const p = createProject('真实插槽图解');
      p.parts = [
        {
          id: 'base',
          code: 'P01',
          name: '接收底板',
          outline: [
            [-50, -35],
            [50, -35],
            [50, 35],
            [-50, 35],
          ],
          holes: [
            [
              [-5.15, -1.15],
              [5.15, -1.15],
              [5.15, 1.15],
              [-5.15, 1.15],
            ],
          ],
          thickness: 2,
          position: [0, 1, 0],
          rotation: [-90, 0, 0],
          moduleId: null,
          materialId: p.materials[0].id,
          visible: true,
          locked: false,
          notes: '',
        },
        {
          id: 'insert',
          code: 'P27',
          name: '插入件',
          outline: [
            [-20, -20],
            [-5, -20],
            [-5, -22],
            [5, -22],
            [5, -20],
            [20, -20],
            [20, 20],
            [-20, 20],
          ],
          holes: [],
          thickness: 2,
          position: [0, 22, 0],
          rotation: [0, 0, 0],
          moduleId: null,
          materialId: p.materials[0].id,
          visible: true,
          locked: false,
          notes: '',
        },
      ];
      p.joints = [
        {
          id: 'j',
          name: '立板插底板',
          type: 'tab-slot',
          partA: 'insert',
          partB: 'base',
          anchorA: [0, -21, 0],
          anchorB: [0, 0, 0],
          clearance: 0.3,
          notes: '',
          tab: { width: 10, depth: 2, direction: [0, -1] },
        },
      ];
      p.steps = [
        {
          id: 'a',
          name: '放底板',
          partIds: ['base'],
          direction: [0, 1, 0],
          distance: 20,
          duration: 1,
          notes: '',
          cameraId: null,
        },
        {
          id: 'b',
          name: '插入',
          partIds: ['insert'],
          direction: [0, 1, 0],
          distance: 35,
          duration: 1,
          notes: '',
          cameraId: null,
        },
      ];
      const before = JSON.stringify(p);
      const plan = planTutorialContext(p, ['insert'], 'b');
      const renderer = new SnapshotRenderer(p);
      try {
        const canvas = await renderTutorialSnapshot(p, renderer, ['insert'], {
          width: 1100,
          height: 570,
          stepId: 'b',
        });
        const ctx = canvas.getContext('2d');
        const data = ctx.getImageData(0, 0, Math.floor(1100 * 0.69), 545).data;
        let receiverPixels = 0;
        let blueMarkers = 0;
        for (let i = 0; i < data.length; i += 4) {
          const [r, g, b] = data.slice(i, i + 3);
          if (g - r >= 2 && b - r >= 1 && Math.abs(b - g) < 18 && r > 100 && r < 245) {
            receiverPixels++;
          }
          if (r < 65 && g > 75 && g < 180 && b > 100) {
            blueMarkers++;
          }
        }
        return {
          unchanged: JSON.stringify(p) === before,
          context: plan.contextPartIds,
          receiverPixels,
          blueMarkers,
          width: canvas.width,
          height: canvas.height,
          png: canvas.toDataURL(),
        };
      } finally {
        renderer.dispose();
      }
    });
    await fs.mkdir('tmp/tutorial-targets', { recursive: true });
    await fs.writeFile(
      'tmp/tutorial-targets/slot-context.png',
      Buffer.from(result.png.split(',')[1], 'base64'),
    );
    assert.equal(result.unchanged, true);
    assert.deepEqual(result.context, ['base']);
    assert.equal(result.width, 1100);
    assert.equal(result.height, 570);
    assert.ok(result.receiverPixels > 10000, JSON.stringify({ receiverPixels: result.receiverPixels }));
    assert.ok(result.blueMarkers > 100);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await server.close();
  }
});
