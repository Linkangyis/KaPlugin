import test from 'node:test';
import assert from 'node:assert/strict';
import {
  coordinateExpression as e,
  compileBoardCoordinatePath,
  sampleBoardCoordinatePath,
  boundBoardCoordinatePath,
} from '../src/mechanics/board-coordinate-path';
import { boardMotionPointAnalyticBounds } from '../src/mechanics/board-motion-bounds';
import { boardMotionPoint } from '../src/mechanics/board-motion-chain';

test('explicit trigonometric quotient path has independently differentiated jets and interval enclosures', () => {
  const t = e.parameter();
  const angle = e.add(e.constant(0.2), e.multiply(e.constant(0.7), t));
  const wave = e.divide(e.sin(angle), e.add(e.constant(2), e.cos(angle)));
  const path = compileBoardCoordinatePath(['mm'], [wave]);
  for (const [a, b] of [
    [0, 1],
    [0.1, 0.3],
    [0.4, 0.401],
    [0.8, 1],
  ]) {
    const bounds = boundBoardCoordinatePath(path, a, b);
    for (let i = 0; i <= 100; i++) {
      const at = a + ((b - a) * i) / 100;
      const x = 0.2 + 0.7 * at;
      const d = 2 + Math.cos(x);
      const expected = Math.sin(x) / d;
      const first = (0.7 * (2 * Math.cos(x) + 1)) / (d * d);
      const second = 0.49 * ((2 * Math.sin(x) * (Math.cos(x) - 1)) / (d * d * d));
      const sample = sampleBoardCoordinatePath(path, at);
      assert.ok(Math.abs(sample.coordinates[0] - expected) < 1e-14);
      assert.ok(Math.abs(sample.first[0] - first) < 1e-14);
      assert.ok(Math.abs(sample.second[0] - second) < 1e-14);
      assert.ok(
        sample.coordinates[0] >= bounds.coordinateBounds[0][0] &&
          sample.coordinates[0] <= bounds.coordinateBounds[0][1],
      );
      assert.ok(Math.abs(sample.first[0]) <= bounds.firstAbsolute[0]);
      assert.ok(Math.abs(sample.second[0]) <= bounds.secondAbsolute[0]);
    }
  }
  assert.equal(path.physicalPassed, false);
});
test('curved Z translation plus serial rotations retain acceleration/chord bounds across the whole path', () => {
  const t = e.parameter();
  const angle = e.multiply(e.constant(1.5 * Math.PI), t);
  const lift = e.multiply(e.constant(3), e.sin(e.multiply(e.constant(Math.PI), t)));
  const units = ['rad', 'mm'] as const;
  const path = compileBoardCoordinatePath(units, [angle, lift]);
  const operations = [
    { kind: 'translate' as const, coordinate: 1, axisFrameUnit: [0, 0, 1] as [number, number, number] },
    {
      kind: 'rotate-z' as const,
      coordinate: 0,
      axisFrameMm: [4, 2, 0] as [number, number, number],
      direction: 1 as const,
    },
  ];
  const point: [number, number, number] = [8, 2, 1];
  for (const [a, b] of [
    [0, 1],
    [0.2, 0.5],
    [0.2, 0.21],
  ]) {
    const bounds = boardMotionPointAnalyticBounds(units, operations, point, path, a, b);
    const p = (t: number) =>
      boardMotionPoint(units, operations, point, sampleBoardCoordinatePath(path, t).coordinates).pointFrameMm;
    const start = p(a);
    const end = p(b);
    for (let i = 0; i <= 100; i++) {
      const f = i / 100;
      const actual = p(a + (b - a) * f);
      const chord = start.map((v, k) => v + (end[k] - v) * f);
      assert.ok(Math.hypot(...actual.map((v, k) => v - chord[k])) <= bounds.chordDeviationMm);
    }
    assert.ok(bounds.secondMm > 0);
    assert.equal(bounds.physicalPassed, false);
  }
});
test('path expression snapshots cannot be mutated or fabricated; singular intervals and cycles are rejected', () => {
  const t = e.parameter();
  const constant = e.constant(2);
  const sum = e.add(constant, t);
  const path = compileBoardCoordinatePath(['mm'], [sum]);
  (constant as any).value = 100;
  assert.equal(sampleBoardCoordinatePath(path, 0.5).coordinates[0], 2.5);
  assert.throws(() => sampleBoardCoordinatePath({ ...path }, 0.5), /live compiled/);
  assert.throws(() => sampleBoardCoordinatePath(path, 1.01), /ordered/);
  assert.throws(
    () => compileBoardCoordinatePath(['mm'], [e.divide(e.constant(1), e.add(t, e.constant(-0.5)))]),
    /denominator/,
  );
  const cycle: any = { op: 'negate' };
  cycle.a = cycle;
  assert.throws(() => compileBoardCoordinatePath(['mm'], [cycle]), /Cyclic/);
  const outside = compileBoardCoordinatePath(['rad'], [e.multiply(e.constant(2 * Math.PI), t)]);
  const bound = boundBoardCoordinatePath(outside, 0, 1);
  assert.ok(bound.coordinateBounds[0][1] >= 2 * Math.PI);
});
