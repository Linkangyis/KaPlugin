import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import JSZip from 'jszip';

export async function verifyNormalMaps({ call, mcp, page, check, runDir }) {
  const { projectId } = await call('kap_project_create', { name: '法线与印刷明暗验证' });
  const invoke = (name, args = {}, error) => call(name, { projectId, ...args }, error);
  const material = await invoke('kap_material_create', {
    name: '中性纸面',
    type: 'paper',
    color: '#b5a385',
    backColor: '#d6ccb9',
  });
  const target = await invoke('kap_part_create', {
    name: '凹凸测试板',
    code: 'N01',
    width: 100,
    height: 80,
    position: [0, 1, 0],
    rotation: [-90, 0, 0],
    materialId: material.id,
  });
  const other = await invoke('kap_part_create', {
    name: '共享材质对照',
    code: 'N02',
    width: 100,
    height: 80,
    position: [140, 1, 0],
    rotation: [-90, 0, 0],
    materialId: material.id,
  });
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(128, 128);
    for (let y = 0; y < 128; y++) {
      for (let x = 0; x < 128; x++) {
        const dx = 0.68 * Math.sin((x * Math.PI) / 16);
        const dy = 0.5 * Math.cos((y * Math.PI) / 16);
        const z = Math.sqrt(1 - dx * dx - dy * dy);
        const i = (y * 128 + x) * 4;
        image.data[i] = 128 + 127 * dx;
        image.data[i + 1] = 128 + 127 * dy;
        image.data[i + 2] = 127.5 * (1 + z);
        image.data[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    return canvas.toDataURL().split(',')[1];
  });
  const inputPath = path.join(runDir, 'normal-source.png');
  await fs.writeFile(inputPath, Buffer.from(data, 'base64'));
  const imported = await invoke('kap_part_normal_import', { partId: target.id, side: 'front', inputPath });
  let settings = await invoke('kap_part_normal_get', { partId: target.id, side: 'front' });
  assert.equal(settings.settings.source, 'normal');
  assert.equal(settings.settings.assetId, imported.assetId);
  assert.equal(settings.settings.printEnabled, false);
  assert.equal(settings.normalAvailable, true);
  assert.notEqual(imported.materialId, material.id);
  assert.equal((await invoke('kap_part_get', { partId: other.id })).part.materialId, material.id);
  await invoke('kap_asset_delete', { assetId: imported.assetId }, 'INVALID_REFERENCE');
  const preview = async () => {
    const result = await mcp.request('tools/call', {
      name: 'kap_preview_texture',
      arguments: { projectId, partId: target.id, side: 'front', maxPixels: 640 },
    });
    assert.notEqual(result.isError, true);
    const image = result.content.find((item) => item.type === 'image');
    assert.ok(image);
    return Buffer.from(image.data, 'base64');
  };
  const plain = await preview();
  await fs.writeFile(path.join(runDir, 'normal-print-plain.png'), plain);
  await invoke('kap_part_normal_set', {
    partId: target.id,
    side: 'front',
    changes: { strength: 2, convention: 'directx' },
  });
  assert.deepEqual(await preview(), plain, 'normal-only edits must not change print pixels');
  await invoke('kap_part_normal_set', {
    partId: target.id,
    side: 'front',
    changes: { printEnabled: true, printStrength: 0.8, lightAzimuth: -60, lightElevation: 40 },
  });
  const baked = await preview();
  assert.notEqual(
    crypto.createHash('sha256').update(baked).digest('hex'),
    crypto.createHash('sha256').update(plain).digest('hex'),
  );
  await fs.writeFile(path.join(runDir, 'normal-print-baked.png'), baked);
  await invoke('kap_part_normal_set', {
    partId: target.id,
    side: 'back',
    changes: { source: 'height', heightMm: 0.5 },
  });
  settings = await invoke('kap_part_normal_get', { partId: target.id, side: 'back' });
  assert.equal(settings.settings.source, 'height');
  assert.equal(settings.settings.printEnabled, false);
  const imagePath = path.join(runDir, 'normal-3d.png');
  const image = await invoke('kap_export_image', {
    partIds: [target.id],
    width: 900,
    height: 650,
    outputPath: imagePath,
  });
  assert.equal(image.path, imagePath);
  assert.ok((await fs.stat(imagePath)).size > 1000);
  const glbPath = path.join(runDir, 'normal-map.glb');
  await invoke('kap_export_glb', { outputPath: glbPath });
  const glb = await fs.readFile(glbPath);
  const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
  assert.ok(
    json.materials.some((m) => m.normalTexture),
    'GLB must retain actual normal maps',
  );
  await invoke('kap_part_delete', { partId: other.id });
  await invoke('kap_manufacturing_set', { changes: { sheetWidth: 150, sheetHeight: 120, printDpi: 100 } });
  await invoke('kap_physics_settings_set', { changes: { durationSec: 0.5 } });
  await invoke('kap_layout_pack');
  const productionPath = path.join(runDir, 'normal-production.zip');
  await invoke('kap_export_production', { outputPath: productionPath, includeTutorial: false });
  const zip = await JSZip.loadAsync(await fs.readFile(productionPath), { checkCRC32: true });
  assert.ok(zip.file('print-front.pdf'));
  assert.ok(zip.file('print-back.pdf'));
  const savedProject = JSON.parse(await zip.file('project.json').async('string'));
  assert.equal(savedProject.materials.find((m) => m.id === imported.materialId).normalMap.printEnabled, true);
  const projectPath = path.join(runDir, 'normal-demo.kaproj');
  await invoke('kap_project_save', { outputPath: projectPath });
  await invoke('kap_project_close');
  await call('kap_project_open', { inputPath: projectPath });
  settings = await invoke('kap_part_normal_get', { partId: target.id, side: 'front' });
  assert.equal(settings.settings.assetId, imported.assetId);
  assert.equal(settings.settings.printEnabled, true);
  check(
    'Normal-map MCP imports isolate materials, preview/export real shading, preserve plain print by default, bake opt-in PDFs and round-trip assets',
    {
      projectId,
      tools: ['kap_part_normal_get', 'kap_part_normal_set', 'kap_part_normal_import'],
      normalAssetId: imported.assetId,
      plainPrintUnchanged: true,
      printBakeChanged: true,
      glbNormalTexture: true,
      productionPath,
      projectPath,
      imagePath,
    },
  );
  await invoke('kap_project_close');
}
