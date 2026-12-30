import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject } from '../src/core/defaults';
import { bom } from '../src/io/project';
import { getPrintLabels, packSheets } from '../src/manufacturing/model';
import {
  productionPrintLabels,
  productionReadme,
  productionSheetManifest,
  productionStockUsage,
  stockBOM,
} from '../src/manufacturing/export-production';
import { inspectProduction } from '../src/manufacturing/preflight';
import { mixedStockFixture } from './fixtures/mixed-stock';

test('mixed-stock product has physically valid contacting parts and completes all production checks', async () => {
  const project = mixedStockFixture();
  const before = JSON.stringify(project);
  const report = await inspectProduction(project);
  assert.equal(report.valid, true, JSON.stringify(report.diagnostics));
  assert.equal(report.assembly?.connections?.validJoints.length, 1);
  assert.equal(report.assembly?.solids?.status, 'passed');
  assert.equal(report.physics?.rigidBodyCount, 1);
  assert.equal(report.physics?.passed, true);
  assert.equal(JSON.stringify(project), before);
});

test('independent stock folders explicitly map global sheets to local PDF pages and physical settings', () => {
  const project = mixedStockFixture();
  const sheets = productionSheetManifest(project);
  const stocks = productionStockUsage(project);
  assert.equal(sheets.length, 2);
  const paper = sheets.find((sheet) => sheet.stockId === 'paper-A4')!;
  const wood = sheets.find((sheet) => sheet.stockId === 'wood-A3')!;
  assert.deepEqual(
    [
      paper.sheetWidth,
      paper.sheetHeight,
      paper.materialThickness,
      paper.dpi,
      paper.backFlipAxis,
      paper.kerfMm,
    ],
    [210, 297, 2, 150, 'x', 0],
  );
  assert.deepEqual(
    [wood.sheetWidth, wood.sheetHeight, wood.materialThickness, wood.dpi, wood.backFlipAxis, wood.kerfMm],
    [420, 297, 3, 100, 'y', 0.2],
  );
  assert.equal(paper.localPage, 1);
  assert.equal(wood.localPage, 1);
  assert.notEqual(paper.frontPDF, wood.frontPDF);
  assert.match(paper.frontPDF, /^stocks\/stock-paper-A4\/print-front.pdf$/);
  assert.match(wood.directory, /^stocks\/stock-wood-A3\/sheets\/\d{3}$/);
  assert.deepEqual(stocks.map((stock) => stock.partCount).sort(), [1, 1]);
  assert.equal(stocks.find((stock) => stock.stockId === 'wood-A3')!.partAreaMm2, 8000);
  assert.equal(stocks.find((stock) => stock.stockId === 'paper-A4')!.purchasedAreaMm2, 210 * 297);
  assert.ok(stockBOM(project).includes('stock-paper-A4/print-front.pdf'));
  assert.ok(productionReadme(project).includes('根目录不另生成混合板材PDF'));
});

test('BOM separates actual physical stock from a shared visual material and labels use own sheet flip', () => {
  const project = mixedStockFixture();
  const csv = bom(project);
  assert.ok(csv.includes('"实体材料"'));
  assert.ok(csv.includes('"板材 ID（空为默认）"'));
  assert.ok(csv.includes('"外观材质"'));
  assert.match(csv, /"wood-A3","桦木 3mm A3",3|"wood-A3","桦木 3mm A3","3"/);
  assert.equal(csv.split('共同外观：红正蓝背').length - 1, 2);
  const labels = getPrintLabels(project, project.layout!).labels;
  const report = productionPrintLabels(project, labels);
  for (const label of report.labels) {
    const sheet = productionSheetManifest(project)[label.sheet];
    const [x, y] = label.front.centerMm;
    assert.deepEqual(
      label.back.centerMm,
      sheet.backFlipAxis === 'x' ? [sheet.sheetWidth - x, y] : [x, sheet.sheetHeight - y],
    );
    assert.equal(label.fontSizeMm, sheet.partLabels.fontSizeMm);
  }
});

test('legacy default projects keep the established root production file names', () => {
  const project = createProject();
  project.parts = [structuredClone(mixedStockFixture().parts[1])];
  project.parts[0].materialId = project.materials[0].id;
  delete project.parts[0].stockId;
  project.layout = packSheets(project);
  const sheet = productionSheetManifest(project)[0];
  const stock = productionStockUsage(project)[0];
  assert.equal(sheet.directory, 'sheets/001');
  assert.equal(sheet.frontPDF, 'print-front.pdf');
  assert.equal(stock.calibration, 'calibration.svg');
  assert.equal(stock.folder, '');
});

test('imported stock IDs cannot create unsafe, overlong or case-colliding Windows folders', () => {
  for (const ids of [
    ['a/b', 'a?b'],
    ['Card', 'card'],
    ['..\\'.repeat(70), 'CON'],
    ['default', '默认板材'.repeat(50)],
  ]) {
    const project = mixedStockFixture();
    project.stocks!.forEach((stock, i) => {
      const previous = stock.id;
      stock.id = ids[i];
      for (const part of project.parts) {
        if (part.stockId === previous) {
          part.stockId = stock.id;
        }
      }
    });
    project.layout = packSheets(project);
    const stocks = productionStockUsage(project);
    assert.notEqual(stocks[0].folder.toLowerCase(), stocks[1].folder.toLowerCase());
    for (const stock of stocks) {
      assert.match(stock.folder, /^stocks\/stock-[A-Za-z0-9_-]+$/);
      assert.ok(stock.folder.length < 90);
    }
  }
});
