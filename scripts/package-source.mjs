import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import JSZip from 'jszip';

/** Include corresponding sources and build instructions for the base editor. */
export async function packageSource(root, destination) {
  const zip = new JSZip();
  const files = [];
  async function add(relative) {
    const absolute = path.join(root, relative);
    const stat = await fs.stat(absolute);
    if (stat.isDirectory()) {
      for (const entry of await fs.readdir(absolute)) {
        await add(relative + '/' + entry);
      }
      return;
    }
    if (
      relative !== 'backApp/vendor-webview2/WebView2Loader.dll' &&
      (/(?:\.exe|\.dll|\.syso|\.log|\.test|\.previous-[^/]+)$/i.test(relative) ||
        /(?:^|\/)(?:node_modules|test-output|\.artifacts)\//.test(relative) ||
        /-report\.json$/.test(relative))
    ) {
      return;
    }
    const bytes = await fs.readFile(absolute);
    zip.file(relative, bytes);
    files.push({
      path: relative,
      bytes: bytes.length,
      sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    });
  }
  for (const name of [
    'src',
    'scripts',
    'test',
    'sdk',
    'cli',
    'public',
    'assets/branding',
    'backApp/cmd',
    'backApp/internal',
    'backApp/go.mod',
    'backApp/go.sum',
    'backApp/build.ps1',
    'backApp/smoke.ps1',
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'vite.config.ts',
    'eslint.config.mjs',
    '.prettierrc.json',
    '.prettierignore',
    '.editorconfig',
    '.clang-format',
    'AGENTS.md',
    'index.html',
    'README.md',
    'LICENSE',
    'LICENSING.md',
  ]) {
    await add(name);
  }
  for (const name of [
    'backApp/vendor-webview2',
    'backApp/testdata',
    'docs',
    'examples',
    'CHANGELOG.md',
    '.gitattributes',
    '.github/workflows',
  ]) {
    await add(name);
  }
  const readme =
    'KaPlugin Editor build source\nSee docs/development.md for tooling, and LICENSE and LICENSING.md for terms. Optional extensions are distributed independently.\n';
  zip.file('SOURCE-README.txt', readme);
  zip.file('SOURCE-MANIFEST.json', JSON.stringify({ builtAt: new Date().toISOString(), files }, null, 2));
  const folder = path.join(destination, 'source');
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(
    path.join(folder, 'KaPluginEditor-source.zip'),
    await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } }),
  );
  await fs.writeFile(path.join(folder, 'README.txt'), readme);
  return { path: 'source/KaPluginEditor-source.zip', fileCount: files.length };
}
