import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import * as THREE from 'three';
import type { Vec3 } from '../src/core/types';
import { localToWorld } from '../src/core/geometry';
import {
  boardMotionPoint,
  type BoardCoordinateUnit,
  type BoardMotionOperation,
} from '../src/mechanics/board-motion-chain';
import { boardMotionPointBounds, boardMotionBodyPointBounds } from '../src/mechanics/board-motion-bounds';
import { getG2DesignPrototype } from '../src/io/g2-demo';
import { prepareCamPhysicalMechanism } from '../src/mechanics/g2-cam-physical-preparation';
import { preparePlanetaryPhysicalMechanism } from '../src/mechanics/g2-planetary-physical-preparation';

const rot = (
  coordinate: number,
  axisFrameMm: Vec3 = [0, 0, 0],
  direction: 1 | -1 = 1,
): BoardMotionOperation => ({ kind: 'rotate-z', coordinate, axisFrameMm, direction });
const slide = (coordinate: number, axisFrameUnit: Vec3 = [0, 1, 0]): BoardMotionOperation => ({
  kind: 'translate',
  coordinate,
  axisFrameUnit,
});
const close = (a: number, b: number, tolerance = 1e-10) =>
  assert.ok(Math.abs(a - b) <= tolerance, `${a} differs from ${b}`);
/** Independent direct rigid transforms, with no motion-chain J/H or bounds. */
function point(
  operations: readonly BoardMotionOperation[],
  p: Vec3,
  from: readonly number[],
  to: readonly number[],
  t: number,
) {
  const q = from.map((value, i) => value + (to[i] - value) * t);
  const value = new THREE.Vector3(...p);
  for (const operation of operations) {
    if (operation.kind === 'translate') {
      value.addScaledVector(new THREE.Vector3(...operation.axisFrameUnit), q[operation.coordinate]);
    } else {
      const axis = new THREE.Vector3(...operation.axisFrameMm);
      value
        .sub(axis)
        .applyAxisAngle(new THREE.Vector3(0, 0, 1), q[operation.coordinate] * operation.direction)
        .add(axis);
    }
  }
  return value;
}
function verify(
  units: readonly BoardCoordinateUnit[],
  operations: readonly BoardMotionOperation[],
  p: Vec3,
  from: readonly number[],
  to: readonly number[],
) {
  const bound = boardMotionPointBounds(units, operations, p, from, to);
  const delta = from.map((value, i) => to[i] - value);
  const a = point(operations, p, from, to, 0);
  const b = point(operations, p, from, to, 1);
  let maxChord = 0;
  let maxFirstRatio = 0;
  let maxSecondRatio = 0;
  for (const t of [0, 0.125, 0.25, 0.5, 0.75, 0.875, 1]) {
    const q = from.map((value, i) => value + delta[i] * t);
    const actual = boardMotionPoint(units, operations, p, q);
    const v = new THREE.Vector3();
    const acceleration = new THREE.Vector3();
    for (let i = 0; i < units.length; i++) {
      v.addScaledVector(new THREE.Vector3(...actual.jacobianFrameMmPerCoordinate[i]), delta[i]);
      for (let j = 0; j < units.length; j++) {
        acceleration.addScaledVector(
          new THREE.Vector3(...actual.hessianFrameMmPerCoordinates2[i][j]),
          delta[i] * delta[j],
        );
      }
    }
    const real = point(operations, p, from, to, t);
    const chord = real.distanceTo(a.clone().lerp(b, t));
    assert.ok(real.distanceTo(new THREE.Vector3(...actual.pointFrameMm)) < 1e-10);
    assert.ok(real.length() <= bound.normMm + 1e-10);
    assert.ok(v.length() <= bound.firstMm + 1e-10);
    assert.ok(acceleration.length() <= bound.secondMm + 1e-9);
    assert.ok(chord <= bound.chordDeviationMm + 1e-10);
    maxChord = Math.max(maxChord, chord);
    if (bound.firstMm) {
      maxFirstRatio = Math.max(maxFirstRatio, v.length() / bound.firstMm);
    }
    if (bound.secondMm) {
      maxSecondRatio = Math.max(maxSecondRatio, acceleration.length() / bound.secondMm);
    }
  }
  const t = 0.37;
  const h = 1e-4;
  const plus = point(operations, p, from, to, t + h);
  const minus = point(operations, p, from, to, t - h);
  const mid = point(operations, p, from, to, t);
  const first = plus
    .clone()
    .sub(minus)
    .multiplyScalar(1 / (2 * h));
  const second = plus
    .add(minus)
    .addScaledVector(mid, -2)
    .multiplyScalar(1 / (h * h));
  assert.ok(first.length() <= bound.firstMm + 3e-6);
  assert.ok(second.length() <= bound.secondMm + 3e-5);
  return { bound, maxChord, maxFirstRatio, maxSecondRatio };
}

