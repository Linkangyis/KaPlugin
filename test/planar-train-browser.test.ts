import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { appendFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

/** A driver watchdog reports an infrastructure wait, never a physics result. */
let driverTraceFile: string | undefined;
function driverTrace(event: Record<string, unknown>) {
  if (!driverTraceFile) {
    mkdirSync('tmp/planar-train-physics', { recursive: true });
    driverTraceFile = `tmp/planar-train-physics/driver-trace-${Date.now()}.ndjson`;
  }
  appendFileSync(driverTraceFile, JSON.stringify(event) + '\n');
}
async function driverWait<T>(stage: string, operation: () => Promise<T>): Promise<T> {
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  driverTrace({ stage, event: 'begin', at: new Date(started).toISOString() });
  try {
    const value = await Promise.race([
      operation(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('BROWSER_DRIVER_WAIT_TIMEOUT: ' + stage + ' (no physical result recorded)')),
          30000,
        );
      }),
    ]);
    driverTrace({ stage, event: 'end', elapsedMs: Date.now() - started });
    return value;
  } catch (error) {
    driverTrace({ stage, event: 'error', error: String(error), elapsedMs: Date.now() - started });
    throw error;
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

test(
  'short loaded dynamics diagnostic preserves simultaneous contact, true load inertia and gravity accounts',
  {},
  async (t) => {
    const server = await startBrowserTestServer(
      'g1-load-short',
      '/g1-load-short',
      '<!doctype html><html><body>G1 loaded dynamics</body></html>',
    );
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      page.on('console', (item) => {
        if (item.text().startsWith('LOAD_DIAGNOSTIC')) {
          console.log(item.text());
        }
      });
      await page.addInitScript('globalThis.__name=(value)=>value;');
      await page.goto(server.url);
      const result = await page.evaluate(async () => {
        const enginePath = '/src/core/engine.ts';
        const demoPath = '/src/io/gear-demo.ts';
        const solverPath = '/src/mechanics/planar-train-physics.ts';
        const { EditorEngine } = await import(enginePath);
        const { createGearMechanismDemo } = await import(demoPath);
        const { prepareMechanismTrainPhysics, runPlanarTrainPhysics } = await import(solverPath);
        console.log('LOAD_DIAGNOSTIC imported');
        const engine = new EditorEngine();
        const demo = await createGearMechanismDemo(engine);
        const project = engine.getProject(demo.projectId);
        console.log('LOAD_DIAGNOSTIC demo');
        const preparation = await prepareMechanismTrainPhysics(project, demo.mechanismId, {
          includeSliderCrankLoads: true,
        });
        console.log('LOAD_DIAGNOSTIC prepared ' + preparation.status);
        const report = runPlanarTrainPhysics({
          rotors: preparation.rotors,
          loads: preparation.loads,
          gravityAccelerationMmPerSec2: preparation.gravityAccelerationMmPerSec2,
          motor: preparation.motor,
          durationSec: 0.15,
        });
        const strict = runPlanarTrainPhysics({
          rotors: preparation.rotors,
          loads: preparation.loads,
          gravityAccelerationMmPerSec2: preparation.gravityAccelerationMmPerSec2,
          motor: preparation.motor,
          durationSec: 0.15,
          maximumRelativeProjectionEnergyAdded: 0,
        });
        console.log('LOAD_DIAGNOSTIC solved ' + report.status);
        return {
          preparationStatus: preparation.status,
          reason: preparation.reason,
          frameEnvelopeStatus: preparation.frameEnvelopeEvidence?.status,
          strict,
          report,
        };
      });
      await fs.mkdir('tmp/planar-train-physics', { recursive: true });
      await fs.writeFile('tmp/planar-train-physics/edge-loaded-short.json', JSON.stringify(result, null, 2));
      assert.equal(result.preparationStatus, 'ready', result.reason);
      assert.equal(result.report.status, 'passed', JSON.stringify(result.report.problem));
      assert.equal(result.report.steps, 300);
      assert.ok(result.report.loadBodies[0].rodMass.massKg > 0);
      assert.ok(result.report.initialEffectiveInertiaKgMm2[2] > result.report.inertiaKgMm2[2]);
      assert.equal(result.frameEnvelopeStatus, 'passed');
      if (result.strict.projectionAcceptedEnergyAddedKgMm2PerSec2 > 0) {
        assert.equal(result.strict.status, 'failed');
        assert.equal(result.strict.problem?.code, 'PROJECTION_ENERGY_GAIN');
      } else {
        assert.equal(
          result.strict.status,
          'passed',
          'zero accepted net gain legitimately meets the zero diagnostic budget',
        );
      }
      assert.deepEqual(
        result.strict.angleDeltaRad,
        result.report.angleDeltaRad,
        'changing the energy acceptance budget never changes physical dynamics',
      );
      assert.ok(
        result.report.relativeGravityWorkDiscrepancy < 0.02 &&
          result.report.relativeConstraintEnergyResidual < 0.02,
      );
      assert.ok(Math.abs(result.report.energyBalanceResidualKgMm2PerSec2) < 1e-7);
      const report = result.report;
      t.diagnostic(
        JSON.stringify({
          status: report.status,
          seconds: report.simulatedSeconds,
          angles: report.angleDeltaRad,
          correctionMm: report.maximumCorrectionMm,
          rodMassKg: report.loadBodies[0].rodMass.massKg,
          sliderMassKg: report.loadBodies[0].sliderMass.massKg,
          gravityError: report.relativeGravityWorkDiscrepancy,
          constraintError: report.relativeConstraintEnergyResidual,
          totalEnergyError: report.relativePhysicalEnergyResidual,
          projectionEnergyFraction: report.relativeProjectionEnergyAdded,
          elapsedMs: report.elapsedMs,
        }),
      );
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);

test(
  'actual Edge runs both six-input-turn three-rotor contact proofs; all board mass is retained and the full slider load scope stays incomplete',
  {},
  async (t) => {
    const server = await startBrowserTestServer(
      'g1-train-physics',
      '/g1-train-physics',
      '<!doctype html><html><body>G1 train contact validation</body></html>',
    );
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('crash', () => errors.push('BROWSER_PROCESS_CRASH'));
      await page.addInitScript('globalThis.__name=(value)=>value;');
      await page.goto(server.url);
      const browserVersion = browser.version();
      const results = await page.evaluate(async () => {
        const enginePath = '/src/core/engine.ts';
        const demoPath = '/src/io/gear-demo.ts';
        const solverPath = '/src/mechanics/planar-train-physics.ts';
        const { EditorEngine } = await import(enginePath);
        const { createGearMechanismDemo } = await import(demoPath);
        const { prepareMechanismTrainPhysics, runPlanarTrainPhysics } = await import(solverPath);
        const engine = new EditorEngine();
        const demo = await createGearMechanismDemo(engine);
        const project = engine.getProject(demo.projectId);
        const before = JSON.stringify(project);
        const preparation = await prepareMechanismTrainPhysics(project, demo.mechanismId);
        const reports = [];
        for (const direction of [1, -1]) {
          const report = runPlanarTrainPhysics({
            rotors: preparation.rotors,
            motor: { ...preparation.motor, targetAngularVelocityRadPerSec: direction * 2 * Math.PI },
            durationSec: 6.5,
            minimumInputTurns: 6,
          });
          reports.push({ direction, report });
        }
        return {
          sourceUnchanged: before === JSON.stringify(project),
          boardCount: project.parts.length,
          preparationStatus: preparation.status,
          unsupportedBodyIds: preparation.unsupportedBodyIds,
          reports,
        };
      });
      await fs.mkdir('tmp/planar-train-physics', { recursive: true });
      await fs.writeFile(
        'tmp/planar-train-physics/edge-both-six-input-turns.json',
        JSON.stringify({ browserVersion, errors, ...results }, null, 2),
      );
      assert.deepEqual(errors, []);
      assert.equal(results.sourceUnchanged, true);
      assert.equal(results.boardCount, 107);
      assert.equal(results.preparationStatus, 'incomplete');
      assert.equal(results.unsupportedBodyIds.length, 2);
      for (const { direction, report } of results.reports) {
        assert.equal(report.status, 'passed', JSON.stringify(report.problem));
        assert.equal(report.steps, 13000);
        assert.equal(report.simulatedSeconds, 6.5);
        assert.equal(report.trajectoryCertification, 'complete');
        assert.ok(direction * report.inputTurns >= 6);
        assert.equal(report.certifiedTrajectorySegments, report.steps);
        assert.equal(report.maximumAcceptedOverlapDepthMm, 0);
        assert.ok(report.contactPairs.filter((pair: any) => pair.impulses > 0).length === 2);
        assert.ok(
          report.contactPairs.every(
            (pair: any) =>
              pair.acceptedMaterialChecks === report.steps &&
              pair.certifiedTrajectorySegments === report.steps,
          ),
        );
        assert.ok(Math.abs(report.angleDeltaRad[1] / report.angleDeltaRad[0] + 0.5) < 0.002);
        assert.ok(Math.abs(report.angleDeltaRad[2] / report.angleDeltaRad[0] - 1 / 6) < 0.002);
        assert.ok(Math.abs(report.energyBalanceResidualKgMm2PerSec2) < 1e-8);
        assert.ok(report.relativeWorkDiscrepancy <= 0.02);
        assert.ok(report.relativeProjectionEnergyAdded <= 0.0005);
        assert.deepEqual(report.gravityAccelerationMmPerSec2, [0, 0]);
        assert.match(report.scope, /Gravity=0/);
      }
      t.diagnostic(
        JSON.stringify({
          browserVersion,
          sourceUnchanged: results.sourceUnchanged,
          reports: results.reports.map(({ direction, report }: any) => ({
            direction,
            status: report.status,
            inputTurns: report.inputTurns,
            actualAngles: report.angleDeltaRad,
            correctionMm: report.maximumCorrectionMm,
            seconds: report.simulatedSeconds,
            certifiedIntervals: report.certifiedTrajectorySegments,
            elapsedMs: report.elapsedMs,
          })),
        }),
      );
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);

test(
  'actual loaded board mechanism transfers rod/slider mass and gravity through independent tooth-contact DOFs',
  {},
  async (t) => {
    const server = await driverWait('server-start', () =>
      startBrowserTestServer(
        'g1-loaded-train',
        '/g1-loaded-train',
        '<!doctype html><html><body>G1 loaded board mechanism validation</body></html>',
      ),
    );
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    const runtimeFlags = process.env.KAP_PHYSICS_EDGE_JS_FLAGS ?? '';
    const minimumInputTurns = Number(process.env.KAP_LOADED_ACCEPTANCE_TURNS ?? 6);
    const durationSec = Number(process.env.KAP_LOADED_ACCEPTANCE_SECONDS ?? 6.5);
    assert.ok(
      Number.isFinite(minimumInputTurns) &&
        minimumInputTurns > 0 &&
        Number.isFinite(durationSec) &&
        durationSec > 0,
    );
    const cycleEvidenceName =
      minimumInputTurns === 6 ? 'six-input-turns' : `${minimumInputTurns}-input-turns`;
    const selectedDirections = process.env.KAP_LOADED_ACCEPTANCE_DIRECTIONS ?? 'both';
    assert.ok(['both', 'forward', 'reverse'].includes(selectedDirections));
    const testDirections =
      selectedDirections === 'forward' ? [1] : selectedDirections === 'reverse' ? [-1] : [-1, 1];
    let activeDirection = 0;
    try {
      const errors: string[] = [];
      const reports: { direction: number; report: any }[] = [];
      let browserVersion = '';
      t.signal.addEventListener(
        'abort',
        () => {
          void browser?.close();
        },
        { once: true },
      );
      await fs.mkdir('tmp/planar-train-physics', { recursive: true });
      let sourceUnchanged = true;
      let boardCount = 0;
      for (const direction of testDirections) {
        activeDirection = direction;
        browser = await driverWait(`direction=${direction}:browser-launch`, () =>
          chromium.launch({
            channel: 'msedge',
            headless: true,
            args: runtimeFlags ? ['--js-flags=' + runtimeFlags] : [],
          }),
        );
        browserVersion = browser.version();
        const page = await browser.newPage();
        page.on('pageerror', (error) => errors.push(error.message));
        page.on('crash', () => errors.push('BROWSER_PROCESS_CRASH'));
        await page.addInitScript('globalThis.__name=(value)=>value;');
        await driverWait(`direction=${direction}:page-goto`, () => page.goto(server.url));
        await page.bringToFront();
        const setup = await driverWait(`direction=${direction}:prepare`, () =>
          page.evaluate(
            async ({ direction, minimumInputTurns, durationSec }) => {
              const enginePath = '/src/core/engine.ts';
              const demoPath = '/src/io/gear-demo.ts';
              const solverPath = '/src/mechanics/planar-train-physics.ts';
              const { EditorEngine } = await import(enginePath);
              const { createGearMechanismDemo } = await import(demoPath);
              const { prepareMechanismTrainPhysics, createPlanarTrainStepper } = await import(solverPath);
              const engine = new EditorEngine();
              const demo = await createGearMechanismDemo(engine);
              const project = engine.getProject(demo.projectId);
              const before = JSON.stringify(project);
              const preparation = await prepareMechanismTrainPhysics(project, demo.mechanismId, {
                includeSliderCrankLoads: true,
              });
              (globalThis as any).__loadedFixture = { project, before };
              (globalThis as any).__loadedStepper = createPlanarTrainStepper({
                rotors: preparation.rotors,
                loads: preparation.loads,
                gravityAccelerationMmPerSec2: preparation.gravityAccelerationMmPerSec2,
                motor: { ...preparation.motor, targetAngularVelocityRadPerSec: direction * 2 * Math.PI },
                durationSec,
                minimumInputTurns,
              });
              return {
                boardCount: project.parts.length,
                status: preparation.status,
                reason: preparation.reason,
                unsupportedBodyIds: preparation.unsupportedBodyIds,
                loadGeometryStatus: preparation.loadGeometryEvidence?.status,
                frameEnvelopeStatus: preparation.frameEnvelopeEvidence?.status,
                constructionDiagnostics: preparation.construction.diagnostics,
                loadGeometryReason: preparation.loadGeometryEvidence?.reason,
                loadGeometryEvidence: preparation.loadGeometryEvidence,
                unresolvedPairs: preparation.loadGeometryEvidence?.pairs.filter(
                  (pair: any) => pair.proof === 'unresolved',
                ),
                sourceProject: project,
              };
            },
            { direction, minimumInputTurns, durationSec },
          ),
        );
        const sourceHash = createHash('sha256').update(JSON.stringify(setup.sourceProject)).digest('hex');
        await driverWait(`direction=${direction}:preparation-write`, () =>
          fs.writeFile(
            `tmp/planar-train-physics/rattle-${direction > 0 ? 'forward' : 'reverse'}-preparation.json`,
            JSON.stringify({ browserVersion, runtimeFlags, direction, sourceHash, setup }, null, 2),
          ),
        );
        assert.equal(setup.status, 'ready', setup.reason);
        assert.deepEqual(setup.unsupportedBodyIds, []);
        assert.equal(setup.loadGeometryStatus, 'passed');
        assert.equal(setup.frameEnvelopeStatus, 'passed');
        boardCount = setup.boardCount;
        for (let batchIndex = 0; ; batchIndex++) {
          await driverWait(`direction=${direction}:batch=${batchIndex}:bringToFront`, () =>
            page.bringToFront(),
          );
          const batch = await driverWait(`direction=${direction}:batch=${batchIndex}:evaluate`, () =>
            page.evaluate(() => (globalThis as any).__loadedStepper.advance(200)),
          );
          await driverWait(`direction=${direction}:batch=${batchIndex}:progress-write`, () =>
            fs.writeFile(
              `tmp/planar-train-physics/rattle-${direction > 0 ? 'forward' : 'reverse'}-progress.json`,
              JSON.stringify(
                { direction, runtimeFlags, sourceHash, done: batch.done, sample: batch.sample },
                null,
                2,
              ),
            ),
          );
          if (batch.sample && Math.round(batch.sample.timeSec * 2000) % 2000 === 0) {
            console.log(
              'LOADED_CYCLE ' +
                JSON.stringify({
                  direction,
                  timeSec: batch.sample.timeSec,
                  angles: batch.sample.angleDeltaRad,
                }),
            );
          }
          if (batch.done) {
            reports.push({ direction, report: batch.report });
            await fs.writeFile(
              `tmp/planar-train-physics/rattle-${direction > 0 ? 'forward' : 'reverse'}-${cycleEvidenceName}.json`,
              JSON.stringify(
                { browserVersion, runtimeFlags, direction, sourceHash, report: batch.report },
                null,
                2,
              ),
            );
            break;
          }
        }
        sourceUnchanged &&= await page.evaluate(
          () =>
            JSON.stringify((globalThis as any).__loadedFixture.project) ===
            (globalThis as any).__loadedFixture.before,
        );
        await browser.close();
        browser = undefined;
      }
      const results = { sourceUnchanged, boardCount, reports };
      await fs.writeFile(
        `tmp/planar-train-physics/edge-loaded-${selectedDirections}-${cycleEvidenceName}.json`,
        JSON.stringify(
          { browserVersion, runtimeFlags, testedDirections: selectedDirections, errors, ...results },
          null,
          2,
        ),
      );
      assert.deepEqual(errors, []);
      assert.equal(results.sourceUnchanged, true);
      assert.equal(results.boardCount, 107);
      for (const { direction, report } of results.reports) {
        assert.equal(report.status, 'passed', JSON.stringify(report.problem));
        assert.equal(report.steps, Math.ceil(durationSec * 2000));
        assert.equal(report.simulatedSeconds, durationSec);
        assert.equal(report.trajectoryCertification, 'complete');
        assert.ok(direction * report.inputTurns >= minimumInputTurns);
        assert.equal(report.certifiedTrajectorySegments, report.steps);
        assert.equal(report.maximumAcceptedOverlapDepthMm, 0);
        assert.equal(report.loadBodies.length, 1);
        assert.deepEqual(report.gravityAccelerationMmPerSec2, [0, -9810]);
        assert.ok(report.loadBodies[0].rodMass.massKg > 0 && report.loadBodies[0].sliderMass.massKg > 0);
        assert.ok(report.initialEffectiveInertiaKgMm2[2] > report.inertiaKgMm2[2]);
        assert.ok(direction * report.angleDeltaRad[2] >= 2 * Math.PI);
        assert.ok(Math.abs(report.angleDeltaRad[1] / report.angleDeltaRad[0] + 0.5) < 0.002);
        assert.ok(Math.abs(report.angleDeltaRad[2] / report.angleDeltaRad[0] - 1 / 6) < 0.002);
        assert.ok(
          report.relativeWorkDiscrepancy <= 0.02 &&
            report.relativeGravityWorkDiscrepancy <= 0.02 &&
            report.relativeConstraintEnergyResidual <= 0.02,
        );
        assert.ok(Math.abs(report.energyBalanceResidualKgMm2PerSec2) < 1e-7);
        assert.ok(report.relativeProjectionEnergyAdded <= 0.0005);
      }
      t.diagnostic(
        JSON.stringify({
          browserVersion,
          reports: results.reports.map(({ direction, report }: any) => ({
            direction,
            status: report.status,
            inputTurns: report.inputTurns,
            angles: report.angleDeltaRad,
            effectiveInertia: report.initialEffectiveInertiaKgMm2,
            rodMassKg: report.loadBodies[0].rodMass.massKg,
            sliderMassKg: report.loadBodies[0].sliderMass.massKg,
            gravityWork: report.gravityDisplacementWorkKgMm2PerSec2,
            gravityError: report.relativeGravityWorkDiscrepancy,
            constraintError: report.relativeConstraintEnergyResidual,
            projectionEnergyFraction: report.relativeProjectionEnergyAdded,
            elapsedMs: report.elapsedMs,
          })),
        }),
      );
    } catch (error) {
      await fs.writeFile(
        `tmp/planar-train-physics/driver-${runtimeFlags ? 'diagnostic-js-flags' : 'default'}-${activeDirection > 0 ? 'forward' : 'reverse'}-error.json`,
        JSON.stringify(
          {
            type: 'validation-runtime-error',
            at: new Date().toISOString(),
            runtimeFlags,
            direction: activeDirection,
            stepAndAcceptanceThresholdsUnchanged: true,
            minimumInputTurns,
            durationSec,
            driverTraceFile,
            finalPhysicalResult: 'not-recorded',
            error: String(error),
            stack: (error as Error).stack,
          },
          null,
          2,
        ),
      );
      throw error;
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
