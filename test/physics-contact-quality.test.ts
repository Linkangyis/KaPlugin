import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../src/core/defaults';
import { partQuaternion, rectangle } from '../src/core/geometry';
import type { Part, Project, Vec3 } from '../src/core/types';
import {
  inspectSolidIntersections,
  inspectSolidPair,
  SOLID_TOLERANCE_MM,
} from '../src/manufacturing/solid-inspection';
import { checkFinalPhysicsContacts, FINAL_CONTACT_TOLERANCE_MM } from '../src/physics/contact-quality';
import { makePhysicsInput, type PartMovement } from '../src/physics/types';

function sheet(project: Project, id: string, position: Vec3, rotation: Vec3 = [-90, 0, 0]): Part {
  return {
    id,
    code: id,
    name: id,
    position,
    rotation,
    outline: rectangle(-10, -10, 20, 20),
    holes: [],
    thickness: 2,
    moduleId: null,
    materialId: project.materials[0].id,
    visible: true,
    locked: false,
    notes: '',
  };
}
function movements(project: Project): PartMovement[] {
  return project.parts.map((part) => ({
    partId: part.id,
    code: part.code,
    name: part.name,
    moduleId: null,
    moduleName: '未分组',
    rigidBodyId: part.id,
    motionKind: 'individual',
    maxDisplacementMm: 0,
    maxDropMm: 0,
    maxRotationDeg: 0,
    finalDisplacementMm: 0,
    finalPosition: [...part.position],
    finalRotationQuaternion: partQuaternion(part).toArray(),
    firstFailureTimeSec: null,
    failed: false,
    reasons: [],
  }));
}

test('final exact-solid review rejects one millimetre of material penetration even if movement flags say passed', () => {
  const p = createProject('末态穿模');
  p.parts = [sheet(p, 'A', [0, 1, 0]), sheet(p, 'B', [0, 2, 0])];
  const before = JSON.stringify(p);
  const r = checkFinalPhysicsContacts(makePhysicsInput(p), movements(p));
  assert.equal(r.status, 'error');
  assert.equal(r.intersectionPairCount, 1);
  assert.equal(r.groundPenetrationCount, 0);
  assert.ok(Math.abs(r.maxPenetrationMm - 1) < 1e-8);
  assert.deepEqual(new Set(r.affectedPartIds), new Set(['A', 'B']));
  assert.equal(r.diagnostics[0].code, 'PHYSICS_FINAL_INTERSECTION');
  assert.equal(JSON.stringify(p), before);
  assert.equal('outline' in r.pairs[0], false);
});

test('final exact-solid review rejects ground penetration at the returned pose', () => {
  const p = createProject('末态穿地');
  p.parts = [sheet(p, 'A', [0, 10, 0])];
  const m = movements(p);
  m[0].finalPosition = [0, 0, 0];
  const r = checkFinalPhysicsContacts(makePhysicsInput(p), m);
  assert.equal(r.status, 'error');
  assert.equal(r.intersectionPairCount, 0);
  assert.equal(r.groundPenetrationCount, 1);
  assert.ok(Math.abs(r.maxGroundPenetrationMm - 1) < 1e-8);
  assert.deepEqual(r.affectedPartIds, ['A']);
  assert.ok(r.diagnostics.some((d) => d.code === 'PHYSICS_FINAL_GROUND_INTERSECTION'));
});

