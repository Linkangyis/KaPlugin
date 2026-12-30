import assert from 'node:assert/strict';
import test from 'node:test';
import type { ManufacturingSettings, Part } from '../src/core/types';
import { DEFAULT_MANUFACTURING } from '../src/manufacturing/model';
import { createProject } from '../src/core/defaults';
import {
  artworkBleed,
  artworkTransform,
  duplexAxis,
  duplexPoint,
  exportProduction,
  printPoint,
} from '../src/manufacturing/export-production';

const part: Part = {
  id: 'p',
  code: 'A',
  name: '不对称板',
  outline: [
    [-10, -5],
    [30, -5],
    [30, 20],
    [-10, 20],
  ],
  holes: [],
  thickness: 2,
  position: [0, 0, 0],
  rotation: [0, 0, 0],
  moduleId: null,
  materialId: 'm',
  visible: true,
  locked: false,
  notes: '',
};
test('duplex flip follows the physical long/short sheet edge in either page orientation', () => {
  for (const [width, height, flip, axis] of [
    [100, 140, 'long-edge', 'x'],
    [100, 140, 'short-edge', 'y'],
    [140, 100, 'long-edge', 'y'],
    [140, 100, 'short-edge', 'x'],
  ] as const) {
    const settings = { ...DEFAULT_MANUFACTURING, sheetWidth: width, sheetHeight: height, duplexFlip: flip };
    assert.equal(duplexAxis(settings), axis);
    assert.deepEqual(
      duplexPoint([12, 23], settings, 'back'),
      axis === 'x' ? [width - 12, 23] : [12, height - 23],
    );
    assert.deepEqual(duplexPoint(duplexPoint([12, 23], settings, 'back'), settings, 'back'), [12, 23]);
  }
});
test('back artwork maps its reversed physical X before nesting and paper flipping', () => {
  const settings: ManufacturingSettings = {
    ...DEFAULT_MANUFACTURING,
    sheetWidth: 100,
    sheetHeight: 140,
    bleed: 2,
    duplexFlip: 'long-edge',
  };
  for (const rotation of [0, 90] as const) {
    for (const side of ['front', 'back'] as const) {
      const placement = { partId: part.id, sheet: 0, x: 17, y: 29, rotation };
      const affine = artworkTransform(part, placement, settings, side);
      // Image coordinate (7,11) in a 44x29mm bleed image corresponds to a known physical point.
      const local: [number, number] = [side === 'front' ? -12 + 7 : 32 - 7, 22 - 11];
      const mapped = printPoint(part, placement, local, settings, side);
      const result = [affine[0] * 7 + affine[2] * 11 + affine[4], affine[1] * 7 + affine[3] * 11 + affine[5]];
      assert.deepEqual(result, mapped);
      const nominalFront =
        rotation === 0 ? [17 + local[0] + 10, 29 + 20 - local[1]] : [17 + local[1] + 5, 29 + local[0] + 10];
      assert.deepEqual(mapped, side === 'front' ? nominalFront : [100 - nominalFront[0], nominalFront[1]]);
    }
  }
});
test('production errors stop before DOM rendering and never auto-create or alter a layout', async () => {
  const project = createProject('尚未拼板');
  project.materials[0].id = 'm';
  project.parts = [structuredClone(part)];
  const original = JSON.stringify(project);
  await assert.rejects(
    () => exportProduction(project, { includeTutorial: false }),
    (error: any) =>
      error.code === 'PRODUCTION_PREFLIGHT_FAILED' &&
      error.details.diagnostics.some((item: any) => item.code === 'MISSING_LAYOUT'),
  );
  assert.equal(JSON.stringify(project), original);
});
test('acute miter bleed gets artwork beyond the nominal rectangular bleed envelope', () => {
  const acute = {
    ...part,
    outline: [
      [0, 0],
      [20, 0],
      [10, 15],
    ] as [number, number][],
  };
  const settings = { ...DEFAULT_MANUFACTURING, bleed: 1 };
  const actual = artworkBleed(acute, settings);
  assert.ok(actual > 1.5 && actual < 2.1);
  const transform = artworkTransform(
    acute,
    { partId: 'p', sheet: 0, x: 20, y: 20, rotation: 0 },
    settings,
    'front',
    { widthMm: 20 + actual * 2, heightMm: 15 + actual * 2 },
  );
  assert.ok(Math.abs(transform[4] - (20 - actual)) < 1e-9);
  assert.ok(Math.abs(transform[5] - (20 - actual)) < 1e-9);
});
