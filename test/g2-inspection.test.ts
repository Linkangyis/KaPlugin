import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import type { Part, Vec3 } from '../src/core/types';
import { generateSpurGear } from '../src/mechanics/gear-profile';
import { generateInternalSpurGear } from '../src/mechanics/internal-gear-profile';
import {
  compileInternalGearPair,
  compileStandardPlanetary,
  sampleStandardPlanetary,
} from '../src/mechanics/g2-kinematics';
import { inspectG2GearSetMaterial, type G2GearMaterialBinding } from '../src/mechanics/g2-inspection';
const part = (id: string, profile: Pick<Part, 'outline' | 'holes'>, position: Vec3, phase: number): Part => ({
  id,
  name: id,
  code: id,
  ...profile,
  position,
  rotation: [0, 0, (phase * 180) / Math.PI],
  thickness: 3,
  moduleId: null,
  materialId: 'wood',
  stockId: '3mm-wood',
  visible: true,
  locked: false,
  notes: 'actual cuttable gear plate',
});
function fixture() {
  const sun = generateSpurGear({
    teeth: 40,
    moduleMm: 2,
    pressureAngleDeg: 20,
    backlashMm: 0.12,
    boreDiameterMm: 12.4,
  });
  const planet = generateSpurGear({
    teeth: 20,
    moduleMm: 2,
    pressureAngleDeg: 20,
    backlashMm: 0.12,
    boreDiameterMm: 8.4,
  });
  const ring = generateInternalSpurGear({
    teeth: 80,
    moduleMm: 2,
    pressureAngleDeg: 20,
    backlashMm: 0.12,
    minimumBridgeMm: 2,
  });
  const compiled = compileStandardPlanetary({
    sun: { id: 'S', teeth: 40, moduleMm: 2 },
    ring: { id: 'R', teeth: 80, moduleMm: 2 },
    planet: { teeth: 20, moduleMm: 2 },
    carrier: { id: 'C' },
    planets: [{ id: 'P0' }, { id: 'P1' }, { id: 'P2' }],
    fixedMembers: ['ring'],
    drives: [{ id: 'input', member: 'sun' }],
  });
  const initial = sampleStandardPlanetary(compiled, 0);
  const bindings: G2GearMaterialBinding[] = [
    { gearId: 'S', type: 'external', part: part('actual-sun', sun, [0, 0, 3], 0) },
    { gearId: 'R', type: 'internal', part: part('actual-ring', ring, [0, 0, 3], 0) },
    ...initial.planets.map((p) => ({
      gearId: p.id,
      type: 'external' as const,
      part: part('actual-' + p.id, planet, [p.centerWorldMm[0], p.centerWorldMm[1], 3], p.angleRad),
    })),
  ];
  return { compiled, bindings };
}

test('actual40/20/80 three-planet materials certify both complete three-input-turn cycles by one common carrier transform', () => {
  const { compiled, bindings } = fixture();
  const source = JSON.stringify(bindings);
  const report = inspectG2GearSetMaterial(compiled, bindings);
  assert.equal(report.status, 'passed', report.reason);
  assert.equal(report.completeGearCycleCertified, true);
  assert.equal(report.fullRepeatInputTurns, '3');
  assert.equal(report.checkedPairs, 10);
  assert.equal(report.pairs.length, 20);
  assert.ok(report.visitedIntervals > 0);
  assert.ok(report.pairs.every((p) => p.guaranteedClearanceMm! > 0));
  assert.equal(JSON.stringify(bindings), source);
  assert.match(report.scope, /未证明其余机架/);
  assert.equal(report.coordinateProof, 'one-common-rigid-carrier-coordinate-change');
});

test('actual backed internal20/80 fixed axes certify full labelled period without a fake carrier or shaft', () => {
  const { bindings } = fixture();
  const ring = bindings.find((p) => p.gearId === 'R')!.part;
  const profile = generateSpurGear({ teeth: 20, moduleMm: 2, backlashMm: 0.12, boreDiameterMm: 12.4 });
  const pinion = part('actual-internal-pinion', profile, [60, 0, 3], Math.PI / 20);
  const compiled = compileInternalGearPair({
    pinion: { id: 'P', teeth: 20, moduleMm: 2, initialAngleRad: Math.PI / 20 },
    ring: { id: 'R', teeth: 80, moduleMm: 2 },
    drive: 'pinion',
  });
  const report = inspectG2GearSetMaterial(compiled, [
    { gearId: 'P', part: pinion, type: 'external' },
    { gearId: 'R', part: ring, type: 'internal' },
  ]);
  assert.equal(report.status, 'passed', report.reason);
  assert.equal(report.completeGearCycleCertified, true);
  assert.equal(report.fullRepeatInputTurns, '4');
  assert.equal(report.checkedPairs, 1);
});

