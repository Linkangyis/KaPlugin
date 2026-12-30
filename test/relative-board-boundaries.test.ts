import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { rectangle } from '../src/core/geometry';
import type { Part, Vec3 } from '../src/core/types';
import {
  compileMovingBoardBoundary,
  rebaseMovingBoardBoundaries,
  boardPointFrame,
  certifyMovingBoardInterval,
  type BoardBoundaryMotion,
} from '../src/mechanics/mixed-board-boundaries';

const part = (
  id: string,
  position: Vec3,
  outline = rectangle(-0.5, -0.5, 1, 1),
  holes: Part['holes'] = [],
  thickness = 2,
): Part => ({
  id,
  code: id,
  name: id,
  position,
  outline,
  holes,
  thickness,
  rotation: [0, 0, 0],
  stockId: 'board',
  materialId: 'wood',
  moduleId: null,
  visible: true,
  locked: false,
  notes: 'Raw geometric test; not physical acceptance.',
});
const chain = (
  operations: Extract<BoardBoundaryMotion, { kind: 'chain' }>['operations'],
  coordinateUnits: Extract<BoardBoundaryMotion, { kind: 'chain' }>['coordinateUnits'],
): BoardBoundaryMotion => ({ kind: 'chain', coordinateUnits, operations });

test('inverse ordered mixed motion preserves every real material point at nonzero absolute coordinates', () => {
  const units = ['rad', 'mm', 'rad'] as const;
  const reference = compileMovingBoardBoundary(
    'reference',
    part('a', [3, 1, 0]),
    chain(
      [
        { kind: 'translate', coordinate: 1, axisFrameUnit: [1, 0, 0] },
        { kind: 'rotate-z', coordinate: 0, axisFrameMm: [3, -2, 1], direction: -1 },
      ],
      units,
    ),
  );
  const other = compileMovingBoardBoundary(
    'other',
    part('b', [8, 2, 0], rectangle(-2, -2, 4, 4), [rectangle(-1, -1, 2, 2)]),
    chain(
      [
        { kind: 'rotate-z', coordinate: 2, axisFrameMm: [8, 2, 0], direction: 1 },
        { kind: 'translate', coordinate: 1, axisFrameUnit: [0, 1, 0] },
      ],
      units,
    ),
  );
  const original = [reference, other];
  const rebased = rebaseMovingBoardBoundaries(original, 'reference', units);
  assert.equal(rebased[0].motion.kind, 'fixed');
  original.forEach((boundary, i) => {
    assert.equal(rebased[i].part, boundary.part);
    assert.equal(rebased[i].cells, boundary.cells);
    assert.equal(rebased[i].outerEnvelope, boundary.outerEnvelope);
  });
  for (const q of [
    [0.7, 3.1, -0.4],
    [-1.2, -4, 2],
    [2 * Math.PI + 0.2, 5, -6],
  ]) {
    for (let i = 0; i < original.length; i++) {
      for (const cell of original[i].cells) {
        for (const point of cell.vertices) {
          const world = boardPointFrame(original[i].motion, point, q);
          // Independently undo R_about_pivot(-q0) then T_x(q1), in reverse order.
          const expected = new THREE.Vector3(...world)
            .sub(new THREE.Vector3(3, -2, 1))
            .applyAxisAngle(new THREE.Vector3(0, 0, 1), q[0])
            .add(new THREE.Vector3(3, -2, 1))
            .sub(new THREE.Vector3(q[1], 0, 0));
          assert.ok(
            expected.distanceTo(new THREE.Vector3(...boardPointFrame(rebased[i].motion, point, q))) < 1e-11,
          );
        }
      }
    }
  }
});

test('a shared carrier rotation cancels exactly without uniting bodies or changing material', () => {
  const motion: BoardBoundaryMotion = {
    kind: 'rotation',
    coordinateIndex: 0,
    unit: 'rad',
    axisFrameMm: [0, 0, 0],
  };
  const a = compileMovingBoardBoundary('a', part('a', [0, 0, 0], rectangle(-1, -1, 2, 2)), motion);
  const b = compileMovingBoardBoundary('b', part('b', [0, 2, 0], rectangle(-1, -1, 2, 2)), motion);
  const automatic = certifyMovingBoardInterval([a, b], [0.2], [0.5], { maximumDepth: 0 });
  assert.equal(automatic.status, 'passed');
  assert.ok(automatic.relativeFrameCellProofs > 0);
  const transformed = rebaseMovingBoardBoundaries([a, b], 'a', ['rad']);
  assert.deepEqual(
    transformed.map((item) => item.bodyId),
    ['a', 'b'],
  );
  assert.ok(transformed.every((item) => item.motion.kind === 'fixed'));
  const proof = certifyMovingBoardInterval(transformed, [0.2], [0.2 + 2 * Math.PI], { maximumDepth: 0 });
  assert.equal(proof.status, 'passed');
  assert.equal(proof.checkedBoardPairs, 1);
  assert.equal(proof.physicalPassed, false);
  const overlap = compileMovingBoardBoundary('b', part('b', [0, 1.9, 0], rectangle(-1, -1, 2, 2)), motion);
  assert.equal(
    certifyMovingBoardInterval(rebaseMovingBoardBoundaries([a, overlap], 'a', ['rad']), [0.2], [0.5]).status,
    'failed',
  );
});

