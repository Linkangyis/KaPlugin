import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

test(
  'static default Edge verifies original38 cam supported intervals and fail-closed loaded-path gates',
  {},
  async (testContext) => {
    const files = [
      'src/mechanics/cam-finite-face-step.ts',
      'src/mechanics/cam-finite-face-mass.ts',
      'src/mechanics/board-coordinate-path.ts',
      'src/mechanics/cam-contact-continuation.ts',
      'src/mechanics/floating-normal-subspace-force.ts',
      'src/mechanics/cam-floating-dynamics.ts',
      'src/mechanics/g2-cam-physical-preparation.ts',
      'src/mechanics/g2-cam-material-boundaries.ts',
      'src/mechanics/board-ground-boundaries.ts',
      'src/mechanics/mixed-board-boundaries.ts',
      'src/mechanics/floating-base-physics.ts',
      'src/mechanics/floating-energy.ts',
      'src/mechanics/floating-contact-force.ts',
      'src/mechanics/floating-refined-mass.ts',
      'src/mechanics/floating-precise-sums.ts',
      'src/mechanics/floating-nullspace.ts',
      'src/mechanics/board-motion-chain.ts',
      'src/mechanics/board-motion-bounds.ts',
    ];
    const hashes = async () =>
      Object.fromEntries(
        await Promise.all(
          files.map(async (path) => [
            path,
            createHash('sha256')
              .update(await readFile(path))
              .digest('hex'),
          ]),
        ),
      );
    const sourceHashes = await hashes();
    const bundle = await build({
      stdin: {
        contents: `import {getG2DesignPrototype} from './src/io/g2-demo'; import {prepareCamPhysicalMechanism} from './src/mechanics/g2-cam-physical-preparation'; import * as cam from './src/mechanics/cam-floating-dynamics'; import {localToWorld} from './src/core/geometry'; import {createCamMaterialBoundaries,sampleCamMaterialParts,queryCamTrialMaterialContacts} from './src/mechanics/g2-cam-material-boundaries'; globalThis.camTest={getG2DesignPrototype,prepareCamPhysicalMechanism,localToWorld,createCamMaterialBoundaries,sampleCamMaterialParts,queryCamTrialMaterialContacts,...cam};`,
        resolveDir: process.cwd(),
      },
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      write: false,
    });
    const javascript = bundle.outputFiles[0].contents;
    const server = createServer((req, res) => {
      res.setHeader('Content-Type', req.url === '/entry.js' ? 'text/javascript' : 'text/html');
      res.end(
        req.url === '/entry.js'
          ? javascript
          : '<!doctype html><html><body>Actual cam board dynamics<script type="module" src="/entry.js"></script></body></html>',
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const browser = await chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true });
    testContext.signal.addEventListener(
      'abort',
      () => {
        void browser.close();
      },
      { once: true },
    );
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
      page.on('console', (message) => {
        if (message.text().startsWith('CAM_PHASE ') || message.text().startsWith('CAM_PENDING ')) {
          console.log(message.text());
        }
      });
      await page.addInitScript('globalThis.__name = value => value;');
      await page.goto('http://127.0.0.1:' + (server.address() as any).port + '/');
      await page.waitForFunction(() => Boolean((window as any).camTest));
      const result = await page.evaluate(async () => {
        const api = (window as any).camTest;
        console.log('CAM_PHASE actual source');
        const project = await api.getG2DesignPrototype('cam');
        const before = JSON.stringify(project);
        const source = await api.prepareCamPhysicalMechanism(project, project.mechanics.mechanisms[0].id, {
          driveReaction: 'frame',
        });
        if (source.status !== 'ready') {
          return { sourceStatus: source.status, code: source.code, reason: source.reason };
        }
        const prepared = api.prepareCamFloatingDynamics(project, source);
        const pose = {
          positionWorldMm: [...source.basePositionWorldMm],
          rotationWorld: [...source.baseRotationWorld],
          mechanism: { camAngleDeltaRad: 0, followerDisplacementMm: 0, rollerAngleDeltaRad: 0 },
        };
        const surfaces = api.camGroundSurfaceSummary(project, prepared);
        const contacts = api.camGroundContacts(project, prepared, pose, 0, 0.6);
        const reports: Record<string, any> = {};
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
        const capability = {
          copied: rejection(() => api.camGroundContacts(project, { ...prepared }, pose, 0, 0.6)),
          stale: rejection(() => api.camGroundContacts(changed, prepared, pose, 0, 0.6)),
          copiedSource: rejection(() => api.prepareCamFloatingDynamics(project, { ...source })),
        };
        const run = (name: string, options: any) => {
          console.log('CAM_PHASE ' + name);
          try {
            const stepper = api.createCamFloatingStepper(project, prepared, options);
            const samples = [];
            let next = stepper.advance(1);
            while (!next.done) {
              if (next.sample) {
                samples.push(next.sample);
              }
              if (
                next.pending &&
                (next.pending.pendingSegments < 3 || next.pending.pendingSegments % 16 === 0)
              ) {
                console.log('CAM_PENDING ' + name + ' ' + JSON.stringify(next.pending));
              }
              next = stepper.advance(1);
            }
            if (next.sample) {
              samples.push(next.sample);
            }
            reports[name] = { report: next.report, samples };
          } catch (error) {
            reports[name] = {
              exception: {
                name: (error as any).name,
                code: (error as any).code,
                message: String((error as any).message ?? error),
                stack: (error as any).stack,
              },
            };
          }
        };
        const air = structuredClone(pose);
        air.positionWorldMm[1] += 20;
        air.mechanism.followerDisplacementMm = 2;
        run('airborne', { durationSec: 0.001, initialPose: air, motorEnabled: false });
        const mutableOptions = {
          durationSec: 0.0005,
          initialPose: structuredClone(air),
          initialVelocity: Array(9).fill(0),
          motorEnabled: false,
        };
        const captured = api.createCamFloatingStepper(project, prepared, mutableOptions);
        mutableOptions.durationSec = -1;
        mutableOptions.initialPose.mechanism.followerDisplacementMm = 100;
        mutableOptions.initialVelocity[1] = 100;
        let capturedResult = captured.advance(2);
        while (!capturedResult.done) {
          capturedResult = captured.advance(2);
        }
        const capturedOptionsReport = capturedResult.report;
        const invalidStepper = api.createCamFloatingStepper(project, prepared, { durationSec: -1 });
        let firstError: unknown;
        let secondError: unknown;
        try {
          invalidStepper.advance();
        } catch (error) {
          firstError = error;
        }
        try {
          invalidStepper.advance();
        } catch (error) {
          secondError = error;
        }
        const errorLatched = firstError instanceof Error && firstError === secondError;
        for (const direction of [1, -1]) {
          run(direction > 0 ? 'positive' : 'negative', {
            durationSec: 0.001,
            targetAngularVelocityRadPerSec: direction * 2 * Math.PI,
          });
        }
        // Find first vertical contact from the REAL finite cut edges. This is
        // a geometric fixture, never the preview's prescribed lift function.
        const boundary = api.createCamMaterialBoundaries(project, source);
        const risePose = structuredClone(pose);
        risePose.mechanism.camAngleDeltaRad = 0.6;
        const posed = api.sampleCamMaterialParts(project, boundary, risePose.mechanism);
        const camPart = posed.find((p: any) => p.id === source.contactSource.camPartId);
        const wheel = posed.find((p: any) => p.id === source.contactSource.rollerPartIds[0]);
        const ring = (p: any) => p.outline.map((xy: any) => api.localToWorld(p, [xy[0], xy[1], 0]));
        const camRing = ring(camPart);
        const wheelRing = ring(wheel);
        let lift = -Infinity;
        const edgeHeight = (edge: any[], x: number) => {
          const [a, b] = edge;
          if (a[0] === b[0] || x < Math.min(a[0], b[0]) || x > Math.max(a[0], b[0])) {
            return undefined;
          }
          return a[1] + ((x - a[0]) * (b[1] - a[1])) / (b[0] - a[0]);
        };
        for (const c of camRing) {
          for (let i = 0; i < wheelRing.length; i++) {
            const y = edgeHeight([wheelRing[i], wheelRing[(i + 1) % wheelRing.length]], c[0]);
            if (y !== undefined) {
              lift = Math.max(lift, c[1] - y);
            }
          }
        }
        for (const w of wheelRing) {
          for (let i = 0; i < camRing.length; i++) {
            const y = edgeHeight([camRing[i], camRing[(i + 1) % camRing.length]], w[0]);
            if (y !== undefined) {
              lift = Math.max(lift, y - w[1]);
            }
          }
        }
        risePose.mechanism.followerDisplacementMm = lift;
        const riseContacts = api.queryCamTrialMaterialContacts(project, boundary, risePose.mechanism, 0.003);
        const riseGeometry = api.certifyCamFloatingPath(project, prepared, risePose, risePose, 0);
        run('loaded-rise', {
          durationSec: 0.001,
          initialPose: risePose,
          targetAngularVelocityRadPerSec: 2 * Math.PI,
        });
        run('extended-rise', {
          durationSec: 0.005,
          initialPose: risePose,
          targetAngularVelocityRadPerSec: 2 * Math.PI,
        });
        run('feature-switch', {
          durationSec: 0.02,
          initialPose: risePose,
          targetAngularVelocityRadPerSec: 2 * Math.PI,
        });

        const rollerVelocity = Array(9).fill(0);
        rollerVelocity[8] = 1;
        run('independent-roller', {
          durationSec: 0.0005,
          initialVelocity: rollerVelocity,
          motorEnabled: false,
        });
        const nearStop = structuredClone(pose);
        nearStop.mechanism.followerDisplacementMm = 9.999;
        const stopVelocity = Array(9).fill(0);
        stopVelocity[7] = 10;
        run('upper-stop', {
          durationSec: 0.0005,
          initialPose: nearStop,
          initialVelocity: stopVelocity,
          motorEnabled: false,
        });
        const airStop = structuredClone(nearStop);
        airStop.positionWorldMm[1] += 20;
        run('upper-stop-airborne', {
          durationSec: 0.0005,
          initialPose: airStop,
          initialVelocity: stopVelocity,
          motorEnabled: false,
        });
        run('unsupported-friction', { durationSec: 0.0005, camFrictionCoefficient: 0.2 });
        const controller = new AbortController();
        controller.abort();
        run('cancelled', { durationSec: 0.0005, signal: controller.signal });
        const outside = structuredClone(pose);
        outside.mechanism.followerDisplacementMm = 10.00001;
        const invalid = {
          budget: rejection(() =>
            api
              .createCamFloatingStepper(project, prepared, { durationSec: 0.001, maximumCorrectionMm: 0.02 })
              .advance(),
          ),
          travel: rejection(() =>
            api
              .createCamFloatingStepper(project, prepared, { durationSec: 0.001, initialPose: outside })
              .advance(),
          ),
        };
        console.log('CAM_PHASE complete material turn');
        const end = structuredClone(pose);
        end.mechanism.camAngleDeltaRad = 2 * Math.PI;
        const wrongBranch = api.certifyCamFloatingPath(project, prepared, pose, end, 0);
        return {
          sourceStatus: source.status,
          sourceDigest: source.sourceDigest,
          sourcePartIds: source.sourcePartIds,
          bodyCounts: source.rigidBodies.map((body: any) => ({ role: body.role, count: body.parts.length })),
          coordinateUnits: prepared.coordinateUnits,
          productionPassed: prepared.productionPassed,
          surfaces,
          groundContacts: contacts,
          initialPose: pose,
          airPose: air,
          reports,
          capturedOptionsReport,
          errorLatched,
          capability,
          invalid,
          wrongBranch,
          riseFixture: { pose: risePose, contacts: riseContacts, geometry: riseGeometry },
          sourceUnchanged: JSON.stringify(project) === before,
        };
      });
      await mkdir('tmp/cam-floating-dynamics', { recursive: true });
      await writeFile(
        'tmp/cam-floating-dynamics/actual38-default-edge.json',
        JSON.stringify(
          {
            environment:
              'Static browser bundle, default Edge JavaScript, sandbox enabled; no Vite and no JS flags',
            browser: browser.version(),
            sourceHashes,
            errors,
            ...result,
          },
          null,
          2,
        ),
      );
      assert.equal(result.sourceStatus, 'ready', JSON.stringify(result));
      assert.equal(result.sourcePartIds!.length, 38);
      assert.deepEqual(result.coordinateUnits, ['rad', 'mm', 'rad']);
      assert.equal(result.productionPassed, false);
      assert.deepEqual(result.bodyCounts, [
        { role: 'frame', count: 16 },
        { role: 'cam', count: 13 },
        { role: 'follower', count: 8 },
        { role: 'roller', count: 1 },
      ]);
      assert.equal(result.surfaces!.length, 38);
      assert.equal(new Set(result.surfaces!.map((row: any) => row.bodyId)).size, 4);
      assert.ok(result.groundContacts!.length > 0);
      assert.ok(
        result.groundContacts!.every(
          (row: any) => row.normalJacobian.length === 9 && row.normalJacobian.every(Number.isFinite),
        ),
      );
      for (const rejected of Object.values(result.capability!)) {
        assert.equal(rejected.rejected, true);
      }
      for (const rejected of Object.values(result.invalid!)) {
        assert.equal(rejected.rejected, true);
      }
      const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);
      const report = (name: string) => {
        const evidence = result.reports![name];
        assert.equal(evidence.exception, undefined, JSON.stringify(evidence));
        return evidence.report;
      };
      assert.equal(result.capturedOptionsReport!.status, 'passed');
      assert.equal(result.capturedOptionsReport!.requestedSeconds, 0.0005);
      near(result.capturedOptionsReport!.finalPose.mechanism.followerDisplacementMm, 2);
      near(result.capturedOptionsReport!.velocity[1], -4.905);
      assert.equal(result.errorLatched, true);
      const air = report('airborne');
      assert.equal(air.status, 'passed', JSON.stringify(air.problem));
      assert.equal(air.steps, 2);
      near(
        air.finalPose.positionWorldMm[1] - result.airPose!.positionWorldMm[1],
        (-9810 * 0.001 ** 2) / 2,
        1e-10,
      );
      near(air.velocity[1], -9.81, 1e-9);
      near(air.finalPose.mechanism.followerDisplacementMm, 2, 1e-10);
      near(air.finalPose.mechanism.camAngleDeltaRad, 0, 1e-10);
      near(air.finalPose.mechanism.rollerAngleDeltaRad, 0, 1e-10);
      for (const [name, direction] of [
        ['positive', 1],
        ['negative', -1],
      ] as const) {
        const r = report(name);
        assert.equal(r.status, 'passed', JSON.stringify(r.problem));
        assert.equal(r.steps, 2);
        assert.ok(direction * r.inputTurns > 0);
        assert.equal(r.conditions.camFrictionCoefficient, 0);
        assert.equal(r.materialCertifiedIntervals, 2);
        assert.equal(r.groundCertifiedIntervals, 2);
        assert.equal(r.energyCertifiedIntervals, 2);
        assert.ok(r.acceptedCamAxisBranches > 0);
        assert.ok(r.maximumCorrectionMm <= 0.01);
        assert.ok(r.maximumSingleStepWorkRatio <= 0.02);
        assert.ok(r.maximumSingleStepRepairRatio <= 0.0005);
        assert.equal(r.productionPassed, false);
      }
      const rise = report('loaded-rise');
      assert.equal(result.riseFixture!.geometry.material.status, 'passed');
      assert.equal(result.riseFixture!.geometry.ground.status, 'passed');
      assert.equal(
        rise.status,
        'passed',
        JSON.stringify({
          problem: rise.problem,
          energy: rise.energy,
          geometry: rise.geometryFailure,
          operator: rise.operatorFailure,
        }),
      );
      assert.equal(rise.steps, 2);
      assert.equal(rise.acceptedFiniteFaceSegments, 2);
      assert.equal(rise.acceptedMidpointCamForceSegments, 0);
      assert.equal(rise.acceptedConfigurationRepairs, 0);
      assert.ok(rise.maximumMidpointForceIterations <= 32);
      assert.ok(
        rise.acceptedCamImpulseTicks >= 1,
        'The rising phase must transmit a real cam/roller normal impulse.',
      );
      assert.equal(rise.materialCertifiedIntervals, rise.steps);
      assert.equal(rise.groundCertifiedIntervals, rise.steps);
      assert.equal(rise.energyCertifiedIntervals, rise.steps);
      assert.ok(rise.maximumSingleStepWorkRatio <= 0.02);
      assert.ok(rise.maximumSingleStepRepairRatio <= 0.0005);
      assert.ok(rise.followerTravelMm > 0);
      assert.equal(rise.productionPassed, false);
      // The owning integrator now consumes the actual contact curve. The old
      // affine counterexample remains in cam-finite-face-path-browser.test.ts.
      const extended = report('extended-rise');
      assert.equal(extended.status, 'passed', JSON.stringify(extended.problem));
      assert.equal(extended.completedGridTicks, 10);
      assert.equal(extended.acceptedFiniteFaceSegments, 10);
      assert.equal(extended.simulatedSeconds, 0.005);
      assert.equal(extended.materialCertifiedIntervals, 10);
      assert.equal(extended.groundCertifiedIntervals, 10);
      assert.equal(extended.energyCertifiedIntervals, 10);
      assert.equal(extended.productionPassed, false);
      assert.equal(extended.acceptedConfigurationRepairs, 0);
      const switched = report('feature-switch');
      assert.equal(
        switched.status,
        'passed',
        JSON.stringify({
          problem: switched.problem,
          attempt: switched.finiteFaceAttempt,
          energy: switched.energy,
        }),
      );
      assert.equal(switched.steps, 40);
      const roller = report('independent-roller');
      assert.equal(roller.status, 'passed', JSON.stringify(roller.problem));
      assert.ok(roller.rollerAngleTravelRad > 0);
      assert.ok(roller.velocity[8] > 0.9);
      assert.equal(roller.steps, 1);
      const stop = report('upper-stop-airborne');
      assert.equal(stop.status, 'passed', JSON.stringify(stop.problem));
      assert.equal(stop.steps, 1);
      assert.equal(stop.completedGridTicks, 1);
      assert.equal(stop.acceptedStopEvents.length, 1);
      assert.equal(stop.acceptedStopEvents[0].side, 'upper');
      assert.ok(stop.acceptedStopEvents[0].partIds.length >= 2);
      assert.ok(stop.acceptedStopEvents[0].kineticChange <= 0);
      assert.ok(stop.finalPose.mechanism.followerDisplacementMm <= 10);
      assert.equal(stop.materialCertifiedSegments, 2);
      // The supported guide impact is separate from the still-unresolved ground
      // opening/return chronology. Keep that physical counterexample visible.
      const groundReturn = report('upper-stop');
      assert.equal(groundReturn.status, 'failed');
      assert.equal(groundReturn.problem.code, 'TRAJECTORY_ENERGY_BUDGET');
      assert.equal(groundReturn.acceptedStopEvents.length, 0);
      assert.equal(groundReturn.rejectedTick.verifiedEvents.length, 1);
      assert.equal(groundReturn.steps, 0);
      assert.equal(groundReturn.simulatedSeconds, 0);
      assert.equal(groundReturn.completedGridTicks, 0);
      assert.ok(groundReturn.energy.relativePhysicalEnergyResidual > 0.02);
      assert.equal(groundReturn.productionPassed, false);
      const friction = report('unsupported-friction');
      assert.equal(friction.status, 'incomplete');
      assert.equal(friction.problem.code, 'CAM_FRICTION_UNSUPPORTED');
      assert.equal(friction.steps, 0);
      const cancelled = report('cancelled');
      assert.equal(cancelled.status, 'cancelled');
      assert.equal(cancelled.steps, 0);
      assert.equal(result.wrongBranch!.material.status, 'failed');
      assert.equal(result.wrongBranch!.material.code, 'ACTUAL_MATERIAL_OVERLAP');
      assert.equal(result.wrongBranch!.productionPassed, false);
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
