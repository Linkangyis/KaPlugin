import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../src/core/defaults';
import { rectangle } from '../src/core/geometry';
import { MATERIAL_PRESETS } from '../src/materials/presets';
import { DEFAULT_MANUFACTURING, packSheets } from '../src/manufacturing/model';
import { effectivePresetTextureDpi, inspectReadiness } from '../src/manufacturing/readiness-inspection';
import { decodeBuiltInPrintMaterials } from '../src/manufacturing/preflight';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

const near = (actual: number | undefined, expected: number) =>
  assert.ok(actual !== undefined && Math.abs(actual - expected) < 1e-7, `${actual} != ${expected}`);
function fixture() {
  const preset = MATERIAL_PRESETS.find((item) => item.scan);
  assert.ok(preset?.scan, 'the bundled scan library must be present');
  const project = createProject('扫描材质印前验证');
  project.manufacturing = { ...DEFAULT_MANUFACTURING };
  const material = project.materials[0];
  material.presetId = preset.id;
  project.parts = [
    {
      id: 'sheet',
      code: 'P01',
      name: '场景地面',
      outline: rectangle(0, 0, 110, 60),
      holes: [],
      thickness: 2,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      moduleId: null,
      materialId: material.id,
      visible: true,
      locked: false,
      notes: '',
    },
  ];
  project.layout = packSheets(project);
  return { project, material, preset, image: preset.scan.color };
}

test('scanned tile DPI uses source pixels per physical repeat, with scale and rotation in physical space', () => {
  // A nonsquare source and nonsquare tile expose accidental use of the legacy
  // part-normalized UV formula, whose anisotropy changes when it is rotated.
  for (const rotation of [0, 31, 90, -137]) {
    near(effectivePresetTextureDpi(4000, 2000, [508, 127], [1, 1], rotation), 200);
    near(effectivePresetTextureDpi(4000, 2000, [508, 127], [0.5, 2], rotation), 100);
    near(effectivePresetTextureDpi(4000, 2000, [508, 127], [2, 0.25], rotation), 100);
  }
});

test('scan readiness measures full colour pixels, exposes provenance, and never invents embedded assets or decode evidence', () => {
  const { project, material, preset, image } = fixture();
  material.texturePeriodMm = [(image.width * 25.4) / 120, (image.height * 25.4) / 360];
  material.textureRotation = 37;
  material.textureOffset = [0.3, -0.7];
  project.parts[0].visible = false;
  project.parts[0].locked = true;
  const before = JSON.stringify(project);
  const report = inspectReadiness(project);
  const face = report.printFaces[0];
  assert.equal(face.source, 'scan');
  assert.equal(face.status, 'measured');
  assert.equal(face.presetId, preset.id);
  assert.equal(face.presetName, preset.label);
  assert.equal(face.sourcePath, image.path);
  assert.equal(face.sourceSha256, image.sha256);
  assert.deepEqual(face.presetSource, preset.source);
  assert.equal(face.dimensionSource, 'bundled-manifest');
  assert.equal(face.decodeStatus, 'not-run');
  assert.equal(face.assetId, undefined);
  assert.deepEqual([face.widthPx, face.heightPx], [image.width, image.height]);
  near(face.effectiveDpi, 120);
  assert.deepEqual(report.assetInspections, []);
  assert.deepEqual(face.tilePeriodMm, material.texturePeriodMm);
  assert.equal(JSON.stringify(project), before);
  const warning = report.diagnostics.find((item) => item.code === 'PRINT_EFFECTIVE_DPI_LOW');
  assert.equal(warning?.partId, 'sheet');
  assert.equal(warning?.field, 'print.front');
  assert.equal(warning?.severity, 'warning');
  assert.ok(warning?.message.includes(preset.label));
  assert.ok(warning?.message.includes('120.0 dpi'));
  assert.ok(warning?.message.includes(`${image.width}×${image.height} px`));
  assert.ok(report.scope.some((item) => item.includes('未执行原图解码')));
  // Neither a larger sheet nor a higher requested PDF DPI supplies new detail.
  project.parts[0].outline = rectangle(0, 0, 220, 80);
  project.manufacturing!.printDpi = 600;
  near(inspectReadiness(project).printFaces[0].effectiveDpi, 120);
});

