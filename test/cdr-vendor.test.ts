import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { build } from 'vite';
import { chromium } from 'playwright';
import { convertSvg, type BrowserConvertOptions } from '../src/vendor/ccx-writer/browser';
import { convertSvg as upstreamConvertSvg } from '../src/vendor/ccx-writer/upstream/src/index';

const options: BrowserConvertOptions = { pack: true, pageSize: { width: 420, height: 297, unit: 'mm' } };
const fixture = readFileSync(new URL('../src/vendor/ccx-writer/upstream/test/fixtures/CUT.svg', import.meta.url), 'utf8');
const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="80mm" viewBox="0 0 100 80">${body}</svg>`;
const inputs = [
  fixture,
  svg('<path fill="none" stroke="#d32d2d" stroke-width="0.01" d="M10 20h30v40h-30z M15 25v8h12v-8z"/>'),
  svg('<g transform="translate(2 3) rotate(15 40 30)"><circle cx="40" cy="30" r="7.25" fill="none" stroke="red" stroke-width="0.01"/><path d="M10 10C20 10 20 20 30 20Q50 40 70 10" fill="none" stroke="black"/></g>'),
  svg('<g xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" inkscape:groupmode="layer" inkscape:label="刀线与插槽"><rect x="10" y="20" width="30" height="40" fill="none" stroke="#d32d2d" stroke-width=".01"/></g>'),
];

test('browser CDR adapter preserves complete original packed bytes for physical sheets and curves', () => {
  for (const source of inputs) for (const [width, height] of [[420, 297], [300, 600], [100, 80]]) {
    const params: BrowserConvertOptions = { pack: true, pageSize: { width, height, unit: 'mm' } };
    const result = convertSvg(source, params);
    assert.ok(result instanceof Uint8Array);
    assert.deepEqual(Buffer.from(result), upstreamConvertSvg(source, params));
    assert.equal(Buffer.from(result).toString('ascii', 0, 4), 'RIFF');
    assert.equal(Buffer.from(result).toString('ascii', 8, 12), 'CDRX');
  }
});

function chunks(bytes: Buffer, start: number) {
  const result: { id: string; data: Buffer }[] = [];
  for (let at = start; at < bytes.length;) {
    assert.ok(at + 8 <= bytes.length);
    const size = bytes.readUInt32LE(at + 4);
    assert.ok(at + 8 + size <= bytes.length);
    result.push({ id: bytes.toString('ascii', at, at + 4), data: bytes.subarray(at + 8, at + 8 + size) });
    at += 8 + size + (size & 1);
  }
  return result;
}

test('independent binary reader verifies sheet metadata and physical cut-path positions', () => {
  const bytes = Buffer.from(convertSvg(inputs[1], options));
  assert.equal(bytes.readUInt32LE(4) + 8, bytes.length);
  const packed = chunks(bytes, 12).find(chunk => chunk.id === 'pack')!.data;
  const decoded = inflateSync(packed.subarray(12));
  assert.equal(decoded.length, packed.readUInt32LE(0));
  const page = chunks(decoded, 0).find(chunk => chunk.id === 'page')!.data;
  const commands: { code: number; tags: Map<number, Buffer> }[] = [];
  for (let at = 0; at < page.length;) {
    let size = page.readInt16LE(at), base = at + 2;
    if (size < 0) { size = page.readInt32LE(base); base += 4; }
    const code = page.readUInt16LE(base), tags = new Map<number, Buffer>();
    if ([9, 11, 13, 66, 67].includes(code)) for (let p = base + 2; p < at + size && page[p] !== 255;) {
      const length = page.readUInt16LE(p + 1);
      assert.ok(length >= 3);
      tags.set(page[p], page.subarray(p + 3, p + length)); p += length;
    }
    commands.push({ code, tags }); at += size;
  }
  const dimensions = commands.find(command => command.code === 9)!.tags.get(4)!;
  assert.deepEqual([dimensions.readInt32LE(0), dimensions.readInt32LE(4)], [4200000, 2970000]);
  assert.equal(commands.some(command => command.code === 66), false, 'compatibility curves are retained');
  const curve = commands.find(command => command.code === 67)!.tags.get(2)!;
  const count = curve.readUInt16LE(0), points = Array.from({ length: count }, (_, i) => [curve.readInt32LE(2 + i * 8), curve.readInt32LE(6 + i * 8)]);
  const topLeftRelative = points.map(([x, y]) => [(x + 2100000) / 10000, (1485000 - y) / 10000]);
  assert.deepEqual(topLeftRelative.slice(0, 5), [[10, 20], [40, 20], [40, 60], [10, 60], [10, 20]]);
  assert.ok(topLeftRelative.some(([x, y]) => x === 15 && y === 25), 'internal cutout is present');
});

test('CDR browser adapter rejects invalid physical pages and unsupported artwork explicitly', () => {
  for (const width of [0, -1, NaN, Infinity]) assert.throws(() => convertSvg(inputs[0], { ...options, pageSize: { ...options.pageSize, width } }));
  assert.throws(() => convertSvg(svg('<image href="https://example.invalid/hidden.png" width="10" height="10"/>'), options));
  assert.throws(() => convertSvg(svg('<text x="2" y="3">not outlines</text>'), options));
});

test('production browser bundle writes original CDR bytes offline without Node globals', async () => {
  const bundled = await build({ configFile: false, logLevel: 'silent', build: {
    write: false, emptyOutDir: false, copyPublicDir: false,
    lib: { entry: fileURLToPath(new URL('../src/vendor/ccx-writer/browser.ts', import.meta.url)), name: 'CcxWriter', formats: ['iife'] },
    minify: 'esbuild',
  } });
  const output = (Array.isArray(bundled) ? bundled[0] : bundled) as { output: { type: string; code?: string }[] };
  const code = output.output.find(chunk => chunk.type === 'chunk')!.code!;
  assert.ok(code.length > 1000);
  assert.doesNotMatch(code, /__vite-browser-external|require\(["']node:/);
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage(), requests: string[] = [], errors: string[] = [];
    await page.route('**/*', route => { requests.push(route.request().url()); return route.abort(); });
    page.on('pageerror', error => errors.push(error.message));
    await page.setContent('<!doctype html><html><body>Offline CDR converter verification</body></html>');
    await page.addScriptTag({ content: code });
    const result = await page.evaluate(({ sources, params }) => {
      const scope = window as any;
      return { nodeGlobals: ['Buffer', 'process', 'require'].filter(name => name in scope),
        bytes: sources.map(source => Array.from(scope.CcxWriter.convertSvg(source, params) as Uint8Array)) };
    }, { sources: inputs, params: options });
    assert.deepEqual(result.nodeGlobals, []);
    for (let i = 0; i < inputs.length; i++) assert.deepEqual(Buffer.from(result.bytes[i]), upstreamConvertSvg(inputs[i], options));
    assert.deepEqual(requests, []); assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
