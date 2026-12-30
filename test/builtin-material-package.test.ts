import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'project dependency manifests stay small while production ZIP includes only used, verified original scan maps',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'builtin-material-package',
      '/__builtin-package',
      '<!doctype html><html><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      await page.addInitScript('globalThis.__name = (value) => value;');
      await page.goto(server.url);
      await page.addScriptTag({ url: server.origin + '/node_modules/jszip/dist/jszip.min.js' });
      const fixture = await page.evaluate(async () => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 64;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#817564';
        ctx.fillRect(0, 0, 64, 64);
        ctx.fillStyle = '#453d2e';
        ctx.fillRect(10, 10, 20, 12);
        const dataUrl = canvas.toDataURL();
        const bytes = Uint8Array.from(atob(dataUrl.split(',')[1]), (c) => c.charCodeAt(0));
        const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) =>
          byte.toString(16).padStart(2, '0'),
        ).join('');
        canvas.width = canvas.height = 1;
        return { dataUrl, sha256, bytes: bytes.length };
      });
      await page.route('**/materials/polyhaven/package_fixture_*/*', (route) =>
        route.fulfill({
          contentType: 'image/png',
          body: Buffer.from(fixture.dataUrl.split(',')[1], 'base64'),
        }),
      );
      const result = await page.evaluate(async (fixture) => {
        const catalogPath = '/src/materials/presets.ts';
        const helperPath = '/src/io/builtin-material-package.ts';
        const projectPath = '/src/io/project.ts';
        const enginePath = '/src/core/engine.ts';
        const productionPath = '/src/manufacturing/export-production.ts';
        const servicePath = '/src/io/service.ts';
        const { MATERIAL_PRESETS } = await import(catalogPath);
        const { getBundledMaterialManifest, appendBundledMaterialSources } = await import(helperPath);
        const { zipProject, zipBlob, decodeProject } = await import(projectPath);
        const { EditorEngine } = await import(enginePath);
        const { exportProduction } = await import(productionPath);
        const { createToolService } = await import(servicePath);
        const JSZip = (window as any).JSZip;
        const originals = MATERIAL_PRESETS.length;
        const presets = ['a', 'b', 'unused'].map((name) => ({
          ...MATERIAL_PRESETS[0],
          id: 'package-fixture-' + name,
          label: 'Fixture ' + name,
          pattern: 'scan',
          tileSizeMm: [40, 40],
          scan: Object.fromEntries(
            ['color', 'preview', 'normal', 'roughness'].map((role) => [
              role,
              {
                path: `/materials/polyhaven/package_fixture_${name}/${role}.png`,
                width: 64,
                height: 64,
                sha256: fixture.sha256,
              },
            ]),
          ),
          source: {
            provider: 'Poly Haven',
            assetId: 'package_fixture_' + name,
            url: 'https://polyhaven.com/a/package_fixture_' + name,
            license: 'CC0-1.0',
            licenseUrl: 'https://polyhaven.com/license',
            authors: ['Fixture Artist'],
          },
        }));
        MATERIAL_PRESETS.push(...presets);
        try {
          const engine = new EditorEngine();
          const service = createToolService(
            engine,
            () => {
              throw new Error('Viewport not needed');
            },
            { progress() {}, tutorialReady() {} },
          );
          const { id: projectId } = await service.execute('kap_project_create', {
            name: 'Scan source package',
          });
          const { id: materialId } = await service.execute('kap_material_create', {
            projectId,
            presetId: presets[0].id,
            backPresetId: presets[1].id,
          });
          const { id: partId } = await service.execute('kap_part_create', {
            projectId,
            materialId,
            width: 20,
            height: 20,
            thickness: 2,
            position: [0, 1, 0],
            rotation: [-90, 0, 0],
          });
          await service.execute('kap_step_create', {
            projectId,
            name: 'Place base',
            partIds: [partId],
            direction: [0, 1, 0],
            distance: 20,
          });
          await service.execute('kap_manufacturing_set', {
            projectId,
            changes: { sheetWidth: 100, sheetHeight: 100, printDpi: 72, margin: 8, bleed: 1 },
          });
          await service.execute('kap_physics_settings_set', { projectId, changes: { durationSec: 0.5 } });
          await service.execute('kap_layout_pack', { projectId });
          const project = engine.getProject();
          const material = project.materials.find((item: any) => item.id === materialId);
          const part = project.parts[0];
          // This expanded collection fixture includes hidden/locked parts, flipped print, masked bases and an unused material.
          const collection = structuredClone(project);
          collection.materials.push(
            { ...material, id: 'masked', textureAssetId: 'override' },
            { ...material, id: 'unused', presetId: presets[2].id, backPresetId: presets[2].id },
          );
          collection.parts.push(
            { ...part, id: 'hidden', code: 'P02', visible: false, locked: true, flipPrint: true },
            { ...part, id: 'masked-part', code: 'P03', materialId: 'masked' },
          );
          const manifest = getBundledMaterialManifest(collection);
          const stable = JSON.stringify(collection);
          const size = JSON.stringify(manifest).length;
          const savedSource = manifest.materials[0].source.authors[0];
          manifest.materials[0].source.authors[0] = 'mutated';
          const detached = presets[0].source.authors[0] === savedSource;
          let requests = 0;
          const realFetch = window.fetch;
          window.fetch = (...args: any[]) => {
            if (String(args[0]).includes('/materials/polyhaven/')) {
              requests++;
            }
            return (realFetch as any)(...args);
          };
          const projectBlob = await zipProject(collection);
          const projectZip = await JSZip.loadAsync(await projectBlob.arrayBuffer());
          const projectOnlyRequests = requests;
          const projectFiles = Object.values(projectZip.files)
            .filter((file: any) => !file.dir)
            .map((file: any) => file.name);
          const reopened = await decodeProject(projectBlob, 'fixture.kaproj');
          const roundtrip = JSON.stringify(reopened) === stable;
          const tamperedManifest = JSON.parse(
            await projectZip.file('builtin-materials.json').async('string'),
          );
          tamperedManifest.materials[0].maps[0].sha256 = '0'.repeat(64);
          projectZip.file('builtin-materials.json', JSON.stringify(tamperedManifest));
          let mismatchCode = '';
          let mismatchMessage = '';
          try {
            await decodeProject(await zipBlob(projectZip), 'tampered.kaproj');
          } catch (error) {
            mismatchCode = (error as any).code;
            mismatchMessage = String(error);
          }
          projectZip.remove('builtin-materials.json');
          const legacyRoundtrip =
            JSON.stringify(await decodeProject(await zipBlob(projectZip), 'legacy.kaproj')) === stable;
          const rawZip = new JSZip();
          const progress: number[] = [];
          const originalBitmap = window.createImageBitmap;
          window.createImageBitmap = (() => {
            throw new Error('Packaging must not decode original maps');
          }) as any;
          let added: any[] = [];
          try {
            added = await appendBundledMaterialSources(
              rawZip,
              collection,
              (_message: string, ratio?: number) => {
                if (ratio !== undefined) {
                  progress.push(ratio);
                }
              },
            );
          } finally {
            window.createImageBitmap = originalBitmap;
            window.fetch = realFetch;
          }
          const rawBytes = await (await zipBlob(rawZip)).arrayBuffer();
          const decoded = await JSZip.loadAsync(rawBytes, { checkCRC32: true });
          const rawFiles = Object.values(decoded.files)
            .filter((file: any) => !file.dir)
            .map((file: any) => file.name);
          const archivedManifest = JSON.parse(await decoded.file('builtin-materials.json').async('string'));
          const verified = [];
          for (const item of added) {
            const bytes = await decoded.file(item.path).async('uint8array');
            const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) =>
              byte.toString(16).padStart(2, '0'),
            ).join('');
            verified.push(item.bytes === bytes.byteLength && item.sha256 === hash);
          }
          const mapFiles = rawFiles.filter((path: string) => path.endsWith('.png'));
          const stored = mapFiles.every(
            (path: string) => decoded.file(path)._data.compression.magic === '\x00\x00',
          );
          const mapSizes = mapFiles.map((path: string) => decoded.file(path)._data.uncompressedSize);
          const license = await decoded
            .file('materials/polyhaven/package_fixture_a/license.txt')
            .async('string');
          const goodHash = presets[0].scan.color.sha256;
          presets[0].scan.color.sha256 = '0'.repeat(64);
          let corruptionError = '';
          try {
            await appendBundledMaterialSources(new JSZip(), project);
          } catch (error) {
            corruptionError = String(error);
          } finally {
            presets[0].scan.color.sha256 = goodHash;
          }
          // Exercise the actual production entry point, including nested KAPROJ and manifest.files, not just the helper.
          const production = await exportProduction(project, { includeTutorial: false });
          const productionZip = await JSZip.loadAsync(await production.blob.arrayBuffer(), {
            checkCRC32: true,
          });
          const nested = await JSZip.loadAsync(
            await productionZip.file('project.kaproj').async('uint8array'),
          );
          const productionSources = production.manifest.files.filter(
            (item: any) =>
              item.path.startsWith('materials/polyhaven/') || item.path === 'builtin-materials.json',
          );
          return {
            size,
            detached,
            projectOnlyRequests,
            projectFiles,
            roundtrip,
            mismatchCode,
            mismatchMessage,
            legacyRoundtrip,
            rawFiles,
            archivedManifest,
            verified,
            stored,
            mapSizes,
            license,
            progress,
            corruptionError,
            productionSourceCount: productionSources.length,
            productionHasManifest: !!productionZip.file('builtin-materials.json'),
            nestedManifest: !!nested.file('builtin-materials.json'),
            nestedHasMaps: Object.keys(nested.files).some((path) => path.startsWith('materials/')),
            unchanged: JSON.stringify(collection) === stable,
          };
        } finally {
          MATERIAL_PRESETS.splice(originals);
        }
      }, fixture);
      assert.ok(result.size < 12_000);
      assert.ok(result.detached && result.roundtrip && result.unchanged);
      assert.equal(result.projectOnlyRequests, 0);
      assert.deepEqual(result.projectFiles.sort(), ['builtin-materials.json', 'project.json']);
      assert.equal(result.mismatchCode, 'BUILTIN_MATERIAL_MISMATCH');
      assert.match(result.mismatchMessage, /对应材质库版本/);
      assert.ok(result.legacyRoundtrip);
      const manifest = result.archivedManifest;
      assert.deepEqual(
        manifest.materials.map((item: any) => item.presetId),
        ['package-fixture-a', 'package-fixture-b'],
      );
      assert.deepEqual(
        manifest.materials[0].usedBy.map((item: any) => [item.code, item.side, item.materialSide]),
        [
          ['P01', 'front', 'front'],
          ['P02', 'back', 'front'],
        ],
      );
      assert.deepEqual(
        manifest.materials[1].usedBy.map((item: any) => [item.code, item.side, item.materialSide]),
        [
          ['P01', 'back', 'back'],
          ['P02', 'front', 'back'],
          ['P03', 'back', 'back'],
        ],
      );
      assert.equal(result.rawFiles.length, 11);
      assert.equal(result.mapSizes.length, 8);
      assert.ok(result.mapSizes.every((size: number) => size === fixture.bytes));
      assert.ok(result.stored && result.verified.every(Boolean));
      assert.ok(result.progress.includes(1));
      assert.match(result.license, /Fixture Artist/);
      assert.match(result.license, /CC0-1.0/);
      assert.match(result.license, /https:\/\/polyhaven.com\/a\/package_fixture_a/);
      assert.match(result.corruptionError, /校验失败/);
      assert.equal(result.productionSourceCount, 11);
      assert.ok(result.productionHasManifest && result.nestedManifest);
      assert.equal(result.nestedHasMaps, false);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
