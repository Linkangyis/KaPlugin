import assert from 'node:assert/strict';
import test from 'node:test';
import Ajv from 'ajv';
import { createProject } from '../src/core/defaults';
import type { Project, Part } from '../src/core/types';
import { getManufacturing } from '../src/manufacturing/stocks';
import { G2_TOOLS, G2_CREATORS } from '../src/mechanics/g2-tools-schema';
import {
  mutateG2Command,
  readG2Command,
  assertG2Generation,
  g2References,
  assertG2PartDeletion,
  reconcileG2PartChanges,
  type G2ProfileRecord,
} from '../src/mechanics/g2-commands';
import {
  mutateMechanicsCommand,
  readMechanicsCommand,
  mechanicsReferences,
  reconcileMechanicsPartChanges,
} from '../src/mechanics/commands';
import { mechanicsSchema } from '../src/mechanics/schema';
import { validateMechanics, validateMechanicsReadiness } from '../src/mechanics/validation';
import { geometryDigest, recipeDigest } from '../src/mechanics/generation-stamp';
import { EditorEngine } from '../src/core/engine';
import { DOMAIN_TOOLS } from '../src/core/schema';
import { decodeProject, zipProject } from '../src/io/project';

const ajv = new Ajv({ strict: true, allErrors: true });
const validators = new Map(G2_TOOLS.map((tool) => [tool.name, ajv.compile(tool.inputSchema)]));
const dataValidator = ajv.compile(mechanicsSchema);
function project(): Project {
  const p = createProject('G2真实领域');
  p.stocks = [
    {
      id: 'wood3',
      name: '3mm木板',
      manufacturing: { ...getManufacturing(p), materialThickness: 3, minBridge: 1, minFeature: 0.2 },
    },
  ];
  return p;
}
async function command(p: Project, name: string, args: Record<string, any> = {}) {
  const parameters = { projectId: p.id, ...args };
  const validate = validators.get(name);
  if (validate) {
    assert.ok(validate(parameters), `${name}: ${JSON.stringify(validate.errors)}`);
  }
  // Same failure-atomic contract as the actual EditorEngine transaction.
  const draft = structuredClone(p);
  const result =
    (await mutateG2Command(draft, name, parameters)) ??
    (await mutateMechanicsCommand(draft, name, parameters));
  assert.ok(result, `No handler for ${name}`);
  assert.ok(dataValidator(draft.mechanics), JSON.stringify(dataValidator.errors));
  const errors = validateMechanics(draft).filter((item) => item.severity === 'error');
  assert.deepEqual(errors, []);
  await reconcileMechanicsPartChanges(p, draft);
  Object.assign(p, draft);
  return result;
}
const internal = (p: Project, args = {}) =>
  command(p, 'kap_internal_gear_create', {
    parameters: { teeth: 60, moduleMm: 2 },
    stockId: 'wood3',
    ...args,
  });
const rack = (p: Project, args = {}) =>
  command(p, 'kap_rack_create', { parameters: { teeth: 12, moduleMm: 2 }, stockId: 'wood3', ...args });
const external = (p: Project, args = {}) =>
  command(p, 'kap_gear_create', { parameters: { teeth: 20, moduleMm: 2 }, stockId: 'wood3', ...args });
const body = (p: Project, partIds: string[], args = {}) =>
  command(p, 'kap_body_create', { partIds, ...args });

