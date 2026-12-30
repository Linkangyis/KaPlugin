import { readdir, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const dir = path.resolve(process.argv[2] || 'tmp/examples');
await mkdir(dir, { recursive: true });
const stage = path.resolve('tmp', 'example-build-' + Date.now());
for (const example of await readdir('examples/extensions', { withFileTypes: true })) {
  if (!example.isDirectory()) {
    continue;
  }
  const project = 'examples/extensions/' + example.name;
  for (const action of process.argv.includes('--pack-only') ? ['package'] : ['test', 'package']) {
    execFileSync(process.execPath, ['cli/kap-ext.mjs', action, project, stage], {
      stdio: 'inherit',
      env: { ...process.env, KA_SIGN_KEY: '' },
    });
  }
}
for (const file of await readdir(stage)) {
  await rename(path.join(stage, file), path.join(dir, file));
}
