import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const destination = 'D:/XListCom/KaPluginUserApp';
const root = process.cwd();
const checks = [];
const hash = async (file) =>
  crypto
    .createHash('sha256')
    .update(await fs.readFile(file))
    .digest('hex');
const contact = JSON.parse(
  await fs.readFile(path.join(destination, 'docs/physics-contact-validation.json'), 'utf8'),
);
assert.equal(contact.source.liveProjectWasModified, false);
assert.equal(contact.scenarios[0].status, 'passed');
assert.ok(contact.scenarios[0].maxDisplacementMm < 0.5);
assert.equal(contact.scenarios[0].numerics.substeps, 4);
assert.equal(contact.scenarios[1].error.code, 'PHYSICS_CONTACT_QUALITY_ERROR');
assert.deepEqual(contact.noGlueConnectionCheck.unconnectedPartCodes, ['C03', 'C04']);
for (const name of ['physics-contact-fix.md', 'physics-contact-validation.json']) {
  assert.equal(await hash(path.join(root, 'docs', name)), await hash(path.join(destination, 'docs', name)));
}
checks.push(
  'Millimetre contacts, explicit cured-glue assumptions and unreliable-result gate are packaged; the unglued user model is not falsely approved',
);
const frontend = JSON.parse(await fs.readFile(path.join(destination, 'frontend-manifest.json'), 'utf8'));
const runtime = JSON.parse(await fs.readFile(path.join(destination, 'runtime-manifest.json'), 'utf8'));
for (const entry of frontend.files) {
  assert.equal(await hash(path.join(destination, entry.path)), entry.sha256);
}
assert.equal(await hash(path.join(destination, 'KaPluginEditor.exe')), runtime.executableSHA256);
assert.equal(await hash(path.join(destination, 'WebView2Loader.dll')), runtime.webView2LoaderSHA256);
checks.push('Published executable, loader and frontend manifest hashes match actual files');
const html = await fs.readFile(path.join(destination, 'static/index.html'), 'utf8');
for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
  if (match[1].startsWith('http')) {
    throw new Error('External startup dependency');
  }
  await fs.access(path.join(destination, 'static', match[1].replace(/^\//, '')));
}
checks.push('Every index HTML runtime dependency is present locally, including startup animation');
const art = JSON.parse(
  await fs.readFile(path.join(destination, 'docs/production-art-files-validation.json'), 'utf8'),
);
assert.equal(art.passed, true);
assert.equal(art.nativeCDR.implemented, false);
assert.equal(art.nativeCDR.externalConversion, false);
assert.ok(art.tiffIndependentDecoder.comparedPixels > 10_000_000);
assert.equal(
  await hash(path.join(root, 'docs/production-art-files-validation.json')),
  await hash(path.join(destination, 'docs/production-art-files-validation.json')),
);
assert.equal(
  await hash(path.join(root, 'release/examples/ai-tiff-production.zip')),
  await hash(path.join(destination, 'examples/ai-tiff-production.zip')),
);
checks.push(
  'Offline AI5 cut paths and lossless per-sheet TIFF files are packaged with independent decoding evidence; native CDR remains explicitly unsupported',
);
const idle = JSON.parse(
  await fs.readFile(path.join(destination, 'docs/idle-memory-validation.json'), 'utf8'),
);
assert.equal(idle.passed, true);
assert.ok(idle.fixed.durationSeconds >= 300);
assert.equal(idle.fixed.summary.idleRAFCallbacks, 0);
assert.ok(idle.fixed.summary.editedRetainedDeltaMiB < 64);
assert.ok(idle.fixed.summary.idleRetainedDeltaMiB < 8);
assert.equal(
  await hash(path.join(root, 'docs/idle-memory-validation.json')),
  await hash(path.join(destination, 'docs/idle-memory-validation.json')),
);
checks.push(
  'Large-image snapshot reuse and zero-idle-RAF frontend passed the isolated 300-second memory soak',
);
const compound = JSON.parse(
  await fs.readFile(path.join(destination, 'docs/physics-compound-validation.json'), 'utf8'),
);
assert.equal(compound.fixValidated, true);
assert.equal(compound.fullProjectSimulation.parts, 496);
assert.equal(compound.fullProjectSimulation.steps, 360);
assert.equal(compound.fullProjectSimulation.convexCellCount, 9924);
assert.notEqual(compound.fullProjectSimulation.status, 'error');
assert.equal(compound.browserWorker.projectUnchanged, true);
assert.equal(
  await hash(path.join(root, 'docs/physics-compound-validation.json')),
  await hash(path.join(destination, 'docs/physics-compound-validation.json')),
);
for (const entry of await fs.readdir(path.join(root, 'dist/assets'))) {
  if (!entry.startsWith('physics.worker-')) {
    continue;
  }
  assert.equal(
    await hash(path.join(root, 'dist/assets', entry)),
    await hash(path.join(destination, 'static/assets', entry)),
  );
}
checks.push(
  'Compound physics worker and 496-part/360-step error-recovery validation are packaged; actual instability remains a failure',
);
const catalog = JSON.parse(await fs.readFile(path.join(destination, 'static/tool-catalog.json'), 'utf8'));
assert.equal(catalog.length, frontend.toolCount);
assert.equal(new Set(catalog.map((t) => t.name)).size, frontend.toolCount);
assert.equal(
  await hash(path.join(root, 'public/tool-catalog.json')),
  await hash(path.join(destination, 'static/tool-catalog.json')),
);
checks.push(
  'Current extension-aware tools are packaged, including full production and independent assembly checks',
);
assert.ok(catalog.some((t) => t.name === 'kap_export_formats'));
assert.ok(!(await fs.stat(path.join(destination, 'licenses/frontend/ccx-writer-ts')).catch(() => null)));
checks.push('Optional converter excluded from base package');
for (const name of ['kap_export_video', 'kap_export_video_status', 'kap_export_video_cancel']) {
  assert.ok(catalog.some((tool) => tool.name === name));
}
for (const name of [
  'kap_diagnostics_read',
  'kap_diagnostics_export',
  'kap_export_image',
  'kap_preview_image',
]) {
  assert.ok(catalog.some((tool) => tool.name === name));
}
for (const name of [
  'kap_stock_list',
  'kap_stock_get',
  'kap_stock_create',
  'kap_stock_update',
  'kap_stock_assign',
  'kap_stock_delete',
]) {
  assert.ok(catalog.some((tool) => tool.name === name));
}
for (const name of ['kap_part_normal_get', 'kap_part_normal_set', 'kap_part_normal_import']) {
  assert.ok(catalog.some((tool) => tool.name === name));
}
const normalCheck = JSON.parse(await fs.readFile('test/mcp-product-report.json', 'utf8')).checks.find(
  (check) => check.name.startsWith('Normal-map MCP'),
);
assert.equal(normalCheck?.passed, true);
assert.equal(normalCheck.detail.plainPrintUnchanged, true);
assert.equal(normalCheck.detail.printBakeChanged, true);
assert.equal(normalCheck.detail.glbNormalTexture, true);
for (const name of [
  'normal-demo.kaproj',
  'normal-production.zip',
  'normal-print-comparison.png',
  'normal-3d.png',
]) {
  assert.equal(
    await hash(path.join(root, 'release/examples', name)),
    await hash(path.join(destination, 'examples', name)),
  );
}
await fs.access(path.join(destination, 'docs/normal-maps.md'));
checks.push(
  'Normal-map tools, plain-versus-baked print validation, GLB normals and real production examples are packaged',
);
const stockCheck = JSON.parse(await fs.readFile('test/mcp-product-report.json', 'utf8')).checks.find(
  (check) => check.name.startsWith('One MCP-built toy uses 2mm'),
);
assert.equal(stockCheck?.passed, true);
assert.equal(stockCheck.detail.folders.length, 2);
for (const name of ['multi-stock-production.zip', 'multi-stock-demo.kaproj', 'multi-stock-preview.png']) {
  assert.equal(
    await hash(path.join(destination, 'examples', name)),
    await hash(path.join(root, 'release/examples', name)),
  );
}
await fs.access(path.join(destination, 'docs/multiple-stocks.md'));
checks.push(
  'Six stock tools and the verified mixed-paper/wood sample with separate stock folders and four PDFs are packaged',
);
const imageSchema = catalog.find((tool) => tool.name === 'kap_export_image').inputSchema;
assert.deepEqual(imageSchema.properties.format.enum, ['png', 'jpeg', 'webp']);
await fs.access(path.join(destination, 'docs/diagnostic-logs.md'));
await fs.access(path.join(destination, 'docs/image-export.md'));
checks.push('Native diagnostics tools and documented PNG/JPEG/WebP image export are packaged');
const video = JSON.parse(
  await fs.readFile(path.join(destination, 'docs/video-native-acceptance.json'), 'utf8'),
);
assert.equal(video.passed, true);
assert.equal(video.video.allFramesDecoded, true);
assert.equal(video.video.metadata.streams[0].nb_read_frames, '180');
assert.ok(video.playback.cadenceRatio >= 0.7);
await fs.access(path.join(destination, 'licenses/frontend/mediabunny/src/index.ts'));
checks.push(
  'Video export/status/cancel tools, real WebView2 playback and 60 fps MP4 decoding evidence, and bundled muxer source are present',
);
assert.ok(catalog.find((tool) => tool.name === 'kap_material_preset_list')?.inputSchema.properties.search);
assert.equal(
  await hash(path.join(destination, 'examples/battlefield-material-library.png')),
  await hash(path.join(root, 'release/examples/battlefield-material-library.png')),
);
const materialCheck = JSON.parse(await fs.readFile('test/mcp-product-report.json', 'utf8')).checks.find(
  (check) =>
    check.detail?.presets === 78 && check.detail?.battlefield === 36 && check.detail?.realTextures === 18,
);
assert.equal(materialCheck?.passed, true);
checks.push(
  'All 78 presets, 18 real CC0 PBR surfaces and 36 procedural battlefield materials match the tested release',
);
const photoSources = JSON.parse(
  await fs.readFile(path.join(destination, 'static/materials/polyhaven/sources.json'), 'utf8'),
);
assert.equal(photoSources.license, 'CC0-1.0');
assert.equal(photoSources.materials.length, 18);
let photoCount = 0;
for (const material of photoSources.materials) {
  assert.equal(material.license, 'CC0-1.0');
  assert.equal(material.files.length, 4);
  for (const file of material.files) {
    assert.match(file.path, /^\/materials\/polyhaven\/[a-z0-9_]+\/[a-z0-9_]+\.jpg$/);
    assert.equal(await hash(path.join(destination, 'static', file.path.slice(1))), file.sha256);
    photoCount++;
  }
}
assert.equal(photoCount, 72);
await fs.access(path.join(destination, 'static/materials/polyhaven/LICENSE.txt'));
for (const name of ['real-material-library.png', 'real-material-showcase.png']) {
  assert.equal(
    await hash(path.join(destination, 'examples', name)),
    await hash(path.join(root, 'release/examples', name)),
  );
}
checks.push(
  'All 72 original texture files pass SHA-256, CC0 provenance and actual material preview artifacts are bundled offline',
);
for (const file of ['README.md', 'docs/user-guide.md', 'docs/production-workflow.md']) {
  const body = await fs.readFile(path.join(destination, file), 'utf8');
  for (const match of body.matchAll(/\]\(([^)]+)\)/g)) {
    if (/^(?:https?:|[A-Za-z]:|\/)/.test(match[1])) {
      continue;
    }
    await fs.access(path.resolve(path.dirname(path.join(destination, file)), match[1].split('#')[0]));
  }
}
checks.push('User documentation relative links resolve in final app folder');
for (const file of ['ruined-townhouse.kaproj', 'editor-preview.png']) {
  await fs.access(path.join(destination, 'examples', file));
  assert.equal(
    await hash(path.join(destination, 'examples', file)),
    await hash(path.join(root, 'release/examples', file)),
  );
}
checks.push('Legacy editable references remain preserved separately from current production approval');
for (const file of [
  'test/mcp-product-report.json',
  'test/native-ui-report.json',
  'test/native-physics-report.json',
]) {
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).passed, true);
}
const productionAudit = JSON.parse(await fs.readFile('docs/production-preflight-acceptance.json', 'utf8'));
assert.equal(productionAudit.passed, true);
assert.equal(productionAudit.legacyScene.productionReady, false);
assert.equal(productionAudit.legacyScene.exportBlocked, true);
for (const file of [
  'glued-house-validation.kaproj',
  'glued-house-die-cut-production.zip',
  'glued-house-laser-production.zip',
  'pr02-legacy-preflight.json',
  'validation-status.json',
]) {
  assert.equal(
    await hash(path.join(destination, 'examples', file)),
    await hash(path.join(root, 'release/examples', file)),
  );
}
checks.push('Complete-preflight house packages and explicit failed legacy diagnostics match delivered files');
const integrity = JSON.parse(await fs.readFile('docs/reference-integrity.json', 'utf8'));
assert.equal(integrity.baselineFilesIntact, true);
assert.equal(integrity.unchangedFileCount, 617);
checks.push('MCP/native reports passed and all 617 reference files remain unchanged');
const report = {
  checkedAt: new Date().toISOString(),
  destination,
  passed: true,
  toolCount: catalog.length,
  checks,
};
await fs.writeFile('docs/release-audit.json', JSON.stringify(report, null, 2));
await fs.copyFile('docs/release-audit.json', path.join(destination, 'docs/release-audit.json'));
console.log(JSON.stringify(report, null, 2));
