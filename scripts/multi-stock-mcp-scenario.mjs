import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';

export async function verifyMultiStock({ call, page, check, runDir }) {
  const { projectId } = await call('kap_project_create', { name: '多板材分组生产验收' });
  const invoke = (name, args = {}, error) => call(name, { projectId, ...args }, error);
  await invoke('kap_stock_update', {
    stockId: null,
    changes: {
      name: 'S-PAPER · 2mm 灰板',
      manufacturing: {
        process: 'die-cut',
        materialThickness: 2,
        sheetWidth: 210,
        sheetHeight: 297,
        margin: 8,
        bleed: 2,
        kerf: 0,
        printDpi: 150,
        duplexFlip: 'long-edge',
      },
    },
  });
  const wood = await invoke('kap_stock_create', {
    name: 'S-WOOD · 3mm 桦木',
    manufacturing: {
      materialThickness: 3,
      process: 'laser',
      kerf: 0.2,
      sheetWidth: 420,
      sheetHeight: 297,
      printDpi: 100,
      margin: 10,
      bleed: 1,
      duplexFlip: 'long-edge',
      labelFontSizeMm: 3.5,
    },
  });
  const spare = await invoke('kap_stock_create', { name: '未使用的备用板' });
  await invoke('kap_stock_delete', { stockId: spare.id });
  assert.equal(
    (await invoke('kap_stock_get', { stockId: wood.id })).stock.manufacturing.materialThickness,
    3,
  );
  assert.equal((await invoke('kap_stock_get', { stockId: null })).stock.manufacturing.materialThickness, 2);
  const appearance = await invoke('kap_material_create', {
    name: '共用红蓝印刷外观',
    type: 'paper',
    color: '#d6472b',
    backColor: '#285dbc',
  });
  const module = await invoke('kap_module_create', { name: '纸墙模块' });
  const base = await invoke('kap_part_create', {
    name: '3mm 木底座',
    code: 'MS-W01',
    stockId: wood.id,
    materialId: appearance.id,
    width: 100,
    height: 80,
    position: [0, 1.5, 0],
    rotation: [-90, 0, 0],
  });
  const wall = await invoke('kap_part_create', {
    name: '2mm 纸墙',
    code: 'MS-P01',
    moduleId: module.id,
    materialId: appearance.id,
    shape: 'polygon',
    outline: [
      [-30, 0],
      [30, 0],
      [30, 40],
      [-30, 40],
    ],
    position: [0, 3, 0],
  });
  await invoke('kap_stock_assign', { stockId: null, moduleId: module.id });
  await invoke('kap_joint_create', {
    name: '纸墙底边胶接木底座顶面',
    type: 'glue',
    partA: base.id,
    partB: wall.id,
    anchorA: [0, 0, 1.5],
    anchorB: [0, 0, 0],
    clearance: 0.15,
  });
  await invoke('kap_step_create', {
    name: '平放木底座',
    partIds: [base.id],
    direction: [0, 1, 0],
    distance: 60,
    duration: 1,
  });
  await invoke('kap_step_create', {
    name: '安装纸墙',
    partIds: [wall.id],
    direction: [0, 1, 0],
    distance: 60,
    duration: 1,
  });
  await invoke('kap_physics_settings_set', { changes: { durationSec: 0.5 } });
  await invoke('kap_stock_delete', { stockId: wood.id }, 'INVALID_REFERENCE');
  const snapshot = (await invoke('kap_project_get')).project;
  assert.equal(snapshot.parts.find((part) => part.id === base.id).thickness, 3);
  assert.equal(snapshot.parts.find((part) => part.id === wall.id).thickness, 2);
  assert.equal(
    new Set(snapshot.parts.map((part) => part.materialId)).size,
    1,
    'visual appearance is independent of physical board',
  );
  const layout = (await invoke('kap_layout_pack')).layout;
  assert.equal(layout.sheetCount, 2);
  assert.deepEqual(new Set(layout.sheetStockIds), new Set([null, wood.id]));
  await invoke(
    'kap_layout_set',
    {
      placements: layout.placements.map((placement) => ({ ...placement, sheet: 0 })),
      sheetCount: 1,
      sheetStockIds: [wood.id],
    },
    'INVALID_LAYOUT',
  );
  const preflight = await invoke('kap_production_preflight');
  assert.equal(preflight.valid, true, JSON.stringify(preflight.diagnostics));
  const output = path.join(runDir, 'multi-stock-production.zip');
  await invoke('kap_export_production', { outputPath: output, includeTutorial: true });
  const zip = await JSZip.loadAsync(await fs.readFile(output), { checkCRC32: true });
  const index = JSON.parse(await zip.file('stock-index.json').async('string'));
  const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
  assert.equal(index.stocks.length, 2);
  assert.equal(index.grouped, true);
  assert.equal(
    zip.file('print-front.pdf'),
    null,
    'mixed boards must not be merged into an ambiguous root PDF',
  );
  assert.equal(zip.file('print-back.pdf'), null);
  assert.equal(new Set(index.stocks.map((stock) => stock.folder)).size, 2);
  assert.ok(index.stocks.every((stock) => stock.folder.startsWith('stocks/')));
  const dimension = (buffer) => {
    const match = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(buffer.toString('latin1'));
    assert.ok(match, 'PDF lacks MediaBox');
    return [(+match[1] * 25.4) / 72, (+match[2] * 25.4) / 72];
  };
  for (const stock of index.stocks) {
    const isWood = stock.stockId === wood.id;
    const expected = isWood ? [420, 297] : [210, 297];
    const ownCode = isWood ? 'MS-W01' : 'MS-P01';
    const otherCode = isWood ? 'MS-P01' : 'MS-W01';
    assert.equal(stock.sheetCount, 1);
    assert.equal(stock.partCount, 1);
    assert.equal(stock.materialThickness, isWood ? 3 : 2);
    assert.equal(stock.process, isWood ? 'laser' : 'die-cut');
    for (const name of [stock.frontPDF, stock.backPDF, stock.bom, stock.manufacturing, stock.calibration]) {
      assert.ok(zip.file(name), name);
    }
    for (const name of [stock.frontPDF, stock.backPDF]) {
      const bytes = await zip.file(name).async('nodebuffer');
      assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
      dimension(bytes).forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 0.03));
    }
    const bom = await zip.file(stock.bom).async('string');
    assert.ok(bom.includes(ownCode));
    assert.ok(!bom.includes(otherCode));
    const sheet = manifest.sheets.find((sheet) => sheet.stockId === stock.stockId);
    assert.equal(sheet.localPage, 1);
    assert.equal(sheet.backFlipAxis, isWood ? 'y' : 'x');
    assert.equal(sheet.dpi, isWood ? 100 : 150);
    const cut = await zip.file(sheet.directory + '/CUT.svg').async('string');
    assert.ok(cut.includes(`width="${expected[0]}mm"`));
    assert.ok(cut.includes(isWood ? base.id : wall.id));
    assert.ok(!cut.includes(isWood ? wall.id : base.id));
    assert.ok(zip.file(sheet.directory + '/CUT.dxf'));
    const ai = await zip.file(sheet.cutAI).async('string');
    assert.ok(ai.startsWith('%!PS-Adobe-3.0 EPSF-3.0'));
    assert.ok(ai.includes('(CUT) Ln'));
    assert.ok(ai.includes(`%%KaPluginSheetMM: ${expected[0]} ${expected[1]}`));
    for (const tiff of [sheet.frontTIFF, sheet.backTIFF]) {
      const bytes = await zip.file(tiff).async('nodebuffer');
      assert.equal(bytes.subarray(0, 4).toString('hex'), '49492a00');
      assert.ok(bytes.length > 200);
    }
    assert.equal(sheet.formats.cdr.supported, true);
    assert.equal(sheet.formats.cdr.native, false);
    const cdr = await zip.file(sheet.cutCDR).async('nodebuffer');
    assert.equal(cdr.toString('ascii', 0, 4), 'RIFF');
    assert.equal(cdr.toString('ascii', 8, 12), 'CDRX');
    assert.equal(cdr.readUInt32LE(4) + 8, cdr.length);
    assert.ok((await zip.file(stock.calibration).async('string')).includes(`t=${isWood ? 3 : 2}`));
  }
  assert.ok(zip.file('BOM.csv'));
  assert.ok(zip.file('stock-BOM.csv'));
  assert.ok(zip.file('tutorial/assembly.pdf'));
  const standaloneAI = path.join(runDir, 'standalone-laser-sheet.ai');
  const aiOutput = await invoke('kap_export_sheet', {
    sheet: layout.sheetStockIds.indexOf(wood.id),
    format: 'ai',
    outputPath: standaloneAI,
  });
  assert.equal(aiOutput.path, standaloneAI);
  assert.ok((await fs.readFile(standaloneAI, 'utf8')).startsWith('%!PS-Adobe-3.0 EPSF-3.0'));
  // Artwork edits keep placements but make their revision stale. The actual UI
  // export refresh must retain the stock mapping when revalidating that layout.
  await invoke('kap_part_update', { partId: wall.id, changes: { notes: '在各自板材文件夹中生产' } });
  const uiOutput = path.join(runDir, 'multi-stock-ui-production.zip');
  await page.evaluate((filename) => {
    window.__stockChooser = window.kapHostChooseSave;
    window.kapHostChooseSave = async (_name, id) =>
      window.dispatchEvent(new CustomEvent('kap-host-save-result', { detail: { id, path: filename } }));
  }, uiOutput);
  try {
    await page.locator('.document-bar [data-action="production-export"]').click();
    await page.waitForFunction(
      () =>
        document.querySelector('#toast')?.textContent?.includes('生产包已导出') ||
        document.querySelector('#toast')?.textContent?.includes('生产包已保存'),
      undefined,
      { timeout: 60000 },
    );
    const uiZip = await JSZip.loadAsync(await fs.readFile(uiOutput), { checkCRC32: true });
    const uiIndex = JSON.parse(await uiZip.file('stock-index.json').async('string'));
    assert.deepEqual(new Set(uiIndex.stocks.map((stock) => stock.stockId)), new Set([null, wood.id]));
    assert.equal(uiZip.file('print-front.pdf'), null);
  } finally {
    await page.evaluate(() => {
      window.kapHostChooseSave = window.__stockChooser;
      delete window.__stockChooser;
    });
  }
  const saved = path.join(runDir, 'multi-stock.kaproj');
  await invoke('kap_project_save', { outputPath: saved });
  const before = (await invoke('kap_project_get')).project;
  await page.locator('[data-right="production"]').click();
  await page.screenshot({ path: path.join(runDir, 'multi-stock-native.png') });
  await invoke('kap_project_close');
  await call('kap_project_open', { inputPath: saved });
  const after = (await invoke('kap_project_get')).project;
  assert.deepEqual(
    after,
    before,
    'stocks, page mappings, geometry and artwork must survive native save/open',
  );
  check(
    'One MCP-built toy uses 2mm A4 die-cut board and 3mm A3 laser wood; preflight passes and distinct stock folders contain four independent PDFs, matching CUT/BOM/calibration',
    {
      projectId,
      woodStockId: wood.id,
      output,
      projectPath: saved,
      folders: index.stocks.map((stock) => ({
        id: stock.stockId,
        name: stock.stockName,
        folder: stock.folder,
        frontPDF: stock.frontPDF,
        backPDF: stock.backPDF,
      })),
    },
  );
  await invoke('kap_project_close');
}
