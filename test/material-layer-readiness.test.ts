import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { createProject } from '../src/core/defaults';
import { rectangle } from '../src/core/geometry';
import { validateProject } from '../src/core/validation';
import type { Asset, TextureLayer } from '../src/core/types';
import { DEFAULT_MANUFACTURING, packSheets } from '../src/manufacturing/model';
import { inspectReadiness, effectiveLayerDpi } from '../src/manufacturing/readiness-inspection';

function png(width: number, height: number) {
  const crc = (data: Buffer) => {
    let result = -1;
    for (const byte of data) {
      result ^= byte;
      for (let i = 0; i < 8; i++) {
        result = (result >>> 1) ^ (result & 1 ? 0xedb88320 : 0);
      }
    }
    return (result ^ -1) >>> 0;
  };
  const chunk = (type: string, body: Buffer) => {
    const data = Buffer.concat([Buffer.from(type), body]);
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
    chunk('IDAT', deflateSync(Buffer.alloc((width * 3 + 1) * height))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
function asset(id: string, bytes = png(300, 600)): Asset {
  return {
    id,
    name: `${id}.png`,
    mime: 'image/png',
    dataUrl: `data:image/png;base64,${bytes.toString('base64')}`,
  };
}
function layer(id: string, assetId: string, changes: Partial<TextureLayer> = {}): TextureLayer {
  return {
    id,
    name: `图层 ${id}`,
    assetId,
    visible: true,
    opacity: 1,
    position: [0, 0],
    size: [50.8, 50.8],
    rotation: 0,
    flipX: false,
    flipY: false,
    fit: 'contain',
    ...changes,
  };
}
function fixture() {
  const project = createProject('图层印前检查');
  project.manufacturing = { ...DEFAULT_MANUFACTURING };
  project.parts = [
    {
      id: 'sheet',
      name: '测试纸片',
      code: 'P01',
      outline: rectangle(-50, -50, 100, 100),
      holes: [],
      thickness: 2,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      moduleId: null,
      materialId: project.materials[0].id,
      visible: true,
      locked: false,
      notes: '',
    },
  ];
  project.layout = packSheets(project);
  return project;
}
const near = (a: number | undefined, b: number) =>
  assert.ok(a !== undefined && Math.abs(a - b) < 1e-7, `${a} != ${b}`);

test('visible picture-only resources enter print inspections once, including hidden and locked produced parts', () => {
  const project = fixture();
  const material = project.materials[0];
  project.parts[0].visible = false;
  project.parts[0].locked = true;
  project.assets = [asset('picture'), asset('not-used')];
  material.textureLayers = [layer('one', 'picture'), layer('two', 'picture', { position: [20, 0] })];
  const before = JSON.stringify(project);
  const report = inspectReadiness(project);
  assert.deepEqual(
    report.assetInspections.map((item) => item.assetId),
    ['picture'],
  );
  assert.equal(report.assetInspections[0].status, 'structure-verified');
  assert.equal(report.assetInspections[0].decodeStatus, 'not-run');
  assert.deepEqual(
    report.printFaces.filter((item) => item.layerId).map((item) => [item.layerId, item.assetId, item.partId]),
    [
      ['one', 'picture', 'sheet'],
      ['two', 'picture', 'sheet'],
    ],
  );
  assert.equal(JSON.stringify(project), before);
});

test('invalid and missing layer images identify their owning piece and layer and block print readiness', () => {
  const project = fixture();
  project.assets = [asset('truncated', png(12, 12).subarray(0, 40))];
  project.materials[0].textureLayers = [
    layer('broken', 'truncated', { name: '损坏的窗图' }),
    layer('missing', 'gone', { name: '缺失的招牌' }),
  ];
  const report = inspectReadiness(project);
  const faces = report.printFaces.filter((item) => item.layerId);
  assert.equal(report.assetInspections.length, 1);
  assert.equal(report.assetInspections[0].status, 'invalid');
  assert.ok(faces.every((item) => item.status === 'invalid'));
  const broken = report.diagnostics.filter((item) => item.code === 'PRINT_LAYER_ASSET_INVALID');
  assert.equal(broken.length, 1);
  assert.equal(broken[0].partId, 'sheet');
  assert.equal(broken[0].field, 'print.front.layers.broken');
  assert.ok(broken[0].message.includes('损坏的窗图'));
  const missing = report.diagnostics.filter((item) => item.code === 'PRINT_LAYER_ASSET_MISSING');
  assert.equal(missing.length, 1);
  assert.equal(missing[0].severity, 'error');
  assert.equal(missing[0].field, 'print.front.layers.missing');
  assert.ok(missing[0].message.includes('缺失的招牌'));
});

test('hidden and zero-opacity layers skip print decoding while core reference checks remain strict', () => {
  const project = fixture();
  project.assets = [asset('broken', png(12, 12).subarray(0, 40))];
  project.materials[0].textureLayers = [
    layer('hidden', 'broken', { visible: false }),
    layer('transparent', 'broken', { opacity: 0 }),
    layer('missing-hidden', 'absent', { visible: false }),
  ];
  const report = inspectReadiness(project);
  assert.deepEqual(report.assetInspections, []);
  assert.equal(report.printFaces.length, 2);
  assert.ok(!report.diagnostics.some((item) => item.code.startsWith('PRINT_')));
  assert.ok(
    validateProject(project).some(
      (item) => item.code === 'INVALID_REFERENCE' && item.message.includes('absent'),
    ),
  );
});

test('layer DPI follows contain, cover and stretch physical sizes independently of base UV, rotation and mirrors', () => {
  const project = fixture();
  const material = project.materials[0];
  project.assets = [asset('photo')];
  material.textureScale = [0.01, 40];
  material.textureRotation = 74;
  material.textureOffset = [30, -12];
  material.textureLayers = [
    layer('contain', 'photo'),
    layer('cover', 'photo', { fit: 'cover' }),
    layer('stretch', 'photo', { fit: 'stretch' }),
    layer('rotated', 'photo', { rotation: 37, flipX: true, flipY: true }),
  ];
  const report = inspectReadiness(project);
  const pictures = report.printFaces.filter((item) => item.layerId);
  near(pictures.find((item) => item.layerId === 'contain')!.effectiveDpi, 300);
  near(pictures.find((item) => item.layerId === 'cover')!.effectiveDpi, 150);
  near(pictures.find((item) => item.layerId === 'stretch')!.effectiveDpi, 150);
  near(pictures.find((item) => item.layerId === 'rotated')!.effectiveDpi, 300);
  assert.deepEqual(
    report.diagnostics.filter((item) => item.code === 'PRINT_EFFECTIVE_DPI_LOW').map((item) => item.field),
    ['print.front.layers.cover', 'print.front.layers.stretch'],
  );
  material.textureScale = [100, 100];
  material.textureRotation = -123;
  project.manufacturing!.printDpi = 600;
  const changed = inspectReadiness(project);
  for (const face of changed.printFaces.filter((item) => item.layerId)) {
    near(face.effectiveDpi, pictures.find((item) => item.layerId === face.layerId)!.effectiveDpi!);
  }
  assert.equal(changed.diagnostics.filter((item) => item.code === 'PRINT_EFFECTIVE_DPI_LOW').length, 4);
  near(effectiveLayerDpi(600, 300, [50.8, 50.8], 'contain'), 300);
  near(effectiveLayerDpi(600, 300, [50.8, 50.8], 'cover'), 150);
});

test('flipPrint maps both face-specific layer stacks and their DPI warnings to the physical side', () => {
  const project = fixture();
  const material = project.materials[0];
  project.assets = [asset('image')];
  material.textureLayers = [layer('front-stack', 'image')];
  material.backTextureLayers = [layer('back-stack', 'image', { size: [101.6, 101.6] })];
  let pictures = inspectReadiness(project).printFaces.filter((item) => item.layerId);
  assert.deepEqual(
    pictures.map((item) => [item.layerId, item.side, item.materialSide]),
    [
      ['front-stack', 'front', 'front'],
      ['back-stack', 'back', 'back'],
    ],
  );
  project.parts[0].flipPrint = true;
  const flipped = inspectReadiness(project);
  pictures = flipped.printFaces.filter((item) => item.layerId);
  assert.deepEqual(
    pictures.map((item) => [item.layerId, item.side, item.materialSide]),
    [
      ['back-stack', 'front', 'back'],
      ['front-stack', 'back', 'front'],
    ],
  );
  assert.equal(
    flipped.diagnostics.find((item) => item.code === 'PRINT_EFFECTIVE_DPI_LOW')!.field,
    'print.front.layers.back-stack',
  );
  near(pictures[0].effectiveDpi, 150);
  near(pictures[1].effectiveDpi, 300);
});

test('preset bases avoid legacy source-pixel caps, base images take precedence, and empty layer arrays preserve old reports', () => {
  const project = fixture();
  const material = project.materials[0];
  const legacy = inspectReadiness(project);
  material.textureLayers = [];
  material.backTextureLayers = [];
  assert.deepEqual(inspectReadiness(project), legacy);
  material.presetId = 'oak';
  material.backPresetId = 'walnut';
  project.manufacturing!.printDpi = 600;
  let report = inspectReadiness(project);
  assert.deepEqual(report.assetInspections, []);
  assert.ok(
    report.printFaces.every(
      (item) =>
        item.source === 'preset' && item.status === 'not-applicable' && item.effectiveDpi === undefined,
    ),
  );
  assert.ok(!report.diagnostics.some((item) => item.code === 'PRINT_EFFECTIVE_DPI_LOW'));
  project.assets = [asset('front-image')];
  material.textureAssetId = 'front-image';
  report = inspectReadiness(project);
  assert.equal(report.printFaces[0].source, 'asset');
  assert.equal(report.printFaces[0].assetId, 'front-image');
  assert.equal(report.printFaces[1].source, 'preset');
  assert.equal(report.assetInspections.length, 1);
});
