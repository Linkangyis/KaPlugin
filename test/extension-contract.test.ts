import test from 'node:test';
import assert from 'node:assert/strict';
import { condition, validateManifest, mcpName } from '../src/extensions/api';
import { registry, Installed } from '../src/extensions/registry';
import { planFormats } from '../src/manufacturing/path-export';
import { mixedStockFixture } from './fixtures/mixed-stock';
import { unpack } from '../src/extensions/packages';
import JSZip from 'jszip';
import { generateKeyPairSync, sign, createHash } from 'node:crypto';

const base = {
  id: 'test.alpha',
  version: '1.0.0',
  name: 'Test',
  publisher: 'Local',
  engines: { kaplugin: '^0.2.0', api: '^1' },
  permissions: [],
  contributes: {},
};
test('EXT conditions are parsed as context expressions', () => {
  assert.ok(
    condition("project.active && (!editor.busy || view.mode == '2d')", {
      'project.active': true,
      'editor.busy': true,
      'view.mode': '2d',
    }),
  );
  assert.throws(() => condition('document.cookie = 1', {}));
  assert.throws(() => condition('myFunction()', {}));
  assert.equal(mcpName('test.alpha', 'board-count'), 'kap_ext_test_alpha_board_count');
});
test('EXT rejects invalid dependencies, permissions and unresolved menu commands', () => {
  assert.throws(() => validateManifest({ ...base, dependencies: { 'test.alpha': '*' } }));
  assert.throws(() => validateManifest({ ...base, permissions: ['system.all'] }));
  assert.throws(() => validateManifest({ ...base, engines: { ...base.engines, api: '^5' } }));
  assert.throws(() =>
    validateManifest({
      ...base,
      contributes: { menus: [{ command: 'missing', location: 'menubar.parts' }] },
    }),
  );
  assert.throws(() =>
    validateManifest({
      ...base,
      permissions: ['production.write'],
      main: 'dist/extension.js',
      contributes: { exporters: [{ id: 'exe' }] },
    }),
  );
});
test('EXT signature pins payload and rejects tampering', async () => {
  const zip = new JSZip();
  const entry = JSON.stringify(base);
  const pair = generateKeyPairSync('ed25519');
  const payload = JSON.stringify({ 'extension.json': createHash('sha256').update(entry).digest('hex') });
  const signature = sign(null, Buffer.from(payload), pair.privateKey).toString('base64');
  zip.file('extension.json', entry);
  zip.file(
    'signature.json',
    JSON.stringify({
      signature,
      publicKey: pair.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64'),
    }),
  );
  assert.ok((await unpack(await zip.generateAsync({ type: 'arraybuffer' }))).signer);
  zip.file('extension.json', JSON.stringify({ ...base, name: 'forged' }));
  await assert.rejects(unpack(await zip.generateAsync({ type: 'arraybuffer' })), /签名/);
});
test('EXT missing mandatory checks fail while optional providers do not change output', async () => {
  const p = mixedStockFixture();
  p.extensions = { requiredChecks: ['test.alpha:width'] };
  const report = await registry.checks(p);
  assert.equal(report.diagnostics[0].severity, 'error');
  assert.equal(report.diagnostics[0].code, 'REQUIRED_EXTENSION_MISSING');
  assert.deepEqual(planFormats().missing, []);
  const e = new Installed(
    {
      manifest: { ...base, dependencies: { 'test.beta': '^1' } },
      digest: '',
      trusted: true,
      enabled: true,
      settings: {},
      grants: [],
    },
    registry,
  );
  assert.match(registry.reason(e), /DEPENDENCY_UNAVAILABLE/);
});
