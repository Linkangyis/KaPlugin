import { defineConfig } from 'vite';
import { execFileSync } from 'node:child_process';
let buildId = 'dev';
try {
  buildId = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim() || buildId;
} catch {}
export default defineConfig({
  worker: { format: 'es' },
  define: { __KAP_BUILD_ID__: JSON.stringify(buildId) },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          pdf: ['jspdf'],
          geometry: ['polygon-clipping', 'clipper-lib'],
          zip: ['jszip'],
        },
      },
    },
  },
});
