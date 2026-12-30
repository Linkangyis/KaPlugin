import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, type Browser } from 'playwright';
import { decode } from 'fast-png';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { startBrowserTestServer } from './render-browser-harness';

function seamSamples(bytes: Uint8Array, expected: number[]) {
  const image = decode(bytes);
  const channels = image.channels;
  const data = image.data;
  const sourcePixels = Math.ceil((450 / 25.4) * 300);
  let bad = 0;
  let checked = 0;
  let maxDifference = 0;
  const first: unknown[] = [];
  for (const axis of ['x', 'y']) {
    for (let boundary = 2048; boundary < sourcePixels; boundary += 2048) {
      const at = Math.floor((boundary / sourcePixels) * (axis === 'x' ? image.width : image.height));
      for (let offset = -3; offset <= 3; offset++) {
        for (
          let along = Math.ceil(Math.min(image.width, image.height) * 0.04);
          along < Math.floor(Math.min(image.width, image.height) * 0.96);
          along++
        ) {
          const x = axis === 'x' ? at + offset : along;
          const y = axis === 'y' ? at + offset : along;
          const index = (y * image.width + x) * channels;
          const rgb = [Number(data[index]), Number(data[index + 1]), Number(data[index + 2])];
          const difference = Math.max(...rgb.map((v, i) => Math.abs(v - expected[i])));
          checked++;
          maxDifference = Math.max(maxDifference, difference);
          if (difference > 2) {
            bad++;
            if (first.length < 6) {
              first.push({ x, y, rgb });
            }
          }
        }
      }
    }
  }
  return { width: image.width, height: image.height, checked, bad, maxDifference, first };
}

test(
  'solid artwork has no white seams at any 2048px tile boundary in previews or Poppler PDF renders',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'seams',
      '/__seam_test',
      '<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>',
    );
    let browser: Browser | undefined;
    const folder = join(tmpdir(), 'kap-production-seams');
    await mkdir(folder, { recursive: true });
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      page.on('response', (response) => {
        if (response.status() >= 400) {
          console.error('seam HTTP', response.status(), response.url());
        }
      });
      page.on('requestfailed', (request) =>
        console.error('seam request failed', request.failure()?.errorText, request.url()),
      );
      await page.goto(server.url);
      await page.addScriptTag({ url: `${server.origin}/node_modules/jszip/dist/jszip.min.js` });
      const outputs = await page.evaluate(async () => {
        const path = '/src/manufacturing/export-production.ts';
        const model = '/src/manufacturing/model.ts';
        const assemblyPath = '/src/manufacturing/assembly-inspection.ts';
        const readinessPath = '/src/manufacturing/readiness-inspection.ts';
        const { exportProduction } = await import(path);
        const { DEFAULT_MANUFACTURING } = await import(model);
        const { inspectAssembly } = await import(assemblyPath);
        const { inspectReadiness } = await import(readinessPath);
        const JSZip = (window as any).JSZip;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 32;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#286488';
        ctx.fillRect(0, 0, 32, 32);
        const front = canvas.toDataURL();
        ctx.fillStyle = '#994433';
        ctx.fillRect(0, 0, 32, 32);
        const back = canvas.toDataURL();
        const project: any = {
          schemaVersion: 1,
          id: 'seams',
          name: '大幅纯色拼块检查',
          revision: 1,
          createdAt: '',
          updatedAt: '',
          settings: {
            units: 'mm',
            defaultThickness: 2,
            clearance: 0.15,
            gridSize: 5,
            snap: false,
            background: '#222222',
          },
          parts: [
            {
              id: 'p',
              code: 'P',
              name: '跨九块纯色板',
              outline: [
                [0, 0],
                [430, 0],
                [430, 430],
                [0, 430],
              ],
              holes: [],
              thickness: 2,
              position: [0, 1, 0],
              rotation: [-90, 0, 0],
              materialId: 'm',
              moduleId: null,
              visible: true,
              locked: false,
              notes: '',
            },
          ],
          materials: [
            {
              id: 'm',
              name: '纯色贴图',
              type: 'image',
              color: '#ffffff',
              backColor: '#ffffff',
              edgeColor: '#666666',
              roughness: 1,
              textureAssetId: 'front',
              backTextureAssetId: 'back',
              textureScale: [1, 1],
              textureRotation: 0,
            },
          ],
          assets: [
            { id: 'front', name: 'front.png', mime: 'image/png', dataUrl: front },
            { id: 'back', name: 'back.png', mime: 'image/png', dataUrl: back },
          ],
          modules: [],
          joints: [],
          cameras: [],
          steps: [
            {
              id: 's',
              name: '安装',
              partIds: ['p'],
              direction: [0, 1, 0],
              distance: 10,
              duration: 1,
              notes: '',
              cameraId: null,
            },
          ],
          manufacturing: {
            ...DEFAULT_MANUFACTURING,
            sheetWidth: 450,
            sheetHeight: 450,
            margin: 8,
            bleed: 1,
            printDpi: 300,
            partLabels: false,
          },
          layout: {
            sheetCount: 1,
            sourceRevision: 1,
            placements: [{ partId: 'p', sheet: 0, x: 10, y: 10, rotation: 0 }],
          },
        };
        // This full-bleed fixture isolates tile seams and deliberately leaves no room for optional sheet labels.
        const fixtureAssembly = inspectAssembly(project);
        const fixtureReadiness = inspectReadiness(project);
        const fixtureErrors = [...fixtureAssembly.diagnostics, ...fixtureReadiness.diagnostics].filter(
          (item) => item.severity === 'error',
        );
        if (!fixtureAssembly.passed || fixtureErrors.length) {
          throw new Error(`拼块夹具检查失败：${JSON.stringify(fixtureErrors)}`);
        }
        const result = await exportProduction(project, { includeTutorial: false });
        const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
        return {
          frontPDF: await zip.file('print-front.pdf').async('base64'),
          backPDF: await zip.file('print-back.pdf').async('base64'),
          frontPNG: await zip.file('sheets/001/print-front-preview.png').async('base64'),
          backPNG: await zip.file('sheets/001/print-back-preview.png').async('base64'),
        };
      });
      const reports: { surface: string; bad: number; [key: string]: unknown }[] = [];
      for (const [side, expected] of [
        ['front', [40, 100, 136]],
        ['back', [153, 68, 51]],
      ] as const) {
        const pdf = join(folder, `${side}.pdf`);
        const preview = Buffer.from(outputs[`${side}PNG`], 'base64');
        await writeFile(pdf, Buffer.from(outputs[`${side}PDF`], 'base64'));
        await writeFile(join(folder, `${side}-preview.png`), preview);
        reports.push({ surface: `${side}-preview`, ...seamSamples(preview, [...expected]) });
        for (const dpi of [72, 150, 300]) {
          const prefix = join(folder, `${side}-${dpi}dpi`);
          execFileSync('pdftoppm', ['-f', '1', '-singlefile', '-r', String(dpi), '-png', pdf, prefix], {
            stdio: 'pipe',
            windowsHide: true,
          });
          reports.push({
            surface: `${side}-pdf-${dpi}dpi`,
            ...seamSamples(await readFile(prefix + '.png'), [...expected]),
          });
        }
      }
      console.log(JSON.stringify({ reports, evidence: folder }));
      assert.ok(
        reports.every((report) => report.bad === 0),
        JSON.stringify(reports.filter((report) => report.bad)),
      );
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
