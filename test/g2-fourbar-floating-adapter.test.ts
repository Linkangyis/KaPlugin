import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'actual four-bar uses four material bodies and one driven coordinate in the common free-base ground stepper without invented tooth contacts',
  {},
  async () => {
    const hash = async () =>
      createHash('sha256')
        .update(await readFile('src/mechanics/floating-base-physics.ts'))
        .digest('hex');
    const kernelHash = await hash();
    const server = await startBrowserTestServer(
      'fourbar-floating',
      '/__fourbar_floating',
      '<!doctype html><html><body>Actual four-bar floating contact</body></html>',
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
        const enginePath = '/src/core/engine.ts';
        const demoPath = '/src/io/g2-demo.ts';
        const adapterPath = '/src/mechanics/g2-fourbar-floating-adapter.ts';
        const kernelPath = '/src/mechanics/floating-base-physics.ts';
        const { EditorEngine } = await import(enginePath);
        const { createG2MechanismDemo } = await import(demoPath);
        const {
          prepareFourBarFloatingMechanism,
          createFourBarFloatingStepper,
          isFourBarFloatingPreparationCurrent,
        } = await import(adapterPath);
        const { registerFourBarFloatingMechanism, floatingMechanismSurfaces } = await import(kernelPath);
        const engine = new EditorEngine();
        const demo = await createG2MechanismDemo(engine, 'fourbar');
        const project = engine.getProject(demo.projectId);
        const before = JSON.stringify(project);
        const prepared = await prepareFourBarFloatingMechanism(project, demo.mechanismId, {
          driveReaction: 'frame',
        });
        if (prepared.status !== 'ready') {
          return { status: prepared.status, reason: prepared.reason };
        }
        const denied = (fn: () => unknown) => {
          try {
            fn();
            return false;
          } catch {
            return true;
          }
        };
        const options = {
          durationSec: 0.1,
          minimumInputTurns: 0.001,
          groundYmm: 0,
          groundFrictionCoefficient: 0.6,
        };
        const fakeSourceDenied = denied(() =>
          registerFourBarFloatingMechanism(project, { ...prepared.fourBarPreparation }),
        );
        const fakePreparationDenied = denied(() =>
          createFourBarFloatingStepper(project, { ...prepared }, options),
        );
        const changed = structuredClone(project);
        changed.parts[0].outline[0][0] += 0.01;
        const staleDenied = denied(() => createFourBarFloatingStepper(changed, prepared, options));
        const reports = [];
        for (const sign of [1, -1]) {
          const stepper = createFourBarFloatingStepper(project, prepared, {
            ...options,
            targetAngularVelocityRadPerSec: sign * 2 * Math.PI,
          });
          let batch = stepper.advance(25);
          while (!batch.done) {
            await new Promise((resolve) => setTimeout(resolve, 0));
            batch = stepper.advance(25);
          }
          reports.push({ sign, report: batch.report });
        }
        const airborne = createFourBarFloatingStepper(project, prepared, {
          durationSec: 0.0025,
          groundYmm: -100,
          groundFrictionCoefficient: 0,
        });
        let fall = airborne.advance(10);
        while (!fall.done) {
          fall = airborne.advance(10);
        }
        const interrupted = new AbortController();
        interrupted.abort();
        const canceled = createFourBarFloatingStepper(project, prepared, {
          ...options,
          signal: interrupted.signal,
        }).advance(1).report;
        return {
          status: prepared.status,
          fresh: isFourBarFloatingPreparationCurrent(project, prepared),
          physicalSourcePass: prepared.fourBarPreparation.physicalPassed,
          noFakeRotors: !('rotors' in prepared) && !('loads' in prepared) && !('preparation' in prepared),
          sourcePartIds: prepared.sourcePartIds,
          surfacePartIds: floatingMechanismSurfaces(prepared).flatMap((surface: any) => surface.partIds),
          bodyCount: floatingMechanismSurfaces(prepared).length,
          actualDrive: project.mechanics.drives[0],
          constraintSourceJointIds: prepared.fourBarPreparation.coordinate.closureJointIds,
          sourceDigest: prepared.fourBarPreparation.sourceDigest,
          fakeSourceDenied,
          fakePreparationDenied,
          staleDenied,
          reports,
          airborne: fall.report,
          canceled,
          sourceUnchanged: JSON.stringify(project) === before,
        };
      });
      const finalKernelHash = await hash();
      const evidence = {
        kernelHash,
        finalKernelHash,
        browser: browser.version(),
        browserFlags: [],
        errors,
        ...result,
      };
      await mkdir('tmp/g2-fourbar-physical-preparation', { recursive: true });
      await writeFile(
        `tmp/g2-fourbar-physical-preparation/edge-floating-short-${kernelHash.slice(0, 12)}-${Date.now()}.json`,
        JSON.stringify(evidence, null, 2),
      );
      await writeFile(
        'tmp/g2-fourbar-physical-preparation/edge-floating-short.json',
        JSON.stringify(evidence, null, 2),
      );
      assert.equal(finalKernelHash, kernelHash);
      assert.deepEqual(errors, []);
      assert.equal(result.status, 'ready', result.reason);
      assert.equal(result.fresh, true);
      assert.equal(result.physicalSourcePass, false);
      assert.equal(result.noFakeRotors, true);
      assert.equal(result.sourcePartIds!.length, 56);
      assert.equal(result.bodyCount, 4);
      assert.deepEqual([...result.surfacePartIds!].sort(), [...result.sourcePartIds!].sort());
      assert.equal(result.fakeSourceDenied, true);
      assert.equal(result.fakePreparationDenied, true);
      assert.equal(result.staleDenied, true);
      assert.equal(result.sourceUnchanged, true);
      for (const { sign, report } of result.reports!) {
        assert.equal(
          report.status,
          'passed',
          JSON.stringify({ sign, problem: report.problem, steps: report.steps }),
        );
        assert.equal(report.steps, 200);
        assert.equal(report.groundCertifiedIntervals, 200);
        assert.equal(report.materialCertifiedIntervals, 200);
        assert.equal(report.maximumAcceptedMaterialOverlapMm, 0);
        assert.equal(report.acceptedToothImpulseTicks, 0);
        assert.equal(report.maximumAcceptedToothNormalImpulseKgMmPerSec, 0);
        assert.ok(report.maximumAcceptedGroundNormalImpulseKgMmPerSec > 0);
        assert.equal(report.velocity.length, 7);
        assert.equal(report.finalPose.angleDeltaRad.length, 1);
        assert.ok(sign * report.inputTurns >= 0.001);
        assert.equal(report.pinClosure.independentCoordinateCount, 1);
        assert.equal(report.pinClosure.rigidBodyCount, 4);
        assert.equal(report.pinClosure.toothContactsRequired, false);
        assert.ok(report.relativePhysicalEnergyResidual <= 0.02);
        assert.ok(report.relativeProjectionPositiveEnergy <= 0.0005);
      }
      assert.equal(result.actualDrive.velocityGainPerSec, 400);
      assert.equal(result.actualDrive.torqueLimitNmm, 2);
      for (const { report } of result.reports!) {
        assert.equal(report.conditions.velocityGainPerSec, 400);
        assert.equal(report.conditions.controller, 'bounded-proportional-velocity');
        assert.equal(report.pinClosure.certifiedIntervals, 200);
        assert.deepEqual(report.pinClosure.constraintSourceJointIds, result.constraintSourceJointIds);
        assert.equal(report.pinClosure.sourceDigest, result.sourceDigest);
      }
      assert.equal(result.airborne.status, 'passed', JSON.stringify(result.airborne.problem));
      assert.ok(result.airborne.maximumBaseDropMm > 0.02);
      assert.equal(result.canceled.status, 'cancelled');
      assert.equal(result.canceled.steps, 0);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