test('G2 reads/previews leave old projects byte-for-byte unchanged and every declared tool schema compiles', async () => {
  const p = project();
  const before = JSON.stringify(p);
  for (const kind of ['internal_gear', 'rack', 'cam']) {
    const preview = await readG2Command(p, `kap_${kind}_preview`, {
      parameters:
        kind === 'cam' ? { baseRadiusMm: 40, liftMm: 5, rollerRadiusMm: 3 } : { teeth: 60, moduleMm: 2 },
      stockId: 'wood3',
    });
    assert.equal(preview!.thicknessMm, 3);
    assert.ok(!preview!.outline);
    assert.ok(preview!.metrics);
  }
  for (const tool of G2_TOOLS) {
    assert.equal(validators.get(tool.name)!({}), false, `${tool.name} requires projectId`);
  }
  for (const kind of [
    'internal_gear',
    'rack',
    'cam',
    'fixed_gear_binding',
    'internal_mesh',
    'rack_mesh',
    'planetary',
  ]) {
    assert.equal((await readG2Command(p, `kap_${kind}_list`, {}))!.total, 0);
  }
  assert.equal(await readG2Command(p, 'kap_unknown_g2', {}), null);
  assert.equal(await mutateG2Command(p, 'kap_unknown_g2', {}), null);
  assert.equal(JSON.stringify(p), before);
  assert.ok(!p.mechanics);
  for (const [name, metadata] of Object.entries(G2_CREATORS)) {
    assert.ok(validators.has(name));
    assert.equal(metadata.primary, 'id');
    assert.ok(metadata.outputs.every((value) => /^[a-zA-Z]+Ids?$/.test(value)));
  }
});

test('three G2 profiles create actual stock Parts with strict SHA, only real stage IDs, drafts remain saveable', async () => {
  const p = project();
  const r = await rack(p);
  const i = await internal(p);
  const c = await command(p, 'kap_cam_create', {
    parameters: { baseRadiusMm: 40, liftMm: 5, rollerRadiusMm: 3 },
    stockId: 'wood3',
  });
  assert.equal(p.parts.length, 3);
  assert.equal(p.joints.length, 0);
  assert.deepEqual(
    p.parts.map((part) => part.code),
    ['P01', 'P02', 'P03'],
  );
  assert.ok(p.mechanics!.g2);
  assert.deepEqual(p.mechanics!.requiredFeatures, ['internal-spur', 'rack-pinion', 'cam-follower']);
  for (const [result, collection] of [
    [r, 'racks'],
    [i, 'internalGears'],
    [c, 'cams'],
  ] as const) {
    const record: G2ProfileRecord = (p.mechanics!.g2 as any)[collection][0];
    const part: Part = p.parts.find((part) => part.id === record.partId)!;
    assert.equal(part.stockId, 'wood3');
    assert.equal(record.stockId, 'wood3');
    assert.equal(part.thickness, 3);
    assert.ok(part.outline.length > 10);
    assert.equal(record.generation.geometryDigest, await geometryDigest(part));
    assert.equal(
      record.generation.recipeDigest,
      await recipeDigest(record.type, record.parameters, record.generation.generatorVersion),
    );
    await assertG2Generation(p, record);
    assert.equal(result.outputRefs.partId, part.id);
    assert.ok(!result.outputRefs.shaftId);
    assert.ok(!result.outputRefs.bodyId);
  }
  assert.ok(p.parts[1].holes[0].length > 200);
  assert.deepEqual(
    validateMechanics(p).filter((item) => item.severity === 'error'),
    [],
  );
  assert.ok(validateMechanicsReadiness(p).some((item) => item.severity === 'error')); // Saving != run/production pass.
  const got = await readG2Command(p, 'kap_internal_gear_get', { internalGearId: i.id });
  assert.equal(got!.internal_gear.association, 'recipe-and-geometry-verified');
  assert.ok(!got!.internal_gear.part.outline);
  assert.ok(
    (await readG2Command(p, 'kap_internal_gear_get', { internalGearId: i.id, includeGeometry: true }))!
      .internal_gear.part.holes[0].length,
  );
  assert.equal((await readG2Command(p, 'kap_rack_list', { offset: 0, limit: 1 }))!.racks.length, 1);
});