test('true wrong tooth pose and wrong planet centre are not repaired by the carrier change of coordinates', () => {
  const wrong = fixture();
  wrong.bindings.find((p) => p.gearId === 'P0')!.part.rotation[2] = 0;
  const phase = inspectG2GearSetMaterial(wrong.compiled, wrong.bindings);
  assert.equal(phase.status, 'failed', phase.reason);
  assert.equal(phase.completeGearCycleCertified, false);
  assert.ok(phase.pairs.some((p) => p.witness));
  const moved = fixture();
  moved.bindings.find((p) => p.gearId === 'P0')!.part.position[0] -= 1;
  const position = inspectG2GearSetMaterial(moved.compiled, moved.bindings);
  assert.equal(position.status, 'incomplete');
  assert.match(position.reason!, /真实齿轮中心/);
});

test('real missing part, duplicate material mapping, broken symmetry, tilt, cancellation and budget cannot pass', () => {
  const { compiled, bindings } = fixture();
  assert.equal(inspectG2GearSetMaterial(compiled, bindings.slice(1)).status, 'incomplete');
  const duplicated = bindings.map((b) => ({ ...b, part: b.gearId === 'P0' ? bindings[0].part : b.part }));
  assert.equal(inspectG2GearSetMaterial(compiled, duplicated).status, 'incomplete');
  const broken = fixture();
  broken.bindings[0].part.outline[0][0] += 0.01;
  assert.equal(inspectG2GearSetMaterial(broken.compiled, broken.bindings).status, 'incomplete');
  const tilted = fixture();
  tilted.bindings[0].part.rotation[0] = 0.001;
  assert.equal(inspectG2GearSetMaterial(tilted.compiled, tilted.bindings).status, 'incomplete');
  assert.equal(inspectG2GearSetMaterial(compiled, bindings, { cancelled: () => true }).status, 'cancelled');
  const budget = inspectG2GearSetMaterial(compiled, bindings, { maxIntervals: 1 });
  assert.equal(budget.status, 'incomplete');
  assert.ok(budget.visitedIntervals <= 1);
});

test('the carrier coordinate change preserves actual vertex distances including arbitrary global3D placement', () => {
  const { compiled, bindings } = fixture();
  const input = 0.71923 * Math.PI;
  const state = sampleStandardPlanetary(compiled, input);
  const carrierRotation = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 0, 1),
    -state.carrier.angleDeltaRad,
  );
  const planet = bindings.find((b) => b.gearId === 'P1')!.part;
  const rest = sampleStandardPlanetary(compiled, 0).planets[1];
  const now = state.planets[1];
  for (const vertex of planet.outline) {
    const offset = new THREE.Vector3(...vertex, 0).applyAxisAngle(new THREE.Vector3(0, 0, 1), rest.angleRad);
    const world = offset
      .clone()
      .applyAxisAngle(new THREE.Vector3(0, 0, 1), now.angleDeltaRad)
      .add(new THREE.Vector3(...now.centerWorldMm));
    const transformed = world.clone().applyQuaternion(carrierRotation);
    const expected = offset
      .clone()
      .applyAxisAngle(new THREE.Vector3(0, 0, 1), now.angleDeltaRad - state.carrier.angleDeltaRad)
      .add(new THREE.Vector3(...rest.centerWorldMm));
    assert.ok(transformed.distanceTo(expected) < 1e-8);
  }
  const placement = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.4, -0.2, 0.3));
  const translation = new THREE.Vector3(100, 20, -30);
  const mapped = JSON.parse(JSON.stringify(bindings)) as G2GearMaterialBinding[];
  for (const binding of mapped) {
    const p = binding.part;
    p.position = new THREE.Vector3(...p.position)
      .applyQuaternion(placement)
      .add(translation)
      .toArray() as Vec3;
    const q = placement
      .clone()
      .multiply(
        new THREE.Quaternion().setFromEuler(
          new THREE.Euler(...(p.rotation.map(THREE.MathUtils.degToRad) as [number, number, number])),
        ),
      );
    const e = new THREE.Euler().setFromQuaternion(q);
    p.rotation = [e.x, e.y, e.z].map(THREE.MathUtils.radToDeg) as Vec3;
  }
  const rotated = JSON.parse(JSON.stringify(compiled)) as typeof compiled;
  rotated.frame = {
    centerWorldMm: translation.toArray() as Vec3,
    axisUnit: new THREE.Vector3(0, 0, 1).applyQuaternion(placement).toArray() as Vec3,
    zeroDirectionUnit: new THREE.Vector3(1, 0, 0).applyQuaternion(placement).toArray() as Vec3,
  };
  const report = inspectG2GearSetMaterial(rotated, mapped);
  assert.equal(report.status, 'passed', report.reason);
  assert.equal(report.checkedPairs, 10);
});
