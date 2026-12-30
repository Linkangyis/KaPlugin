import test from 'node:test';
import assert from 'node:assert/strict';
import { StageCommandReferences } from '../src/core/command-references';

test('stage aliases preserve legacy IDs and resolve only declared mechanical member outputs', () => {
  const references = new StageCommandReferences({
    kap_board_mechanism_module_create: { primary: 'id', outputs: ['partIds', 'bodyId', 'shaftId'] },
  });
  references.bind('stock', 'kap_stock_create', { id: 'stock-3' });
  references.bind('axle', 'kap_board_mechanism_module_create', {
    id: 'module-axle',
    outputRefs: {
      partIds: ['disc-1', 'disc-2'],
      bodyId: 'body-axle',
      shaftId: 'shaft-axle',
      secret: 'forbidden',
    },
  });
  assert.deepEqual(
    references.resolve({
      stockId: { $ref: 'stock' },
      members: { $ref: 'axle.partIds' },
      bodies: [{ $ref: 'axle.bodyId' }],
      shaft: { $ref: 'axle.shaftId' },
    }),
    { stockId: 'stock-3', members: ['disc-1', 'disc-2'], bodies: ['body-axle'], shaft: 'shaft-axle' },
  );
  assert.equal(references.resolve({ $ref: 'stock.id' }), 'stock-3');
  assert.equal(references.resolve({ $ref: 'axle.id' }), 'module-axle');
  assert.deepEqual(references.idMap, { stock: 'stock-3', axle: 'module-axle' });
  const output = references.resolve({ $ref: 'axle.partIds' });
  output.push('external-change');
  assert.deepEqual(references.resolve({ $ref: 'axle.partIds' }), ['disc-1', 'disc-2']);
});

test('references reject unregistered outputs, object paths, forward lookups and noncreator aliases', () => {
  const references = new StageCommandReferences({ kap_gear_create: { primary: 'id', outputs: ['partId'] } });
  assert.throws(() => references.resolve({ $ref: 'later.partId' }));
  references.bind('gear', 'kap_gear_create', { id: 'gear-a', outputRefs: { partId: 'part-a' } });
  for (const reference of [
    'gear.outline',
    'gear.parameters.teeth',
    'gear.partId[0]',
    'gear.__proto__',
    'gear.constructor',
    'gear.partId.toString',
  ]) {
    assert.throws(() => references.resolve({ $ref: reference }));
  }
  assert.throws(() => references.resolve({ $ref: 'gear.id', extra: true }));
  assert.throws(() => references.bind('gear', 'kap_gear_create', { id: 'second' }));
  assert.throws(() => references.bind('read', 'kap_gear_get', { id: 'existing' }));
  assert.throws(() =>
    references.bind('bad', 'kap_gear_create', { id: 'third', outputRefs: { partId: { id: 'nested' } } }),
  );
});
