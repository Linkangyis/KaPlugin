import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { getG2DesignPrototype } from '../src/io/g2-demo';
import {
  preparePlanetaryPhysicalMechanism,
  isPlanetaryPhysicalPreparationCurrent,
} from '../src/mechanics/g2-planetary-physical-preparation';
import { assembleBoardCoordinateMass } from '../src/mechanics/board-motion-chain';
import { solveFloatingMass, spatialBoardMass } from '../src/mechanics/floating-base-physics';

const close = (a: number, b: number, tolerance = 1e-8) =>
  assert.ok(Math.abs(a - b) < tolerance, `${a} != ${b}`);
test(
  'actual 71-board planetary retains independent sun, carrier and three real planets with complete 11x11 mass',
  {},
  async () => {
    const project = await getG2DesignPrototype('planetary');
    const before = JSON.stringify(project);
    const id = project.mechanics!.mechanisms[0].id;
    const prepared = await preparePlanetaryPhysicalMechanism(project, id, { driveReaction: 'frame' });
    assert.equal(prepared.status, 'ready', prepared.code + ': ' + prepared.reason);
    assert.equal(prepared.physicalPassed, false);
    assert.equal(prepared.independentCoordinateCount, 5);
    assert.equal(prepared.rigidBodies.length, 6);
    assert.equal(prepared.sourcePartIds.length, 71);
    assert.equal(isPlanetaryPhysicalPreparationCurrent(project, prepared), true);
    assert.equal(isPlanetaryPhysicalPreparationCurrent(project, { ...prepared }), false);
    assert.deepEqual(
      prepared.rigidBodies.flatMap((b) => b.motion.mass.partIds).sort(),
      project.parts.map((p) => p.id).sort(),
    );
    const actualMass = spatialBoardMass(project.parts, prepared.declaredDensityKgM3);
    const sum = prepared.rigidBodies.reduce((s, b) => s + b.motion.mass.massKg, 0);
    close(sum, actualMass.massKg, 1e-12);
    assert.equal(prepared.contacts.length, 3);
    assert.ok(
      prepared.contacts.every((c) =>
        project.parts.some((p) => p.id === c.carrierSupportPartId && p.holes[c.carrierHoleIndex]?.length),
      ),
    );
    const zero = Array(5).fill(0);
    const initial = prepared.evaluateBodies!(zero);
    const sun = prepared.rigidBodies.findIndex((b) => b.role === 'sun');
    const carrier = prepared.rigidBodies.findIndex((b) => b.role === 'carrier');
    const planet = prepared.rigidBodies.findIndex((b) => b.role === 'planet');
    const independent = prepared.evaluateBodies!([0.3, 0, 0, 0, 0]);
    assert.notDeepEqual(independent[sun].rotationDeltaFrame, initial[sun].rotationDeltaFrame);
    for (const i of [carrier, planet, planet + 1, planet + 2]) {
      assert.deepEqual(independent[i].rotationDeltaFrame, initial[i].rotationDeltaFrame);
    }
    const onePlanet = prepared.evaluateBodies!([0, 0, 0.7, 0, 0]);
    assert.notDeepEqual(onePlanet[planet].rotationDeltaFrame, initial[planet].rotationDeltaFrame);
    for (const i of [sun, carrier, planet + 1, planet + 2]) {
      assert.deepEqual(onePlanet[i].rotationDeltaFrame, initial[i].rotationDeltaFrame);
    }
    initial[planet].centerFrameMm.forEach((v, k) => close(v, onePlanet[planet].centerFrameMm[k], 1e-10));
    const orbit = prepared.evaluateBodies!([0, 0.25, 0, 0, 0]);
    assert.ok(
      Math.hypot(...orbit[planet].centerFrameMm.map((v, k) => v - initial[planet].centerFrameMm[k])) > 10,
    );
    assert.deepEqual(orbit[sun].rotationDeltaFrame, initial[sun].rotationDeltaFrame);
    const q = [0.4, 0.2, -0.3, 0.7, -0.6];
    const v = [0, 0, 0, 0, 0, 0, 1.1, 0.3, -0.4, 0.8, 0.2];
    const bodies = prepared.evaluateBodies!(q);
    const mass = assembleBoardCoordinateMass(bodies, prepared.baseRotationWorld, v);
    const rest = assembleBoardCoordinateMass(bodies, prepared.baseRotationWorld, Array(11).fill(0));
    assert.equal(mass.matrix.length, 11);
    assert.deepEqual(mass.coordinateUnits, Array(5).fill('rad'));
    close(
      mass.kineticEnergyKgMm2PerSec2,
      0.5 * v.reduce((s, a, i) => s + a * mass.matrix[i].reduce((t, m, j) => t + m * v[j], 0), 0),
      1e-10,
    );
    const falling = solveFloatingMass(rest.matrix, rest.gravityForce);
    falling.forEach((a, i) => close(a, i === 1 ? -9810 : 0, 1e-7));
    const h = 1e-5;
    let maxJacobianError = 0;
    let maxHessianError = 0;
    for (let i = 0; i < 5; i++) {
      const plus = [...q];
      const minus = [...q];
      plus[i] += h;
      minus[i] -= h;
      const a = prepared.evaluateBodies!(plus);
      const b = prepared.evaluateBodies!(minus);
      for (let body = 0; body < bodies.length; body++) {
        for (let axis = 0; axis < 3; axis++) {
          maxJacobianError = Math.max(
            maxJacobianError,
            Math.abs(
              (a[body].centerFrameMm[axis] - b[body].centerFrameMm[axis]) / (2 * h) -
                bodies[body].linearJacobianFrameMmPerCoordinate[i][axis],
            ),
          );
          for (let j = 0; j < 5; j++) {
            maxHessianError = Math.max(
              maxHessianError,
              Math.abs(
                (a[body].linearJacobianFrameMmPerCoordinate[j][axis] -
                  b[body].linearJacobianFrameMmPerCoordinate[j][axis]) /
                  (2 * h) -
                  bodies[body].linearJacobianDerivativeFrameMmPerCoordinates2[j][i][axis],
              ),
            );
          }
        }
      }
    }
    assert.ok(maxJacobianError < 2e-8);
    assert.ok(maxHessianError < 2e-8);
    assert.equal(JSON.stringify(project), before);
    const cloned = await preparePlanetaryPhysicalMechanism(project, id, {
      driveReaction: 'frame',
      construction: structuredClone(prepared.construction!),
    });
    assert.equal(cloned.status, 'incomplete');
    assert.equal(cloned.code, 'PLANETARY_PHYSICAL_CONSTRUCTION_UNVERIFIED');
    const stale = structuredClone(project);
    stale.parts[0].outline[0][0] += 0.01;
    assert.equal(isPlanetaryPhysicalPreparationCurrent(stale, prepared), false);
    const broken = structuredClone(project);
    const p = broken.mechanics!.g2!.planetaries[0].planets[0];
    broken.parts.find((part) => part.id === p.carrierSupportPartId)!.holes[p.carrierHoleIndex] = [];
    const brokenResult = await preparePlanetaryPhysicalMechanism(broken, id, { driveReaction: 'frame' });
    assert.equal(brokenResult.status, 'failed');
    assert.equal(brokenResult.code, 'PLANETARY_PHYSICAL_CARRIER_HOLE_MISSING');
    const duplicate = structuredClone(project);
    duplicate.mechanics!.bodies[1].partIds.push(duplicate.mechanics!.bodies[0].partIds[0]);
    const duplicateResult = await preparePlanetaryPhysicalMechanism(duplicate, id, {
      driveReaction: 'frame',
    });
    assert.equal(duplicateResult.status, 'failed');
    assert.equal(duplicateResult.code, 'PLANETARY_PHYSICAL_DUPLICATE');
    await mkdir('tmp/g2-planetary-physical-preparation', { recursive: true });
    await writeFile(
      'tmp/g2-planetary-physical-preparation/source-mass.json',
      JSON.stringify(
        {
          passed: true,
          scope: prepared.scope,
          physicalPassed: false,
          parts: 71,
          bodies: 6,
          independentCoordinates: prepared.coordinates,
          matrixSize: 11,
          massKg: sum,
          maxJacobianError,
          maxHessianError,
          freeFallAcceleration: falling,
          sourceUnchanged: JSON.stringify(project) === before,
          sourceDigest: prepared.sourceDigest,
          negatives: { copied: cloned.code, hole: brokenResult.code, duplicate: duplicateResult.code },
        },
        null,
        2,
      ),
    );
  },
);
