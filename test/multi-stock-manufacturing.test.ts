import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../src/core/defaults';
import { rectangle } from '../src/core/geometry';
import { EditorEngine } from '../src/core/engine';
import type { Part, Project } from '../src/core/types';
import {
  DEFAULT_MANUFACTURING,
  packSheets,
  productionPreflight,
  getPrintLabels,
  sheetSVG,
  sheetDXF,
  calibrationSVG,
} from '../src/manufacturing/model';
import { getPartManufacturing, getSheetManufacturing } from '../src/manufacturing/stocks';
import { inspectReadiness } from '../src/manufacturing/readiness-inspection';
import { createConnectorCommands } from '../src/manufacturing/connectors';
import { MATERIAL_PRESETS } from '../src/materials/presets';

function fixture(): Project {
  const project = createProject('混合厚度与工艺生产');
  project.manufacturing = { ...DEFAULT_MANUFACTURING, sheetWidth: 240, sheetHeight: 180, partLabels: false };
  project.stocks = [
    {
      id: 'plywood',
      name: '3 mm 激光桦木',
      manufacturing: {
        ...DEFAULT_MANUFACTURING,
        materialName: '桦木胶合板',
        materialThickness: 3,
        process: 'laser',
        kerf: 0.4,
        sheetWidth: 100,
        sheetHeight: 90,
        bleed: 0,
        margin: 6,
        spacing: 4,
        partLabels: true,
        labelFontSizeMm: 3,
        fitClearance: 0.3,
        printDpi: 150,
      },
    },
    {
      id: 'white-card',
      name: '2 mm 白卡',
      manufacturing: {
        ...DEFAULT_MANUFACTURING,
        materialName: '白卡',
        materialThickness: 2,
        sheetWidth: 180,
        sheetHeight: 120,
        bleed: 1,
        margin: 8,
        spacing: 3,
        partLabels: true,
        labelFontSizeMm: 1.5,
        printDpi: 600,
      },
    },
  ];
  project.parts = [null, 'plywood', 'white-card', 'plywood', null].map((stockId, i): Part => ({
    id: `p${i}`,
    code: `P${i + 1}`,
    name: `部件${i + 1}`,
    stockId,
    outline: rectangle(0, 0, 45, 30),
    holes: [],
    thickness: stockId === 'plywood' ? 3 : 2,
    position: [i * 60, 0, 0],
    rotation: [0, 0, 0],
    moduleId: null,
    materialId: project.materials[0].id,
    visible: true,
    locked: false,
    notes: '',
  }));
  project.steps = project.parts.map((part) => ({
    id: `s${part.id}`,
    name: part.name,
    partIds: [part.id],
    direction: [0, 1, 0],
    distance: 20,
    duration: 1,
    notes: '',
    cameraId: null,
  }));
  return project;
}

test('mixed stocks nest separately using their own page size, label margin, kerf and bleed without mutating geometry', () => {
  const project = fixture();
  const before = structuredClone(project);
  const layout = packSheets(project);
  assert.deepEqual(project, before);
  assert.deepEqual(
    productionPreflight(project, layout).filter((d) => d.severity === 'error'),
    [],
  );
  assert.ok(layout.sheetCount >= 3);
  assert.equal(layout.sheetStockIds?.length, layout.sheetCount);
  for (let sheet = 0; sheet < layout.sheetCount; sheet++) {
    const placed = layout.placements.filter((p) => p.sheet === sheet);
    const m = getSheetManufacturing(project, layout, sheet);
    assert.ok(placed.length);
    assert.ok(
      placed.every(
        (pl) => project.parts.find((p) => p.id === pl.partId)!.stockId === layout.sheetStockIds![sheet],
      ),
    );
    assert.ok(
      sheetSVG(project, layout, sheet).includes(`width="${m.sheetWidth}mm" height="${m.sheetHeight}mm"`),
    );
    assert.ok(
      sheetSVG(project, layout, sheet).includes(
        m.process === 'laser' ? 'kerf/2=0.2mm' : 'die-cut, no kerf compensation',
      ),
    );
    assert.ok(sheetDXF(project, layout, sheet).includes('$INSUNITS'));
    const svg = sheetSVG(project, layout, sheet);
    const first = placed[0];
    const path = svg.match(new RegExp(`data-part-id="${first.partId}" d="([^"]+)"`))![1];
    const points = path
      .slice(1, -1)
      .split('L')
      .map((p) => p.split(',').map(Number));
    assert.ok(
      Math.abs(Math.min(...points.map((p) => p[0])) - (first.x - (m.process === 'laser' ? m.kerf / 2 : 0))) <
        0.0001,
    );
  }
  const labels = getPrintLabels(project, layout);
  assert.deepEqual(labels.diagnostics, []);
  assert.equal(labels.labels.length, 3);
  for (const label of labels.labels) {
    const part = project.parts.find((p) => p.id === label.partId)!;
    assert.equal(label.fontSizeMm, getPartManufacturing(project, part).labelFontSizeMm);
    assert.equal(label.sheet, layout.placements.find((pl) => pl.partId === part.id)!.sheet);
  }
});

