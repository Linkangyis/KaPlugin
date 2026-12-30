import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import JSZip from 'jszip';
import { startBrowserTestServer } from './render-browser-harness';

test('real mixed-stock production ZIP separates factory PDFs, cutting, previews, BOM and calibration by stock', async () => {
  const server = await startBrowserTestServer(
    'mixed-stock-export',
    '/mixed-stock-export',
    '<!doctype html><html><body>Mixed stock export</body></html>',
  );
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto(server.url);
    await page.addScriptTag({ url: server.origin + '/node_modules/jszip/dist/jszip.min.js' });
    const downloaded = page.waitForEvent('download', {});
    const result = await page.evaluate(async () => {
      const fixturePath = '/test/fixtures/mixed-stock.ts';
      const exportPath = '/src/manufacturing/export-production.ts';
      const modelPath = '/src/manufacturing/model.ts';
      const { mixedStockFixture } = await import(fixturePath);
      const { exportProduction, duplexPoint } = await import(exportPath);
      const { box, placementPoint } = await import(modelPath);
      const project = mixedStockFixture();
      const before = JSON.stringify(project);
      const progress: string[] = [];
      const exported = await exportProduction(project, { includeTutorial: false }, (text: string) =>
        progress.push(text),
      );
      const zip = await (window as any).JSZip.loadAsync(await exported.blob.arrayBuffer());
      const manifest: any = exported.manifest;
      const samples: any[] = [];
      for (const sheet of manifest.sheets) {
        for (const side of ['front', 'back']) {
          const png = await zip.file(`${sheet.directory}/print-${side}-preview.png`).async('uint8array');
          const bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' }));
          const canvas = document.createElement('canvas');
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          const ctx = canvas.getContext('2d')!;
          ctx.drawImage(bitmap, 0, 0);
          bitmap.close();
          const placement = sheet.placements[0];
          const part = project.parts.find((part: any) => part.id === placement.partId);
          const b = box(part);
          const [x, y] = duplexPoint(
            placementPoint(part, placement, [b.x + b.w / 2, b.y + b.h / 2]),
            sheet.settings,
            side,
          );
          const color = [
            ...ctx.getImageData(
              Math.floor((x / sheet.sheetWidth) * canvas.width),
              Math.floor((y / sheet.sheetHeight) * canvas.height),
              1,
              1,
            ).data,
          ];
          samples.push({ stockId: sheet.stockId, side, color, width: canvas.width, height: canvas.height });
          canvas.width = canvas.height = 1;
        }
      }
      const url = URL.createObjectURL(exported.blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'mixed-stock-production.zip';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return {
        unchanged: JSON.stringify(project) === before,
        samples,
        progress,
        diagnosticErrors: exported.diagnostics.filter((d: any) => d.severity === 'error'),
      };
    });
    const download = await downloaded;
    const output = path.resolve(
      'tmp/mixed-stock-production',
      new Date().toISOString().replaceAll(/[:.]/g, '-') + '-production.zip',
    );
    await fs.mkdir(path.dirname(output), { recursive: true });
    await download.saveAs(output);
    const zip = await JSZip.loadAsync(await fs.readFile(output));
    const index = JSON.parse(await zip.file('stock-index.json')!.async('string'));
    assert.equal(zip.file('print-front.pdf'), null);
    assert.equal(zip.file('print-back.pdf'), null);
    assert.equal(index.grouped, true);
    assert.equal(index.stocks.length, 2);
    assert.equal(index.sheets.length, 2);
    for (const stock of index.stocks) {
      const paper = stock.stockId === 'paper-A4';
      const expectedWidth = paper ? 210 : 420;
      const expectedHeight = 297;
      for (const side of ['front', 'back']) {
        const pdf = await zip.file(stock[side === 'front' ? 'frontPDF' : 'backPDF'])!.async('string');
        const mediaBox = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)/.exec(pdf);
        assert.ok(mediaBox, 'PDF has real dimensions');
        assert.ok(Math.abs((Number(mediaBox[1]) * 25.4) / 72 - expectedWidth) < 0.01);
        assert.ok(Math.abs((Number(mediaBox[2]) * 25.4) / 72 - expectedHeight) < 0.01);
        assert.equal((pdf.match(/\/Type\s*\/Page\b/g) || []).length, 1);
        // Embedded rasters, not just manifest values, use each stock's DPI.
        assert.match(
          pdf,
          new RegExp(`/Width ${Math.ceil((expectedWidth / 25.4) * stock.settings.printDpi)}\\b`),
        );
        assert.match(
          pdf,
          new RegExp(`/Height ${Math.ceil((expectedHeight / 25.4) * stock.settings.printDpi)}\\b`),
        );
      }
      const csv = await zip.file(stock.bom)!.async('string');
      const manufacturing = JSON.parse(await zip.file(stock.manufacturing)!.async('string'));
      assert.equal(csv.split('\r\n').length, 2);
      assert.ok(csv.includes(paper ? 'P02' : 'P01'));
      assert.ok(!csv.includes(paper ? 'P01' : 'P02'));
      assert.equal(manufacturing.stockId, stock.stockId);
      assert.equal(manufacturing.settings.materialThickness, paper ? 2 : 3);
      assert.equal(manufacturing.sheets[0].localPage, 1);
      const sheet = index.sheets.find((sheet: any) => sheet.stockId === stock.stockId);
      const cut = await zip.file(`${sheet.directory}/CUT.svg`)!.async('string');
      assert.ok(cut.includes(`width="${expectedWidth}mm"`));
      assert.ok(cut.includes('height="297mm"'));
      assert.ok(zip.file(`${sheet.directory}/CUT.dxf`));
      assert.ok(cut.includes(paper ? 'paper-wall' : 'wood-base'));
      assert.ok(!cut.includes(paper ? 'wood-base' : 'paper-wall'));
      const calibration = await zip.file(stock.calibration)!.async('string');
      assert.ok(calibration.includes(`t=${paper ? 2 : 3}`));
    }
    assert.equal(result.unchanged, true);
    assert.deepEqual(result.diagnosticErrors, []);
    assert.deepEqual(errors, []);
    assert.equal(result.samples.length, 4);
    for (const sample of result.samples) {
      const [r, , b, a] = sample.color;
      assert.equal(a, 255);
      assert.ok(sample.side === 'front' ? r > b + 30 : b > r + 30, JSON.stringify(sample));
      assert.ok(
        Math.abs(sample.width / sample.height - (sample.stockId === 'paper-A4' ? 210 / 297 : 420 / 297)) <
          0.002,
      );
    }
    const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'));
    assert.equal(manifest.process, 'mixed');
    assert.equal(new Set(manifest.files.map((file: any) => file.path)).size, manifest.files.length);
    assert.ok(result.progress.some((message) => message.includes('独立生产文件')));
  } finally {
    await browser.close();
    await server.close();
  }
});
