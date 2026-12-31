import assert from 'node:assert/strict';
import test from 'node:test';
import { validateManifest, type Manifest } from '../src/extensions/api';
import { readToolResult } from '../src/extensions/native-tools';

function manifest(): Manifest {
  return {
    id: 'test.tools',
    version: '1.0.0',
    name: '工具组',
    publisher: 'Example',
    main: 'dist/extension.js',
    engines: { kaplugin: '^0.2.3', api: '^1.4.0' },
    permissions: ['native.run'],
    files: ['bin/a.exe', 'bin/b.exe', 'data/readme.txt'],
    contributes: {
      nativeTools: [
        {
          id: 'first',
          title: '工具一',
          executable: 'bin/a.exe',
          files: ['data/readme.txt'],
          args: ['--plain'],
        },
        { id: 'second', title: '工具二', executable: 'bin/b.exe', allowArgs: true },
      ],
    },
  };
}
test('programs are declared, packaged, unambiguous and explicitly granted', () => {
  assert.equal(validateManifest(manifest()).contributes.nativeTools?.length, 2);
  for (const change of [
    { id: 'second' },
    { executable: 'C:/bin/tool.exe' },
    { executable: '../bin/a.exe' },
    { executable: 'bin/not-bundled.exe' },
    { executable: 'bin/b.cmd' },
    { files: ['data/missing'] },
    { files: ['bin/a.exe'] },
    { args: ['bad\0arg'] },
    { allowArgs: 'yes' },
  ]) {
    const m = manifest();
    Object.assign(m.contributes.nativeTools![0], change);
    assert.throws(() => validateManifest(m));
  }
  assert.throws(() => validateManifest({ ...manifest(), permissions: [] }));
});
function stream(data: number[], stride: number) {
  return new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < data.length; i += stride) {
        c.enqueue(new Uint8Array(data.slice(i, i + stride)));
      }
      c.close();
    },
  });
}
test('native streams preserve binary chunks, stderr, nonzero exit and cancellation', async () => {
  const signal = new AbortController().signal;
  const full = [
    1, 2, 0, 0, 0, 0, 255, 2, 3, 0, 0, 0, 15, 0, 17, 1, 1, 0, 0, 0, 13, 3, 4, 0, 0, 0, 7, 0, 0, 0,
  ];
  for (const n of [1, 4, 5, 9, 30]) {
    const log: number[] = [];
    const result = await readToolResult(
      stream(full, n),
      {
        onStderr: async (b) => {
          log.push(...b);
        },
      },
      signal,
    );
    assert.equal(result.exitCode, 7);
    assert.deepEqual([...result.stdout], [0, 255, 13]);
    assert.deepEqual(log, [15, 0, 17]);
    assert.equal(result.stderr.length, 0);
  }
  await assert.rejects(readToolResult(stream(full.slice(0, -1), 1), {}, signal), /中断/);
  await assert.rejects(
    readToolResult(
      stream(full, 4),
      {
        onStdout() {
          throw Error('disconnected');
        },
      },
      signal,
    ),
    /disconnected/,
  );
  await assert.rejects(readToolResult(stream(full, 2), {}, AbortSignal.abort()), { name: 'AbortError' });
});
