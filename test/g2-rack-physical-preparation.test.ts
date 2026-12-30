import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'actual staged 30-board rack has independent rad/mm mass, real stop sources and strict source provenance',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'rack-physical-source',
      '/__rack_physical_source',
      '<!doctype html><html><body>Actual rack board mass</body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      const errors: string[] = [];
      const harnessErrors: string[] = [];
      page.on('pageerror', (error) => {
        const s = error.stack ?? error.message;
        if (error.message === 'WebSocket closed without opened.' && s.includes('/@vite/client:')) {
          harnessErrors.push(s);
        } else {
          errors.push(s);
        }
      });
      page.on('crash', () => errors.push('renderer crashed'));
      await page.addInitScript('window.__name = value => value;');
      await page.goto(server.url);
      const result = await page.evaluate(async () => {
        const enginePath = '/src/core/engine.ts';
        const demoPath = '/src/io/g2-demo.ts';
        const sourcePath = '/src/mechanics/g2-rack-physical-preparation.ts';
        const massPath = '/src/mechanics/floating-base-physics.ts';
        const geometryPath = '/src/core/geometry.ts';
        const threePath = '/node_modules/three/build/three.module.js';
        const benchPath = '/src/io/g2-prototypes.ts';
        const { EditorEngine } = await import(enginePath);
        const { createG2MechanismDemo } = await import(demoPath);
        const { prepareRackPhysicalMechanism, isRackPhysicalPreparationCurrent, assembleRackFloatingMass } =
          await import(sourcePath);
        const { solveFloatingMass, spatialBoardMass } = await import(massPath);
        const { localToWorld, worldToLocal } = await import(geometryPath);
        const THREE = await import(threePath);
        const { rackProject } = await import(benchPath);
        const engine = new EditorEngine();
        const demo = await createG2MechanismDemo(engine, 'rack');
        const project = engine.getProject(demo.projectId);
        const before = JSON.stringify(project);
        const prepared = await prepareRackPhysicalMechanism(project, demo.mechanismId, {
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
        const zero = prepared.evaluateBodies({ pinionAngleDeltaRad: 0, rackDisplacementMm: 0 });
        const originalMass = spatialBoardMass(project.parts, prepared.declaredDensityKgM3);
        const baseR = new THREE.Quaternion(...prepared.baseRotationWorld);
        const baseP = new THREE.Vector3(...prepared.basePositionWorldMm);
        const h = 1e-5;
        let firstError = 0;
        let secondError = 0;
        let angularError = 0;
        let pointError = 0;
        let freeFallError = 0;
        let boundExcess = 0;
        let symmetryError = 0;
        // Deliberately off the ideal x=20*theta line. Arbitrary theta has no fake
        // working-angle restriction; only actual linear travel bounds are used.
        for (const q of [
          { pinionAngleDeltaRad: 0, rackDisplacementMm: 0 },
          { pinionAngleDeltaRad: 3.7, rackDisplacementMm: 0 },
          { pinionAngleDeltaRad: 0, rackDisplacementMm: 7 },
          { pinionAngleDeltaRad: -2.1, rackDisplacementMm: -8 },
        ]) {
          const bodies = prepared.evaluateBodies(q);
          const system = assembleRackFloatingMass(bodies, prepared.baseRotationWorld, Array(8).fill(0));
          const fall = solveFloatingMass(system.matrix, system.gravityForce);
          fall.forEach((v: number, i: number) => {
            freeFallError = Math.max(freeFallError, Math.abs(v - (i === 1 ? -9810 : 0)));
          });
          system.matrix.forEach((row: number[], i: number) =>
            row.forEach((v: number, j: number) => {
              symmetryError = Math.max(symmetryError, Math.abs(v - system.matrix[j][i]));
            }),
          );
          for (const [index, key] of (['pinionAngleDeltaRad', 'rackDisplacementMm'] as const).entries()) {
            const high = prepared.evaluateBodies({ ...q, [key]: q[key] + h });
            const low = prepared.evaluateBodies({ ...q, [key]: q[key] - h });
            bodies.forEach((body: any, i: number) => {
              body.centerFrameMm.forEach((_: number, axis: number) => {
                firstError = Math.max(
                  firstError,
                  Math.abs(
                    (high[i].centerFrameMm[axis] - low[i].centerFrameMm[axis]) / (2 * h) -
                      body.linearJacobianFrameMmPerCoordinate[index][axis],
                  ),
                );
                for (let j = 0; j < 2; j++) {
                  secondError = Math.max(
                    secondError,
                    Math.abs(
                      (high[i].linearJacobianFrameMmPerCoordinate[j][axis] -
                        low[i].linearJacobianFrameMmPerCoordinate[j][axis]) /
                        (2 * h) -
                        body.linearJacobianDerivativeFrameMmPerCoordinates2[j][index][axis],
                    ),
                  );
                }
              });
              const dr = new THREE.Quaternion(...high[i].rotationDeltaFrame).multiply(
                new THREE.Quaternion(...low[i].rotationDeltaFrame).invert(),
              );
              if (dr.w < 0) {
                dr.set(-dr.x, -dr.y, -dr.z, -dr.w);
              }
              [dr.x, dr.y, dr.z].forEach((v: number, k: number) => {
                angularError = Math.max(
                  angularError,
                  Math.abs(v / h - body.angularJacobianFramePerCoordinate[index][k]),
                );
              });
            });
          }
          bodies.forEach((body: any, i: number) => {
            const group = prepared.rigidBodies[i];
            const delta = new THREE.Quaternion(...body.rotationDeltaFrame);
            for (const part of group.parts) {
              const original = project.parts.find((p: any) => p.id === part.id);
              for (const xy of [
                part.outline[0],
                part.outline[Math.floor(part.outline.length / 2)],
                ...(part.holes.length ? [part.holes[0][0]] : []),
              ]) {
                for (const z of [-part.thickness / 2, part.thickness / 2]) {
                  const p = localToWorld(part, [...xy, z]);
                  const point = new THREE.Vector3(...p)
                    .sub(new THREE.Vector3(...zero[i].centerFrameMm))
                    .applyQuaternion(delta)
                    .add(new THREE.Vector3(...body.centerFrameMm));
                  const world = point.clone().applyQuaternion(baseR).add(baseP);
                  const expected = new THREE.Vector3(...localToWorld(original, [...xy, z]));
                  if (group.role === 'pinion') {
                    const a = new THREE.Vector3(...prepared.pinionAxisFrameMm)
                      .applyQuaternion(baseR)
                      .add(baseP);
                    const n = new THREE.Vector3(0, 0, 1).applyQuaternion(baseR);
                    expected.sub(a).applyAxisAngle(n, q.pinionAngleDeltaRad).add(a);
                  }
                  if (group.role === 'rack') {
                    expected.addScaledVector(
                      new THREE.Vector3(...prepared.guideAxisFrameUnit).applyQuaternion(baseR),
                      q.rackDisplacementMm,
                    );
                  }
                  pointError = Math.max(pointError, world.distanceTo(expected));
                  const bound = prepared.pointMotionBounds(
                    body.id,
                    p,
                    { pinionAngleDeltaRad: -4, rackDisplacementMm: -9 },
                    { pinionAngleDeltaRad: 4, rackDisplacementMm: 9 },
                  );
                  boundExcess = Math.max(boundExcess, point.length() - bound.normMm);
                }
              }
            }
          });
        }
        const q = { pinionAngleDeltaRad: 0.7, rackDisplacementMm: 2.4 };
        const velocity = [3, -2, 1, 0.4, -0.3, 0.2, 5, -7];
        const orientation = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, -0.4, 0.3));
        const system = assembleRackFloatingMass(
          prepared.evaluateBodies(q),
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
          return assembleRackFloatingMass(
            prepared.evaluateBodies({
              pinionAngleDeltaRad: q.pinionAngleDeltaRad + velocity[6] * time,
              rackDisplacementMm: q.rackDisplacementMm + velocity[7] * time,
            }),
            r.toArray(),
            velocity.map((v, i) => v + acceleration[i] * time),
            [0, 0, 0],
          ).kineticEnergyKgMm2PerSec2;
        };
        const kineticDerivative = (energy(eh) - energy(-eh)) / (2 * eh);
        const negative: any[] = [];
        // Independent inertial-force check from SECOND differences of actual
        // world centroids along constant generalized velocity. No compiler J'
        // or ideal rack/pinion relation is used to construct these accelerations.
        const dh = 1e-4;
        const omega0 = new THREE.Vector3(...velocity.slice(3, 6));
        const baseAt = (t: number) =>
          new THREE.Quaternion()
            .setFromAxisAngle(omega0.clone().normalize(), omega0.length() * t)
            .multiply(orientation);
        const bodyAt = (t: number) =>
          prepared.evaluateBodies({
            pinionAngleDeltaRad: q.pinionAngleDeltaRad + velocity[6] * t,
            rackDisplacementMm: q.rackDisplacementMm + velocity[7] * t,
          });
        const at0 = bodyAt(0);
        const atPlus = bodyAt(dh);
        const atMinus = bodyAt(-dh);
        const biasFromWorldPoses = Array(8).fill(0);
        const inertiaApply = (body: any, v: any) => {
          const local = v.clone().applyQuaternion(orientation.clone().invert());
          const out = new THREE.Vector3(
            ...body.inertiaAtCenterFrameKgMm2.map(
              (row: number[]) => row[0] * local.x + row[1] * local.y + row[2] * local.z,
            ),
          );
          return out.applyQuaternion(orientation);
        };
        at0.forEach((body: any, i: number) => {
          const r = new THREE.Vector3(...body.centerFrameMm).applyQuaternion(orientation);
          const rp = new THREE.Vector3(...atPlus[i].centerFrameMm).applyQuaternion(baseAt(dh));
          const rm = new THREE.Vector3(...atMinus[i].centerFrameMm).applyQuaternion(baseAt(-dh));
          const acc = rp
            .add(rm)
            .addScaledVector(r, -2)
            .multiplyScalar(1 / (dh * dh));
          const force = acc.multiplyScalar(body.massKg);
          const n = new THREE.Vector3(0, 0, 1).applyQuaternion(orientation);
          const isPinion = prepared.rigidBodies[i].role === 'pinion';
          const w = omega0.clone().addScaledVector(n, isPinion ? velocity[6] : 0);
          const alpha = isPinion
            ? new THREE.Vector3(0, 0, 1)
                .applyQuaternion(baseAt(dh))
                .sub(new THREE.Vector3(0, 0, 1).applyQuaternion(baseAt(-dh)))
                .multiplyScalar(velocity[6] / (2 * dh))
            : new THREE.Vector3();
          const torque = inertiaApply(body, alpha).add(w.clone().cross(inertiaApply(body, w)));
          const moment = r.clone().cross(force).add(torque);
          force.toArray().forEach((v: number, k: number) => {
            biasFromWorldPoses[k] += v;
          });
          moment.toArray().forEach((v: number, k: number) => {
            biasFromWorldPoses[3 + k] += v;
          });
          for (let k = 0; k < 2; k++) {
            const key = k === 0 ? 'pinionAngleDeltaRad' : 'rackDisplacementMm';
            const hi = prepared.evaluateBodies({ ...q, [key]: q[key] + h })[i];
            const lo = prepared.evaluateBodies({ ...q, [key]: q[key] - h })[i];
            const jv = new THREE.Vector3(...hi.centerFrameMm)
              .sub(new THREE.Vector3(...lo.centerFrameMm))
              .multiplyScalar(1 / (2 * h))
              .applyQuaternion(orientation);
            biasFromWorldPoses[6 + k] += jv.dot(force) + (isPinion && k === 0 ? n.dot(torque) : 0);
          }
        });
        const biasFiniteDifferenceError = Math.max(
          ...biasFromWorldPoses.map((v, i) => Math.abs(v - system.biasForce[i])),
        );
        const reject = async (label: string, mutate: (p: any) => void, fresh = false) => {
          const p = structuredClone(project);
          mutate(p);
          const bad = await prepareRackPhysicalMechanism(p, demo.mechanismId, {
            driveReaction: 'frame',
            ...(fresh ? {} : { construction: prepared.construction }),
          });
          negative.push({
            label,
            status: bad.status,
            code: bad.code,
            fresh: isRackPhysicalPreparationCurrent(p, prepared),
            hasEvaluator: typeof bad.evaluateBodies === 'function',
          });
        };
        await reject(
          'actual guide post missing',
          (p) => {
            p.parts = p.parts.filter((part: any) => part.id !== demo.sourceIds['COMMON-GUIDE-POST-L']);
          },
          true,
        );
        await reject(
          'bearing support hole absent',
          (p) => {
            const b = p.mechanics.motionJoints.find((j: any) => j.type === 'revolute');
            p.parts.find((part: any) => part.id === b.bearingSeats[0].supportPartId).holes = [];
          },
          true,
        );
        await reject(
          'frame support glue absent',
          (p) => {
            const j = p.mechanics.motionJoints.find((j: any) => j.type === 'fixed');
            p.joints = p.joints.filter((g: any) => !j.sourceJointIds.includes(g.id));
          },
          true,
        );
        await reject(
          'wrong guide axis',
          (p) => {
            p.mechanics.motionJoints.find((j: any) => j.type === 'prismatic').axisAUnit = [0, 1, 0];
          },
          true,
        );
        await reject(
          'declared travel crosses endstop',
          (p) => {
            p.mechanics.motionJoints.find((j: any) => j.type === 'prismatic').limitsMm = [-11, 11];
          },
          true,
        );
        await reject(
          'missing physical guided surface',
          (p) => {
            p.mechanics.motionJoints.find((j: any) => j.type === 'prismatic').movingPartIds = [];
          },
          true,
        );
        await reject(
          'duplicate actual material ownership',
          (p) => {
            p.mechanics.bodies[1].partIds.push(p.mechanics.bodies[0].partIds[0]);
          },
          true,
        );
        await reject('same revision changed outline', (p) => {
          p.parts[0].outline[0][0] += 0.01;
        });
        await reject('same revision changed stock', (p) => {
          p.stocks[0].manufacturing.minBridge += 0.01;
        });
        const changedDensity = structuredClone(project);
        changedDensity.physics = { ...changedDensity.physics, densityKgM3: 750 };
        const densityPrep = await prepareRackPhysicalMechanism(changedDensity, demo.mechanismId, {
          driveReaction: 'frame',
          construction: prepared.construction,
        });
        const densityCheck = {
          oldFresh: isRackPhysicalPreparationCurrent(changedDensity, prepared),
          newStatus: densityPrep.status,
          newDensity: densityPrep.declaredDensityKgM3,
          massRatio:
            densityPrep.rigidBodies.reduce((s: number, b: any) => s + b.mass.massKg, 0) / originalMass.massKg,
        };
        const travelErrors = [];
        for (const x of [-10.0001, 10.0001, Infinity]) {
          try {
            prepared.evaluateBodies({ pinionAngleDeltaRad: 0, rackDisplacementMm: x });
            travelErrors.push('ACCEPTED');
          } catch (e: any) {
            travelErrors.push(e.code);
          }
        }
        const copied = await prepareRackPhysicalMechanism(project, demo.mechanismId, {
          driveReaction: 'frame',
          construction: structuredClone(prepared.construction),
        });
        const cancelled = await prepareRackPhysicalMechanism(project, demo.mechanismId, {
          driveReaction: 'frame',
          cancelled: () => true,
        });
        const bench = await rackProject();
        const benchPrep = await prepareRackPhysicalMechanism(bench, bench.mechanics.mechanisms[0].id, {
          driveReaction: 'frame',
        });
        // Flip the real symmetric holed pinion, preserve actual glue world points,
        // then obtain a fresh ORIGINAL construction certificate. No fake geometry input.
        const mirrored = structuredClone(project);
        const flipped = mirrored.parts.find((p: any) => p.id === mirrored.mechanics.gears[0].partId);
        const anchors = mirrored.joints.flatMap((joint: any) =>
          [
            { side: 'A', id: joint.partA, point: joint.anchorA },
            { side: 'B', id: joint.partB, point: joint.anchorB },
          ]
            .filter((e) => e.id === flipped.id)
            .map((e) => ({ joint, side: e.side, world: localToWorld(flipped, e.point) })),
        );
        flipped.rotation = [180, 0, -flipped.rotation[2]];
        for (const e of anchors) {
          e.joint['anchor' + e.side] = worldToLocal(flipped, e.world);
        }
        const mirrorBefore = JSON.stringify(mirrored);
        const mirrorPrep = await prepareRackPhysicalMechanism(mirrored, demo.mechanismId, {
          driveReaction: 'frame',
        });
        let mirrorError = Infinity;
        let mirrorMassError = Infinity;
        if (mirrorPrep.status === 'ready') {
          const compiled = mirrorPrep.rigidBodies
            .flatMap((b: any) => b.parts)
            .find((p: any) => p.id === flipped.id);
          const r = new THREE.Quaternion(...mirrorPrep.baseRotationWorld);
          const t = new THREE.Vector3(...mirrorPrep.basePositionWorldMm);
          const points = (p: any) =>
            [p.outline, ...p.holes].flatMap((ring) =>
              ring.flatMap((xy: number[]) =>
                [-p.thickness / 2, p.thickness / 2].map((z) => localToWorld(p, [...xy, z])),
              ),
            );
          const expected = points(flipped);
          const actual = points(compiled).map((p) =>
            new THREE.Vector3(...p).applyQuaternion(r).add(t).toArray(),
          );
          mirrorError = Math.max(
            ...expected.map((a) =>
              Math.min(...actual.map((b) => Math.hypot(...a.map((v: number, i: number) => v - b[i])))),
            ),
          );
          mirrorMassError = Math.abs(
            mirrorPrep.rigidBodies.reduce((s: any, b: any) => s + b.mass.massKg, 0) -
              spatialBoardMass(mirrored.parts, mirrorPrep.declaredDensityKgM3).massKg,
          );
        }
        const rackIndex = prepared.rigidBodies.findIndex((b: any) => b.role === 'rack');
        const pinionIndex = prepared.rigidBodies.findIndex((b: any) => b.role === 'pinion');
        const onlyAngle = prepared.evaluateBodies({ pinionAngleDeltaRad: 3.7, rackDisplacementMm: 0 });
        const onlyTravel = prepared.evaluateBodies({ pinionAngleDeltaRad: 0, rackDisplacementMm: 7 });
        return {
          status: prepared.status,
          physicalPassed: prepared.physicalPassed,
          partCount: project.parts.length,
          stages: demo.stageCount,
          roles: prepared.rigidBodies.map((b: any) => ({ role: b.role, count: b.parts.length })),
          sourcePartIds: prepared.sourcePartIds,
          massPartIds: zero.flatMap((b: any) => b.partIds),
          coordinates: prepared.coordinates,
          endStops: prepared.endStops,
          dimension: system.matrix.length,
          units: system.velocityUnits,
          forceUnits: system.generalizedForceUnits,
          massError: zero.reduce((s: number, b: any) => s + b.massKg, 0) - originalMass.massKg,
          linearDiagonalError: Math.abs(system.matrix[7][7] - zero[rackIndex].massKg),
          firstError,
          secondError,
          angularError,
          pointError,
          freeFallError,
          boundExcess,
          symmetryError,
          kineticDerivative,
          biasFiniteDifferenceError,
          independentRackUnchanged: JSON.stringify(onlyAngle[rackIndex]) === JSON.stringify(zero[rackIndex]),
          independentPinionUnchanged:
            JSON.stringify(onlyTravel[pinionIndex]) === JSON.stringify(zero[pinionIndex]),
          range: prepared.certifyCoordinateRange(
            { pinionAngleDeltaRad: -20, rackDisplacementMm: -10 },
            { pinionAngleDeltaRad: 20, rackDisplacementMm: 10 },
          ),
          travelErrors,
          fresh: isRackPhysicalPreparationCurrent(project, prepared),
          fakeFresh: isRackPhysicalPreparationCurrent(project, { ...prepared }),
          sourceUnchanged: before === JSON.stringify(project),
          noFakeFields: !('rotors' in prepared) && !('loads' in prepared) && !('angleDeltaRad' in prepared),
          motor: prepared.motor,
          negative,
          densityCheck,
          copiedStatus: copied.status,
          cancelledStatus: cancelled.status,
          bench: { parts: bench.parts.length, status: benchPrep.status, code: benchPrep.code },
          mirror: {
            status: mirrorPrep.status,
            code: mirrorPrep.code,
            reason: mirrorPrep.reason,
            diagnostics: mirrorPrep.construction?.diagnostics,
            mirrorError,
            mirrorMassError,
            sourceUnchanged: mirrorBefore === JSON.stringify(mirrored),
          },
        };
      });
      const files = [
        'src/mechanics/g2-rack-physical-preparation.ts',
        'src/mechanics/floating-base-physics.ts',
      ];
      const sourceHashes = Object.fromEntries(
        await Promise.all(
          files.map(async (file) => [
            file,
            createHash('sha256')
              .update(await readFile(file))
              .digest('hex'),
          ]),
        ),
      );
      await mkdir('tmp/g2-rack-physical-preparation', { recursive: true });
      await writeFile(
        'tmp/g2-rack-physical-preparation/edge-source-mass.json',
        JSON.stringify(
          { browser: browser.version(), browserFlags: [], sourceHashes, errors, harnessErrors, ...result },
          null,
          2,
        ),
      );
      assert.deepEqual(errors, []);
      assert.equal(result.status, 'ready', JSON.stringify(result));
      assert.equal(result.physicalPassed, false);
      assert.equal(result.partCount, 30);
      assert.deepEqual(result.roles, [
        { role: 'frame', count: 13 },
        { role: 'pinion', count: 13 },
        { role: 'rack', count: 4 },
      ]);
      assert.deepEqual([...result.sourcePartIds!].sort(), [...result.massPartIds!].sort());
      assert.equal(new Set(result.massPartIds).size, 30);
      assert.equal(result.dimension, 8);
      assert.deepEqual(result.units, ['mm/s', 'mm/s', 'mm/s', 'rad/s', 'rad/s', 'rad/s', 'rad/s', 'mm/s']);
      assert.equal(result.forceUnits![7], 'kg mm/s²');
      assert.deepEqual(
        result.coordinates!.map((c: any) => c.unit),
        ['rad', 'mm'],
      );
      for (const field of ['massError', 'linearDiagonalError', 'symmetryError']) {
        assert.ok(Math.abs((result as any)[field]) < 1e-10, field);
      }
      for (const field of [
        'firstError',
        'secondError',
        'angularError',
        'pointError',
        'freeFallError',
        'boundExcess',
      ]) {
        assert.ok(Math.abs((result as any)[field]) < 1e-6, field + ' ' + (result as any)[field]);
      }
      assert.ok(Math.abs(result.kineticDerivative!) < 1e-4);
      assert.ok(
        result.biasFiniteDifferenceError! < 1e-3,
        'independent world-pose finite difference bias ' + result.biasFiniteDifferenceError,
      );
      assert.equal(result.independentRackUnchanged, true);
      assert.equal(result.independentPinionUnchanged, true);
      assert.equal(result.range!.materialPassed, false);
      assert.equal(result.range!.scope, 'declared-guide-domain-only');
      assert.deepEqual(result.travelErrors, [
        'RACK_PHYSICAL_TRAVEL_EXCEEDED',
        'RACK_PHYSICAL_TRAVEL_EXCEEDED',
        'RACK_PHYSICAL_COORDINATE_INVALID',
      ]);
      assert.equal(result.fresh, true);
      assert.equal(result.fakeFresh, false);
      assert.equal(result.sourceUnchanged, true);
      assert.equal(result.noFakeFields, true);
      assert.equal(result.motor!.coordinateIndex, 0);
      assert.equal(result.motor!.velocityGainPerSec, 40);
      assert.equal(result.motor!.torqueLimitNmm, 2);
      assert.deepEqual(
        result.endStops!.map((s: any) => s.limitMm),
        [-10, 10],
      );
      assert.ok(result.endStops!.every((s: any) => s.actualMaterialPairs.length > 0));
      assert.equal(result.copiedStatus, 'incomplete');
      assert.equal(result.cancelledStatus, 'incomplete');
      assert.equal(result.bench!.parts, 27);
      assert.equal(result.bench!.status, 'incomplete');
      for (const n of result.negative!) {
        assert.notEqual(n.status, 'ready', n.label);
        assert.equal(n.fresh, false, n.label);
        assert.equal(n.hasEvaluator, false, n.label);
      }
      assert.equal(result.densityCheck!.oldFresh, false);
      assert.equal(result.densityCheck!.newStatus, 'ready');
      assert.equal(result.densityCheck!.newDensity, 750);
      assert.ok(Math.abs(result.densityCheck!.massRatio - 750 / 700) < 1e-12);
      assert.equal(result.mirror!.status, 'ready', JSON.stringify(result.mirror));
      assert.ok(result.mirror!.mirrorError < 1e-7);
      assert.ok(result.mirror!.mirrorMassError < 1e-12);
      assert.equal(result.mirror!.sourceUnchanged, true);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
