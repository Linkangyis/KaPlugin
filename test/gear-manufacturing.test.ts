import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import * as THREE from 'three';
import type {Vec2} from '../src/core/types';
import {localToWorld, normalizeProfile, partArea, pointInRing, signedArea} from '../src/core/geometry';
import {bom, decodeProject, zipProject} from '../src/io/project';
import {makePartGeometry} from '../src/render/geometry';
import {convexPolygons} from '../src/physics/colliders';
import {inspectSolidIntersections} from '../src/manufacturing/solid-inspection';
import {sheetCDR, sheetCorelSVG} from '../src/manufacturing/coreldraw';
import {sheetAI} from '../src/manufacturing/illustrator';
import {offsetProfile, placementPoint} from '../src/manufacturing/model';
import {circularCutProfile, generateLaminatedShaft, generateBearingFrame} from '../src/mechanics/board-components';
import {mechanismG0Fixture} from './fixtures/mechanism-g0';
import {EditorEngine} from '../src/core/engine';

function meshVolume(geometry: THREE.BufferGeometry) {
  const attribute = geometry.getAttribute('position'), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let volume = 0;
  for (let i = 0; i < attribute.count; i += 3) {
    a.fromBufferAttribute(attribute, i); b.fromBufferAttribute(attribute, i + 1); c.fromBufferAttribute(attribute, i + 2);
    volume += a.dot(b.cross(c)) / 6;
  }
  return Math.abs(volume);
}
function aiRings(ai: string): Vec2[][] {
  const rings: Vec2[][] = []; let current: Vec2[] | null = null;
  for (const line of ai.split('%%EndSetup\n')[1].split('%%PageTrailer')[0].split('\n')) {
    const match = /^(-?[\d.]+) (-?[\d.]+) ([mL])$/.exec(line);
    if (match) {if (match[3] === 'm') {assert.equal(current, null); current = [];} assert.ok(current); current.push([Number(match[1]) * 25.4 / 72, Number(match[2]) * 25.4 / 72]);}
    else if (line === 's') {assert.ok(current && current.length >= 3); rings.push(current); current = null;}
  }
  assert.equal(current, null); return rings;
}

test('all generated mechanical members are ordinary stock Parts with matching mesh and exact convex material volume', () => {
  const {project, shaft, frame} = mechanismG0Fixture();
  assert.equal(project.parts.length, 16); assert.equal(shaft.shaftPartIds.length, 10); assert.equal(shaft.metrics.shaftLengthMm, 30);
  assert.ok(project.parts.every(part => part.thickness === 3 && part.stockId === 'g0-wood-3mm'));
  assert.equal(new Set(project.parts.map(part => part.id)).size, project.parts.length);
  for (const part of project.parts) {
    normalizeProfile(part);
    const area = partArea(part), cells = convexPolygons(part);
    assert.ok(Math.abs(cells.reduce((sum, cell) => sum + Math.abs(signedArea(cell)), 0) - area) < 1e-5);
    const mesh = makePartGeometry(part);
    try {assert.ok(Math.abs(meshVolume(mesh) - area * 3) < Math.max(.001, area * 3e-6), part.code);} finally {mesh.dispose();}
  }
  assert.ok(frame.parts.filter(part => frame.supportPartIds.includes(part.id)).every(part => part.holes.length === 1));
  assert.equal(inspectSolidIntersections(project).status, 'passed', 'board pieces may touch but may not overlap material');
  assert.deepEqual(new Set(project.layout!.placements.map(item => item.partId)), new Set(project.parts.map(part => part.id)));
  const csv = bom(project); assert.equal(csv.split('\r\n').length, project.parts.length + 1);
  for (const part of project.parts) assert.ok(csv.includes(`"${part.code}"`));
});

test('shaft and hub glue anchors meet actual material faces; no glue crosses the rotating bearing', () => {
  const {project, frame, shaft} = mechanismG0Fixture(), fixed = new Set(frame.parts.map(part => part.id)), rotating = new Set([...shaft.parts.map(part => part.id), 'G-20']);
  for (const joint of project.joints) {
    assert.equal(joint.type, 'glue'); assert.ok((fixed.has(joint.partA) && fixed.has(joint.partB)) || (rotating.has(joint.partA) && rotating.has(joint.partB)));
    const a = project.parts.find(part => part.id === joint.partA)!, b = project.parts.find(part => part.id === joint.partB)!;
    assert.ok(Math.hypot(...localToWorld(a, joint.anchorA).map((value, i) => value - localToWorld(b, joint.anchorB)[i])) < 1e-7);
    for (const [part, anchor] of [[a, joint.anchorA], [b, joint.anchorB]] as const) {
      assert.ok(pointInRing([anchor[0], anchor[1]], part.outline) >= 0);
      assert.ok(part.holes.every(hole => pointInRing([anchor[0], anchor[1]], hole) <= 0));
    }
  }
});

