import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { createProject } from '../src/core/defaults';
import { rectangle } from '../src/core/geometry';
import type { Asset, Part } from '../src/core/types';
import { createValidationDemo } from '../src/io/validation-demo';
import { DEFAULT_MANUFACTURING, packSheets } from '../src/manufacturing/model';
import {
  effectiveTextureDpi,
  inspectImageAsset,
  inspectReadiness,
} from '../src/manufacturing/readiness-inspection';

function project(count = 1) {
  const p = createProject('印前验证');
  p.manufacturing = { ...DEFAULT_MANUFACTURING };
  p.parts = Array.from({ length: count }, (_, i): Part => ({
    id: `p${i}`,
    code: `P${i + 1}`,
    name: `纸片${i + 1}`,
    outline: rectangle(0, 0, 25.4, 50.8),
    holes: [],
    thickness: 2,
    position: [i * 40, 0, 0],
    rotation: [0, 0, 0],
    materialId: p.materials[0].id,
    moduleId: null,
    visible: true,
    locked: false,
    notes: '',
  }));
  p.steps = p.parts.map((part) => ({
    id: `step-${part.id}`,
    name: `安装${part.code}`,
    partIds: [part.id],
    direction: [0, 1, 0],
    distance: 20,
    duration: 2,
    notes: '',
    cameraId: null,
  }));
  p.layout = packSheets(p);
  return p;
}
function asset(mime: string, bytes: Uint8Array, id = 'image'): Asset {
  return {
    id,
    name: '印刷图',
    mime,
    dataUrl: `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`,
  };
}
function png(width: number, height: number) {
  const crc = (data: Buffer) => {
    let value = -1;
    for (const byte of data) {
      value ^= byte;
      for (let j = 0; j < 8; j++) {
        value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
      }
    }
    return (value ^ -1) >>> 0;
  };
  const chunk = (kind: string, body: Buffer) => {
    const data = Buffer.concat([Buffer.from(kind), body]);
    const length = Buffer.alloc(4);
    const checksum = Buffer.alloc(4);
    length.writeUInt32BE(body.length);
    checksum.writeUInt32BE(crc(data));
    return Buffer.concat([length, data, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.alloc((width * 3 + 1) * height, 0))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const JPEG =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAEAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDlaKKK8M9U/9k=';
const WEBP = 'UklGRjYAAABXRUJQVlA4ICoAAACQAQCdASoIAAQAAUAmJaACdLoAA5gA/vDEC/8Wh1odaGjr+ZrY2ePwAAA=';

test('six-sheet production validation house is clean and source remains unchanged', () => {
  const p = createValidationDemo();
  const before = JSON.stringify(p);
  const result = inspectReadiness(p);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.assemblyCoverage.coveredParts, 6);
  assert.equal(result.printFaces.length, 12);
  assert.equal(JSON.stringify(p), before);
});

test('codes must be nonempty and unique after trimming', () => {
  const p = project(3);
  p.parts[0].code = '';
  p.parts[1].code = 'P02';
  p.parts[2].code = ' P02 ';
  const diagnostics = inspectReadiness(p).diagnostics;
  assert.equal(diagnostics.filter((d) => d.code === 'EMPTY_PART_CODE' && d.severity === 'error').length, 1);
  assert.equal(
    diagnostics.filter((d) => d.code === 'DUPLICATE_PART_CODE' && d.severity === 'error').length,
    2,
  );
});

test('assembly coverage detects missing, duplicate-in-step and duplicate-across-step parts', () => {
  const p = project(3);
  p.steps[0].partIds.push(p.parts[0].id);
  p.steps[1].partIds = [p.parts[0].id];
  p.steps[2].partIds = [];
  const result = inspectReadiness(p);
  assert.deepEqual(result.assemblyCoverage.missingPartIds, [p.parts[1].id, p.parts[2].id]);
  assert.deepEqual(result.assemblyCoverage.repeatedPartIds, [p.parts[0].id]);
  for (const code of ['DUPLICATE_STEP_PART', 'PART_REPEATED_ASSEMBLY', 'PART_WITHOUT_STEP']) {
    assert.ok(result.diagnostics.some((d) => d.code === code && d.severity === 'error'));
  }
  assert.ok(result.diagnostics.some((d) => d.code === 'EMPTY_ASSEMBLY_STEP' && d.severity === 'warning'));
});

test('single-sheet products need no assembly sequence, but defined steps must cover the sheet', () => {
  const p = project();
  p.steps = [];
  assert.deepEqual(inspectReadiness(p).diagnostics, []);
  p.steps = [
    {
      id: 'empty',
      name: '空步骤',
      partIds: [],
      direction: [0, 1, 0],
      distance: 20,
      duration: 2,
      notes: '',
      cameraId: null,
    },
  ];
  assert.ok(inspectReadiness(p).diagnostics.some((d) => d.code === 'PART_WITHOUT_STEP'));
});

test('PNG dimensions require complete chunks and CRC, rather than just a plausible signature', () => {
  const bytes = png(300, 600);
  const valid = inspectImageAsset(asset('image/png', bytes));
  assert.equal(valid.status, 'structure-verified');
  assert.equal(valid.width, 300);
  assert.equal(valid.height, 600);
  assert.equal(valid.decodeStatus, 'not-run');
  const corrupt = Buffer.from(bytes);
  corrupt[33 + 9] ^= 1;
  assert.equal(inspectImageAsset(asset('image/png', corrupt)).status, 'invalid');
  assert.equal(inspectImageAsset(asset('image/png', bytes.subarray(0, bytes.length - 12))).status, 'invalid');
});

test('JPEG and WebP dimensions are measured and truncated files are rejected', () => {
  for (const [mime, encoded] of [
    ['image/jpeg', JPEG],
    ['image/webp', WEBP],
  ]) {
    const bytes = Buffer.from(encoded, 'base64');
    const valid = inspectImageAsset(asset(mime, bytes));
    assert.equal(valid.status, 'structure-verified', valid.reason);
    assert.equal(valid.width, 8);
    assert.equal(valid.height, 4);
    assert.equal(inspectImageAsset(asset(mime, bytes.subarray(0, bytes.length - 3))).status, 'invalid');
  }
});

test('EXIF orientation swaps printed JPEG dimensions before effective DPI calculation', () => {
  const exif = Buffer.alloc(36);
  exif[0] = 255;
  exif[1] = 225;
  exif.writeUInt16BE(34, 2);
  exif.write('Exif\0\0', 4);
  exif.write('II', 10);
  exif.writeUInt16LE(42, 12);
  exif.writeUInt32LE(8, 14);
  exif.writeUInt16LE(1, 18);
  exif.writeUInt16LE(0x112, 20);
  exif.writeUInt16LE(3, 22);
  exif.writeUInt32LE(1, 24);
  exif.writeUInt16LE(6, 28);
  const jpeg = Buffer.from(JPEG, 'base64');
  const info = inspectImageAsset(
    asset('image/jpeg', Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)])),
  );
  assert.equal(info.orientation, 6);
  assert.equal(info.width, 4);
  assert.equal(info.height, 8);
});

