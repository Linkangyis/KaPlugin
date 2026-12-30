import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import JSZip from 'jszip';

export async function verifyProductionDemo({ tool, rpc, page, runDir, report, root }) {
  const closeOutput = async () => {
    if (await page.locator('#output-close').isVisible()) {
      await page.locator('#output-close').click();
    }
  };
  const p = JSON.parse(await fs.readFile(path.join(root, 'tmp/physics-audit/glued-house.json'), 'utf8'));
  const output = path.join(runDir, 'production-demo');
  await fs.mkdir(output, { recursive: true });
  await tool('kap_project_import_data', { project: p });
  const projectId = p.id;
  const artifacts = [];
  for (const process of ['die-cut', 'laser']) {
    await tool('kap_manufacturing_set', {
      projectId,
      changes: { process, kerf: process === 'laser' ? 0.2 : 0 },
    });
    await tool('kap_layout_pack', { projectId });
    const checked = await tool('kap_production_preflight', { projectId });
    assert.equal(checked.valid, true, JSON.stringify(checked.diagnostics));
    assert.equal(checked.diagnostics.filter((d) => d.severity !== 'info').length, 0);
    assert.equal(checked.physics.rigidBodyCount, 1);
    assert.equal(checked.physics.fixedGlueCount, 8);
    assert.ok(checked.physics.maxDisplacementMm < 0.5);
    const zipPath = path.join(output, `glued-house-${process}-production.zip`);
    await tool('kap_export_production', { projectId, outputPath: zipPath });
    const zip = await JSZip.loadAsync(await fs.readFile(zipPath), { checkCRC32: true });
    const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
    const physics = JSON.parse(await zip.file('physics-report.json').async('string'));
    assert.equal(physics.passed, true);
    assert.equal(manifest.partCount, 6);
    assert.equal(manifest.cutting.profileOffsetMm, process === 'laser' ? 0.1 : 0);
    const complete = JSON.parse(await zip.file('production-checks.json').async('string'));
    assert.equal(complete.valid, true);
    assert.equal(complete.checks.length, 7);
    assert.ok(complete.checks.every((c) => c.status === 'passed'));
    assert.equal(complete.assembly.solids.pairs.length, 0);
    assert.equal(complete.assembly.connections.connectedComponents.length, 1);
    assert.ok(complete.assembly.paths.checkedPairs >= 15);
    for (const file of manifest.files) {
      const bytes = await zip.file(file.path).async('nodebuffer');
      assert.equal(bytes.length, file.bytes);
      assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), file.sha256);
    }
    const partIds = new Set();
    for (let sheet = 1; sheet <= manifest.sheetCount; sheet++) {
      const cut = await zip.file(`sheets/${String(sheet).padStart(3, '0')}/CUT.svg`).async('string');
      for (const match of cut.matchAll(/data-part-id="([^"]+)"/g)) {
        partIds.add(match[1]);
      }
      assert.match(
        await zip.file(`sheets/${String(sheet).padStart(3, '0')}/CUT.dxf`).async('string'),
        /\$INSUNITS/,
      );
    }
    assert.deepEqual([...partIds].sort(), p.parts.map((p) => p.id).sort());
    const labels = JSON.parse(await zip.file('print-labels.json').async('string'));
    assert.equal(labels.enabled, true);
    assert.equal(labels.labels.length, p.parts.length);
    for (const label of labels.labels) {
      const part = p.parts.find((item) => item.id === label.partId);
      assert.equal(label.code, part.code);
      assert.equal(label.sheet, manifest.layout.placements.find((item) => item.partId === part.id).sheet);
      assert.ok(label.front.boundsMm.w > 0 && label.back.boundsMm.h > 0);
    }
    const front = await zip.file('print-front.pdf').async('nodebuffer');
    const back = await zip.file('print-back.pdf').async('nodebuffer');
    const guide = await zip.file('tutorial/assembly.pdf').async('nodebuffer');
    for (const bytes of [front, back, guide]) {
      assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
      assert.ok(bytes.includes(Buffer.from('%%EOF')));
    }
    const pdf = front.toString('latin1');
    const media = /\/MediaBox\s*\[([^\]]+)\]/.exec(pdf)[1].trim().split(/\s+/).map(Number);
    assert.ok(Math.abs((media[2] * 25.4) / 72 - 420) < 0.01 && Math.abs((media[3] * 25.4) / 72 - 297) < 0.01);
    assert.equal((pdf.match(/\/Type \/Page\b/g) || []).length, manifest.sheetCount);
    for (const [name, bytes] of [
      ['print-front.pdf', front],
      ['print-back.pdf', back],
      ['assembly.pdf', guide],
    ]) {
      await fs.writeFile(path.join(output, process + '-' + name), bytes);
    }
    await fs.writeFile(
      path.join(output, process + '-print-preview.png'),
      await zip.file('sheets/001/print-front-preview.png').async('nodebuffer'),
    );
    const projectPath = path.join(output, `glued-house-${process}.kaproj`);
    await tool('kap_project_save', { projectId, outputPath: projectPath });
    artifacts.push({
      process,
      zipPath,
      projectPath,
      sheets: manifest.sheetCount,
      maxDisplacementMm: physics.maxDisplacementMm,
      rigidBodies: physics.rigidBodyCount,
      glues: physics.fixedGlueCount,
      externalPrintLabels: labels.labels.length,
      validatedFiles: manifest.files.length,
    });
  }
  const overviewPath = path.join(output, 'glued-house-overview.png');
  await tool('kap_export_image', {
    projectId,
    width: 1400,
    height: 1000,
    cameraId: 'overview',
    outputPath: overviewPath,
  });
  const loadedSample = await tool('kap_load_example', { preset: 'validated-house' });
  const sampleCheck = await tool('kap_production_preflight', { projectId: loadedSample.projectId });
  assert.equal(sampleCheck.valid, true);
  assert.equal(sampleCheck.assembly.solids.pairs.length, 0);
  await tool('kap_project_close', { projectId: loadedSample.projectId });
  const floating = structuredClone(p);
  floating.id += '-floating';
  floating.name = '负例：整套悬空';
  for (const part of floating.parts) {
    part.position[1] += 100;
  }
  await tool('kap_project_import_data', { project: floating });
  const negative = await tool('kap_physics_check', { projectId: floating.id });
  assert.equal(negative.valid, false);
  assert.equal(negative.physics.rigidBodyCount, 1);
  assert.ok(negative.physics.diagnostics.some((d) => d.code === 'PHYSICS_ASSEMBLY_MOVED'));
  assert.ok(negative.physics.parts.every((p) => p.motionKind === 'rigid-assembly'));
  const forbidden = path.join(output, 'floating-must-not-export.zip');
  const blocked = await rpc('tools/call', {
    name: 'kap_export_production',
    arguments: { projectId: floating.id, outputPath: forbidden, includeTutorial: false },
  });
  assert.equal(blocked.isError, true);
  assert.equal(blocked.structuredContent.error.code, 'PHYSICS_FAILED');
  await assert.rejects(fs.access(forbidden));
  await tool('kap_physics_settings_set', { projectId: floating.id, changes: { groundYmm: 100 } });
  const raisedGround = await tool('kap_physics_check', { projectId: floating.id });
  assert.equal(raisedGround.valid, true);
  const overlap = structuredClone(p);
  overlap.id += '-interference';
  overlap.name = '负例：胶接组内部穿模';
  overlap.parts.find((p) => p.id === 'house_roof').position[1] -= 0.02;
  await tool('kap_project_import_data', { project: overlap });
  const oldPhysicsOnly = await tool('kap_physics_check', { projectId: overlap.id });
  assert.equal(
    oldPhysicsOnly.valid,
    true,
    'Negative fixture must demonstrate that gravity alone cannot certify manufacture',
  );
  const interference = await tool('kap_assembly_check', { projectId: overlap.id });
  assert.equal(interference.valid, false);
  assert.ok(interference.assembly.solids.pairs.length > 0);
  const fullFailure = await tool('kap_production_preflight', { projectId: overlap.id });
  assert.equal(fullFailure.valid, false);
  assert.equal(fullFailure.physics, null);
  await closeOutput();
  await page.locator('[data-right="production"]').click();
  await page.locator('#properties [data-action="preflight"]').click();
  await page.locator('.preflight-report .physics-result-title.failed').first().waitFor();
  await page.locator('[data-action="preflight-focus"]').first().click();
  assert.equal(await page.evaluate(() => window.kapEditor.state.selection.length), 2);
  await page.screenshot({ path: path.join(output, 'interference-blocked.png') });
  const deniedZip = path.join(output, 'overlap-must-not-export.zip');
  const denied = await rpc('tools/call', {
    name: 'kap_export_production',
    arguments: { projectId: overlap.id, outputPath: deniedZip },
  });
  assert.equal(denied.isError, true);
  assert.equal(denied.structuredContent.error.code, 'PRODUCTION_PREFLIGHT_FAILED');
  await assert.rejects(fs.access(deniedZip));
  const deniedCut = path.join(output, 'overlap-must-not-cut.svg');
  const cutError = await rpc('tools/call', {
    name: 'kap_export_sheet',
    arguments: { projectId: overlap.id, sheet: 0, outputPath: deniedCut },
  });
  assert.equal(cutError.isError, true);
  await assert.rejects(fs.access(deniedCut));
  const wrongOrder = structuredClone(p);
  wrongOrder.id += '-bad-order';
  wrongOrder.steps = [wrongOrder.steps[0], wrongOrder.steps[2], wrongOrder.steps[1]];
  await tool('kap_project_import_data', { project: wrongOrder });
  const orderReport = await tool('kap_production_preflight', { projectId: wrongOrder.id });
  assert.equal(orderReport.valid, false);
  assert.ok(orderReport.diagnostics.some((d) => d.code === 'ASSEMBLY_PATH_BLOCKED'));
  const corrected = JSON.parse(
    await fs.readFile(path.join(root, 'tmp/physics-audit/pr02-corrected.json'), 'utf8'),
  );
  await tool('kap_project_import_data', { project: corrected });
  const real = await tool('kap_production_preflight', { projectId: corrected.id });
  assert.equal(real.valid, false);
  assert.ok(real.assembly.solids.pairs.length > 0);
  assert.equal(real.physics, null);
  const legacyPath = path.join(output, 'legacy-must-not-export.zip');
  const legacy = await rpc('tools/call', {
    name: 'kap_export_production',
    arguments: { projectId: corrected.id, outputPath: legacyPath, includeTutorial: false },
  });
  assert.equal(legacy.isError, true);
  await assert.rejects(fs.access(legacyPath));
  await fs.writeFile(path.join(output, 'legacy-pr02-preflight.json'), JSON.stringify(real, null, 2));
  // Leave the visual evidence on the fully checked small production sample.
  await tool('kap_project_activate', { projectId });
  await tool('kap_view_set', { projectId, changes: { cameraId: 'overview', mode: '3d' } });
  await page.locator('[data-right="production"]').click();
  await closeOutput();
  await page.locator('#properties [data-action="preflight"]').click();
  await page.locator('.preflight-report > .physics-result-title.passed').waitFor();
  await page.screenshot({ path: path.join(output, 'native-preflight.png') });
  report.productionDemo = {
    passed: true,
    output,
    artifacts,
    overviewPath,
    negative: {
      initialFloating: true,
      exportBlocked: true,
      raisedGroundPassed: true,
      glueCannotHideInterference: true,
      standaloneCutBlocked: true,
      wrongOrderBlocked: true,
    },
    legacyScene: {
      parts: corrected.parts.length,
      productionReady: false,
      intersections: real.assembly.solids.pairs.length,
      invalidConnections: real.assembly.connections.invalidJoints.length,
      exportBlocked: true,
    },
  };
  console.log(
    'PASS Actual native/MCP product: complete checks, two processes, 1:1 PDFs/cuts/BOM/tutorial; glued overlaps and old unsafe package rejected',
  );
}
