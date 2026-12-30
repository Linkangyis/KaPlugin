import test from 'node:test';
import assert from 'node:assert/strict';
import { cloneData } from '../src/core/clone-data';

test('data snapshots isolate mutable nodes while preserving cycles, holes and safe property keys', () => {
  const shared = { name: '纸板', values: [1, 2] };
  const source: any = { shared, again: shared, list: new Array(3), missing: undefined };
  source.self = source;
  source.list[1] = shared;
  Object.defineProperty(source, '__proto__', { value: { polluted: true }, enumerable: true });
  Object.defineProperty(source, 'hidden', { value: 'not copied', enumerable: false });
  const copy = cloneData(source);
  assert.notEqual(copy, source);
  assert.notEqual(copy.shared, shared);
  assert.equal(copy.again, copy.shared);
  assert.equal(copy.self, copy);
  assert.equal(copy.list.length, 3);
  assert.equal(0 in copy.list, false);
  assert.equal(copy.list[1], copy.shared);
  assert.equal(Object.getPrototypeOf(copy), Object.prototype);
  assert.equal(Object.hasOwn(copy, '__proto__'), true);
  assert.equal(({} as any).polluted, undefined);
  assert.equal(copy.hidden, undefined);
  assert.equal(Object.hasOwn(copy, 'missing'), true);
  assert.deepEqual(copy, structuredClone(source));
  copy.shared.values.push(3);
  copy.__proto__.polluted = false;
  assert.deepEqual(shared.values, [1, 2]);
  assert.equal(source.__proto__.polluted, true);
});

test('non-plain data uses native graph semantics including cross-type aliases and mutable buffers', () => {
  const record = { name: 'base' };
  const buffer = new ArrayBuffer(16);
  const view = new Uint8Array(buffer);
  const source: any = { record, buffer, view, date: new Date(1234), regex: /abc/gi };
  view[0] = 42;
  source.map = new Map([[record, source]]);
  source.set = new Set([record, source.map]);
  const copy = cloneData(source);
  assert.notEqual(copy.record, record);
  assert.equal(copy.map.get(copy.record), copy);
  assert.ok(copy.set.has(copy.record));
  assert.equal(copy.view.buffer, copy.buffer);
  assert.notEqual(copy.buffer, buffer);
  assert.equal(copy.view[0], 42);
  copy.view[0] = 7;
  assert.equal(view[0], 42);
  assert.equal(copy.date.getTime(), 1234);
  assert.equal(copy.regex.flags, 'gi');
  assert.throws(() => cloneData({ value: () => 0 }), { name: 'DataCloneError' });
  assert.throws(() => cloneData(Symbol('bad')), { name: 'DataCloneError' });
});

test('accessors are read once by the native fallback and ordinary null-prototype records are detached', () => {
  let reads = 0;
  const source = {
    get value() {
      reads++;
      return { count: reads };
    },
    date: new Date(),
  };
  const result = cloneData(source);
  assert.equal(reads, 1);
  assert.equal(result.value.count, 1);
  const empty = Object.create(null);
  empty.nested = { value: 1 };
  const copied = cloneData(empty);
  assert.equal(Object.getPrototypeOf(copied), Object.prototype);
  assert.notEqual(copied.nested, empty.nested);
});