test('source pixels and physical dimensions, not requested PDF DPI, determine artwork quality', () => {
  const p = project();
  const material = p.materials[0];
  p.assets = [asset('image/png', png(300, 600))];
  material.textureAssetId = 'image';
  let result = inspectReadiness(p);
  assert.ok(Math.abs(result.printFaces[0].effectiveDpi! - 300) < 1e-7);
  assert.equal(result.diagnostics.length, 0);
  material.textureScale = [0.25, 0.25];
  result = inspectReadiness(p);
  assert.ok(Math.abs(result.printFaces[0].effectiveDpi! - 75) < 1e-7);
  assert.equal(result.diagnostics.filter((d) => d.code === 'PRINT_EFFECTIVE_DPI_LOW').length, 1);
  p.manufacturing!.printDpi = 600;
  assert.ok(Math.abs(inspectReadiness(p).printFaces[0].effectiveDpi! - 75) < 1e-7);
});

test('DPI handles anisotropic UVs and rotations using the weakest physical direction', () => {
  assert.ok(Math.abs(effectiveTextureDpi(300, 600, 25.4, 50.8, [1, 1], 0) - 300) < 1e-7);
  assert.ok(Math.abs(effectiveTextureDpi(300, 600, 25.4, 50.8, [1, 1], 90) - 150) < 1e-7);
  const angled = effectiveTextureDpi(300, 600, 25.4, 50.8, [1, 1], 45);
  assert.ok(angled > 150 && angled < 300);
  assert.ok(Math.abs(effectiveTextureDpi(300, 600, 25.4, 50.8, [2, 2], 90) - 300) < 1e-7);
});

