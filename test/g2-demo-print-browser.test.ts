import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { startBrowserTestServer } from './render-browser-harness';
import { bom } from '../src/io/project';
import { sheetSVG, sheetDXF } from '../src/manufacturing/model';
import { sheetAI } from '../src/manufacturing/illustrator';
import { sheetPathSVG } from '../src/manufacturing/path-export';

test(
  'five actual staged board samples render every same-stock front/back TIFF and PDF without changing physical production gate',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'g2-design-print',
      '/__g2_design_print',
      '<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      for (const kind of ['internal', 'rack', 'planetary', 'fourbar', 'cam']) {
        const page = await browser.newPage();
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
        await page.addInitScript('globalThis.__name=(value)=>value');
        await page.goto(server.url);
        const data = await page.evaluate(async (kind) => {
          const enginePath = '/src/core/engine.ts';
          const demoPath = '/src/io/g2-demo.ts';
          const documentationPath = '/src/io/g2-design-documents.ts';
          const modelPath = '/src/manufacturing/model.ts';
          const printPath = '/src/manufacturing/export-production.ts';
          const preflightPath = '/src/manufacturing/preflight.ts';
          const { EditorEngine } = await import(enginePath);
          const { createG2MechanismDemo } = await import(demoPath);
          const { g2DemoDocumentationHTML } = await import(documentationPath);
          const { packSheets, getPrintLabels } = await import(modelPath);
          const { renderPrintPDF, productionSheetManifest } = await import(printPath);
          const { inspectProduction } = await import(preflightPath);
          const engine = new EditorEngine();
          const demo = await createG2MechanismDemo(engine, kind);
          const project = engine.getProject(demo.projectId);
          project.layout = packSheets(project);
          const labels = getPrintLabels(project, project.layout);
          if (labels.diagnostics.length) {
            throw new Error(JSON.stringify(labels.diagnostics));
          }
          const before = JSON.stringify(project);
          const files: Record<string, string> = {};
          const base64 = async (value: Blob | string | Uint8Array) => {
            const bytes =
              typeof value === 'string'
                ? new TextEncoder().encode(value)
                : value instanceof Blob
                  ? new Uint8Array(await value.arrayBuffer())
                  : value;
            let binary = '';
            for (let start = 0; start < bytes.length; start += 16384) {
              binary += String.fromCharCode(...bytes.subarray(start, start + 16384));
            }
            return btoa(binary);
          };
          const manifest = productionSheetManifest(project);
          for (const stockId of new Set(manifest.map((entry: any) => entry.stockId))) {
            const group = manifest.filter((entry: any) => entry.stockId === stockId);
            const sheets = group.map((entry: any) => entry.sheet);
            for (const side of ['front', 'back']) {
              files[side === 'front' ? group[0].frontPDF : group[0].backPDF] = await base64(
                await renderPrintPDF(
                  project,
                  labels.labels,
                  side,
                  sheets,
                  async (path: string, data: Blob | string | Uint8Array) => {
                    files[path] = await base64(data);
                  },
                  () => {},
                ),
              );
            }
          }
          const gate = await inspectProduction(project);
          return {
            kind,
            project,
            sourceIds: demo.sourceIds,
            documentation: demo.documentation,
            partCount: project.parts.length,
            stageCount: demo.stageCount,
            assembly: demo.assembly,
            manifest,
            labels: labels.labels,
            unchanged: JSON.stringify(project) === before,
            construction: gate.assembly?.mechanics?.[0],
            gate: {
              valid: gate.valid,
              physics: gate.physics,
              diagnostics: gate.diagnostics.filter((diagnostic: any) => diagnostic.severity === 'error'),
            },
            files,
            html: g2DemoDocumentationHTML(project, demo.documentation),
          };
        }, kind);
        assert.deepEqual(errors, []);
        assert.equal(data.assembly.status, 'passed');
        assert.equal(data.unchanged, true);
        assert.equal(data.gate.valid, false);
        assert.equal(data.gate.physics, null);
        assert.ok(
          data.gate.diagnostics.some(
            (diagnostic: any) => diagnostic.code === 'MECHANISM_LOAD_CHECK_UNAVAILABLE',
          ),
        );
        assert.equal(data.labels.length, data.partCount);
        assert.equal(data.construction?.status, 'passed', JSON.stringify(data.construction?.diagnostics));
        const directory = join(process.cwd(), 'tmp', 'g2-design-production', kind, 'browser-evidence');
        await mkdir(directory, { recursive: true });
        for (const [path, binary] of Object.entries(data.files)) {
          const target = resolve(directory, path);
          assert.ok(target.startsWith(resolve(directory) + '\\'));
          await mkdir(resolve(target, '..'), { recursive: true });
          await writeFile(target, Buffer.from(binary, 'base64'));
        }
        await writeFile(join(directory, 'BOM.csv'), bom(data.project));
        await writeFile(join(directory, 'project.json'), JSON.stringify(data.project, null, 2));
        await writeFile(join(directory, 'design.html'), data.html);
        await writeFile(join(directory, 'design.json'), JSON.stringify(data.documentation, null, 2));
        for (const entry of data.manifest) {
          const prefix = resolve(directory, entry.directory, 'CUT');
          const svg = sheetSVG(data.project, data.project.layout, entry.sheet);
          const ai = sheetAI(data.project, data.project.layout, entry.sheet);
          const dxf = sheetDXF(data.project, data.project.layout, entry.sheet);
          await writeFile(prefix + '.svg', svg);
          await writeFile(prefix + '.ai', ai);
          await writeFile(prefix + '.dxf', dxf);
          await writeFile(prefix + '-cut.svg', sheetPathSVG(data.project, data.project.layout, entry.sheet));
          for (const placement of entry.placements) {
            assert.ok(svg.includes(placement.partId));
            assert.ok(ai.includes(placement.partId));
          }
        }
        await writeFile(
          join(directory, 'print-evidence.json'),
          JSON.stringify(
            { ...data, project: undefined, files: Object.keys(data.files), html: undefined },
            null,
            2,
          ),
        );
        await page.setContent(data.html);
        await page.setViewportSize({ width: 1100, height: 840 });
        await page.screenshot({ path: join(directory, 'design-top.png') });
        await page.locator('h2').filter({ hasText: '真实胶接位置核对' }).scrollIntoViewIfNeeded();
        await page.screenshot({ path: join(directory, 'design-glue.png') });
        await page.close();
        const python =
          'C:/Users/Aa196/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe';
        const audit = spawnSync(python, ['test/helpers/g2-print-audit.py', directory], {
          encoding: 'utf8',
          windowsHide: true,
          maxBuffer: 1024 * 1024,
        });
        assert.equal(audit.status, 0, audit.stdout + audit.stderr);
      }
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
