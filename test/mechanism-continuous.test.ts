import test from 'node:test';
import assert from 'node:assert/strict';
import { rectangle } from '../src/core/geometry';
import { circularCutProfile } from '../src/mechanics/board-components';
import { inspectRotatingProfiles, type RotatingProfile2D } from '../src/mechanics/continuous-rotation';

const profile = (id: string, outline: [number, number][], angleDeltaRad = 0): RotatingProfile2D => ({
  id,
  outline,
  holes: [],
  center: [0, 0],
  initialAngleRad: 0,
  angleDeltaRad,
});

test('continuous rotation certifies the complete interval, preserving an actual bearing hole', () => {
  const shaft = profile('shaft', circularCutProfile(6), Math.PI * 2);
  const bearing = profile('bearing', rectangle(-12, -12, 24, 24));
  bearing.holes = [circularCutProfile(6.2)];
  const original = JSON.stringify([shaft, bearing]);
  const report = inspectRotatingProfiles(shaft, bearing, { requiredClearanceMm: 0.1 });
  assert.equal(report.status, 'passed', JSON.stringify(report));
  assert.ok(report.certifiedIntervals > 1);
  assert.ok(report.guaranteedClearanceMm! > 0.1);
  assert.equal(JSON.stringify([shaft, bearing]), original);
  bearing.holes = [];
  assert.equal(
    inspectRotatingProfiles(shaft, bearing).status,
    'failed',
    'a filled-in bearing is material overlap',
  );
});

test('a thin obstruction between clear endpoints is detected by displacement-bound subdivision', () => {
  const rotor = profile('arm', rectangle(0, -0.01, 10, 0.02), Math.PI / 2);
  const time = 0.43123;
  const angle = (time * Math.PI) / 2;
  const obstacle = profile('thin-stop', rectangle(-0.0025, -0.0025, 0.005, 0.005));
  obstacle.center = [6 * Math.cos(angle), 6 * Math.sin(angle)];
  const endpoints = [0, 1].map((u) =>
    inspectRotatingProfiles(
      { ...rotor, initialAngleRad: rotor.angleDeltaRad * u, angleDeltaRad: 0 },
      obstacle,
    ),
  );
  assert.ok(endpoints.every((result) => result.status === 'passed'));
  const report = inspectRotatingProfiles(rotor, obstacle);
  assert.equal(report.status, 'failed', JSON.stringify(report));
  assert.ok(report.witness!.parameter > 0 && report.witness!.parameter < 1);
  assert.ok(report.witness!.intersectionAreaMm2 > 0);
});

test('unresolved contact, cancellation and exhausted budgets never report a continuous pass', () => {
  const rotor = profile('rotor', circularCutProfile(6), Math.PI * 2);
  const bearing = profile('bearing', rectangle(-12, -12, 24, 24));
  bearing.holes = [circularCutProfile(6.2)];
  assert.equal(inspectRotatingProfiles(rotor, bearing, { maxIntervals: 1 }).status, 'incomplete');
  assert.equal(inspectRotatingProfiles(rotor, bearing, { cancelled: () => true }).status, 'cancelled');
  assert.equal(
    inspectRotatingProfiles(profile('a', rectangle(0, 0, 1, 1)), profile('b', rectangle(1, 0, 1, 1)), {
      maxDepth: 6,
    }).status,
    'incomplete',
  );
  assert.throws(() => inspectRotatingProfiles(rotor, { ...bearing, angleDeltaRad: NaN }));
});

test('a tiny fully contained solid is not green-lit by a positive boundary distance', () => {
  const tiny = profile('tiny', rectangle(0, 0, 0.000002, 0.000002));
  const container = profile('container', rectangle(-0.000002, -0.000002, 0.000008, 0.000008));
  const report = inspectRotatingProfiles(tiny, container);
  assert.equal(report.status, 'failed');
  assert.ok(report.witness!.intersectionAreaMm2 > 0);
});

test('huge initial angles cannot hide small advances before an intermediate obstruction', () => {
  const rotor = profile('arm', rectangle(0, -0.01, 10, 0.02), Math.PI / 2);
  rotor.initialAngleRad = 1e20;
  const phase = Math.atan2(Math.sin(rotor.initialAngleRad), Math.cos(rotor.initialAngleRad));
  const angle = phase + 0.43123 * rotor.angleDeltaRad;
  const obstacle = profile('thin-stop', rectangle(-0.0025, -0.0025, 0.005, 0.005));
  obstacle.center = [6 * Math.cos(angle), 6 * Math.sin(angle)];
  const report = inspectRotatingProfiles(rotor, obstacle);
  assert.equal(report.status, 'failed', JSON.stringify(report));
  assert.ok(report.witness!.parameter > 0 && report.witness!.parameter < 1);
});
