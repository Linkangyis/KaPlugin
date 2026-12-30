import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../src/core/defaults';
import { rectangle } from '../src/core/geometry';
import type { CutLayout, Part, Vec2 } from '../src/core/types';
import { DEFAULT_MANUFACTURING, offsetProfile, placementPoint, sheetDXF } from '../src/manufacturing/model';
import { sheetAI } from '../src/manufacturing/illustrator';

function fixture() {
  const project = createProject('切割测试');
  project.manufacturing = {
    ...DEFAULT_MANUFACTURING,
    process: 'laser',
    kerf: 0.2,
    sheetWidth: 210,
    sheetHeight: 297,
  };
  const part: Part = {
    id: 'part-cut',
    code: 'P01',
    name: '带双孔板',
    materialId: project.materials[0].id,
    moduleId: null,
    thickness: 2,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    visible: true,
    locked: false,
    notes: '',
    outline: rectangle(-20, -10, 60, 40),
    holes: [rectangle(-10, 0, 12, 8), rectangle(10, 0, 10, 12)],
  };
  project.parts = [part];
  const layout: CutLayout = {
    sourceRevision: project.revision,
    sheetCount: 1,
    placements: [{ partId: part.id, sheet: 0, x: 20, y: 25, rotation: 90 }],
  };
  return { project, part, layout };
}

function aiRings(ai: string): Vec2[][] {
  const rings: Vec2[][] = [];
  const body = ai.split('%%EndSetup\n')[1].split('%%PageTrailer')[0];
  let active: Vec2[] | null = null;
  for (const line of body.split('\n')) {
    const match = /^(-?[\d.]+) (-?[\d.]+) ([mL])$/.exec(line);
    if (match) {
      if (match[3] === 'm') {
        assert.equal(active, null);
        active = [];
      }
      assert.ok(active);
      active.push([(Number(match[1]) * 25.4) / 72, (Number(match[2]) * 25.4) / 72]);
    } else if (line === 's') {
      assert.ok(active && active.length >= 3);
      rings.push(active);
      active = null;
    }
  }
  assert.equal(active, null, 'every path must close and stroke');
  return rings;
}

function dxfRings(dxf: string): Vec2[][] {
  const pairs = dxf.trim().split(/\r?\n/);
  const rings: Vec2[][] = [];
  let ring: Vec2[] | undefined;
  for (let i = 0; i < pairs.length; i += 2) {
    if (pairs[i] === '0' && pairs[i + 1] === 'LWPOLYLINE') {
      ring = [];
      rings.push(ring);
    }
    if (pairs[i] === '10' && ring) {
      assert.equal(pairs[i + 2], '20');
      ring.push([Number(pairs[i + 1]), Number(pairs[i + 3])]);
      i += 2;
    }
  }
  return rings;
}

test('legacy Illustrator paths preserve every compensated outer/hole/rotation in real millimeters', () => {
  const { project, part, layout } = fixture();
  const ai = sheetAI(project, layout, 0);
  const rings = aiRings(ai);
  const dxf = dxfRings(sheetDXF(project, layout, 0));
  assert.equal(rings.length, 3);
  const expected = offsetProfile(part, 0.1).map((ring) =>
    ring.map((point) => {
      const [x, y] = placementPoint(part, layout.placements[0], point);
      return [x, 297 - y];
    }),
  );
  for (const reference of [expected, dxf]) {
    assert.equal(reference.length, rings.length);
    rings.forEach((ring, index) =>
      ring.forEach((point, vertex) =>
        point.forEach((n, axis) => assert.ok(Math.abs(n - reference[index][vertex][axis]) < 0.0001)),
      ),
    );
  }
  assert.ok(ai.startsWith('%!PS-Adobe-3.0 EPSF-3.0\n'));
  assert.match(ai, /%AI5_FileFormat 1\.1/);
  assert.match(ai, /\(CUT\) Ln/);
  assert.match(ai, /^0 1 1 0 K$/m);
  assert.match(ai, /^0\.028346 w$/m);
  assert.equal((ai.match(/^s$/gm) ?? []).length, 3);
  assert.doesNotMatch(ai, /<svg|%PDF|findfont|show\b|REGISTRATION|LABELS|\bimage\b/);
  assert.ok(ai.endsWith('%%EOF\n'));
});

