import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { appendFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

const enabled = process.env.KAP_G2_FLOATING_LONG === '1';
test(
  'actual 35-board floating internal gear completes both full output cycles with independent contact-driven shafts',
  { skip: !enabled },
  async (t) => {
    const browserFlags =
      process.env.KAP_G2_FLOATING_BROWSER_NO_TURBOFAN === '1' ? ['--js-flags=--no-turbofan'] : [];
    const label = browserFlags.length ? 'no-turbofan-diagnostic' : 'default-edge';
    const stamp = Date.now();
    const directory = 'tmp/g2-floating-physics';
    const file = `${directory}/long-${label}-${stamp}.json`;
    const trace = `${directory}/long-${label}-${stamp}.ndjson`;
    await mkdir(directory, { recursive: true });
    const sourceFiles = [
      'src/mechanics/floating-base-physics.ts',
      'src/mechanics/floating-friction.ts',
      'src/mechanics/planar-contact.ts',
      'src/mechanics/g2-physical-preparation.ts',
      'src/mechanics/g2-floating-adapter.ts',
    ];
    const hashes = async () =>
      Object.fromEntries(
        await Promise.all(
          sourceFiles.map(async (path) => [
            path,
            createHash('sha256')
              .update(await readFile(path))
              .digest('hex'),
          ]),
        ),
      );
    const evidence: any = {
      scope:
        'Actual original staged 35-board rotating internal pair; 8 seconds and at least 4 input turns per direction; complete requested-time material/ground/energy evidence. No wood strength, glue strength or measured friction claims.',
      environment: { node: process.version, nodeHostFlags: process.execArgv, browserFlags, headless: true },
      sourceHashes: await hashes(),
      conditions: {
        durationSec: 8,
        minimumInputTurns: 4,
        groundYmm: 0,
        groundFrictionCoefficient: 0.6,
        stepSec: 1 / 2000,
        maximumCorrectionMm: 0.01,
        maximumRelativeEnergyResidual: 0.02,
        maximumRelativeProjectionEnergyAdded: 0.0005,
      },
      reports: [],
      errors: [],
      completed: false,
    };
    const save = () => writeFile(file, JSON.stringify(evidence, null, 2));
    await save();
    const server = await startBrowserTestServer(
      'g2-floating-long',
      '/__g2_floating_long',
      '<!doctype html><html><body>Actual G2 full-cycle physical proof</body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true, args: browserFlags });
      evidence.environment.browserVersion = browser.version();
      const page = await browser.newPage();
      let rejectCrash: (reason: Error) => void = () => undefined;
      const crashed = new Promise<never>((_resolve, reject) => {
        rejectCrash = reject;
      });
      void crashed.catch(() => undefined);
      const waitForPage = <T>(operation: Promise<T>) => Promise.race([operation, crashed]);
      page.on('pageerror', (error) => {
        evidence.errors.push(error.stack ?? error.message);
        appendFileSync(
          trace,
          JSON.stringify({ event: 'pageerror', error: error.stack ?? error.message }) + '\n',
        );
      });
      page.on('crash', () => {
        evidence.errors.push('browser renderer crashed');
        appendFileSync(
          trace,
          JSON.stringify({ event: 'renderer-crash', at: new Date().toISOString() }) + '\n',
        );
        rejectCrash(
          new Error(
            'BROWSER_RENDERER_CRASHED: no completed physical result; the last accepted heartbeat is diagnostic only.',
          ),
        );
      });
      page.on('console', (item) => {
        if (item.text().startsWith('G2_FLOATING_LONG ')) {
          const text = item.text().slice('G2_FLOATING_LONG '.length);
          appendFileSync(trace, text + '\n');
          console.log('G2_FLOATING_LONG ' + text);
        }
      });
      await page.addInitScript('window.__name = value => value;');
      await page.goto(server.url);
      const source = await waitForPage(
        page.evaluate(async () => {
          const enginePath = '/src/core/engine.ts';
          const demoPath = '/src/io/g2-demo.ts';
          const adapterPath = '/src/mechanics/g2-floating-adapter.ts';
          const { EditorEngine } = await import(enginePath);
          const { createG2MechanismDemo } = await import(demoPath);
          const adapter = await import(adapterPath);
          const engine = new EditorEngine();
          const demo = await createG2MechanismDemo(engine, 'internal');
          const project = engine.getProject(demo.projectId);
          const preparation = await adapter.prepareG2FloatingBoardMechanism(project, demo.mechanismId, {
            driveReaction: 'frame',
          });
          if (preparation.status !== 'ready') {
            throw new Error(
              JSON.stringify({
                code: preparation.g2Preparation.code,
                reason: preparation.reason,
                diagnostics: preparation.g2Preparation.construction?.diagnostics,
              }),
            );
          }
          (window as any).__g2Long = { project, preparation, adapter, before: JSON.stringify(project) };
          return {
            project,
            mechanismId: demo.mechanismId,
            stageCount: demo.stageCount,
            partCount: project.parts.length,
            sourceDigest: preparation.g2Preparation.sourceDigest,
            declaredDensityKgM3: preparation.declaredDensityKgM3,
          };
        }),
      );
      evidence.source = source;
      await save();
      for (const sign of [1, -1]) {
        const result = await waitForPage(
          page.evaluate(
            async ({ sign, conditions }) => {
              const { project, preparation, adapter, before } = (window as any).__g2Long;
              const stepper = adapter.createG2FloatingBoardStepper(project, preparation, {
                ...conditions,
                targetAngularVelocityRadPerSec: sign * 2 * Math.PI,
              });
              let batch = stepper.advance(100);
              let lastLogged = -Infinity;
              while (true) {
                if (batch.sample && batch.sample.timeSec - lastLogged >= 0.25 - 1e-10) {
                  lastLogged = batch.sample.timeSec;
                  console.log(
                    'G2_FLOATING_LONG ' +
                      JSON.stringify({
                        sign,
                        seconds: batch.sample.timeSec,
                        angles: batch.sample.angleDeltaRad,
                      }),
                  );
                }
                if (batch.done) {
                  return { sign, report: batch.report, sourceUnchanged: JSON.stringify(project) === before };
                }
                await new Promise((resolve) => setTimeout(resolve, 0));
                batch = stepper.advance(100);
              }
            },
            { sign, conditions: evidence.conditions },
          ),
        );
        evidence.reports.push(result);
        await save();
        // Preserve a failed first-direction report instead of replacing it with
        // a smaller request, an adaptive precision retry or another environment.
        if (result.report.status !== 'passed') {
          break;
        }
      }
      evidence.finalSourceHashes = await hashes();
      evidence.completed =
        evidence.reports.length === 2 && evidence.reports.every((r: any) => r.report.status === 'passed');
      await save();
      assert.deepEqual(evidence.errors, []);
      assert.deepEqual(evidence.finalSourceHashes, evidence.sourceHashes);
      assert.equal(
        evidence.reports.length,
        2,
        JSON.stringify(
          evidence.reports.map((r: any) => ({
            sign: r.sign,
            status: r.report.status,
            problem: r.report.problem,
          })),
        ),
      );
      for (const { sign, report, sourceUnchanged } of evidence.reports) {
        assert.equal(sourceUnchanged, true);
        assert.equal(report.status, 'passed', JSON.stringify(report.problem));
        assert.equal(report.steps, 16000);
        assert.equal(report.simulatedSeconds, 8);
        assert.equal(report.groundCertifiedIntervals, 16000);
        assert.equal(report.materialCertifiedIntervals, 16000);
        assert.equal(report.sourcePartIds.length, 35);
        assert.equal(report.maximumAcceptedMaterialOverlapMm, 0);
        assert.ok(report.acceptedToothImpulseTicks > 0);
        assert.ok(report.maximumAcceptedToothNormalImpulseKgMmPerSec > 0);
        assert.ok(report.inputTurns * sign >= 4);
        assert.ok(report.finalPose.angleDeltaRad[1] * sign >= 2 * Math.PI);
        assert.equal(report.finalPose.angleDeltaRad.length, 2);
        assert.equal(report.velocity.length, 8);
        assert.ok(report.relativePhysicalEnergyResidual <= 0.02);
        assert.ok(report.relativeProjectionPositiveEnergy <= 0.0005);
        assert.ok(report.maximumCorrectionMm <= 0.01);
      }
      t.diagnostic(
        JSON.stringify({
          evidence: file,
          environment: evidence.environment,
          reports: evidence.reports.map((r: any) => ({
            sign: r.sign,
            status: r.report.status,
            turns: r.report.inputTurns,
            steps: r.report.steps,
            work: r.report.relativePhysicalEnergyResidual,
            gain: r.report.relativeProjectionPositiveEnergy,
            elapsedMs: r.report.elapsedMs,
          })),
        }),
      );
    } catch (error) {
      evidence.driverError = String(error);
      evidence.completed = false;
      await save();
      throw error;
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
