#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { watch } from 'node:fs';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { build } from 'esbuild';
import JSZip from 'jszip';
import Ajv from 'ajv';
import semver from 'semver';
const [cmd, value, ...more] = process.argv.slice(2);
const here = path.dirname(fileURLToPath(import.meta.url));
const hash = (b) => crypto.createHash('sha256').update(b).digest('hex');
const json = async (f) => JSON.parse(await fs.readFile(f, 'utf8'));
const write = async (f, body) => fs.writeFile(f, body, { flag: 'wx' });
const keyfile = process.env.KA_SIGN_KEY;
if (cmd === 'create') {
  if (!/^[a-z][a-z0-9-]{0,30}$/.test(value)) {
    throw Error('Use a lowercase name');
  }
  await fs.mkdir(value);
  process.chdir(value);
  await fs.mkdir('src');
  await write(
    'extension.json',
    JSON.stringify(
      {
        id: 'local.' + value,
        name: value,
        publisher: 'local',
        version: '1.0.0',
        license: 'MIT',
        engines: { kaplugin: '^0.2.0', api: '^1.0.0' },
        permissions: ['ui.contribute'],
        main: 'dist/extension.js',
        contributes: {
          commands: [{ id: 'hello', title: 'Hello ' + value }],
          menus: [{ command: 'hello', location: 'menubar.extensions' }],
        },
      },
      null,
      2,
    ),
  );
  await write(
    'src/index.ts',
    "import {defineExtension} from '@kaplugin/sdk'\nexport default defineExtension({activate(ctx){ctx.commands.register('hello',()=>ctx.window.message('Hello!'))}})\n",
  );
  await write(
    'package.json',
    JSON.stringify(
      {
        name: value,
        private: true,
        type: 'module',
        devDependencies: { '@kaplugin/sdk': 'file:' + path.resolve(here, '../sdk').replaceAll('\\', '/') },
      },
      null,
      2,
    ),
  );
  console.log('Created', value);
} else if (cmd === 'keygen') {
  const pair = crypto.generateKeyPairSync('ed25519');
  if (!value) {
    throw Error('Specify a private key path outside the plugin folder');
  }
  await fs.writeFile(value, pair.privateKey.export({ format: 'pem', type: 'pkcs8' }), {
    flag: 'wx',
    mode: 0o600,
  });
  console.log(
    'Public fingerprint',
    hash(pair.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32)),
  );
} else {
  if (!['test', 'validate', 'install', 'dev', 'package'].includes(cmd)) {
    throw Error('kap-ext create | dev | validate | test | package | install | keygen');
  }
  const dir = path.resolve(value || '.');
  async function pack() {
    const manifest = await json(path.join(dir, 'extension.json'));
    const schema = await json(path.join(here, 'extension.schema.json'));
    const validator = new Ajv({ strict: false, strictNumbers: true }).compile(schema);
    if (!validator(manifest) || !semver.valid(manifest.version)) {
      throw Error(JSON.stringify(validator.errors) || 'invalid version');
    }
    const native = manifest.contributes.nativeTools ?? [];
    if (
      native.length &&
      (!manifest.main ||
        !manifest.permissions.includes('native.run') ||
        new Set(native.map((t) => t.id)).size !== native.length)
    ) {
      throw Error('Native programs require main, native.run and unique IDs');
    }
    for (const t of native) {
      const files = [t.executable, ...(t.files ?? [])];
      if (
        new Set(files.map((name) => name.toLowerCase())).size !== files.length ||
        files.some(
          (name) =>
            !manifest.files?.includes(name) ||
            name
              .split('/')
              .some((s) => s.endsWith('.') || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)),
        ) ||
        t.args?.some((s) => s.includes('\0'))
      ) {
        throw Error('Invalid native tool resources ' + t.id);
      }
    }
    const templates = manifest.contributes.tutorialTemplates ?? [];
    if (templates.length) {
      if (
        !manifest.main ||
        !['production.write', 'project.read'].every((p) => manifest.permissions.includes(p))
      ) {
        throw Error('Tutorial templates require main, production.write and project.read');
      }
      if (new Set(templates.map((t) => t.id)).size !== templates.length) {
        throw Error('Duplicate tutorial template ID');
      }
      for (const t of templates) {
        const params = t.parameters ?? [];
        if (
          new Set(t.papers.map((p) => p.id)).size !== t.papers.length ||
          t.papers.some((p) => ['prototype', 'constructor', '__proto__'].includes(p.id)) ||
          t.command !== undefined ||
          t.html !== undefined ||
          new Set(params.map((p) => p.id)).size !== params.length
        ) {
          throw Error('Invalid tutorial template ' + t.id);
        }
        for (const p of params) {
          if (
            p.type === 'select' &&
            (!p.choices?.some((v) => v.value === p.default) ||
              new Set(p.choices.map((v) => v.value)).size !== p.choices.length)
          ) {
            throw Error('Invalid choices ' + p.id);
          }
          if (
            typeof p.default !== (['text', 'color', 'select'].includes(p.type) ? 'string' : p.type) ||
            (p.type === 'number' && (p.default < p.min || p.default > p.max)) ||
            (p.type === 'color' && !/^#[\da-f]{6}$/i.test(p.default))
          ) {
            throw Error('Invalid default ' + p.id);
          }
        }
      }
    }
    const commandIds = new Set((manifest.contributes.commands || []).map((c) => c.id));
    for (const menu of manifest.contributes.menus ?? []) {
      if (!manifest.permissions.includes('ui.contribute')) {
        throw Error('Menu requires ui.contribute');
      }
      if (!commandIds.has(menu.command)) {
        throw Error('Unknown menu command ' + menu.command);
      }
    }
    for (const importer of manifest.contributes.importers ?? []) {
      if (!manifest.permissions.includes('files.import')) {
        throw Error('Importer requires files.import');
      }
      if (!commandIds.has(importer.command)) {
        throw Error('Unknown importer command ' + importer.command);
      }
    }
    const files = { 'extension.json': Buffer.from(JSON.stringify(manifest, null, 2)) };
    if (manifest.main) {
      if (manifest.main !== 'dist/extension.js') {
        throw Error('CLI expects main=dist/extension.js');
      }
      const result = await build({
        absWorkingDir: dir,
        entryPoints: ['src/index.ts'],
        bundle: true,
        write: false,
        platform: 'browser',
        format: manifest.moduleFormat ?? 'cjs',
        external: ['module', 'node:*'],
        target: 'es2022',
        alias: { '@kaplugin/sdk': path.resolve(here, 'sdk.js') },
      });
      files[manifest.main] = result.outputFiles[0].contents;
    }
    for (const name of [
      ...(manifest.files || []),
      ...(manifest.contributes.views || []).flatMap((v) => (v.html ? [v.html] : [])),
    ]) {
      if (
        !/^[\w.-]+(\/[\w.-]+)*$/.test(name) ||
        name.split('/').some((p) => p === '..' || p === '.' || p === '__proto__') ||
        ['extension.json', 'signature.json'].includes(name)
      ) {
        throw Error('Invalid path ' + name);
      }
      const file = await fs.realpath(path.join(dir, name));
      if (!file.startsWith((await fs.realpath(dir)) + path.sep)) {
        throw Error('Outside package');
      }
      files[name] = await fs.readFile(file);
    }
    const zip = new JSZip();
    const hashes = {};
    for (const name of Object.keys(files).sort()) {
      zip.file(name, files[name]);
      hashes[name] = hash(files[name]);
    }
    let signer = '';
    if (keyfile) {
      const key = crypto.createPrivateKey(await fs.readFile(keyfile));
      const pub = crypto.createPublicKey(key).export({ type: 'spki', format: 'der' }).subarray(-32);
      signer = hash(pub);
      zip.file(
        'signature.json',
        JSON.stringify({
          publicKey: pub.toString('base64'),
          signature: crypto.sign(null, Buffer.from(JSON.stringify(hashes)), key).toString('base64'),
        }),
      );
    }
    if (cmd === 'test' || cmd === 'validate') {
      if (cmd === 'test') {
        const tests = await fs.readdir(path.join(dir, 'test')).catch(() => []);
        if (tests.length) {
          execFileSync(process.execPath, ['--test', ...tests.map((n) => 'test/' + n)], {
            cwd: dir,
            stdio: 'inherit',
          });
        }
        for (const arr of Object.values(manifest.contributes)) {
          for (const i of arr) {
            if (i.command && !commandIds.has(i.command)) {
              throw Error('Unknown command ' + i.command);
            }
          }
        }
      }
      console.log('Validated', manifest.id);
      return;
    }
    const buf = await zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
    const target =
      cmd === 'package'
        ? path.resolve(more[0] || dir)
        : path.resolve(
            more[0] ||
              process.env.KA_EXTENSION_DEV ||
              path.join(process.env.LOCALAPPDATA || '.', 'KaPluginEditor', 'extension-dev'),
          );
    await fs.mkdir(target, { recursive: true });
    const filename = path.join(target, manifest.id + '.kaext');
    const temp = filename + '.' + crypto.randomUUID() + '.tmp';
    await write(temp, buf);
    if (cmd === 'dev') {
      await fs.rename(temp, filename);
    } else {
      try {
        await fs.copyFile(temp, filename, 1);
      } finally {
        await fs.unlink(temp);
      }
    }
    console.log(JSON.stringify({ filename, sha256: hash(buf), signer }));
    if (cmd === 'install' || cmd === 'dev') {
      console.log('扩展中心 → 设置 → 扫描开发目录，确认权限。');
    }
  }
  await pack();
  if (cmd === 'dev') {
    let timer;
    watch(dir, { recursive: true }, (_, name) => {
      if (!name || name.includes('node_modules') || /\.(kaext|tmp)$/.test(name)) {
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => pack().catch(console.error), 160);
    });
  }
}
