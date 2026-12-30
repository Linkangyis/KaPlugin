import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../src/core/defaults';
import { rectangle, normalizeProfile, signedArea } from '../src/core/geometry';
import {
  DEFAULT_MANUFACTURING,
  offsetProfile,
  offsetArtworkProfile,
  packSheets,
  productionPreflight,
  productionPadding,
  ringDistance,
  sheetSVG,
  sheetDXF,
} from '../src/manufacturing/model';
import type { Part, Project, Vec2, ManufacturingSettings } from '../src/core/types';
import { EditorEngine } from '../src/core/engine';
import { createConnectorCommands } from '../src/manufacturing/connectors';

function projectWithProfiles(
  profiles: Array<{ outline: Vec2[]; holes?: Vec2[][] }>,
  settings: Partial<ManufacturingSettings> = {},
): Project {
  const p = createProject('生产预检回归');
  p.manufacturing = { ...DEFAULT_MANUFACTURING, ...settings };
  p.parts = profiles.map((profile, i): Part => ({
    id: `part_${i}`,
    code: `P${i + 1}`,
    name: `板片 ${i + 1}`,
    outline: profile.outline,
    holes: profile.holes ?? [],
    thickness: 2,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    moduleId: null,
    materialId: p.materials[0].id,
    visible: true,
    locked: false,
    notes: '',
  }));
  return p;
}
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.001, `${a} != ${b}`);

test('kerf offset preserves outer/hole topology and expands outside while shrinking holes', () => {
  const p = projectWithProfiles([{ outline: rectangle(0, 0, 100, 60), holes: [rectangle(20, 20, 20, 20)] }]);
  const rings = offsetProfile(p.parts[0], 0.2);
  assert.equal(rings.length, 2);
  normalizeProfile({ outline: rings[0], holes: rings.slice(1) });
  close(Math.abs(signedArea(rings[0])), 100.4 * 60.4);
  close(Math.abs(signedArea(rings[1])), 19.6 * 19.6);
  p.parts[0].outline.reverse();
  p.parts[0].holes[0].reverse();
  assert.deepEqual(offsetProfile(p.parts[0], 0.2), rings);
});

test('vanishing hole is an error in preflight and both cutting exporters', () => {
  const p = projectWithProfiles(
    [{ outline: rectangle(0, 0, 100, 60), holes: [rectangle(20, 20, 0.2, 20)] }],
    { process: 'laser', kerf: 0.4, minFeature: 0 },
  );
  const layout = {
    placements: [{ partId: p.parts[0].id, sheet: 0, x: 20, y: 20, rotation: 0 as const }],
    sheetCount: 1,
    sourceRevision: p.revision,
  };
  assert.throws(
    () => offsetProfile(p.parts[0], 0.2),
    (e: any) =>
      e.code === 'KERF_TOPOLOGY_CHANGE' && e.details.before.holes === 1 && e.details.after.holes === 0,
  );
  assert.ok(
    productionPreflight(p, layout).some((d) => d.code === 'KERF_TOPOLOGY_CHANGE' && d.severity === 'error'),
  );
  assert.throws(() => sheetSVG(p, layout, 0));
  assert.throws(() => sheetDXF(p, layout, 0));
  assert.throws(() => packSheets(p));
});

