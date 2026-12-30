import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorEngine } from '../src/core/engine';
import { createProject } from '../src/core/defaults';
import { validateProject } from '../src/core/validation';
import { rectangle } from '../src/core/geometry';
import {
  getManufacturing,
  getStockManufacturing,
  getPartManufacturing,
  getPartStockId,
  getSheetManufacturing,
} from '../src/manufacturing/stocks';
import { productionPreflight } from '../src/manufacturing/model';
import type { CutLayout } from '../src/core/types';

const rejectsCode = (promise: Promise<unknown>, code: string) =>
  assert.rejects(promise, (error: any) => error.code === code);
async function setup() {
  const engine = new EditorEngine();
  const { id: projectId } = await engine.execute('kap_project_create', { name: '混合板材测试' });
  return {
    engine,
    projectId,
    call: (name: string, args: Record<string, unknown> = {}) =>
      engine.execute(`kap_${name}`, { projectId, ...args }),
  };
}

test('legacy projects resolve default stock without migration; custom stock settings are independent', async () => {
  const { engine, call } = await setup();
  const part = await call('part_create');
  assert.equal(part.part.stockId, undefined);
  assert.equal(getPartStockId(part.part), null);
  assert.equal(getPartManufacturing(engine.getProject(), part.part).materialThickness, 2);
  const stock = await call('stock_create', {
    name: '椴木',
    manufacturing: { process: 'laser', kerf: 0.18, materialThickness: 3, sheetWidth: 400, sheetHeight: 300 },
  });
  const legacySettings = getStockManufacturing(engine.getProject(), stock.id);
  assert.equal(legacySettings.materialName, '椴木');
  assert.equal(legacySettings.printDpi, 300);
  await call('stock_update', {
    stockId: null,
    changes: {
      name: '1.5 mm 卡纸',
      manufacturing: { materialThickness: 1.5, sheetWidth: 500, fitClearance: 0.2 },
    },
  });
  const p = engine.getProject();
  assert.equal(p.settings.defaultThickness, 1.5);
  assert.equal(p.settings.clearance, 0.2);
  assert.equal(p.parts[0].thickness, 1.5);
  assert.deepEqual(getStockManufacturing(p, stock.id), legacySettings);
  const custom = await call('part_create', { stockId: stock.id });
  assert.equal(custom.part.thickness, 3);
  const defaultNew = await call('part_create');
  assert.equal(defaultNew.part.thickness, 1.5);
  const listed = await call('stock_list');
  assert.deepEqual(
    listed.stocks.map((s: any) => [s.id, s.partCount]),
    [
      [null, 2],
      [stock.id, 1],
    ],
  );
  const read = await call('stock_get', { stockId: null });
  assert.equal(read.stock.isDefault, true);
  assert.equal(read.stock.name, '1.5 mm 卡纸');
  const restored = new EditorEngine();
  await restored.execute('kap_project_import_data', {
    project: JSON.parse(JSON.stringify(engine.getProject())),
  });
  assert.deepEqual(restored.getProject().stocks, engine.getProject().stocks);
  assert.deepEqual(getManufacturing(createProject()).materialThickness, 2);
});

test('stock assignment applies to existing module members, synchronizes thickness and invalidates layouts without changing holes or transforms', async () => {
  const { engine, call } = await setup();
  const module = await call('module_create');
  const a = await call('part_create', {
    moduleId: module.id,
    holes: [rectangle(-10, -10, 8, 3)],
    position: [10, 20, 30],
    rotation: [90, 0, 0],
  });
  const b = await call('part_create', { moduleId: module.id });
  await call('project_update', {
    changes: {
      layout: {
        placements: [
          { partId: a.id, sheet: 0, x: 20, y: 20, rotation: 0 },
          { partId: b.id, sheet: 0, x: 160, y: 20, rotation: 0 },
        ],
        sheetCount: 1,
        sourceRevision: 4,
      },
    },
  });
  const before = engine.getProject().parts[0];
  const stock = await call('stock_create', { name: '5 mm 底座', manufacturing: { materialThickness: 5 } });
  assert.equal(engine.getProject().layout, undefined);
  const result = await call('stock_assign', { stockId: stock.id, moduleId: module.id });
  assert.deepEqual(result.changedPartIds, [a.id, b.id]);
  const assigned = engine.getProject().parts[0];
  assert.equal(assigned.thickness, 5);
  assert.deepEqual(assigned.holes, before.holes);
  assert.deepEqual(assigned.position, before.position);
  assert.deepEqual(assigned.rotation, before.rotation);
  const later = await call('part_create', { moduleId: module.id });
  assert.equal(later.part.stockId, undefined);
  assert.equal(later.part.thickness, 2);
  await call('part_update', { partId: later.id, changes: { stockId: stock.id } });
  assert.equal(engine.getProject().parts[2].thickness, 5);
  await call('part_update', { partId: later.id, changes: { stockId: null, thickness: 1.8 } });
  assert.equal(engine.getProject().parts[2].thickness, 1.8);
  const snapshot = engine.state;
  await rejectsCode(
    call('stock_assign', { stockId: stock.id, moduleId: module.id, partIds: [a.id] }),
    'INVALID_ARGUMENT',
  );
  await rejectsCode(call('stock_assign', { stockId: stock.id }), 'INVALID_ARGUMENT');
  assert.deepEqual(engine.state, snapshot);
});