test('manufacturing contour error and generated stock rules reject synthetic non-stock shaft lengths', () => {
  for (const radius of [1, 6, 62]) {
    const ring = circularCutProfile(radius, .01);
    for (let i = 0; i < ring.length; i++) {const b = ring[(i + 1) % ring.length], a = ring[i]; assert.ok(radius - Math.hypot((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) <= .01 + 1e-10);}
  }
  const context = {prefix: 'test', materialId: 'wood', stockId: 'wood3', thicknessMm: 3, center: [0, 0, 0] as [number, number, number]};
  assert.throws(() => generateLaminatedShaft(context, {diameterMm: 12, layerCount: 2.5, collarDiameterMm: 20}));
  assert.throws(() => generateLaminatedShaft({...context, stockId: ''}, {diameterMm: 12, layerCount: 10, collarDiameterMm: 20}));
  assert.ok(generateLaminatedShaft({...context, stockId: null}, {diameterMm: 12, layerCount: 10, collarDiameterMm: 20}).parts.every(part => part.stockId === null), 'existing default production stock is a valid physical board choice');
  assert.throws(() => generateBearingFrame(context, {shaftDiameterMm: 12, radialClearanceMm: .2, shaftLengthMm: 30, axialClearanceMm: .2, supportWidthMm: 13, supportHeightMm: 54, baseWidthMm: 80, baseDepthMm: 70}));
});

test('manufactured gear, board hole seats and every laminated layer independently decode from AI and compatible CDR at true 1:1', async () => {
  const {project} = mechanismG0Fixture(), before = JSON.stringify(project), directory = await fs.mkdtemp(path.join(os.tmpdir(), 'kap-gear-cut-'));
  try {
    for (let sheet = 0; sheet < project.layout!.sheetCount; sheet++) {
      const placed = project.layout!.placements.filter(item => item.sheet === sheet);
      const actual = aiRings(sheetAI(project, project.layout!, sheet));
      const expected = placed.flatMap(item => offsetProfile(project.parts.find(part => part.id === item.partId)!, .08)
        .map(ring => ring.map(point => {const p = placementPoint(project.parts.find(part => part.id === item.partId)!, item, point); return [p[0], 297 - p[1]] as Vec2;})));
      assert.equal(actual.length, expected.length);
      actual.forEach((ring, i) => {assert.equal(ring.length, expected[i].length); ring.forEach((point, j) => point.forEach((value, axis) => assert.ok(Math.abs(value - expected[i][j][axis]) < .0001)));});
      const svgPath = path.join(directory, `${sheet}.svg`), cdrPath = path.join(directory, `${sheet}.cdr`), auditPath = path.join(directory, `${sheet}.json`);
      await fs.writeFile(svgPath, sheetCorelSVG(project, project.layout!, sheet)); await fs.writeFile(cdrPath, await sheetCDR(project, project.layout!, sheet));
      const audit = spawnSync(process.execPath, ['test/helpers/corel-cut-audit.mjs', svgPath, cdrPath, auditPath, '--require-preserved'], {encoding: 'utf8', windowsHide: true});
      assert.equal(audit.status, 0, audit.stdout + audit.stderr);
      assert.ok(JSON.parse(await fs.readFile(auditPath, 'utf8')));
    }
    assert.equal(JSON.stringify(project), before);
  } finally {await fs.rm(directory, {recursive: true, force: true});}
});

test('board-only G0 coupon roundtrips through existing strict project import and resource archive without losing geometry or stock', async () => {
  const {project} = mechanismG0Fixture(), engine = new EditorEngine();
  await engine.execute('kap_project_import_data', {project});
  assert.deepEqual(engine.getProject(project.id).parts, project.parts);
  const archive = await zipProject(project), loaded = await decodeProject(archive, 'g0.kaproj');
  const serialized = JSON.parse(JSON.stringify(project));
  assert.deepEqual(loaded.parts, serialized.parts); assert.deepEqual(loaded.stocks, serialized.stocks); assert.deepEqual(loaded.joints, serialized.joints);
});