test('manual micro-edits, forged hashes, stock swap and locked material require explicit repair; regenerate retains real identity', async () => {
  const p = project();
  const r = await rack(p);
  const actual = p.parts[0];
  const record = p.mechanics!.g2!.racks[0];
  const before = structuredClone(p);
  actual.outline[0][0] += 1e-7;
  await assert.rejects(() => assertG2Generation(p, record), /SHA关联失配/);
  assert.equal((await readG2Command(p, 'kap_rack_get', { rackId: r.id }))!.rack.association, 'mismatch');
  await assert.rejects(() => reconcileG2PartChanges(before, p), /先detach/);
  record.generation.geometryDigest = await geometryDigest(actual);
  await assert.rejects(() => assertG2Generation(p, record), /SHA关联失配/);
  await command(p, 'kap_rack_detach', { rackId: r.id });
  actual.outline[0][0] += 0.1;
  await assert.rejects(
    () => command(p, 'kap_rack_update', { rackId: r.id, changes: { parameters: { teeth: 14 } } }),
    /regenerate=true/,
  );
  const id = actual.id;
  await command(p, 'kap_rack_update', {
    rackId: r.id,
    changes: { parameters: { teeth: 14 } },
    regenerate: true,
  });
  assert.equal(p.parts[0].id, id);
  await assertG2Generation(p, p.mechanics!.g2!.racks[0]);
  p.stocks!.push({ id: 'other', name: '另一木板', manufacturing: { ...p.stocks![0].manufacturing } });
  const swapBefore = structuredClone(p);
  p.parts[0].stockId = 'other';
  await assert.rejects(() => reconcileMechanicsPartChanges(swapBefore, p), /先detach/);
  p.parts[0].stockId = 'wood3';
  p.parts[0].locked = true;
  const serialized = JSON.stringify(p);
  await assert.rejects(
    () => command(p, 'kap_rack_update', { rackId: r.id, changes: { name: '已锁' } }),
    /锁定/,
  );
  assert.equal(JSON.stringify(p), serialized);
  await assert.rejects(
    () =>
      command(p, 'kap_internal_gear_create', { parameters: { teeth: 60, moduleMm: 2 }, stockId: 'missing' }),
    /板材不存在/,
  );
  await assert.rejects(
    () => rack(p, { parameters: { teeth: 12, moduleMm: 2, minimumBridgeMm: 0.01 } }),
    /实际板材/,
  );
  const noExtraManufacturingMinimum = project();
  noExtraManufacturingMinimum.stocks![0].manufacturing.minBridge = 0;
  noExtraManufacturingMinimum.stocks![0].manufacturing.minFeature = 0;
  await rack(noExtraManufacturingMinimum);
  await assertG2Generation(noExtraManufacturingMinimum, noExtraManufacturingMinimum.mechanics!.g2!.racks[0]);
});

