import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import type { Part, Vec3 } from '../src/core/types';
import { rectangle, localToWorld } from '../src/core/geometry';
import {
  compileBoardGroundBoundaries,
  boardGroundContacts,
  boardGroundMotionBound,
  boardGroundSurfaceSummary,
  certifyBoardGroundInterval,
  fixedGroundMinimum,
} from '../src/mechanics/board-ground-boundaries';
import type { BoardBoundaryMotion, MixedBoundaryPose } from '../src/mechanics/mixed-board-boundaries';

const part = (id: string, position: Vec3 = [0, 0, 0]): Part => ({
  id,
  code: id,
  name: id,
  outline: rectangle(-0.1, -0.1, 0.2, 0.2),
  holes: [],
  thickness: 2,
  position,
  rotation: [0, 0, 0],
  stockId: 'stock',
  materialId: 'wood',
  moduleId: null,
  visible: true,
  locked: false,
  notes: 'Raw plane proof fixture, not production acceptance.',
});
const pose = (q: readonly number[], y = 0): MixedBoundaryPose => ({
  positionWorldMm: [0, y, 0],
  rotationWorld: [0, 0, 0, 1],
  coordinates: q,
});
const fixed = (p: Part) =>
  compileBoardGroundBoundaries([{ bodyId: p.id, part: p, motion: { kind: 'fixed' } }], ['rad']);

test('fixed real material ground extrema distinguish separation from an endpoint-hidden dip', () => {
  const angle = 0.1;
  const q: [number, number, number, number] = [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)];
  const separating = fixedGroundMinimum([1, -1, 0], -angle, q, 0);
  assert.ok(separating.minimumGapMm >= 0);
  assert.equal(separating.atFraction, 0);
  const translation = -(1 - Math.cos(angle) + Math.sin(angle));
  const dip = fixedGroundMinimum([1, -1, 0], translation, q, 0);
  assert.ok(dip.minimumGapMm < -0.001);
  assert.ok(dip.atFraction > 0 && dip.atFraction < 1);
  let sampled = Infinity;
  for (let i = 0; i <= 10000; i++) {
    const t = i / 10000;
    sampled = Math.min(sampled, translation * t + 1 - Math.cos(angle * t) + Math.sin(angle * t));
  }
  assert.ok(sampled >= dip.minimumGapMm - 1e-14);
  assert.ok(sampled - dip.minimumGapMm < 1e-10);
  assert.deepEqual(
    fixedGroundMinimum([1, -1, 0], translation, q.map((v) => -v) as typeof q, 0),
    dip,
    'quaternion sign is not a different trajectory',
  );
});

