import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorEngine } from '../src/core/engine';
import { projectionExample } from '../src/projection/example';
import { detectTabs, manualTabs, boundsOf, tabEdges } from '../src/projection/features';
import { status, verifyLink } from '../src/projection/links';
import { straightEdges, createTabs, defaultEdge } from '../src/projection/create';
import { materialSection } from '../src/projection/section';
import { inspectAssembly } from '../src/manufacturing/assembly-inspection';
import { inspectConnections } from '../src/manufacturing/connection-inspection';
import { inspectSolidPair } from '../src/manufacturing/solid-inspection';
import { DEFAULT_MANUFACTURING } from '../src/manufacturing/stocks';
import { sheetSVG, sheetDXF, packSheets, productionPreflight } from '../src/manufacturing/model';
import { zipProject, decodeProject } from '../src/io/project';
import { rectangle, partArea } from '../src/core/geometry';
import type { Vec2 } from '../src/core/types';

const close = (v: number, w: number) => assert.ok(Math.abs(v - w) < 0.0002, v + ' ≠ ' + w);
async function create(p = projectionExample()) {
  const e = new EditorEngine();
  await e.execute('kap_project_import_data', { project: p });
  const pair = { partA: p.parts[0].id, partB: p.parts[1].id };
  const current = () => e.activeProject!;
  const exec = (tool: string, args: object = {}) => e.execute('kap_' + tool, { projectId: p.id, ...args });
  const write = (name: string, args: object) => exec(name, { expectedRevision: current().revision, ...args });
  return { e, p, pair, current, exec, write };
}
test('five unequal tabs, dry run, closed slots, assembly, cut layers, roundtrip and undo', async () => {
  const { p, pair, current, write, exec } = await create();
  const found = await exec('tab_detect', { partA: pair.partA });
  assert.deepEqual(
    found.features.map((f: any) => f.width),
    [12, 8, 10, 14, 9],
  );
  assert.equal(found.features[0].boardSpan, 126);
  assert.deepEqual(found.features[0].edgeDistances, [8, 106]);
  assert.equal(materialSection(p.parts[0], p.parts[1], 0.5).envelope.length, 5);
  assert.deepEqual(
    found.features.slice(1).map((f: any) => f.pitch),
    [27, 20, 22, 28],
  );
  const plan = await exec('projection_preview', pair);
  assert.deepEqual(current(), p);
  assert.equal(plan.fits, true);
  assert.equal(plan.after.holes.length, 5);
  assert.equal(plan.slots[1].through, true);
  const result = await write('projection_apply', { ...pair, connect: true });
  const after = current();
  assert.equal(result.holes, 5);
  assert.deepEqual(after.parts[0], p.parts[0]);
  assert.equal(after.joints.length, 5);
  assert.equal(status(after, after.projections![0]), 'synced');
  assert.deepEqual(
    inspectAssembly(after).diagnostics.filter((x) => x.severity === 'error'),
    [],
  );
  assert.ok((await exec('joint_check')).checks.every((c: any) => c.aligned));
  const layout = packSheets(after);
  assert.deepEqual(
    productionPreflight(after, layout).filter((x) => x.severity === 'error'),
    [],
  );
  assert.equal((sheetDXF(after, layout, 0).match(/LWPOLYLINE/g) || []).length, 7);
  assert.ok(sheetSVG(after, layout, 0).includes(pair.partB));
  const opened = await decodeProject(await zipProject(after), 'five.kaproj');
  assert.deepEqual(opened.projections, after.projections);
  assert.equal(verifyLink(opened, opened.projections![0]), undefined);
  await exec('history_undo');
  assert.deepEqual(current().parts, p.parts);
  assert.equal(current().projections, undefined);
  await exec('history_redo');
  assert.deepEqual(current().projections, after.projections);
});

