import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium, type Browser } from 'playwright';
import { compileFourBar, sampleFourBar } from '../src/mechanics/purefourbar';
import { sampleFourBarPhysicalDerivatives } from '../src/mechanics/g2-fourbar-physical-preparation';
import { startBrowserTestServer } from './render-browser-harness';

test('actual four-pin analytic second derivatives follow both circle-intersection branches and reject a toggle domain', () => {
  for (const branch of ['positive', 'negative'] as const) {
    const definition = compileFourBar({
      groundLengthMm: 40,
      inputLengthMm: 10,
      couplerLengthMm: 40,
      outputLengthMm: 30,
      initialInputAngleRad: 0.2,
      inputAngleRangeRad: [0.2, 0.2 + 2 * Math.PI],
      branch,
    });
    const h = 1e-5;
    for (let k = -32; k <= 32; k++) {
      const q = (k * Math.PI) / 16;
      const state = sampleFourBarPhysicalDerivatives(definition, q);
      const plus = sampleFourBar(definition, q + h, 1);
      const minus = sampleFourBar(definition, q - h, 1);
      assert.ok(
        Math.abs(
          state.couplerAngleSecondDerivative -
            (plus.couplerAngularVelocityRadPerSec - minus.couplerAngularVelocityRadPerSec) / (2 * h),
        ) < 1e-8,
      );
      assert.ok(
        Math.abs(
          state.outputAngleSecondDerivative -
            (plus.outputAngularVelocityRadPerSec - minus.outputAngularVelocityRadPerSec) / (2 * h),
        ) < 1e-8,
      );
      state.outputPinSecondDerivativeMmPerRad2.forEach((value, axis) =>
        assert.ok(
          Math.abs(
            value -
              (plus.outputPinDerivativeMmPerRad[axis] - minus.outputPinDerivativeMmPerRad[axis]) / (2 * h),
          ) < 1e-7,
        ),
      );
      assert.ok(
        Math.abs(state.closureDeterminantMm2) >
          definition.certificate.minimumElbowHeightMm * definition.certificate.pivotDistanceRangeMm[0] - 1e-8,
      );
    }
  }
  assert.throws(
    () =>
      compileFourBar({
        groundLengthMm: 40,
        inputLengthMm: 10,
        couplerLengthMm: 30,
        outputLengthMm: 20,
        initialInputAngleRad: 0.2,
        inputAngleRangeRad: [0.2, 0.2 + 2 * Math.PI],
        branch: 'positive',
      }),
    /toggle|unreachable/,
  );
});

