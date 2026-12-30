import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';

test(
  'actual38 cam continuation proves only live finite-feature geometry and rejects new/opening/forged paths',
  {},
  async () => {
    const files = [
      'src/mechanics/cam-contact-continuation.ts',
      'src/mechanics/g2-cam-material-boundaries.ts',
      'src/mechanics/mixed-board-boundaries.ts',
      'src/mechanics/board-motion-bounds.ts',
      'src/mechanics/board-motion-chain.ts',
      'src/mechanics/g2-cam-physical-preparation.ts',
      'src/mechanics/actual-board-stock.ts',
      'src/mechanics/floating-base-physics.ts',
      'src/mechanics/floating-contact-force.ts',
      'src/mechanics/floating-refined-mass.ts',
      'src/mechanics/floating-precise-sums.ts',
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
        contents: `import {getG2DesignPrototype} from './src/io/g2-demo'; import {prepareCamPhysicalMechanism} from './src/mechanics/g2-cam-physical-preparation'; import * as continuation from './src/mechanics/cam-contact-continuation'; import {prepareCamFloatingDynamics,camGroundContacts,certifyCamFloatingPath} from './src/mechanics/cam-floating-dynamics'; import {createCamMaterialBoundaries,sampleCamMaterialParts,certifyCamMaterialInterval} from './src/mechanics/g2-cam-material-boundaries'; import {assembleBoardCoordinateMass} from './src/mechanics/board-motion-chain'; import {constrainedBoardContactForce} from './src/mechanics/floating-contact-force'; import {constrainedFloatingKick,floatingDriveForce,solveFloatingMass} from './src/mechanics/floating-base-physics'; import {localToWorld} from './src/core/geometry'; globalThis.api={getG2DesignPrototype,prepareCamPhysicalMechanism,...continuation,prepareCamFloatingDynamics,camGroundContacts,certifyCamFloatingPath,createCamMaterialBoundaries,sampleCamMaterialParts,certifyCamMaterialInterval,assembleBoardCoordinateMass,constrainedBoardContactForce,constrainedFloatingKick,floatingDriveForce,solveFloatingMass,localToWorld};`,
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
      page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
      await page.addInitScript('globalThis.__name = value => value;');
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
          return { sourceStatus: source.status, code: source.code, reason: source.reason };
        }
        const registry = api.createCamContinuationGeometry(project, source);
        const prepared = api.prepareCamFloatingDynamics(project, source);
        const material = api.createCamMaterialBoundaries(project, source);
        const from = {
          camAngleDeltaRad: 0.6,
          followerDisplacementMm: 1.3136955350661736,
          rollerAngleDeltaRad: 0,
        };
        const to = {
          camAngleDeltaRad: 0.6000198208052081,
          followerDisplacementMm: 1.313811049529146,
          rollerAngleDeltaRad: -2.7589287722748187e-5,
        };
        const base = {
          positionWorldMm: [...source.basePositionWorldMm],
          rotationWorld: [...source.baseRotationWorld],
        };
        const old = api.captureCamContinuationWitnesses(project, registry, from, base);
        const now = api.captureCamContinuationWitnesses(project, registry, to, base);
        const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);
        const zero = Array(9).fill(0);
        const system = api.assembleBoardCoordinateMass(
          source.evaluateTrialBodies(from).bodies,
          base.rotationWorld,
          zero,
        );
        const torque = Math.min(
          source.motor.torqueLimitNmm,
          (system.matrix[6][6] * source.motor.velocityGainPerSec * 2 * Math.PI) / 1000,
        );
        const force = api.floatingDriveForce(3, 0, torque, [0, 0, 1], source.driveReaction);
        const grounds = api.camGroundContacts(project, prepared, { ...base, mechanism: from }, 0, 0.6);
        const prediction =
          api.constrainedBoardContactForce(system, zero, force, grounds, 0.00025) ??
          api.constrainedFloatingKick(system, zero, force, grounds, 0.00025);
        const previous = old.reduce((a: any, b: any) =>
          dot(b.contact.normalJacobian, prediction.velocity) >
          dot(a.contact.normalJacobian, prediction.velocity)
            ? b
            : a,
        );
        const first = api.constrainedBoardContactForce(
          system,
          zero,
          force,
          [
            ...grounds,
            {
              id: 'actual-cam',
              sourcePartIds: [previous.contact.partA, previous.contact.partB],
              kind: 'internal',
              frictionCoefficient: 0,
              normalJacobian: previous.contact.normalJacobian,
            },
          ],
          0.00025,
        );
        const impulse = first.contacts.find((c: any) => c.id === 'actual-cam').impulseKgMmPerSec[0];
        const roundoff =
          128 *
          Number.EPSILON *
          Math.max(...first.contacts.map((c: any) => Math.abs(c.impulseKgMmPerSec[0])));
        const system1 = api.assembleBoardCoordinateMass(
          source.evaluateTrialBodies(to).bodies,
          base.rotationWorld,
          first.velocity,
        );
        const freeDelta = api.solveFloatingMass(
          system1.matrix,
          force.map(
            (value: number, i: number) => 0.00025 * (value + system1.gravityForce[i] - system1.biasForce[i]),
          ),
        );
        const free = first.velocity.map((value: number, i: number) => value + freeDelta[i]);
        const inputs = now.map((current: any) => ({
          previous,
          current,
          previousNormalImpulseKgMmPerSec: impulse,
          impulseRoundoffKgMmPerSec: roundoff,
          driftVelocity: first.velocity,
          freeSecondVelocity: free,
        }));
        const choices = inputs.map((input: any) =>
          api.certifyCamContactContinuationGeometry(project, registry, input),
        );
        const index = choices.findIndex((choice: any) => choice.status === 'certified');
        const input = inputs[Math.max(0, index)];
        const accepted = choices[index];
        const tests = {
          zeroPressure: api.certifyCamContactContinuationGeometry(project, registry, {
            ...input,
            previousNormalImpulseKgMmPerSec: 0,
          }),
          tensile: api.certifyCamContactContinuationGeometry(project, registry, {
            ...input,
            previousNormalImpulseKgMmPerSec: -1,
          }),
          opening: api.certifyCamContactContinuationGeometry(project, registry, {
            ...input,
            freeSecondVelocity: [...free.slice(0, 7), 100, ...free.slice(8)],
          }),
          notTangent: api.certifyCamContactContinuationGeometry(project, registry, {
            ...input,
            driftVelocity: [...first.velocity.slice(0, 7), 100, ...first.velocity.slice(8)],
          }),
          copiedWitness: api.certifyCamContactContinuationGeometry(project, registry, {
            ...input,
            previous: { ...previous },
          }),
        };
        const touch = (angle: number) => {
          const state = { camAngleDeltaRad: angle, followerDisplacementMm: 0, rollerAngleDeltaRad: 0 };
          const posed = api.sampleCamMaterialParts(project, material, state);
          const partA = posed.find((p: any) => p.id === source.contactSource.camPartId);
          const partB = posed.find((p: any) => p.id === source.contactSource.rollerPartIds[0]);
          const ring = (p: any) => p.outline.map((xy: any) => api.localToWorld(p, [xy[0], xy[1], 0]));
          const aRing = ring(partA);
          const bRing = ring(partB);
          let lift = -Infinity;
          const height = (a: number[], b: number[], x: number) =>
            a[0] === b[0] || x < Math.min(a[0], b[0]) || x > Math.max(a[0], b[0])
              ? undefined
              : a[1] + ((x - a[0]) * (b[1] - a[1])) / (b[0] - a[0]);
          for (const a of aRing) {
            for (let i = 0; i < bRing.length; i++) {
              const y = height(bRing[i], bRing[(i + 1) % bRing.length], a[0]);
              if (y !== undefined) {
                lift = Math.max(lift, a[1] - y);
              }
            }
          }
          for (const b of bRing) {
            for (let i = 0; i < aRing.length; i++) {
              const y = height(aRing[i], aRing[(i + 1) % aRing.length], b[0]);
              if (y !== undefined) {
                lift = Math.max(lift, y - b[1]);
              }
            }
          }
          state.followerDisplacementMm = lift;
          return state;
        };
        const changedFeatureState = touch(0.9);
        const changedFeatureWitnesses = api.captureCamContinuationWitnesses(
          project,
          registry,
          changedFeatureState,
          base,
        );
        const changedFeature = changedFeatureWitnesses.map((current: any) =>
          api.certifyCamContactContinuationGeometry(project, registry, { ...input, current }),
        );
        const concaveFrom = touch(2.4);
        const concaveSystem = api.assembleBoardCoordinateMass(
          source.evaluateTrialBodies(concaveFrom).bodies,
          base.rotationWorld,
          zero,
        );
        const concaveTorque = Math.min(
          source.motor.torqueLimitNmm,
          (concaveSystem.matrix[6][6] * source.motor.velocityGainPerSec * 2 * Math.PI) / 1000,
        );
        const concaveForce = api.floatingDriveForce(3, 0, concaveTorque, [0, 0, 1], source.driveReaction);
        const concaveGround = api.camGroundContacts(
          project,
          prepared,
          { ...base, mechanism: concaveFrom },
          0,
          0.6,
        );
        const concavePredict =
          api.constrainedBoardContactForce(concaveSystem, zero, concaveForce, concaveGround, 0.00025) ??
          api.constrainedFloatingKick(concaveSystem, zero, concaveForce, concaveGround, 0.00025);
        const concaveOld = api.captureCamContinuationWitnesses(project, registry, concaveFrom, base);
        const concavePrevious = concaveOld.reduce((a: any, b: any) =>
          dot(b.contact.normalJacobian, concavePredict.velocity) >
          dot(a.contact.normalJacobian, concavePredict.velocity)
            ? b
            : a,
        );
        const concaveRows = [
          ...concaveGround,
          {
            id: 'actual-concave-cam',
            sourcePartIds: [concavePrevious.contact.partA, concavePrevious.contact.partB],
            kind: 'internal',
            frictionCoefficient: 0,
            normalJacobian: concavePrevious.contact.normalJacobian,
          },
        ];
        const concaveFirst =
          api.constrainedBoardContactForce(concaveSystem, zero, concaveForce, concaveRows, 0.00025) ??
          api.constrainedFloatingKick(concaveSystem, zero, concaveForce, concaveRows, 0.00025);
        const concaveTo = {
          camAngleDeltaRad: concaveFrom.camAngleDeltaRad + concaveFirst.velocity[6] * 0.0005,
          followerDisplacementMm: concaveFrom.followerDisplacementMm + concaveFirst.velocity[7] * 0.0005,
          rollerAngleDeltaRad: concaveFirst.velocity[8] * 0.0005,
        };
        const concaveSystem1 = api.assembleBoardCoordinateMass(
          source.evaluateTrialBodies(concaveTo).bodies,
          base.rotationWorld,
          concaveFirst.velocity,
        );
        const concaveFreeDelta = api.solveFloatingMass(
          concaveSystem1.matrix,
          concaveForce.map(
            (v: number, i: number) =>
              0.00025 * (v + concaveSystem1.gravityForce[i] - concaveSystem1.biasForce[i]),
          ),
        );
        const concaveFree = concaveFirst.velocity.map((v: number, i: number) => v + concaveFreeDelta[i]);
        const concaveImpulse = concaveFirst.contacts.find((c: any) => c.id === 'actual-concave-cam')
          .impulseKgMmPerSec[0];
        const concaveRoundoff =
          128 *
          Number.EPSILON *
          Math.max(...concaveFirst.contacts.map((c: any) => Math.abs(c.impulseKgMmPerSec[0])));
        const concaveNow = api.captureCamContinuationWitnesses(project, registry, concaveTo, base);
        const concaveChoices = concaveNow.map((current: any) =>
          api.certifyCamContactContinuationGeometry(project, registry, {
            previous: concavePrevious,
            current,
            previousNormalImpulseKgMmPerSec: concaveImpulse,
            impulseRoundoffKgMmPerSec: concaveRoundoff,
            driftVelocity: concaveFirst.velocity,
            freeSecondVelocity: concaveFree,
          }),
        );
        const concave = {
          from: concaveFrom,
          to: concaveTo,
          first: concaveFirst,
          choices: concaveChoices,
          material: api.certifyCamMaterialInterval(project, material, concaveFrom, concaveTo),
          fullPath: concaveFirst.velocity.slice(0, 6).every((v: number) => v === 0)
            ? api.certifyCamFloatingPath(
                project,
                prepared,
                { ...base, mechanism: concaveFrom },
                { ...base, mechanism: concaveTo },
                0,
              )
            : undefined,
          repairApplied: false,
        };
        const turn = { ...from, camAngleDeltaRad: from.camAngleDeltaRad + 2 * Math.PI };
        const turns = api.captureCamContinuationWitnesses(project, registry, turn, base);
        const wholeTurn = turns.map((current: any) =>
          api.certifyCamContactContinuationGeometry(project, registry, { ...input, current }),
        );
        const raw = {
          camAngleDeltaRad: from.camAngleDeltaRad + first.velocity[6] * 0.0005,
          followerDisplacementMm: from.followerDisplacementMm + first.velocity[7] * 0.0005,
          rollerAngleDeltaRad: first.velocity[8] * 0.0005,
        };
        const rawMaterial = api.certifyCamMaterialInterval(project, material, from, raw);
        const rawWitnesses = api.captureCamContinuationWitnesses(project, registry, raw, base);
        const rawDecisions = rawWitnesses.map((current: any) =>
          api.certifyCamContactContinuationGeometry(project, registry, { ...input, current }),
        );
        const changed = structuredClone(project);
        changed.parts[0].outline[0][0] += 0.01;
        let staleRejected = false;
        let copiedRegistryRejected = false;
        try {
          api.captureCamContinuationWitnesses(changed, registry, from, base);
        } catch {
          staleRejected = true;
        }
        try {
          api.captureCamContinuationWitnesses(project, { ...registry }, from, base);
        } catch {
          copiedRegistryRejected = true;
        }
        return {
          sourceStatus: source.status,
          sourceDigest: source.sourceDigest,
          old,
          now,
          first: { status: first.status, normalImpulse: impulse, roundoff, velocity: first.velocity },
          choices,
          accepted,
          tests,
          wholeTurn,
          concave,
          changedFeature,
          changedFeatureState,
          raw: {
            state: raw,
            material: rawMaterial,
            witnessCount: rawWitnesses.length,
            decisions: rawDecisions,
          },
          current: accepted ? api.isCamContinuationGeometryCurrent(project, registry, accepted) : false,
          copiedDecisionCurrent: accepted
            ? api.isCamContinuationGeometryCurrent(project, registry, { ...accepted })
            : true,
          staleDecisionCurrent: accepted
            ? api.isCamContinuationGeometryCurrent(changed, registry, accepted)
            : true,
          staleRejected,
          copiedRegistryRejected,
          sourceUnchanged: JSON.stringify(project) === before,
        };
      });
      await mkdir('tmp/cam-floating-dynamics', { recursive: true });
      await writeFile(
        'tmp/cam-floating-dynamics/continuation-geometry-default-edge.json',
        JSON.stringify(
          {
            browser: browser.version(),
            environment: 'static default Edge; sandbox true; no JS flags',
            sourceHashes,
            errors,
            ...result,
          },
          null,
          2,
        ),
      );
      assert.equal(result.sourceStatus, 'ready', JSON.stringify(result));
      assert.equal(result.first!.status, 'passed');
      assert.ok(result.first!.normalImpulse > result.first!.roundoff);
      assert.ok(result.accepted, JSON.stringify(result.choices));
      assert.equal(result.accepted.geometryPassed, true);
      assert.equal(result.accepted.physicalPassed, false);
      assert.equal(result.accepted.requiresUnrepairedDrift, true);
      assert.equal(result.accepted.material.checkedBoardPairs, 703);
      assert.equal(result.accepted.material.status, 'passed');
      assert.ok(result.accepted.interval.normalUpperBoundMm <= 1e-8);
      assert.ok(result.accepted.interval.normalLowerBoundMm >= -1e-8);
      assert.ok(result.accepted.interval.tangentLowerBoundMm >= 0);
      assert.ok(result.accepted.interval.tangentUpperBoundMm <= result.accepted.interval.edgeLengthMm);
      assert.ok(Math.abs(result.accepted.newNormalVelocity) > 1e-9);
      assert.ok(Math.abs(result.accepted.oldNormalVelocity) <= 1e-9);
      // Stable finite-edge normals reveal that this old frozen-normal drift
      // also penetrates. Its former passing result depended on an inaccurate
      // near-zero closest-point normal; it must not authorize continuation.
      assert.equal(result.concave!.first.status, 'passed');
      assert.ok(result.concave!.first.velocity.slice(0, 6).every((v: number) => v === 0));
      assert.equal(result.concave!.fullPath.material.status, 'failed');
      assert.equal(result.concave!.fullPath.ground.status, 'passed');
      assert.equal(result.concave!.material.code, 'ACTUAL_MATERIAL_OVERLAP');
      assert.ok(result.concave!.choices.every((d: any) => d.status === 'rejected'));
      assert.equal(result.concave!.repairApplied, false);
      for (const decision of Object.values(result.tests!)) {
        assert.equal((decision as any).status, 'rejected');
      }
      assert.ok(result.changedFeature!.length > 0);
      assert.ok(result.changedFeature!.every((d: any) => d.status === 'rejected'));
      assert.ok(result.wholeTurn!.length > 0);
      assert.ok(result.wholeTurn!.every((d: any) => d.status === 'rejected'));
      assert.equal(result.raw!.material.status, 'failed');
      assert.equal(result.raw!.material.code, 'ACTUAL_MATERIAL_OVERLAP');
      assert.ok(result.raw!.decisions.every((d: any) => d.status === 'rejected'));
      assert.equal(result.current, true);
      assert.equal(result.copiedDecisionCurrent, false);
      assert.equal(result.staleDecisionCurrent, false);
      assert.equal(result.staleRejected, true);
      assert.equal(result.copiedRegistryRejected, true);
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