test('two roof edges and a bottom row retain separate identities across rotation, references, switching, and undo', async () => {
  const p = projectionExample();
  const [a, b] = p.parts;
  // Symmetric gable with two tongues on the bottom and one on each pitched side.
  a.outline = [
    [-40, 0],
    [-32, 0],
    [-32, -5],
    [-19, -5],
    [-19, 0],
    [20, 0],
    [20, -5],
    [30, -5],
    [30, 0],
    [40, 0],
    [40, 40],
    [30, 50],
    [34, 54],
    [24, 64],
    [20, 60],
    [0, 80],
    [-20, 60],
    [-24, 64],
    [-34, 54],
    [-30, 50],
    [-40, 40],
  ];
  a.position = [0, 0, 0];
  b.position = [0, -1, 0];
  const { pair, exec, write, current } = await create(p);
  const found = await exec('tab_detect', { partA: pair.partA });
  assert.deepEqual(
    found.edges.map((v: any) => [v.label, v.tabIds.length]),
    [
      ['下边', 2],
      ['右上斜边', 1],
      ['左上斜边', 1],
    ],
  );
  const [bottom, right, left] = found.edges;
  const live = await exec('projection_preview', pair);
  assert.deepEqual(live.selectedTabIds, bottom.tabIds);
  assert.ok(live.fits);
  await write('projection_apply', { ...pair, referenceOnly: true });
  await exec('history_undo');
  for (const edge of [right, left, bottom]) {
    const args = { ...pair, tabIds: edge.tabIds, placement: { point: [0, 0], rotation: 180, face: 'back' } };
    const preview = await exec('projection_preview', args);
    assert.ok(preview.fits, JSON.stringify(preview.problems));
    assert.equal(preview.slots.length, edge.tabIds.length);
    assert.deepEqual(preview.selectedTabIds, edge.tabIds);
  }
  const { id } = await write('projection_apply', {
    ...pair,
    tabIds: right.tabIds,
    placement: { point: [0, 0] },
  });
  const edited = { projectionId: id, tabIds: bottom.tabIds, placement: { point: [0, 0], face: 'front' } };
  assert.equal((await exec('projection_preview', edited)).after.holes.length, 2);
  await write('projection_update', edited);
  assert.deepEqual(current().parts[0], a);
  assert.equal(current().parts[1].holes.length, 2);
  assert.ok(current().projections![0].roots.every((r) => r.every((v) => v[1] === 0)));
  await exec('history_undo');
  assert.equal(current().parts[1].holes.length, 1);
  await assert.rejects(write('projection_update', { ...edited, tabIds: ['tab-unknown'] }));
  assert.equal(current().parts[1].holes.length, 1);
});
test('parallel shoulders at different elevations stay distinct, including manual roots', () => {
  const [a] = projectionExample().parts;
  a.outline = [
    [-30, 0],
    [30, 0],
    [30, 20],
    [22, 20],
    [22, 24],
    [12, 24],
    [12, 20],
    [0, 20],
    [0, 32],
    [-10, 32],
    [-10, 36],
    [-20, 36],
    [-20, 32],
    [-30, 32],
  ];
  const edges = tabEdges(
    manualTabs(a, [
      [
        [22, 20],
        [12, 20],
      ],
      [
        [-10, 32],
        [-20, 32],
      ],
    ]),
  );
  assert.deepEqual(
    edges.map((e) => e.label),
    ['上边 1', '上边 2'],
  );
  assert.deepEqual(
    tabEdges(detectTabs(a)).map((e) => e.label),
    edges.map((e) => e.label),
  );
});

