import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../src/core/defaults';
import { rectangle } from '../src/core/geometry';
import type { CutLayout, ManufacturingSettings, Part, Project, Vec2 } from '../src/core/types';
import {
  box,
  DEFAULT_MANUFACTURING,
  getPrintLabels,
  offsetArtworkProfile,
  packSheets,
  placementPoint,
  productionPadding,
  productionPreflight,
  sheetDXF,
  sheetSVG,
  validateManufacturing,
} from '../src/manufacturing/model';
import {
  planPrintLabels,
  printLabelSize,
  registrationObstacles,
  type LabelEnvelope,
} from '../src/manufacturing/print-labels';

function fixture(outlines: Vec2[][], settings: Partial<ManufacturingSettings> = {}): Project {
  const project = createProject('旁注编号');
  project.manufacturing = {
    ...DEFAULT_MANUFACTURING,
    sheetWidth: 100,
    sheetHeight: 80,
    margin: 5,
    bleed: 1,
    spacing: 2,
    ...settings,
  };
  project.parts = outlines.map((outline, i): Part => ({
    id: `part-${i}`,
    name: `零件 ${i}`,
    code: `P${String(i + 1).padStart(2, '0')}`,
    outline,
    holes: [],
    thickness: 2,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    moduleId: null,
    materialId: project.materials[0].id,
    visible: true,
    locked: false,
    notes: '',
  }));
  return project;
}
function envelope(project: Project, layout: CutLayout): LabelEnvelope[] {
  return layout.placements.map((pl) => {
    const p = project.parts.find((part) => part.id === pl.partId)!;
    const b = box(p);
    const pad = productionPadding(p, project.manufacturing!);
    return {
      partId: p.id,
      code: p.code,
      sheet: pl.sheet,
      x: pl.x - pad,
      y: pl.y - pad,
      w: (pl.rotation ? b.h : b.w) + 2 * pad,
      h: (pl.rotation ? b.w : b.h) + 2 * pad,
    };
  });
}
const overlaps = (
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
) => a.x < b.x + b.w - 1e-7 && a.x + a.w > b.x + 1e-7 && a.y < b.y + b.h - 1e-7 && a.y + a.h > b.y + 1e-7;
function assertOutside(project: Project, layout: CutLayout) {
  const result = getPrintLabels(project, layout);
  const env = envelope(project, layout);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.labels.length, project.parts.length);
  for (const label of result.labels) {
    assert.equal(label.code, project.parts.find((p) => p.id === label.partId)!.code);
    assert.ok(
      label.x >= project.manufacturing!.margin - 1e-7 && label.y >= project.manufacturing!.margin - 1e-7,
    );
    assert.ok(
      label.x + label.w <= project.manufacturing!.sheetWidth - project.manufacturing!.margin + 1e-7 &&
        label.y + label.h <= project.manufacturing!.sheetHeight - project.manufacturing!.margin + 1e-7,
    );
    for (const rect of env.filter((r) => r.sheet === label.sheet)) {
      assert.equal(overlaps(label, rect), false);
    }
    for (const rect of registrationObstacles(project.manufacturing!)) {
      assert.equal(overlaps(label, rect), false);
    }
    for (const other of result.labels.filter((l) => l !== label && l.sheet === label.sheet)) {
      assert.equal(overlaps(label, other), false);
    }
  }
  return result.labels;
}

test('outside print IDs default on for legacy settings and preview shares coordinates without CUT text', () => {
  const p = fixture([rectangle(0, 0, 22, 13), rectangle(-2, -4, 18, 25)]);
  delete p.manufacturing!.partLabels;
  delete p.manufacturing!.labelFontSizeMm;
  const original = structuredClone(p);
  const layout = packSheets(p);
  const labels = assertOutside(p, layout);
  assert.deepEqual(p, original);
  assert.ok(labels.every((label) => label.fontSizeMm === 2.5));
  const preview = sheetSVG(p, layout, 0, true);
  assert.ok(preview.includes(`x="${labels[0].x + labels[0].w / 2}"`));
  assert.ok(preview.includes('P01'));
  assert.ok(!sheetSVG(p, layout, 0).includes('<text'));
  assert.ok(!sheetDXF(p, layout, 0).includes('P01'));
  assert.ok(!sheetDXF(p, layout, 0).includes('TEXT'));
});

test('automatic packing reserves labels for rotated pieces and full long IDs across tight sheets', () => {
  const p = fixture(
    Array.from({ length: 28 }, (_, i) => rectangle(-3, 2, 8 + (i % 5) * 5, 12 + (i % 7) * 4)),
    { margin: 0, spacing: 0, bleed: 1.5, sheetWidth: 74, sheetHeight: 59 },
  );
  p.parts[3].code = 'P004-左侧支撑';
  p.parts[7].code = 'P008-EXTRA-LONG-IDENTIFIER';
  const layout = packSheets(p);
  assert.ok(layout.sheetCount > 1);
  assert.ok(layout.placements.some((pl) => pl.rotation === 90));
  assertOutside(p, layout);
  assert.deepEqual(
    productionPreflight(p, layout).filter((d) => d.severity === 'error'),
    [],
  );
});

