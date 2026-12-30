import fs from 'node:fs/promises';
import { resolve, relative, join, extname } from 'node:path';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';

export async function distInventory(
  directory = resolve('dist'),
): Promise<{ path: string; bytes: number; sha256: string }[]> {
  const rows: { path: string; bytes: number; sha256: string }[] = [];
  for (const entry of (await fs.readdir(directory, { withFileTypes: true })).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      rows.push(...(await distInventory(path)));
    } else if (entry.isFile()) {
      const bytes = await fs.readFile(path);
      rows.push({
        path: relative(process.cwd(), path).replaceAll('\\', '/'),
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      });
    }
  }
  return rows;
}

/** Serve the already-built application unchanged; never launch Vite or rewrite a bundle. */
export async function startG1DistServer() {
  const root = resolve('dist');
  const requests: { at: string; path: string }[] = [];
  const manifest = await distInventory(root);
  const server = createServer((request, response) => {
    void (async () => {
      const path = decodeURIComponent(new URL(request.url ?? '/', 'http://127.0.0.1').pathname);
      requests.push({ at: new Date().toISOString(), path });
      const target = resolve(root, '.' + (path === '/' ? '/index.html' : path));
      if (target !== root && !target.startsWith(root + '\\') && !target.startsWith(root + '/')) {
        response.statusCode = 403;
        response.end();
        return;
      }
      const mime: Record<string, string> = {
        '.html': 'text/html;charset=utf-8',
        '.js': 'application/javascript',
        '.css': 'text/css',
        '.json': 'application/json',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.woff2': 'font/woff2',
        '.wasm': 'application/wasm',
      };
      try {
        const bytes = await fs.readFile(target);
        response.setHeader('content-type', mime[extname(target)] ?? 'application/octet-stream');
        response.setHeader('cache-control', 'no-store');
        response.end(bytes);
      } catch {
        response.statusCode = 404;
        response.end();
      }
    })().catch((error) => {
      response.statusCode = 500;
      response.end(String(error));
    });
  });
  await new Promise<void>((done, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      done();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('No owned loopback port');
  }
  const origin = `http://127.0.0.1:${address.port}`;
  return {
    origin,
    url: origin + '/',
    manifest,
    requests,
    async close() {
      await new Promise<void>((done, reject) => server.close((error) => (error ? reject(error) : done())));
    },
  };
}