test('analytic bounds preserve exact stationary derivatives and include linear translation in actual coordinate units', () => {
  const frozen = boardMotionPointBounds(['rad'], [], [3, 4, 12], [0], [100]);
  assert.ok(frozen.normMm >= 13);
  close(frozen.normMm, 13);
  assert.equal(frozen.firstMm, 0);
  assert.equal(frozen.secondMm, 0);
  assert.equal(frozen.chordDeviationMm, 0);
  assert.equal(frozen.physicalPassed, false);
  const translation = verify(['mm'], [slide(0, [0, 0, 1])], [3, 4, 2], [-3], [7]).bound;
  close(translation.firstMm, 10);
  assert.ok(translation.firstMm >= 10);
  assert.equal(translation.secondMm, 0);
  assert.equal(translation.chordDeviationMm, 0);
  const stationary = verify(
    ['rad', 'mm'],
    [slide(1), rot(0, [2, 3, 99]), rot(0, [-1, -2, -88], -1)],
    [5, 6, 2],
    [0.7, 4],
    [0.7, 4],
  ).bound;
  assert.equal(stationary.firstMm, 0);
  assert.equal(stationary.secondMm, 0);
});

test('whole-turn endpoint alias and repeated-coordinate cross acceleration cannot disappear from the bound', () => {
  const cam = verify(
    ['rad', 'mm', 'rad'],
    [rot(2, [1, 2, 3]), slide(1)],
    [7, 2, 3],
    [0, 0, -Math.PI],
    [0, 10, Math.PI],
  );
  assert.ok(cam.maxChord > 11.99, 'equal roller endpoint angles still have a 12mm mid-path bow');
  assert.ok(cam.bound.secondMm >= 6 * (2 * Math.PI) ** 2);
  const planetary = verify(
    ['rad', 'rad'],
    [rot(0, [10, 0, 0]), rot(1)],
    [12, 0, 0],
    [0, 0],
    [2 * Math.PI, 2 * Math.PI],
  );
  assert.ok(
    point([rot(0, [10, 0, 0]), rot(1)], [12, 0, 0], [0, 0], [2 * Math.PI, 2 * Math.PI], 0).distanceTo(
      point([rot(0, [10, 0, 0]), rot(1)], [12, 0, 0], [0, 0], [2 * Math.PI, 2 * Math.PI], 1),
    ) < 1e-10,
  );
  assert.ok(planetary.maxChord > 19.99);
  const repeated = verify(['rad'], [rot(0), rot(0)], [3, 0, 0], [0], [1]);
  assert.ok(repeated.bound.secondMm >= 12);
  close(repeated.bound.secondMm, 12);
  const translatingLever = verify(
    ['mm', 'rad'],
    [slide(0, [1, 0, 0]), rot(1)],
    [0, 0, 0],
    [0, 0],
    [10, Math.PI],
  );
  assert.ok(translatingLever.bound.secondMm >= 20 * Math.PI + 10 * Math.PI ** 2);
});