test('internal/rack/fixed bindings all CRUD handlers use real references; deletion and whole-body transforms include G2 edges', async () => {
  const p = project();
  const pinion = await external(p);
  const ring = await internal(p);
  const r = await rack(p);
  const bp = await body(p, [pinion.partId]);
  const br = await body(p, [ring.partId], { role: 'frame' });
  const bb = await body(p, [r.partId], { role: 'slider' });
  const fix = await command(p, 'kap_fixed_gear_binding_create', { gearId: pinion.id, fixedBodyId: bp.id });
  const im = await command(p, 'kap_internal_mesh_create', {
    pinionGearId: pinion.id,
    internalGearId: ring.id,
  });
  const rm = await command(p, 'kap_rack_mesh_create', { pinionGearId: pinion.id, rackId: r.id });
  await command(p, 'kap_internal_gear_update', { internalGearId: ring.id, changes: { fixedBodyId: br.id } });
  await command(p, 'kap_rack_update', { rackId: r.id, changes: { bodyId: bb.id } });
  for (const [kind, key, result] of [
    ['fixed_gear_binding', 'fixedGearBindingId', fix],
    ['internal_mesh', 'internalMeshId', im],
    ['rack_mesh', 'rackMeshId', rm],
  ] as const) {
    assert.equal((await readG2Command(p, `kap_${kind}_get`, { [key]: result.id }))![kind].id, result.id);
    await command(p, `kap_${kind}_update`, { [key]: result.id, changes: { name: `更新${kind}` } });
    assert.equal((await readG2Command(p, `kap_${kind}_list`, {}))!.total, 1);
  }
  assert.ok(g2References(p, ring.id).some((ref) => ref.id === im.id));
  assert.ok(mechanicsReferences(p, pinion.id).some((ref) => ref.id === fix.id));
  assert.throws(() => assertG2PartDeletion(p, ring.partId), /G2机构引用/);
  await assert.rejects(() => command(p, 'kap_internal_gear_delete', { internalGearId: ring.id }), /依赖/);
  const preview = await readMechanicsCommand(p, 'kap_body_transform_preview', {
    bodyId: bp.id,
    translation: [1, 0, 0],
  });
  assert.ok(
    preview!.diagnostics.some(
      (diagnostic: any) => diagnostic.code === 'MECHANICS_TRANSFORM_EXTERNAL_G2_REFERENCE',
    ),
  );
  await assert.rejects(
    () => command(p, 'kap_body_transform', { bodyId: bp.id, translation: [1, 0, 0] }),
    /跨越变换边界/,
  );
  const mechanism = await command(p, 'kap_mechanism_create', {
    bodyIds: [bp.id, br.id, bb.id],
    gearIds: [pinion.id],
    internalGearIds: [ring.id],
    rackIds: [r.id],
    internalMeshIds: [im.id],
    rackMeshIds: [rm.id],
    fixedGearBindingIds: [fix.id],
  });
  const graph = await readMechanicsCommand(p, 'kap_mechanism_query_graph', { mechanismId: mechanism.id });
  assert.equal(graph!.g2.internalMeshes[0].id, im.id);
  assert.equal(graph!.g2.racks[0].partId, r.partId);
  assert.ok(!graph!.draftIssues.some((issue: any) => issue.code === 'DRAFT_GEAR_UNBOUND')); // Explicit fixed binding needs no phantom shaft.
  const get = await readMechanicsCommand(p, 'kap_mechanism_transform_preview', {
    mechanismId: mechanism.id,
    translation: [5, 2, 0],
  });
  assert.equal(get!.transformPossible, true);
  await command(p, 'kap_mechanism_transform', { mechanismId: mechanism.id, translation: [5, 2, 0] });
  assert.ok(p.parts.every((part) => part.position[0] === 5));
  await command(p, 'kap_internal_gear_delete', { internalGearId: ring.id, cascade: true });
  assert.equal(p.mechanics!.g2!.internalMeshes.length, 0);
  assert.deepEqual(p.mechanics!.mechanisms[0].internalGearIds, []);
  assert.deepEqual(p.mechanics!.mechanisms[0].internalMeshIds, []);
  assert.equal(p.parts.length, 3);
  await command(p, 'kap_rack_mesh_delete', { rackMeshId: rm.id, cascade: true });
  await command(p, 'kap_fixed_gear_binding_delete', { fixedGearBindingId: fix.id, cascade: true });
  await command(p, 'kap_rack_delete', { rackId: r.id, cascade: true, deleteParts: true });
  assert.ok(!p.parts.some((part) => part.id === r.partId));
});

