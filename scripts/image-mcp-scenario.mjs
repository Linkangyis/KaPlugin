import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

/** Real STDIO ImageContent, native files and the end-user save dialog flow. */
export async function verifyImageExports({ call, mcp, page, check, outputDir, projectId }) {
  const project = (await call('kap_project_get', { projectId })).project;
  const output = (name) => path.join(outputDir, name);
  const before = await page.evaluate(() => ({
    state: window.kapEditor.state,
    camera: window.kapEditor.viewport.getCamera(),
  }));
  const snapshot = () =>
    page.evaluate(() => ({ state: window.kapEditor.state, camera: window.kapEditor.viewport.getCamera() }));
  const decode = async (bytes, mimeType) =>
    page.evaluate(
      async ({ data, mimeType }) => {
        const image = new Image();
        image.src = `data:${mimeType};base64,${data}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
        const colors = new Set();
        let transparent = 0;
        let opaque = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i + 3] === 0) {
            transparent++;
          }
          if (pixels[i + 3] === 255) {
            opaque++;
          }
          if (i % 40 === 0 && pixels[i + 3]) {
            colors.add(pixels[i] + ',' + pixels[i + 1] + ',' + pixels[i + 2]);
          }
        }
        return { width: canvas.width, height: canvas.height, transparent, opaque, colors: colors.size };
      },
      { data: bytes.toString('base64'), mimeType },
    );
  const preview = async (options) => {
    const result = await mcp.request('tools/call', {
      name: 'kap_preview_image',
      arguments: { projectId, width: 640, height: 480, ...options },
    });
    assert.notEqual(result.isError, true, JSON.stringify(result.structuredContent));
    const image = result.content.find((item) => item.type === 'image');
    assert.ok(image, 'Missing actual MCP ImageContent');
    assert.equal(image.mimeType, 'image/png');
    assert.equal(result.structuredContent._mcpImage, undefined);
    assert.ok(
      !result.content.filter((item) => item.type === 'text').some((item) => item.text.includes('_mcpImage')),
    );
    const bytes = Buffer.from(image.data, 'base64');
    assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(bytes.readUInt32BE(16), 640);
    assert.equal(bytes.readUInt32BE(20), 480);
    assert.equal(result.structuredContent.projectId, projectId);
    assert.equal(result.structuredContent.revision, project.revision);
    return {
      metadata: result.structuredContent,
      bytes,
      hash: crypto.createHash('sha256').update(bytes).digest('hex'),
    };
  };
  const whole = await preview({ transparent: true });
  const pixels = await decode(whole.bytes, 'image/png');
  assert.ok(pixels.transparent > 1000);
  assert.ok(pixels.opaque > 100);
  assert.ok(pixels.colors > 30);
  const focused = await preview({ transparent: true, partIds: [project.parts[0].id] });
  assert.deepEqual(focused.metadata.partIds, [project.parts[0].id]);
  assert.notEqual(focused.hash, whole.hash);
  const zero = await preview({ transparent: true, time: 0 });
  assert.equal(zero.metadata.pose, 'time');
  assert.equal(zero.metadata.time, 0);
  assert.notEqual(zero.hash, whole.hash);
  assert.ok(!zero.metadata.partIds.includes(project.steps.at(-1).partIds[0]));
  const current = await preview({ cameraId: 'current', pose: 'current' });
  assert.equal(current.metadata.cameraId, 'current');
  assert.equal(current.metadata.pose, 'current');
  if (project.cameras.length) {
    await page.evaluate((camera) => window.kapEditor.viewport.setCamera(camera), project.cameras[0]);
    const view = await preview({ cameraId: 'current' });
    const stored = await preview({ cameraId: project.cameras[0].id });
    assert.equal(
      view.hash,
      stored.hash,
      'Stored and current identical cameras should preserve exact framing',
    );
    await page.evaluate((camera) => window.kapEditor.viewport.setCamera(camera), before.camera);
  }
  await call('kap_preview_image', { projectId, cameraId: 'does-not-exist' }, 'NOT_FOUND');
  await call('kap_preview_image', { projectId, partIds: ['does-not-exist'] }, 'NOT_FOUND');
  await call('kap_preview_image', { projectId, time: 1e9 }, 'INVALID_ARGUMENT');
  await call('kap_export_image', { projectId, format: 'jpeg', transparent: true }, 'INVALID_ARGUMENT');
  await call('kap_export_image', { projectId, expectedRevision: project.revision - 1 }, 'REVISION_CONFLICT');
  await call(
    'kap_export_image',
    { projectId, format: 'jpeg', outputPath: output('wrong-extension.png') },
    'INVALID_ARGUMENT',
  );
  await assert.rejects(fs.access(output('wrong-extension.png')));
  assert.deepEqual(await snapshot(), before, 'Preview changed live project, selection, playback or camera');
  check(
    'ImageContent previews render actual targets, timeline zero, current/stored cameras and reject invalid requests without changing editor state',
    pixels,
  );
  for (const [format, extension, mime] of [
    ['png', 'png', 'image/png'],
    ['jpeg', 'jpg', 'image/jpeg'],
    ['webp', 'webp', 'image/webp'],
  ]) {
    const filename = output('image-render.' + extension);
    const result = await call('kap_export_image', {
      projectId,
      format,
      width: 800,
      height: 600,
      quality: 0.9,
      transparent: format !== 'jpeg',
      outputPath: filename,
    });
    assert.equal(result.path, filename);
    assert.equal(result.width, 800);
    assert.equal(result.height, 600);
    assert.equal(result.mimeType, mime);
    const bytes = await fs.readFile(filename);
    if (format === 'png') {
      assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    }
    if (format === 'jpeg') {
      assert.equal(bytes.subarray(0, 2).toString('hex'), 'ffd8');
    }
    if (format === 'webp') {
      assert.equal(bytes.subarray(0, 4).toString(), 'RIFF');
      assert.equal(bytes.subarray(8, 12).toString(), 'WEBP');
    }
    const pixels = await decode(bytes, mime);
    assert.equal(pixels.width, 800);
    assert.equal(pixels.height, 600);
    assert.ok(pixels.colors > 30);
    assert.ok(pixels.opaque > 100);
    if (format === 'jpeg') {
      assert.equal(pixels.transparent, 0);
    } else {
      assert.ok(pixels.transparent > 1000);
    }
    check(`MCP writes and decodes real ${format.toUpperCase()} at requested native path`, {
      path: filename,
      bytes: bytes.length,
      ...pixels,
    });
  }
  const open = async () => {
    await page.locator('.kap-menu-trigger').filter({ hasText: '导出' }).click();
    await page.locator('[data-action="export-png"]:visible').click();
    await page.locator('#image-export-dialog').waitFor({ state: 'visible' });
  };
  // The chooser bridge is stubbed at its public event boundary; native writes remain real.
  await page.evaluate(() => {
    window.__imageTestChooser = window.kapHostChooseSave;
    window.__imageTestSaveCalls = [];
    window.kapHostChooseSave = async (filename, id) => {
      window.__imageTestSaveCalls.push(filename);
      window.dispatchEvent(new CustomEvent('kap-host-save-result', { detail: { id, path: null } }));
    };
  });
  try {
    await open();
    const dialog = page.locator('#image-export-dialog');
    const old = await dialog.boundingBox();
    await page.locator('#image-export-dialog header b').hover();
    await page.mouse.down();
    await page.mouse.move(old.x + old.width / 2 + 35, old.y + 58);
    await page.mouse.up();
    const moved = await dialog.boundingBox();
    assert.ok(
      Math.abs(moved.x - old.x) + Math.abs(moved.y - old.y) > 5,
      'Image export dialog is not draggable',
    );
    await dialog.locator('[name="format"]').selectOption('png');
    assert.equal(await dialog.locator('[name="quality"]').isDisabled(), true);
    assert.match(
      await dialog.locator('[name="quality"]').locator('xpath=..').innerText(),
      /PNG.*无损.*不使用/,
    );
    assert.equal(
      await dialog
        .locator('[name="quality"]')
        .evaluate((el) => el.closest('.field')?.classList.contains('field-disabled')),
      true,
    );
    await dialog.locator('[name="cameraId"]').selectOption('auto');
    await dialog.locator('[name="pose"]').selectOption('assembled');
    await dialog.locator('[name="format"]').selectOption('jpeg');
    assert.equal(await dialog.locator('[name="quality"]').isDisabled(), false);
    assert.equal(await dialog.locator('[name="transparent"]').isDisabled(), true);
    await dialog.locator('[data-preview]').click();
    await dialog.locator('img').waitFor({ state: 'visible' });
    assert.ok(await dialog.locator('img').evaluate((image) => image.complete && image.naturalWidth > 0));
    await dialog.locator('button[type="submit"]').click();
    await dialog.waitFor({ state: 'detached' });
    assert.deepEqual(await page.evaluate(() => window.__imageTestSaveCalls), [
      // eslint-disable-next-line no-control-regex -- Match the filename sanitizer used by the editor.
      project.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').slice(0, 100) + '.jpg',
    ]);
    assert.deepEqual(await snapshot(), before, 'Cancelling save chooser changed workspace');
    check(
      'Image export UI previews, drags and opens the save-path chooser; cancelling preserves project/playback/camera',
    );
    const uiPath = output('ui-image-save.jpg');
    await page.evaluate((filename) => {
      window.kapHostChooseSave = async (_name, id) => {
        window.dispatchEvent(new CustomEvent('kap-host-save-result', { detail: { id, path: filename } }));
      };
    }, uiPath);
    await open();
    await dialog.locator('[name="format"]').selectOption('jpeg');
    await dialog.locator('[name="cameraId"]').selectOption('auto');
    await dialog.locator('[name="width"]').fill('800');
    await dialog.locator('[name="height"]').fill('600');
    await dialog.locator('button[type="submit"]').click();
    await page.waitForFunction(
      () => document.querySelector('#toast')?.textContent?.includes('ui-image-save.jpg'),
      { timeout: 30000 },
    );
    const uiBytes = await fs.readFile(uiPath);
    assert.equal(uiBytes.subarray(0, 2).toString('hex'), 'ffd8');
    check('Image export UI saves a real JPEG to the user-selected native path', {
      path: uiPath,
      bytes: uiBytes.length,
    });
  } finally {
    await page.evaluate(() => {
      window.kapHostChooseSave = window.__imageTestChooser;
      delete window.__imageTestChooser;
      delete window.__imageTestSaveCalls;
    });
  }
}
