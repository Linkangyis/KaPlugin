import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import JSZip from 'jszip';

/** Real MCP/native journal, main command logging and end-user ZIP save flow.
 * All fixtures and outputs belong to the enclosing test's isolated run directory.
 */
export async function verifyDiagnostics({ call, page, check, runDir }) {
  const nonce = crypto.randomBytes(6).toString('hex');
  const privateName = `PRIVATE_MODEL_${nonce}`;
  const secret = `PRIVATE_SECRET_${nonce}`;
  const payload = `PRIVATE_PAYLOAD_${nonce}`;
  const { projectId } = await call('kap_project_create', { name: privateName });
  let chooserPatched = false;
  const uiRequests = [];
  const requestListener = (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/__kap/diagnostics/export' || url.pathname === '/__kap/files/export') {
      uiRequests.push(url.pathname);
    }
  };
  const beforeFiles = async () => [...(await fs.readdir(runDir))].sort();
  const inspectZip = async (filename) => {
    const bytes = await fs.readFile(filename);
    const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
    const names = Object.keys(zip.files);
    assert.ok(names.length > 0);
    assert.ok(
      names.every((name) => /^app(?:\.[1-4])?\.jsonl$/.test(name)),
      `Diagnostic ZIP contains unexpected paths: ${names.join(',')}`,
    );
    const text = (await Promise.all(names.map((name) => zip.file(name).async('string')))).join('\n');
    for (const value of [privateName, secret, payload]) {
      assert.ok(!text.includes(value), 'Diagnostic ZIP exposed protected fixture content');
    }
    const exposedToken = await page.evaluate((text) => {
      const token = window.__KAP_HOST__?.token;
      return !!token && text.includes(token);
    }, text);
    assert.equal(exposedToken, false, 'Diagnostic ZIP exposed native authorization');
    const entries = text
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    assert.ok(
      entries.some(
        (entry) =>
          entry.category === 'command' &&
          entry.event === 'failed' &&
          entry.context?.projectId === projectId &&
          entry.context?.errorCode === 'NOT_FOUND',
      ),
    );
    assert.ok(
      entries.some(
        (entry) => entry.event === 'native-sanitizer-fixture' && entry.context?.projectId === projectId,
      ),
    );
    assert.ok(
      entries.every((entry) => entry.timestamp && ['debug', 'info', 'warn', 'error'].includes(entry.level)),
    );
    return { path: filename, bytes: bytes.length, files: names, records: entries.length };
  };
  try {
    const part = await call('kap_part_create', {
      projectId,
      name: privateName,
      code: 'LOG-P1',
      width: 35,
      height: 25,
    });
    await call('kap_part_get', { projectId, partId: `missing-${nonce}` }, 'NOT_FOUND');
    // Exercise the installed global listener through its browser event boundary.
    // This deliberately does not throw an uncaught exception into the test runner.
    const posted = await page.evaluate(
      async ({ projectId, secret, payload, nonce }) => {
        window.dispatchEvent(
          new ErrorEvent('error', {
            message: `Diagnostic controlled event ${nonce} token=${secret}`,
            filename: `${location.origin}/fixture.js?token=${secret}`,
            lineno: 17,
            colno: 4,
          }),
        );
        const host = window.__KAP_HOST__;
        const response = await fetch(new URL('/__kap/diagnostics/events', host.baseUrl), {
          method: 'POST',
          headers: { Authorization: `Bearer ${host.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            events: [
              {
                level: 'warn',
                category: 'test',
                event: 'native-sanitizer-fixture',
                message: `Diagnostic fixture ${nonce} token=${secret} Bearer ${secret} data:image/png;base64,${payload}`,
                context: {
                  projectId,
                  revision: 1,
                  partCount: 1,
                  args: { body: payload },
                  dataUrl: `data:image/png;base64,${payload}`,
                  token: secret,
                  source: `${location.origin}/fixture.js?token=${secret}`,
                },
              },
            ],
          }),
        });
        return { status: response.status, body: await response.json() };
      },
      { projectId, secret, payload, nonce },
    );
    assert.equal(posted.status, 200);
    assert.equal(posted.body.accepted, 1);
    let logs;
    for (let attempt = 0; attempt < 40; attempt++) {
      logs = await call('kap_diagnostics_read', { limit: 300 });
      if (
        logs.events.some(
          (entry) =>
            entry.category === 'javascript' &&
            entry.event === 'window-error' &&
            entry.message?.includes(nonce),
        ) &&
        logs.events.some(
          (entry) =>
            entry.category === 'command' &&
            entry.event === 'failed' &&
            entry.context?.projectId === projectId,
        )
      ) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    const commands = logs.events.filter(
      (entry) => entry.category === 'command' && entry.context?.projectId === projectId,
    );
    assert.ok(
      commands.some((entry) => entry.event === 'started' && entry.context.toolName === 'kap_part_create'),
    );
    assert.ok(
      commands.some(
        (entry) =>
          entry.event === 'completed' &&
          entry.context.toolName === 'kap_part_create' &&
          entry.context.success === true &&
          entry.context.partCount === 1 &&
          entry.context.durationMs >= 0,
      ),
    );
    assert.ok(
      commands.some(
        (entry) =>
          entry.event === 'failed' &&
          entry.context.toolName === 'kap_part_get' &&
          entry.context.success === false &&
          entry.context.errorCode === 'NOT_FOUND',
      ),
    );
    assert.ok(
      logs.events.some(
        (entry) =>
          entry.category === 'javascript' && entry.event === 'window-error' && entry.message?.includes(nonce),
      ),
    );
    const fixture = logs.events.find(
      (entry) => entry.event === 'native-sanitizer-fixture' && entry.context?.projectId === projectId,
    );
    assert.ok(fixture);
    assert.equal(fixture.context.args, undefined);
    assert.equal(fixture.context.dataUrl, undefined);
    assert.equal(fixture.context.token, undefined);
    for (const value of [privateName, secret, payload]) {
      assert.ok(!JSON.stringify(logs).includes(value), 'Diagnostics read exposed protected fixture content');
    }
    assert.ok(
      path.resolve(logs.directory).startsWith(path.resolve(runDir) + path.sep),
      'Diagnostics directory must belong to the isolated test host',
    );
    check(
      'Main command start/completion/failure and global error listeners reach native MCP diagnostics; frontend and native ingestion strip credentials and payloads',
      { records: logs.events.length, projectId, partId: part.id },
    );

    const mcpPath = path.join(runDir, 'diagnostics-mcp.zip');
    const exported = await call('kap_diagnostics_export', { outputPath: mcpPath });
    assert.equal(path.resolve(exported.path), path.resolve(mcpPath));
    const mcpZip = await inspectZip(mcpPath);
    await call('kap_diagnostics_export', { outputPath: mcpPath }, 'OUTPUT_EXISTS');
    check(
      'MCP exports a local ZIP of bounded application JSONL logs only and respects overwrite protection',
      mcpZip,
    );

    // Stub only the public chooser event; HTTP collection and native file writes remain real.
    await page.evaluate(() => {
      window.__diagnosticTestChooser = window.kapHostChooseSave;
      window.__diagnosticTestSaveCalls = [];
      window.kapHostChooseSave = async (filename, id) => {
        window.__diagnosticTestSaveCalls.push(filename);
        window.dispatchEvent(new CustomEvent('kap-host-save-result', { detail: { id, path: null } }));
      };
    });
    chooserPatched = true;
    await page.locator('.kap-menu-trigger').filter({ hasText: '帮助' }).click();
    await page.locator('[data-action="diagnostic-logs"]:visible').click();
    const panel = page.locator('#output-dialog .diagnostic-panel');
    await panel.waitFor({ state: 'visible' });
    await panel.locator('.diagnostic-rows .diagnostic-row').first().waitFor();
    assert.ok((await panel.locator('.diagnostic-rows').innerText()).includes('native-sanitizer-fixture'));
    assert.ok((await panel.locator('.diagnostic-directory').innerText()).includes('logs'));
    await panel.locator('[data-log-level]').selectOption('error');
    assert.ok(await panel.locator('.diagnostic-row').count());
    assert.equal(await panel.locator('.diagnostic-row:not([data-level="error"])').count(), 0);
    await panel.locator('[data-log-level]').selectOption('all');
    const beforeCancel = await beforeFiles();
    page.on('request', requestListener);
    await panel.locator('[data-log-export]').click();
    await page.waitForFunction(
      () => document.querySelector('.diagnostic-panel [role=status]')?.textContent === '已取消',
    );
    assert.deepEqual(await beforeFiles(), beforeCancel);
    assert.deepEqual(uiRequests, []);
    assert.deepEqual(await page.evaluate(() => window.__diagnosticTestSaveCalls), [
      'KaPluginEditor-logs.zip',
    ]);
    const uiPath = path.join(runDir, 'diagnostics-ui.zip');
    await page.evaluate((filename) => {
      window.kapHostChooseSave = async (_name, id) => {
        window.dispatchEvent(new CustomEvent('kap-host-save-result', { detail: { id, path: filename } }));
      };
    }, uiPath);
    await panel.locator('[data-log-export]').click();
    await page.waitForFunction(
      () => document.querySelector('.diagnostic-panel [role=status]')?.textContent === '日志包已保存',
    );
    assert.ok(uiRequests.includes('/__kap/diagnostics/export'));
    assert.ok(uiRequests.includes('/__kap/files/export'));
    const uiZip = await inspectZip(uiPath);
    await page.screenshot({ path: path.join(runDir, 'diagnostic-panel-native.png') });
    check(
      'Help diagnostics displays and filters native records; cancel does not collect or write; chosen native ZIP contains only application logs',
      uiZip,
    );
  } finally {
    page.off('request', requestListener);
    if (chooserPatched) {
      await page.evaluate(() => {
        window.kapHostChooseSave = window.__diagnosticTestChooser;
        delete window.__diagnosticTestChooser;
        delete window.__diagnosticTestSaveCalls;
      });
    }
    if (await page.locator('#output-dialog').isVisible()) {
      await page.locator('#output-close').click();
    }
    await call('kap_project_close', { projectId });
  }
}
