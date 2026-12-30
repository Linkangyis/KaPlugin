import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'actual staged 35-board internal mechanism compiles original-source full floating mass with independent q and rejects unsupported or changed physical sources',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'g2-physical-source',
      '/__g2_physical_source',
      '<!doctype html><html><body>Actual G2 board mass compilation</body></html>',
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
        const sourcePath = '/src/mechanics/g2-physical-preparation.ts';
        const demoPath = '/src/io/g2-demo.ts';
        const enginePath = '/src/core/engine.ts';
        const massPath = '/src/mechanics/floating-base-physics.ts';
        const { prepareG2PhysicalMechanism, isG2PhysicalPreparationCurrent } = await import(sourcePath);
        const { createG2MechanismDemo } = await import(demoPath);
        const { EditorEngine } = await import(enginePath);
        const { assembleFloatingMass, spatialBoardMass } = await import(massPath);
        const engine = new EditorEngine();
        const demo = await createG2MechanismDemo(engine, 'internal');
        const project = engine.getProject(demo.projectId);
        const id = demo.mechanismId;
        const before = JSON.stringify(project);
        const prepared = await prepareG2PhysicalMechanism(project, id, { driveReaction: 'frame' });
        if (prepared.status !== 'ready') {
          return {
            preparation: {
              status: prepared.status,
              code: prepared.code,
              reason: prepared.reason,
              diagnostics: prepared.construction?.diagnostics,
              envelope: prepared.frameEnvelopeEvidence,
            },
            partCount: project.parts.length,
          };
        }
        const zero = prepared.evaluateBodies([0, 0]);
        const q1 = prepared.evaluateBodies([0.31, 0]);
        const q2 = prepared.evaluateBodies([0, -0.73]);
        const both = prepared.evaluateBodies([0.31, -0.73]);
        const system = assembleFloatingMass(both, prepared.baseRotationWorld, [0, 0, 0, 0, 0, 0, 2, -3]);
        const sourceMass = spatialBoardMass(project.parts, prepared.declaredDensityKgM3);
        const epsilon = 1e-5;
        const differentialErrors: number[] = [];
        for (let coordinate = 0; coordinate < 2; coordinate++) {
          const q = [0.31, -0.73];
          const plus = [...q];
          const minus = [...q];
          plus[coordinate] += epsilon;
          minus[coordinate] -= epsilon;
          const high = prepared.evaluateBodies(plus);
          const low = prepared.evaluateBodies(minus);
          both.forEach((body: any, index: number) =>
            body.centerFrameMm.forEach((_: number, axis: number) =>
              differentialErrors.push(
                Math.abs(
                  (high[index].centerFrameMm[axis] - low[index].centerFrameMm[axis]) / (2 * epsilon) -
                    body.linearJacobianFrameMmPerRad[coordinate][axis],
                ),
              ),
            ),
          );
        }
        const negatives: any[] = [];
        const reject = async (label: string, mutate: (p: any) => void, fresh = false) => {
          const p = structuredClone(project);
          mutate(p);
          const report = await prepareG2PhysicalMechanism(p, id, {
            driveReaction: 'frame',
            ...(fresh ? {} : { construction: prepared.construction }),
          });
          negatives.push({
            label,
            status: report.status,
            code: report.code,
            fresh: isG2PhysicalPreparationCurrent(p, prepared),
            hasKinematics: typeof report.evaluateBodies === 'function',
          });
        };
        await reject('same revision actual outline', (p) => {
          p.parts.find((part: any) => part.id === demo.sourceIds['PINION-PART']).outline[0][0] += 0.1;
        });
        await reject('same revision actual stock', (p) => {
          p.stocks[0].manufacturing.minBridge += 0.1;
        });
        await reject(
          'missing actual journal board',
          (p) => {
            const missing = p.mechanics.shafts[0].journalPartIds[0];
            p.parts = p.parts.filter((part: any) => part.id !== missing);
          },
          true,
        );
        await reject(
          'duplicate body membership',
          (p) => {
            p.mechanics.bodies[0].partIds.push(p.mechanics.bodies[0].partIds[0]);
          },
          true,
        );
        await reject(
          'disconnected support frame',
          (p) => {
            const broken = p.mechanics.motionJoints.find((j: any) => j.type === 'fixed');
            p.mechanics.mechanisms[0].motionJointIds = p.mechanics.mechanisms[0].motionJointIds.filter(
              (j: string) => j !== broken.id,
            );
          },
          true,
        );
        await reject(
          'missing actual support hole',
          (p) => {
            const j = p.mechanics.motionJoints.find((j: any) => j.type === 'revolute');
            const seat = j.bearingSeats[0];
            p.parts.find((part: any) => part.id === seat.supportPartId).holes = [];
          },
          true,
        );
        await reject(
          'changed actual outline fresh original certificate',
          (p) => {
            p.parts.find((part: any) => part.id === demo.sourceIds['PINION-PART']).outline[0][0] += 0.1;
          },
          true,
        );
        const otherDensity = structuredClone(project);
        otherDensity.physics = { ...otherDensity.physics, densityKgM3: prepared.declaredDensityKgM3 + 1 };
        const recomputed = await prepareG2PhysicalMechanism(otherDensity, id, {
          driveReaction: 'frame',
          construction: prepared.construction,
        });
        const densityRecompile = {
          oldFresh: isG2PhysicalPreparationCurrent(otherDensity, prepared),
          status: recomputed.status,
          newFresh: isG2PhysicalPreparationCurrent(otherDensity, recomputed),
          ratio:
            recomputed.evaluateBodies?.([0, 0]).reduce((sum: number, body: any) => sum + body.massKg, 0) /
            sourceMass.massKg,
          expectedRatio: (prepared.declaredDensityKgM3 + 1) / prepared.declaredDensityKgM3,
        };
        const copied = await prepareG2PhysicalMechanism(project, id, {
          driveReaction: 'frame',
          construction: structuredClone(prepared.construction),
        });
        const stopped = await prepareG2PhysicalMechanism(project, id, {
          driveReaction: 'frame',
          construction: prepared.construction,
          cancelled: () => true,
        });
        const serialized = { ...prepared, evaluateBodies: undefined };
        return {
          preparation: {
            status: prepared.status,
            scope: prepared.scope,
            physicalPassed: prepared.physicalPassed,
          },
          partCount: project.parts.length,
          stages: demo.stageCount,
          count: prepared.sourcePartIds.length,
          uniqueCount: new Set(prepared.sourcePartIds).size,
          bodyPartIds: zero.flatMap((body: any) => body.partIds),
          sourceIds: project.parts.map((part: any) => part.id),
          frameCount: prepared.frameBodyIds.length,
          frameParts: prepared.frameParts.length,
          rotorCount: prepared.rotors.length,
          coordinates: prepared.coordinates,
          independent1: JSON.stringify(q1[2]) === JSON.stringify(zero[2]),
          independent2: JSON.stringify(q2[1]) === JSON.stringify(zero[1]),
          bothIndependent:
            JSON.stringify(both[1]) === JSON.stringify(q1[1]) &&
            JSON.stringify(both[2]) === JSON.stringify(q2[2]),
          matrixDimension: system.matrix.length,
          qCount: system.coordinateCount,
          massDifference: zero.reduce((sum: number, body: any) => sum + body.massKg, 0) - sourceMass.massKg,
          maximumDerivativeError: Math.max(...differentialErrors),
          fresh: isG2PhysicalPreparationCurrent(project, prepared),
          clonedPreparationFresh: isG2PhysicalPreparationCurrent(project, serialized),
          envelope: prepared.frameEnvelopeEvidence?.status,
          internalContacts: prepared.internalContacts,
          sourceUnchanged: JSON.stringify(project) === before,
          copiedStatus: copied.status,
          canceledStatus: stopped.status,
          densityRecompile,
          negatives,
        };
      });
      await mkdir('tmp/g2-physical-preparation', { recursive: true });
      await writeFile(
        'tmp/g2-physical-preparation/edge-actual-staged-internal.json',
        JSON.stringify({ browser: browser.version(), errors, ...result }, null, 2),
      );
      assert.deepEqual(errors, []);
      assert.equal(result.preparation.status, 'ready', JSON.stringify(result));
      assert.equal(result.preparation.physicalPassed, false);
      assert.equal(result.partCount, 35);
      assert.ok(result.stages! >= 14);
      assert.equal(result.count, 35);
      assert.equal(result.uniqueCount, 35);
      assert.deepEqual([...result.bodyPartIds!].sort(), [...result.sourceIds!].sort());
      assert.equal(result.frameCount, 3);
      assert.equal(result.frameParts, 7);
      assert.equal(result.rotorCount, 2);
      assert.equal(result.independent1, true);
      assert.equal(result.independent2, true);
      assert.equal(result.bothIndependent, true);
      assert.equal(result.matrixDimension, 8);
      assert.equal(result.qCount, 2);
      assert.ok(Math.abs(result.massDifference!) < 1e-12);
      assert.ok(result.maximumDerivativeError! < 1e-7);
      assert.equal(result.fresh, true);
      assert.equal(result.clonedPreparationFresh, false);
      assert.equal(result.envelope, 'passed');
      assert.equal(result.internalContacts!.length, 1);
      assert.equal(result.sourceUnchanged, true);
      assert.equal(result.copiedStatus, 'incomplete');
      assert.equal(result.canceledStatus, 'incomplete');
      assert.equal(result.densityRecompile!.oldFresh, false);
      assert.equal(result.densityRecompile!.status, 'ready');
      assert.equal(result.densityRecompile!.newFresh, true);
      assert.ok(Math.abs(result.densityRecompile!.ratio - result.densityRecompile!.expectedRatio) < 1e-12);
      for (const negative of result.negatives!) {
        assert.notEqual(negative.status, 'ready', negative.label);
        assert.equal(negative.fresh, false, negative.label);
        assert.equal(negative.hasKinematics, false, negative.label);
      }
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);

