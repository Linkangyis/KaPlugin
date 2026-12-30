import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

test(
  'actual38 cam moving-frame proof retains every hole/thickness and rejects hidden collisions and stale source',
  {},
  async () => {
    const files = [
      'src/mechanics/mixed-board-boundaries.ts',
      'src/mechanics/board-motion-bounds.ts',
      'src/mechanics/g2-cam-physical-preparation.ts',
      'src/mechanics/g2-cam-material-boundaries.ts',
    ];
    const hashes = async () =>
      Object.fromEntries(
        await Promise.all(
          files.map(async (name) => [
            name,
            createHash('sha256')
              .update(await readFile(name))
              .digest('hex'),
          ]),
        ),
      );
    const sourceHashes = await hashes();
    const bundle = await build({
      stdin: {
        contents: `import {getG2DesignPrototype} from './src/io/g2-demo'; import {prepareCamPhysicalMechanism} from './src/mechanics/g2-cam-physical-preparation'; import * as material from './src/mechanics/g2-cam-material-boundaries'; import * as bounds from './src/mechanics/mixed-board-boundaries'; globalThis.frameTest={getG2DesignPrototype,prepareCamPhysicalMechanism,...material,...bounds};`,
        resolveDir: process.cwd(),
      },
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      write: false,
    });
    const server = createServer((req, res) => {
      res.setHeader('Content-Type', req.url === '/entry.js' ? 'text/javascript' : 'text/html');
      res.end(
        req.url === '/entry.js'
          ? bundle.outputFiles[0].contents
          : '<!doctype html><html><script type="module" src="/entry.js"></script></html>',
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const browser = await chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
      await page.addInitScript('globalThis.__name = value => value;');
      await page.goto('http://127.0.0.1:' + (server.address() as any).port);
      await page.waitForFunction(() => Boolean((window as any).frameTest));
      const result = await page.evaluate(async () => {
        const api = (window as any).frameTest;
        const project = await api.getG2DesignPrototype('cam');
        const before = JSON.stringify(project);
        const source = await api.prepareCamPhysicalMechanism(project, project.mechanics.mechanisms[0].id, {
          driveReaction: 'frame',
        });
        if (source.status !== 'ready') {
          return { status: source.status, code: source.code, reason: source.reason };
        }
        const original = source.rigidBodies.flatMap((body: any) =>
          body.parts.map((part: any) =>
            api.compileMovingBoardBoundary(body.id, part, {
              kind: 'chain',
              coordinateUnits: body.motion.coordinateUnits,
              operations: body.motion.operations,
            }),
          ),
        );
        const reference = source.rigidBodies.find((body: any) => body.role === 'cam').id;
        const relative = api.rebaseMovingBoardBoundaries(original, reference, source.coordinateUnits);
        const registry = api.createCamMaterialBoundaries(project, source);
        const from = [0.6, 1.3136955350661736, 0];
        const to = [0.6000198208052081, 1.313811049529146, -2.7589287722748187e-5];
        const state = (q: number[]) => ({
          camAngleDeltaRad: q[0],
          followerDisplacementMm: q[1],
          rollerAngleDeltaRad: q[2],
        });
        const zero = [0, 0, 0];
        const turn = [Math.PI * 2, 0, 0];
        const proof = api.certifyMovingBoardInterval(relative, from, to);
        const registeredProof = api.certifyCamMaterialInterval(project, registry, state(from), state(to));
        const stationary = api.certifyCamMaterialInterval(project, registry, state(from), state(from));
        const wrongPhase = api.certifyCamMaterialInterval(
          project,
          registry,
          state([Math.PI, 0, 0]),
          state([Math.PI, 0, 0]),
        );
        const fullTurn = api.certifyCamMaterialInterval(project, registry, state(zero), state(turn));
        const endQuery = api.queryCamMaterialContacts(project, registry, state(turn), 0.003);
        const definitionsPreserved = original.every(
          (before: any, i: number) =>
            JSON.stringify(before.part) === JSON.stringify(relative[i].part) &&
            JSON.stringify(before.cells) === JSON.stringify(relative[i].cells),
        );
        const partIds = relative.map((boundary: any) => boundary.part.id);
        const thicknesses = relative.map((boundary: any) => ({
          id: boundary.part.id,
          thickness: boundary.part.thickness,
          holes: boundary.part.holes.length,
        }));
        const filledWorld = source.rigidBodies.flatMap((body: any) =>
          body.parts.map((part: any) =>
            api.compileMovingBoardBoundary(
              body.id,
              part.id === source.contactSource.rollerPartIds[0] ? { ...part, holes: [] } : part,
              {
                kind: 'chain',
                coordinateUnits: body.motion.coordinateUnits,
                operations: body.motion.operations,
              },
            ),
          ),
        );
        const filledProof = api.certifyMovingBoardInterval(
          api.rebaseMovingBoardBoundaries(filledWorld, reference, source.coordinateUnits),
          from,
          from,
        );
        const rejection = (fn: () => unknown) => {
          try {
            fn();
            return { rejected: false };
          } catch (error) {
            return {
              rejected: true,
              code: (error as any).code,
              message: String((error as any).message ?? error),
            };
          }
        };
        const changed = structuredClone(project);
        changed.parts[0].thickness += 0.01;
        const stale = rejection(() =>
          api.certifyCamMaterialInterval(changed, registry, state(from), state(to)),
        );
        const copied = rejection(() =>
          api.certifyCamMaterialInterval(project, { ...registry }, state(from), state(to)),
        );
        const copiedSource = rejection(() => api.createCamMaterialBoundaries(project, { ...source }));
        const missing = structuredClone(project);
        missing.parts.find((part: any) => part.id === source.contactSource.rollerPartIds[0]).holes = [];
        const missingSource = await api.prepareCamPhysicalMechanism(missing, source.mechanismId, {
          driveReaction: 'frame',
        });
        const outside = api.certifyCamMaterialInterval(project, registry, state(zero), state([0, 10.001, 0]));
        return {
          status: source.status,
          sourceDigest: source.sourceDigest,
          reference,
          partIds,
          thicknesses,
          definitionsPreserved,
          proof,
          registeredProof,
          stationary,
          wrongPhase,
          fullTurn,
          endOverlap: endQuery.overlap,
          filledProof,
          stale,
          copied,
          copiedSource,
          missingSource: { status: missingSource.status, code: missingSource.code },
          outside,
          sourceUnchanged: JSON.stringify(project) === before,
        };
      });
      await mkdir('tmp/cam-floating-dynamics', { recursive: true });
      await writeFile(
        'tmp/cam-floating-dynamics/frame-actual38-default-edge.json',
        JSON.stringify(
          {
            environment: 'Static default Edge, sandbox enabled, no JS flags',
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
      assert.equal(result.partIds!.length, 38);
      assert.equal(new Set(result.partIds!).size, 38);
      assert.equal(result.definitionsPreserved, true);
      assert.ok(result.thicknesses!.every((part: any) => part.thickness > 0));
      assert.ok(result.thicknesses!.some((part: any) => part.holes > 0));
      for (const proof of [result.proof!, result.registeredProof!, result.stationary!]) {
        assert.equal(proof.status, 'passed', JSON.stringify(proof));
        assert.equal(proof.checkedBoardPairs, 703);
        assert.equal(proof.physicalPassed, false);
        assert.deepEqual([...proof.sourcePartIds].sort(), [...result.partIds!].sort());
      }
      assert.equal(result.endOverlap, false);
      for (const proof of [result.wrongPhase!, result.fullTurn!, result.filledProof!]) {
        assert.equal(proof.status, 'failed', JSON.stringify(proof));
        assert.equal(proof.code, 'ACTUAL_MATERIAL_OVERLAP');
        assert.equal(proof.physicalPassed, false);
      }
      assert.ok(result.fullTurn!.atFraction > 0 && result.fullTurn!.atFraction < 1);
      assert.equal(result.stale!.rejected, true);
      assert.equal(result.copied!.rejected, true);
      assert.equal(result.copiedSource!.rejected, true);
      assert.deepEqual(result.missingSource, {
        status: 'failed',
        code: 'CAM_PHYSICAL_BEARING_MATERIAL_MISSING',
      });
      assert.equal(result.outside!.code, 'ACTUAL_GUIDE_TRAVEL_EXCEEDED');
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
