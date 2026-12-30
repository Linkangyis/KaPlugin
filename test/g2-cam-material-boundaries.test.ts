import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import * as THREE from 'three';
import type { Vec3 } from '../src/core/types';
import type { UnitQuaternion } from '../src/mechanics/floating-base-physics';
import type { BoardMaterialPoint, MixedBoundaryPose } from '../src/mechanics/mixed-board-boundaries';
import { localToWorld } from '../src/core/geometry';
import { getG2DesignPrototype } from '../src/io/g2-demo';
import {
  prepareCamPhysicalMechanism,
  type CamPhysicalState,
} from '../src/mechanics/g2-cam-physical-preparation';
import {
  createCamMaterialBoundaries,
  queryCamMaterialContacts,
  queryCamTrialMaterialContacts,
  certifyCamMaterialInterval,
  sampleCamMaterialParts,
} from '../src/mechanics/g2-cam-material-boundaries';

const state = (
  camAngleDeltaRad = 0,
  followerDisplacementMm = 0,
  rollerAngleDeltaRad = 0,
): CamPhysicalState => ({ camAngleDeltaRad, followerDisplacementMm, rollerAngleDeltaRad });
const keys = ['camAngleDeltaRad', 'followerDisplacementMm', 'rollerAngleDeltaRad'] as const;
const close = (a: number, b: number, tolerance = 1e-8) =>
  assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b}`);
let shared: ReturnType<typeof load> | undefined;
async function load() {
  const project = await getG2DesignPrototype('cam');
  const before = JSON.stringify(project);
  const source = await prepareCamPhysicalMechanism(project, project.mechanics!.mechanisms[0].id, {
    driveReaction: 'frame',
  });
  assert.equal(source.status, 'ready', source.code + ': ' + source.reason);
  const registry = createCamMaterialBoundaries(project, source);
  return { project, before, source, registry };
}
const fixture = () => (shared ??= load());

test('actual38 cam registry retains original holes/thickness, independent poses and true touching-edge normals', async () => {
  const { project, source, registry, before } = await fixture();
  assert.equal(registry.physicalPassed, false);
  assert.equal(registry.sourcePartIds.length, 38);
  assert.deepEqual(registry.coordinateUnits, ['rad', 'mm', 'rad']);
  assert.equal(registry.sourceDigest, source.sourceDigest);
  const parts = sampleCamMaterialParts(project, registry, state());
  const baseR = new THREE.Quaternion(...source.baseRotationWorld);
  const baseP = new THREE.Vector3(...source.basePositionWorldMm);
  assert.deepEqual(parts.map((part) => part.id).sort(), project.parts.map((part) => part.id).sort());
  let error = 0;
  for (const part of parts) {
    const original = project.parts.find((item) => item.id === part.id)!;
    assert.deepEqual(part.outline, original.outline);
    assert.deepEqual(part.holes, original.holes);
    assert.equal(part.thickness, original.thickness);
    assert.equal(part.stockId, original.stockId);
    for (const ring of [part.outline, ...part.holes]) {
      for (const xy of [ring[0], ring[Math.floor(ring.length / 2)]]) {
        for (const z of [-part.thickness / 2, part.thickness / 2]) {
          const actual = new THREE.Vector3(...localToWorld(part, [...xy, z]))
            .applyQuaternion(baseR)
            .add(baseP);
          const expected = new THREE.Vector3(...localToWorld(original, [...xy, z]));
          error = Math.max(error, actual.distanceTo(expected));
        }
      }
    }
  }
  assert.ok(error < 1e-10);
  const initial = queryCamMaterialContacts(project, registry, state(), 0.003);
  const touches = initial.contacts.filter((row) => row.kind === 'cam-roller' && Math.abs(row.gapMm) < 1e-9);
  assert.equal(initial.overlap, false);
  assert.equal(initial.materialPassed, false);
  assert.equal(initial.physicalPassed, false);
  assert.ok(
    touches.length > 0,
    'Actual tangent polygons need a supporting-edge normal even when the connector length is zero',
  );
  assert.ok(
    touches.every((row) => row.normalJacobian.length === 9 && row.normalJacobian.every(Number.isFinite)),
  );
  const baseline = sampleCamMaterialParts(project, registry, state(0.3, 2, 0.4));
  const independent = sampleCamMaterialParts(project, registry, state(0.3, 2, 1.2));
  const rollerIds = source.contactSource!.rollerPartIds;
  for (let i = 0; i < baseline.length; i++) {
    if (!rollerIds.includes(baseline[i].id)) {
      assert.deepEqual(independent[i], baseline[i]);
    }
  }
  assert.notDeepEqual(
    baseline.find((part) => rollerIds.includes(part.id))!.rotation,
    independent.find((part) => rollerIds.includes(part.id))!.rotation,
  );
  assert.equal(JSON.stringify(project), before);
  await mkdir('tmp/g2-cam-material-boundaries', { recursive: true });
  await writeFile(
    'tmp/g2-cam-material-boundaries/source-and-touch.json',
    JSON.stringify(
      {
        sourceDigest: registry.sourceDigest,
        parts: registry.sourcePartIds,
        physicalPassed: false,
        sourcePointErrorMm: error,
        exactTouchRows: touches,
        initialOverlap: initial.overlap,
        sourceUnchanged: true,
      },
      null,
      2,
    ),
  );
});

test('cam-roller contact J uses all nine independent columns and agrees with world-point finite differences', async () => {
  const { project, source, registry } = await fixture();
  const s = state(0.02, 0.2, 0.031);
  const base: Pick<MixedBoundaryPose, 'positionWorldMm' | 'rotationWorld'> = {
    positionWorldMm: [15, 40, -20],
    rotationWorld: new THREE.Quaternion()
      .setFromEuler(new THREE.Euler(0.2, -0.3, 0.4))
      .toArray() as UnitQuaternion,
  };
  const rows = queryCamMaterialContacts(project, registry, s, 0.4, base).contacts.filter(
    (row) => row.kind === 'cam-roller',
  );
  assert.ok(rows.length > 0);
  // Independently apply the real source pin/guide transforms, not the shared J.
  const point = (p: BoardMaterialPoint, q: CamPhysicalState, pose: typeof base) => {
    const body = source.rigidBodies.find((body) => body.id === p.bodyId)!;
    const v = new THREE.Vector3(...p.pointInitialFrameMm);
    if (body.role === 'cam' || body.role === 'roller') {
      const center = new THREE.Vector3(
        ...(body.role === 'cam' ? source.camAxisFrameMm! : source.rollerPinFrameMm!),
      );
      const axis = new THREE.Vector3(...source.coordinates[body.role === 'cam' ? 0 : 2].axisFrameUnit);
      v.sub(center)
        .applyAxisAngle(axis, body.role === 'cam' ? q.camAngleDeltaRad : q.rollerAngleDeltaRad)
        .add(center);
    }
    if (body.role === 'follower' || body.role === 'roller') {
      v.addScaledVector(new THREE.Vector3(...source.guideAxisFrameUnit!), q.followerDisplacementMm);
    }
    return v
      .applyQuaternion(new THREE.Quaternion(...pose.rotationWorld))
      .add(new THREE.Vector3(...pose.positionWorldMm));
  };
  let error = 0;
  let rowsChecked = 0;
  const h = 1e-6;
  for (const row of rows.slice(0, 20)) {
    assert.equal(row.normalJacobian.length, 9);
    for (let k = 0; k < 9; k++) {
      const gap = (sign: number) => {
        const q = { ...s };
        const pose = {
          positionWorldMm: [...base.positionWorldMm] as Vec3,
          rotationWorld: [...base.rotationWorld] as UnitQuaternion,
        };
        if (k < 3) {
          pose.positionWorldMm[k] += sign * h;
        } else if (k < 6) {
          const axis = new THREE.Vector3();
          axis.setComponent(k - 3, 1);
          pose.rotationWorld = new THREE.Quaternion()
            .setFromAxisAngle(axis, sign * h)
            .multiply(new THREE.Quaternion(...pose.rotationWorld))
            .toArray() as UnitQuaternion;
        } else {
          q[keys[k - 6]] += sign * h;
        }
        return point(row.pointB, q, pose)
          .sub(point(row.pointA, q, pose))
          .dot(new THREE.Vector3(...row.normalWorldAtoB));
      };
      error = Math.max(error, Math.abs((gap(1) - gap(-1)) / (2 * h) - row.normalJacobian[k]));
    }
    rowsChecked++;
  }
  assert.ok(error < 1e-6);
  await mkdir('tmp/g2-cam-material-boundaries', { recursive: true });
  await writeFile(
    'tmp/g2-cam-material-boundaries/jacobian.json',
    JSON.stringify(
      {
        sourceDigest: registry.sourceDigest,
        columns: 9,
        coordinateUnits: registry.coordinateUnits,
        rowsChecked,
        maximumIndependentFiniteDifferenceError: error,
        physicalPassed: false,
      },
      null,
      2,
    ),
  );
});

test('real guide end stops expose signed gaps; finite candidate coordinates are never clamped', async () => {
  const { project, source, registry } = await fixture();
  const evidence = [];
  for (const [side, x, expected] of [
    ['lower', 0, 1],
    ['upper', 10, -1],
  ] as const) {
    const rows = queryCamMaterialContacts(project, registry, state(0, x, 0), 0.003).contacts.filter(
      (row) => row.kind === 'actual-end-stop' && row.stopSide === side,
    );
    assert.ok(rows.length > 0);
    for (const row of rows) {
      close(row.gapMm, 0);
      close(row.normalJacobian[6], 0);
      close(row.normalJacobian[7], expected);
      close(row.normalJacobian[8], 0);
      assert.equal(row.sourceGuideJointId, source.contactSource!.guideJointId);
    }
    const candidate = state(0, x + (side === 'lower' ? -0.001 : 0.001), 0);
    const trial = queryCamTrialMaterialContacts(project, registry, candidate, 0.003);
    const penetrated = trial.contacts.filter(
      (row) => row.kind === 'actual-end-stop' && row.stopSide === side,
    );
    assert.equal(trial.trialCandidate, true);
    assert.equal(trial.withinDeclaredTravel, false);
    assert.equal(trial.physicalPassed, false);
    assert.ok(penetrated.length > 0);
    close(penetrated[0].gapMm, -0.001);
    assert.throws(() => queryCamMaterialContacts(project, registry, candidate, 0.003), {
      code: 'CAM_PHYSICAL_TRAVEL_EXCEEDED',
    });
    // Returned contact anchors cannot modify persistent stop pairs.
    const gap = penetrated[0].gapMm;
    penetrated[0].pointA.pointInitialFrameMm[1] += 1000;
    const again = queryCamTrialMaterialContacts(project, registry, candidate, 0.003).contacts.find(
      (row) => row.kind === 'actual-end-stop' && row.stopSide === side,
    )!;
    close(again.gapMm, gap);
    evidence.push({
      side,
      sourceGuideJointId: again.sourceGuideJointId,
      partA: again.partA,
      partB: again.partB,
      gap: again.gapMm,
      jacobian: again.normalJacobian,
    });
  }
  assert.throws(
    () =>
      queryCamMaterialContacts(project, registry, state(), 0.003, {
        positionWorldMm: [0, 0, 0],
        rotationWorld: [0, 0, 0, 0],
      }),
    /unit quaternion/,
  );
  assert.throws(() => queryCamMaterialContacts(project, registry, state(), Infinity), /finite/);
  await mkdir('tmp/g2-cam-material-boundaries', { recursive: true });
  await writeFile(
    'tmp/g2-cam-material-boundaries/stop-trials.json',
    JSON.stringify({ physicalPassed: false, evidence }, null, 2),
  );
});

test(
  'all38 thick holed solids pass a real small independent interval and reject an endpoint-hidden cam penetration',
  {},
  async () => {
    const { project, registry, source } = await fixture();
    const zero = state();
    const stationary = certifyCamMaterialInterval(project, registry, zero, zero);
    assert.equal(stationary.status, 'passed', JSON.stringify(stationary));
    assert.ok('checkedBoardPairs' in stationary);
    assert.equal(stationary.checkedBoardPairs, 703);
    assert.equal(stationary.materialPassed, true);
    assert.equal(stationary.physicalPassed, false);
    const safe = certifyCamMaterialInterval(
      project,
      registry,
      state(0.01, 0.2, 0.03),
      state(0.02, 0.21, 0.05),
    );
    assert.equal(safe.status, 'passed', JSON.stringify(safe));
    assert.ok('checkedBoardPairs' in safe);
    assert.equal(safe.checkedBoardPairs, 703);
    assert.deepEqual([...safe.sourcePartIds].sort(), [...registry.sourcePartIds].sort());
    const end = state(2 * Math.PI, 0, 0);
    assert.equal(queryCamMaterialContacts(project, registry, end, 0.003).overlap, false);
    const middle = queryCamMaterialContacts(project, registry, state(Math.PI, 0, 0), 0.1);
    assert.equal(middle.overlap, true);
    assert.ok(middle.penetrating.some((row) => row.kind === 'cam-roller' && row.gapMm < 0));
    const crossed = certifyCamMaterialInterval(project, registry, zero, end);
    assert.equal(crossed.status, 'failed', JSON.stringify(crossed));
    assert.equal(crossed.code, 'ACTUAL_MATERIAL_OVERLAP');
    assert.ok('atFraction' in crossed && crossed.atFraction! > 0 && crossed.atFraction! < 1);
    assert.ok('partA' in crossed && 'partB' in crossed);
    assert.deepEqual(
      [crossed.partA, crossed.partB].sort(),
      [source.contactSource!.camPartId, source.contactSource!.rollerPartIds[0]].sort(),
    );
    assert.equal(crossed.physicalPassed, false);
    const outside = certifyCamMaterialInterval(project, registry, zero, state(0, 10.001, 0));
    const cancelled = certifyCamMaterialInterval(project, registry, zero, zero, { cancelled: () => true });
    assert.equal(outside.status, 'failed');
    assert.equal(outside.code, 'ACTUAL_GUIDE_TRAVEL_EXCEEDED');
    assert.equal(cancelled.status, 'incomplete');
    assert.equal(cancelled.materialPassed, false);
    await mkdir('tmp/g2-cam-material-boundaries', { recursive: true });
    await writeFile(
      'tmp/g2-cam-material-boundaries/intervals.json',
      JSON.stringify(
        {
          sourceDigest: registry.sourceDigest,
          stationary,
          safe,
          crossed,
          outside,
          cancelled,
          physicalPassed: false,
        },
        null,
        2,
      ),
    );
  },
);

test('copied/stale source capabilities and removed roller holes cannot enter the cam material registry', async () => {
  const { project, source, registry, before } = await fixture();
  assert.throws(() => createCamMaterialBoundaries(project, { ...source }), /current source/);
  assert.throws(() => queryCamMaterialContacts(project, { ...registry }, state(), 0.003), /fresh live/);
  const changed = structuredClone(project);
  changed.parts[0].outline[0][0] += 0.01;
  assert.throws(() => queryCamMaterialContacts(changed, registry, state(), 0.003), /fresh live/);
  assert.throws(() => certifyCamMaterialInterval(changed, registry, state(), state()), /fresh live/);
  const missing = structuredClone(project);
  missing.parts.find((part) => part.id === source.contactSource!.rollerPartIds[0])!.holes = [];
  assert.throws(() => createCamMaterialBoundaries(missing, source), /current source/);
  const failed = await prepareCamPhysicalMechanism(missing, source.mechanismId, { driveReaction: 'frame' });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.code, 'CAM_PHYSICAL_BEARING_MATERIAL_MISSING');
  const sample = sampleCamMaterialParts(project, registry, state(0.1, 2, 0.4));
  sample[0].outline[0][0] += 100;
  sample[0].position[0] += 100;
  const original = sampleCamMaterialParts(project, registry, state(0.1, 2, 0.4));
  assert.notEqual(sample[0].outline[0][0], original[0].outline[0][0]);
  assert.notEqual(sample[0].position[0], original[0].position[0]);
  assert.equal(JSON.stringify(project), before);
});