test(
  'an actually flipped board is expressed in the contact plane without changing its world prism, holes or mass',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'g2-flipped-board',
      '/__g2_flipped_board',
      '<!doctype html><html><body>Actual flipped board</body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      await page.addInitScript('window.__name = value => value;');
      await page.goto(server.url);
      const result = await page.evaluate(async () => {
        const demoPath = '/src/io/g2-demo.ts';
        const sourcePath = '/src/mechanics/g2-physical-preparation.ts';
        const geometryPath = '/src/core/geometry.ts';
        const contactPath = '/src/mechanics/planar-contact.ts';
        const massPath = '/src/mechanics/floating-base-physics.ts';
        const threePath = '/node_modules/three/build/three.module.js';
        const { getG2DesignPrototype } = await import(demoPath);
        const { prepareG2PhysicalMechanism } = await import(sourcePath);
        const { localToWorld, worldToLocal } = await import(geometryPath);
        const { planarBoundaryGeometry } = await import(contactPath);
        const { spatialBoardMass } = await import(massPath);
        const THREE = await import(threePath);
        const project = await getG2DesignPrototype('internal');
        const flipped = project.parts.find((p: any) => p.id === project.mechanics.gears[0].partId);
        const anchors = project.joints.flatMap((joint: any) =>
          [
            { side: 'A', id: joint.partA, point: joint.anchorA },
            { side: 'B', id: joint.partB, point: joint.anchorB },
          ]
            .filter((endpoint) => endpoint.id === flipped.id)
            .map((endpoint) => ({
              joint,
              side: endpoint.side,
              world: localToWorld(flipped, endpoint.point),
            })),
        );
        flipped.rotation = [180, 0, -flipped.rotation[2]];
        for (const endpoint of anchors) {
          endpoint.joint['anchor' + endpoint.side] = worldToLocal(flipped, endpoint.world);
        }
        const before = JSON.stringify(project);
        const prepared = await prepareG2PhysicalMechanism(project, project.mechanics.mechanisms[0].id, {
          driveReaction: 'frame',
        });
        if (prepared.status !== 'ready') {
          return {
            status: prepared.status,
            reason: prepared.reason,
            diagnostics: prepared.construction?.diagnostics,
          };
        }
        const rotor = prepared.rotors.find((r: any) => r.parts.some((p: any) => p.id === flipped.id));
        const compiled = rotor.parts.find((p: any) => p.id === flipped.id);
        let contactError: string | null = null;
        try {
          planarBoundaryGeometry.prepare(rotor);
        } catch (error) {
          contactError = String(error);
        }
        const points = (part: any) =>
          [part.outline, ...part.holes].flatMap((ring) =>
            ring.flatMap((point: any) =>
              [-1, 1].map((sign) => localToWorld(part, [point[0], point[1], (sign * part.thickness) / 2])),
            ),
          );
        const orientation = new THREE.Quaternion(...prepared.baseRotationWorld);
        const position = new THREE.Vector3(...prepared.basePositionWorldMm);
        const expected = points(flipped);
        const actual = points(compiled).map((point: any) =>
          new THREE.Vector3(...point).applyQuaternion(orientation).add(position).toArray(),
        );
        const key = (point: any) => point.map((v: number) => Math.round(v * 1e8) / 1e8).join(',');
        const massError =
          prepared.evaluateBodies([0, 0]).reduce((sum: number, body: any) => sum + body.massKg, 0) -
          spatialBoardMass(project.parts, prepared.declaredDensityKgM3).massKg;
        return {
          status: prepared.status,
          contactError,
          pitch: compiled.rotation[0],
          roll: compiled.rotation[1],
          holeCount: compiled.holes.length,
          massError,
          worldPrismSame: JSON.stringify(expected.map(key).sort()) === JSON.stringify(actual.map(key).sort()),
          unchanged: JSON.stringify(project) === before,
          actualCount: prepared.sourcePartIds.length,
        };
      });
      assert.equal(result.status, 'ready', JSON.stringify(result));
      assert.equal(result.contactError, null);
      assert.equal(result.pitch, 0);
      assert.equal(result.roll, 0);
      assert.ok(result.holeCount! > 0);
      assert.ok(Math.abs(result.massError!) < 1e-12);
      assert.equal(result.worldPrismSame, true);
      assert.equal(result.unchanged, true);
      assert.equal(result.actualCount, 35);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
