import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import type { Browser, Page } from 'playwright';

/** Read only the stream directory, exception and module names of our own dump.
 * Heap/stack bytes, command-line secrets and unrelated application dumps are not read. */
async function ownedDumpMetadata(path: string) {
  const file = await fs.open(path, 'r');
  try {
    const read = async (position: number, length: number) => {
      assert.ok(Number.isSafeInteger(position) && position >= 0 && length >= 0 && length < 2 * 1024 * 1024);
      const bytes = Buffer.alloc(length);
      const { bytesRead } = await file.read(bytes, 0, length, position);
      assert.equal(bytesRead, length);
      return bytes;
    };
    const header = await read(0, 32);
    assert.equal(header.toString('ascii', 0, 4), 'MDMP');
    const count = header.readUInt32LE(8);
    assert.ok(count < 1024);
    const directory = await read(header.readUInt32LE(12), count * 12);
    const streams = new Map<number, { size: number; rva: number }>();
    for (let i = 0; i < count; i++) {
      streams.set(directory.readUInt32LE(i * 12), {
        size: directory.readUInt32LE(i * 12 + 4),
        rva: directory.readUInt32LE(i * 12 + 8),
      });
    }
    const exceptionStream = streams.get(6);
    const miscStream = streams.get(15);
    const modulesStream = streams.get(4);
    const exception = exceptionStream ? await read(exceptionStream.rva, 32) : undefined;
    const misc = miscStream ? await read(miscStream.rva, 12) : undefined;
    const address = exception?.readBigUInt64LE(24) ?? 0n;
    let module: unknown;
    if (modulesStream) {
      const total = (await read(modulesStream.rva, 4)).readUInt32LE(0);
      assert.ok(total < 10000);
      const modules = await read(modulesStream.rva + 4, total * 108);
      for (let i = 0; i < total; i++) {
        const start = i * 108;
        const base = modules.readBigUInt64LE(start);
        const size = BigInt(modules.readUInt32LE(start + 8));
        if (address < base || address >= base + size) {
          continue;
        }
        const nameAt = modules.readUInt32LE(start + 20);
        const length = (await read(nameAt, 4)).readUInt32LE(0);
        assert.ok(length < 32768);
        const name = (await read(nameAt + 4, length)).toString('utf16le').split(/[\\/]/).at(-1);
        module = { name, relativeExceptionAddress: '0x' + (address - base).toString(16) };
      }
    }
    return {
      file: path.split(/[\\/]/).at(-1),
      dumpUnixTime: header.readUInt32LE(20),
      crashedProcessId: misc && misc.readUInt32LE(4) & 1 ? misc.readUInt32LE(8) : undefined,
      exceptionThreadId: exception?.readUInt32LE(0),
      exceptionCode: exception ? '0x' + exception.readUInt32LE(8).toString(16) : undefined,
      module,
    };
  } finally {
    await file.close();
  }
}