test('flipPrint maps front/back assets and independent back UV settings to physical faces', () => {
  const p = project();
  const m = p.materials[0];
  p.assets = [asset('image/png', png(300, 600), 'front'), asset('image/png', png(30, 60), 'back')];
  m.textureAssetId = 'front';
  m.backTextureAssetId = 'back';
  m.backTextureScale = [2, 2];
  p.parts[0].flipPrint = true;
  const report = inspectReadiness(p);
  const front = report.printFaces[0];
  const back = report.printFaces[1];
  assert.equal(front.assetId, 'back');
  assert.equal(front.materialSide, 'back');
  assert.ok(Math.abs(front.effectiveDpi! - 60) < 1e-7);
  assert.equal(back.assetId, 'front');
  assert.ok(Math.abs(back.effectiveDpi! - 300) < 1e-7);
  assert.equal(report.diagnostics.find((d) => d.code === 'PRINT_EFFECTIVE_DPI_LOW')?.field, 'print.front');
});

test('only used broken assets block production; no asset decoding is falsely claimed', () => {
  const p = project();
  const broken = asset('image/png', png(8, 4).subarray(0, 25));
  p.assets = [broken];
  assert.deepEqual(inspectReadiness(p).assetInspections, []);
  p.materials[0].backTextureAssetId = broken.id;
  const result = inspectReadiness(p);
  assert.equal(result.assetInspections[0].decodeStatus, 'not-run');
  assert.equal(result.printFaces[1].status, 'invalid');
  assert.ok(result.diagnostics.some((d) => d.code === 'PRINT_ASSET_INVALID' && d.severity === 'error'));
});

test('unsupported image containers stay unverified instead of passing', () => {
  const info = inspectImageAsset(asset('image/gif', Buffer.from('GIF89a')));
  assert.equal(info.status, 'unverified');
  assert.equal(info.decodeStatus, 'not-run');
});

test('cut rounding detects actual exported thin-detail collapse, including placed coordinates', () => {
  const p = project();
  p.parts[0].outline = [
    [0, 0],
    [25.4, 0],
    [25.4, 20],
    [15, 20],
    [15, 20.00001],
    [10, 20.00001],
    [10, 20],
    [0, 20],
  ];
  p.layout = packSheets(p);
  assert.ok(
    inspectReadiness(p).diagnostics.some(
      (d) => d.code === 'CUT_PRECISION_COLLAPSE' && d.severity === 'error',
    ),
  );
});

test('outer-profile narrow necks warn, while configured-width bridges and uniformly narrow strips do not imply failure', () => {
  const p = project();
  const dumbbell = (width: number): Part['outline'] => [
    [0, 0],
    [20, 0],
    [20, 10 - width / 2],
    [40, 10 - width / 2],
    [40, 0],
    [60, 0],
    [60, 20],
    [40, 20],
    [40, 10 + width / 2],
    [20, 10 + width / 2],
    [20, 20],
    [0, 20],
  ];
  p.parts[0].outline = dumbbell(0.6);
  p.layout = packSheets(p);
  assert.ok(
    inspectReadiness(p).diagnostics.some((d) => d.code === 'OUTLINE_THIN_NECK' && d.severity === 'warning'),
  );
  for (const width of [2, 3]) {
    p.parts[0].outline = dumbbell(width);
    p.layout = packSheets(p);
    assert.ok(!inspectReadiness(p).diagnostics.some((d) => d.code === 'OUTLINE_THIN_NECK'));
  }
  p.parts[0].outline = rectangle(0, 0, 1.5, 40);
  p.layout = packSheets(p);
  assert.ok(!inspectReadiness(p).diagnostics.some((d) => d.code === 'OUTLINE_THIN_NECK'));
});