test('planetary records require existing real support holes, joints and exact standard teeth; old member deletion protects G2 dependents', async () => {
  const p = project();
  const sun = await external(p);
  const planet = await external(p);
  const ring = await internal(p);
  const carrier = await body(p, [ring.partId], { role: 'frame' }); // This valid record is a saveable construction draft, not a proven carrier geometry.
  const planetBody = await body(p, [planet.partId]);
  const shaft = await command(p, 'kap_shaft_create', {
    bodyId: planetBody.id,
    journalPartIds: [planet.partId],
    axis: { originMm: [0, 0, 0], axisUnit: [0, 0, 1], zeroDirectionUnit: [1, 0, 0] },
  });
  await command(p, 'kap_gear_update', { gearId: planet.id, changes: { shaftId: shaft.id } });
  const joint = await command(p, 'kap_motion_joint_create', {
    type: 'revolute',
    bodyAId: carrier.id,
    bodyBId: planetBody.id,
  });
  const parameters = {
    sunGearId: sun.id,
    ringGearId: ring.id,
    carrierBodyId: carrier.id,
    inputMember: 'sun',
    fixedMember: 'carrier',
    planets: [
      {
        gearId: planet.id,
        shaftId: shaft.id,
        carrierJointId: joint.id,
        carrierSupportPartId: ring.partId,
        carrierHoleIndex: 0,
      },
    ],
  };
  const group = await command(p, 'kap_planetary_create', parameters);
  assert.equal(p.mechanics!.g2!.planetaries[0].carrierAxisJointId, null);
  assert.equal(
    (await readG2Command(p, 'kap_planetary_get', { planetaryId: group.id }))!.planetary.id,
    group.id,
  );
  await command(p, 'kap_planetary_update', { planetaryId: group.id, changes: { name: '真实行星引用' } });
  assert.equal((await readG2Command(p, 'kap_planetary_list', {}))!.total, 1);
  assert.ok(validateMechanicsReadiness(p).some((item) => item.code.startsWith('MECHANICS_DRAFT_')));
  await assert.rejects(() => command(p, 'kap_motion_joint_delete', { motionJointId: joint.id }), /依赖/);
  await assert.rejects(
    () =>
      command(p, 'kap_planetary_create', {
        ...parameters,
        planets: [{ ...parameters.planets[0], carrierHoleIndex: 999 }],
      }),
    /孔洞/,
  );
  await assert.rejects(
    () => command(p, 'kap_planetary_update', { planetaryId: group.id, changes: { inputMember: 'carrier' } }),
    /固定成员/,
  );
  const before = structuredClone(p);
  p.parts.find((part) => part.id === ring.partId)!.holes[0][0][0] += 0.01;
  p.mechanics!.g2!.internalGears[0].generation.attachment = 'detached';
  await assert.rejects(() => reconcileG2PartChanges(before, p), /支撑孔/);
  Object.assign(p, before);
  await command(p, 'kap_motion_joint_delete', { motionJointId: joint.id, cascade: true });
  assert.equal(p.mechanics!.g2!.planetaries.length, 0);
});

test('Engine G2 registration shares one revision, stage real output aliases, rollback, undo and stock hooks', async () => {
  const engine = new EditorEngine();
  const created = await engine.execute('kap_project_create', { name: 'G2 Engine' });
  const projectId = created.id;
  const stage = await engine.execute('kap_edit_stage', {
    projectId,
    expectedRevision: 0,
    label: '齿条真实阶段',
    commands: [
      {
        name: 'kap_stock_create',
        as: 'wood',
        args: { name: '3mm', manufacturing: { materialThickness: 3, minBridge: 1, minFeature: 0.2 } },
      },
      {
        name: 'kap_rack_create',
        as: 'rack',
        args: { parameters: { teeth: 12, moduleMm: 2 }, stockId: { $ref: 'wood' } },
      },
      { name: 'kap_body_create', as: 'body', args: { partIds: [{ $ref: 'rack.partId' }], role: 'slider' } },
      { name: 'kap_rack_update', args: { rackId: { $ref: 'rack' }, changes: { bodyId: { $ref: 'body' } } } },
    ],
  });
  assert.equal(stage.revision, 1);
  const p = engine.getProject(projectId);
  assert.equal(p.parts.length, 1);
  assert.equal(p.mechanics!.g2!.racks.length, 1);
  await assert.rejects(
    () =>
      engine.execute('kap_rack_update', {
        projectId,
        expectedRevision: 0,
        rackId: p.mechanics!.g2!.racks[0].id,
        changes: { name: 'stale' },
      }),
    { code: 'REVISION_CONFLICT' },
  );
  await assert.rejects(
    () =>
      engine.execute('kap_edit_stage', {
        projectId,
        expectedRevision: 1,
        label: '原子错误阶段',
        commands: [
          { name: 'kap_internal_gear_create', as: 'ring', args: { parameters: { teeth: 60, moduleMm: 2 } } },
          {
            name: 'kap_internal_mesh_create',
            args: { internalGearId: { $ref: 'ring' }, pinionGearId: 'missing' },
          },
        ],
      }),
    /不存在/,
  );
  assert.equal(engine.getProject(projectId).revision, 1);
  assert.equal(engine.getProject(projectId).parts.length, 1);
  await assert.rejects(
    () =>
      engine.execute('kap_profile_set', {
        projectId,
        partId: p.parts[0].id,
        outline: [
          [0, 0],
          [5, 0],
          [5, 5],
          [0, 5],
        ],
        holes: [],
      }),
    /detach/,
  );
  await engine.execute('kap_history_undo', { projectId });
  assert.equal(engine.getProject(projectId).parts.length, 0);
  assert.ok(!engine.getProject(projectId).mechanics);
  await engine.execute('kap_history_redo', { projectId });
  assert.equal(engine.getProject(projectId).mechanics!.g2!.racks.length, 1);
});

