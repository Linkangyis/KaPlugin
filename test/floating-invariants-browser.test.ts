import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'default Edge keeps actual 107-board energy gauge independent and permits real airborne gravity and internal reaction',
  {},
  async () => {
    const paths = [
      'src/mechanics/floating-base-physics.ts',
      'src/mechanics/floating-ground-kkt.ts',
      'src/mechanics/floating-nullspace.ts',
      'src/mechanics/floating-energy.ts',
    ];
    const hashes = await Promise.all(
      paths.map(async (path) => ({
        path,
        sha256: createHash('sha256')
          .update(await fs.readFile(path))
          .digest('hex'),
      })),
    );
    const server = await startBrowserTestServer(
      'floating-invariants',
      '/floating-invariants',
      '<!doctype html><body>Actual all-board invariants</body>',
    );
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    const errors: string[] = [];
    try {
      const page = await browser.newPage();
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('crash', () => errors.push('BROWSER_PROCESS_CRASH'));
      await page.addInitScript('globalThis.__name=(value)=>value;');
      await page.goto(server.url);
      const result = await page.evaluate(async () => {
        const enginePath = '/src/core/engine.ts';
        const demoPath = '/src/io/gear-demo.ts';
        const physicsPath = '/src/mechanics/floating-base-physics.ts';
        const threePath = '/node_modules/three/build/three.module.js';
        const { EditorEngine } = await import(enginePath);
        const { createGearMechanismDemo } = await import(demoPath);
        const physics = await import(physicsPath);
        const THREE = await import(threePath);
        const engine = new EditorEngine();
        const demo = await createGearMechanismDemo(engine);
        const project = engine.getProject(demo.projectId);
        const before = JSON.stringify(project);
        const prep = await physics.prepareFloatingBoardMechanism(project, demo.mechanismId, {
          driveReaction: 'frame',
        });
        if (prep.status !== 'ready') {
          throw new Error(prep.reason ?? prep.status);
        }
        const run = (options: any) => {
          const stepper = physics.createFloatingBoardStepper(prep, options);
          let batch = stepper.advance(100);
          while (!batch.done) {
            batch = stepper.advance(100);
          }
          return batch.report;
        };
        const options = { durationSec: 0.005, groundYmm: 0, groundFrictionCoefficient: 0.6 };
        const standard = run(options);
        const shifted = run({ ...options, potentialEnergyReferenceHeightMm: 1e6 });
        const cross = (a: number[], b: number[]) => [
          a[1] * b[2] - a[2] * b[1],
          a[2] * b[0] - a[0] * b[2],
          a[0] * b[1] - a[1] * b[0],
        ];
        const bodies0 = prep.evaluateBodies([0, 0, 0]);
        const mass = bodies0.reduce((sum: number, b: any) => sum + b.massKg, 0);
        const gravity = [0, -9810, 0];
        const com = (bodies: any[], position: number[], rotation: number[]) => {
          const local = bodies
            .reduce(
              (sum: number[], body: any) =>
                sum.map((value, i) => value + body.massKg * body.centerFrameMm[i]),
              [0, 0, 0],
            )
            .map((value: number) => value / mass);
          const vector = new THREE.Vector3(...local).applyQuaternion(new THREE.Quaternion(...rotation));
          return [vector.x + position[0], vector.y + position[1], vector.z + position[2]];
        };
        const initialCOM = com(bodies0, prep.basePositionWorldMm, prep.baseRotationWorld);
        const observations: any[] = [];
        const airborne = run({
          durationSec: 0.05,
          groundYmm: -100,
          groundFrictionCoefficient: 0,
          onStep: (sample: any) => {
            const bodies = prep.evaluateBodies(sample.angleDeltaRad);
            const system = physics.assembleFloatingMass(bodies, sample.baseRotationWorld, sample.velocity);
            const actualCOM = com(bodies, sample.basePositionWorldMm, sample.baseRotationWorld);
            const expectedCOM = initialCOM.map(
              (value: number, i: number) => value + 0.5 * gravity[i] * sample.timeSec ** 2,
            );
            const expectedP = gravity.map((value) => value * mass * sample.timeSec);
            const expectedH = cross(initialCOM, gravity).map((value) => value * mass * sample.timeSec);
            const offset = cross(sample.basePositionWorldMm, system.linearMomentumKgMmPerSec);
            const h = system.angularMomentumAboutBaseKgMm2PerSec.map(
              (value: number, i: number) => value + offset[i],
            );
            observations.push({
              timeSec: sample.timeSec,
              comErrorMm: Math.hypot(...actualCOM.map((value: number, i: number) => value - expectedCOM[i])),
              linearMomentumErrorKgMmPerSec: Math.hypot(
                ...system.linearMomentumKgMmPerSec.map((value: number, i: number) => value - expectedP[i]),
              ),
              angularMomentumErrorKgMm2PerSec: Math.hypot(
                ...h.map((value: number, i: number) => value - expectedH[i]),
              ),
            });
          },
        });
        return {
          sourceProject: project,
          sourceUnchanged: JSON.stringify(project) === before,
          representedPartIds: prep.sourcePartIds,
          standard,
          shifted,
          airborne,
          massKg: mass,
          initialCOM,
          observations,
        };
      });
      const hashesEnd = await Promise.all(
        paths.map(async (path) => ({
          path,
          sha256: createHash('sha256')
            .update(await fs.readFile(path))
            .digest('hex'),
        })),
      );
      await fs.mkdir('tmp/floating-base-physics', { recursive: true });
      await fs.writeFile(
        `tmp/floating-base-physics/edge-invariants-${hashes[0].sha256.slice(0, 12)}.json`,
        JSON.stringify(
          {
            browserVersion: browser.version(),
            browserFlags: [],
            nodeExecArgv: process.execArgv,
            hashes,
            hashesEnd,
            errors,
            ...result,
          },
          null,
          2,
        ),
      );
      assert.deepEqual(errors, []);
      assert.deepEqual(hashesEnd, hashes);
      assert.equal(result.sourceUnchanged, true);
      assert.equal(result.sourceProject.parts.length, 107);
      assert.equal(new Set(result.representedPartIds).size, 107);
      for (const report of [result.standard, result.shifted, result.airborne]) {
        assert.equal(report.status, 'passed', JSON.stringify(report.problem));
        assert.equal(report.groundCertifiedIntervals, report.steps);
        assert.equal(report.materialCertifiedIntervals, report.steps);
        assert.equal(report.singleStepEnergyCertifiedIntervals, report.steps);
        assert.equal(report.trajectoryWorkCertifiedIntervals, report.steps);
      }
      assert.deepEqual(result.standard.finalPose, result.shifted.finalPose);
      assert.deepEqual(result.standard.velocity, result.shifted.velocity);
      assert.equal(
        result.standard.relativeTrajectoryEnergyResidual,
        result.shifted.relativeTrajectoryEnergyResidual,
      );
      assert.equal(
        result.standard.relativeProjectionPositiveEnergy,
        result.shifted.relativeProjectionPositiveEnergy,
      );
      assert.ok(
        Math.abs(
          result.standard.initialTotalEnergyKgMm2PerSec2 - result.shifted.initialTotalEnergyKgMm2PerSec2,
        ) > 1e8,
      );
      assert.equal(result.airborne.steps, 100);
      assert.ok(result.airborne.maximumBaseDropMm > 10);
      assert.ok(result.airborne.maximumBaseRotationRad > 1e-5);
      const maxCOM = Math.max(...result.observations.map((value: any) => value.comErrorMm));
      const maxP = Math.max(...result.observations.map((value: any) => value.linearMomentumErrorKgMmPerSec));
      const maxH = Math.max(
        ...result.observations.map((value: any) => value.angularMomentumErrorKgMm2PerSec),
      );
      assert.ok(
        maxCOM < 1e-5,
        `actual whole-machine centre of mass departed analytic free fall by ${maxCOM} mm`,
      );
      assert.ok(maxP < 1e-5, `uniform gravity removed, unbalanced linear momentum ${maxP}`);
      assert.ok(maxH < 1e-3, `internal drive created unexplained angular momentum ${maxH}`);
    } finally {
      await browser.close();
      await server.close();
    }
  },
);