test('manual mixed-stock sheets and missing or corrupt sheet mappings cannot pass or generate cutting output', () => {
  const project = fixture();
  const layout = packSheets(project);
  const custom = layout.placements.find((p) => p.partId === 'p1')!;
  const mixed = structuredClone(layout);
  mixed.placements.find((p) => p.partId === 'p1')!.sheet = layout.placements.find(
    (p) => p.partId === 'p0',
  )!.sheet;
  assert.ok(productionPreflight(project, mixed).some((d) => d.code === 'LAYOUT_STOCK_MISMATCH'));
  assert.throws(
    () => sheetSVG(project, mixed, mixed.placements.find((p) => p.partId === 'p1')!.sheet),
    (e: any) => e.code === 'LAYOUT_STOCK_MISMATCH',
  );
  assert.throws(
    () => sheetDXF(project, mixed, mixed.placements.find((p) => p.partId === 'p1')!.sheet),
    (e: any) => e.code === 'LAYOUT_STOCK_MISMATCH',
  );
  const legacy = structuredClone(layout);
  delete legacy.sheetStockIds;
  assert.ok(productionPreflight(project, legacy).some((d) => d.code === 'LAYOUT_STOCK_MISMATCH'));
  assert.throws(
    () => sheetSVG(project, legacy, custom.sheet),
    (e: any) => e.code === 'LAYOUT_STOCK_MISMATCH',
  );
  const corrupt = structuredClone(layout);
  corrupt.sheetStockIds!.pop();
  assert.ok(productionPreflight(project, corrupt).some((d) => d.code === 'INVALID_LAYOUT_STOCK'));
  const missing = structuredClone(layout);
  missing.sheetStockIds![custom.sheet] = 'deleted-stock';
  assert.ok(productionPreflight(project, missing).some((d) => d.code === 'INVALID_LAYOUT_STOCK'));
});

test('stock-specific thickness and bounds checks reject mismatches and stale layouts', () => {
  const project = fixture();
  const layout = packSheets(project);
  const placed = layout.placements.find((p) => p.partId === 'p1')!;
  project.parts[1].thickness = 2;
  assert.deepEqual(
    productionPreflight(project, layout)
      .filter((d) => d.code === 'STOCK_THICKNESS_MISMATCH')
      .map((d) => d.partId),
    ['p1'],
  );
  project.parts[1].thickness = 3;
  // This would fit the default 240 mm sheet, but not the assigned 100 mm sheet.
  placed.x = 120;
  assert.ok(
    productionPreflight(project, layout).some((d) => d.code === 'LAYOUT_OUT_OF_BOUNDS' && d.partId === 'p1'),
  );
  project.revision++;
  assert.ok(productionPreflight(project, layout).some((d) => d.code === 'LAYOUT_STALE'));
  project.parts[1].outline = rectangle(0, 0, 150, 130);
  assert.throws(
    () => packSheets(project),
    (e: any) => e.code === 'PART_EXCEEDS_SHEET' && e.message.includes('P2'),
  );
});

test('old default-stock layouts remain accepted and cut identically without a sheet mapping', () => {
  const project = fixture();
  project.parts = project.parts.filter((p) => !p.stockId);
  project.stocks = [];
  const layout = packSheets(project);
  const mapped = sheetSVG(project, layout, 0);
  delete layout.sheetStockIds;
  assert.deepEqual(
    productionPreflight(project, layout).filter((d) => d.severity === 'error'),
    [],
  );
  assert.equal(sheetSVG(project, layout, 0), mapped);
});

test('cutting and calibration files retain escaped stock identity and exact process notes outside CUT geometry', () => {
  const project = fixture();
  const layout = packSheets(project);
  const customSheet = layout.placements.find((p) => p.partId === 'p1')!.sheet;
  const original = calibrationSVG(project, 'plywood');
  const cut = (svg: string) => svg.match(/<g id="CUT"[\s\S]*?<\/g>/)![0];
  project.stocks![0].name = '桦木 <B> & "试样"';
  project.stocks![0].manufacturing.materialName = '木板 <A> & B';
  const svg = sheetSVG(project, layout, customSheet);
  const calibration = calibrationSVG(project, 'plywood');
  assert.match(
    svg,
    /<title>.*Stock plywood \/ 木板 &lt;A&gt; &amp; B \/ 3 mm \/ 100 × 90 mm \/ laser<\/title>/,
  );
  assert.match(svg, /<metadata>Stock plywood/);
  assert.ok(!svg.includes('<A>'));
  assert.ok(calibration.includes('桦木 &lt;B&gt; &amp; &quot;试样&quot; [plywood]'));
  assert.ok(calibration.includes('Laser kerf 0.4 mm: outer +0.2, holes -0.2 mm; apply before test.'));
  assert.equal(cut(calibration), cut(original));
  const standard = calibrationSVG(project);
  assert.ok(standard.includes('[default]'));
  assert.ok(standard.includes('Die-cut: no laser kerf compensation; test nominal CUT paths.'));
  assert.ok(!standard.includes('Apply laser kerf compensation'));
});

