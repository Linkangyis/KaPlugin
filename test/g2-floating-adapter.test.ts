import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'actual G2 internal tooth contact runs two independent rotors with free-base ground, complete material intervals and unchanged energy gates',
  {},
  async () => {
    const kernelHash = createHash('sha256')
      .update(await readFile('src/mechanics/floating-base-physics.ts'))
      .digest('hex');
    const planarHash = createHash('sha256')
      .update(await readFile('src/mechanics/planar-contact.ts'))
      .digest('hex');
    const evidenceFile = `tmp/g2-floating-physics/edge-short-${kernelHash.slice(0, 12)}-${Date.now()}.json`;
    const server = await startBrowserTestServer(
      'g2-floating-contact',
      '/__g2_floating_contact',
      '<!doctype html><html><body>Actual G2 floating board contact</body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
      page.on('crash', () => errors.push('renderer crashed'));
      await page.addInitScript('window.__name = value => value;');
      await page.goto(server.url);
      const result = await page.evaluate(async () => {
        const adapterPath = '/src/mechanics/g2-floating-adapter.ts';
        const sourcePath = '/src/mechanics/floating-base-physics.ts';
        const demoPath = '/src/io/g2-demo.ts';
        const enginePath = '/src/core/engine.ts';
        const {
          prepareG2FloatingBoardMechanism,
          createG2FloatingBoardStepper,
          isG2FloatingPreparationCurrent,
        } = await import(adapterPath);
        const { registerG2FloatingMechanism, floatingMechanismSurfaces } = await import(sourcePath);
        const { createG2MechanismDemo } = await import(demoPath);
        const { EditorEngine } = await import(enginePath);
        const engine = new EditorEngine();
        const demo = await createG2MechanismDemo(engine, 'internal');
        const project = engine.getProject(demo.projectId);
        const before = JSON.stringify(project);
        const preparation = await prepareG2FloatingBoardMechanism(project, demo.mechanismId, {
          driveReaction: 'frame',
        });
        if (preparation.status !== 'ready') {
          return {
            preparationStatus: preparation.status,
            reason: preparation.reason,
            construction: preparation.g2Preparation.construction,
          };
        }
        const deny = (work: () => unknown) => {
          try {
            work();
            return false;
          } catch {
            return true;
          }
        };
        const fakeSourceDenied = deny(() =>
          registerG2FloatingMechanism(project, { ...preparation.g2Preparation }),
        );
        const fakePreparedDenied = deny(() =>
          createG2FloatingBoardStepper(
            project,
            { ...preparation },
            { durationSec: 0.1, groundYmm: 0, groundFrictionCoefficient: 0.6 },
          ),
        );
        const stale = structuredClone(project);
        stale.parts[0].position[0] += 0.001;
        const staleDenied = deny(() =>
          createG2FloatingBoardStepper(stale, preparation, {
            durationSec: 0.1,
            groundYmm: 0,
            groundFrictionCoefficient: 0.6,
          }),
        );
        const results = [];
        for (const sign of [1, -1]) {
          const stepper = createG2FloatingBoardStepper(project, preparation, {
            durationSec: 0.2,
            minimumInputTurns: 0.001,
            groundYmm: 0,
            groundFrictionCoefficient: 0.6,
            targetAngularVelocityRadPerSec: sign * 2 * Math.PI,
          });
          let batch = stepper.advance(50);
          while (!batch.done) {
            await new Promise((resolve) => setTimeout(resolve, 0));
            batch = stepper.advance(50);
          }
          results.push({ sign, report: batch.report });
        }
        const free = createG2FloatingBoardStepper(project, preparation, {
          durationSec: 0.0025,
          groundYmm: -100,
          groundFrictionCoefficient: 0,
        });
        let fall = free.advance(10);
        while (!fall.done) {
          fall = free.advance(10);
        }
        return {
          preparationStatus: preparation.status,
          sourcePartIds: preparation.sourcePartIds,
          surfacePartIds: floatingMechanismSurfaces(preparation).flatMap((surface: any) => surface.partIds),
          physicalSourcePass: preparation.g2Preparation.physicalPassed,
          hasFakeG1Report: 'preparation' in preparation,
          fresh: isG2FloatingPreparationCurrent(project, preparation),
          fakeSourceDenied,
          fakePreparedDenied,
          staleDenied,
          results,
          airborne: fall.report,
          sourceUnchanged: JSON.stringify(project) === before,
        };
      });
      const finalKernelHash = createHash('sha256')
        .update(await readFile('src/mechanics/floating-base-physics.ts'))
        .digest('hex');
      const evidence = JSON.stringify(
        {
          kernelHash,
          finalKernelHash,
          planarHash,
          browser: browser.version(),
          browserFlags: [],
          nodeHostFlags: process.execArgv,
          errors,
          ...result,
        },
        null,
        2,
      );
      await mkdir('tmp/g2-floating-physics', { recursive: true });
      await writeFile(evidenceFile, evidence);
      await writeFile('tmp/g2-floating-physics/edge-short-both.json', evidence);
      assert.equal(
        finalKernelHash,
        kernelHash,
        'Source changed during this proof; its runtime hash cannot certify the current source.',
      );
      assert.deepEqual(errors, []);
      assert.equal(result.preparationStatus, 'ready', result.reason);
      assert.equal(result.sourcePartIds!.length, 35);
      assert.deepEqual([...result.surfacePartIds!].sort(), [...result.sourcePartIds!].sort());
      assert.equal(result.physicalSourcePass, false);
      assert.equal(result.hasFakeG1Report, false);
      assert.equal(result.fresh, true);
      assert.equal(result.fakeSourceDenied, true);
      assert.equal(result.fakePreparedDenied, true);
      assert.equal(result.staleDenied, true);
      assert.equal(result.sourceUnchanged, true);
      for (const { sign, report } of result.results!) {
        assert.equal(
          report.status,
          'passed',
          JSON.stringify({ sign, problem: report.problem, steps: report.steps }),
        );
        assert.equal(report.steps, 400);
        assert.equal(report.groundCertifiedIntervals, 400);
        assert.equal(report.materialCertifiedIntervals, 400);
        assert.equal(report.conditions.stepSec, 1 / 2000);
        assert.equal(report.maximumAcceptedMaterialOverlapMm, 0);
        assert.ok(report.acceptedToothImpulseTicks > 0);
        assert.ok(report.maximumAcceptedToothNormalImpulseKgMmPerSec > 0);
        assert.ok(report.maximumAcceptedGroundNormalImpulseKgMmPerSec > 0);
        assert.ok(report.inputTurns * sign >= 0.001);
        assert.equal(report.finalPose.angleDeltaRad.length, 2);
        assert.equal(report.velocity.length, 8);
        assert.ok(report.finalPose.angleDeltaRad[0] * sign > 0);
        assert.ok(report.finalPose.angleDeltaRad[1] * sign > 0);
        assert.ok(report.relativePhysicalEnergyResidual <= 0.02);
        assert.ok(report.relativeProjectionPositiveEnergy <= 0.0005);
        assert.ok(report.maximumCorrectionMm <= 0.01);
      }
      assert.equal(result.airborne.status, 'passed', JSON.stringify(result.airborne.problem));
      assert.ok(result.airborne.maximumBaseDropMm > 0.03);
      assert.ok(Math.hypot(...result.airborne.velocity.slice(3, 6)) > 1e-7);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