test('invalid units/indices/axes and overflow reject explicitly, without collapsing tiny nonzero motion into zero', () => {
  const invalid = (units: any, ops: any, p: any, from: any, to: any) =>
    assert.throws(
      () => boardMotionPointBounds(units, ops, p, from, to),
      (error) => error instanceof Error && (error as any).code.startsWith('BOARD_MOTION_BOUNDS_'),
    );
  invalid([], [], [0, 0, 0], [], []);
  invalid(['degree'], [], [0, 0, 0], [0], [1]);
  invalid(['mm'], [rot(0)], [1, 0, 0], [0], [1]);
  invalid(['rad'], [slide(0)], [1, 0, 0], [0], [1]);
  invalid(['rad'], [rot(1)], [1, 0, 0], [0], [1]);
  invalid(['rad'], [{ ...rot(0), direction: 2 }], [1, 0, 0], [0], [1]);
  invalid(['mm'], [slide(0, [0, 2, 0])], [0, 0, 0], [0], [1]);
  invalid(['rad'], [rot(0)], [0, 0, 0], [0, 1], [1]);
  invalid(['rad'], [rot(0)], [NaN, 0, 0], [0], [1]);
  invalid(['rad'], [rot(0)], [1, 0, 0], [0], [Infinity]);
  invalid(new Array(1), [], [0, 0, 0], [0], [1]);
  invalid(['rad'], [], [0, 0, 0], new Array(1), [1]);
  invalid(['rad'], [], new Array(3), [0], [1]);
  assert.throws(() => boardMotionPointBounds(['rad'], [rot(0)], [1, 0, 0], [-1e308], [1e308]), {
    code: 'BOARD_MOTION_BOUNDS_UNREPRESENTABLE',
  });
  assert.throws(() => boardMotionPointBounds(['rad'], [rot(0, [-1e308, 0, 0])], [1e308, 0, 0], [0], [1]), {
    code: 'BOARD_MOTION_BOUNDS_UNREPRESENTABLE',
  });
  const huge = boardMotionPointBounds(['rad'], [], [1e200, 1e200, 0], [0], [0]);
  assert.ok(Number.isFinite(huge.normMm) && huge.normMm >= Math.SQRT2 * 1e200);
  const tiny = boardMotionPointBounds(['rad'], [rot(0)], [Number.MIN_VALUE, 0, 0], [0], [Number.MIN_VALUE]);
  assert.ok(tiny.firstMm > 0 && tiny.secondMm > 0 && tiny.chordDeviationMm > 0);
});

for (const kind of ['cam', 'planetary'] as const) {
  test(
    `original ${kind === 'cam' ? 38 : 71}-board ${kind} material points obey analytic whole-path bounds without source changes`,
    {},
    async () => {
      const evidence = [];
      {
        const project = await getG2DesignPrototype(kind);
        const before = JSON.stringify(project);
        const id = project.mechanics!.mechanisms[0].id;
        const prepared =
          kind === 'cam'
            ? await prepareCamPhysicalMechanism(project, id, { driveReaction: 'frame' })
            : await preparePlanetaryPhysicalMechanism(project, id, { driveReaction: 'frame' });
        assert.equal(prepared.status, 'ready', prepared.code + ': ' + prepared.reason);
        assert.equal(prepared.physicalPassed, false);
        assert.equal(project.parts.length, kind === 'cam' ? 38 : 71);
        const from = kind === 'cam' ? [-0.5, 1.5, -1.1] : [0.1, -0.4, -1.2, 2, -0.3];
        const to = kind === 'cam' ? [2.1, 8.5, 3.3] : [0.9, 0.7, 2.4, -0.5, 1.1];
        let points = 0;
        let maxFirstRatio = 0;
        let maxSecondRatio = 0;
        let maxObservedChord = 0;
        const partIds = new Set<string>();
        for (const body of prepared.rigidBodies) {
          for (const part of body.parts) {
            partIds.add(part.id);
            const rings = [part.outline, ...part.holes];
            const sourceBefore = JSON.stringify(body.motion);
            for (const ring of rings) {
              for (const xy of [ring[0], ring[Math.floor(ring.length / 2)]]) {
                for (const z of [-part.thickness / 2, part.thickness / 2]) {
                  const p = localToWorld(part, [...xy, z]);
                  const result = verify(body.motion.coordinateUnits, body.motion.operations, p, from, to);
                  assert.deepEqual(boardMotionBodyPointBounds(body.motion, p, from, to), result.bound);
                  points++;
                  maxFirstRatio = Math.max(maxFirstRatio, result.maxFirstRatio);
                  maxSecondRatio = Math.max(maxSecondRatio, result.maxSecondRatio);
                  maxObservedChord = Math.max(maxObservedChord, result.maxChord);
                }
              }
            }
            assert.equal(JSON.stringify(body.motion), sourceBefore);
          }
        }
        assert.deepEqual([...partIds].sort(), project.parts.map((part) => part.id).sort());
        assert.equal(JSON.stringify(project), before);
        evidence.push({
          kind,
          sourceDigest: prepared.sourceDigest,
          parts: partIds.size,
          points,
          coordinateUnits: prepared.rigidBodies[0].motion.coordinateUnits,
          maxFirstRatio,
          maxSecondRatio,
          maxObservedChord,
          sourceUnchanged: true,
          physicalPassed: false,
          scope:
            'Analytic operation-chain bounds; sampled derivatives and chord errors are independent validation, not the interval proof.',
        });
      }
      await mkdir('tmp/board-motion-bounds', { recursive: true });
      await writeFile(
        `tmp/board-motion-bounds/actual-${kind}-source-evidence.json`,
        JSON.stringify(evidence, null, 2),
      );
    },
  );
}
