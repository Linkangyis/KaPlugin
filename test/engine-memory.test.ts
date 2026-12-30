import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

test('large image edits, public snapshots and all 100 undo/redo entries have bounded retained heap', async () => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      '--expose-gc',
      '--max-old-space-size=512',
      '--import',
      'tsx',
      fileURLToPath(new URL('./fixtures/engine-memory-worker.ts', import.meta.url)),
    ],
    { cwd: fileURLToPath(new URL('../', import.meta.url)), windowsHide: true },
  );
  const report = JSON.parse(stdout.trim());
  assert.ok(report.payloadChars >= 1024 * 1024);
  assert.equal(report.historyEntries, 100);
  assert.equal(report.externalSnapshots, 40);
  // Allow detached object graphs/JIT variance, but never one 1 MiB image per copy.
  assert.ok(
    report.retainedGrowthBytes < 32 * 1024 * 1024,
    `retained heap grew ${(report.retainedGrowthBytes / 1048576).toFixed(1)} MiB`,
  );
});