test('all initial 41 G2 tools run actual Engine handlers, reads preserve revision and real Parts survive logical deletes', async () => {
  const engine = new EditorEngine();
  const made = await engine.execute('kap_project_create', { name: 'G2 complete inventory' });
  const projectId = made.id;
  const seen = new Set<string>();
  const call = async (name: string, args: Record<string, any> = {}) => {
    const before = engine.getProject(projectId).revision;
    const result = await engine.execute(name, { projectId, ...args });
    seen.add(name);
    if (G2_TOOLS.find((tool) => tool.name === name)?.annotations?.readOnlyHint) {
      assert.equal(engine.getProject(projectId).revision, before);
    }
    return result;
  };
  const stock = await call('kap_stock_create', {
    name: 'wood3',
    manufacturing: { materialThickness: 3, minBridge: 1, minFeature: 0.2 },
  });
  for (const [kind, key, parameters] of [
    ['internal_gear', 'internalGearId', { teeth: 60, moduleMm: 2 }],
    ['rack', 'rackId', { teeth: 12, moduleMm: 2 }],
    ['cam', 'camId', { baseRadiusMm: 40, liftMm: 5, rollerRadiusMm: 3 }],
  ] as const) {
    await call(`kap_${kind}_preview`, { parameters, stockId: stock.id });
    const created = await call(`kap_${kind}_create`, { parameters, stockId: stock.id });
    await call(`kap_${kind}_get`, { [key]: created.id });
    await call(`kap_${kind}_list`);
    await call(`kap_${kind}_update`, { [key]: created.id, changes: { name: 'updated' } });
    await call(`kap_${kind}_detach`, { [key]: created.id });
    await call(`kap_${kind}_delete`, { [key]: created.id });
    assert.ok(engine.getProject(projectId).parts.some((part) => part.id === created.partId));
  }
  const sun = await call('kap_gear_create', { parameters: { teeth: 20, moduleMm: 2 }, stockId: stock.id });
  const planet = await call('kap_gear_create', { parameters: { teeth: 20, moduleMm: 2 }, stockId: stock.id });
  const ring = await call('kap_internal_gear_create', {
    parameters: { teeth: 60, moduleMm: 2 },
    stockId: stock.id,
  });
  const r = await call('kap_rack_create', { parameters: { teeth: 12, moduleMm: 2 }, stockId: stock.id });
  const sunBody = await call('kap_body_create', { partIds: [sun.partId] });
  const planetBody = await call('kap_body_create', { partIds: [planet.partId] });
  const support = await call('kap_board_mechanism_module_create', {
    recipe: { type: 'bearing-support', stockId: stock.id },
    createBodies: true,
  });
  const shaft = await call('kap_shaft_create', {
    bodyId: planetBody.id,
    journalPartIds: [planet.partId],
    axis: { originMm: [0, 0, 0], axisUnit: [0, 0, 1], zeroDirectionUnit: [1, 0, 0] },
  });
  await call('kap_gear_update', { gearId: planet.id, changes: { shaftId: shaft.id } });
  const joint = await call('kap_motion_joint_create', {
    type: 'revolute',
    bodyAId: support.outputRefs.bodyId,
    bodyBId: planetBody.id,
  });
  for (const [kind, key, parameters] of [
    ['fixed_gear_binding', 'fixedGearBindingId', { gearId: sun.id, fixedBodyId: sunBody.id }],
    ['internal_mesh', 'internalMeshId', { pinionGearId: sun.id, internalGearId: ring.id }],
    ['rack_mesh', 'rackMeshId', { pinionGearId: sun.id, rackId: r.id }],
    [
      'planetary',
      'planetaryId',
      {
        sunGearId: sun.id,
        ringGearId: ring.id,
        carrierBodyId: support.outputRefs.bodyId,
        inputMember: 'sun',
        fixedMember: 'carrier',
        planets: [
          {
            gearId: planet.id,
            shaftId: shaft.id,
            carrierJointId: joint.id,
            carrierSupportPartId: support.outputRefs.supportPartIds[0],
            carrierHoleIndex: 0,
          },
        ],
      },
    ],
  ] as const) {
    const created = await call(`kap_${kind}_create`, parameters);
    await call(`kap_${kind}_get`, { [key]: created.id });
    await call(`kap_${kind}_list`);
    await call(`kap_${kind}_update`, { [key]: created.id, changes: { name: 'updated' } });
    await call(`kap_${kind}_delete`, { [key]: created.id });
  }
  const initial = G2_TOOLS.filter((tool) => !/^kap_(cam_follower|four_bar)_/.test(tool.name));
  assert.equal(initial.length, 41);
  assert.ok(G2_TOOLS.every((tool) => DOMAIN_TOOLS.some((registered) => registered.name === tool.name)));
  assert.deepEqual(
    initial.filter((tool) => !seen.has(tool.name)).map((tool) => tool.name),
    [],
  );
});