test('scan front/back periods, inherited UV settings and flipPrint map to the manufactured side', () => {
  const { project, material, preset, image } = fixture();
  material.backPresetId = preset.id;
  material.textureScale = [2, 0.5];
  material.textureRotation = 29;
  material.texturePeriodMm = [(image.width * 25.4) / 400, (image.height * 25.4) / 800];
  // Back scale/rotation inherit the front, but an omitted back period uses the
  // selected back preset's physical tile size, not the front period override.
  let report = inspectReadiness(project);
  near(report.printFaces[0].effectiveDpi, 400);
  near(
    report.printFaces[1].effectiveDpi,
    Math.min((image.width * 2) / preset.tileSizeMm[0], (image.height * 0.5) / preset.tileSizeMm[1]) * 25.4,
  );
  assert.deepEqual(report.printFaces[1].tilePeriodMm, preset.tileSizeMm);
  material.backTexturePeriodMm = [(image.width * 25.4) / 80, (image.height * 25.4) / 160];
  material.backTextureScale = [1, 1];
  material.backTextureRotation = -73;
  project.parts[0].flipPrint = true;
  report = inspectReadiness(project);
  assert.deepEqual(
    report.printFaces.map((face) => [face.side, face.materialSide]),
    [
      ['front', 'back'],
      ['back', 'front'],
    ],
  );
  near(report.printFaces[0].effectiveDpi, 80);
  near(report.printFaces[1].effectiveDpi, 400);
  assert.deepEqual(
    report.diagnostics.filter((item) => item.code === 'PRINT_EFFECTIVE_DPI_LOW').map((item) => item.field),
    ['print.front'],
  );
});

test('embedded base images still override scanned presets and procedural presets still have no source pixel ceiling', () => {
  const { project, material } = fixture();
  material.textureAssetId = 'image';
  project.assets = [
    { id: 'image', name: '用户图案', mime: 'image/png', dataUrl: 'data:image/png;base64,aW52YWxpZA==' },
  ];
  let report = inspectReadiness(project);
  assert.equal(report.printFaces[0].source, 'asset');
  assert.equal(report.printFaces[0].assetId, 'image');
  assert.equal(report.printFaces[0].presetId, undefined);
  assert.equal(report.assetInspections.length, 1);
  assert.ok(report.diagnostics.some((item) => item.code === 'PRINT_ASSET_INVALID'));
  material.textureAssetId = null;
  material.presetId = 'oak';
  material.backPresetId = 'walnut';
  material.texturePeriodMm = [2000, 2000];
  project.manufacturing!.printDpi = 600;
  report = inspectReadiness(project);
  assert.ok(
    report.printFaces.every(
      (face) =>
        face.source === 'preset' && face.status === 'not-applicable' && face.effectiveDpi === undefined,
    ),
  );
  assert.deepEqual(report.assetInspections, []);
  assert.ok(!report.diagnostics.some((item) => item.code === 'PRINT_EFFECTIVE_DPI_LOW'));
});

test('non-browser readiness reports scan decoding as unverified, never as passed', async () => {
  const { project, material, preset } = fixture();
  material.backPresetId = preset.id;
  const checked = await decodeBuiltInPrintMaterials(inspectReadiness(project));
  assert.equal(checked.results.length, 1);
  assert.equal(checked.results[0].presetId, preset.id);
  assert.equal(checked.results[0].status, 'skipped');
  assert.equal(checked.results[0].decodePassed, false);
  assert.ok(
    checked.issues.some(
      (issue) => issue.code === 'PRINT_PRESET_DECODE_UNVERIFIED' && issue.severity === 'warning',
    ),
  );
});

