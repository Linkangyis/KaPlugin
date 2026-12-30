import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

test(
  'actual cut-edge normals stay stable as a cam/roller gap tends to zero, without hiding penetration',
  {},
  async () => {
    const files = [
      'src/mechanics/g2-cam-material-boundaries.ts',
      'src/mechanics/cam-contact-continuation.ts',
      'src/mechanics/floating-precise-sums.ts',
    ];
    const hashes = async () =>
      Object.fromEntries(
        await Promise.all(
          files.map(async (file) => [
            file,
            createHash('sha256')
              .update(await readFile(file))
              .digest('hex'),
          ]),
        ),
      );
    const sourceHashes = await hashes();
    const bundle = await build({
      stdin: {
        contents: `import {getG2DesignPrototype} from './src/io/g2-demo'; import {prepareCamPhysicalMechanism} from './src/mechanics/g2-cam-physical-preparation'; import * as material from './src/mechanics/g2-cam-material-boundaries'; import * as continuation from './src/mechanics/cam-contact-continuation'; import {localToWorld} from './src/core/geometry'; globalThis.api={getG2DesignPrototype,prepareCamPhysicalMechanism,...material,...continuation,localToWorld};`,
        resolveDir: process.cwd(),
      },
      bundle: true,
      platform: 'browser',
      format: 'esm',
      target: 'es2022',
      write: false,
    });
    const server = createServer((req, res) => {
      res.setHeader('Content-Type', req.url === '/entry.js' ? 'text/javascript' : 'text/html');
      res.end(
        req.url === '/entry.js'
          ? bundle.outputFiles[0].contents
          : '<script type="module" src="/entry.js"></script>',
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const browser = await chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addInitScript('globalThis.__name=value=>value;');
      await page.goto('http://127.0.0.1:' + (server.address() as any).port);
      await page.waitForFunction(() => Boolean((window as any).api));
      const result = await page.evaluate(async () => {
        const api = (window as any).api;
        const project = await api.getG2DesignPrototype('cam');
        const before = JSON.stringify(project);
        const source = await api.prepareCamPhysicalMechanism(project, project.mechanics.mechanisms[0].id, {
          driveReaction: 'frame',
        });
        if (source.status !== 'ready') {
          return { status: source.status, reason: source.reason };
        }
        const registry = api.createCamMaterialBoundaries(project, source);
        const continuation = api.createCamContinuationGeometry(project, source);
        // Captured from the independent fixed-h midpoint equation, not an ideal
        // lift curve. The exact real feature here is cut edge 245 / vertex 99.
        const state = {
          camAngleDeltaRad: 0.6000099103470702,
          followerDisplacementMm: 1.313753289973153,
          rollerAngleDeltaRad: -1.3821069875936772e-5,
        };
        const velocity = [0, 0, 0, 0, 0, 0, 0.03964138828102222, 0.23101962791707745, -0.055284279503747084];
        const actualFeature = (s: typeof state) => {
          const parts = api.sampleCamMaterialParts(project, registry, s);
          const cam = parts.find((p: any) => p.id === source.contactSource.camPartId);
          const roller = parts.find((p: any) => p.id === source.contactSource.rollerPartIds[0]);
          const a = api.localToWorld(cam, [...cam.outline[245], 0]);
          const b = api.localToWorld(cam, [...cam.outline[246], 0]);
          const p = api.localToWorld(roller, [...roller.outline[99], 0]);
          const dx = b[0] - a[0];
          const dy = b[1] - a[1];
          const length = Math.hypot(dx, dy);
          const normal = [dy / length, -dx / length, 0];
          return { normal, gap: (p[0] - a[0]) * normal[0] + (p[1] - a[1]) * normal[1] };
        };
        const checks = [0, 1e-10, 1e-9, 5e-9, -1e-10, -1e-9].map((offset) => {
          const s = { ...state, followerDisplacementMm: state.followerDisplacementMm + offset };
          const expected = actualFeature(s);
          const query = api.queryCamMaterialContacts(project, registry, s, 1e-8);
          const rows = [...query.contacts, ...query.penetrating].filter(
            (row: any) => row.kind === 'cam-roller',
          );
          const witnesses = api.captureCamContinuationWitnesses(project, continuation, s);
          return {
            offset,
            expected,
            overlap: query.overlap,
            rows: rows.map((row: any) => ({
              normal: row.normalFrameAtoB,
              gap: row.gapMm,
              J: row.normalJacobian,
              normalVelocity: row.normalJacobian.reduce(
                (sum: number, x: number, i: number) => sum + x * velocity[i],
                0,
              ),
            })),
            features: witnesses.flatMap((w: any) =>
              w.features.map((f: any) => [f.ownerEdgeIndex, f.incidentVertexIndex]),
            ),
          };
        });
        const derivatives = ['camAngleDeltaRad', 'followerDisplacementMm', 'rollerAngleDeltaRad'].map(
          (key) => {
            const delta = 1e-5;
            const a = { ...state, [key]: (state as any)[key] - delta };
            const b = { ...state, [key]: (state as any)[key] + delta };
            return (actualFeature(b).gap - actualFeature(a).gap) / (2 * delta);
          },
        );
        const penetrated = { ...state, followerDisplacementMm: state.followerDisplacementMm - 2e-8 };
        const negative = api.certifyCamMaterialInterval(project, registry, penetrated, penetrated);
        const separated = { ...state, followerDisplacementMm: state.followerDisplacementMm + 1e-5 };
        return {
          status: source.status,
          partCount: source.sourcePartIds.length,
          checks,
          derivatives,
          negative,
          separatedWitnesses: api.captureCamContinuationWitnesses(project, continuation, separated).length,
          unchanged: before === JSON.stringify(project),
        };
      });
      await mkdir('tmp/cam-floating-dynamics', { recursive: true });
      await writeFile(
        'tmp/cam-floating-dynamics/near-contact-default-edge.json',
        JSON.stringify({ browser: browser.version(), sourceHashes, errors, ...result }, null, 2),
      );
      assert.equal(result.status, 'ready', JSON.stringify(result));
      assert.equal(result.partCount, 38);
      for (const c of result.checks!) {
        // Actual overlap can also expose other valid penetration axes. Preserve
        // them; only a separated/touching closest feature is unambiguous here.
        if (c.expected.gap >= -1e-10) {
          assert.equal(c.rows.length, 1, JSON.stringify(c));
        }
        const row = c.rows.find(
          (r: any) => Math.hypot(...r.normal.map((v: number, i: number) => v - c.expected.normal[i])) < 1e-11,
        );
        assert.ok(row, JSON.stringify(c));
        assert.ok(Math.abs(row.gap - c.expected.gap) < 1e-11);
        assert.ok(Math.abs(row.normalVelocity) < 1e-9, JSON.stringify(c));
        if (c.expected.gap > 0) {
          assert.deepEqual(c.features, [[245, 99]]);
        }
      }
      const baseline = result.checks![0].rows[0];
      for (let i = 0; i < 3; i++) {
        assert.ok(
          Math.abs(baseline.J[6 + i] - result.derivatives![i]) < 1e-7,
          `actual finite difference column ${i}`,
        );
      }
      assert.ok(
        result.checks!.at(-1)!.rows[0].gap < 0,
        'Negative signed gaps must never be clamped to contact zero',
      );
      assert.equal(result.negative!.status, 'failed');
      assert.equal(result.negative!.code, 'ACTUAL_MATERIAL_OVERLAP');
      assert.equal(result.negative!.physicalPassed, false);
      assert.equal(result.separatedWitnesses, 0);
      assert.equal(result.unchanged, true);
      assert.deepEqual(errors, []);
      assert.deepEqual(await hashes(), sourceHashes);
    } finally {
      await browser.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);
