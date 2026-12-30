import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { packageSource } from './package-source.mjs';
const root = process.cwd();
const destination = path.resolve(process.argv[2] || 'D:/XListCom/KaPluginUserApp');
const portableDir = path.join(root, 'tmp', 'portable', 'KaPluginEditor');
const portable = destination === portableDir;
const allowed = ['D:/XListCom/KaPluginUserApp', path.join(root, 'release'), portableDir].map((p) =>
  path.resolve(p).toLowerCase(),
);
if (!allowed.includes(destination.toLowerCase())) {
  throw new Error('Publish destination must be the approved app folder or project release staging.');
}
await fs.access(path.join(root, 'dist', 'index.html'));
await fs.access(path.join(root, 'public', 'tool-catalog.json'));
await fs.mkdir(destination, { recursive: true });
await fs.cp(path.join(root, 'dist'), path.join(destination, 'static'), { recursive: true, force: true });
await fs.mkdir(path.join(destination, 'docs'), { recursive: true });
for (const name of [
  'gear-mechanism-design.md',
  'gear-mechanism-acceptance.md',
  'gear-mechanism-g1-progress.md',
  'floating-physics-energy-audit.md',
  'gear-release-status.md',
]) {
  await fs.copyFile(path.join(root, 'docs', name), path.join(destination, 'docs', name));
}
for (const name of ['cdr-export.md', 'cdr-export-validation.json']) {
  await fs.copyFile(path.join(root, 'docs', name), path.join(destination, 'docs', name));
}
for (const name of [
  'physics-contact-fix.md',
  'physics-contact-validation.json',
  'physics-numerical-probes.md',
]) {
  await fs.copyFile(path.join(root, 'docs', name), path.join(destination, 'docs', name));
}
for (const name of [
  'production-art-files.md',
  'production-art-files-validation.json',
  'idle-memory.md',
  'idle-memory-validation.json',
  'normal-maps.md',
  'multiple-stocks.md',
  'image-export.md',
  'diagnostic-logs.md',
  'large-geometry-validation.md',
  'webview-crash-diagnostics.json',
  'real-materials.md',
  'battlefield-materials.md',
  'video-export.md',
  'video-native-acceptance.json',
  'user-guide.md',
  'production-workflow.md',
  'mcp-workflow.md',
  'mcp-tool-index.md',
  'desktop.md',
  'production-exports.md',
  'cmyk-export.md',
  'export-save-acceptance.json',
  'production-preflight.md',
  'production-preflight-acceptance.json',
  'physics-check.md',
  'physics-compound-validation.json',
  'physics-production-audit.md',
  'physics-production-audit.json',
  'core-api.md',
  'render-api.md',
  'reference-integrity.json',
  'acceptance-report.md',
]) {
  try {
    await fs.copyFile(path.join(root, 'docs', name), path.join(destination, 'docs', name));
  } catch (e) {
    if (e.code !== 'ENOENT') {
      throw e;
    }
  }
}
try {
  await fs.copyFile(path.join(root, 'README.md'), path.join(destination, 'README.md'));
} catch (e) {
  if (e.code !== 'ENOENT') {
    throw e;
  }
}
await fs.cp(path.join(root, 'examples'), path.join(destination, 'examples'), {
  recursive: true,
  force: true,
});
execFileSync(
  process.execPath,
  ['scripts/package-examples.mjs', path.join(destination, 'examples', 'packages')],
  { cwd: root, windowsHide: true },
);
for (const name of [
  'sdk',
  'cli',
  'docs/extensions',
  'LICENSE',
  'LICENSING.md',
  'CHANGELOG.md',
  'docs/README.md',
  'docs/getting-started.md',
  'docs/development.md',
  'docs/ui-components.md',
  'docs/mcp.md',
  'docs/images',
  'docs/releases',
  'docs/mixed-stock-house.kaproj',
  'docs/gear-prototype-calibration.md',
  'assets/branding/sizes/icon-128.png',
]) {
  await fs.cp(path.join(root, name), path.join(destination, name), { recursive: true, force: true });
}
const lock = JSON.parse(await fs.readFile(path.join(root, 'package-lock.json'), 'utf8'));
const notices = [];
for (const [relative, info] of Object.entries(lock.packages || {})) {
  if (!relative.startsWith('node_modules/') || (info.dev && relative !== 'node_modules/lcms-wasm')) {
    continue;
  }
  const folder = path.join(root, relative);
  const name = relative.split('node_modules/').at(-1);
  const licenseDir = path.join(destination, 'licenses', 'frontend', name.replaceAll('/', '_'));
  let entries;
  try {
    entries = await fs.readdir(folder, { withFileTypes: true });
  } catch {
    continue;
  }
  const licenseFiles = entries.filter(
    (e) => e.isFile() && /^(LICEN[CS]E|COPYING|NOTICE)([.-]|$)/i.test(e.name),
  );
  if (licenseFiles.length) {
    await fs.mkdir(licenseDir, { recursive: true });
    for (const file of licenseFiles) {
      await fs.copyFile(path.join(folder, file.name), path.join(licenseDir, file.name));
    }
  }
  const files = licenseFiles.map((f) => 'licenses/frontend/' + name.replaceAll('/', '_') + '/' + f.name);
  // Some npm packages publish their notice only in a README or a source header.
  if (!files.length && ['isarray', 'splaytree'].includes(name)) {
    const readme = entries.find((e) => /^readme\.md$/i.test(e.name));
    if (!readme) {
      throw Error('Missing license-bearing readme for ' + name);
    }
    await fs.mkdir(licenseDir, { recursive: true });
    await fs.copyFile(path.join(folder, readme.name), path.join(licenseDir, readme.name));
    files.push('licenses/frontend/' + name + '/' + readme.name);
  }
  if (name === 'lcms-wasm') {
    const notice = 'LittleCMS-LICENSE.txt';
    await fs.mkdir(licenseDir, { recursive: true });
    await fs.copyFile(path.join(root, 'scripts/notices', notice), path.join(licenseDir, notice));
    files.push('licenses/frontend/lcms-wasm/' + notice);
  }
  if (name === 'clipper-lib') {
    await fs.mkdir(licenseDir, { recursive: true });
    for (const file of ['BSL-1.0.txt', 'JSBN-LICENSE.txt']) {
      await fs.copyFile(path.join(root, 'scripts/notices', file), path.join(licenseDir, file));
      files.push('licenses/frontend/' + name + '/' + file);
    }
    const source = await fs.readFile(path.join(folder, 'clipper.js'), 'utf8');
    const header = source.split(/^\(function\s*\(\)/m)[0];
    if (!header.includes('Angus Johnson') || header.length === source.length) {
      throw Error('Missing Clipper copyright notices');
    }
    await fs.writeFile(path.join(licenseDir, 'NOTICE.txt'), header);
    files.push('licenses/frontend/' + name + '/NOTICE.txt');
  }
  // Distribute the exact unmodified MPL component source alongside its bundled worker.
  if (name === 'mediabunny') {
    await fs.cp(path.join(folder, 'src'), path.join(licenseDir, 'src'), { recursive: true, force: true });
    await fs.copyFile(path.join(folder, 'package.json'), path.join(licenseDir, 'package.json'));
    files.push('licenses/frontend/mediabunny/src');
  }
  notices.push({
    name,
    version: info.version,
    license: name === 'clipper-lib' ? 'BSL-1.0 and JSBN notice' : info.license || 'see package license',
    files,
  });
}
await fs.writeFile(
  path.join(destination, 'THIRD_PARTY_NOTICES.md'),
  '# Third-party front-end dependencies\n\n' +
    notices
      .map((n) => `- ${n.name} ${n.version} — ${n.license}${n.files.length ? '; ' + n.files.join(', ') : ''}`)
      .join('\n') +
    '\n\nPoly Haven texture assets — CC0-1.0. Original asset maps are bundled offline; source authors, URLs and checksums are in static/materials/polyhaven/sources.json, with license details in static/materials/polyhaven/LICENSE.txt. No endorsement by Poly Haven is implied.\n\nNative dependency notices are in licenses/.\n',
);
const catalog = JSON.parse(await fs.readFile(path.join(destination, 'static', 'tool-catalog.json'), 'utf8'));
await fs.appendFile(
  path.join(destination, 'THIRD_PARTY_NOTICES.md'),
  '\nOptional extensions are distributed separately. See LICENSING.md.\n',
);
const sourceBundle = await packageSource(root, destination);
const command = portable
  ? String.raw`C:\KaPluginEditor\KaPluginEditor.exe`
  : path.join(destination, 'KaPluginEditor.exe');
await fs.writeFile(
  path.join(destination, 'mcp-config.toml'),
  `[mcp_servers.kaplugin_editor]\ncommand = '${command}'\nargs = ['--mcp']\n`,
);
const digest = async (name) => {
  const bytes = await fs.readFile(path.join(destination, name));
  return { path: name, bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
};
const staticPaths = [];
async function collectStatic(relative) {
  for (const entry of await fs.readdir(path.join(root, 'dist', relative), { withFileTypes: true })) {
    const name = path.posix.join(relative, entry.name);
    if (entry.isDirectory()) {
      await collectStatic(name);
    } else {
      staticPaths.push('static/' + name);
    }
  }
}
await collectStatic('');
const files = await Promise.all(
  [
    ...staticPaths,
    'LICENSE',
    'LICENSING.md',
    'THIRD_PARTY_NOTICES.md',
    'mcp-config.toml',
    sourceBundle.path,
    'docs/gear-release-status.md',
    'docs/releases/v' + lock.version + '.md',
  ].map(digest),
);
const buildId = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
await fs.writeFile(
  path.join(destination, 'frontend-manifest.json'),
  JSON.stringify(
    {
      app: 'KaPlugin Editor',
      version: lock.version,
      buildId,
      builtAt: new Date().toISOString(),
      toolCount: catalog.length,
      sourceRoot: portable ? 'source/KaPluginEditor-source.zip' : root,
      files,
    },
    null,
    2,
  ),
);
console.log(`Packaged ${catalog.length} tools and offline frontend at ${destination}`);
