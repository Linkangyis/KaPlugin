import assert from 'node:assert/strict';
import { EditorEngine } from '../../src/core/engine';

const gc = globalThis.gc!;
assert.equal(typeof gc, 'function');
const engine = new EditorEngine();
const { id: projectId } = await engine.execute('kap_project_create', { name: '图片历史内存回归' });
const call = (name: string, args: Record<string, unknown> = {}) =>
  engine.execute(name, { projectId, ...args });
// The domain validates the PNG signature; pixels are irrelevant to this test.
const bytes = Buffer.alloc(768 * 1024, 17);
bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
await call('kap_asset_create', {
  name: '大型图片',
  mime: 'image/png',
  dataUrl: `data:image/png;base64,${bytes.toString('base64')}`,
});
await call('kap_batch', {
  commands: Array.from({ length: 58 }, (_, index) => ({
    name: 'kap_part_create',
    args: { shape: 'rectangle', width: 20, height: 30, name: `纸片 ${index}` },
  })),
});
const partId = engine.getProject().parts[0].id;
const payloadChars = engine.getProject().assets[0].dataUrl.length;
// Include V8/AJV/module initialization before taking the retained-heap baseline.
await call('kap_part_update', { partId, changes: { name: '预热' } });
gc();
const before = process.memoryUsage().heapUsed;
for (let index = 0; index < 105; index++) {
  await call('kap_part_update', { partId, changes: { name: `编辑 ${index}`, position: [index, 2, 3] } });
}
const snapshots = Array.from({ length: 40 }, () => engine.state);
assert.equal((await call('kap_history_get')).undo.length, 100);
for (let index = 0; index < 100; index++) {
  await call('kap_history_undo');
}
assert.equal(engine.getProject().parts[0].name, '编辑 4');
for (let index = 0; index < 100; index++) {
  await call('kap_history_redo');
}
assert.deepEqual(engine.getProject().parts[0].position, [104, 2, 3]);
// Public copies, constructor input and command results must remain isolated.
snapshots[0].projects[0].parts[0].name = '外部误改';
snapshots[0].projects[0].assets[0].dataUrl = 'replaced';
assert.equal(engine.getProject().parts[0].name, '编辑 104');
assert.equal(engine.getProject().assets[0].dataUrl.length, payloadChars);
assert.equal(snapshots[1].projects[0].assets[0].dataUrl.length, payloadChars);
gc();
const after = process.memoryUsage().heapUsed;
// Keep both the engine's 100 entries and 40 external snapshots live through GC.
assert.equal((await call('kap_history_get')).undo.length, 100);
assert.equal(snapshots.length, 40);
console.log(
  JSON.stringify({
    payloadChars,
    historyEntries: 100,
    externalSnapshots: snapshots.length,
    retainedGrowthBytes: after - before,
  }),
);