test(
  'production decodes each used original scan once, releases it, and rejects corrupt bundled files',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'scan-readiness',
      '/__scan-readiness',
      '<!doctype html><html><meta charset="utf-8"><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      await page.addInitScript('globalThis.__name = (value) => value;');
      await page.goto(server.url);
      const requests: string[] = [];
      page.on('request', (request) => {
        if (request.url().includes('/materials/polyhaven/')) {
          requests.push(new URL(request.url()).pathname);
        }
      });
      const result = await page.evaluate(async () => {
        const presetsPath = '/src/materials/presets.ts';
        const preflightPath = '/src/manufacturing/preflight.ts';
        const readinessPath = '/src/manufacturing/readiness-inspection.ts';
        const demoPath = '/src/io/validation-demo.ts';
        const { MATERIAL_PRESETS } = await import(presetsPath);
        const { decodeBuiltInPrintMaterials, inspectProduction } = await import(preflightPath);
        const { inspectReadiness } = await import(readinessPath);
        const { createValidationDemo } = await import(demoPath);
        const preset = MATERIAL_PRESETS.find((entry: any) => entry.scan);
        if (!preset?.scan) {
          throw new Error('missing scan library');
        }
        const project = createValidationDemo();
        for (const material of project.materials) {
          material.presetId = preset.id;
          material.backPresetId = preset.id;
          material.textureAssetId = material.backTextureAssetId = null;
        }
        project.parts[0].visible = false;
        project.parts[0].locked = true;
        const readiness = inspectReadiness(project);
        const before = JSON.stringify(project);
        // Capture only canvases allocated by the decoding check. Every large
        // source canvas must be explicitly released before the promise resolves.
        const canvases: HTMLCanvasElement[] = [];
        const create = document.createElement.bind(document);
        document.createElement = ((name: string, options?: ElementCreationOptions) => {
          const element = create(name, options);
          if (name === 'canvas') {
            canvases.push(element as HTMLCanvasElement);
          }
          return element;
        }) as typeof document.createElement;
        let decoded;
        try {
          decoded = await decodeBuiltInPrintMaterials(readiness);
        } finally {
          document.createElement = create;
        }
        (window as any).scanPreflight = { project, inspectProduction };
        return {
          ...decoded,
          image: preset.scan.color,
          presetId: preset.id,
          unchanged: before === JSON.stringify(project),
          assetCount: readiness.assetInspections.length,
          releaseSizes: canvases.map((canvas) => [canvas.width, canvas.height]),
        };
      });
      assert.deepEqual(
        requests,
        [result.image.path],
        'normal/roughness/preview maps are not print inputs and repeated uses do not multiply decodes',
      );
      assert.equal(result.results.length, 1);
      assert.deepEqual(result.issues, []);
      assert.equal(result.unchanged, true);
      assert.equal(result.assetCount, 0);
      assert.deepEqual(result.results[0], {
        presetId: result.presetId,
        sourcePath: result.image.path,
        sourceSha256: result.image.sha256,
        status: 'passed',
        decodePassed: true,
        width: result.image.width,
        height: result.image.height,
      });
      assert.ok(result.releaseSizes.length > 0);
      assert.ok(result.releaseSizes.every((size: number[]) => size[0] === 1 && size[1] === 1));
      await page.route(`**${result.image.path}`, (route) =>
        route.fulfill({ status: 200, contentType: 'image/jpeg', body: 'corrupt bundled material' }),
      );
      const failed = await page.evaluate(async () => {
        const h = (window as any).scanPreflight;
        return h.inspectProduction(h.project);
      });
      assert.equal(failed.valid, false);
      assert.equal(failed.builtInMaterialDecoding.length, 1);
      assert.equal(failed.builtInMaterialDecoding[0].status, 'failed');
      assert.equal(failed.builtInMaterialDecoding[0].decodePassed, false);
      assert.equal(failed.checks.find((check: any) => check.id === 'readiness')?.status, 'failed');
      assert.equal(failed.physics, null);
      assert.ok(
        failed.diagnostics.some(
          (issue: any) =>
            issue.code === 'PRINT_PRESET_DECODE_FAILED' &&
            issue.severity === 'error' &&
            issue.message.includes('文件校验失败'),
        ),
      );
      assert.deepEqual(failed.imageDecoding, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