test('G2 JSON/ZIP preserve source IDs, Part stock and design coordinates; schema rejects lost stock, unsupported versions or orphan memberships', async () => {
  const p = project();
  const r = await rack(p);
  const i = await internal(p);
  await command(p, 'kap_mechanism_create', { rackIds: [r.id], internalGearIds: [i.id] });
  const before = JSON.stringify(p);
  const json = await decodeProject(new Blob([before]), 'g2.json');
  const packed = await decodeProject(await zipProject(p), 'g2.kaproj');
  assert.equal(JSON.stringify(json), before);
  assert.equal(JSON.stringify(packed), before);
  const engine = new EditorEngine();
  await engine.execute('kap_project_import_data', { project: packed });
  assert.equal(JSON.stringify(engine.getProject(p.id).mechanics), JSON.stringify(p.mechanics));
  for (const mutate of [
    (draft: Project) => {
      delete (draft.mechanics!.g2!.racks[0] as any).stockId;
    },
    (draft: Project) => {
      (draft.mechanics!.g2 as any).schemaVersion = 99;
    },
    (draft: Project) => {
      delete draft.mechanics!.g2;
    },
    (draft: Project) => {
      draft.mechanics!.g2!.racks[0].id = draft.parts[0].id;
    },
  ]) {
    const candidate = structuredClone(p);
    mutate(candidate);
    await assert.rejects(() => engine.execute('kap_project_import_data', { project: candidate }));
  }
  const old = project();
  await command(old, 'kap_mechanism_create');
  const oldText = JSON.stringify(old);
  await decodeProject(new Blob([oldText]), 'old.json');
  assert.equal(JSON.stringify(old), oldText);
  assert.ok(!old.mechanics!.g2);
  assert.ok(!old.mechanics!.mechanisms[0].rackIds);
});

