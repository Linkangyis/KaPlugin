import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, type Browser } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'production ZIP keeps artwork intact and places upright matching piece IDs outside print bleed on both sides',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'production',
      '/__production_test',
      '<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('response', (response) => {
        if (response.status() >= 400) {
          console.error('production HTTP', response.status(), response.url());
        }
      });
      page.on('requestfailed', (request) =>
        console.error('production request failed', request.failure()?.errorText, request.url()),
      );
      await page.goto(server.url);
      await page.addScriptTag({ url: `${server.origin}/node_modules/jszip/dist/jszip.min.js` });
      const results = await page.evaluate(async () => {
        const exportPath = '/src/manufacturing/export-production.ts';
        const modelPath = '/src/manufacturing/model.ts';
        const projectPath = '/src/io/project.ts';
        const assemblyPath = '/src/manufacturing/assembly-inspection.ts';
        const readinessPath = '/src/manufacturing/readiness-inspection.ts';
        const { exportProduction } = await import(exportPath);
        const { DEFAULT_MANUFACTURING } = await import(modelPath);
        const { decodeProject } = await import(projectPath);
        const { inspectAssembly } = await import(assemblyPath);
        const { inspectReadiness } = await import(readinessPath);
        const JSZip = (window as any).JSZip;
        const atlas = document.createElement('canvas');
        atlas.width = atlas.height = 100;
        const ctx = atlas.getContext('2d')!;
        for (const [color, x, y] of [
          ['#ff0000', 0, 0],
          ['#0000ff', 50, 0],
          ['#ffff00', 0, 50],
          ['#ff00ff', 50, 50],
        ] as const) {
          ctx.fillStyle = color;
          ctx.fillRect(x, y, 50, 50);
        }
        const frontUrl = atlas.toDataURL();
        for (const [color, x, y] of [
          ['#00ff00', 0, 0],
          ['#00ffff', 50, 0],
          ['#ff8000', 0, 50],
          ['#8000ff', 50, 50],
        ] as const) {
          ctx.fillStyle = color;
          ctx.fillRect(x, y, 50, 50);
        }
        const backUrl = atlas.toDataURL();
        const part = {
          id: 'A',
          code: 'A',
          name: '不对称缺角带孔板',
          outline: [
            [0, 0],
            [40, 0],
            [40, 25],
            [25, 25],
            [25, 15],
            [0, 15],
          ],
          holes: [
            [
              [5, 5],
              [12, 5],
              [12, 10],
              [5, 10],
            ],
          ],
          thickness: 2,
          position: [0, 1, 0],
          rotation: [-90, 0, 0],
          moduleId: null,
          materialId: 'material',
          visible: true,
          locked: false,
          notes: '',
        };
        const project: any = {
          schemaVersion: 1,
          id: 'production-test',
          name: '双面不对称配准',
          revision: 1,
          createdAt: '2026-09-29',
          updatedAt: '2026-09-29',
          settings: {
            units: 'mm',
            defaultThickness: 2,
            clearance: 0.15,
            gridSize: 5,
            snap: false,
            background: '#222222',
          },
          parts: [
            part,
            {
              ...structuredClone(part),
              id: 'B',
              code: 'B',
              position: [40, 1, 0],
              flipPrint: true,
              outline: [
                [0, 0],
                [16, 0],
                [16, 20],
                [0, 20],
              ],
              holes: [
                [
                  [7, 5],
                  [8, 5],
                  [8, 11],
                  [7, 11],
                ],
              ],
            },
            { ...structuredClone(part), id: 'C', code: 'C', position: [56, 1, 0] },
          ],
          modules: [],
          joints: [
            {
              id: 'glue-ab',
              name: 'A-B 边缘胶接',
              type: 'glue',
              partA: 'A',
              partB: 'B',
              anchorA: [40, 8, 0],
              anchorB: [0, 8, 0],
              clearance: 0.15,
              notes: '相邻边缘涂胶并固定',
            },
            {
              id: 'glue-bc',
              name: 'B-C 边缘胶接',
              type: 'glue',
              partA: 'B',
              partB: 'C',
              anchorA: [16, 8, 0],
              anchorB: [0, 8, 0],
              clearance: 0.15,
              notes: '相邻边缘涂胶并固定',
            },
          ],
          cameras: [],
          steps: [
            {
              id: 's',
              name: '全部安装',
              partIds: ['A', 'B', 'C'],
              direction: [0, 1, 0],
              distance: 30,
              duration: 2,
              notes: '',
              cameraId: null,
            },
          ],
          materials: [
            {
              id: 'material',
              name: '四色配准',
              type: 'image',
              color: '#ffffff',
              backColor: '#eeeeee',
              edgeColor: '#bbaabb',
              roughness: 1,
              textureAssetId: 'front',
              backTextureAssetId: 'back',
              textureScale: [1, 1],
              textureRotation: 0,
            },
          ],
          assets: [
            { id: 'front', name: 'front.png', mime: 'image/png', dataUrl: frontUrl },
            { id: 'back', name: 'back.png', mime: 'image/png', dataUrl: backUrl },
          ],
          manufacturing: {
            ...DEFAULT_MANUFACTURING,
            sheetWidth: 100,
            sheetHeight: 140,
            margin: 6,
            bleed: 1,
            spacing: 3,
            minFeature: 1,
            minBridge: 1,
            printDpi: 100,
          },
          layout: {
            placements: [
              { partId: 'A', sheet: 0, x: 12, y: 15, rotation: 0 },
              { partId: 'B', sheet: 0, x: 66, y: 15, rotation: 90 },
              { partId: 'C', sheet: 1, x: 22, y: 18, rotation: 90 },
            ],
            sheetCount: 2,
            sourceRevision: 1,
          },
        };
        const fixtureAssembly = inspectAssembly(project);
        const fixtureReadiness = inspectReadiness(project);
        project.parts.forEach((item: any, index: number) => {
          item.code = `P${String(index + 1).padStart(2, '0')}`;
        });
        const fixtureErrors = [...fixtureAssembly.diagnostics, ...fixtureReadiness.diagnostics].filter(
          (item) => item.severity === 'error',
        );
        if (!fixtureAssembly.passed || fixtureErrors.length) {
          throw new Error(`生产夹具检查失败：${JSON.stringify(fixtureErrors)}`);
        }
        const output: any[] = [];
        const helper = {
          async pixel(zip: any, path: string, point: number[], width: number, height: number) {
            const bytes = await zip.file(path).async('uint8array');
            const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
            const canvas = document.createElement('canvas');
            canvas.width = bitmap.width;
            canvas.height = bitmap.height;
            const context = canvas.getContext('2d')!;
            context.drawImage(bitmap, 0, 0);
            const value = [
              ...context.getImageData(
                Math.floor((point[0] / width) * bitmap.width),
                Math.floor((point[1] / height) * bitmap.height),
                1,
                1,
              ).data,
            ];
            bitmap.close();
            canvas.width = canvas.height = 1;
            return value;
          },
          async labelPixels(zip: any, label: any, side: 'front' | 'back', width: number, height: number) {
            const bytes = await zip
              .file(`sheets/${String(label.sheet + 1).padStart(3, '0')}/print-${side}-preview.png`)
              .async('uint8array');
            const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
            const actual = document.createElement('canvas');
            const expected = document.createElement('canvas');
            actual.width = expected.width = bitmap.width;
            actual.height = expected.height = bitmap.height;
            const a = actual.getContext('2d')!;
            const e = expected.getContext('2d')!;
            a.drawImage(bitmap, 0, 0);
            bitmap.close();
            const data = label[side];
            const bounds = data.boundsMm;
            const center = data.centerMm;
            const x = Math.max(0, Math.floor((bounds.x / width) * actual.width));
            const y = Math.max(0, Math.floor((bounds.y / height) * actual.height));
            const w = Math.min(
              actual.width - x,
              Math.ceil(((bounds.x + bounds.w) / width) * actual.width) - x,
            );
            const h = Math.min(
              actual.height - y,
              Math.ceil(((bounds.y + bounds.h) / height) * actual.height) - y,
            );
            const pixels = a.getImageData(x, y, w, h).data;
            const comparisons: any[] = [];
            for (const [scaleX, scaleY] of [
              [1, 1],
              [-1, 1],
              [1, -1],
            ]) {
              e.setTransform(1, 0, 0, 1, 0, 0);
              e.fillStyle = '#ffffff';
              e.fillRect(0, 0, expected.width, expected.height);
              e.setTransform(actual.width / width, 0, 0, actual.height / height, 0, 0);
              e.translate(center[0], center[1]);
              e.scale(scaleX, scaleY);
              e.fillStyle = '#202720';
              e.textAlign = 'center';
              e.textBaseline = 'middle';
              e.font = `${label.fontSizeMm}px Consolas, "Microsoft YaHei", monospace`;
              e.fillText(label.code, 0, 0);
              const reference = e.getImageData(x, y, w, h).data;
              let expectedInk = 0;
              let actualInk = 0;
              let difference = 0;
              for (let i = 0; i < pixels.length; i += 4) {
                const inkA = Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) < 128;
                const inkE = Math.max(reference[i], reference[i + 1], reference[i + 2]) < 128;
                if (inkA) {
                  actualInk++;
                }
                if (inkE) {
                  expectedInk++;
                }
                if (inkA !== inkE) {
                  difference++;
                }
              }
              comparisons.push({ actualInk, expectedInk, error: difference / Math.max(1, expectedInk) });
            }
            actual.width = actual.height = expected.width = expected.height = 1;
            return {
              code: label.code,
              side,
              upright: comparisons[0],
              mirrored: comparisons[1],
              upsideDown: comparisons[2],
            };
          },
          point(
            local: number[],
            rotation: number,
            x: number,
            y: number,
            w: number,
            h: number,
            pageW: number,
            pageH: number,
            side: string,
            axis: string,
          ) {
            const value = rotation === 90 ? [x + local[1], y + local[0]] : [x + local[0], y + h - local[1]];
            if (side === 'back') {
              value[axis === 'x' ? 0 : 1] = (axis === 'x' ? pageW : pageH) - value[axis === 'x' ? 0 : 1];
            }
            return value;
          },
        };
        for (const [width, height, flip, axis, dpi] of [
          [100, 140, 'long-edge', 'x', 100],
          [100, 140, 'short-edge', 'y', 100],
          [140, 100, 'long-edge', 'y', 100],
          [140, 100, 'short-edge', 'x', 100],
          [250, 180, 'short-edge', 'x', 300],
        ] as const) {
          Object.assign(project.manufacturing, {
            sheetWidth: width,
            sheetHeight: height,
            duplexFlip: flip,
            printDpi: dpi,
          });
          const before = JSON.stringify(project);
          const result = await exportProduction(project, { includeTutorial: false });
          const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
          const pdfFront = await zip.file('print-front.pdf').async('string');
          const pdfBack = await zip.file('print-back.pdf').async('string');
          const points: Record<string, number[]> = {};
          for (const side of ['front', 'back']) {
            points[side + 'Ink'] = await helper.pixel(
              zip,
              `sheets/001/print-${side}-preview.png`,
              helper.point([3, 12], 0, 12, 15, 40, 25, width, height, side, axis),
              width,
              height,
            );
            points[side + 'Hole'] = await helper.pixel(
              zip,
              `sheets/001/print-${side}-preview.png`,
              helper.point([8.5, 7.5], 0, 12, 15, 40, 25, width, height, side, axis),
              width,
              height,
            );
            points[side + 'Notch'] = await helper.pixel(
              zip,
              `sheets/001/print-${side}-preview.png`,
              helper.point([10, 21], 0, 12, 15, 40, 25, width, height, side, axis),
              width,
              height,
            );
            points[side + 'Rotated'] = await helper.pixel(
              zip,
              `sheets/002/print-${side}-preview.png`,
              helper.point([3, 12], 90, 22, 18, 40, 25, width, height, side, axis),
              width,
              height,
            );
            points[side + 'FlippedPrint'] = await helper.pixel(
              zip,
              `sheets/001/print-${side}-preview.png`,
              helper.point([3, 15], 90, 66, 15, 16, 20, width, height, side, axis),
              width,
              height,
            );
            points[side + 'BleedFilledSlot'] = await helper.pixel(
              zip,
              `sheets/001/print-${side}-preview.png`,
              helper.point([7.5, 8], 90, 66, 15, 16, 20, width, height, side, axis),
              width,
              height,
            );
          }
          const reopened = await decodeProject(
            new Blob([await zip.file('project.kaproj').async('uint8array')]),
            'project.kaproj',
          );
          const labelReport = JSON.parse(await zip.file('print-labels.json').async('string'));
          const labelPixels: any[] = [];
          if (dpi === 100) {
            for (const label of labelReport.labels) {
              for (const side of ['front', 'back'] as const) {
                labelPixels.push(await helper.labelPixels(zip, label, side, width, height));
              }
            }
          }
          const media = [...pdfFront.matchAll(/\/MediaBox\s*\[([^\]]+)\]/g)].map((match: any) =>
            match[1].trim().split(/\s+/).map(Number),
          );
          output.push({
            width,
            height,
            flip,
            dpi,
            axis: result.manifest.printing.backFlipAxis,
            pages: [...pdfFront.matchAll(/\/Type \/Page\b/g)].length,
            backPages: [...pdfBack.matchAll(/\/Type \/Page\b/g)].length,
            imageTiles: [...pdfFront.matchAll(/\/Subtype \/Image\b/g)].length,
            media,
            files: Object.keys(zip.files).filter((k) => !zip.files[k].dir),
            points,
            labelReport,
            labelPixels,
            unchanged: JSON.stringify(project) === before,
            roundTrip: JSON.stringify(reopened) === before,
            cut: await zip.file('sheets/001/CUT.svg').async('string'),
            manifest: result.manifest,
          });
          if (output.length === 1) {
            (window as any).__productionFront =
              'data:image/png;base64,' +
              (await zip.file('sheets/001/print-front-preview.png').async('base64'));
            (window as any).__productionBack =
              'data:image/png;base64,' +
              (await zip.file('sheets/001/print-back-preview.png').async('base64'));
          }
        }
        project.manufacturing.process = 'laser';
        project.manufacturing.kerf = 0.2;
        project.manufacturing.printDpi = 100;
        project.manufacturing.partLabels = false;
        const laserResult = await exportProduction(project);
        const laserZip = await JSZip.loadAsync(await laserResult.blob.arrayBuffer());
        const disabledPixels: any[] = [];
        for (const label of output[4].labelReport.labels) {
          for (const side of ['front', 'back'] as const) {
            disabledPixels.push(await helper.labelPixels(laserZip, label, side, 250, 180));
          }
        }
        return {
          cases: output,
          laser: {
            cut: await laserZip.file('sheets/001/CUT.svg').async('string'),
            dxf: await laserZip.file('sheets/001/CUT.dxf').async('string'),
            offset: laserResult.manifest.cutting.profileOffsetMm,
            tutorial: !!laserZip.file('tutorial/assembly.html') && !!laserZip.file('tutorial/assembly.pdf'),
            labels: JSON.parse(await laserZip.file('print-labels.json').async('string')),
            disabledPixels,
          },
        };
      });
      for (const result of results.cases) {
        assert.equal(result.pages, 2);
        assert.equal(result.backPages, 2);
        assert.equal(result.unchanged, true);
        assert.equal(result.roundTrip, true);
        assert.equal(
          result.axis,
          result.width < result.height
            ? result.flip === 'long-edge'
              ? 'x'
              : 'y'
            : result.flip === 'long-edge'
              ? 'y'
              : 'x',
        );
        assert.equal(result.media.length, 2);
        for (const media of result.media) {
          assert.ok(Math.abs((media[2] * 25.4) / 72 - result.width) < 0.01);
          assert.ok(Math.abs((media[3] * 25.4) / 72 - result.height) < 0.01);
        }
        for (const name of [
          'project.json',
          'project.kaproj',
          'BOM.csv',
          'manufacturing.json',
          'diagnostics.json',
          'calibration.svg',
          'print-front.pdf',
          'print-back.pdf',
          'print-labels.json',
          'manifest.json',
          'sheets/001/CUT.svg',
          'sheets/002/CUT.dxf',
        ]) {
          assert.ok(result.files.includes(name), name);
        }
        assert.equal(result.labelReport.enabled, true);
        assert.deepEqual(result.labelReport.labels.map((label: any) => label.code).sort(), [
          'P01',
          'P02',
          'P03',
        ]);
        assert.equal(result.manifest.printing.partLabels.count, 3);
        assert.equal(result.manifest.printing.partLabels.report, 'print-labels.json');
        assert.ok(
          !result.cut.includes('<text') && !result.cut.includes('id="LABELS"'),
          'piece codes and leaders must never enter the production cutting SVG',
        );
        for (const label of result.labelReport.labels) {
          const front = label.front.centerMm;
          const back = label.back.centerMm;
          assert.ok(Math.abs(back[0] - (result.axis === 'x' ? result.width - front[0] : front[0])) < 1e-8);
          assert.ok(Math.abs(back[1] - (result.axis === 'y' ? result.height - front[1] : front[1])) < 1e-8);
          const envelopes =
            label.sheet === 0
              ? [
                  { x: 11, y: 14, w: 42, h: 27 },
                  { x: 65, y: 14, w: 22, h: 18 },
                ]
              : [{ x: 21, y: 17, w: 27, h: 42 }];
          for (const envelope of envelopes) {
            assert.ok(
              label.x + label.w <= envelope.x ||
                envelope.x + envelope.w <= label.x ||
                label.y + label.h <= envelope.y ||
                envelope.y + envelope.h <= label.y,
              `${label.code} must be outside every artwork bleed envelope`,
            );
          }
        }
        for (const evidence of result.labelPixels) {
          assert.ok(
            evidence.upright.actualInk > 8,
            `${evidence.code}/${evidence.side} label is visibly printed`,
          );
          assert.ok(
            evidence.upright.error < 0.15,
            `${evidence.code}/${evidence.side} must match upright glyphs: ${JSON.stringify(evidence)}`,
          );
          assert.ok(
            evidence.mirrored.error > evidence.upright.error + 0.2,
            `${evidence.code}/${evidence.side} must not have mirrored glyphs`,
          );
          assert.ok(
            evidence.upsideDown.error > evidence.upright.error + 0.2,
            `${evidence.code}/${evidence.side} must not have upside-down glyphs`,
          );
        }
        for (const key of ['frontInk', 'frontRotated']) {
          assert.ok(
            result.points[key].every((v: number, i: number) => Math.abs(v - [255, 255, 0, 255][i]) <= 2),
            `${result.width}/${result.flip}/${key}`,
          );
        }
        for (const key of ['backInk', 'backRotated']) {
          assert.ok(
            result.points[key].every((v: number, i: number) => Math.abs(v - [128, 0, 255, 255][i]) <= 2),
            `${result.width}/${result.flip}/${key}`,
          );
        }
        for (const key of ['frontHole', 'backHole', 'frontNotch', 'backNotch']) {
          assert.deepEqual(result.points[key], [255, 255, 255, 255], `${result.width}/${result.flip}/${key}`);
        }
        assert.ok(
          result.points.frontFlippedPrint.every(
            (v: number, i: number) => Math.abs(v - [0, 255, 0, 255][i]) <= 2,
          ),
        );
        assert.ok(
          result.points.backFlippedPrint.every(
            (v: number, i: number) => Math.abs(v - [0, 0, 255, 255][i]) <= 2,
          ),
        );
        assert.ok(
          result.points.frontBleedFilledSlot.every(
            (v: number, i: number) => Math.abs(v - [255, 128, 0, 255][i]) <= 2,
          ),
        );
        assert.ok(
          result.points.backBleedFilledSlot.every(
            (v: number, i: number) => Math.abs(v - [255, 0, 255, 255][i]) <= 2,
          ),
        );
        const bPath = /data-part-id="B" d="([^"]+)"/.exec(result.cut);
        assert.ok(
          bPath && [...bPath[1].matchAll(/M/g)].length === 2,
          'die-cut still preserves the narrow slot even though print bleed fills it',
        );
        if (result.dpi === 300) {
          assert.ok(result.imageTiles >= 8, 'large sheets must use multiple raster tiles per page');
        }
        assert.equal(result.manifest.printing.containsCutLines, false);
        assert.ok(result.manifest.files.every((file: any) => /^[a-f0-9]{64}$/.test(file.sha256)));
      }
      assert.equal(results.laser.offset, 0.1);
      assert.equal(results.laser.tutorial, true);
      assert.notEqual(results.laser.cut, results.cases[4].cut);
      assert.ok(results.laser.dxf.includes('$INSUNITS\r\n70\r\n4'));
      assert.equal(results.laser.labels.enabled, false);
      assert.deepEqual(results.laser.labels.labels, []);
      for (const evidence of results.laser.disabledPixels) {
        assert.equal(
          evidence.upright.actualInk,
          0,
          `${evidence.code}/${evidence.side} disabled labels leave the surrounding whitespace unprinted`,
        );
      }
      assert.deepEqual(errors, []);
      const folder = join(tmpdir(), 'kap-production-check');
      await mkdir(folder, { recursive: true });
      const screenshots = await page.evaluate(() => [
        (window as any).__productionFront,
        (window as any).__productionBack,
      ]);
      await writeFile(join(folder, 'front.png'), Buffer.from(screenshots[0].split(',')[1], 'base64'));
      await writeFile(join(folder, 'back.png'), Buffer.from(screenshots[1].split(',')[1], 'base64'));
      console.log(
        JSON.stringify({
          cases: results.cases.map((r) => ({
            width: r.width,
            height: r.height,
            flip: r.flip,
            pages: r.pages,
            points: r.points,
          })),
          laserOffset: results.laser.offset,
          evidence: folder,
        }),
      );
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