test('offset that separates a connected part or erases it is rejected', () => {
  const outline: Vec2[] = [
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
  const p = projectWithProfiles([{ outline }]);
  assert.throws(
    () => offsetProfile(p.parts[0], -0.6),
    (e: any) => e.code === 'KERF_TOPOLOGY_CHANGE' && e.details.after.components === 2,
  );
  assert.throws(
    () => offsetProfile(p.parts[0], -100),
    (e: any) => e.code === 'KERF_COLLAPSE',
  );
});

test('artwork bleed may cover a narrow slot while cutting compensation remains strict', () => {
  const p = projectWithProfiles([{ outline: rectangle(0, 0, 60, 40), holes: [rectangle(20, 20, 10, 2.2)] }]);
  assert.equal(offsetArtworkProfile(p.parts[0], 3).length, 1);
  assert.throws(
    () => offsetProfile(p.parts[0], 3),
    (e: any) => e.code === 'KERF_TOPOLOGY_CHANGE',
  );
  assert.equal(offsetProfile(p.parts[0], 0).length, 2);
});

test('thin bridges between holes and outer-vertex-to-hole-edge are detected', () => {
  const p = projectWithProfiles(
    [{ outline: rectangle(0, 0, 100, 60), holes: [rectangle(20, 20, 10, 20), rectangle(30.2, 20, 10, 20)] }],
    { minBridge: 2 },
  );
  close(ringDistance(p.parts[0].holes[0], p.parts[0].holes[1]), 0.2);
  assert.ok(
    productionPreflight(p, packSheets(p)).some(
      (d) => d.code === 'THIN_BRIDGE' && d.message.includes('孔 1 与孔 2'),
    ),
  );
  const concave: Vec2[] = [
    [0, 0],
    [100, 0],
    [100, 80],
    [60, 80],
    [50, 32],
    [40, 80],
    [0, 80],
  ];
  const hole = rectangle(20, 10, 60, 20);
  const q = projectWithProfiles([{ outline: concave, holes: [hole] }], { minBridge: 3 });
  normalizeProfile(q.parts[0]);
  close(ringDistance(hole, concave), 2);
  assert.ok(
    productionPreflight(q, packSheets(q)).some((d) => d.code === 'THIN_BRIDGE' && d.message.includes('2.00')),
  );
});

test('nesting reserves the larger of bleed and kerf plus requested actual-path spacing', () => {
  const p = projectWithProfiles(
    [{ outline: rectangle(0, 0, 20, 20) }, { outline: rectangle(0, 0, 20, 20) }],
    { process: 'laser', kerf: 1, bleed: 0, margin: 10, spacing: 3, sheetWidth: 100, sheetHeight: 100 },
  );
  const layout = packSheets(p);
  close(productionPadding(p.parts[0], p.manufacturing!), 0.5);
  close(layout.placements[0].x, 10.5);
  close(layout.placements[1].x - layout.placements[0].x - 20, 4);
  assert.deepEqual(
    productionPreflight(p, layout).filter((d) => d.severity === 'error'),
    [],
  );
  const art = projectWithProfiles([{ outline: rectangle(0, 0, 20, 20) }], {
    process: 'laser',
    kerf: 0.2,
    bleed: 3,
  });
  close(productionPadding(art.parts[0], art.manufacturing!), 3);
});

test('acute miter growth is included in actual compensated nesting envelope', () => {
  const p = projectWithProfiles(
    [
      {
        outline: [
          [0, 0],
          [20, 0],
          [10, 14],
        ],
      },
    ],
    { process: 'laser', kerf: 1, bleed: 0, margin: 10, spacing: 2, sheetWidth: 100, sheetHeight: 100 },
  );
  const padding = productionPadding(p.parts[0], p.manufacturing!);
  assert.ok(padding > 0.5);
  const layout = packSheets(p);
  close(layout.placements[0].x, 10 + padding);
  assert.deepEqual(
    productionPreflight(p, layout).filter((d) => d.severity === 'error'),
    [],
  );
  p.manufacturing!.bleed = 3;
  assert.ok(productionPadding(p.parts[0], p.manufacturing!) > 3);
});

test('manual nominal layouts cannot hide compensated overlap, inadequate spacing or boundary escape', () => {
  const p = projectWithProfiles(
    [{ outline: rectangle(0, 0, 20, 20) }, { outline: rectangle(0, 0, 20, 20) }],
    { process: 'laser', kerf: 1, bleed: 0, margin: 10, spacing: 3, sheetWidth: 100, sheetHeight: 100 },
  );
  const placements = [
    { partId: p.parts[0].id, sheet: 0, x: 10.5, y: 10.5, rotation: 0 as const },
    { partId: p.parts[1].id, sheet: 0, x: 30.5, y: 10.5, rotation: 0 as const },
  ];
  const layout = { placements, sheetCount: 1, sourceRevision: 0 };
  assert.ok(
    productionPreflight(p, layout).some((d) => d.code === 'LAYOUT_OVERLAP' && d.severity === 'error'),
  );
  placements[1].x = 32.5;
  assert.ok(
    productionPreflight(p, layout).some((d) => d.code === 'LAYOUT_SPACING' && d.severity === 'error'),
  );
  placements[0].x = 10;
  assert.ok(
    productionPreflight(p, layout).some((d) => d.code === 'LAYOUT_OUT_OF_BOUNDS' && d.severity === 'error'),
  );
});

test('multiple rotated sheets are complete, nonoverlapping and stale layouts block production', () => {
  const p = projectWithProfiles(
    Array.from({ length: 28 }, (_, i) => ({
      outline: rectangle(-5, -5, 14 + (i % 5) * 3, 10 + (i % 7) * 2),
    })),
    { process: 'laser', kerf: 0.2, bleed: 1, spacing: 2, margin: 5, sheetWidth: 75, sheetHeight: 64 },
  );
  const layout = packSheets(p);
  assert.equal(layout.placements.length, 28);
  assert.ok(layout.sheetCount > 1);
  assert.deepEqual(
    productionPreflight(p, layout).filter((d) => d.severity === 'error'),
    [],
  );
  p.revision++;
  assert.ok(productionPreflight(p, layout).some((d) => d.code === 'LAYOUT_STALE' && d.severity === 'error'));
});

test('production preflight requires full tab fit and clearly warns on anchor-only connections', async () => {
  const p = projectWithProfiles([
    { outline: rectangle(-20, 1, 40, 50) },
    { outline: rectangle(-50, -50, 100, 100) },
  ]);
  p.parts[1].rotation = [-90, 0, 0];
  const engine = new EditorEngine();
  await engine.execute('kap_project_import_data', { project: p });
  const plan = createConnectorCommands(engine.getProject(), {
    partA: p.parts[0].id,
    partB: p.parts[1].id,
    edgeCenter: [0, 1],
    width: 10,
    depth: 4,
    angle: -90,
    clearance: 0.2,
  });
  await engine.execute('kap_batch', { projectId: p.id, commands: plan.commands });
  const ready = engine.getProject();
  assert.deepEqual(
    productionPreflight(ready, packSheets(ready)).filter((d) => d.severity === 'error'),
    [],
  );
  for (const change of [
    (q: Project) => (q.parts[0].thickness = 4),
    (q: Project) => (q.joints[0].tab!.depth = 1),
    (q: Project) => (q.parts[0].rotation = [0, 0, 90]),
    (q: Project) => (q.joints[0].anchorA[0] += 2),
  ]) {
    const bad = structuredClone(ready);
    change(bad);
    assert.ok(
      productionPreflight(bad, packSheets(bad)).some(
        (d) => d.code === 'JOINT_FIT_FAILED' && d.severity === 'error',
      ),
    );
  }
  const legacy = structuredClone(ready);
  delete legacy.joints[0].tab;
  const diagnostics = productionPreflight(legacy, packSheets(legacy));
  assert.ok(diagnostics.some((d) => d.code === 'JOINT_SECTION_UNVERIFIED' && d.severity === 'warning'));
  assert.deepEqual(
    diagnostics.filter((d) => d.severity === 'error'),
    [],
  );
  legacy.joints.push({ ...structuredClone(legacy.joints[0]), id: 'same-name-other-joint' });
  assert.equal(
    productionPreflight(legacy, packSheets(legacy)).filter((d) => d.code === 'JOINT_SECTION_UNVERIFIED')
      .length,
    2,
  );
});