test('ground rows retain finite board thickness, real vertex IDs and full mixed-coordinate Jacobian', () => {
  const board = part('tilted', [4, 1, 0]);
  board.holes = [rectangle(-0.02, -0.02, 0.04, 0.04)];
  board.rotation = [0.2, 0.3, 0.4].map(THREE.MathUtils.radToDeg) as Vec3;
  const motion: BoardBoundaryMotion = {
    kind: 'chain',
    coordinateUnits: ['rad', 'mm', 'rad'],
    operations: [
      { kind: 'rotate-z', coordinate: 2, axisFrameMm: [4, 1, 0], direction: 1 },
      { kind: 'translate', coordinate: 1, axisFrameUnit: [0, 1, 0] },
      { kind: 'rotate-z', coordinate: 0, axisFrameMm: [0, 0, 0], direction: 1 },
    ],
  };
  const registry = compileBoardGroundBoundaries(
    [{ bodyId: 'moving', part: board, motion }],
    motion.coordinateUnits,
  );
  const state = pose([0.3, 1.2, -0.4]);
  state.rotationWorld = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, -0.1, 0.4)).toArray();
  const rows = boardGroundContacts(registry, state, 100, 0.6);
  assert.equal(rows.length, 16);
  assert.equal(registry.pointCount, 16);
  assert.equal(registry.physicalPassed, false);
  assert.ok(
    rows.every(
      (row) => row.normalJacobian.length === 9 && row.tangentJacobianPair!.every((t) => t.length === 9),
    ),
  );
  const row = rows[0];
  const point = localToWorld(board, [...board.outline[0], -board.thickness / 2]);
  const h = 1e-6;
  // Independent THREE operation composition, not the production point helper.
  const at = (s: MixedBoundaryPose) =>
    new THREE.Vector3(...point)
      .sub(new THREE.Vector3(4, 1, 0))
      .applyAxisAngle(new THREE.Vector3(0, 0, 1), s.coordinates[2])
      .add(new THREE.Vector3(4, 1, 0))
      .add(new THREE.Vector3(0, s.coordinates[1], 0))
      .applyAxisAngle(new THREE.Vector3(0, 0, 1), s.coordinates[0])
      .applyQuaternion(new THREE.Quaternion(...s.rotationWorld))
      .add(new THREE.Vector3(...s.positionWorldMm));
  for (let i = 0; i < 9; i++) {
    const displaced = (sign: number) => {
      const s = structuredClone(state);
      if (i < 3) {
        s.positionWorldMm[i] += sign * h;
      } else if (i < 6) {
        const axis = new THREE.Vector3();
        axis.setComponent(i - 3, 1);
        s.rotationWorld = new THREE.Quaternion()
          .setFromAxisAngle(axis, sign * h)
          .multiply(new THREE.Quaternion(...s.rotationWorld))
          .toArray();
      } else {
        s.coordinates = s.coordinates.map((v, k) => v + (k === i - 6 ? sign * h : 0));
      }
      return at(s);
    };
    const derivative = displaced(1)
      .sub(displaced(-1))
      .divideScalar(2 * h);
    assert.ok(Math.abs(row.normalJacobian[i] - derivative.y) < 1e-8);
    assert.ok(Math.abs(row.tangentJacobianPair![0][i] - derivative.x) < 1e-8);
    assert.ok(Math.abs(row.tangentJacobianPair![1][i] - derivative.z) < 1e-8);
  }
  const plate = part('thick');
  plate.rotation = [90, 0, 0];
  const thick = fixed(plate);
  const clear = pose([0], 1);
  const below = pose([0], 0.999);
  assert.equal(certifyBoardGroundInterval(thick, clear, clear, 0, { baseSweepAngleRad: 0 }).status, 'passed');
  assert.equal(certifyBoardGroundInterval(thick, clear, below, 0, { baseSweepAngleRad: 0 }).status, 'failed');
});

test('an independent complete turn cannot hide intermediate ground penetration behind clear repeated endpoints', () => {
  const motion: BoardBoundaryMotion = {
    kind: 'chain',
    coordinateUnits: ['rad', 'mm'],
    operations: [
      { kind: 'rotate-z', coordinate: 0, axisFrameMm: [0, 0, 0], direction: 1 },
      { kind: 'translate', coordinate: 1, axisFrameUnit: [0, 0, 1] },
    ],
  };
  const registry = compileBoardGroundBoundaries(
    [{ bodyId: 'orbiter', part: part('orbit', [4, 0, 0]), motion }],
    motion.coordinateUnits,
  );
  const start = pose([0, 0], 2);
  const end = pose([2 * Math.PI, 1], 2);
  for (const p of [start, end]) {
    assert.equal(certifyBoardGroundInterval(registry, p, p, 0, { baseSweepAngleRad: 0 }).status, 'passed');
  }
  const proof = certifyBoardGroundInterval(registry, start, end, 0, { baseSweepAngleRad: 0 });
  assert.equal(proof.status, 'failed');
  assert.equal(proof.code, 'ACTUAL_GROUND_OVERLAP');
  assert.equal(proof.partId, 'orbit');
  assert.ok(proof.atFraction! > 0 && proof.atFraction! < 1);
  assert.ok(proof.gapMm! < 0);
  const unresolved = certifyBoardGroundInterval(registry, start, end, 0, {
    baseSweepAngleRad: 0,
    maximumDepth: 0,
  });
  assert.equal(unresolved.status, 'incomplete');
  assert.equal(unresolved.code, 'GROUND_INTERVAL_UNPROVED');
  assert.equal(unresolved.physicalPassed, false);
  const elevated = pose([0, 0], 10);
  const highEnd = pose([2 * Math.PI, 1], 10);
  const safe = certifyBoardGroundInterval(registry, elevated, highEnd, 0, { baseSweepAngleRad: 0 });
  assert.equal(safe.status, 'passed');
  assert.ok(safe.subdivisions > 0);
  assert.equal(safe.certifiedPoints, registry.pointCount);
});