test('readiness uses each stock target DPI and minimum feature instead of the default board', () => {
  const project = fixture();
  const preset = MATERIAL_PRESETS.find((p) => p.scan)!;
  const material = project.materials[0];
  material.presetId = preset.id;
  material.texturePeriodMm = [
    (preset.scan!.color.width * 25.4) / 200,
    (preset.scan!.color.height * 25.4) / 200,
  ];
  project.layout = packSheets(project);
  const report = inspectReadiness(project);
  assert.deepEqual(
    report.printFaces.filter((f) => f.side === 'front').map((f) => f.targetDpi),
    [300, 150, 600, 150, 300],
  );
  assert.deepEqual(
    report.diagnostics.filter((d) => d.code === 'PRINT_EFFECTIVE_DPI_LOW').map((d) => d.partId),
    ['p0', 'p2', 'p4'],
  );
  project.parts[1].outline = rectangle(0, 0, 0.8, 20);
  project.stocks![0].manufacturing.minFeature = 0.5;
  project.manufacturing!.minFeature = 1;
  assert.ok(
    !productionPreflight(project, packSheets(project)).some(
      (d) => d.code === 'SMALL_PART' && d.partId === 'p1',
    ),
  );
});

test('independent stock bridge and spacing thresholds control manufacturing checks', () => {
  const project = fixture();
  const dumbbell: Part['outline'] = [
    [0, 0],
    [20, 0],
    [20, 9.5],
    [40, 9.5],
    [40, 0],
    [60, 0],
    [60, 20],
    [40, 20],
    [40, 10.5],
    [20, 10.5],
    [20, 20],
    [0, 20],
  ];
  project.parts[0].outline = structuredClone(dumbbell);
  project.parts[1].outline = structuredClone(dumbbell);
  project.stocks![0].manufacturing.minBridge = 0.5;
  project.layout = packSheets(project);
  assert.deepEqual(
    inspectReadiness(project)
      .diagnostics.filter((d) => d.code === 'OUTLINE_THIN_NECK')
      .map((d) => d.partId),
    ['p0'],
  );
  // A manually edited 2 mm gap passes the default setting but fails this stock's 4 mm spacing.
  project.manufacturing!.spacing = 1;
  project.parts[1].outline = rectangle(0, 0, 20, 20);
  project.parts[3].outline = rectangle(0, 0, 20, 20);
  const layout = packSheets(project);
  const a = layout.placements.find((p) => p.partId === 'p1')!;
  const b = layout.placements.find((p) => p.partId === 'p3')!;
  b.sheet = a.sheet;
  b.x = a.x + 22.4;
  b.y = a.y;
  assert.ok(
    productionPreflight(project, layout).some((d) => d.code === 'LAYOUT_SPACING' && d.partId === 'p3'),
  );
});

test('mixed-thickness connection honors actual host depth and the selected host clearance, with per-stock calibration', async () => {
  const project = fixture();
  project.parts = project.parts.slice(0, 2);
  project.parts[0].outline = rectangle(-20, 1.5, 40, 50);
  project.parts[0].position = [0, 0, 0];
  project.parts[1].outline = rectangle(-50, -50, 100, 100);
  project.parts[1].position = [0, 0, 0];
  project.parts[1].rotation = [-90, 0, 0];
  project.stocks![0].manufacturing.sheetWidth = 150;
  project.stocks![0].manufacturing.sheetHeight = 150;
  project.steps = project.steps.slice(0, 2);
  const args = {
    partA: 'p0',
    partB: 'p1',
    edgeCenter: [0, 1.5] as [number, number],
    width: 10,
    depth: 4,
    angle: -90,
    clearance: getPartManufacturing(project, project.parts[1]).fitClearance,
  };
  const plan = createConnectorCommands(project, args);
  assert.equal(plan.summary.childThickness, 2);
  assert.equal(plan.summary.hostThickness, 3);
  assert.equal(plan.summary.slot.thicknessWidth, 2.3);
  assert.equal(plan.summary.clearance, 0.3);
  assert.throws(
    () => createConnectorCommands(project, { ...args, depth: 2 }),
    (e: any) => e.code === 'CONNECTOR_DEPTH',
  );
  const engine = new EditorEngine();
  await engine.execute('kap_project_import_data', { project });
  await engine.execute('kap_batch', {
    projectId: project.id,
    expectedRevision: project.revision,
    commands: plan.commands,
  });
  const ready = engine.getProject();
  assert.deepEqual(
    productionPreflight(ready, packSheets(ready)).filter((d) => d.severity === 'error'),
    [],
  );
  assert.ok(calibrationSVG(project, 'plywood').includes('t=3 / gap=0.3 mm'));
  assert.ok(calibrationSVG(project).includes('t=2 / gap=0.15 mm'));
});
