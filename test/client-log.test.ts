import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';
import {
  DiagnosticLogger,
  sanitizeDiagnosticContext,
  sanitizeDiagnosticText,
  type ClientLogEvent,
} from '../src/diagnostics/client-log';

test('diagnostic summaries strip credentials, URLs queries and payloads and only retain scalar allowlisted metadata', () => {
  const message = sanitizeDiagnosticText(
    'Fetch https://user:pass@localhost:9001/code.js?token=private#secret failed Bearer hidden-token data:image/png;base64,AAAA token=never-log-me',
  );
  assert.ok(!/private|secret|pass@|hidden-token|AAAA|never-log-me|\?/.test(message));
  assert.ok(message.includes('http'));
  assert.ok(!sanitizeDiagnosticText('payload=' + 'a'.repeat(1000)).includes('a'.repeat(80)));
  assert.ok(
    !sanitizeDiagnosticText('project {"name":"User private model","parts":[]} invalid').includes(
      'private model',
    ),
  );
  const context = Object.defineProperty(
    {
      projectId: 'p-1',
      revision: 2,
      toolName: 'kap_preview_image',
      args: { dataUrl: 'secret' },
      token: 'secret',
      result: 'private model',
      heapUsedBytes: Infinity,
      partCount: [1, 2],
      success: true,
    },
    'stack',
    {
      enumerable: true,
      get() {
        throw new Error('getter must not run');
      },
    },
  );
  assert.deepEqual(sanitizeDiagnosticContext(context), {
    projectId: 'p-1',
    revision: 2,
    toolName: 'kap_preview_image',
    success: true,
  });
  assert.equal(
    sanitizeDiagnosticContext(
      new Proxy(
        {},
        {
          ownKeys() {
            throw new Error('malicious');
          },
        },
      ),
    ),
    undefined,
  );
});

test('diagnostic delivery bounds rings and queues, sends batches of 20, and drops failures after one retry', async () => {
  const logger = new DiagnosticLogger();
  const batches: ClientLogEvent[][] = [];
  try {
    logger.start({
      send: async (events) => {
        batches.push(events);
      },
      batchDelayMs: 10000,
    });
    for (let index = 0; index < 250; index++) {
      logger.record({ category: 'command', event: 'done', context: { revision: index } });
    }
    assert.equal(logger.snapshot().length, 100);
    assert.deepEqual(logger.status, { queued: 100, dropped: 150 });
    await logger.flush();
    assert.equal(batches.length, 5);
    assert.ok(batches.every((batch) => batch.length === 20));
    assert.equal(batches[0][0].context?.revision, 150);
    assert.equal(logger.status.queued, 0);
    const detached = logger.snapshot();
    detached[0].context!.revision = -1;
    assert.equal(logger.snapshot()[0].context?.revision, 150);
  } finally {
    logger.stop();
  }
  const failed = new DiagnosticLogger();
  let attempts = 0;
  try {
    failed.start({
      send: async () => {
        attempts++;
        throw new Error('offline');
      },
      batchDelayMs: 10000,
      retryDelayMs: 0,
    });
    failed.record({ category: 'runtime', event: 'sample' });
    await failed.flush();
    assert.equal(attempts, 2);
    assert.deepEqual(failed.status, { queued: 0, dropped: 1 });
    assert.equal(failed.snapshot().length, 1);
  } finally {
    failed.stop();
  }
});

test('diagnostic delivery times out and aborts unresponsive transports without blocking future operation', async () => {
  const logger = new DiagnosticLogger();
  const signals: AbortSignal[] = [];
  try {
    logger.start({
      send: async (_events, signal) => {
        signals.push(signal);
        return new Promise(() => {});
      },
      sendTimeoutMs: 10,
      retryDelayMs: 0,
      batchDelayMs: 10000,
    });
    logger.record({ category: 'runtime', event: 'sample' });
    await logger.flush();
    assert.equal(signals.length, 2);
    assert.ok(signals.every((signal) => signal.aborted));
    assert.equal(logger.status.queued, 0);
  } finally {
    logger.stop();
  }
});

test(
  'browser diagnostics capture errors, rejections and heartbeat metadata without logging project content or making browser-mode requests',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'client-log',
      '/__client-log',
      '<!doctype html><body></body>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      await page.goto(server.url);
      const result = await page.evaluate(async () => {
        const source = '/src/diagnostics/client-log.ts';
        const module = await import(source);
        const fetch = window.fetch;
        let requests = 0;
        window.fetch = (...args) => {
          requests++;
          return fetch(...args);
        };
        const control = module.initializeDiagnostics({
          heartbeatMs: 20,
          sample() {
            return {
              projectId: 'p-1',
              partCount: 496,
              textures: 110,
              project: 'private model payload',
              token: 'never-log',
            };
          },
        });
        window.dispatchEvent(
          new ErrorEvent('error', {
            message: 'Failure token=never-log',
            filename: 'http://localhost/app.js?token=never-log',
            lineno: 17,
          }),
        );
        const reason = new Error('Rejected Bearer never-log');
        const promise = Promise.reject(reason);
        promise.catch(() => {});
        window.dispatchEvent(new PromiseRejectionEvent('unhandledrejection', { promise, reason }));
        await new Promise((resolve) => setTimeout(resolve, 65));
        control.dispose();
        window.fetch = fetch;
        return { requests, events: control.snapshot() };
      });
      assert.equal(result.requests, 0);
      assert.ok(result.events.some((entry: ClientLogEvent) => entry.event === 'window-error'));
      assert.ok(result.events.some((entry: ClientLogEvent) => entry.event === 'unhandled-rejection'));
      const heartbeat = result.events.find((entry: ClientLogEvent) => entry.event === 'heartbeat');
      assert.equal(heartbeat?.context?.partCount, 496);
      assert.equal(heartbeat?.context?.textures, 110);
      assert.ok(!/never-log|private model payload|\?token/.test(JSON.stringify(result.events)));
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
