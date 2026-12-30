import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import type { Vec3 } from '../src/core/types';
import { getG2DesignPrototype } from '../src/io/g2-demo';
import { preparePlanetaryPhysicalMechanism } from '../src/mechanics/g2-planetary-physical-preparation';
import {
  createPlanetaryMaterialBoundaries,
  queryPlanetaryMaterialContacts,
  certifyPlanetaryMaterialInterval,
  samplePlanetaryMaterialParts,
} from '../src/mechanics/g2-planetary-material-boundaries';
import {
  compileMovingBoardBoundary,
  certifyMovingBoardInterval,
  type MixedBoundaryPose,
} from '../src/mechanics/mixed-board-boundaries';
import { spatialBoardMass } from '../src/mechanics/floating-base-physics';
import { DEFAULT_PHYSICS } from '../src/physics/types';

test(
  'actual 71-board planetary keeps independent compound contact motion and all original 3D material, including holes and intermediate collisions',
  {},
  async () => {
    const files = [
      'src/mechanics/g2-planetary-material-boundaries.ts',
      'src/mechanics/g2-planetary-physical-preparation.ts',
      'src/mechanics/mixed-board-boundaries.ts',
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
    const evidence: any = {
      scope: 'Actual planetary source/contact/material only; not loaded physics or production.',
      physicalPassed: false,
      runtime: process.version,
      flags: process.execArgv,
      sourceHashes: await hashes(),
      phases: [],
    };
    await mkdir('tmp/g2-planetary-material-boundaries', { recursive: true });
    const path = `tmp/g2-planetary-material-boundaries/actual-${Date.now()}.json`;
    const phase = async (label: string) => {
      evidence.phases.push({ label, timeMs: performance.now() });
      await writeFile(path, JSON.stringify(evidence, null, 2));
      console.log('PLANETARY_MATERIAL ' + label);
    };
    try {
      await phase('source');
      const project = await getG2DesignPrototype('planetary');
      const before = JSON.stringify(project);
      const source = await preparePlanetaryPhysicalMechanism(project, project.mechanics!.mechanisms[0].id, {
        driveReaction: 'frame',
      });
      evidence.preparation = {
        status: source.status,
        code: source.code,
        reason: source.reason,
        construction: source.construction,
      };
      assert.equal(source.status, 'ready', source.code + ': ' + source.reason);
      await phase('registry');
      const registry = createPlanetaryMaterialBoundaries(project, source);
      const zero = Array(5).fill(0);
      assert.equal(registry.physicalPassed, false);
      assert.equal(registry.sourcePartIds.length, 71);
      assert.equal(registry.independentCoordinateCount, 5);
      assert.deepEqual(registry.coordinateUnits, Array(5).fill('rad'));
      assert.deepEqual([...registry.sourcePartIds].sort(), project.parts.map((part) => part.id).sort());
      await phase('contacts');
      const initial = queryPlanetaryMaterialContacts(project, registry, zero, 0.5);
      assert.throws(
        () =>
          queryPlanetaryMaterialContacts(project, registry, zero, 0.5, {
            positionWorldMm: Array(3) as Vec3,
            rotationWorld: [0, 0, 0, 1],
          }),
        /finite base position/,
      );
      assert.throws(
        () =>
          queryPlanetaryMaterialContacts(project, registry, zero, 0.5, {
            positionWorldMm: [0, 0, 0],
            rotationWorld: Array(4) as [number, number, number, number],
          }),
        /finite base position/,
      );
      evidence.initial = {
        overlap: initial.overlap,
        pairs: initial.actualGearPairs,
        contacts: initial.contacts.length,
        partIds: initial.sourcePartIds,
      };
      assert.equal(initial.overlap, false);
      assert.equal(initial.actualGearPairs, 6);
      assert.equal(initial.physicalPassed, false);
      for (const pair of source.contacts) {
        for (const kind of ['actual-sun-planet', 'actual-ring-planet']) {
          assert.ok(
            initial.contacts.some(
              (contact) => contact.planetGearId === pair.planetGearId && contact.kind === kind,
            ),
          );
        }
      }
      await phase('independent-pose-and-jacobian');
      const initialBodies = source.evaluateBodies!(zero);
      const q = [0.0003, 0.00007, -0.00008, 0.00005, -0.00011];
      const pose: MixedBoundaryPose = {
        positionWorldMm: [14, -7, 21],
        rotationWorld: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, -0.3, 0.4)).toArray(),
        coordinates: q,
      };
      const rows = queryPlanetaryMaterialContacts(project, registry, q, 0.5, pose).contacts;
      const selected = source.contacts.flatMap((pair) =>
        ['actual-sun-planet', 'actual-ring-planet'].map((kind) =>
          rows.find((row) => row.planetGearId === pair.planetGearId && row.kind === kind)!,
        ),
      );
      assert.ok(selected.every(Boolean));
      const pointAt = (point: (typeof rows)[number]['pointA'], state: MixedBoundaryPose) => {
        const body = source.evaluateBodies!(state.coordinates).find((body) => body.id === point.bodyId)!;
        const original = initialBodies.find((body) => body.id === point.bodyId)!;
        return new THREE.Vector3(...point.pointInitialFrameMm)
          .sub(new THREE.Vector3(...original.centerFrameMm))
          .applyQuaternion(new THREE.Quaternion(...body.rotationDeltaFrame))
          .add(new THREE.Vector3(...body.centerFrameMm))
          .applyQuaternion(new THREE.Quaternion(...state.rotationWorld))
          .add(new THREE.Vector3(...state.positionWorldMm));
      };
      let maxJacobianError = 0;
      const h = 1e-6;
      for (const row of selected) {
        assert.equal(row.normalJacobian.length, 11);
        const actualGap = pointAt(row.pointB, pose)
          .sub(pointAt(row.pointA, pose))
          .dot(new THREE.Vector3(...row.normalWorldAtoB));
        assert.ok(
          Math.abs(actualGap - row.gapMm) < 1e-9,
          'inverse-mapped contact points must be real posed board points',
        );
        for (let k = 0; k < 11; k++) {
          const gap = (sign: number) => {
            const state = structuredClone(pose);
            if (k < 3) {
              state.positionWorldMm[k] += sign * h;
            } else if (k < 6) {
              const axis = new THREE.Vector3();
              axis.setComponent(k - 3, 1);
              state.rotationWorld = new THREE.Quaternion()
                .setFromAxisAngle(axis, sign * h)
                .multiply(new THREE.Quaternion(...state.rotationWorld))
                .toArray();
            } else {
              state.coordinates = state.coordinates.map(
                (value, index) => value + (index === k - 6 ? sign * h : 0),
              );
            }
            return pointAt(row.pointB, state)
              .sub(pointAt(row.pointA, state))
              .dot(new THREE.Vector3(...row.normalWorldAtoB));
          };
          maxJacobianError = Math.max(
            maxJacobianError,
            Math.abs((gap(1) - gap(-1)) / (2 * h) - row.normalJacobian[k]),
          );
        }
        assert.deepEqual(row.normalJacobian.slice(0, 3), [0, 0, 0]);
        const planet = source.coordinates.find((coordinate) => coordinate.bodyId === row.bodyB)!;
        assert.ok(
          Math.abs(row.normalJacobian[6 + planet.index]) > 1,
          'actual planet relative spin must remain in the row',
        );
        assert.ok(Math.abs(row.normalJacobian[7]) > 1, 'real carrier orbit must remain in the row');
        for (const other of source.coordinates.filter(
          (coordinate) => coordinate.kind === 'planet-relative-angle' && coordinate.bodyId !== row.bodyB,
        )) {
          assert.equal(row.normalJacobian[6 + other.index], 0);
        }
        if (row.kind === 'actual-ring-planet') {
          assert.equal(row.normalJacobian[6], 0, 'fixed ring cannot acquire an ideal sun coupling');
        }
      }
      evidence.maxJacobianError = maxJacobianError;
      assert.ok(maxJacobianError < 1e-6, String(maxJacobianError));
      const originals = samplePlanetaryMaterialParts(project, registry, zero);
      const sunOnly = samplePlanetaryMaterialParts(project, registry, [0.2, 0, 0, 0, 0]);
      const sunIds = new Set(
        source.rigidBodies.find((body) => body.role === 'sun')!.parts.map((part) => part.id),
      );
      for (let i = 0; i < originals.length; i++) {
        if (!sunIds.has(originals[i].id)) {
          assert.deepEqual(sunOnly[i], originals[i], 'independent sun input cannot move carrier/planets');
        }
      }
      const onePlanet = samplePlanetaryMaterialParts(project, registry, [0, 0, 0.2, 0, 0]);
      const planetIds = new Set(
        source.rigidBodies.find((body) => body.role === 'planet')!.parts.map((part) => part.id),
      );
      for (let i = 0; i < originals.length; i++) {
        if (!planetIds.has(originals[i].id)) {
          assert.deepEqual(onePlanet[i], originals[i]);
        }
      }
      const carrierOnly = samplePlanetaryMaterialParts(project, registry, [0, 0.2, 0, 0, 0]);
      const fixedAndSun = new Set(
        source.rigidBodies
          .filter((body) => body.role === 'frame' || body.role === 'sun')
          .flatMap((body) => body.parts.map((part) => part.id)),
      );
      let largestOrbit = 0;
      for (let i = 0; i < originals.length; i++) {
        if (fixedAndSun.has(originals[i].id)) {
          assert.deepEqual(
            carrierOnly[i],
            originals[i],
            'carrier orbit cannot impose a sun or fixed-ring angle',
          );
        }
        if (planetIds.has(originals[i].id)) {
          largestOrbit = Math.max(
            largestOrbit,
            Math.hypot(...carrierOnly[i].position.map((value, k) => value - originals[i].position[k])),
          );
        }
      }
      assert.ok(
        largestOrbit > 10,
        'actual planet-board centers must orbit their carrier, not spin at a fixed old center',
      );
      const mass = spatialBoardMass(originals, source.declaredDensityKgM3).massKg;
      const compiledMass = source.rigidBodies.reduce((sum, body) => sum + body.motion.mass.massKg, 0);
      assert.ok(Math.abs(mass - compiledMass) < 1e-12);
      evidence.massKg = mass;
      await phase('whole-world-initial');
      evidence.stationary = certifyPlanetaryMaterialInterval(project, registry, zero, zero);
      assert.equal(evidence.stationary.status, 'passed', JSON.stringify(evidence.stationary));
      assert.equal(evidence.stationary.checkedBoardPairs, 2485);
      assert.equal(evidence.stationary.sourcePartIds.length, 71);
      assert.equal(evidence.stationary.physicalPassed, false);
      await phase('small-independent-path');
      evidence.small = certifyPlanetaryMaterialInterval(project, registry, zero, q);
      assert.equal(evidence.small.status, 'passed', JSON.stringify(evidence.small));
      await phase('wrong-phase');
      const wrong = [0.05, 0, 0, 0, 0];
      evidence.wrongPhase = certifyPlanetaryMaterialInterval(project, registry, zero, wrong);
      assert.equal(evidence.wrongPhase.status, 'failed');
      assert.equal(evidence.wrongPhase.code, 'ACTUAL_MATERIAL_OVERLAP');
      assert.equal(
        queryPlanetaryMaterialContacts(project, registry, wrong, 0.5).overlap,
        true,
        'independent wrong phase is not repaired to a Willis pose',
      );
      await phase('clear-endpoints-midway-material');
      // The source tooth count only chooses a negative-test endpoint with the
      // same repeated profile. It does NOT constrain any coordinate in the
      // module: one planet rotates independently while sun/ring/carrier stay.
      const teeth = project.mechanics!.gears.find((gear) => gear.id === source.contacts[0].planetGearId)!
        .parameters.teeth;
      const onePitch = [0, 0, (2 * Math.PI) / teeth, 0, 0];
      evidence.clearPitchEndpoint = certifyPlanetaryMaterialInterval(project, registry, onePitch, onePitch);
      assert.equal(evidence.clearPitchEndpoint.status, 'passed', JSON.stringify(evidence.clearPitchEndpoint));
      evidence.midwayBlocked = certifyPlanetaryMaterialInterval(project, registry, zero, onePitch);
      assert.equal(evidence.midwayBlocked.status, 'failed', JSON.stringify(evidence.midwayBlocked));
      assert.equal(evidence.midwayBlocked.code, 'ACTUAL_MATERIAL_OVERLAP');
      assert.ok(evidence.midwayBlocked.atFraction > 0 && evidence.midwayBlocked.atFraction < 1);
      await phase('actual-bearing-hole');
      const carrier = source.rigidBodies.find((body) => body.role === 'carrier')!;
      const sun = source.rigidBodies.find((body) => body.role === 'sun')!;
      const sleeve = carrier.parts.find((part) => part.id === 'CARRIER-JOURNAL-0')!;
      assert.ok(sleeve?.holes.length);
      const journal = sun.parts.find((part) => Math.abs(part.position[2] - sleeve.position[2]) < 0.01)!;
      assert.ok(journal);
      const sleeveMotion = {
        kind: 'chain' as const,
        coordinateUnits: carrier.motion.coordinateUnits,
        operations: carrier.motion.operations,
      };
      const journalBoundary = compileMovingBoardBoundary(sun.id, journal, {
        kind: 'chain',
        coordinateUnits: sun.motion.coordinateUnits,
        operations: sun.motion.operations,
      });
      evidence.hole = certifyMovingBoardInterval(
        [compileMovingBoardBoundary(carrier.id, sleeve, sleeveMotion), journalBoundary],
        zero,
        zero,
      );
      evidence.filledHole = certifyMovingBoardInterval(
        [compileMovingBoardBoundary(carrier.id, { ...sleeve, holes: [] }, sleeveMotion), journalBoundary],
        zero,
        zero,
      );
      assert.equal(evidence.hole.status, 'passed');
      assert.equal(evidence.filledHole.status, 'failed');
      await phase('capability-and-cancel');
      assert.throws(
        () => createPlanetaryMaterialBoundaries(project, { ...source }),
        /capability|preparation/,
      );
      assert.throws(
        () => queryPlanetaryMaterialContacts(project, { ...registry }, zero, 0.1),
        /copied|stale/,
      );
      assert.throws(
        () => queryPlanetaryMaterialContacts(project, registry, [0, 0], 0.1),
        /finite|coordinates|state/,
      );
      assert.throws(
        () => queryPlanetaryMaterialContacts(project, registry, [0, 0, NaN, 0, 0], 0.1),
        /finite/,
      );
      const stale = structuredClone(project);
      stale.parts[0].outline[0][0] += 0.01;
      assert.throws(() => certifyPlanetaryMaterialInterval(stale, registry, zero, zero), /stale/);
      const densityChanged = structuredClone(project);
      densityChanged.physics = {
        ...DEFAULT_PHYSICS,
        ...densityChanged.physics,
        densityKgM3: source.declaredDensityKgM3 + 1,
      };
      assert.throws(() => queryPlanetaryMaterialContacts(densityChanged, registry, zero, 0.1), /stale/);
      evidence.cancelled = certifyPlanetaryMaterialInterval(project, registry, zero, zero, {
        cancelled: () => true,
      });
      assert.equal(evidence.cancelled.status, 'incomplete');
      assert.equal(evidence.cancelled.code, 'MATERIAL_PROOF_CANCELLED');
      originals[0].outline[0][0] += 100;
      assert.notDeepEqual(
        samplePlanetaryMaterialParts(project, registry, zero)[0].outline,
        originals[0].outline,
      );
      evidence.sourceUnchanged = JSON.stringify(project) === before;
      assert.equal(evidence.sourceUnchanged, true);
      evidence.finalHashes = await hashes();
      assert.deepEqual(evidence.finalHashes, evidence.sourceHashes);
      evidence.status = 'source-contact-material-passed-not-dynamics';
      await phase('finished');
    } catch (error) {
      evidence.status = 'incomplete';
      evidence.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
      await writeFile(path, JSON.stringify(evidence, null, 2));
      throw error;
    }
  },
);
