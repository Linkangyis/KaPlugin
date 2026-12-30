import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

test(
  'default Edge validates actual cam default/named stock source and keeps every cut sheet separated',
  { timeout: 120000 },
  async () => {
    const files = [
      'src/mechanics/actual-board-stock.ts',
      'src/mechanics/g2-cam-physical-preparation.ts',
      'src/mechanics/g2-construction.ts',
    ];
    const hashes = async () =>
      Object.fromEntries(
        await Promise.all(
          files.map(async (path) => [
            path,
            createHash('sha256')
              .update(await readFile(path))
              .digest('hex'),
          ]),
        ),
      );
    const sourceHashes = await hashes();
    const bundle = await build({
      stdin: {
        contents: `import {getG2DesignPrototype} from './src/io/g2-demo'; import {prepareCamPhysicalMechanism,isCamPhysicalPreparationCurrent} from './src/mechanics/g2-cam-physical-preparation'; import {packSheets,sheetSVG} from './src/manufacturing/model'; import {getDiagnosticEvents} from './src/diagnostics/client-log'; globalThis.stockTest={getG2DesignPrototype,prepareCamPhysicalMechanism,isCamPhysicalPreparationCurrent,packSheets,sheetSVG,getDiagnosticEvents};`,
        resolveDir: process.cwd(),
      },
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      write: false,
    });
    const javascript = bundle.outputFiles[0].contents;
    const server = createServer((req, res) => {
      res.setHeader('Content-Type', req.url === '/entry.js' ? 'text/javascript' : 'text/html');
      res.end(
        req.url === '/entry.js'
          ? javascript
          : '<!doctype html><html><body>Actual source stock check<script type="module" src="/entry.js"></script></body></html>',
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const browser = await chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
      page.on('console', (message) => {
        if (message.text().startsWith('STOCK_PHASE ')) {
          console.log(message.text());
        }
      });
      await page.addInitScript('globalThis.__name = value => value;');
      await page.goto('http://127.0.0.1:' + (server.address() as any).port + '/');
      await page.waitForFunction(() => Boolean((window as any).stockTest));
      const result = await page.evaluate(async () => {
        const api = (window as any).stockTest;
        console.log('STOCK_PHASE source');
        const project = await api.getG2DesignPrototype('cam');
        const stock = project.stocks[0];
        project.manufacturing = structuredClone(stock.manufacturing);
        project.settings.defaultThickness = stock.manufacturing.materialThickness;
        const useDefault = (value: any) => {
          if (!value || typeof value !== 'object') {
            return;
          }
          for (const key of Object.keys(value)) {
            if (key === 'stockId' && value[key] === stock.id) {
              value[key] = null;
            } else {
              useDefault(value[key]);
            }
          }
        };
        useDefault(project.parts);
        useDefault(project.mechanics);
        project.parts.find((part: any) => part.id === 'CAM-GROUND').stockId = stock.id;
        delete project.parts.find((part: any) => part.id === 'CAM-FREE-WHEEL').stockId;
        const before = JSON.stringify(project);
        const source = await api.prepareCamPhysicalMechanism(project, project.mechanics.mechanisms[0].id, {
          driveReaction: 'frame',
        });
        if (source.status !== 'ready') {
          return {
            status: source.status,
            code: source.code,
            reason: source.reason,
            construction: source.construction,
            logs: api.getDiagnosticEvents(),
          };
        }
        console.log('STOCK_PHASE packing');
        const layout = api.packSheets(project);
        const sheets = Array.from({ length: layout.sheetCount }, (_, sheet) => ({
          stockId: layout.sheetStockIds[sheet],
          svg: api.sheetSVG(project, layout, sheet),
          partIds: layout.placements
            .filter((placement: any) => placement.sheet === sheet)
            .map((placement: any) => placement.partId),
        }));
        const current = api.isCamPhysicalPreparationCurrent(project, source);
        const changed = structuredClone(project);
        changed.manufacturing.kerf += 0.01;
        const staleRejected = !api.isCamPhysicalPreparationCurrent(changed, source);
        const missing = structuredClone(project);
        missing.stocks = [];
        const rejected = await api.prepareCamPhysicalMechanism(missing, source.mechanismId, {
          driveReaction: 'frame',
          construction: source.construction,
        });
        return {
          status: source.status,
          physicalPassed: source.physicalPassed,
          sourceDigest: source.sourceDigest,
          partSources: source.construction.partSources,
          sourcePartIds: source.sourcePartIds,
          stockId: stock.id,
          parts: project.parts.map((part: any) => ({
            id: part.id,
            stockId: part.stockId ?? null,
            thickness: part.thickness,
          })),
          layout,
          sheets,
          current,
          staleRejected,
          missingRejected: { status: rejected.status, code: rejected.code },
          sourceUnchanged: JSON.stringify(project) === before,
          logs: api.getDiagnosticEvents(),
        };
      });
      await mkdir('tmp/actual-board-stock', { recursive: true });
      await writeFile(
        'tmp/actual-board-stock/cam-default-edge.json',
        JSON.stringify(
          {
            environment: 'Static browser bundle, default Edge JavaScript, sandbox enabled',
            browser: browser.version(),
            sourceHashes,
            errors,
            ...result,
          },
          null,
          2,
        ),
      );
      assert.equal(result.status, 'ready', JSON.stringify(result));
      assert.equal(result.physicalPassed, false);
      assert.equal(result.sourcePartIds!.length, 38);
      assert.equal(result.partSources!.filter((part: any) => part.stockId === null).length, 37);
      assert.equal(result.partSources!.filter((part: any) => part.stockId === result.stockId).length, 1);
      assert.equal(result.layout!.placements.length, 38);
      assert.deepEqual([...new Set(result.layout!.sheetStockIds)].sort(), [null, result.stockId].sort());
      for (const sheet of result.sheets!) {
        assert.ok(sheet.svg.includes('Stock ' + (sheet.stockId ?? 'default')));
        assert.ok(sheet.partIds.length > 0);
        for (const id of sheet.partIds) {
          assert.equal(result.parts!.find((part: any) => part.id === id)!.stockId, sheet.stockId);
        }
      }
      assert.equal(result.current, true);
      assert.equal(result.staleRejected, true);
      assert.deepEqual(result.missingRejected, { status: 'failed', code: 'CAM_PHYSICAL_STOCK_INVALID' });
      assert.equal(result.sourceUnchanged, true);
      assert.deepEqual(errors, []);
      assert.deepEqual(await hashes(), sourceHashes);
    } finally {
      await browser.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);
