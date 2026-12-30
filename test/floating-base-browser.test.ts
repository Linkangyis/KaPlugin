import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { chromium } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'default Edge verifies declared actual floating-board intervals in both directions with complete ground/material/energy gates',
  {},
  async (t) => {
    const durationSec = Number(process.env.KAP_FLOATING_ACCEPTANCE_SECONDS ?? '.1');
    const minimumInputTurns = Number(process.env.KAP_FLOATING_ACCEPTANCE_TURNS ?? '0');
    assert.ok(
      Number.isFinite(durationSec) &&
        durationSec > 0 &&
        Number.isFinite(minimumInputTurns) &&
        minimumInputTurns >= 0,
    );
    const sourcePaths = [
      'src/mechanics/floating-base-physics.ts',
      'src/mechanics/floating-friction.ts',
      'src/mechanics/planar-contact.ts',
      'src/mechanics/planar-train-physics.ts',
      'src/mechanics/floating-ground-kkt.ts',
      'src/mechanics/floating-nullspace.ts',
      'src/mechanics/floating-energy.ts',
    ];
    const sourceHashes = await Promise.all(
      sourcePaths.map(async (path) => ({
        path,
        sha256: createHash('sha256')
          .update(await fs.readFile(path))
          .digest('hex'),
      })),
    );
    const server = await startBrowserTestServer(
      'floating-board-acceptance',
      '/floating-board-acceptance',
      '<!doctype html><body>Actual floating-board physics</body>',
    );
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    const results: unknown[] = [];
    try {
      for (const direction of [1, -1]) {
        browser = await chromium.launch({ channel: 'msedge', headless: true });
        const page = await browser.newPage();
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        page.on('crash', () => errors.push('BROWSER_PROCESS_CRASH'));
        await page.addInitScript('globalThis.__name=(value)=>value;');
        await page.goto(server.url);
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Performance.enable');
        const setup = await page.evaluate(
          async ({ direction, durationSec, minimumInputTurns }) => {
            const enginePath = '/src/core/engine.ts';
            const demoPath = '/src/io/gear-demo.ts';
            const solverPath = '/src/mechanics/floating-base-physics.ts';
            const { EditorEngine } = await import(enginePath);
            const { createGearMechanismDemo } = await import(demoPath);
            const { prepareFloatingBoardMechanism, createFloatingBoardStepper } = await import(solverPath);
            const engine = new EditorEngine();
            const demo = await createGearMechanismDemo(engine);
            const project = engine.getProject(demo.projectId);
            const before = JSON.stringify(project);
            const preparation = await prepareFloatingBoardMechanism(project, demo.mechanismId, {
              driveReaction: 'frame',
            });
            const state = globalThis as any;
            state.__floatingFixture = { project, before };
            if (preparation.status === 'ready') {
              state.__floatingStepper = createFloatingBoardStepper(preparation, {
                durationSec,
                minimumInputTurns,
                groundYmm: 0,
                groundFrictionCoefficient: 0.6,
                targetAngularVelocityRadPerSec: direction * 2 * Math.PI,
              });
            }
            return {
              status: preparation.status,
              reason: preparation.reason,
              sourceProject: project,
              representedPartIds: preparation.sourcePartIds,
              loadGeometryEvidence: preparation.preparation.loadGeometryEvidence,
            };
          },
          { direction, durationSec, minimumInputTurns },
        );
        assert.equal(setup.status, 'ready', setup.reason);
        assert.equal(setup.sourceProject.parts.length, 107);
        assert.equal(new Set(setup.representedPartIds).size, 107);
        let report: any;
        for (;;) {
          const batch = await page.evaluate(() => (globalThis as any).__floatingStepper.advance(100));
          if (batch.done) {
            report = batch.report;
            break;
          }
          if (Math.round(batch.sample.timeSec * 2000) % 2000 === 0) {
            t.diagnostic(JSON.stringify({ direction, acceptedTimeSec: batch.sample.timeSec }));
          }
        }
        const sourceUnchanged = await page.evaluate(
          () =>
            JSON.stringify((globalThis as any).__floatingFixture.project) ===
            (globalThis as any).__floatingFixture.before,
        );
        const sourceHashesEnd = await Promise.all(
          sourcePaths.map(async (path) => ({
            path,
            sha256: createHash('sha256')
              .update(await fs.readFile(path))
              .digest('hex'),
          })),
        );
        const runtimeMetrics = await cdp.send('Performance.getMetrics');
        const result = {
          direction,
          browserVersion: browser.version(),
          browserFlags: [],
          nodeVersion: process.version,
          nodeExecArgv: process.execArgv,
          hardware: {
            cpuModel: os.cpus()[0].model,
            logicalCpuCount: os.cpus().length,
            totalMemoryBytes: os.totalmem(),
          },
          sourceHashes,
          sourceHashesEnd,
          durationSec,
          minimumInputTurns,
          setup,
          errors,
          sourceUnchanged,
          runtimeMetrics,
          report,
        };
        await fs.mkdir('tmp/floating-base-physics', { recursive: true });
        await fs.writeFile(
          `tmp/floating-base-physics/edge-browser-test-${durationSec}s-${direction > 0 ? 'positive' : 'negative'}-${sourceHashes[0].sha256.slice(0, 12)}.json`,
          JSON.stringify(result, null, 2),
        );
        results.push(result);
        assert.deepEqual(sourceHashesEnd, sourceHashes);
        assert.deepEqual(errors, []);
        assert.equal(sourceUnchanged, true);
        assert.equal(report.status, 'passed', JSON.stringify(report.problem));
        assert.equal(report.steps, Math.ceil(durationSec * 2000));
        assert.equal(report.simulatedSeconds, durationSec);
        assert.equal(report.groundCertifiedIntervals, report.steps);
        assert.equal(report.materialCertifiedIntervals, report.steps);
        assert.equal(report.sourcePartIds.length, 107);
        assert.equal(report.conditions.driveReaction, 'frame');
        assert.equal(report.conditions.stepSec, 1 / 2000);
        assert.equal(report.conditions.densityKgM3, 700);
        assert.equal(report.conditions.groundFrictionCoefficient, 0.6);
        assert.equal(report.conditions.toothFrictionCoefficient, 0);
        assert.ok(report.acceptedToothImpulseTicks > 0 && report.acceptedPositionStabilizationCount > 0);
        assert.equal(report.acceptedRattleProjectionCount, 0);
        assert.equal(report.maximumAcceptedMaterialOverlapMm, 0);
        assert.ok(
          report.maximumCorrectionMm <= 0.01 &&
            report.relativePhysicalEnergyResidual <= 0.02 &&
            report.relativeProjectionPositiveEnergy <= 0.0005,
        );
        assert.equal(report.conditions.positionStabilization, 'split-mass-metric-configuration');
        assert.equal(report.conditions.energyNormalization, 'absolute-actual-trajectory-work-throughput');
        assert.equal(report.singleStepEnergyCertifiedIntervals, report.steps);
        assert.equal(report.trajectoryWorkCertifiedIntervals, report.steps);
        assert.ok(
          report.maximumSingleStepWorkResidualRatio <= 0.02 &&
            report.maximumSingleStepRepairGainRatio <= 0.0005,
        );
        assert.ok(
          report.relativeTrajectoryEnergyResidual <= 0.02 &&
            report.relativeMotorTrajectoryWorkDiscrepancy <= 0.02 &&
            report.relativeGravityTrajectoryWorkDiscrepancy <= 0.02,
        );
        assert.equal(
          report.trajectoryMotorWorkKgMm2PerSec2,
          report.trajectoryMotorPositiveWorkKgMm2PerSec2 - report.trajectoryMotorNegativeWorkKgMm2PerSec2,
        );
        assert.equal(
          report.trajectoryMotorAbsoluteWorkKgMm2PerSec2,
          report.trajectoryMotorPositiveWorkKgMm2PerSec2 + report.trajectoryMotorNegativeWorkKgMm2PerSec2,
        );
        assert.equal(
          report.trajectoryGravityWorkKgMm2PerSec2,
          report.trajectoryGravityPositiveWorkKgMm2PerSec2 - report.trajectoryGravityNegativeWorkKgMm2PerSec2,
        );
        assert.equal(
          report.trajectoryGravityAbsoluteWorkKgMm2PerSec2,
          report.trajectoryGravityPositiveWorkKgMm2PerSec2 + report.trajectoryGravityNegativeWorkKgMm2PerSec2,
        );
        assert.equal(
          report.energyReferenceKgMm2PerSec2,
          Math.max(
            report.initialKineticEnergyKgMm2PerSec2,
            report.trajectoryMotorAbsoluteWorkKgMm2PerSec2,
            report.trajectoryGravityAbsoluteWorkKgMm2PerSec2,
          ),
        );
        const independentlyRecomputed =
          report.finalKineticEnergyKgMm2PerSec2 -
          report.initialKineticEnergyKgMm2PerSec2 +
          report.potentialEnergyChangeKgMm2PerSec2 -
          report.trajectoryMotorWorkKgMm2PerSec2 -
          report.contactWorkKgMm2PerSec2 -
          report.positionEnergyChangeKgMm2PerSec2;
        assert.equal(report.independentTrajectoryEnergyResidualKgMm2PerSec2, independentlyRecomputed);
        assert.ok(direction * report.inputTurns >= minimumInputTurns);
        await browser.close();
        browser = undefined;
      }
      t.diagnostic(
        JSON.stringify(
          results.map((result: any) => ({
            direction: result.direction,
            status: result.report.status,
            acceptedTicks: result.report.steps,
            actualInputTurns: result.report.inputTurns,
            loadedToothTicks: result.report.acceptedToothImpulseTicks,
            baseDisplacementMm: result.report.maximumBaseDisplacementMm,
            baseRotationRad: result.report.maximumBaseRotationRad,
            correctionMm: result.report.maximumCorrectionMm,
            relativeWorkResidual: result.report.relativePhysicalEnergyResidual,
            relativeRepairGain: result.report.relativeProjectionPositiveEnergy,
          })),
        ),
      );
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
