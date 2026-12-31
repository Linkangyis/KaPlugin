import { createServer as createViteServer } from 'vite';
import { createServer as createHTTPServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

/** Each parallel browser test owns its dependency cache and an OS-assigned port.
 * Vite 7's server.listen({port: 0}) falls back to 5173, and separate Vite servers
 * must not commit different optimizer generations into node_modules/.vite/deps.
 */
export async function startBrowserTestServer(name: string, route: string, html: string) {
  const cacheDir = await mkdtemp(join(tmpdir(), `kap-vite-${name}-`));
  const http = createHTTPServer();
  const vite = await createViteServer({
    root: process.cwd(),
    configFile: false,
    cacheDir,
    logLevel: 'error',
    // Dynamic extension imports require Vite's injectQuery helper. Its client
    // opens a socket even on the test page. Use the same ephemeral HTTP port
    // for this connection and turn off file watching for isolated fixtures.
    appType: 'custom',
    server: { middlewareMode: true, watch: null, hmr: { server: http, overlay: false } },
    optimizeDeps: {
      noDiscovery: true,
      entries: [],
      include: [
        'three',
        'jszip',
        'jspdf',
        'clipper-lib',
        'polygon-clipping',
        'ajv',
        '@xmldom/xmldom',
        'semver/functions/satisfies',
        'semver/functions/valid',
      ],
    },
    plugins: [
      {
        name: `test-host-${name}`,
        configureServer(server) {
          server.middlewares.use(route, (_request, response) => {
            response.setHeader('content-type', 'text/html');
            response.end(html);
          });
        },
      },
    ],
  });
  http.on('request', vite.middlewares);
  await new Promise<void>((done, reject) => {
    http.once('error', reject);
    http.listen(0, '127.0.0.1', () => {
      http.off('error', reject);
      done();
    });
  });
  const address = http.address();
  if (!address || typeof address === 'string') {
    throw new Error('Test HTTP server did not receive a TCP port');
  }
  const origin = `http://127.0.0.1:${address.port}`;
  return {
    origin,
    url: origin + route,
    cacheDir,
    async close() {
      await vite.close();
      await new Promise<void>((done, reject) => http.close((error) => (error ? reject(error) : done())));
      const target = resolve(cacheDir);
      const parent = resolve(tmpdir());
      if (dirname(target) !== parent || !basename(target).startsWith('kap-vite-')) {
        throw new Error('Refusing to remove a cache outside the test-owned temporary directory');
      }
      await rm(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
    },
  };
}
