import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createProject } from '../src/core/defaults';
import { rectangle } from '../src/core/geometry';
import type { Part } from '../src/core/types';
import { DEFAULT_MANUFACTURING, getPartManufacturing } from '../src/manufacturing/stocks';
import { packSheets, sheetSVG } from '../src/manufacturing/model';
import { actualBoardStockIssue } from '../src/mechanics/actual-board-stock';
import { getG2DesignPrototype, type G2DemoKind } from '../src/io/g2-demo';
import { prepareG2PhysicalMechanism } from '../src/mechanics/g2-physical-preparation';
import { prepareRackPhysicalMechanism } from '../src/mechanics/g2-rack-physical-preparation';
import { prepareFourBarPhysicalMechanism } from '../src/mechanics/g2-fourbar-physical-preparation';
import {
  prepareCamPhysicalMechanism,
  isCamPhysicalPreparationCurrent,
} from '../src/mechanics/g2-cam-physical-preparation';
import { preparePlanetaryPhysicalMechanism } from '../src/mechanics/g2-planetary-physical-preparation';

const part = (id: string, thickness = 2, stockId?: string | null): Part => ({
  id,
  code: id,
  name: id,
  thickness,
  stockId,
  outline: rectangle(0, 0, 15, 10),
  holes: [],
  position: [0, 0, 0],
  rotation: [0, 0, 0],
  materialId: 'material',
  moduleId: null,
  visible: true,
  locked: false,
  notes: '',
});
test('omitted/null physical stock uses the actual legacy/project default without mutating source or guessing by material name', () => {
  const p = createProject();
  const a = part('legacy');
  const b = part('explicit', 2, null);
  delete a.stockId;
  const before = JSON.stringify(p);
  assert.equal(actualBoardStockIssue(p, a), null);
  assert.equal(actualBoardStockIssue(p, b), null);
  assert.equal(JSON.stringify(p), before);
  p.settings.defaultThickness = 3;
  assert.match(actualBoardStockIssue(p, a)!, /default production stock 3 mm/);
  p.manufacturing = { ...DEFAULT_MANUFACTURING, materialThickness: 2, materialName: '名字不决定物理属性' };
  assert.equal(actualBoardStockIssue(p, a), null);
  p.manufacturing.materialThickness = NaN;
  assert.match(actualBoardStockIssue(p, a)!, /positive finite/);
});
test('named stock never falls back and all actual board thicknesses remain validated', () => {
  const p = createProject();
  const a = part('ply', 3, 'ply');
  p.stocks = [
    {
      id: 'ply',
      name: '3mm wood',
      manufacturing: { ...DEFAULT_MANUFACTURING, materialThickness: 3, process: 'laser', kerf: 0.12 },
    },
  ];
  assert.equal(actualBoardStockIssue(p, a), null);
  assert.match(actualBoardStockIssue(p, { ...a, stockId: 'missing' })!, /exactly one/);
  assert.match(actualBoardStockIssue(p, { ...a, stockId: '' })!, /invalid/);
  assert.match(actualBoardStockIssue(p, { ...a, thickness: 2 })!, /selected production stock 3 mm/);
  assert.equal(actualBoardStockIssue(p, { ...a, thickness: 3.0005 }), null);
  assert.match(
    actualBoardStockIssue(p, { ...a, thickness: 3.0005 }, 0)!,
    /differs/,
    'cam exact source check retains its existing zero tolerance',
  );
  p.stocks.push(structuredClone(p.stocks[0]));
  assert.match(actualBoardStockIssue(p, a)!, /exactly one/);
});
test('all five source compilers reject missing named production stock before any physical coordinate admission', async () => {
  const compilers = {
    internal: prepareG2PhysicalMechanism,
    rack: prepareRackPhysicalMechanism,
    planetary: preparePlanetaryPhysicalMechanism,
    fourbar: prepareFourBarPhysicalMechanism,
    cam: prepareCamPhysicalMechanism,
  };
  for (const family of Object.keys(compilers) as G2DemoKind[]) {
    const p = await getG2DesignPrototype(family);
    p.parts[0].stockId = 'missing-physical-stock';
    const result = await compilers[family](p, p.mechanics!.mechanisms[0].id, { driveReaction: 'frame' });
    assert.equal(result.status, 'failed', family + ': ' + result.reason);
    assert.match(result.code!, /STOCK_(MISSING|INVALID)/);
    assert.equal(typeof result.evaluateBodies, 'undefined');
  }
});
test(
  'actual38 cam combines default and named stock without losing material provenance, packing identity or freshness',
  { timeout: 120000 },
  async () => {
    const p = await getG2DesignPrototype('cam');
    const stock = p.stocks![0];
    const stockId = stock.id;
    p.manufacturing = structuredClone(stock.manufacturing);
    p.settings.defaultThickness = stock.manufacturing.materialThickness;
    // An equivalent user choice of the default stock: both actual Parts and
    // their profile/module recipe references change, never only one side.
    const useDefault = (value: any) => {
      if (!value || typeof value !== 'object') {
        return;
      }
      for (const key of Object.keys(value)) {
        if (key === 'stockId' && value[key] === stockId) {
          value[key] = null;
        } else {
          useDefault(value[key]);
        }
      }
    };
    useDefault(p.parts);
    useDefault(p.mechanics);
    p.parts.find((part) => part.id === 'CAM-GROUND')!.stockId = stockId;
    delete p.parts.find((part) => part.id === 'CAM-FREE-WHEEL')!.stockId;
    const before = JSON.stringify(p);
    const result = await prepareCamPhysicalMechanism(p, p.mechanics!.mechanisms[0].id, {
      driveReaction: 'frame',
    });
    await mkdir('tmp/actual-board-stock', { recursive: true });
    await writeFile(
      'tmp/actual-board-stock/cam-preparation.json',
      JSON.stringify(
        {
          status: result.status,
          code: result.code,
          reason: result.reason,
          construction: result.construction,
        },
        null,
        2,
      ),
    );
    assert.equal(
      result.status,
      'ready',
      JSON.stringify({
        code: result.code,
        reason: result.reason,
        diagnostics: result.construction?.diagnostics,
      }),
    );
    assert.equal(result.physicalPassed, false);
    assert.equal(result.sourcePartIds.length, 38);
    assert.equal(result.construction!.partSources.filter((source) => source.stockId === null).length, 37);
    assert.equal(result.construction!.partSources.filter((source) => source.stockId === stockId).length, 1);
    const layout = packSheets(p);
    assert.deepEqual([...new Set(layout.sheetStockIds)].sort(), [null, stockId].sort());
    assert.equal(layout.placements.length, 38);
    for (const placement of layout.placements) {
      const actual = p.parts.find((part) => part.id === placement.partId)!;
      assert.equal(layout.sheetStockIds![placement.sheet], actual.stockId ?? null);
      assert.equal(getPartManufacturing(p, actual).materialThickness, actual.thickness);
    }
    for (let sheet = 0; sheet < layout.sheetCount; sheet++) {
      const svg = sheetSVG(p, layout, sheet);
      assert.ok(svg.includes('Stock ' + (layout.sheetStockIds![sheet] ?? 'default')));
    }
    assert.equal(JSON.stringify(p), before);
    assert.equal(isCamPhysicalPreparationCurrent(p, result), true);
    const changed = structuredClone(p);
    changed.manufacturing!.kerf += 0.01;
    assert.equal(
      isCamPhysicalPreparationCurrent(changed, result),
      false,
      'same revision default stock changes invalidate original source proof',
    );
    const missing = structuredClone(p);
    missing.stocks = [];
    const rejected = await prepareCamPhysicalMechanism(missing, result.mechanismId, {
      driveReaction: 'frame',
      construction: result.construction,
    });
    assert.equal(rejected.status, 'failed');
    assert.equal(rejected.code, 'CAM_PHYSICAL_STOCK_INVALID');
    await writeFile(
      'tmp/actual-board-stock/cam-default-and-named.json',
      JSON.stringify(
        {
          scope: 'Actual source and mixed-stock packing, not physical or production acceptance',
          physicalPassed: false,
          sourceDigest: result.sourceDigest,
          partSources: result.construction!.partSources,
          layout,
          sourceUnchanged: JSON.stringify(p) === before,
          staleDefaultRejected: true,
          missingNamedRejected: true,
        },
        null,
        2,
      ),
    );
  },
);