test(
  'actual staged 56-board four-bar compiles all four bodies into a free-base one-coordinate mass and source-bound closure proof',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'fourbar-physical-source',
      '/__fourbar_physical_source',
      '<!doctype html><html><body>Actual four-pin board mass</body></html>',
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
        const sourcePath = '/src/mechanics/g2-fourbar-physical-preparation.ts';
        const massPath = '/src/mechanics/floating-base-physics.ts';
        const runtimePath = '/src/mechanics/g2-runtime.ts';
        const geometryPath = '/src/core/geometry.ts';
        const threePath = '/node_modules/three/build/three.module.js';
        const { EditorEngine } = await import(enginePath);
        const { createG2MechanismDemo } = await import(demoPath);
        const { prepareFourBarPhysicalMechanism, isFourBarPhysicalPreparationCurrent } = await import(
          sourcePath
        );
        const { assembleFloatingMass, solveFloatingMass, spatialBoardMass } = await import(massPath);
        const { prepareIsolatedG2Runtime } = await import(runtimePath);
        const { localToWorld } = await import(geometryPath);
        const THREE = await import(threePath);
        const engine = new EditorEngine();
        const demo = await createG2MechanismDemo(engine, 'fourbar');
        const project = engine.getProject(demo.projectId);
        const before = JSON.stringify(project);
        const prepared = await prepareFourBarPhysicalMechanism(project, demo.mechanismId, {
          driveReaction: 'frame',
        });
        if (prepared.status !== 'ready') {
          return {
            status: prepared.status,
            code: prepared.code,
            reason: prepared.reason,
            diagnostics: prepared.construction?.diagnostics,
          };
        }
        const runtime = await prepareIsolatedG2Runtime(project, demo.mechanismId);
        const zero = prepared.evaluateBodies([0]);
        const sourceMass = spatialBoardMass(project.parts, prepared.declaredDensityKgM3);
        const baseR = new THREE.Quaternion(...prepared.baseRotationWorld);
        const baseP = new THREE.Vector3(...prepared.basePositionWorldMm);
        const h = 1e-5;
        let maximumFirstDerivativeError = 0;
        let maximumSecondDerivativeError = 0;
        let maximumWorldPointError = 0;
        let maximumFreeFallError = 0;
        let maximumBoundExcess = 0;
        const cross = (a: number[], b: number[]) => [
          a[1] * b[2] - a[2] * b[1],
          a[2] * b[0] - a[0] * b[2],
          a[0] * b[1] - a[1] * b[0],
        ];
        const plusVec = (a: number[], b: number[]) => a.map((value, index) => value + b[index]);
        const norm = (a: number[]) => Math.hypot(...a);
        for (const q of [-2 * Math.PI, -0.9, 0, 0.3, Math.PI, 2 * Math.PI + 1.17]) {
          const bodies = prepared.evaluateBodies([q]);
          const high = prepared.evaluateBodies([q + h]);
          const low = prepared.evaluateBodies([q - h]);
          const sample = runtime.sampleAtInputAngle(q, 1);
          const system = assembleFloatingMass(bodies, prepared.baseRotationWorld, Array(7).fill(0));
          const fall = solveFloatingMass(system.matrix, system.gravityForce);
          fall.forEach((v: number, i: number) => {
            maximumFreeFallError = Math.max(maximumFreeFallError, Math.abs(v - (i === 1 ? -9810 : 0)));
          });
          bodies.forEach((body: any, index: number) => {
            body.centerFrameMm.forEach((_: number, axis: number) => {
              maximumFirstDerivativeError = Math.max(
                maximumFirstDerivativeError,
                Math.abs(
                  (high[index].centerFrameMm[axis] - low[index].centerFrameMm[axis]) / (2 * h) -
                    body.linearJacobianFrameMmPerRad[0][axis],
                ),
              );
              maximumSecondDerivativeError = Math.max(
                maximumSecondDerivativeError,
                Math.abs(
                  (high[index].linearJacobianFrameMmPerRad[0][axis] -
                    low[index].linearJacobianFrameMmPerRad[0][axis]) /
                    (2 * h) -
                    body.linearJacobianDerivativeFrameMmPerRad2[0][0][axis],
                ),
              );
            });
            const group = prepared.rigidBodies[index];
            const delta = new THREE.Quaternion(...body.rotationDeltaFrame);
            for (const part of group.parts) {
              const original = project.parts.find((p: any) => p.id === part.id);
              const pose = sample.poses.get(part.id);
              const posed = { ...original, position: pose.position, rotation: pose.rotation };
              const localPoints = [
                original.outline[0],
                original.outline[Math.floor(original.outline.length / 2)],
                ...(original.holes.length ? [original.holes[0][0]] : []),
              ];
              for (const xy of localPoints) {
                for (const z of [-part.thickness / 2, part.thickness / 2]) {
                  const p = localToWorld(part, [xy[0], xy[1], z]);
                  const lever = new THREE.Vector3(...p)
                    .sub(new THREE.Vector3(...zero[index].centerFrameMm))
                    .applyQuaternion(delta);
                  const point = lever.clone().add(new THREE.Vector3(...body.centerFrameMm));
                  const world = point.clone().applyQuaternion(baseR).add(baseP);
                  const expected = localToWorld(posed, [xy[0], xy[1], z]);
                  maximumWorldPointError = Math.max(
                    maximumWorldPointError,
                    world.distanceTo(new THREE.Vector3(...expected)),
                  );
                  const derivative = plusVec(
                    body.linearJacobianFrameMmPerRad[0],
                    cross(body.angularJacobianFramePerRad[0], lever.toArray()),
                  );
                  const second = plusVec(
                    body.linearJacobianDerivativeFrameMmPerRad2[0][0],
                    plusVec(
                      cross(body.angularJacobianDerivativeFramePerRad2[0][0], lever.toArray()),
                      cross(
                        body.angularJacobianFramePerRad[0],
                        cross(body.angularJacobianFramePerRad[0], lever.toArray()),
                      ),
                    ),
                  );
                  const bound = prepared.pointMotionBounds(body.id, p, 0.37);
                  maximumBoundExcess = Math.max(
                    maximumBoundExcess,
                    point.length() - bound.norm,
                    norm(derivative) * 0.37 - bound.first,
                    norm(second) * 0.37 * 0.37 - bound.second,
                  );
                }
              }
            }
          });
        }
        runtime.dispose();
        const q = 0.7;
        const velocity = [3, -2, 1, 0.4, -0.3, 0.2, 5];
        const orientation = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, -0.4, 0.3));
        const system = assembleFloatingMass(
          prepared.evaluateBodies([q]),
          orientation.toArray(),
          velocity,
          [0, 0, 0],
        );
        const acceleration = solveFloatingMass(
          system.matrix,
          system.biasForce.map((v: number) => -v),
        );
        const eh = 2e-6;
        const energy = (time: number) => {
          const omega = new THREE.Vector3(...velocity.slice(3, 6));
          const speed = omega.length();
          const r = new THREE.Quaternion()
            .setFromAxisAngle(omega.normalize(), speed * time)
            .multiply(orientation);
          return assembleFloatingMass(
            prepared.evaluateBodies([q + velocity[6] * time]),
            r.toArray(),
            velocity.map((value, index) => value + acceleration[index] * time),
            [0, 0, 0],
          ).kineticEnergyKgMm2PerSec2;
        };
        const kineticDerivative = (energy(eh) - energy(-eh)) / (2 * eh);
        const negative: any[] = [];
        const reject = async (label: string, mutate: (p: any) => void, fresh = false) => {
          const p = structuredClone(project);
          mutate(p);
          const failed = await prepareFourBarPhysicalMechanism(p, demo.mechanismId, {
            driveReaction: 'frame',
            ...(fresh ? {} : { construction: prepared.construction }),
          });
          negative.push({
            label,
            status: failed.status,
            code: failed.code,
            fresh: isFourBarPhysicalPreparationCurrent(p, prepared),
            hasBodyEvaluator: typeof failed.evaluateBodies === 'function',
          });
        };
        await reject(
          'actual pin board missing',
          (p) => {
            const pin = p.mechanics.motionJoints.find(
              (j: any) => j.type === 'revolute' && j.bodyAId === p.mechanics.g2.fourBars[0].couplerBodyId,
            );
            const id = pin.bearingSeats[0].journalPartIds[0];
            p.parts = p.parts.filter((part: any) => part.id !== id);
          },
          true,
        );
        await reject(
          'ground support hole filled',
          (p) => {
            const joint = p.mechanics.motionJoints.find(
              (j: any) => j.id === p.mechanics.g2.fourBars[0].inputFrameJointId,
            );
            const seat = joint.bearingSeats[0];
            p.parts.find((part: any) => part.id === seat.supportPartId).holes = [];
          },
          true,
        );
        await reject(
          'frame glue support disconnected',
          (p) => {
            const frame = p.mechanics.bodies.find(
              (body: any) => body.id === p.mechanics.g2.fourBars[0].frameBodyId,
            );
            const glue = p.joints.find(
              (j: any) =>
                frame.fixedSourceJointIds.includes(j.id) &&
                (j.partA === frame.referencePartId || j.partB === frame.referencePartId),
            );
            frame.fixedSourceJointIds = frame.fixedSourceJointIds.filter((id: string) => id !== glue.id);
          },
          true,
        );
        await reject(
          'shaft journals undeclared',
          (p) => {
            p.mechanics.shafts[0].journalPartIds = [];
          },
          true,
        );
        await reject(
          'toggle in declared full input cycle',
          (p) => {
            p.mechanics.g2.fourBars[0].couplerLengthMm = 30;
            p.mechanics.g2.fourBars[0].outputLengthMm = 20;
          },
          true,
        );
        await reject(
          'opposite branch mismatches actual pins',
          (p) => {
            p.mechanics.g2.fourBars[0].branch = 'negative';
          },
          true,
        );
        await reject('same revision real outline changed', (p) => {
          p.parts[0].outline[0][0] += 0.01;
        });
        await reject('same revision manufacturing stock changed', (p) => {
          p.stocks[0].manufacturing.minBridge += 0.01;
        });
        await reject(
          'one actual pin counted twice',
          (p) => {
            p.mechanics.bodies[1].partIds.push(p.mechanics.bodies[0].partIds[0]);
          },
          true,
        );
        const copied = await prepareFourBarPhysicalMechanism(project, demo.mechanismId, {
          driveReaction: 'frame',
          construction: structuredClone(prepared.construction),
        });
        const canceled = await prepareFourBarPhysicalMechanism(project, demo.mechanismId, {
          driveReaction: 'frame',
          construction: prepared.construction,
          cancelled: () => true,
        });
        return {
          status: prepared.status,
          physicalPassed: prepared.physicalPassed,
          partCount: project.parts.length,
          stages: demo.stageCount,
          sourcePartIds: prepared.sourcePartIds,
          massPartIds: zero.flatMap((body: any) => body.partIds),
          bodyRoles: prepared.rigidBodies.map((body: any) => ({ role: body.role, parts: body.parts.length })),
          dimension: system.matrix.length,
          independentCoordinates: system.coordinateCount,
          massError: zero.reduce((sum: number, body: any) => sum + body.massKg, 0) - sourceMass.massKg,
          maximumFirstDerivativeError,
          maximumSecondDerivativeError,
          maximumWorldPointError,
          maximumFreeFallError,
          maximumBoundExcess,
          kineticDerivative,
          wholeRange: prepared.certifyInputRange(-4 * Math.PI, 4 * Math.PI),
          noFakeRotorInputs: !('rotors' in prepared),
          fresh: isFourBarPhysicalPreparationCurrent(project, prepared),
          fakePreparationFresh: isFourBarPhysicalPreparationCurrent(project, { ...prepared }),
          sourceUnchanged: JSON.stringify(project) === before,
          negative,
          copiedStatus: copied.status,
          canceledStatus: canceled.status,
        };
      });
      await mkdir('tmp/g2-fourbar-physical-preparation', { recursive: true });
      await writeFile(
        'tmp/g2-fourbar-physical-preparation/edge-source-mass.json',
        JSON.stringify({ browser: browser.version(), browserFlags: [], errors, ...result }, null, 2),
      );
      assert.deepEqual(errors, []);
      assert.equal(result.status, 'ready', JSON.stringify(result));
      assert.equal(result.physicalPassed, false);
      assert.equal(result.partCount, 56);
      assert.ok(result.stages! >= 15);
      assert.deepEqual([...result.massPartIds!].sort(), [...result.sourcePartIds!].sort());
      assert.equal(new Set(result.massPartIds).size, 56);
      assert.deepEqual(
        result.bodyRoles!.map((row: any) => row.role),
        ['frame', 'input', 'coupler', 'output'],
      );
      assert.equal(result.dimension, 7);
      assert.equal(result.independentCoordinates, 1);
      assert.ok(Math.abs(result.massError!) < 1e-12);
      assert.ok(result.maximumFirstDerivativeError! < 1e-6);
      assert.ok(result.maximumSecondDerivativeError! < 1e-6);
      assert.ok(result.maximumWorldPointError! < 1e-7);
      assert.ok(result.maximumFreeFallError! < 1e-7);
      assert.ok(result.maximumBoundExcess! < 1e-7);
      assert.ok(Math.abs(result.kineticDerivative!) < 1e-4);
      assert.equal(result.wholeRange.status, 'passed');
      assert.equal(result.noFakeRotorInputs, true);
      assert.equal(result.fresh, true);
      assert.equal(result.fakePreparationFresh, false);
      assert.equal(result.sourceUnchanged, true);
      assert.equal(result.copiedStatus, 'incomplete');
      assert.equal(result.canceledStatus, 'incomplete');
      for (const negative of result.negative!) {
        assert.notEqual(negative.status, 'ready', negative.label);
        assert.equal(negative.fresh, false, negative.label);
        assert.equal(negative.hasBodyEvaluator, false, negative.label);
      }
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
