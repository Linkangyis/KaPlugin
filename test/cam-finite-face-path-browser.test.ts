import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

test(
  'original38 cam material follows its true finite face curve and retains full collision gates',
  {},
  async () => {
    const files = [
      'src/mechanics/cam-finite-face-step.ts',
      'src/mechanics/floating-energy.ts',
      'src/mechanics/cam-finite-face-mass.ts',
      'src/mechanics/board-ground-boundaries.ts',
      'src/mechanics/board-coordinate-path.ts',
      'src/mechanics/board-motion-bounds.ts',
      'src/mechanics/mixed-board-boundaries.ts',
      'src/mechanics/cam-contact-continuation.ts',
    ];
    const hashes = async () =>
      Object.fromEntries(
        await Promise.all(
          files.map(async (file) => [
            file,
            createHash('sha256')
              .update(await readFile(file))
              .digest('hex'),
          ]),
        ),
      );
    const sourceHashes = await hashes();
    const bundle = await build({
      stdin: {
        contents: `import {getG2DesignPrototype} from './src/io/g2-demo'; import {prepareCamPhysicalMechanism} from './src/mechanics/g2-cam-physical-preparation'; import * as faceMass from './src/mechanics/cam-finite-face-mass'; import {proposeCamFiniteFaceStep} from './src/mechanics/cam-finite-face-step'; import {assessFloatingTrajectoryEnergy,addTrajectoryWork,emptyTrajectoryWork} from './src/mechanics/floating-energy'; import {solveFloatingMass,floatingDriveForce} from './src/mechanics/floating-base-physics'; import {constrainedBoardContactForce} from './src/mechanics/floating-contact-force'; import * as ground from './src/mechanics/board-ground-boundaries'; import * as continuation from './src/mechanics/cam-contact-continuation'; import * as paths from './src/mechanics/board-coordinate-path'; import * as material from './src/mechanics/g2-cam-material-boundaries'; import {localToWorld} from './src/core/geometry'; globalThis.api={getG2DesignPrototype,prepareCamPhysicalMechanism,proposeCamFiniteFaceStep,assessFloatingTrajectoryEnergy,addTrajectoryWork,emptyTrajectoryWork,...faceMass,solveFloatingMass,floatingDriveForce,constrainedBoardContactForce,...ground,...continuation,...paths,...material,localToWorld};`,
        resolveDir: process.cwd(),
      },
      bundle: true,
      platform: 'browser',
      format: 'esm',
      target: 'es2022',
      write: false,
    });
    const server = createServer((req, res) => {
      res.setHeader('Content-Type', req.url === '/entry.js' ? 'text/javascript' : 'text/html');
      res.end(
        req.url === '/entry.js'
          ? bundle.outputFiles[0].contents
          : '<script type="module" src="/entry.js"></script>',
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const browser = await chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addInitScript('globalThis.__name=value=>value;');
      await page.goto('http://127.0.0.1:' + (server.address() as any).port);
      await page.waitForFunction(() => Boolean((window as any).api));
      const result = await page.evaluate(async () => {
        const api = (window as any).api;
        const project = await api.getG2DesignPrototype('cam');
        const before = JSON.stringify(project);
        const source = await api.prepareCamPhysicalMechanism(project, project.mechanics.mechanisms[0].id, {
          driveReaction: 'frame',
        });
        if (source.status !== 'ready') {
          return { status: source.status, reason: source.reason };
        }
        const registry = api.createCamContinuationGeometry(project, source);
        const material = api.createCamMaterialBoundaries(project, source);
        const from = {
          camAngleDeltaRad: 0.6006922396392149,
          followerDisplacementMm: 1.3177262890037138,
          rollerAngleDeltaRad: -0.0010174764019151672,
        };
        const to = {
          camAngleDeltaRad: 0.6009361240414601,
          followerDisplacementMm: 1.3191448119254832,
          rollerAngleDeltaRad: -0.0013961320070000564,
        };
        const witness = api
          .captureCamContinuationWitnesses(project, registry, from)
          .find((w: any) => w.features.some((f: any) => f.ownerPartId === source.contactSource.camPartId));
        const featureIndex = witness.features.findIndex(
          (f: any) => f.ownerPartId === source.contactSource.camPartId,
        );
        const path = api.createCamFiniteFaceCoordinatePath(
          project,
          registry,
          witness,
          to.camAngleDeltaRad,
          to.rollerAngleDeltaRad,
          featureIndex,
        );
        const affine = api.certifyCamMaterialInterval(project, material, from, to);
        const proof = api.certifyCamFiniteFaceMaterialPath(project, registry, path);
        const samples = [];
        for (let i = 0; i <= 20; i++) {
          const t = i / 20;
          const s = api.sampleBoardCoordinatePath(path.coordinatePath, t);
          const state = {
            camAngleDeltaRad: s.coordinates[0],
            followerDisplacementMm: s.coordinates[1],
            rollerAngleDeltaRad: s.coordinates[2],
          };
          const parts = api.sampleCamMaterialParts(project, material, state);
          const owner = parts.find((p: any) => p.id === path.feature.ownerPartId);
          const incident = parts.find((p: any) => p.id === path.feature.incidentPartId);
          const a = api.localToWorld(owner, [...owner.outline[path.feature.ownerEdgeIndex], 0]);
          const b = api.localToWorld(owner, [
            ...owner.outline[(path.feature.ownerEdgeIndex + 1) % owner.outline.length],
            0,
          ]);
          const p = api.localToWorld(incident, [...incident.outline[path.feature.incidentVertexIndex], 0]);
          const dx = b[0] - a[0];
          const dy = b[1] - a[1];
          const gap = ((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / Math.hypot(dx, dy);
          samples.push({ t, state, gap, first: s.first, second: s.second });
        }
        const rejected = (fn: () => unknown) => {
          try {
            fn();
            return false;
          } catch {
            return true;
          }
        };
        const changed = structuredClone(project);
        changed.parts[0].thickness += 0.01;
        const groundRegistry = api.compileBoardGroundBoundaries(
          source.rigidBodies.flatMap((body: any) =>
            body.parts.map((part: any) => ({
              bodyId: body.id,
              part,
              motion: {
                kind: 'chain',
                coordinateUnits: source.coordinateUnits,
                operations: body.motion.operations,
              },
            })),
          ),
          source.coordinateUnits,
        );
        const base = {
          positionWorldMm: [...source.basePositionWorldMm],
          rotationWorld: [...source.baseRotationWorld],
        };
        const ground = api.certifyBoardGroundAnalyticPath(
          groundRegistry,
          base,
          base,
          path.coordinatePath,
          0,
          { baseSweepAngleRad: 0 },
        );
        const below = {
          ...base,
          positionWorldMm: base.positionWorldMm.map((v: number, i: number) => v - (i === 1 ? 0.01 : 0)),
        };
        const groundFall = api.certifyBoardGroundAnalyticPath(
          groundRegistry,
          base,
          below,
          path.coordinatePath,
          0,
          { baseSweepAngleRad: 0 },
        );
        const v = [0.1, -0.2, 0.3, 0.02, -0.01, 0.03, 0.4, -0.6];
        const mass = api.evaluateCamFiniteFaceMass(
          project,
          source,
          registry,
          witness,
          from.camAngleDeltaRad,
          from.rollerAngleDeltaRad,
          source.baseRotationWorld,
          v,
          featureIndex,
        );
        const dot = (a: number[], b: number[]) => a.reduce((sum, x, i) => sum + x * b[i], 0);
        const columns = Array.from({ length: 8 }, (_, i) =>
          api.embedCamFiniteFaceVelocity(
            mass.face,
            Array.from({ length: 8 }, (_, j) => (i === j ? 1 : 0)),
          ),
        );
        const full = mass.fullSystem;
        const zero8 = Array(8).fill(0);
        const curvature = api.embedCamFiniteFaceAcceleration(mass.face, v, zero8);
        const expectedBias = api.restrictCamFiniteFaceCovector(
          mass.face,
          full.biasForce.map((x: number, i: number) => x + dot(full.matrix[i], curvature)),
        );
        const massError = Math.max(
          ...mass.system.matrix.flatMap((row: number[], i: number) =>
            row.map((value: number, j: number) =>
              Math.abs(
                value -
                  dot(
                    columns[i],
                    full.matrix.map((r: number[]) => dot(r, columns[j])),
                  ),
              ),
            ),
          ),
        );
        const biasError = Math.max(
          ...expectedBias.map((x: number, i: number) => Math.abs(x - mass.system.biasForce[i])),
        );
        const stationary = api.evaluateCamFiniteFaceMass(
          project,
          source,
          registry,
          witness,
          from.camAngleDeltaRad,
          from.rollerAngleDeltaRad,
          source.baseRotationWorld,
          zero8,
          featureIndex,
        );
        const freeAcceleration = api.solveFloatingMass(
          stationary.system.matrix,
          stationary.system.gravityForce.map((x: number, i: number) => x - stationary.system.biasForce[i]),
        );
        let hessianError = 0;
        const epsilon = 1e-3;
        for (let axis = 0; axis < 2; axis++) {
          const evalAt = (offset: number) => {
            const face = api.evaluateCamFiniteFaceCoordinates(
              project,
              registry,
              witness,
              from.camAngleDeltaRad + (axis === 0 ? offset : 0),
              from.rollerAngleDeltaRad + (axis === 1 ? offset : 0),
              featureIndex,
            );
            return source.evaluateTrialBodies(face.state).bodies;
          };
          const left = evalAt(-epsilon);
          const right = evalAt(epsilon);
          const center = evalAt(0);
          mass.bodies.forEach((body: any, i: number) =>
            body.centerFrameMm.forEach((_: number, k: number) => {
              const actual =
                (right[i].centerFrameMm[k] - 2 * center[i].centerFrameMm[k] + left[i].centerFrameMm[k]) /
                (epsilon * epsilon);
              hessianError = Math.max(
                hessianError,
                Math.abs(actual - body.linearJacobianDerivativeFrameMmPerCoordinates2[axis][axis][k]),
              );
            }),
          );
        }
        const q = [
          stationary.face.state.camAngleDeltaRad,
          stationary.face.state.followerDisplacementMm,
          stationary.face.state.rollerAngleDeltaRad,
        ];
        const fullGround = api.boardGroundContacts(groundRegistry, { ...base, coordinates: q }, 0, 0.6);
        const reducedGround = fullGround.map((c: any) => ({
          ...c,
          normalJacobian: api.restrictCamFiniteFaceCovector(stationary.face, c.normalJacobian),
          tangentJacobianPair: c.tangentJacobianPair.map((row: number[]) =>
            api.restrictCamFiniteFaceCovector(stationary.face, row),
          ),
        }));
        const force8 = api.floatingDriveForce(2, 0, 1, [0, 0, 1], source.driveReaction);
        const response = api.constrainedBoardContactForce(
          stationary.system,
          zero8,
          force8,
          reducedGround,
          0.00025,
        );
        let reaction: any = null;
        if (response?.status === 'passed') {
          const acceleration = api.embedCamFiniteFaceAcceleration(
            stationary.face,
            zero8,
            response.velocity.map((x: number) => x / 0.00025),
          );
          const force9 = api.floatingDriveForce(3, 0, 1, [0, 0, 1], source.driveReaction);
          const states = new Map(response.contacts.map((c: any) => [c.id, c]));
          const groundForce = Array(9).fill(0);
          for (const contact of fullGround) {
            const state: any = states.get(contact.id);
            const rows = [contact.normalJacobian, ...contact.tangentJacobianPair];
            for (let i = 0; i < 9; i++) {
              groundForce[i] += rows.reduce(
                (sum: number, row: number[], j: number) =>
                  sum + (row[i] * state.impulseKgMmPerSec[j]) / 0.00025,
                0,
              );
            }
          }
          const residual = stationary.fullSystem.matrix.map(
            (row: number[], i: number) =>
              dot(row, acceleration) +
              stationary.fullSystem.biasForce[i] -
              stationary.fullSystem.gravityForce[i] -
              force9[i] -
              groundForce[i],
          );
          const current = api
            .captureCamContinuationWitnesses(project, registry, stationary.face.state, base)
            .find((w: any) =>
              w.features.some(
                (f: any) =>
                  f.ownerPartId === path.feature.ownerPartId &&
                  f.ownerEdgeIndex === path.feature.ownerEdgeIndex &&
                  f.incidentVertexIndex === path.feature.incidentVertexIndex,
              ),
            );
          const J = current.contact.normalJacobian;
          const lambda = residual[7] / J[7];
          const responses = fullGround.map((contact: any) => ({
            contact,
            impulseKgMmPerSec: (states.get(contact.id) as any).impulseKgMmPerSec,
          }));
          const actual = api.reconstructCamFiniteFaceReaction(
            stationary,
            response.velocity,
            0.00025,
            force9,
            responses,
          );
          const liftForce = [...force9];
          liftForce[7] += 100;
          const upward = api.constrainedBoardContactForce(
            stationary.system,
            zero8,
            api.restrictCamFiniteFaceCovector(stationary.face, liftForce),
            reducedGround,
            0.00025,
          );
          let separation: any = null;
          if (upward?.status === 'passed') {
            const byId = new Map(upward.contacts.map((c: any) => [c.id, c]));
            separation = api.reconstructCamFiniteFaceReaction(
              stationary,
              upward.velocity,
              0.00025,
              liftForce,
              fullGround.map((contact: any) => ({
                contact,
                impulseKgMmPerSec: (byId.get(contact.id) as any).impulseKgMmPerSec,
              })),
            );
          }
          reaction = {
            normalForceKgMmPerSec2: lambda,
            reconstructionError: Math.max(
              ...residual.map((x: number, i: number) => Math.abs(x - lambda * J[i])),
            ),
            actual,
            separation,
            scope: 'Instantaneous algebra only; no accepted contact interval.',
          };
        }
        const massAudit = {
          massError,
          biasError,
          hessianError,
          freeAcceleration,
          reaction,
          sourceParts: mass.bodies.flatMap((b: any) => b.partIds),
          matrixSize: mass.system.matrix.length,
          physicalPassed: mass.physicalPassed,
        };
        let runPose = {
          ...base,
          mechanism: {
            camAngleDeltaRad: 0.6,
            followerDisplacementMm: 1.3136955350661736,
            rollerAngleDeltaRad: 0,
          },
        };
        let runVelocity = Array(9).fill(0);
        let work = api.emptyTrajectoryWork();
        let totalContact = 0;
        let positiveWork = 0;
        let totalPotential = 0;
        const steps: any[] = [];
        let stopped: any = null;
        const height = (p: typeof runPose) =>
          source.evaluateTrialBodies(p.mechanism).bodies.map((body: any) => {
            const [x, y, z, w] = p.rotationWorld;
            const [px, py, pz] = body.centerFrameMm;
            const tx = 2 * (y * pz - z * py);
            const ty = 2 * (z * px - x * pz);
            const tz = 2 * (x * py - y * px);
            return { mass: body.massKg, y: py + w * ty + z * tx - x * tz + p.positionWorldMm[1] };
          });
        // Independent direct material-height audit includes the actual world
        // base transform; it never assumes the frame stayed fixed.
        for (let tick = 0; tick < 10; tick++) {
          const w = api
            .captureCamContinuationWitnesses(project, registry, runPose.mechanism, runPose)
            .find((w: any) => w.features.some((f: any) => f.ownerPartId === source.contactSource.camPartId));
          if (!w) {
            stopped = { code: 'NO_FINITE_FEATURE', tick };
            break;
          }
          const index = w.features.findIndex((f: any) => f.ownerPartId === source.contactSource.camPartId);
          const m = api.evaluateCamFiniteFaceMass(
            project,
            source,
            registry,
            w,
            runPose.mechanism.camAngleDeltaRad,
            runPose.mechanism.rollerAngleDeltaRad,
            runPose.rotationWorld,
            [...runVelocity.slice(0, 6), runVelocity[6], runVelocity[8]],
            index,
          );
          const torque = Math.max(
            -source.motor.torqueLimitNmm,
            Math.min(
              source.motor.torqueLimitNmm,
              (m.fullSystem.matrix[6][6] * source.motor.velocityGainPerSec * (2 * Math.PI - runVelocity[6])) /
                1000,
            ),
          );
          const step = api.proposeCamFiniteFaceStep(project, source, registry, w, runPose, runVelocity, {
            durationSec: 0.0005,
            torqueNmm: torque,
            groundYmm: 0,
            groundFrictionCoefficient: 0.6,
            featureIndex: index,
          });
          if (step.status !== 'candidate') {
            stopped = { tick, ...step };
            break;
          }
          const a = height(runPose);
          const b = height(step.finalPose);
          const dU = a.reduce(
            (sum: number, item: any, i: number) => sum + item.mass * 9810 * (b[i].y - item.y),
            0,
          );
          const increment = api.addTrajectoryWork(api.emptyTrajectoryWork(), step.actualMotorWork, -dU);
          const nextWork = api.addTrajectoryWork(work, step.actualMotorWork, -dU);
          const single = api.assessFloatingTrajectoryEnergy(
            {
              initialKineticEnergy: step.initialKineticEnergy,
              finalKineticEnergy: step.finalKineticEnergy,
              potentialChange: dU,
              contactWork: step.contactWork,
              positionEnergyChange: 0,
              acceptedPositiveRepairEnergy: step.positiveContactWork,
              work: increment,
            },
            { work: 0.02, repairGain: 0.0005 },
          );
          const cumulative = api.assessFloatingTrajectoryEnergy(
            {
              initialKineticEnergy: 0,
              finalKineticEnergy: step.finalKineticEnergy,
              potentialChange: totalPotential + dU,
              contactWork: totalContact + step.contactWork,
              positionEnergyChange: 0,
              acceptedPositiveRepairEnergy: positiveWork + step.positiveContactWork,
              work: nextWork,
            },
            { work: 0.02, repairGain: 0.0005 },
          );
          const discrepancy = {
            motor: Math.abs(step.forceMotorWork - step.actualMotorWork),
            gravity: Math.abs(step.forceGravityWork + dU),
          };
          if (
            single.status !== 'passed' ||
            cumulative.status !== 'passed' ||
            Math.max(discrepancy.motor, discrepancy.gravity) > single.scale * 0.02
          ) {
            stopped = { tick, code: 'ACTUAL_WORK_NOT_PASSED', single, cumulative, discrepancy };
            break;
          }
          steps.push({
            time: (tick + 1) * 0.0005,
            single,
            cumulative,
            discrepancy,
            finalPose: step.finalPose,
            velocity: step.finalVelocity,
            firstPressure: step.firstReaction.normalForceKgMmPerSec2,
            secondPressure: step.secondReaction.normalForceKgMmPerSec2,
            boardPairs: step.material.checkedBoardPairs,
            groundPoints: step.ground.certifiedPoints,
            physicalPassed: step.physicalPassed,
          });
          runPose = step.finalPose;
          runVelocity = step.finalVelocity;
          work = nextWork;
          totalContact += step.contactWork;
          positiveWork += step.positiveContactWork;
          totalPotential += dU;
        }
        const fixedStepTrial = {
          steps,
          stopped,
          scope:
            'Local fixed-step contact trial and independent height/work audit; not public loaded-run or whole-cycle production acceptance.',
          productionPassed: false,
        };
        return {
          status: source.status,
          affine,
          proof,
          ground,
          groundFall,
          massAudit,
          fixedStepTrial,
          groundPointCount: groundRegistry.pointCount,
          feature: path.feature,
          sourcePartIds: path.sourcePartIds,
          physicalPassed: path.physicalPassed,
          startCorrection: path.startFollowerCorrectionMm,
          samples,
          copied: rejected(() => api.certifyCamFiniteFaceMaterialPath(project, registry, { ...path })),
          stale: rejected(() => api.certifyCamFiniteFaceMaterialPath(changed, registry, path)),
          forgedWitness: rejected(() =>
            api.createCamFiniteFaceCoordinatePath(
              project,
              registry,
              { ...witness },
              to.camAngleDeltaRad,
              to.rollerAngleDeltaRad,
            ),
          ),
          edgeExtension: rejected(() =>
            api.createCamFiniteFaceCoordinatePath(project, registry, witness, 1.2, 0.5, featureIndex),
          ),
          singularTurn: rejected(() =>
            api.createCamFiniteFaceCoordinatePath(
              project,
              registry,
              witness,
              from.camAngleDeltaRad + 2 * Math.PI,
              to.rollerAngleDeltaRad,
              featureIndex,
            ),
          ),
          unchanged: JSON.stringify(project) === before,
        };
      });
      await mkdir('tmp/cam-floating-dynamics', { recursive: true });
      await writeFile(
        'tmp/cam-floating-dynamics/finite-face-path-default-edge.json',
        JSON.stringify({ browser: browser.version(), sourceHashes, errors, ...result }, null, 2),
      );
      assert.equal(result.status, 'ready', JSON.stringify(result));
      assert.equal(result.affine!.status, 'failed');
      assert.equal(result.affine!.code, 'ACTUAL_MATERIAL_OVERLAP');
      assert.ok(result.affine!.atFraction > 0 && result.affine!.atFraction < 1);
      assert.equal(result.proof!.status, 'passed', JSON.stringify(result.proof));
      assert.equal(result.proof!.checkedBoardPairs, 703);
      assert.equal(result.sourcePartIds!.length, 38);
      assert.equal(result.physicalPassed, false);
      assert.equal(result.proof!.physicalPassed, false);
      assert.ok(Math.abs(result.startCorrection!) < 1e-10);
      assert.equal(result.ground!.status, 'passed', JSON.stringify(result.ground));
      assert.equal(result.ground!.certifiedPoints, result.groundPointCount);
      assert.equal(result.ground!.physicalPassed, false);
      assert.equal(result.groundFall!.status, 'failed');
      assert.equal(result.groundFall!.code, 'ACTUAL_GROUND_OVERLAP');
      assert.ok(result.samples!.every((s: any) => Math.abs(s.gap) < 1e-10));
      assert.ok(
        result.samples!.some((s: any) => Math.abs(s.second[1]) > 1e-9),
        'Actual lift is curved; do not replace it with its endpoint chord',
      );
      assert.equal(result.massAudit!.matrixSize, 8);
      assert.equal(result.massAudit!.sourceParts.length, 38);
      assert.equal(new Set(result.massAudit!.sourceParts).size, 38);
      assert.equal(result.massAudit!.physicalPassed, false);
      assert.ok(result.massAudit!.massError < 1e-9);
      assert.ok(result.massAudit!.biasError < 1e-8);
      assert.ok(result.massAudit!.hessianError < 1e-4);
      assert.ok(Math.abs(result.massAudit!.freeAcceleration[1] + 9810) < 1e-7);
      assert.ok(
        result.massAudit!.freeAcceleration.every((v: number, i: number) => i === 1 || Math.abs(v) < 1e-7),
      );
      assert.ok(result.massAudit!.reaction?.normalForceKgMmPerSec2 > 0);
      assert.ok(result.massAudit!.reaction.reconstructionError < 1e-8);
      assert.equal(
        result.massAudit!.reaction.actual.status,
        'compressive',
        JSON.stringify(result.massAudit!.reaction),
      );
      assert.equal(
        result.massAudit!.reaction.separation.status,
        'separating',
        JSON.stringify(result.massAudit!.reaction),
      );
      assert.equal(result.fixedStepTrial!.stopped, null, JSON.stringify(result.fixedStepTrial!.stopped));
      assert.equal(result.fixedStepTrial!.steps.length, 10);
      assert.ok(
        result.fixedStepTrial!.steps.every(
          (step: any) =>
            step.boardPairs === 703 &&
            step.groundPoints === result.groundPointCount &&
            step.firstPressure > 0 &&
            step.secondPressure > 0 &&
            step.physicalPassed === false,
        ),
      );
      assert.equal(result.fixedStepTrial!.productionPassed, false);
      for (const name of ['copied', 'stale', 'forgedWitness', 'edgeExtension', 'singularTurn'] as const) {
        assert.equal(result[name], true, name);
      }
      assert.equal(result.unchanged, true);
      assert.deepEqual(errors, []);
      assert.deepEqual(await hashes(), sourceHashes);
    } finally {
      await browser.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);
