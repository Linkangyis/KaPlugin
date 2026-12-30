import test from 'node:test';
import assert from 'node:assert/strict';
import { createLabelPlacement } from '../src/editor/label-placement';

test('viewport labels preserve exact strict-edge spacing and four-attempt stacking across bucket boundaries', () => {
  const edge = createLabelPlacement();
  assert.equal(edge.place(0, 0), 0);
  assert.equal(edge.place(55, 0), 0);
  assert.equal(edge.place(0, 21), 21);
  const across = createLabelPlacement();
  assert.equal(across.place(54.9, 20.9), 20.9);
  assert.equal(across.place(55.1, 21.1), 43.1);
  assert.equal(across.place(-0.05, 20.9), 42.9);
  const stack = createLabelPlacement();
  for (const y of [0, 22, 44, 66, 88, 88]) {
    assert.equal(stack.place(100, 0), y);
  }
  assert.equal(stack.place(1000, 0), 0);
  assert.equal(stack.place(-1000, -40), -40);
});
