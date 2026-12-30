import test from 'node:test';
import assert from 'node:assert/strict';
import { rectangle } from '../src/core/geometry';
import type { Part, Vec3 } from '../src/core/types';
import {
  coordinateExpression as e,
  compileBoardCoordinatePath,
} from '../src/mechanics/board-coordinate-path';
import {
  compileMovingBoardBoundary,
  certifyMovingBoardAnalyticPath,
  certifyMovingBoardInterval,
} from '../src/mechanics/mixed-board-boundaries';
import {
  compileBoardGroundBoundaries,
  certifyBoardGroundAnalyticPath,
} from '../src/mechanics/board-ground-boundaries';
const part = (
  id: string,
  position: Vec3 = [0, 0, 0],
  holes: Part['holes'] = [],
  outline = rectangle(-0.5, -0.5, 1, 1),
): Part => ({
  id,
  name: id,
  code: id,
  outline,
  holes,
  position,
  rotation: [0, 0, 0],
  thickness: 1,
  stockId: 'board',
  materialId: 'wood',
  moduleId: null,
  visible: true,
  locked: false,
  notes: '',
});
const wave = (height: number) =>
  e.multiply(e.constant(height), e.sin(e.multiply(e.constant(Math.PI), e.parameter())));

test('the actual analytic mid-path hits a thin obstacle even when both endpoints match', () => {
  const moving = compileMovingBoardBoundary('a', part('a'), {
    kind: 'translation',
    unit: 'mm',
    coordinateIndex: 0,
    axisFrameUnit: [0, 1, 0],
  });
  const obstacle = compileMovingBoardBoundary('b', part('b', [0, 3, 0]), { kind: 'fixed' });
  const path = compileBoardCoordinatePath(['mm'], [wave(3)]);
  assert.equal(certifyMovingBoardInterval([moving, obstacle], [0], [0]).status, 'passed');
  const report = certifyMovingBoardAnalyticPath([moving, obstacle], path);
  assert.equal(report.status, 'failed');
  assert.equal(report.code, 'ACTUAL_MATERIAL_OVERLAP');
  assert.ok(report.atFraction! > 0 && report.atFraction! < 1);
  assert.equal(report.physicalPassed, false);
});
test('non-affine thickness-axis translation cannot be treated as constant Z', () => {
  const moving = compileMovingBoardBoundary('a', part('a'), {
    kind: 'translation',
    unit: 'mm',
    coordinateIndex: 0,
    axisFrameUnit: [0, 0, 1],
  });
  const obstacle = compileMovingBoardBoundary('b', part('b', [0, 0, 3]), { kind: 'fixed' });
  const path = compileBoardCoordinatePath(['mm'], [wave(3)]);
  const report = certifyMovingBoardAnalyticPath([moving, obstacle], path);
  assert.equal(report.status, 'failed');
  assert.equal(report.code, 'ACTUAL_MATERIAL_OVERLAP');
  assert.ok(report.atFraction! > 0 && report.atFraction! < 1);
});
test('true holes stay empty for curved travel; filled holes, forged paths and incomplete proofs cannot pass', () => {
  const moving = compileMovingBoardBoundary('a', part('a'), {
    kind: 'translation',
    unit: 'mm',
    coordinateIndex: 0,
    axisFrameUnit: [1, 0, 0],
  });
  const wall = compileMovingBoardBoundary(
    'b',
    part('b', [0, 0, 0], [rectangle(-2, -2, 4, 4)], rectangle(-4, -4, 8, 8)),
    { kind: 'fixed' },
  );
  const path = compileBoardCoordinatePath(['mm'], [wave(1)]);
  const clear = certifyMovingBoardAnalyticPath([moving, wall], path);
  assert.equal(clear.status, 'passed', JSON.stringify(clear));
  assert.equal(clear.checkedBoardPairs, 1);
  assert.equal(clear.physicalPassed, false);
  const filled = compileMovingBoardBoundary('b', { ...wall.part, holes: [] }, { kind: 'fixed' });
  assert.equal(certifyMovingBoardAnalyticPath([moving, filled], path).status, 'failed');
  assert.equal(
    certifyMovingBoardAnalyticPath([moving, wall], path, { maximumCellIntervals: 1 }).status,
    'incomplete',
  );
  assert.equal(
    certifyMovingBoardAnalyticPath([moving, wall], path, { cancelled: () => true }).status,
    'incomplete',
  );
  assert.throws(() => certifyMovingBoardAnalyticPath([moving, wall], { ...path }), /live compiled/);
  assert.throws(
    () => certifyMovingBoardAnalyticPath([moving, wall], compileBoardCoordinatePath(['rad'], [wave(1)])),
    /incompatible/,
  );
});

test('ground checks every actual point of a curved path, including an intermediate fall with safe matching endpoints', () => {
  const registry = compileBoardGroundBoundaries(
    [
      {
        bodyId: 'a',
        part: part('a', [0, 1, 0]),
        motion: { kind: 'translation', unit: 'mm', coordinateIndex: 0, axisFrameUnit: [0, 1, 0] },
      },
    ],
    ['mm'],
  );
  const base = {
    positionWorldMm: [0, 0, 0] as Vec3,
    rotationWorld: [0, 0, 0, 1] as [number, number, number, number],
  };
  const fallen = certifyBoardGroundAnalyticPath(
    registry,
    base,
    base,
    compileBoardCoordinatePath(['mm'], [wave(-2)]),
    0,
    { baseSweepAngleRad: 0 },
  );
  assert.equal(fallen.status, 'failed');
  assert.equal(fallen.code, 'ACTUAL_GROUND_OVERLAP');
  assert.ok(fallen.atFraction! > 0 && fallen.atFraction! < 1);
  const clear = certifyBoardGroundAnalyticPath(
    registry,
    base,
    base,
    compileBoardCoordinatePath(['mm'], [wave(0.1)]),
    0,
    { baseSweepAngleRad: 0 },
  );
  assert.equal(clear.status, 'passed');
  assert.equal(clear.certifiedPoints, registry.pointCount);
  assert.equal(clear.physicalPassed, false);
  const cancelled = certifyBoardGroundAnalyticPath(
    registry,
    base,
    base,
    compileBoardCoordinatePath(['mm'], [wave(0.1)]),
    0,
    { baseSweepAngleRad: 0, cancelled: () => true },
  );
  assert.equal(cancelled.status, 'incomplete');
});

test('a curved guide cannot bend its stationary normal axis and needs no interval subdivision against that face', () => {
  const moving = compileMovingBoardBoundary('slider', part('slider'), {
    kind: 'translation',
    unit: 'mm',
    coordinateIndex: 0,
    axisFrameUnit: [0, 1, 0],
  });
  const wall = compileMovingBoardBoundary('wall', part('wall', [1, 0, 0], [], rectangle(-0.5, -10, 1, 20)), {
    kind: 'fixed',
  });
  const path = compileBoardCoordinatePath(['mm'], [wave(3)]);
  const result = certifyMovingBoardAnalyticPath([moving, wall], path, { maximumDepth: 0 });
  assert.equal(result.status, 'passed', JSON.stringify(result));
  assert.equal(result.subdivisions, 0);
  assert.equal(result.checkedBoardPairs, 1);
  const overlap = compileMovingBoardBoundary(
    'wall',
    { ...wall.part, position: [0.999, 0, 0] },
    { kind: 'fixed' },
  );
  assert.equal(certifyMovingBoardAnalyticPath([moving, overlap], path, { maximumDepth: 0 }).status, 'failed');
});