test('relative proof keeps independent intermediate collisions and actual Z crossings', () => {
  const units = ['rad', 'rad', 'mm'] as const;
  const carrier = {
    kind: 'rotate-z' as const,
    coordinate: 0,
    axisFrameMm: [0, 0, 0] as Vec3,
    direction: 1 as const,
  };
  const orbit = {
    kind: 'rotate-z' as const,
    coordinate: 1,
    axisFrameMm: [5, 0, 0] as Vec3,
    direction: 1 as const,
  };
  const a = compileMovingBoardBoundary('carrier', part('a', [4, 0, 0]), chain([carrier], units));
  const b = compileMovingBoardBoundary('planet', part('b', [6, 0, 0]), chain([orbit, carrier], units));
  const relative = rebaseMovingBoardBoundaries([a, b], 'carrier', units);
  const from = [0.4, 0, 0];
  const to = [0.4 + 2 * Math.PI, 2 * Math.PI, 0];
  assert.equal(certifyMovingBoardInterval(relative, from, from).status, 'passed');
  assert.equal(certifyMovingBoardInterval(relative, to, to).status, 'passed');
  const crossing = certifyMovingBoardInterval(relative, from, to);
  assert.equal(crossing.status, 'failed');
  assert.equal(crossing.code, 'ACTUAL_MATERIAL_OVERLAP');
  assert.ok(crossing.atFraction! > 0 && crossing.atFraction! < 1);
  const z = compileMovingBoardBoundary(
    'z',
    part('z', [4, 0, 0]),
    chain([{ kind: 'translate', coordinate: 2, axisFrameUnit: [0, 0, 1] }, carrier], units),
  );
  const zRelative = rebaseMovingBoardBoundaries([a, z], 'carrier', units);
  assert.equal(certifyMovingBoardInterval(zRelative, [0.2, 0, -4], [0.2, 0, -4]).status, 'passed');
  assert.equal(certifyMovingBoardInterval(zRelative, [0.2, 0, 4], [0.2, 0, 4]).status, 'passed');
  assert.equal(certifyMovingBoardInterval(zRelative, [0.2, 0, -4], [0.5, 0, 4]).status, 'failed');
});

test('only exact adjacent inverse descriptors cancel; holes, inconsistent units and provenance are not discarded', () => {
  const units = ['rad', 'mm'] as const;
  const rotation = {
    kind: 'rotate-z' as const,
    coordinate: 0,
    axisFrameMm: [0, 0, 0] as Vec3,
    direction: 1 as const,
  };
  const reference = compileMovingBoardBoundary(
    'a',
    part('a', [0, 0, 0], rectangle(-5, -5, 10, 10), [rectangle(-3, -3, 6, 6)]),
    chain([rotation], units),
  );
  const inside = compileMovingBoardBoundary('b', part('b', [0, 0, 0]), chain([rotation], units));
  const relative = rebaseMovingBoardBoundaries([reference, inside], 'a', units);
  assert.equal(certifyMovingBoardInterval(relative, [1, 0], [2, 0]).status, 'passed');
  const close = compileMovingBoardBoundary(
    'near',
    part('near', [10, 0, 0]),
    chain([{ ...rotation, axisFrameMm: [1e-12, 0, 0] }], units),
  );
  const notCancelled = rebaseMovingBoardBoundaries([reference, close], 'a', units)[1].motion;
  assert.equal(notCancelled.kind, 'chain');
  if (notCancelled.kind === 'chain') {
    assert.equal(notCancelled.operations.length, 2);
  }
  const separated = compileMovingBoardBoundary(
    'far',
    part('far', [10, 0, 0]),
    chain([rotation, { kind: 'translate', coordinate: 1, axisFrameUnit: [1, 0, 0] }], units),
  );
  const noncommuting = rebaseMovingBoardBoundaries([reference, separated], 'a', units)[1].motion;
  assert.equal(noncommuting.kind, 'chain');
  if (noncommuting.kind === 'chain') {
    assert.equal(noncommuting.operations.length, 3);
  }
  assert.throws(
    () => rebaseMovingBoardBoundaries([reference, inside], 'absent', units),
    /actual supplied body/,
  );
  assert.throws(
    () => rebaseMovingBoardBoundaries([{ ...reference }, inside], 'a', units),
    /immutable compiled/,
  );
  assert.throws(() => rebaseMovingBoardBoundaries([reference, reference], 'a', units), /exactly once/);
  assert.throws(() => rebaseMovingBoardBoundaries([reference, inside], 'a', ['mm', 'rad']), /units disagree/);
});
