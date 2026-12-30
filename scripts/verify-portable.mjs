import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import JSZip from 'jszip';

const app = resolve('tmp/portable/KaPluginEditor');
const json = async (file) => JSON.parse(await readFile(resolve(app, file), 'utf8'));
const hash = async (file) =>
  createHash('sha256')
    .update(await readFile(resolve(app, file)))
    .digest('hex');
const ui = await json('frontend-manifest.json');
const native = await json('runtime-manifest.json');
const catalog = await json('static/tool-catalog.json');
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
// Both the installed app and the corresponding source must carry the same notices.
const source = await JSZip.loadAsync(await readFile(resolve(app, 'source/KaPluginEditor-source.zip')));
for (const file of ['LICENSE', 'LICENSING.md']) {
  const installed = file;
  const expected = await readFile(file);
  assert.deepEqual(await readFile(resolve(app, installed)), expected, installed);
  assert.ok(source.file(file), 'Missing from source archive: ' + file);
  assert.deepEqual(await source.file(file).async('nodebuffer'), expected, file);
}
assert.equal(ui.version, version);
assert.equal(native.version, version);
assert.equal(ui.buildId, execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim());
assert.equal(await hash(native.executable), native.executableSHA256);
assert.equal(await hash('WebView2Loader.dll'), native.webView2LoaderSHA256);
assert.equal(new Set(catalog.map((tool) => tool.name)).size, ui.toolCount);
assert.equal(catalog.length, ui.toolCount);
for (const name of [
  'kap_tab_detect',
  'kap_projection_preview',
  'kap_projection_apply',
  'kap_projection_list',
  'kap_projection_check',
  'kap_projection_update',
  'kap_projection_detach',
  'kap_export_formats',
  'kap_extension_tools',
  'kap_extension_invoke',
  'kap_scene_query',
  'kap_export_production',
  'kap_export_production_status',
  'kap_mechanism_physics_check',
]) {
  assert.ok(
    catalog.some((tool) => tool.name === name),
    name,
  );
}
for (const item of ui.files) {
  assert.equal(await hash(item.path), item.sha256, item.path);
}
assert.ok(
  !Object.keys(source.files).some(
    (name) => name.startsWith('src/vendor/ccx-writer/') || name === 'test/helpers/corel-cut-audit.mjs',
  ),
  'converter leaked into editor',
);
assert.ok(
  !(await stat(resolve(app, 'licenses/frontend/ccx-writer-ts')).catch(() => null)),
  'converter must be separate',
);
for (const file of [
  'KaPluginEditor.ico',
  'licenses/WebView2-LICENSE.txt',
  'licenses/frontend/clipper-lib/NOTICE.txt',
  'licenses/frontend/clipper-lib/BSL-1.0.txt',
  'licenses/frontend/clipper-lib/JSBN-LICENSE.txt',
  'licenses/frontend/stackblur-canvas/LICENSE-MIT.txt',
  'licenses/frontend/lcms-wasm/LittleCMS-LICENSE.txt',
  'docs/cmyk-export.md',
  'docs/releases/v' + version + '.md',
  'docs/extensions/README.md',
  'examples/packages/examples.board.kaext',
  'examples/packages/examples.projection.kaext',
  'docs/extensions/projection.md',
  'docs/images/projection.png',
  'sdk/index.d.ts',
  'cli/kap-ext.mjs',
  'docs/getting-started.md',
  'docs/mixed-stock-house.kaproj',
  'source/KaPluginEditor-source.zip',
  'static/index.html',
]) {
  assert.ok((await stat(resolve(app, file))).size > 0, file);
}
console.log(
  'Verified Windows app',
  version,
  ui.buildId,
  ui.files.length,
  'manifest files,',
  ui.toolCount,
  'tools',
);