test('create three real tabs, slots, links and joints as a single undoable edit', async () => {
  const p = projectionExample();
  const [a, b] = p.parts;
  a.outline = rectangle(-63, 0, 126, 36);
  const { pair, exec, write, current } = await create(p);
  const info = await exec('tab_detect', { partA: a.id });
  assert.equal(info.features.length, 0);
  const choice = defaultEdge(info.straightEdges, a, b);
  assert.equal(choice.edge.index, 2);
  assert.ok(choice.placed);
  const newTab = { edgeIndex: 2, width: 9, depth: 4, count: 3, pitch: 24, offset: 3, name: '顶边插接' };
  const req = { ...pair, newTab };
  const preview = await exec('projection_preview', req);
  assert.equal(preview.fits, true, JSON.stringify(preview.problems));
  assert.equal(preview.placed, true);
  assert.equal(preview.slots.length, 3);
  assert.equal(preview.sourceAfter.outline.length, 16);
  assert.deepEqual(
    preview.features.map((x: any) => x.center),
    [
      [21, 36],
      [-3, 36],
      [-27, 36],
    ],
  );
  assert.deepEqual(current(), p);
  const added = await write('projection_apply', { ...req, connect: true });
  const end = current();
  assert.equal(added.createdTabs, 3);
  assert.equal(added.holes, 3);
  assert.equal(added.jointIds.length, 3);
  assert.equal(end.joints[0].name, '顶边插接 1');
  assert.deepEqual(end.parts[0].outline, preview.sourceAfter.outline);
  assert.deepEqual(end.parts[1].holes, preview.after.holes);
  assert.equal(verifyLink(end, end.projections![0]), undefined);
  assert.ok((await exec('projection_check', { projectionId: added.id })).items[0].fits);
  assert.equal(detectTabs(end.parts[0]).length, 3);
  const reopened = await decodeProject(await zipProject(end), 'created.kaproj');
  assert.equal(verifyLink(reopened, reopened.projections![0]), undefined);
  await exec('history_undo');
  assert.deepEqual(current().parts, p.parts);
  assert.equal(current().joints.length, 0);
  await exec('history_redo');
  assert.deepEqual(current().projections, end.projections);
});
test('generated sloped roots, separate source and receiver planes, failure never modifies either board', async () => {
  const p = projectionExample();
  const [a, b] = p.parts;
  a.outline = [
    [-44, 0],
    [44, 0],
    [44, 20],
    [0, 53],
    [-44, 20],
  ];
  a.holes = [rectangle(-2, 8, 4, 4).reverse()];
  b.rotation = [17, -28, 31];
  const { pair, write, current, exec } = await create(p);
  const newTab = { edgeIndex: 2, width: 8, depth: 9, count: 2, pitch: 18 };
  const req = { ...pair, newTab, placement: { point: [0, 0], inclination: 45, face: 'back' } };
  const plan = await exec('projection_preview', req);
  assert.ok(plan.fits && !plan.placed, JSON.stringify(plan.problems));
  assert.equal(plan.sourceAfter.holes.length, 1);
  for (const bad of [
    { width: 20 },
    { count: 3.5 },
    { pitch: 7 },
    { pitch: undefined },
    { edgeIndex: 55 },
    { offset: 29 },
    { depth: 1 },
  ]) {
    await assert.rejects(write('projection_apply', { ...req, newTab: { ...newTab, ...bad } }));
  }
  for (const change of [
    { connect: true },
    {
      roots: [
        [
          [0, 0],
          [1, 0],
        ],
      ],
    },
    { referenceOnly: true },
    { tabIds: ['root-1'] },
    { expectedRevision: 10101 },
  ]) {
    await assert.rejects(write('projection_apply', { ...req, ...change }));
  }
  assert.deepEqual(current(), p);
  await write('projection_apply', { ...req, moveSource: true, connect: true });
  assert.equal(verifyLink(current(), current().projections![0]), undefined);
  await exec('history_undo');
  await exec('part_update', { partId: a.id, changes: { locked: true } });
  const locked = current();
  await assert.rejects(write('projection_apply', req));
  assert.deepEqual(current(), locked);
});
test('single-board tabs keep prior holes and reject intrusion into another shoulder', () => {
  const [a] = projectionExample().parts;
  const shape = straightEdges(a).find((e) => e.label === '下边')!;
  const spec = { edgeIndex: shape.index, width: 9, depth: 4, count: 2, pitch: 36 };
  const made = createTabs(a, spec);
  close(partArea(made.profile) - partArea(a), 72);
  assert.equal(detectTabs({ ...a, ...made.profile }).length, 7);
  a.outline = [
    [-20, 0],
    [20, 0],
    [20, 40],
    [10, 40],
    [10, 12],
    [-10, 12],
    [-10, 40],
    [-20, 40],
  ];
  assert.throws(() => createTabs(a, { edgeIndex: 3, width: 6, depth: 24 }));
});