test('all stock mutations respect locks and revisions and rollback complete assignments', async () => {
  const { engine, call } = await setup();
  const a = await call('part_create');
  const b = await call('part_create', { locked: true });
  const stock = await call('stock_create', { manufacturing: { materialThickness: 3 } });
  const before = engine.state;
  await rejectsCode(call('stock_assign', { stockId: stock.id, partIds: [a.id, b.id] }), 'LOCKED');
  assert.deepEqual(engine.state, before);
  await rejectsCode(
    call('stock_update', {
      stockId: null,
      changes: { manufacturing: { sheetWidth: 420 } },
      syncThickness: false,
    }),
    'LOCKED',
  );
  assert.deepEqual(engine.state, before);
  await rejectsCode(
    call('stock_update', { stockId: stock.id, expectedRevision: 0, changes: { name: '过期修改' } }),
    'REVISION_CONFLICT',
  );
  assert.deepEqual(engine.state, before);
  await call('part_update', { partId: b.id, changes: { locked: false } });
  await call('stock_assign', { stockId: stock.id, partIds: [a.id, b.id] });
  await call('part_update', { partId: b.id, changes: { locked: true } });
  const bound = engine.state;
  for (const changes of [
    { name: '改名' },
    { manufacturing: { materialThickness: 4 } },
    { manufacturing: { process: 'laser', kerf: 0.2 } },
    { manufacturing: { printDpi: 150 } },
  ]) {
    await rejectsCode(call('stock_update', { stockId: stock.id, changes, syncThickness: false }), 'LOCKED');
    assert.deepEqual(engine.state, bound);
  }
  await rejectsCode(call('stock_delete', { stockId: stock.id, replacementStockId: null }), 'LOCKED');
  assert.deepEqual(engine.state, bound);
});

test('explicitly preserving thickness retains a production mismatch and never changes holes', async () => {
  const { engine, call } = await setup();
  const part = await call('part_create', { holes: [rectangle(-10, -10, 8, 2.2)] });
  const stock = await call('stock_create', { manufacturing: { materialThickness: 3 } });
  await call('stock_assign', { stockId: stock.id, partIds: [part.id], syncThickness: false });
  assert.equal(engine.getProject().parts[0].thickness, 2);
  assert.deepEqual(engine.getProject().parts[0].holes, part.part.holes);
  assert.ok(
    productionPreflight(engine.getProject()).some(
      (issue) =>
        issue.code === 'STOCK_THICKNESS_MISMATCH' && issue.partId === part.id && issue.severity === 'error',
    ),
  );
  await call('stock_update', {
    stockId: stock.id,
    changes: { manufacturing: { materialThickness: 4 } },
    syncThickness: false,
  });
  assert.equal(engine.getProject().parts[0].thickness, 2);
  await call('stock_update', { stockId: stock.id, changes: {} });
  assert.equal(engine.getProject().parts[0].thickness, 4);
  assert.ok(
    !productionPreflight(engine.getProject()).some((issue) => issue.code === 'STOCK_THICKNESS_MISMATCH'),
  );
});

test('stock aliases participate in atomic stages, undo and redo preserve IDs and references', async () => {
  const { engine, call } = await setup();
  let notifications = 0;
  engine.subscribe(() => notifications++);
  const result = await call('edit_stage', {
    expectedRevision: 0,
    label: '混合板材底座',
    commands: [
      {
        name: 'kap_stock_create',
        as: 'wood',
        args: { name: '胶合板', manufacturing: { materialThickness: 3, process: 'laser', kerf: 0.12 } },
      },
      { name: 'kap_part_create', as: 'base', args: { stockId: { $ref: 'wood' }, width: 100, height: 70 } },
      { name: 'kap_part_create', as: 'paper', args: { width: 100, height: 40 } },
    ],
  });
  assert.equal(notifications, 1);
  assert.equal(result.revision, 1);
  const built = engine.getProject();
  assert.equal(built.parts[0].stockId, result.idMap.wood);
  assert.equal(built.parts[0].thickness, 3);
  await call('history_undo');
  assert.equal(engine.getProject().stocks, undefined);
  assert.equal(engine.getProject().parts.length, 0);
  await call('history_redo');
  assert.deepEqual(engine.getProject().stocks, built.stocks);
  assert.deepEqual(engine.getProject().parts, built.parts);
  const before = engine.state;
  await rejectsCode(
    call('batch', {
      commands: [
        {
          name: 'kap_stock_create',
          as: 'bad',
          args: { name: '错误板材', manufacturing: { process: 'die-cut', kerf: 0.1 } },
        },
        {
          name: 'kap_part_update',
          args: { partId: result.idMap.paper, changes: { stockId: { $ref: 'bad' } } },
        },
      ],
    }),
    'INVALID_ARGUMENT',
  );
  assert.deepEqual(engine.state, before);
});

