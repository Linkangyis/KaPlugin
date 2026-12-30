import test from 'node:test';
import assert from 'node:assert/strict';
import type { Part, Vec2 } from '../src/core/types';
import { rectangle } from '../src/core/geometry';
import { planarBoundaryGeometry } from '../src/mechanics/planar-contact';

const part = (id: string, outline: Vec2[], x = 0, holes: Vec2[][] = []): Part => ({
  id,
  code: id,
  name: id,
  outline,
  holes,
  position: [x, 0, 0],
  rotation: [0, 0, 0],
  thickness: 3,
  materialId: 'wood',
  stockId: 'wood3',
  moduleId: null,
  visible: true,
  locked: false,
  notes: '',
});
const shape = (p: Part) =>
  planarBoundaryGeometry.worldShapes(
    planarBoundaryGeometry.prepare({ id: p.id, axisWorldMm: [0, 0], parts: [p] }),
    0,
  );

test('a penetrated real board face has negative material gap only, not simultaneous opposite positive separation normals', () => {
  const a = part('a', rectangle(0, 0, 1, 1));
  const b = part('b', rectangle(0, 0, 1, 1), 0.999);
  const query = planarBoundaryGeometry.query(shape(a), shape(b), 0.00315);
  assert.equal(query.overlap, true);
  assert.ok(query.penetrating.length > 0);
  assert.ok(query.penetrating.every((contact) => contact.gap < 0));
  assert.equal(
    query.contacts.length,
    0,
    'The same 0.001 mm material interval must not also become a positive gap whose reversed normal conflicts with material correction.',
  );
});

test('a true exterior material gap retains its boundary contacts and oriented normal', () => {
  const a = part('a', rectangle(0, 0, 1, 1));
  const b = part('b', rectangle(0, 0, 1, 1), 1.002);
  const query = planarBoundaryGeometry.query(shape(a), shape(b), 0.00315);
  assert.equal(query.overlap, false);
  assert.equal(query.penetrating.length, 0);
  assert.ok(query.contacts.length > 0);
  assert.ok(
    query.contacts.every((contact) => Math.abs(contact.gap - 0.002) < 1e-12 && contact.normal[0] > 0.999),
  );
});

test('internal-hole contact keeps the real void and rejects inward material gaps after the inserted board penetrates the hole wall', () => {
  const wall = part('real-hole-wall', rectangle(-5, -5, 10, 10), 0, [rectangle(-3, -3, 6, 6)]);
  const separate = planarBoundaryGeometry.query(
    shape(part('inside-void', rectangle(-1, -1, 2, 2), 1.998)),
    shape(wall),
    0.00315,
  );
  assert.equal(separate.overlap, false);
  assert.ok(separate.contacts.length > 0);
  assert.ok(separate.contacts.every((contact) => contact.normal[0] > 0.999));
  const penetrating = planarBoundaryGeometry.query(
    shape(part('inside-material', rectangle(-1, -1, 2, 2), 2.001)),
    shape(wall),
    0.00315,
  );
  assert.equal(penetrating.overlap, true);
  assert.ok(penetrating.penetrating.length > 0);
  assert.equal(penetrating.contacts.length, 0);
});

test('an overlapping pair still retains a different real exterior gap on its other flank', () => {
  const wall = part('hole-wall', rectangle(-5, -5, 10, 10), 0, [rectangle(-3, -3, 6, 6)]);
  const bar = part('two-flanks', rectangle(-3.001, -1, 5.993, 2));
  const query = planarBoundaryGeometry.query(shape(bar), shape(wall), 0.01);
  assert.equal(query.overlap, true);
  assert.ok(query.penetrating.length > 0);
  assert.ok(query.penetrating.some((contact) => contact.normal[0] < -0.999));
  assert.ok(
    query.contacts.length > 0,
    'Removing every contact from an overlapping shape pair would discard the opposite real 0.008 mm gap.',
  );
  assert.ok(
    query.contacts.every((contact) => contact.normal[0] > 0.999 && Math.abs(contact.gap - 0.008) < 1e-12),
  );
});