test('manual placements find neighboring whitespace when preferred upper label is blocked', () => {
  const p = fixture([rectangle(0, 0, 22, 12), rectangle(0, 0, 22, 12)], {
    bleed: 0,
    registrationMarks: false,
  });
  const layout: CutLayout = {
    placements: [
      { partId: p.parts[0].id, sheet: 0, x: 30, y: 27, rotation: 0 },
      { partId: p.parts[1].id, sheet: 0, x: 30, y: 13, rotation: 0 },
    ],
    sheetCount: 1,
    sourceRevision: 0,
  };
  const labels = assertOutside(p, layout);
  const first = labels.find((l) => l.partId === p.parts[0].id)!;
  assert.notEqual(first.y, 22);
  assert.ok(first.leader);
  assert.equal(overlaps(first, { x: 30, y: 13, w: 22, h: 12 }), false);
});

test('insufficient waste is a production error with the exact part code; explicit opt-out works', () => {
  const p = fixture([rectangle(0, 0, 90, 70)], { bleed: 0, registrationMarks: false });
  const layout: CutLayout = {
    placements: [{ partId: p.parts[0].id, sheet: 0, x: 5, y: 5, rotation: 0 }],
    sheetCount: 1,
    sourceRevision: 0,
  };
  const result = getPrintLabels(p, layout);
  assert.equal(result.labels.length, 0);
  assert.equal(result.diagnostics[0].code, 'PRINT_LABEL_NO_SPACE');
  assert.equal(result.diagnostics[0].partId, p.parts[0].id);
  assert.ok(result.diagnostics[0].message.includes('P01'));
  assert.ok(
    productionPreflight(p, layout).some((d) => d.code === 'PRINT_LABEL_NO_SPACE' && d.severity === 'error'),
  );
  p.manufacturing!.partLabels = false;
  assert.deepEqual(getPrintLabels(p, layout), { labels: [], diagnostics: [] });
  assert.deepEqual(
    productionPreflight(p, layout).filter((d) => d.severity === 'error'),
    [],
  );
  assert.equal(packSheets(p).placements[0].y, 5);
});

test('acute miter bleed remains clear of IDs after nesting rotation', () => {
  const p = fixture(
    [
      [
        [0, 0],
        [20, 0],
        [10, 14],
      ],
      [
        [0, 0],
        [30, 0],
        [28, 9],
        [1, 9],
      ],
    ],
    { process: 'laser', kerf: 0.8, bleed: 3, sheetWidth: 70, sheetHeight: 90 },
  );
  assert.ok(productionPadding(p.parts[0], p.manufacturing!) > 3);
  const layout = packSheets(p);
  const labels = assertOutside(p, layout);
  for (const pl of layout.placements) {
    const part = p.parts.find((a) => a.id === pl.partId)!;
    for (const point of offsetArtworkProfile(part, 3)
      .flat()
      .map((point) => placementPoint(part, pl, point))) {
      for (const label of labels.filter((l) => l.sheet === pl.sheet)) {
        assert.ok(
          !(
            point[0] > label.x &&
            point[0] < label.x + label.w &&
            point[1] > label.y &&
            point[1] < label.y + label.h
          ),
        );
      }
    }
  }
});

test('overwide IDs are never truncated or silently omitted and can be disabled explicitly', () => {
  const p = fixture([rectangle(0, 0, 10, 10)]);
  p.parts[0].code = 'P0123456789'.repeat(10);
  assert.throws(
    () => packSheets(p),
    (error: any) => error.code === 'PART_EXCEEDS_SHEET' && error.message.includes(p.parts[0].code),
  );
  p.manufacturing!.partLabels = false;
  assert.equal(packSheets(p).placements.length, 1);
});

test('label metrics preserve Unicode IDs and manufacturing rejects unreadable or invalid sizes', () => {
  assert.ok(printLabelSize('墙板P01', 2.5).w > printLabelSize('ABP01', 2.5).w);
  for (const size of [NaN, 0, 1.49, 8.01, Infinity]) {
    assert.throws(() => validateManufacturing({ ...DEFAULT_MANUFACTURING, labelFontSizeMm: size }));
  }
  for (const size of [1.5, 2.5, 8]) {
    assert.doesNotThrow(() => validateManufacturing({ ...DEFAULT_MANUFACTURING, labelFontSizeMm: size }));
  }
});

test('manual labels avoid complete registration crosses even with zero sheet margin', () => {
  const m = { ...DEFAULT_MANUFACTURING, margin: 0, sheetWidth: 50, sheetHeight: 45, bleed: 0 };
  const env: LabelEnvelope[] = [
    { partId: 'a', code: 'P01', sheet: 0, x: 1, y: 10, w: 10, h: 12 },
    { partId: 'b', code: 'P02', sheet: 0, x: 35, y: 10, w: 10, h: 12 },
  ];
  const result = planPrintLabels(env, m);
  assert.deepEqual(result.diagnostics, []);
  for (const label of result.labels) {
    for (const mark of registrationObstacles(m)) {
      assert.equal(overlaps(label, mark), false);
    }
  }
});

test('control characters cannot silently change the printed part code', () => {
  const p = fixture([rectangle(0, 0, 10, 10)]);
  for (const code of ['P01\nA', 'P01\tA', 'P01\u0000', 'P01\u2028A', '   ']) {
    p.parts[0].code = code;
    assert.throws(
      () => packSheets(p),
      (error: any) => error.code === 'PRINT_LABEL_INVALID_CODE',
    );
  }
  p.manufacturing!.partLabels = false;
  assert.doesNotThrow(() => packSheets(p));
});
