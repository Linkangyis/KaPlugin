import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test('normal import is atomic, preserves artwork, protects shared/locked parts, and survives project round-trip', async () => {
  const server = await startBrowserTestServer(
    'normal-import',
    '/__normal_import',
    '<!doctype html><html><body></body></html>',
  );
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage();
    await page.addInitScript('globalThis.__name = (fn) => fn');
    await page.goto(server.url);
    const result = await page.evaluate(async () => {
      const core = '/src/core/engine.ts';
      const importer = '/src/io/normal-map-import.ts';
      const io = '/src/io/project.ts';
      const inspection = '/src/manufacturing/readiness-inspection.ts';
      const { EditorEngine } = await import(core);
      const { applyNormalMapFileToPart } = await import(importer);
      const { zipProject, decodeProject } = await import(io);
      const { inspectReadiness } = await import(inspection);
      const engine = new EditorEngine();
      const projectId = (await engine.execute('kap_project_create', { name: '法线导入验证' })).id;
      const one = await engine.execute('kap_part_create', {
        projectId,
        name: '目标面',
        width: 40,
        height: 30,
      });
      const two = await engine.execute('kap_part_create', {
        projectId,
        name: '共享原材质',
        width: 40,
        height: 30,
      });
      const originalMaterialId = engine.getProject(projectId).parts[1].materialId;
      const originalMaterial = structuredClone(engine.getProject(projectId).materials[0]);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 32;
      canvas.getContext('2d')!.fillStyle = '#8080ff';
      canvas.getContext('2d')!.fillRect(0, 0, 32, 32);
      const blob = await new Promise<Blob>((resolve) =>
        canvas.toBlob((value) => resolve(value!), 'image/png'),
      );
      const file = new File([blob], 'surface-normal.png', { type: 'image/png' });
      const execute = (name: string, args: any) => engine.execute(name, args);
      const imported = await applyNormalMapFileToPart(projectId, one.id, file, 'front', execute);
      const after = engine.getProject(projectId);
      const target = after.parts.find((p: any) => p.id === one.id);
      const mat = after.materials.find((m: any) => m.id === target.materialId);
      const sharedUntouched =
        after.parts[1].materialId === originalMaterialId &&
        JSON.stringify(after.materials.find((m: any) => m.id === originalMaterialId)) ===
          JSON.stringify(originalMaterial);
      const sourcePreserved =
        mat.textureAssetId === originalMaterial.textureAssetId &&
        mat.color === originalMaterial.color &&
        mat.backNormalMap === undefined;
      const assets = after.assets.length;
      const roundTrip = await decodeProject(
        new File([await zipProject(after)], 'normal.kaproj'),
        'normal.kaproj',
      );
      const persisted =
        roundTrip.materials.find((m: any) => m.id === mat.id).normalMap.assetId === imported.assetId &&
        roundTrip.assets[0].dataUrl === after.assets[0].dataUrl;
      const readiness = inspectReadiness(after);
      const assetInspected = readiness.assetInspections.some(
        (a: any) => a.assetId === imported.assetId && a.status === 'structure-verified',
      );
      await engine.execute('kap_history_undo', { projectId });
      const undone =
        engine.getProject(projectId).assets.length === 0 &&
        engine.getProject(projectId).parts[0].materialId === originalMaterialId;
      await engine.execute('kap_history_redo', { projectId });
      let rejected = '';
      try {
        await applyNormalMapFileToPart(projectId, one.id, new File(['broken'], 'bad.png'), 'front', execute);
      } catch (e: any) {
        rejected = e.code;
      }
      await engine.execute('kap_part_update', { projectId, partId: one.id, changes: { locked: true } });
      let locked = '';
      try {
        await applyNormalMapFileToPart(projectId, one.id, file, 'back', execute);
      } catch (e: any) {
        locked = e.code;
      }
      await engine.execute('kap_part_update', { projectId, partId: one.id, changes: { locked: false } });
      await engine.execute('kap_part_update', { projectId, partId: one.id, changes: { flipPrint: true } });
      const backImport = await applyNormalMapFileToPart(projectId, one.id, file, 'back', execute, {
        source: 'height',
      });
      const physicalBack = (
        await engine.execute('kap_part_normal_get', { projectId, partId: one.id, side: 'back' })
      ).settings;
      const countBeforeRace = engine.getProject(projectId).assets.length;
      let stale = '';
      try {
        await applyNormalMapFileToPart(projectId, one.id, file, 'front', async (name: string, args: any) => {
          if (name === 'kap_batch') {
            await engine.execute('kap_part_update', {
              projectId,
              partId: two.id,
              changes: { name: '同时发生的编辑' },
            });
          }
          return engine.execute(name, args);
        });
      } catch (e: any) {
        stale = e.code;
      }
      return {
        imported,
        assets,
        sharedUntouched,
        sourcePreserved,
        persisted,
        assetInspected,
        undone,
        rejected,
        locked,
        physicalBack,
        backAsset: backImport.assetId,
        stale,
        noOrphans: engine.getProject(projectId).assets.length === countBeforeRace,
      };
    });
    assert.equal(result.assets, 1);
    assert.ok(result.imported.materialId);
    assert.ok(result.sharedUntouched);
    assert.ok(result.sourcePreserved);
    assert.ok(result.persisted);
    assert.ok(result.assetInspected);
    assert.ok(result.undone);
    assert.equal(result.rejected, 'INVALID_ASSET');
    assert.equal(result.locked, 'LOCKED');
    assert.equal(result.physicalBack.source, 'height');
    assert.equal(result.physicalBack.assetId, result.backAsset);
    assert.equal(result.stale, 'REVISION_CONFLICT');
    assert.ok(result.noOrphans);
  } finally {
    await browser.close();
    await server.close();
  }
});