test('mesh phase defaults remain invariant under a complete arbitrary 3D rigid transform; phase metadata never moves actual material', async () => {
  const p = project();
  const pinion = await external(p, { position: [40, 0, 0], rotation: [0, 0, 9] });
  const ring = await internal(p);
  const r = await rack(p, { position: [37, 20, 0] });
  const bodies = [await body(p, [pinion.partId]), await body(p, [ring.partId]), await body(p, [r.partId])];
  const im = await command(p, 'kap_internal_mesh_create', {
    pinionGearId: pinion.id,
    internalGearId: ring.id,
  });
  const rm = await command(p, 'kap_rack_mesh_create', {
    pinionGearId: pinion.id,
    rackId: r.id,
    travelSign: -1,
  });
  assert.ok(Math.abs(im.internal_mesh.phaseDifferenceRad + Math.PI) < 1e-12);
  const mechanism = await command(p, 'kap_mechanism_create', {
    bodyIds: bodies.map((item) => item.id),
    gearIds: [pinion.id],
    internalGearIds: [ring.id],
    rackIds: [r.id],
    internalMeshIds: [im.id],
    rackMeshIds: [rm.id],
  });
  await command(p, 'kap_mechanism_transform', {
    mechanismId: mechanism.id,
    translation: [100, -15, 7],
    rotation: [39, 17, -66],
    pivot: [5, 3, 2],
  });
  await command(p, 'kap_internal_mesh_delete', { internalMeshId: im.id, cascade: true });
  await command(p, 'kap_rack_mesh_delete', { rackMeshId: rm.id, cascade: true });
  const nextIm = await command(p, 'kap_internal_mesh_create', {
    pinionGearId: pinion.id,
    internalGearId: ring.id,
  });
  const nextRm = await command(p, 'kap_rack_mesh_create', {
    pinionGearId: pinion.id,
    rackId: r.id,
    travelSign: -1,
  });
  assert.ok(Math.abs(im.internal_mesh.phaseDifferenceRad - nextIm.internal_mesh.phaseDifferenceRad) < 1e-11);
  assert.ok(Math.abs(rm.rack_mesh.phaseInvariantRad - nextRm.rack_mesh.phaseInvariantRad) < 1e-11);
  const actualPose = structuredClone(p.parts.find((part) => part.id === ring.partId)!.rotation);
  await command(p, 'kap_internal_gear_update', { internalGearId: ring.id, changes: { phaseRad: 1.23 } });
  assert.deepEqual(p.parts.find((part) => part.id === ring.partId)!.rotation, actualPose);
});

test('new rotary profile binding derives omitted shaft phase from actual design Part orientation and actual shaft zero', async () => {
  const p = project();
  const stack = await command(p, 'kap_board_mechanism_module_create', {
    recipe: { type: 'shaft-stack', discCount: 4, stockId: 'wood3' },
    createBodies: true,
  });
  const shaft = await command(p, 'kap_shaft_create', {
    bodyId: stack.outputRefs.bodyId,
    journalPartIds: stack.outputRefs.journalPartIds,
    initialAngleRad: 0.4,
    axis: { originMm: [0, 0, 4.5], axisUnit: [0, 0, 1], zeroDirectionUnit: [1, 0, 0] },
  });
  const ring = await internal(p, { shaftId: shaft.id, rotation: [0, 0, 37] });
  assert.ok(Math.abs(ring.internal_gear.phaseRad - ((37 * Math.PI) / 180 - 0.4)) < 1e-12);
  assert.equal(p.joints.length, stack.jointIds.length); // Explicit membership never manufactures fixed evidence.
  const cam = await command(p, 'kap_cam_create', {
    parameters: { baseRadiusMm: 40, liftMm: 5, rollerRadiusMm: 3 },
    stockId: 'wood3',
    rotation: [0, 0, 17],
  });
  const updated = await command(p, 'kap_cam_update', { camId: cam.id, changes: { shaftId: shaft.id } });
  assert.ok(Math.abs(updated.cam.phaseRad - ((17 * Math.PI) / 180 - 0.4)) < 1e-12);
});