test('deletion requires explicit replacement and malformed stock references fail import or commands', async () => {
  const { engine, call } = await setup();
  const stock = await call('stock_create', { name: '木板', manufacturing: { materialThickness: 3 } });
  const part = await call('part_create', { stockId: stock.id });
  const snapshot = engine.state;
  await rejectsCode(call('stock_delete', { stockId: stock.id }), 'INVALID_REFERENCE');
  await rejectsCode(
    call('stock_delete', { stockId: stock.id, replacementStockId: stock.id }),
    'INVALID_ARGUMENT',
  );
  await rejectsCode(call('stock_delete', { stockId: null }), 'INVALID_ARGUMENT');
  await rejectsCode(call('stock_get', { stockId: 'missing' }), 'INVALID_REFERENCE');
  assert.deepEqual(engine.state, snapshot);
  await rejectsCode(call('part_create', { stockId: 'missing' }), 'INVALID_REFERENCE');
  await rejectsCode(
    call('part_update', { partId: part.id, changes: { stockId: 'missing' } }),
    'INVALID_REFERENCE',
  );
  assert.deepEqual(engine.state, snapshot);
  const duplicate = engine.getProject();
  duplicate.stocks!.push(structuredClone(duplicate.stocks![0]));
  assert.ok(validateProject(duplicate).some((item) => item.code === 'INVALID_REFERENCE'));
  const invalid = engine.getProject();
  invalid.parts[0].stockId = 'missing';
  await rejectsCode(
    engine.execute('kap_project_import_data', { project: invalid, replace: true }),
    'INVALID_REFERENCE',
  );
  assert.deepEqual(engine.state, snapshot);
  await call('stock_delete', { stockId: stock.id, replacementStockId: null });
  assert.equal(engine.getProject().stocks!.length, 0);
  assert.equal(engine.getProject().parts[0].stockId, null);
  assert.equal(engine.getProject().parts[0].thickness, 2);
});

test('layout metadata is explicit, validates page references and rejects mixed physical sheets', async () => {
  const { engine, call } = await setup();
  const paper = await call('part_create');
  const stock = await call('stock_create', {
    name: '木板',
    manufacturing: { materialThickness: 3, sheetWidth: 400 },
  });
  const wood = await call('part_create', { stockId: stock.id });
  const p = engine.getProject();
  const layout: CutLayout = {
    placements: [
      { partId: paper.id, sheet: 0, x: 20, y: 20, rotation: 0 },
      { partId: wood.id, sheet: 1, x: 20, y: 20, rotation: 0 },
    ],
    sheetCount: 2,
    sourceRevision: p.revision,
    sheetStockIds: [null, stock.id],
  };
  assert.equal(getSheetManufacturing(p, layout, 0).sheetWidth, 600);
  assert.equal(getSheetManufacturing(p, layout, 1).sheetWidth, 400);
  assert.ok(!validateProject({ ...p, layout }).some((issue) => issue.severity === 'error'));
  const legacy = { ...layout };
  delete legacy.sheetStockIds;
  assert.ok(validateProject({ ...p, layout: legacy }).some((issue) => issue.code === 'STOCK_SHEET_MISMATCH'));
  for (const sheetStockIds of [[null], [null, 'missing'], [stock.id, null]]) {
    assert.ok(
      validateProject({ ...p, layout: { ...layout, sheetStockIds } }).some(
        (issue) => issue.severity === 'error',
      ),
    );
  }
  assert.throws(() => getSheetManufacturing(p, layout, 2));
  assert.throws(() => getSheetManufacturing(p, { ...layout, sheetStockIds: [null] }, 0));
  await call('project_update', { changes: { layout } });
  await call('stock_update', { stockId: stock.id, changes: { manufacturing: { sheetWidth: 350 } } });
  assert.equal(engine.getProject().layout, undefined);
});