test('insufficient depth is cuttable but cannot create a joint, locked input can be measured', async () => {
  const p = projectionExample();
  const [a, b] = p.parts;
  a.locked = true;
  b.thickness = 3;
  const { pair, exec, write, current } = await create(p);
  const args = { ...pair, placement: { inclination: 30, point: [0, 0] } };
  const plan = await exec('projection_preview', args);
  assert.ok(plan.cuttable && !plan.fits);
  assert.ok(plan.problems.some((v: any) => v.code === 'DEPTH'));
  await assert.rejects(write('projection_apply', { ...args, moveSource: true }));
  await assert.rejects(write('projection_apply', { ...args, connect: true }));
  assert.deepEqual(current(), p);
  await write('projection_apply', args);
  assert.deepEqual(current().parts[0], a);
  assert.equal(current().parts[1].holes.length, 5);
  assert.equal(current().joints.length, 0);
});
test('overrides switch back to stock, winding-independent matching, stock change, hook veto and atomic stage', async () => {
  const { e, pair, exec, write, current } = await create();
  const events: string[] = [];
  e.projectionEvent = async (name) => {
    events.push(name);
    if (name === 'onWillApplyProjection') {
      throw Error('veto');
    }
  };
  await assert.rejects(write('projection_apply', pair), /veto/);
  assert.equal(current().parts[1].holes.length, 0);
  assert.ok(!events.includes('onDidApplyProjection'));
  e.projectionEvent = async (name) => {
    events.push(name);
  };
  const stage = await write('edit_stage', {
    label: '多孔',
    commands: [
      {
        name: 'kap_projection_apply',
        as: 'cut',
        args: { ...pair, expectedRevision: current().revision, clearance: 0.25 },
      },
    ],
  });
  const projectionId = stage.idMap.cut;
  assert.ok(projectionId && events.includes('onDidApplyProjection'));
  const p = current();
  const b = p.parts[1];
  b.holes.reverse();
  b.holes.forEach((h) => h.unshift(h.pop()!));
  assert.equal(status(p, p.projections![0]), 'synced');
  await write('projection_update', { projectionId, stockFit: true });
  assert.equal(current().projections![0].clearance, 0.15);
  await exec('settings_update', { changes: { clearance: 0.09 } });
  assert.equal((await exec('projection_list', {})).items[0].state, 'stale');
  await write('projection_update', { projectionId });
  close(current().projections![0].clearance, 0.09);
});
test('real thickness, both faces, arbitrary world rotation, 30–90 degree straight cuts', async () => {
  for (const angle of [90, 60, 45, 30]) {
    for (const face of ['front', 'back']) {
      const p = projectionExample();
      const [a, b] = p.parts;
      a.outline = a.outline.map(([x, y]) => [x, y === 44 ? 48 : y]);
      b.thickness = 3;
      b.stockId = 'birch';
      b.rotation = [33, -51, 82];
      b.position = [410, -76, 198];
      p.stocks = [
        {
          id: 'birch',
          name: '3 mm',
          manufacturing: {
            ...DEFAULT_MANUFACTURING,
            materialThickness: 3,
            fitClearance: 0.08,
            process: 'laser',
            kerf: 0.16,
          },
        },
      ];
      const { current, exec, write, pair } = await create(p);
      const args = { ...pair, placement: { point: [3, -1], face, inclination: angle } };
      const plan = await exec('projection_preview', args);
      const box = boundsOf(plan.slots[0].cuts[0]);
      close(box.maxX - box.minX, 12.08);
      close(
        box.maxY - box.minY,
        2 / Math.sin((angle * Math.PI) / 180) + 3 / Math.tan((angle * Math.PI) / 180) + 0.08,
      );
      assert.equal(plan.slots[0].face, face);
      assert.equal(plan.cuttable, true);
      assert.equal(plan.fits, true, JSON.stringify(plan.problems));
      await write('projection_apply', { ...args, connect: true, moveSource: true });
      const after = current();
      assert.equal(inspectSolidPair(after.parts[0], after.parts[1]).intersects, false);
      assert.deepEqual(inspectConnections(after).diagnostics, []);
      const prior = after.projections![0];
      assert.equal(verifyLink(after, prior), undefined);
      const replay = await exec('projection_preview', { projectionId: prior.id, useCurrent: true });
      close(partArea(replay.after), partArea(after.parts[1]));
    }
  }
});
test('opening only holds reference without weld, conflicts preserve edits and reject stale revision', async () => {
  const { pair, current, p, write, exec } = await create();
  const args = { ...pair, placement: { point: [-2, 3], inclination: 45, rotation: 9 } };
  const { id } = await write('projection_apply', args);
  const start = current();
  assert.equal(start.joints.length, 0);
  assert.deepEqual(start.parts[0], p.parts[0]);
  assert.equal(status(start, start.projections![0]), 'unplaced');
  await assert.rejects(write('projection_update', { projectionId: id, connect: true }));
  await write('projection_update', { projectionId: id, moveSource: true, connect: true });
  const bound = current();
  assert.equal(bound.joints.length, 5);
  const changed = structuredClone(bound.parts[0].outline);
  changed[2][0]++;
  changed[3][0]++;
  await exec('profile_set', { partId: pair.partA, outline: changed });
  const edited = current();
  assert.equal(status(edited, edited.projections![0]), 'stale');
  assert.ok(inspectConnections(edited).invalidJoints.length);
  await assert.rejects(write('projection_update', { projectionId: id, expectedRevision: start.revision }));
  await write('projection_update', { projectionId: id });
  assert.equal(current().joints.length, 5);
  const hole = structuredClone(current().parts[1].holes[0]);
  hole[0][0] += 0.1;
  await exec('profile_hole_update', { partId: pair.partB, holeIndex: 0, outline: hole });
  const clash = current();
  assert.equal(status(clash, clash.projections![0]), 'conflict');
  await assert.rejects(write('projection_update', { projectionId: id }));
  assert.deepEqual(current(), clash);
  await write('projection_detach', { projectionId: id });
  assert.deepEqual(current().parts, clash.parts);
  assert.equal(current().joints.length, 0);
});
test('manual trapezoid, reversed insertion, actual undercut and explicit swept relief', async () => {
  const p = projectionExample();
  const [a] = p.parts;
  a.outline = [
    [-24, 0],
    [24, 0],
    [24, 36],
    [5, 36],
    [8, 43],
    [1, 44],
    [-5, 43],
    [-5, 36],
    [-24, 36],
  ];
  const roots: [Vec2, Vec2][] = [
    [
      [5, 36],
      [-5, 36],
    ],
  ];
  assert.equal(manualTabs(a, roots)[0].width, 10);
  const { pair, exec, write, current } = await create(p);
  const preview = await exec('projection_preview', { ...pair, roots });
  assert.equal(preview.fits, false);
  assert.ok(preview.problems.some((x: any) => x.code === 'BLOCKED'));
  const wider = await exec('projection_preview', { ...pair, roots, relief: true });
  assert.equal(wider.fits, true, JSON.stringify(wider.problems));
  assert.ok(partArea(wider.after) < partArea(preview.after));
  await write('projection_apply', { ...pair, roots, relief: true, connect: true });
  assert.equal(verifyLink(current(), current().projections![0]), undefined);
});
test('edge notches require explicit opt-in, locked parts and current holes are protected', async () => {
  const p = projectionExample();
  const [a, b] = p.parts;
  b.outline = rectangle(-54, -35, 128, 70);
  b.outline[0][0] = -50;
  b.outline[3][0] = -50;
  const { pair, exec, write, current } = await create(p);
  assert.ok(!(await exec('projection_preview', pair)).cuttable);
  await assert.rejects(write('projection_apply', pair));
  assert.deepEqual(current(), p);
  const edge = await exec('projection_preview', { ...pair, edge: true });
  assert.ok(edge.cuttable, JSON.stringify(edge.problems));
  const { id } = await write('projection_apply', { ...pair, edge: true });
  assert.equal(current().parts[1].holes.length, 4);
  assert.equal(status(current(), current().projections![0]), 'synced');
  await write('projection_update', { projectionId: id, clearance: 0.2 });
  await exec('part_update', { partId: b.id, changes: { locked: true } });
  await assert.rejects(write('projection_update', { projectionId: id }));
  await exec('part_update', { partId: b.id, changes: { locked: false } });
  await write('projection_detach', { projectionId: id });
  await assert.rejects(write('projection_apply', { ...pair, edge: true }));
  await exec('part_delete', { partId: a.id });
  assert.equal(current().parts.length, 1);
});
test('reference, module duplicate/remap, global rigid changes, removal and rollback', async () => {
  const p = projectionExample();
  const ids = p.parts.map((v) => v.id);
  const { pair, write, exec, current } = await create(p);
  const { id } = await write('projection_apply', { ...pair, referenceOnly: true });
  assert.equal(current().parts[1].holes.length, 0);
  assert.equal(current().joints.length, 0);
  const { id: moduleId } = await exec('module_create', { name: 'all', partIds: ids });
  await write('projection_update', { projectionId: id, connect: true });
  const { idMap } = await exec('module_duplicate', { moduleId, offset: [220, 0, 0] });
  const copies = current();
  assert.equal(copies.projections!.length, 2);
  const l = copies.projections![1];
  assert.equal(l.partA, idMap[ids[0]]);
  assert.equal(verifyLink(copies, l), undefined);
  await exec('module_transform', { moduleId, rotation: [11, 24, -8], translation: [46, 3, -16] });
  assert.equal(status(current(), current().projections![0]), 'synced');
  await exec('part_delete', { partId: ids[0] });
  assert.equal(current().projections!.length, 1);
  assert.equal(current().parts.find((b) => b.id === ids[1])!.holes.length, 5);
  const before = current();
  await assert.rejects(
    exec('batch', {
      commands: [
        { name: 'kap_projection_detach', args: { projectionId: l.id, expectedRevision: before.revision } },
        { name: 'kap_part_delete', args: { partId: 'missing' } },
      ],
    }),
  );
  assert.deepEqual(current(), before);
});
