import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { TiffRgbTileWriter } from '../src/io/tiff';

const python = process.env.KAPLUGIN_TEST_PYTHON ?? 'python';
const pillow = spawnSync(python, ['-c', 'from PIL import Image'], { windowsHide: true });

function rgbaAt(x: number, y: number): number[] {
  return [(x * 7) % 256, (y * 13) % 256, (x * 3 + y * 9) % 256, x % 3 === 0 ? 0 : x % 3 === 1 ? 128 : 255];
}

async function sample(
  width: number,
  height: number,
  compression: 'deflate' | 'none',
  dpiX: number,
  dpiY: number,
): Promise<Blob> {
  const writer = new TiffRgbTileWriter({
    width,
    height,
    dpiX,
    dpiY,
    tileWidth: 16,
    tileHeight: 16,
    compression,
  });
  for (let y = 0; y < height; y += 16) {
    for (let x = 0; x < width; x += 16) {
      const w = Math.min(16, width - x);
      const h = Math.min(16, height - y);
      const rgba = new Uint8ClampedArray(w * h * 4);
      for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
          rgba.set(rgbaAt(x + i, y + j), (j * w + i) * 4);
        }
      }
      await writer.appendTile({ x, y, width: w, height: h, rgba });
      rgba.fill(0); // Input buffers can be reused without corrupting encoded tiles.
    }
  }
  const expectedSize = writer.byteLength;
  const blob = writer.finish();
  assert.equal(blob.size, expectedSize);
  assert.equal(blob.type, 'image/tiff');
  assert.throws(() => writer.finish(), /已经结束/);
  return blob;
}

test(
  'independent Pillow decoder reads Deflate/raw TIFF tiles, edge padding, fractional print DPI and every RGB pixel',
  {
    skip: pillow.status === 0 ? false : 'Python Pillow is required for the independent TIFF decoder check',
  },
  async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'kap-tiff-'));
    try {
      const cases = [
        { width: 35, height: 19, compression: 'deflate' as const, dpiX: 123.456789, dpiY: 234.567891 },
        { width: 35, height: 19, compression: 'none' as const, dpiX: 300, dpiY: 300 },
        {
          width: 7,
          height: 11,
          compression: 'deflate' as const,
          dpiX: (7 * 25.4) / 10,
          dpiY: (11 * 25.4) / 20,
        },
        { width: 7, height: 11, compression: 'none' as const, dpiX: 72, dpiY: 96 },
      ];
      const filenames: string[] = [];
      for (const [index, value] of cases.entries()) {
        const blob = await sample(value.width, value.height, value.compression, value.dpiX, value.dpiY);
        const filename = path.join(directory, `${index}.tif`);
        await writeFile(filename, Buffer.from(await blob.arrayBuffer()));
        filenames.push(filename);
      }
      const decoder = spawnSync(
        python,
        [
          '-c',
          `
import json, sys
from PIL import Image
results = []
for filename in sys.argv[1:]:
    with Image.open(filename) as im:
        tags = dict(im.tag_v2)
        im.load()
        results.append({"mode": im.mode, "size": im.size, "dpi": [float(tags[282]), float(tags[283])],
            "resolutionUnit": tags[296], "orientation": tags[274], "compression": tags[259],
            "tileSize": [tags[322], tags[323]], "bits": tags[258], "pixels": list(im.getdata())})
print(json.dumps(results))
`,
          ...filenames,
        ],
        { windowsHide: true, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 },
      );
      assert.equal(decoder.status, 0, decoder.stderr);
      const decoded = JSON.parse(decoder.stdout);
      for (const [index, expected] of cases.entries()) {
        const actual = decoded[index];
        assert.equal(actual.mode, 'RGB');
        assert.deepEqual(actual.size, [expected.width, expected.height]);
        assert.deepEqual(actual.bits, [8, 8, 8]);
        assert.deepEqual(actual.tileSize, [16, 16]);
        assert.equal(actual.orientation, 1);
        assert.equal(actual.resolutionUnit, 2);
        assert.equal(actual.compression, expected.compression === 'deflate' ? 8 : 1);
        assert.ok(Math.abs(actual.dpi[0] - expected.dpiX) < 0.000001);
        assert.ok(Math.abs(actual.dpi[1] - expected.dpiY) < 0.000001);
        for (let y = 0; y < expected.height; y++) {
          for (let x = 0; x < expected.width; x++) {
            const color = rgbaAt(x, y);
            const rgb = color
              .slice(0, 3)
              .map((value) => Math.round((value * color[3] + 255 * (255 - color[3])) / 255));
            assert.deepEqual(actual.pixels[y * expected.width + x], rgb, `${index} pixel ${x},${y}`);
          }
        }
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test('TIFF rejects invalid metadata, incomplete or out-of-order tiles and classic TIFF overflow', async () => {
  assert.throws(() => new TiffRgbTileWriter({ width: 0, height: 20, dpiX: 300 }), /宽度/);
  assert.throws(() => new TiffRgbTileWriter({ width: 20, height: 20, dpiX: NaN }), /DPI/);
  assert.throws(() => new TiffRgbTileWriter({ width: 20, height: 20, dpiX: 300, tileWidth: 15 }), /16/);
  assert.throws(
    () => new TiffRgbTileWriter({ width: 100_000, height: 100_000, dpiX: 300, compression: 'none' }),
    /4 GiB/,
  );
  assert.throws(
    () =>
      new TiffRgbTileWriter({
        width: 0xffffffff,
        height: 0xffffffff,
        dpiX: 300,
        tileWidth: 16,
        tileHeight: 16,
      }),
    /4 GiB/,
  );
  assert.throws(
    () => new TiffRgbTileWriter({ width: 16, height: 16, dpiX: 300, tileWidth: 16384, tileHeight: 16384 }),
    /分块过大/,
  );
  const writer = new TiffRgbTileWriter({ width: 17, height: 16, dpiX: 300, tileWidth: 16, tileHeight: 16 });
  const tile = { x: 0, y: 0, width: 16, height: 16, rgba: new Uint8Array(16 * 16 * 4) };
  assert.throws(() => writer.finish(), /不完整/);
  await assert.rejects(writer.appendTile({ ...tile, x: 16 }), /顺序或尺寸/);
  await assert.rejects(writer.appendTile({ ...tile, rgba: new Uint8Array(4) }), /数据长度/);
  const pending = writer.appendTile(tile);
  await assert.rejects(writer.appendTile(tile), /顺序写入/);
  assert.throws(() => writer.finish(), /还在写入/);
  await pending;
  assert.throws(() => writer.finish(), /不完整/);
  writer.dispose();
  await assert.rejects(writer.appendTile(tile), /已经结束/);
});

test('TIFF stores compressed tile Blobs instead of image-sized retained RGBA arrays', async () => {
  const writer = new TiffRgbTileWriter({
    width: 2048,
    height: 2048,
    dpiX: 300,
    tileWidth: 512,
    tileHeight: 512,
  });
  const rgba = new Uint8Array(512 * 512 * 4).fill(255);
  for (let y = 0; y < 2048; y += 512) {
    for (let x = 0; x < 2048; x += 512) {
      await writer.appendTile({ x, y, width: 512, height: 512, rgba });
    }
  }
  const blob = writer.finish();
  assert.ok(blob.size < 30_000, `white 2048-square sheet should compress well, received ${blob.size}`);
  assert.equal(writer.compression, 'deflate');
});