export async function startOwnedResourceMonitor(browser: Browser, page: Page, directory: string) {
  const browserCdp = await browser.newBrowserCDPSession();
  const pageCdp = await page.context().newCDPSession(page);
  const commandLine = await browserCdp.send('Browser.getBrowserCommandLine');
  const profileArgument = commandLine.arguments.find((value) => value.startsWith('--user-data-dir='));
  const profile = profileArgument ? resolve(profileArgument.slice('--user-data-dir='.length)) : undefined;
  assert.ok(
    profile &&
      profile.toLowerCase().startsWith(resolve(tmpdir()).toLowerCase() + '\\') &&
      profile.split(/[\\/]/).at(-1)?.startsWith('playwright_chromiumdev_profile-'),
    'read only this owned Playwright profile',
  );
  await fs.writeFile(
    join(directory, 'browser-environment.json'),
    JSON.stringify(
      {
        at: new Date().toISOString(),
        browserVersion: browser.version(),
        ownedProfile: profile,
        commandLine: commandLine.arguments,
        nodePid: process.pid,
        nodeVersion: process.version,
        nodeExecArgv: process.execArgv,
        monitor: 'read-only CDP + owned process IDs; no GC/heap snapshot/no engine changes',
      },
      null,
      2,
    ),
  );
  await browserCdp.send('Target.setDiscoverTargets', { discover: true });
  browserCdp.on('Target.targetCrashed', (event) => {
    void fs
      .appendFile(
        join(directory, 'target-crashes.ndjson'),
        JSON.stringify({ at: new Date().toISOString(), ...event }) + '\n',
      )
      .catch(() => {});
  });
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const launchedAt = Date.now();
  const workerHeap = async (targetId: string) => {
    const { sessionId } = await browserCdp.send('Target.attachToTarget', { targetId, flatten: false });
    try {
      return await new Promise<unknown>((resolveValue, reject) => {
        const id = 1;
        const timeout = setTimeout(
          () =>
            finish(new Error('Worker metadata read did not respond within 2s; simulation is not cancelled.')),
          2000,
        );
        const listener = (event: { sessionId: string; message: string }) => {
          if (event.sessionId !== sessionId) {
            return;
          }
          const message = JSON.parse(event.message);
          if (message.id === id) {
            finish(message.error ? new Error(JSON.stringify(message.error)) : undefined, message.result);
          }
        };
        const finish = (error?: unknown, value?: unknown) => {
          clearTimeout(timeout);
          browserCdp.off('Target.receivedMessageFromTarget', listener);
          if (error) {
            reject(error);
          } else {
            resolveValue(value);
          }
        };
        browserCdp.on('Target.receivedMessageFromTarget', listener);
        void browserCdp
          .send('Target.sendMessageToTarget', {
            sessionId,
            message: JSON.stringify({ id, method: 'Runtime.getHeapUsage' }),
          })
          .catch(finish);
      });
    } finally {
      await browserCdp.send('Target.detachFromTarget', { sessionId }).catch(() => {});
    }
  };
  const readOwnedProcesses = (ids: number[]) =>
    new Promise<unknown>((resolveValue, reject) => {
      assert.ok(ids.length && ids.every((id) => Number.isSafeInteger(id) && id > 0));
      const script = `$taskIds=@(${ids.join(',')}); $taskProcesses=@(Get-Process -Id $taskIds -ErrorAction SilentlyContinue | ForEach-Object {[pscustomobject]@{id=$_.Id;name=$_.ProcessName;workingSetBytes=$_.WorkingSet64;privateBytes=$_.PrivateMemorySize64;virtualBytes=$_.VirtualMemorySize64;cpuSeconds=$_.CPU;handleCount=$_.HandleCount;threadCount=$_.Threads.Count}}); ConvertTo-Json -InputObject $taskProcesses -Compress`;
      execFile(
        'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
        { windowsHide: true, timeout: 8000, maxBuffer: 1024 * 1024 },
        (error, stdout, stderr) => {
          if (error) {
            reject(new Error(String(error) + ' ' + stderr.slice(0, 1000)));
          } else {
            try {
              resolveValue(JSON.parse(stdout));
            } catch (cause) {
              reject(cause);
            }
          }
        },
      );
    });
  const sample = async () => {
    if (stopped) {
      return;
    }
    const row: any = {
      at: new Date().toISOString(),
      elapsedMs: Date.now() - launchedAt,
      nodeMemory: process.memoryUsage(),
    };
    try {
      row.processInfo = (await browserCdp.send('SystemInfo.getProcessInfo')).processInfo;
      row.processes = await readOwnedProcesses([...new Set<number>(row.processInfo.map((p: any) => p.id))]);
    } catch (error) {
      row.processError = String(error);
    }
    try {
      row.rendererHeap = await pageCdp.send('Runtime.getHeapUsage');
    } catch (error) {
      row.rendererHeapError = String(error);
    }
    try {
      row.targets = (await browserCdp.send('Target.getTargets')).targetInfos.map((target) => ({
        targetId: target.targetId,
        type: target.type,
        url: target.url,
        attached: target.attached,
      }));
    } catch (error) {
      row.targetsError = String(error);
    }
    row.workerHeaps = [];
    for (const target of row.targets ?? []) {
      if (target.type !== 'worker') {
        continue;
      }
      try {
        row.workerHeaps.push({ targetId: target.targetId, heap: await workerHeap(target.targetId) });
      } catch (error) {
        row.workerHeaps.push({ targetId: target.targetId, error: String(error) });
      }
    }
    // Debugger metadata reads do not evaluate user JS, request GC, take a heap
    // snapshot, change any step, or replace the real production Worker.
    if (!stopped) {
      await fs.appendFile(join(directory, 'resources.ndjson'), JSON.stringify(row) + '\n');
      timer = setTimeout(() => void sample(), 5000);
    }
  };
  await sample();
  return {
    stop() {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
      }
    },
    async crashes() {
      const entries: any[] = [];
      for (const folder of ['reports', 'pending']) {
        const path = join(profile!, 'Crashpad', folder);
        for (const entry of await fs.readdir(path, { withFileTypes: true }).catch(() => [])) {
          if (!entry.isFile() || !entry.name.endsWith('.dmp')) {
            continue;
          }
          const file = join(path, entry.name);
          const stat = await fs.stat(file);
          if (stat.mtimeMs < launchedAt - 5000) {
            continue;
          }
          try {
            entries.push({ ...(await ownedDumpMetadata(file)), bytes: stat.size });
          } catch (error) {
            entries.push({ file: entry.name, readError: String(error) });
          }
        }
      }
      await fs.writeFile(
        join(directory, 'crash-metadata.json'),
        JSON.stringify(
          {
            at: new Date().toISOString(),
            ownedProfile: profile,
            entries,
            note: 'Metadata only; no raw heap/stack data is retained.',
          },
          null,
          2,
        ),
      );
      return entries;
    },
  };
}