test('solver residual tolerance does not loosen static production or pair inspection tolerance', () => {
  const p = createProject('区分数值和生产');
  p.parts = [sheet(p, 'A', [0, 1, 0]), sheet(p, 'B', [0, 2.99, 0])];
  const r = checkFinalPhysicsContacts(makePhysicsInput(p), movements(p));
  assert.equal(r.status, 'passed');
  assert.equal(r.toleranceMm, FINAL_CONTACT_TOLERANCE_MM);
  assert.equal(r.toleranceMm, 0.02);
  const staticBefore = inspectSolidIntersections(p);
  assert.equal(staticBefore.status, 'failed');
  assert.equal(staticBefore.toleranceMm, SOLID_TOLERANCE_MM);
  assert.equal(SOLID_TOLERANCE_MM, 0.001);
  assert.equal(inspectSolidPair(...(p.parts as [Part, Part])).intersects, true);
  assert.equal(inspectSolidIntersections(p, undefined, { toleranceMm: 0.02 }).status, 'passed');
  assert.equal(
    inspectSolidIntersections(p).status,
    'failed',
    'per-call numerical tolerance must not change later static inspections',
  );
  p.parts[0].position[1] = 0.99;
  p.parts.splice(1);
  assert.equal(
    checkFinalPhysicsContacts(makePhysicsInput(p), movements(p)).status,
    'passed',
    'sub 0.02 mm ground residual is tolerated',
  );
});

test('quality review uses final rotation and preserves actual open holes', () => {
  const p = createProject('旋转末态');
  p.parts = [sheet(p, 'A', [0, 5, 0], [0, 0, 0])];
  const m = movements(p);
  m[0].finalRotationQuaternion = partQuaternion({ rotation: [-90, 0, 0] }).toArray();
  assert.equal(
    checkFinalPhysicsContacts(makePhysicsInput(p), m).status,
    'passed',
    'the old upright orientation would penetrate ground',
  );
  const frame = sheet(p, 'frame', [0, 25, 0], [0, 0, 0]);
  frame.holes = [rectangle(-5, -5, 10, 10)];
  const inside = sheet(p, 'inside', [0, 25, 0], [0, 0, 0]);
  inside.outline = rectangle(-3, -3, 6, 6);
  p.parts = [frame, inside];
  assert.equal(checkFinalPhysicsContacts(makePhysicsInput(p), movements(p)).status, 'passed');
});

test('incomplete or invalid final poses and failed solid inspection cannot silently pass', () => {
  const p = createProject('无效末态');
  p.parts = [sheet(p, 'A', [0, 1, 0])];
  const input = makePhysicsInput(p);
  const m = movements(p);
  assert.equal(checkFinalPhysicsContacts(input, []).status, 'error');
  assert.equal(checkFinalPhysicsContacts(input, [m[0], m[0]]).status, 'error');
  m[0].finalRotationQuaternion = [0, 0, 0, 0];
  assert.equal(checkFinalPhysicsContacts(input, m).status, 'error');
  m[0] = movements(p)[0];
  m[0].finalPosition[0] = NaN;
  assert.equal(checkFinalPhysicsContacts(input, m).status, 'error');
  input.parts[0].thickness = -2;
  const r = checkFinalPhysicsContacts(input, movements(p));
  assert.equal(r.status, 'error');
  assert.ok(r.diagnostics.some((d) => d.code === 'PHYSICS_CONTACT_QUALITY_ERROR'));
  assert.equal(r.checkedPartCount, 0);
});

test('compact quality report still checks and counts every intersecting pair', () => {
  const p = createProject('精简报告');
  p.parts = Array.from({ length: 16 }, (_, i) => sheet(p, String(i), [0, 10, 0]));
  const r = checkFinalPhysicsContacts(makePhysicsInput(p), movements(p));
  assert.equal(r.status, 'error');
  assert.equal(r.checkedPartCount, 16);
  assert.equal(r.intersectionPairCount, 120);
  assert.equal(r.pairs.length, 100);
  assert.equal(r.omittedPairCount, 20);
  assert.equal(r.affectedPartIds.length, 16);
  assert.ok(Math.abs(r.maxDepthMm - 2) < 1e-8);
});

test('custom solid inspection tolerance rejects invalid options without altering its default', () => {
  const p = createProject('容差验证');
  p.parts = [sheet(p, 'A', [0, 1, 0])];
  for (const toleranceMm of [-1, NaN, Infinity]) {
    assert.equal(inspectSolidIntersections(p, undefined, { toleranceMm }).status, 'error');
  }
  assert.equal(inspectSolidIntersections(p).toleranceMm, 0.001);
});
