import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 980 } });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const checks = [];
const panel = page.locator('.tp-panel');
async function ready() {
  await page.waitForFunction(() => {
    const p = document.querySelector('.tp-panel');
    return p?.dataset.previewState === 'ready' && p?.dataset.textureBusy === 'false';
  });
}
async function field(name, value, predicate) {
  await panel.locator(`[data-texture-control="${name}"]`).fill(String(value));
  await panel.locator(`[data-texture-control="${name}"]`).press('Tab');
  await page.waitForFunction(predicate);
  await ready();
}
try {
  await page.goto(process.env.KAP_URL || 'http://127.0.0.1:4183/', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.kapEditor?.state.projects.length);
  const fixture = await page.evaluate(async () => {
    const app = window.kapEditor;
    const project = app.state.projects.find((p) => p.id === app.state.activeProjectId);
    const materialId = project.materials[0].id;
    const a = await app.execute('kap_part_create', {
      projectId: project.id,
      shape: 'polygon',
      name: '贴图试片 A',
      materialId,
      outline: [
        [0, 0],
        [80, 0],
        [80, 60],
        [50, 60],
        [50, 35],
        [0, 35],
      ],
      holes: [
        [
          [10, 10],
          [25, 10],
          [25, 25],
          [10, 25],
        ],
      ],
    });
    const b = await app.execute('kap_part_create', {
      projectId: project.id,
      shape: 'rectangle',
      name: '共享材质试片 B',
      materialId,
      width: 50,
      height: 40,
      position: [150, 0, 0],
    });
    await app.execute('kap_selection_set', { projectId: project.id, partIds: [a.id] });
    window.__textureFixture = { projectId: project.id, a: a.id, b: b.id, materialId };
    const canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 400;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(0, 0, 400, 400);
    ctx.fillStyle = '#0000ff';
    ctx.fillRect(400, 0, 400, 400);
    const front = canvas.toDataURL();
    ctx.fillStyle = '#00ff00';
    ctx.fillRect(0, 0, 800, 200);
    ctx.fillStyle = '#ffff00';
    ctx.fillRect(0, 200, 800, 200);
    return {
      ...window.__textureFixture,
      original: JSON.stringify(project.materials[0]),
      front,
      back: canvas.toDataURL(),
    };
  });
  await page.locator('[data-right="texture"]').click();
  await ready();
  await page.locator('.options-bar [data-action="fit"]').click();
  const before3D = createHash('sha256')
    .update(await page.locator('#viewport canvas').screenshot())
    .digest('hex');
  await panel.locator('[data-texture-file]').setInputFiles({
    name: 'front-check.png',
    mimeType: 'image/png',
    buffer: Buffer.from(fixture.front.split(',')[1], 'base64'),
  });
  await page.waitForFunction(() => {
    const f = window.__textureFixture;
    const p = window.kapEditor.state.projects.find((p) => p.id === f.projectId);
    const a = p.parts.find((part) => part.id === f.a);
    const m = p.materials.find((m) => m.id === a.materialId);
    return a.materialId !== f.materialId && !!m.textureAssetId;
  });
  await ready();
  const imported = await page.evaluate(() => {
    const f = window.__textureFixture;
    const p = window.kapEditor.state.projects.find((p) => p.id === f.projectId);
    const a = p.parts.find((part) => part.id === f.a);
    const b = p.parts.find((part) => part.id === f.b);
    return {
      material: p.materials.find((m) => m.id === a.materialId),
      original: JSON.stringify(p.materials.find((m) => m.id === f.materialId)),
      otherMaterialId: b.materialId,
      assets: p.assets.length,
    };
  });
  assert.equal(imported.original, fixture.original);
  assert.equal(imported.otherMaterialId, fixture.materialId);
  assert.equal(imported.assets, 1);
  const pixels = await panel.locator('canvas').evaluate((canvas) => {
    const ctx = canvas.getContext('2d');
    const at = (x, y) => [
      ...ctx.getImageData(
        Math.floor((x / 80) * canvas.width),
        Math.floor(((60 - y) / 60) * canvas.height),
        1,
        1,
      ).data,
    ];
    return { ink: at(35, 10), hole: at(17, 17), notch: at(10, 50), width: canvas.width };
  });
  assert.deepEqual(pixels.ink, [255, 0, 0, 255]);
  assert.equal(pixels.hole[3], 0);
  assert.equal(pixels.notch[3], 0);
  assert.ok(pixels.width >= 320);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert.notEqual(
    createHash('sha256')
      .update(await page.locator('#viewport canvas').screenshot())
      .digest('hex'),
    before3D,
  );
  checks.push('真实导入PNG后预览有图且轮廓/孔透明，三维画布同步改变；共享材质另片不受影响');

  await field('scaleX', 150, () => {
    const f = window.__textureFixture;
    const p = window.kapEditor.state.projects.find((p) => p.id === f.projectId);
    const a = p.parts.find((a) => a.id === f.a);
    return Math.abs(p.materials.find((m) => m.id === a.materialId).textureScale[0] - 2 / 3) < 1e-8;
  });
  await field('offsetX', 12, () => {
    const f = window.__textureFixture;
    const p = window.kapEditor.state.projects.find((p) => p.id === f.projectId);
    const a = p.parts.find((a) => a.id === f.a);
    return p.materials.find((m) => m.id === a.materialId).textureOffset?.[0] === 0.12;
  });
  await field('rotation', 30, () => {
    const f = window.__textureFixture;
    const p = window.kapEditor.state.projects.find((p) => p.id === f.projectId);
    const a = p.parts.find((a) => a.id === f.a);
    return p.materials.find((m) => m.id === a.materialId).textureRotation === 30;
  });
  checks.push('正面真实缩放、偏移和旋转写入工程');

  const comparison = await page.evaluate(async () => {
    const path = '/src/io/render-exports.ts';
    const { exportPNG } = await import(path);
    const f = window.__textureFixture;
    const project = window.kapEditor.state.projects.find((p) => p.id === f.projectId);
    const preview = document.querySelector('.tp-panel canvas');
    const points = [
      [5, 5],
      [35, 5],
      [60, 10],
      [70, 50],
    ];
    const pc = preview.getContext('2d');
    const blob = await exportPNG(project, {
      width: preview.width,
      height: preview.height,
      transparent: true,
      labels: false,
      fit: false,
      partIds: [f.a],
      camera: {
        id: 'flat',
        name: '正面核对',
        position: [40, 30, 300],
        target: [40, 30, 0],
        projection: 'orthographic',
        zoom: 400 / 60,
      },
    });
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    const colors = points.map(([x, y]) => {
      const px = Math.floor((x / 80) * canvas.width);
      const py = Math.floor(((60 - y) / 60) * canvas.height);
      const a = pc.getImageData(px, py, 1, 1).data;
      const b = ctx.getImageData(px, py, 1, 1).data;
      return [a[0] > a[2] ? 'red' : 'blue', b[0] > b[2] ? 'red' : 'blue'];
    });
    bitmap.close();
    return colors;
  });
  for (const [preview, rendered] of comparison) {
    assert.equal(preview, rendered);
  }
  checks.push('变换后的二维贴图与三维正交渲染采样颜色一致');

  await panel.locator('button[data-texture-side="back"]').click();
  await ready();
  const transfer = await page.evaluateHandle((url) => {
    const data = Uint8Array.from(atob(url.split(',')[1]), (ch) => ch.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([data], 'back-check.png', { type: 'image/png' }));
    return transfer;
  }, fixture.back);
  await panel.locator('[data-texture-drop]').dispatchEvent('drop', { dataTransfer: transfer });
  await page.waitForFunction(() => {
    const f = window.__textureFixture;
    const p = window.kapEditor.state.projects.find((p) => p.id === f.projectId);
    const a = p.parts.find((a) => a.id === f.a);
    return !!p.materials.find((m) => m.id === a.materialId).backTextureAssetId;
  });
  await ready();
  await field('scaleY', 200, () => {
    const f = window.__textureFixture;
    const p = window.kapEditor.state.projects.find((p) => p.id === f.projectId);
    const a = p.parts.find((a) => a.id === f.a);
    return p.materials.find((m) => m.id === a.materialId).backTextureScale?.[1] === 0.5;
  });
  await field('offsetY', -20, () => {
    const f = window.__textureFixture;
    const p = window.kapEditor.state.projects.find((p) => p.id === f.projectId);
    const a = p.parts.find((a) => a.id === f.a);
    return p.materials.find((m) => m.id === a.materialId).backTextureOffset?.[1] === -0.2;
  });
  await field('rotation', -45, () => {
    const f = window.__textureFixture;
    const p = window.kapEditor.state.projects.find((p) => p.id === f.projectId);
    const a = p.parts.find((a) => a.id === f.a);
    return p.materials.find((m) => m.id === a.materialId).backTextureRotation === -45;
  });
  const final = await page.evaluate(() => {
    const f = window.__textureFixture;
    const p = window.kapEditor.state.projects.find((p) => p.id === f.projectId);
    const a = p.parts.find((a) => a.id === f.a);
    return {
      material: p.materials.find((m) => m.id === a.materialId),
      original: JSON.stringify(p.materials.find((m) => m.id === f.materialId)),
      assets: p.assets.length,
    };
  });
  assert.equal(final.material.id, imported.material.id);
  assert.equal(final.material.textureRotation, 30);
  assert.equal(final.material.textureOffset[0], 0.12);
  assert.ok(Math.abs(final.material.textureScale[0] - 2 / 3) < 1e-8);
  assert.equal(final.assets, 2);
  assert.equal(final.original, fixture.original);
  checks.push('背面拖图只创建一个资源，独立UV不改正面或另一纸片');

  await panel.locator('[data-texture-action="preview"]').click();
  await page.waitForSelector('#output-dialog[open] .tp-large-preview img');
  assert.ok(
    (await page.locator('.tp-large-preview img').getAttribute('src')).startsWith('data:image/png;base64,'),
  );
  await page.locator('#output-close').click();
  await ready();
  await panel.locator('[data-texture-action="reset"]').click();
  await page.waitForFunction(() => {
    const f = window.__textureFixture;
    const p = window.kapEditor.state.projects.find((p) => p.id === f.projectId);
    const a = p.parts.find((a) => a.id === f.a);
    const m = p.materials.find((m) => m.id === a.materialId);
    return m.backTextureRotation === 0 && m.backTextureScale[1] === 1;
  });
  await ready();
  await panel.locator('[data-texture-file]').setInputFiles({
    name: 'corrupt.png',
    mimeType: 'image/png',
    buffer: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]),
  });
  await page.waitForSelector('.tp-status.is-error');
  assert.match(await panel.locator('.tp-status').textContent(), /解码/);
  assert.equal(
    await page.evaluate(
      () =>
        window.kapEditor.state.projects.find((p) => p.id === window.__textureFixture.projectId).assets.length,
    ),
    2,
  );
  checks.push('放大使用现有浮窗，重置有效；损坏图片被拒绝且不创建资源');
  await page.evaluate(async () => {
    const f = window.__textureFixture;
    await window.kapEditor.execute('kap_part_update', {
      projectId: f.projectId,
      partId: f.a,
      changes: { flipPrint: true },
    });
  });
  await ready();
  await panel.locator('button[data-texture-side="front"]').click();
  await ready();
  assert.equal(
    await panel.locator('[data-texture-resource]').inputValue(),
    final.material.backTextureAssetId,
  );
  await field('rotation', 15, () => {
    const f = window.__textureFixture;
    const p = window.kapEditor.state.projects.find((p) => p.id === f.projectId);
    const a = p.parts.find((a) => a.id === f.a);
    return p.materials.find((m) => m.id === a.materialId).backTextureRotation === 15;
  });
  assert.equal(
    await page.evaluate(() => {
      const f = window.__textureFixture;
      const p = window.kapEditor.state.projects.find((p) => p.id === f.projectId);
      const a = p.parts.find((a) => a.id === f.a);
      return p.materials.find((m) => m.id === a.materialId).textureRotation;
    }),
    30,
  );
  await page.evaluate(async () => {
    const f = window.__textureFixture;
    await window.kapEditor.execute('kap_part_update', {
      projectId: f.projectId,
      partId: f.a,
      changes: { flipPrint: false },
    });
  });
  await ready();
  await panel.locator('[data-texture-action="cover"]').click();
  await page.waitForFunction(() => {
    const f = window.__textureFixture;
    const p = window.kapEditor.state.projects.find((p) => p.id === f.projectId);
    const a = p.parts.find((a) => a.id === f.a);
    const m = p.materials.find((m) => m.id === a.materialId);
    return m.textureRotation === 0 && m.textureOffset[0] === 0 && Math.abs(m.textureScale[0] - 2 / 3) < 1e-8;
  });
  await ready();
  checks.push('flipPrint后物理正面正确编辑背面通道，铺满按图片与纸片比例裁切');
  await page.locator(`[data-part="${fixture.b}"]`).click();
  await ready();
  assert.equal(await panel.getAttribute('data-material-id'), fixture.materialId);
  assert.equal(await panel.locator('[data-texture-resource]').inputValue(), '');
  await page.locator(`[data-part="${fixture.a}"]`).click();
  await ready();
  await panel.locator('button[data-texture-side="front"]').click();
  await ready();
  await fs.mkdir('tmp', { recursive: true });
  await page.screenshot({ path: 'tmp/texture-ui-front.png' });
  await panel.locator('button[data-texture-side="back"]').click();
  await ready();
  await page.screenshot({ path: 'tmp/texture-ui-back.png' });
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify(
      { passed: checks.length, checks, pixels, comparison, material: final.material, errors },
      null,
      2,
    ),
  );
} catch (error) {
  await fs.mkdir('tmp', { recursive: true });
  await page.screenshot({ path: 'tmp/texture-ui-failed.png' });
  throw error;
} finally {
  await browser.close();
}
