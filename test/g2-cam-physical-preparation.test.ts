import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import * as THREE from 'three';
import { getG2DesignPrototype } from '../src/io/g2-demo';
import { localToWorld } from '../src/core/geometry';
import { spatialBoardMass, solveFloatingMass } from '../src/mechanics/floating-base-physics';
import { assembleBoardCoordinateMass, boardMotionPoint } from '../src/mechanics/board-motion-chain';
import {
  prepareCamPhysicalMechanism,
  isCamPhysicalPreparationCurrent,
  type CamPhysicalState,
} from '../src/mechanics/g2-cam-physical-preparation';

const keys = ['camAngleDeltaRad', 'followerDisplacementMm', 'rollerAngleDeltaRad'] as const;
const q = (camAngleDeltaRad = 0, followerDisplacementMm = 0, rollerAngleDeltaRad = 0): CamPhysicalState => ({
  camAngleDeltaRad,
  followerDisplacementMm,
  rollerAngleDeltaRad,
});
const close = (actual: number, expected: number, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`);
let shared: ReturnType<typeof load> | undefined;
async function load() {
  const project = await getG2DesignPrototype('cam');
  const before = JSON.stringify(project);
  const mechanismId = project.mechanics!.mechanisms[0].id;
  const prepared = await prepareCamPhysicalMechanism(project, mechanismId, { driveReaction: 'frame' });
  assert.equal(
    prepared.status,
    'ready',
    JSON.stringify({
      code: prepared.code,
      reason: prepared.reason,
      diagnostics: prepared.construction?.diagnostics,
    }),
  );
  return { project, before, mechanismId, prepared };
}
const fixture = () => (shared ??= load());

test('actual38 cam boards retain four physical masses and three independent rad/mm/rad coordinates with live provenance', async () => {
  const { project, before, prepared } = await fixture();
  assert.equal(project.parts.length, 38);
  assert.equal(prepared.physicalPassed, false);
  assert.equal(prepared.independentCoordinateCount, 3);
  assert.deepEqual(prepared.coordinateUnits, ['rad', 'mm', 'rad']);
  assert.deepEqual(
    prepared.rigidBodies.map((body) => body.role),
    ['frame', 'cam', 'follower', 'roller'],
  );
  assert.equal(isCamPhysicalPreparationCurrent(project, prepared), true);
  const mass = spatialBoardMass(project.parts, 700);
  const ids = prepared.rigidBodies.flatMap((body) => body.mass.partIds);
  assert.equal(ids.length, 38);
  assert.equal(new Set(ids).size, 38);
  assert.deepEqual(ids.slice().sort(), project.parts.map((part) => part.id).sort());
  close(
    prepared.rigidBodies.reduce((sum, body) => sum + body.mass.massKg, 0),
    mass.massKg,
    1e-14,
  );
  // Independent shoelace integration includes every real aperture and stock
  // thickness; it does not use the application's mass/inertia implementation.
  const area = (ring: number[][]) =>
    Math.abs(
      ring.reduce((sum, p, i) => {
        const next = ring[(i + 1) % ring.length];
        return sum + p[0] * next[1] - next[0] * p[1];
      }, 0) / 2,
    );
  const expectedMass = project.parts.reduce(
    (sum, part) =>
      sum +
      ((area(part.outline) - part.holes.reduce((sum, hole) => sum + area(hole), 0)) * part.thickness * 700) /
        1e9,
    0,
  );
  close(
    prepared.rigidBodies.reduce((sum, body) => sum + body.mass.massKg, 0),
    expectedMass,
    1e-14,
  );
  const zero = prepared.evaluateBodies!(q());
  const centroid = new THREE.Vector3();
  for (const body of zero) {
    centroid.addScaledVector(new THREE.Vector3(...body.centerFrameMm), body.massKg);
  }
  centroid
    .divideScalar(mass.massKg)
    .applyQuaternion(new THREE.Quaternion(...prepared.baseRotationWorld))
    .add(new THREE.Vector3(...prepared.basePositionWorldMm));
  centroid.toArray().forEach((value, i) => close(value, mass.centerMm[i], 1e-10));
  assert.equal(prepared.contactSource!.previewRollerSpin, 'ideal-no-slip');
  assert.equal(prepared.contactSource!.physicalRollerCoordinate, 'independent-angle');
  assert.equal(prepared.contactSource!.previewRelationUsedForDynamics, false);
  assert.deepEqual(prepared.contactSource!.gravityDirectionWorldUnit, [0, -1, 0]);
  assert.equal(prepared.motor!.coordinateIndex, 0);
  assert.deepEqual(
    prepared.rigidBodies[3].motion.operations.map((operation) => operation.kind),
    ['rotate-z', 'translate'],
  );
  assert.equal(prepared.rigidBodies[3].motion.operations[0].coordinate, 2);
  assert.equal(prepared.rigidBodies[3].motion.operations[1].coordinate, 1);
  // These deliberately independent values are not the ideal cam law/spin.
  const first = prepared.evaluateBodies!(q(0.7, 2.3, -1.2));
  const differentCam = prepared.evaluateBodies!(q(2.1, 2.3, -1.2));
  const differentRoller = prepared.evaluateBodies!(q(0.7, 2.3, 1.8));
  assert.deepEqual(first[2], differentCam[2]);
  assert.deepEqual(first[3], differentCam[3]);
  assert.deepEqual(first[0], differentRoller[0]);
  assert.deepEqual(first[1], differentRoller[1]);
  assert.deepEqual(first[2], differentRoller[2]);
  assert.notDeepEqual(first[3].rotationDeltaFrame, differentRoller[3].rotationDeltaFrame);
  assert.equal(prepared.endStops.length, 2);
  assert.deepEqual(
    prepared.endStops.map((stop) => stop.limitMm),
    [0, 10],
  );
  for (const stop of prepared.endStops) {
    assert.ok(stop.actualMaterialPairs.length > 0);
    for (const pair of stop.actualMaterialPairs) {
      assert.ok(prepared.contactSource!.directlyGuidedPartIds.includes(pair.movingPartId));
      assert.ok(prepared.contactSource!.guidePartIds.includes(pair.guidePartId));
    }
  }
  assert.equal(JSON.stringify(project), before);
  assert.equal(isCamPhysicalPreparationCurrent(project, { ...prepared }), false);
  assert.ok(Object.isFrozen(prepared.rigidBodies[3].parts[0].holes));
});

test('actual cam mass derivatives and moving roller pin agree with independent differences and free fall in all nine coordinates', async () => {
  const { project, prepared } = await fixture();
  const h = 1e-5;
  const base = new THREE.Quaternion(...prepared.baseRotationWorld);
  const translation = new THREE.Vector3(...prepared.basePositionWorldMm);
  let jacobianError = 0;
  let hessianError = 0;
  let angularError = 0;
  let pointError = 0;
  let fallError = 0;
  let symmetryError = 0;
  for (const state of [q(0.37, 3.1, -0.83), q(7.2, 6.4, 13), q(-2, 8, -4)]) {
    const bodies = prepared.evaluateBodies!(state);
    for (let coordinate = 0; coordinate < 3; coordinate++) {
      const key = keys[coordinate];
      const high = prepared.evaluateBodies!({ ...state, [key]: state[key] + h });
      const low = prepared.evaluateBodies!({ ...state, [key]: state[key] - h });
      bodies.forEach((body, i) => {
        for (let axis = 0; axis < 3; axis++) {
          jacobianError = Math.max(
            jacobianError,
            Math.abs(
              (high[i].centerFrameMm[axis] - low[i].centerFrameMm[axis]) / (2 * h) -
                body.linearJacobianFrameMmPerCoordinate[coordinate][axis],
            ),
          );
          for (let j = 0; j < 3; j++) {
            hessianError = Math.max(
              hessianError,
              Math.abs(
                (high[i].linearJacobianFrameMmPerCoordinate[j][axis] -
                  low[i].linearJacobianFrameMmPerCoordinate[j][axis]) /
                  (2 * h) -
                  body.linearJacobianDerivativeFrameMmPerCoordinates2[j][coordinate][axis],
              ),
            );
          }
        }
        const delta = new THREE.Quaternion(...high[i].rotationDeltaFrame).multiply(
          new THREE.Quaternion(...low[i].rotationDeltaFrame).invert(),
        );
        if (delta.w < 0) {
          delta.set(-delta.x, -delta.y, -delta.z, -delta.w);
        }
        [delta.x, delta.y, delta.z].forEach(
          (value, k) =>
            (angularError = Math.max(
              angularError,
              Math.abs(value / h - body.angularJacobianFramePerCoordinate[coordinate][k]),
            )),
        );
      });
    }
    for (const orientation of [base, new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, -0.4, 0.3))]) {
      const system = assembleBoardCoordinateMass(bodies, orientation.toArray(), Array(9).fill(0));
      const fall = solveFloatingMass(system.matrix, system.gravityForce);
      assert.equal(system.matrix.length, 9);
      assert.equal(system.physicalPassed, false);
      assert.deepEqual(system.coordinateUnits, ['rad', 'mm', 'rad']);
      assert.equal(system.velocityUnits[7], 'mm/s');
      assert.equal(system.generalizedForceUnits[7], 'kg mm/s²');
      fall.forEach((value, i) => (fallError = Math.max(fallError, Math.abs(value - (i === 1 ? -9810 : 0)))));
      system.matrix.forEach((row, i) =>
        row.forEach(
          (value, j) => (symmetryError = Math.max(symmetryError, Math.abs(value - system.matrix[j][i]))),
        ),
      );
    }
    for (const group of prepared.rigidBodies) {
      for (const part of group.parts) {
        const original = project.parts.find((value) => value.id === part.id)!;
        for (const xy of [
          part.outline[0],
          part.outline[Math.floor(part.outline.length / 2)],
          ...(part.holes.length ? [part.holes[0][0]] : []),
        ]) {
          for (const z of [-part.thickness / 2, part.thickness / 2]) {
            const p = localToWorld(part, [...xy, z]);
            const actual = boardMotionPoint(prepared.coordinateUnits, group.motion.operations, p, [
              state.camAngleDeltaRad,
              state.followerDisplacementMm,
              state.rollerAngleDeltaRad,
            ]);
            const world = new THREE.Vector3(...actual.pointFrameMm).applyQuaternion(base).add(translation);
            const expected = new THREE.Vector3(...localToWorld(original, [...xy, z]));
            if (group.role === 'cam' || group.role === 'roller') {
              const axis = group.role === 'cam' ? prepared.camAxisFrameMm! : prepared.rollerPinFrameMm!;
              const worldAxis = new THREE.Vector3(...axis).applyQuaternion(base).add(translation);
              const direction = new THREE.Vector3(
                ...prepared.coordinates[group.role === 'cam' ? 0 : 2].axisFrameUnit,
              ).applyQuaternion(base);
              expected
                .sub(worldAxis)
                .applyAxisAngle(
                  direction,
                  group.role === 'cam' ? state.camAngleDeltaRad : state.rollerAngleDeltaRad,
                )
                .add(worldAxis);
            }
            if (group.role === 'follower' || group.role === 'roller') {
              expected.addScaledVector(
                new THREE.Vector3(...prepared.guideAxisFrameUnit!).applyQuaternion(base),
                state.followerDisplacementMm,
              );
            }
            pointError = Math.max(pointError, world.distanceTo(expected));
          }
        }
      }
    }
  }
  assert.ok(jacobianError < 2e-8);
  assert.ok(hessianError < 2e-8);
  assert.ok(angularError < 2e-9);
  assert.ok(pointError < 2e-10);
  assert.ok(fallError < 2e-8);
  assert.ok(symmetryError < 1e-12);
  await mkdir('tmp/g2-cam-physical-preparation', { recursive: true });
  await writeFile(
    'tmp/g2-cam-physical-preparation/actual-mass-evidence.json',
    JSON.stringify(
      {
        status: prepared.status,
        physicalPassed: false,
        partCount: project.parts.length,
        bodyPartCounts: prepared.rigidBodies.map((body) => ({
          role: body.role,
          count: body.parts.length,
          massKg: body.mass.massKg,
        })),
        sourceDigest: prepared.sourceDigest,
        jacobianError,
        hessianError,
        angularError,
        pointError,
        fallError,
        symmetryError,
      },
      null,
      2,
    ),
  );
});

test('accepted guide range is strict and finite trial states never clamp or certify material/contact', async () => {
  const { prepared } = await fixture();
  for (const x of [-0.001, 10.001]) {
    assert.throws(() => prepared.evaluateBodies!(q(0.4, x, 0.7)), { code: 'CAM_PHYSICAL_TRAVEL_EXCEEDED' });
    const trial = prepared.evaluateTrialBodies!(q(0.4, x, 0.7));
    const zero = prepared.evaluateBodies!(q(0.4, 0, 0.7));
    assert.equal(trial.physicalPassed, false);
    assert.equal(trial.withinDeclaredTravel, false);
    close(trial.bodies[2].centerFrameMm[1] - zero[2].centerFrameMm[1], x, 1e-12);
  }
  for (const key of keys) {
    for (const value of [Infinity, NaN]) {
      assert.throws(() => prepared.evaluateTrialBodies!({ ...q(), [key]: value }), {
        code: 'CAM_PHYSICAL_COORDINATE_INVALID',
      });
    }
  }
  assert.deepEqual(prepared.certifyCoordinateRange!(q(-20, 0, 30), q(40, 10, -50)), {
    status: 'passed',
    scope: 'declared-guide-domain-only',
    materialPassed: false,
  });
  assert.throws(() => prepared.certifyCoordinateRange!(q(), q(0, 11, 0)), {
    code: 'CAM_PHYSICAL_TRAVEL_EXCEEDED',
  });
  const from = q(-1, 1, -3);
  const to = q(2, 9, 4);
  for (const body of prepared.rigidBodies) {
    const p = localToWorld(body.parts[0], [...body.parts[0].outline[0], body.parts[0].thickness / 2]);
    const bound = prepared.pointMotionBounds!(body.id, p, from, to);
    for (let i = 0; i <= 20; i++) {
      const t = i / 20;
      const values = keys.map((key) => from[key] + (to[key] - from[key]) * t);
      const actual = boardMotionPoint(prepared.coordinateUnits, body.motion.operations, p, values);
      const delta = keys.map((key) => to[key] - from[key]);
      const v = new THREE.Vector3();
      const a = new THREE.Vector3();
      for (let k = 0; k < 3; k++) {
        v.addScaledVector(new THREE.Vector3(...actual.jacobianFrameMmPerCoordinate[k]), delta[k]);
        for (let j = 0; j < 3; j++) {
          a.addScaledVector(
            new THREE.Vector3(...actual.hessianFrameMmPerCoordinates2[k][j]),
            delta[k] * delta[j],
          );
        }
      }
      assert.ok(Math.hypot(...actual.pointFrameMm) <= bound.normMm + 1e-10);
      assert.ok(v.length() <= bound.firstMm + 1e-10);
      assert.ok(a.length() <= bound.secondMm + 1e-9);
    }
  }
  const cam = prepared.rigidBodies[1];
  const point = localToWorld(cam.parts[0], [...cam.parts[0].outline[0], 0]);
  assert.throws(() => prepared.pointMotionBounds!(cam.id, point, q(-1e308, 1, 0), q(1e308, 2, 0)), {
    code: 'CAM_PHYSICAL_BOUNDS_UNREPRESENTABLE',
  });
});

test('missing holes/pins/stocks, fake certificates, duplicate ownership and stale source cannot become ready', async () => {
  const { project, before, mechanismId, prepared } = await fixture();
  const negative: { label: string; status: string; code?: string }[] = [];
  const reject = async (label: string, mutate: (p: typeof project) => void, fresh = false) => {
    const p = structuredClone(project);
    mutate(p);
    const bad = await prepareCamPhysicalMechanism(p, mechanismId, {
      driveReaction: 'frame',
      ...(fresh ? {} : { construction: prepared.construction }),
    });
    assert.notEqual(bad.status, 'ready', label);
    assert.equal(bad.physicalPassed, false);
    assert.equal(bad.evaluateBodies, undefined);
    assert.equal(bad.evaluateTrialBodies, undefined);
    assert.equal(isCamPhysicalPreparationCurrent(p, prepared), false, label);
    negative.push({ label, status: bad.status, code: bad.code });
  };
  await reject(
    'real roller bore removed',
    (p) => {
      p.parts.find((part) => part.id === prepared.contactSource!.rollerPartIds[0])!.holes = [];
    },
    true,
  );
  await reject(
    'real cam bearing bore removed',
    (p) => {
      const bearing = p.mechanics!.motionJoints.find(
        (joint) => joint.id === prepared.contactSource!.bearingJointId,
      )!;
      if (bearing.type === 'revolute') {
        p.parts.find((part) => part.id === bearing.bearingSeats[0].supportPartId)!.holes = [];
      }
    },
    true,
  );
  await reject(
    'real pin missing',
    (p) => {
      p.parts = p.parts.filter((part) => part.id !== prepared.contactSource!.rollerJournalPartIds[0]);
    },
    true,
  );
  await reject(
    'duplicate material ownership',
    (p) => {
      p.mechanics!.bodies[1].partIds.push(p.mechanics!.bodies[0].partIds[0]);
    },
    true,
  );
  await reject(
    'board thickness differs from actual stock',
    (p) => {
      p.parts[0].thickness += 1;
    },
    true,
  );
  await reject(
    'fake guide material',
    (p) => {
      const joint = p.mechanics!.motionJoints.find(
        (joint) => joint.id === prepared.contactSource!.guideJointId,
      )!;
      if (joint.type === 'prismatic') {
        joint.guidePartIds = ['invented-guide'];
      }
    },
    true,
  );
  await reject('missing real frame glue', (p) => {
    p.joints = p.joints.filter((joint) => joint.id !== p.mechanics!.bodies[0].fixedSourceJointIds[0]);
  });
  await reject('same revision changed contour', (p) => {
    p.parts[0].outline[0][0] += 0.01;
  });
  await reject('same revision stock change', (p) => {
    p.stocks![0].manufacturing.minBridge += 0.01;
  });
  await reject('changed source revision', (p) => {
    p.revision++;
  });
  await reject(
    'opposite declared gravity',
    (p) => {
      p.mechanics!.g2!.camFollowers![0].closure = { type: 'gravity', gravityDirectionWorldUnit: [0, 1, 0] };
    },
    true,
  );
  await reject(
    'undeclared return hardware',
    (p) => {
      p.mechanics!.g2!.camFollowers![0].closure = { type: 'unassigned' };
    },
    true,
  );
  const copied = await prepareCamPhysicalMechanism(project, mechanismId, {
    driveReaction: 'frame',
    construction: structuredClone(prepared.construction),
  });
  assert.equal(copied.status, 'incomplete');
  assert.equal(copied.code, 'CAM_PHYSICAL_CONSTRUCTION_UNVERIFIED');
  const free = structuredClone(project);
  free.mechanics!.g2!.camFollowers![0].rollerSpin = 'free';
  const unresolved = await prepareCamPhysicalMechanism(free, mechanismId, { driveReaction: 'frame' });
  assert.equal(unresolved.status, 'incomplete');
  assert.equal(unresolved.evaluateBodies, undefined);
  const stopped = await prepareCamPhysicalMechanism(project, mechanismId, {
    driveReaction: 'frame',
    cancelled: () => true,
  });
  assert.equal(stopped.status, 'incomplete');
  assert.equal(stopped.code, 'CAM_PHYSICAL_CANCELLED');
  assert.equal(JSON.stringify(project), before);
  await mkdir('tmp/g2-cam-physical-preparation', { recursive: true });
  await writeFile(
    'tmp/g2-cam-physical-preparation/source-negatives.json',
    JSON.stringify(
      {
        negative,
        copied: copied.code,
        freePreviewSource: unresolved.code,
        cancelled: stopped.code,
        sourceUnchanged: true,
      },
      null,
      2,
    ),
  );
});