test('AI header and art size preserve each selected stock sheet and die-cut has no kerf offset', () => {
  const { project, part, layout } = fixture();
  project.stocks = [
    {
      id: 'wood',
      name: '木板',
      manufacturing: {
        ...project.manufacturing!,
        sheetWidth: 420,
        sheetHeight: 297,
        process: 'die-cut',
        kerf: 0,
      },
    },
  ];
  part.stockId = 'wood';
  layout.sheetStockIds = ['wood'];
  const ai = sheetAI(project, layout, 0);
  const size = /^%AI5_ArtSize: ([\d.]+) ([\d.]+)$/m.exec(ai)!;
  assert.ok(Math.abs((Number(size[1]) * 25.4) / 72 - 420) < 0.000001);
  assert.ok(Math.abs((Number(size[2]) * 25.4) / 72 - 297) < 0.000001);
  assert.match(ai, /^%%BoundingBox: 0 0 1191 842$/m);
  assert.match(ai, /^%%KaPluginKerfMM: 0$/m);
  assert.match(ai, /^%%KaPluginSheetMM: 420 297$/m);
  const r = aiRings(ai)[0];
  assert.ok(Math.abs(Math.max(...r.map((p) => p[0])) - Math.min(...r.map((p) => p[0])) - 40) < 0.000001);
  assert.equal(/^%%HiResBoundingBox: 0 0 (.+)$/m.exec(ai)![1], size[1] + ' ' + size[2]);
});

test('AI safely escapes arbitrary metadata without injecting PostScript or losing Unicode bytes', () => {
  const { project, part, layout } = fixture();
  project.name = '木板)\nquit\r(\\';
  part.code = 'P01\n0 0 m';
  const ai = sheetAI(project, layout, 0);
  assert.equal(new TextEncoder().encode(ai).length, ai.length, 'the whole file is clean 7-bit ASCII');
  assert.match(ai, /\\346\\234\\250\\346\\235\\277\\\)\\012quit\\015\\\(\\\\/);
  assert.doesNotMatch(ai, /^quit$|^0 0 m$/m);
  assert.equal(aiRings(ai).length, 3);
});

test('AI rejects empty, missing, mismatched, repeated and invalid cutting layouts', () => {
  const { project, part, layout } = fixture();
  const code = (expected: string) => (error: any) => error.code === expected;
  assert.throws(() => sheetAI(project, { ...layout, placements: [] }, 0), code('EMPTY_SHEET'));
  assert.throws(() => sheetAI(project, layout, 1), code('INVALID_ARGUMENT'));
  assert.throws(() => sheetAI({ ...project, parts: [] }, layout, 0), code('INVALID_LAYOUT_REFERENCE'));
  assert.throws(
    () => sheetAI({ ...project, parts: [{ ...part, stockId: 'missing' }] }, layout, 0),
    code('LAYOUT_STOCK_MISMATCH'),
  );
  assert.throws(
    () => sheetAI(project, { ...layout, placements: [...layout.placements, ...layout.placements] }, 0),
    code('DUPLICATE_PLACEMENT'),
  );
  assert.throws(
    () => sheetAI(project, { ...layout, placements: [{ ...layout.placements[0], x: NaN }] }, 0),
    code('INVALID_LAYOUT'),
  );
  assert.throws(
    () => sheetAI(project, { ...layout, placements: [{ ...layout.placements[0], x: 210 }] }, 0),
    code('LAYOUT_OUT_OF_BOUNDS'),
  );
  part.holes = [rectangle(0, 0, 0.1, 10)];
  assert.throws(() => sheetAI(project, layout, 0), code('KERF_TOPOLOGY_CHANGE'));
});