test('configuration bound covers real compound point travel without mixing radians and millimetres', () => {
  const motion: BoardBoundaryMotion = {
    kind: 'chain',
    coordinateUnits: ['rad', 'mm'],
    operations: [
      { kind: 'translate', coordinate: 1, axisFrameUnit: [0, 1, 0] },
      { kind: 'rotate-z', coordinate: 0, axisFrameMm: [0, 0, 0], direction: 1 },
    ],
  };
  const p = part('moving', [10, 3, 1]);
  const registry = compileBoardGroundBoundaries(
    [{ bodyId: 'body', part: p, motion }],
    motion.coordinateUnits,
  );
  const a = pose([0.2, 4], 5);
  const b = pose([0.4, 6], 6);
  const sweep = 0.1;
  b.rotationWorld = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), sweep).toArray();
  const bound = boardGroundMotionBound(registry, a, b, { baseSweepAngleRad: sweep });
  assert.equal(bound.checkedPoints, 8);
  assert.equal(bound.physicalPassed, false);
  for (const xy of p.outline) {
    for (const z of [-1, 1]) {
      const source = new THREE.Vector3(xy[0] + 10, xy[1] + 3, z + 1);
      const at = (t: number) =>
        source
          .clone()
          .add(new THREE.Vector3(0, 4 + 2 * t, 0))
          .applyAxisAngle(new THREE.Vector3(0, 0, 1), 0.2 + 0.2 * t)
          .applyAxisAngle(new THREE.Vector3(1, 0, 0), sweep * t)
          .add(new THREE.Vector3(0, 5 + t, 0));
      let length = 0;
      let prior = at(0);
      for (let i = 1; i <= 1000; i++) {
        const next = at(i / 1000);
        length += next.distanceTo(prior);
        prior = next;
      }
      assert.ok(length <= bound.maximumPointTravelMm);
    }
  }
});

test('ground proof requires actual registry, declared base sweep, finite dense input and complete noncancelled coverage', () => {
  const registry = fixed(part('frame'));
  const a = pose([0], 2);
  assert.equal(boardGroundSurfaceSummary(registry)[0].pointCount, 8);
  assert.throws(() => boardGroundContacts({ ...registry }, a, 0, 0.6), /live compiled/);
  assert.throws(
    () => boardGroundContacts(registry, { ...a, positionWorldMm: Array(3) as Vec3 }, 0, 0.6),
    /finite/,
  );
  assert.throws(
    () => certifyBoardGroundInterval(registry, a, a, 0, { baseSweepAngleRad: 2 * Math.PI }),
    /sub-pi/,
  );
  assert.throws(() => certifyBoardGroundInterval(registry, a, a, 0, { baseSweepAngleRad: 0.1 }), /sub-pi/);
  const cancelled = certifyBoardGroundInterval(registry, a, a, 0, {
    baseSweepAngleRad: 0,
    cancelled: () => true,
  });
  assert.equal(cancelled.status, 'incomplete');
  assert.equal(cancelled.certifiedPoints, 0);
  assert.equal(cancelled.code, 'GROUND_PROOF_CANCELLED');
  const limited = certifyBoardGroundInterval(registry, a, a, 0, {
    baseSweepAngleRad: 0,
    maximumPointIntervals: 1,
  });
  assert.equal(limited.status, 'incomplete');
  assert.equal(limited.certifiedPoints, 1);
  assert.equal(limited.code, 'GROUND_PROOF_BUDGET_EXHAUSTED');
  const moved = pose([0], 4);
  const clear = certifyBoardGroundInterval(registry, a, moved, 0, { baseSweepAngleRad: 0 });
  assert.equal(clear.status, 'passed');
  assert.equal(clear.certifiedPoints, registry.pointCount);
});
