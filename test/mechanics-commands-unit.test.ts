import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import Ajv from 'ajv';
import * as THREE from 'three';
import { createProject } from '../src/core/defaults';
import type { Project } from '../src/core/types';
import { normalizeProfile, localToWorld, worldToLocal, partQuaternion } from '../src/core/geometry';
import { getManufacturing } from '../src/manufacturing/stocks';
import {
  mutateMechanicsCommand as mutate,
  readMechanicsCommand as read,
  reconcileMechanicsPartChanges,
  assertMechanicsPartDeletion,
  normalizeAxisFrame,
} from '../src/mechanics/commands';
import {
  geometryDigest,
  recipeDigest,
  stableGenerationJSON,
  assertGearGeneration,
  sameGearOutline,
} from '../src/mechanics/generation-stamp';
import { MECHANICS_TOOLS, MECHANICS_CREATORS } from '../src/mechanics/tools-schema';
import { mechanicsSchema } from '../src/mechanics/schema';
import { EditorEngine } from '../src/core/engine';
import { mechanismG0Fixture } from './fixtures/mechanism-g0';
import { createEmptyMechanics } from '../src/mechanics/model';
import { stampGeneratedGear } from '../src/mechanics/generation-stamp';
import { prepareMechanismRuntime, invalidateMechanismRuntimeCache } from '../src/mechanics/runtime';

const ajv = new Ajv({ strict: false, allErrors: true });
const validators = new Map(MECHANICS_TOOLS.map((tool) => [tool.name, ajv.compile(tool.inputSchema)]));
const validateData = ajv.compile(mechanicsSchema);
function project() {
  const p = createProject('机构领域单元测试');
  p.stocks = [
    {
      id: 'wood-3',
      name: '3 mm 木板',
      manufacturing: {
        ...getManufacturing(p),
        process: 'laser',
        materialThickness: 3,
        materialName: '木板',
        kerf: 0.12,
      },
    },
  ];
  return p;
}
async function command(p: Project, name: string, args: Record<string, any> = {}) {
  const parameters = { projectId: p.id, ...args };
  const validate = validators.get(name)!;
  assert.ok(validate(parameters), `${name}: ${JSON.stringify(validate.errors)}`);
  const result = await mutate(p, name, parameters);
  assert.ok(result, `registered mutation ${name} has no handler`);
  assert.ok(validateData(p.mechanics), JSON.stringify(validateData.errors));
  return result;
}
const gear = (p: Project, parameters = { teeth: 20, moduleMm: 2 }) =>
  command(p, 'kap_gear_create', { parameters, stockId: 'wood-3' });

test('只读预览、分页、未知命令不写旧工程，必须显式projectId，不默认泄露轮廓', async () => {
  const p = project();
  const before = JSON.stringify(p);
  const preview = await read(p, 'kap_gear_preview', {
    parameters: { teeth: 20, moduleMm: 2 },
    stockId: 'wood-3',
  });
  assert.equal(preview!.thicknessMm, 3);
  assert.equal(preview!.metrics.outerDiameterMm, 44);
  assert.ok(!preview!.outline);
  assert.deepEqual((await read(p, 'kap_gear_list', {}))!.gears, []);
  assert.equal(await mutate(p, 'kap_no_such_mechanic', {}), null);
  assert.equal(await read(p, 'kap_no_such_mechanic', {}), null);
  assert.equal(JSON.stringify(p), before);
  for (const tool of MECHANICS_TOOLS) {
    assert.equal(validators.get(tool.name)!({}), false, `${tool.name} must require projectId`);
  }
});

test('齿轮创建来自实际板材、唯一P编号/真实Part，SHA摘要不是随机ID，模块所有权和stage输出明确', async () => {
  const p = project();
  p.modules.push({ id: 'group', name: '齿轮组', partIds: [], color: '#aaaaaa', notes: '' });
  const a = await command(p, 'kap_gear_create', {
    parameters: { teeth: 20, moduleMm: 2 },
    stockId: 'wood-3',
    moduleId: 'group',
  });
  const b = await gear(p, { teeth: 40, moduleMm: 2 });
  assert.equal(p.parts[0].thickness, 3);
  assert.equal(p.parts[0].stockId, 'wood-3');
  assert.equal(p.parts[0].code, 'P01');
  assert.equal(p.parts[1].code, 'P02');
  assert.deepEqual(p.modules[0].partIds, [a.partId]);
  assert.equal(a.outputRefs.gearId, a.id);
  assert.equal(a.outputRefs.partId, p.parts[0].id);
  assert.ok(p.parts[0].outline.length > 400);
  assert.equal(p.mechanics!.gears[0].shaftId, null);
  assert.equal(p.mechanics!.gears[0].generation.attachment, 'parametric');
  assert.match(p.mechanics!.gears[0].generation.geometryDigest, /^[a-f0-9]{64}$/);
  assert.deepEqual(p.mechanics!.requiredFeatures, ['external-spur']);
  const list = await read(p, 'kap_gear_list', { limit: 1, offset: 1 });
  assert.equal(list!.total, 2);
  assert.equal(list!.gears[0].id, b.id);
  assert.ok(!list!.gears[0].part.outline);
  const full = await read(p, 'kap_gear_get', { gearId: a.id, includeGeometry: true });
  assert.ok(full!.gear.part.outline.length > 400);
  assert.equal(full!.gear.association, 'recipe-and-geometry-verified');
});

test('SHA固定载荷与独立node实现一致，不掩盖微小刀线变化，配方键序稳定/数组顺序保留', async () => {
  const p = project();
  await gear(p);
  const part = p.parts[0];
  const normalized = normalizeProfile(part);
  const payload = {
    digestVersion: 1,
    units: 'mm',
    outline: normalized.outline,
    holes: normalized.holes,
    thicknessMm: part.thickness,
  };
  assert.equal(
    await geometryDigest(part),
    createHash('sha256').update(JSON.stringify(payload)).digest('hex'),
  );
  const changed = structuredClone(part);
  changed.outline[0][0] += 1e-8;
  assert.notEqual(await geometryDigest(changed), await geometryDigest(part));
  assert.equal(stableGenerationJSON({ b: -0, a: 1 }), '{"a":1,"b":0}');
  assert.equal(await recipeDigest('x', { b: 2, a: 1 }, '1'), await recipeDigest('x', { a: 1, b: 2 }, '1'));
  assert.notEqual(await recipeDigest('x', [1, 2], '1'), await recipeDigest('x', [2, 1], '1'));
});

test('跨V8名义再生仅容许极小ulp误差，实际保存SHA、点数/孔数量/顺序仍严格核验', async () => {
  const p = project();
  await gear(p);
  const original = p.parts[0];
  const ulp = structuredClone(original);
  ulp.outline[0][0] += 1e-14;
  assert.ok(
    sameGearOutline(original, ulp),
    'a cross-engine last-bit difference is not a manufacturing change',
  );
  assert.notEqual(
    await geometryDigest(original),
    await geometryDigest(ulp),
    'actual saved snapshots retain every significant digit',
  );
  await assert.rejects(
    () => assertGearGeneration(ulp, p.mechanics!.gears[0]),
    /摘要不一致/,
    'nominal numeric tolerance must not forgive an actual edited snapshot SHA',
  );
  const visibleEdit = structuredClone(original);
  visibleEdit.outline[0][0] += 1e-8;
  assert.equal(sameGearOutline(original, visibleEdit), false);
  const reordered = structuredClone(original);
  reordered.outline.push(reordered.outline.shift()!);
  assert.equal(sameGearOutline(original, reordered), false);
  const fewer = structuredClone(original);
  fewer.outline.splice(2, 1);
  assert.equal(sameGearOutline(original, fewer), false);
});

test('配方更新原子重建同一Part；手改和伪造摘要拒绝，get仍返回诊断供修复', async () => {
  const p = project();
  const a = await gear(p);
  const before = structuredClone(p);
  const partId = a.partId;
  const update = await command(p, 'kap_gear_update', {
    gearId: a.id,
    changes: { parameters: { teeth: 40 } },
  });
  assert.equal(update.partId, partId);
  assert.equal(p.parts.length, 1);
  assert.equal(p.mechanics!.gears[0].parameters.teeth, 40);
  await reconcileMechanicsPartChanges(before, p);
  await assertGearGeneration(p.parts[0], p.mechanics!.gears[0]);
  const corrupted = structuredClone(p);
  corrupted.parts[0].outline[0][0] += 0.02;
  await assert.rejects(() => reconcileMechanicsPartChanges(p, corrupted), /gear_detach/);
  corrupted.mechanics!.gears[0].generation.geometryDigest = '0'.repeat(64);
  const readable = await read(corrupted, 'kap_gear_get', { gearId: a.id });
  assert.equal(readable!.gear.association, 'mismatch');
  assert.ok(readable!.gear.generationDiagnostics.length);
  await assert.rejects(
    () => mutate(corrupted, 'kap_gear_update', { gearId: a.id, changes: { parameters: { teeth: 60 } } }),
    /摘要不一致/,
  );
  await command(corrupted, 'kap_gear_update', {
    gearId: a.id,
    changes: { parameters: { teeth: 60 } },
    regenerate: true,
  });
  await assertGearGeneration(corrupted.parts[0], corrupted.mechanics!.gears[0]);
});

test('解除后允许手改，重新生成必须显式；锁定与不存在stock拒绝，普通删除保护机构引用', async () => {
  const p = project();
  const a = await gear(p);
  const before = structuredClone(p);
  await command(p, 'kap_gear_detach', { gearId: a.id });
  p.parts[0].outline[0][0] += 0.02;
  await reconcileMechanicsPartChanges(before, p);
  await assert.rejects(
    () => command(p, 'kap_gear_update', { gearId: a.id, changes: { parameters: { teeth: 40 } } }),
    /regenerate=true/,
  );
  await command(p, 'kap_gear_update', {
    gearId: a.id,
    changes: { parameters: { teeth: 40 } },
    regenerate: true,
  });
  assert.equal(p.mechanics!.gears[0].generation.attachment, 'parametric');
  assert.throws(() => assertMechanicsPartDeletion(p, a.partId), /机构引用/);
  p.parts[0].locked = true;
  await assert.rejects(() => mutate(p, 'kap_gear_detach', { gearId: a.id }), /锁定/);
  await assert.rejects(() => mutate(p, 'kap_gear_update', { gearId: a.id, changes: { name: 'xx' } }), /锁定/);
  await assert.rejects(
    () =>
      mutate(project(), 'kap_gear_create', { parameters: { teeth: 20, moduleMm: 2 }, stockId: 'missing' }),
    /不存在/,
  );
});

test('轴向量明确规范化；body成员与固定来源不是名称推断，空fixed证据拒绝', async () => {
  const frame = normalizeAxisFrame({
    originMm: [1, 2, 3],
    axisUnit: [0, 0, 5],
    zeroDirectionUnit: [5, 0, 1],
  });
  assert.deepEqual(frame.originMm, [1, 2, 3]);
  assert.deepEqual(frame.axisUnit, [0, 0, 1]);
  assert.ok(Math.abs(frame.zeroDirectionUnit[0] - 1) < 1e-12);
  assert.equal(frame.zeroDirectionUnit[2], 0);
  assert.throws(
    () => normalizeAxisFrame({ originMm: [0, 0, 0], axisUnit: [0, 0, 0], zeroDirectionUnit: [1, 0, 0] }),
    /零向量/,
  );
  const p = project();
  const a = await gear(p);
  const b = await gear(p);
  const bodyA = await command(p, 'kap_body_create', { partIds: [a.partId] });
  const bodyB = await command(p, 'kap_body_create', { partIds: [b.partId], role: 'frame' });
  assert.equal(bodyA.outputRefs.bodyId, bodyA.id);
  assert.deepEqual(bodyA.outputRefs.partIds, [a.partId]);
  await assert.rejects(() => mutate(p, 'kap_body_create', { partIds: [a.partId] }), /另一刚体/);
  await assert.rejects(
    () =>
      mutate(p, 'kap_motion_joint_create', {
        type: 'fixed',
        bodyAId: bodyA.id,
        bodyBId: bodyB.id,
        sourceJointIds: [],
      }),
    /真实胶接证据/,
  );
  const shaft = await command(p, 'kap_shaft_create', {
    bodyId: bodyA.id,
    axis: { originMm: [0, 0, 0], axisUnit: [0, 0, 8], zeroDirectionUnit: [3, 0, 0] },
  });
  assert.equal(shaft.outputRefs.bodyId, bodyA.id);
  assert.deepEqual(p.mechanics!.shafts[0].axis.axisUnit, [0, 0, 1]);
  const joint = await command(p, 'kap_motion_joint_create', {
    type: 'revolute',
    bodyAId: bodyB.id,
    bodyBId: bodyA.id,
  });
  await command(p, 'kap_motion_joint_update', { motionJointId: joint.id, changes: { name: '可改名称' } });
  const drive = await command(p, 'kap_drive_create', {
    shaftId: shaft.id,
    jointId: joint.id,
    angularVelocityRadPerSec: TAU,
    torqueLimitNmm: 10,
  });
  assert.equal(drive.outputRefs.driveId, drive.id);
  await assert.rejects(() => mutate(p, 'kap_shaft_delete', { shaftId: shaft.id }), /依赖/);
  await command(p, 'kap_shaft_delete', { shaftId: shaft.id, cascade: true });
  assert.equal(p.mechanics!.drives.length, 0);
  assert.equal(p.parts.length, 2);
});
const TAU = 2 * Math.PI;

test('齿轮啮合、机制图草稿与依赖删除都有实际handler；保留物理Part，不把未绑定草稿采样当通过', async () => {
  const p = project();
  const a = await gear(p);
  const b = await gear(p, { teeth: 40, moduleMm: 2 });
  const mesh = await command(p, 'kap_gear_mesh_create', { gearAId: a.id, gearBId: b.id });
  const mechanism = await command(p, 'kap_mechanism_create', { gearIds: [a.id, b.id], meshIds: [mesh.id] });
  const graph = await read(p, 'kap_mechanism_query_graph', { mechanismId: mechanism.id });
  assert.ok(graph!.draftIssues.some((i: any) => i.code === 'DRAFT_GEAR_UNBOUND'));
  await assert.rejects(() => read(p, 'kap_mechanism_sample', { mechanismId: mechanism.id }), {
    code: 'MECHANISM_DRAFT_NOT_RUNNABLE',
  });
  await assert.rejects(() => mutate(p, 'kap_gear_delete', { gearId: a.id }), /依赖/);
  await command(p, 'kap_gear_delete', { gearId: a.id, cascade: true });
  assert.equal(p.mechanics!.meshes.length, 0);
  assert.equal(p.parts.length, 2);
  assert.deepEqual(p.mechanics!.mechanisms[0].gearIds, [b.id]);
  assert.deepEqual(p.mechanics!.mechanisms[0].meshIds, []);
});

test('creator输出元数据只注册正式实现工具，不暴露任意返回路径', () => {
  for (const [name, value] of Object.entries(MECHANICS_CREATORS)) {
    assert.ok(validators.has(name));
    assert.equal(value.primary, 'id');
    assert.ok(value.outputs.length);
    assert.ok(value.outputs.every((p) => /^[a-zA-Z]+Ids?$/.test(p)));
  }
  assert.ok(MECHANICS_CREATORS.kap_gear_create.outputs.includes('gearId'));
  assert.ok(MECHANICS_CREATORS.kap_gear_create.outputs.includes('partId'));
});

test('板件模组默认逐片展开，胶接接口全部映射真实ID；可选body只建立真实glue组，滑块与机架独立', async () => {
  const p = project();
  const stack = await command(p, 'kap_board_mechanism_module_create', {
    recipe: { type: 'shaft-stack', discCount: 4, stockId: 'wood-3' },
    createBodies: true,
  });
  assert.equal(stack.partIds.length, 6);
  assert.equal(stack.outputRefs.journalPartIds.length, 4);
  assert.equal(stack.outputRefs.collarPartIds.length, 2);
  assert.equal(stack.outputRefs.bodyIds.length, 1);
  assert.equal(stack.outputRefs.bodyId, stack.outputRefs.rotorBodyId);
  assert.notEqual(stack.id, stack.outputRefs.moduleId);
  assert.equal(p.mechanics!.generatedModules[0].referencePartId, stack.outputRefs.referencePartId);
  assert.ok(
    p.parts.every((part) => part.thickness === 3 && part.stockId === 'wood-3' && /^P\d+$/.test(part.code)),
  );
  assert.ok(
    stack.interfaces.every(
      (feature: any) => !feature.partId || p.parts.some((part) => part.id === feature.partId),
    ),
  );
  assert.ok(
    p.mechanics!.bodies[0].fixedSourceJointIds.every((id) =>
      p.joints.some((joint) => joint.id === id && joint.type === 'glue'),
    ),
  );
  const slider = await command(p, 'kap_board_mechanism_module_create', {
    recipe: { type: 'slider-guide', stockId: 'wood-3' },
    createBodies: true,
  });
  assert.equal(slider.outputRefs.bodyIds.length, 2);
  assert.notEqual(slider.outputRefs.frameBodyId, slider.outputRefs.sliderBodyId);
  const frame = p.mechanics!.bodies.find((b) => b.id === slider.outputRefs.frameBodyId)!;
  const moving = p.mechanics!.bodies.find((b) => b.id === slider.outputRefs.sliderBodyId)!;
  assert.equal(frame.partIds.length, 7);
  assert.equal(moving.partIds.length, 1);
  assert.ok(frame.partIds.every((id) => !moving.partIds.includes(id)));
  assert.equal(p.mechanics!.motionJoints.length, 0);
  assert.equal(p.mechanics!.shafts.length, 0); // No hidden automatic bearing or welded slider.
});

test('构件再生保持同语义Part身份、真实当前放置及独立板材；手改/单片跑位都有可修复诊断', async () => {
  const p = project();
  const stack = await command(p, 'kap_board_mechanism_module_create', {
    recipe: { type: 'shaft-stack', discCount: 4, stockId: 'wood-3' },
    position: [50, 60, 0],
    rotation: [0, 0, 30],
  });
  const ids = [...stack.partIds];
  p.parts.forEach((part) => {
    part.position[0] += 100;
    part.position[2] += 20;
  });
  const actualPositions = p.parts.map((part) => [...part.position]);
  await command(p, 'kap_board_mechanism_module_update', {
    generatedModuleId: stack.id,
    changes: { recipe: { diameterMm: 14 } },
  });
  assert.deepEqual(p.mechanics!.generatedModules[0].partIds, ids);
  assert.deepEqual(
    p.parts.map((part) => part.position),
    actualPositions,
  );
  let got = await read(p, 'kap_board_mechanism_module_get', { generatedModuleId: stack.id });
  assert.equal(got!.association, 'recipe-and-geometry-verified');
  p.parts[1].position[0] += 1;
  got = await read(p, 'kap_board_mechanism_module_get', { generatedModuleId: stack.id });
  assert.equal(got!.association, 'mismatch');
  assert.ok(got!.generationDiagnostics.length);
  await command(p, 'kap_board_mechanism_module_detach', { generatedModuleId: stack.id });
  p.parts[1].outline[0][0] += 0.05;
  await assert.rejects(
    () =>
      command(p, 'kap_board_mechanism_module_update', {
        generatedModuleId: stack.id,
        changes: { recipe: { diameterMm: 15 } },
      }),
    /regenerate=true/,
  );
  await command(p, 'kap_board_mechanism_module_update', {
    generatedModuleId: stack.id,
    changes: { recipe: { diameterMm: 15 } },
    regenerate: true,
  });
  assert.equal(p.mechanics!.generatedModules[0].attachment, 'parametric');
});

test('基准片有轴副依赖时不能静默切换坐标基准；真实Engine阶段支持stock→构件→轴命名输出及一次undo', async () => {
  const engine = new EditorEngine();
  const created = await engine.execute('kap_project_create', { name: '全板件阶段' });
  const projectId = created.id;
  const stage = await engine.execute('kap_edit_stage', {
    projectId,
    label: '板件轴系',
    expectedRevision: 0,
    commands: [
      {
        name: 'kap_stock_create',
        as: 'wood',
        args: { name: '3 mm 木板', manufacturing: { materialThickness: 3, process: 'laser', kerf: 0.12 } },
      },
      {
        name: 'kap_board_mechanism_module_create',
        as: 'stack',
        args: {
          recipe: { type: 'shaft-stack', discCount: 4, stockId: { $ref: 'wood' } },
          createBodies: true,
        },
      },
      {
        name: 'kap_shaft_create',
        as: 'shaft',
        args: {
          bodyId: { $ref: 'stack.bodyId' },
          journalPartIds: { $ref: 'stack.journalPartIds' },
          collarPartIds: { $ref: 'stack.collarPartIds' },
          axis: { originMm: [0, 0, 4.5], axisUnit: [0, 0, 1], zeroDirectionUnit: [1, 0, 0] },
        },
      },
    ],
  });
  const p = engine.getProject(projectId);
  assert.equal(stage.revision, 1);
  assert.equal(p.parts.length, 6);
  assert.equal(p.mechanics!.shafts.length, 1);
  const body = p.mechanics!.bodies[0];
  await assert.rejects(
    () =>
      engine.execute('kap_body_update', {
        projectId,
        bodyId: body.id,
        changes: { referencePartId: body.partIds[1] },
      }),
    /基准片/,
  );
  await assert.rejects(
    () =>
      engine.execute('kap_part_transform', {
        projectId,
        partId: body.partIds[1],
        position: [20, 0, 0],
        relative: true,
      }),
    /整体变换/,
  );
  await engine.execute('kap_history_undo', { projectId });
  assert.equal(engine.getProject(projectId).parts.length, 0);
  assert.ok(!engine.getProject(projectId).mechanics);
  await engine.execute('kap_history_redo', { projectId });
  assert.equal(engine.getProject(projectId).parts.length, 6);
});

test('显式deleteParts/cascade清理构件body/轴依赖，默认不删真实材料；绑定新gear是草稿成员而不是凭空胶接', async () => {
  const p = project();
  const stack = await command(p, 'kap_board_mechanism_module_create', {
    recipe: { type: 'shaft-stack', discCount: 4, stockId: 'wood-3' },
    createBodies: true,
  });
  const shaft = await command(p, 'kap_shaft_create', {
    bodyId: stack.outputRefs.bodyId,
    journalPartIds: stack.outputRefs.journalPartIds,
    axis: { originMm: [0, 0, 4.5], axisUnit: [0, 0, 1], zeroDirectionUnit: [1, 0, 0] },
  });
  const glueCount = p.joints.length;
  const linked = await command(p, 'kap_gear_create', {
    parameters: { teeth: 20, moduleMm: 2 },
    shaftId: shaft.id,
    stockId: 'wood-3',
  });
  assert.ok(p.mechanics!.bodies[0].partIds.includes(linked.partId));
  assert.equal(p.joints.length, glueCount); // Explicit binding does not manufacture an imaginary glue joint.
  const deleted = await command(p, 'kap_board_mechanism_module_delete', {
    generatedModuleId: stack.id,
    cascade: true,
    deleteParts: true,
  });
  assert.equal(p.mechanics!.shafts.length, 0);
  assert.equal(p.mechanics!.bodies.length, 0);
  assert.equal(p.mechanics!.gears.length, 0);
  assert.deepEqual(deleted.deletedPartIds.sort(), stack.partIds.sort());
  assert.equal(p.parts.length, 1);
  assert.equal(p.parts[0].id, linked.partId); // unrelated surviving material remains explicit.
});

test('整刚体变换同步真实板件且不重造刀模：预览无历史、局部轴/胶接/生成关联保持、锁定原子拒绝', async () => {
  const p = project();
  const stack = await command(p, 'kap_board_mechanism_module_create', {
    recipe: { type: 'shaft-stack', discCount: 4, stockId: 'wood-3' },
    createBodies: true,
  });
  const bodyId = stack.outputRefs.bodyId;
  await command(p, 'kap_shaft_create', {
    bodyId,
    journalPartIds: stack.outputRefs.journalPartIds,
    axis: { originMm: [0, 0, 4.5], axisUnit: [0, 0, 1], zeroDirectionUnit: [1, 0, 0] },
  });
  const before = structuredClone(p);
  const serialized = JSON.stringify(p);
  const mechanicalBefore = JSON.stringify(p.mechanics);
  const jointsBefore = JSON.stringify(p.joints);
  const args = { bodyId, translation: [17, -5, 9], rotation: [30, 15, -25], pivot: [10, 20, 30] };
  const preview = await read(p, 'kap_body_transform_preview', args);
  assert.equal(preview!.transformPossible, true);
  assert.equal(preview!.proposedPartPoses.length, 6);
  assert.equal(JSON.stringify(p), serialized);
  const result = await command(p, 'kap_body_transform', args);
  assert.deepEqual(result.changedPartIds, stack.partIds);
  assert.equal(JSON.stringify(p.mechanics), mechanicalBefore);
  assert.equal(JSON.stringify(p.joints), jointsBefore);
  await reconcileMechanicsPartChanges(before, p);
  for (let i = 0; i < p.parts.length; i++) {
    assert.equal(await geometryDigest(p.parts[i]), await geometryDigest(before.parts[i]));
    const expected = new THREE.Vector3(...before.parts[i].position)
      .sub(new THREE.Vector3(10, 20, 30))
      .applyQuaternion(partQuaternion({ rotation: [30, 15, -25] }))
      .add(new THREE.Vector3(10, 20, 30))
      .add(new THREE.Vector3(17, -5, 9));
    assert.ok(expected.distanceTo(new THREE.Vector3(...p.parts[i].position)) < 1e-10);
  }
  assert.equal(
    (await read(p, 'kap_board_mechanism_module_get', { generatedModuleId: stack.id }))!.association,
    'recipe-and-geometry-verified',
  );
  p.parts[2].locked = true;
  const lockedState = JSON.stringify(p);
  assert.equal(
    (await read(p, 'kap_body_transform_preview', { bodyId, translation: [1, 0, 0] }))!.transformPossible,
    false,
  );
  await assert.rejects(() => mutate(p, 'kap_body_transform', { bodyId, translation: [1, 0, 0] }), /锁定/);
  assert.equal(JSON.stringify(p), lockedState);
});

test('整体变换跨外部实体连接/运动副/啮合或拆开参数构件时明确拒绝，不悄悄断联', async () => {
  const p = project();
  const a = await gear(p);
  const b = await gear(p);
  p.parts[1].position = [0, 0, 3];
  const ba = await command(p, 'kap_body_create', { partIds: [a.partId] });
  const bb = await command(p, 'kap_body_create', { partIds: [b.partId] });
  p.joints.push({
    id: 'external-real-glue',
    name: '真实外部面胶接',
    type: 'glue',
    partA: a.partId,
    partB: b.partId,
    anchorA: [8, 0, 1.5],
    anchorB: [8, 0, -1.5],
    clearance: 0,
    notes: '',
  });
  const fixed = await command(p, 'kap_motion_joint_create', {
    type: 'fixed',
    bodyAId: ba.id,
    bodyBId: bb.id,
    sourceJointIds: ['external-real-glue'],
  });
  const state = JSON.stringify(p);
  const preview = await read(p, 'kap_body_transform_preview', { bodyId: ba.id, translation: [1, 0, 0] });
  assert.ok(preview!.diagnostics.some((d: any) => d.code === 'MECHANICS_TRANSFORM_EXTERNAL_CONNECTION'));
  assert.ok(preview!.diagnostics.some((d: any) => d.code === 'MECHANICS_TRANSFORM_EXTERNAL_MOTION_JOINT'));
  await assert.rejects(
    () => mutate(p, 'kap_body_transform', { bodyId: ba.id, translation: [1, 0, 0] }),
    /跨越变换边界/,
  );
  assert.equal(JSON.stringify(p), state);
  await command(p, 'kap_motion_joint_delete', { motionJointId: fixed.id });
  p.joints = [];
  await command(p, 'kap_gear_mesh_create', { gearAId: a.id, gearBId: b.id });
  await assert.rejects(
    () => mutate(p, 'kap_body_transform', { bodyId: ba.id, translation: [1, 0, 0] }),
    /啮合两轮/,
  );
  const slider = await command(p, 'kap_board_mechanism_module_create', {
    recipe: { type: 'slider-guide', stockId: 'wood-3' },
    createBodies: true,
  });
  await assert.rejects(
    () => mutate(p, 'kap_body_transform', { bodyId: slider.outputRefs.frameBodyId, translation: [1, 0, 0] }),
    /参数构件须整体变换/,
  );
});

test('装配方向只随完整所属步骤旋转，混合内外步骤拒绝旋转，镜头保持并返回重新取景提示', async () => {
  const p = project();
  const a = await gear(p);
  const b = await gear(p);
  const body = await command(p, 'kap_body_create', { partIds: [a.partId] });
  p.steps.push({
    id: 'shared-step',
    name: '共享步骤',
    partIds: [a.partId, b.partId],
    direction: [0, 0, 1],
    distance: 20,
    duration: 1,
    notes: '',
    cameraId: null,
  });
  await assert.rejects(
    () => mutate(p, 'kap_body_transform', { bodyId: body.id, rotation: [90, 0, 0] }),
    /混合移动范围内外/,
  );
  await command(p, 'kap_body_transform', { bodyId: body.id, translation: [1, 0, 0] });
  assert.deepEqual(p.steps[0].direction, [0, 0, 1]);
  await assert.rejects(() => mutate(p, 'kap_body_transform', { bodyId: body.id }), /非零/);
});

async function transformRuntimeFixture() {
  const fixture = mechanismG0Fixture();
  const p = fixture.project;
  const data = (p.mechanics = createEmptyMechanics());
  const center: [number, number, number] = [0, 30, 0];
  const rotor = fixture.shaft.parts[0];
  const frame = fixture.frame.parts[0];
  const axis = new THREE.Vector3(0, 0, 1);
  const direction = (reference: typeof rotor, v: THREE.Vector3) =>
    v.clone().applyQuaternion(partQuaternion(reference).invert()).toArray() as [number, number, number];
  const attached = {
    ...structuredClone(fixture.gear),
    id: 'off-axis-cut-board',
    code: 'OFF-MOVE',
    name: '明确胶接的偏轴板件',
    outline: [
      [-1.5, -1.5],
      [1.5, -1.5],
      [1.5, 1.5],
      [-1.5, 1.5],
    ] as [number, number][],
    holes: [],
    position: [10, 30, 22.5] as [number, number, number],
    rotation: [0, 0, 0] as [number, number, number],
  };
  const gluePoint = localToWorld(attached, [0, 0, -1.5]);
  p.parts.push(attached);
  p.joints.push({
    id: 'moving-actual-glue',
    name: '偏轴材料面胶接',
    type: 'glue',
    partA: fixture.gear.id,
    partB: attached.id,
    anchorA: worldToLocal(fixture.gear, gluePoint),
    anchorB: [0, 0, -1.5],
    clearance: 0,
    notes: '',
  });
  data.bodies.push(
    {
      id: 'transform-rotor',
      name: '全部明确胶合转子',
      role: 'rotor',
      partIds: [...fixture.shaft.parts.map((p) => p.id), fixture.gear.id, attached.id],
      referencePartId: rotor.id,
      fixedSourceJointIds: [
        ...fixture.shaft.glueJoints.map((j) => j.id),
        'gear-collar-face-glue',
        'moving-actual-glue',
      ],
    },
    {
      id: 'transform-frame',
      name: '全板件孔座架',
      role: 'frame',
      partIds: fixture.frame.parts.map((p) => p.id),
      referencePartId: frame.id,
      fixedSourceJointIds: fixture.frame.glueJoints.map((j) => j.id),
    },
  );
  data.shafts.push({
    id: 'transform-shaft',
    name: '真实叠片轴',
    bodyId: 'transform-rotor',
    axis: {
      originMm: worldToLocal(rotor, center),
      axisUnit: direction(rotor, axis),
      zeroDirectionUnit: direction(rotor, new THREE.Vector3(1, 0, 0)),
    },
    journalPartIds: fixture.shaft.shaftPartIds,
    corePartIds: [],
    hubPartIds: [fixture.gear.id],
    collarPartIds: fixture.shaft.collarPartIds,
    initialAngleRad: 0,
  });
  data.gears.push({
    id: 'transform-gear',
    name: '真实参数齿轮',
    type: 'external-spur',
    partId: fixture.gear.id,
    shaftId: 'transform-shaft',
    phaseRad: 0,
    parameters: fixture.generatedGear.parameters,
    generation: await stampGeneratedGear(fixture.gear, fixture.generatedGear.parameters),
  });
  data.motionJoints.push({
    id: 'transform-bearing',
    name: '真实支撑轴孔',
    type: 'revolute',
    bodyAId: 'transform-frame',
    bodyBId: 'transform-rotor',
    anchorAmm: worldToLocal(frame, center),
    anchorBmm: worldToLocal(rotor, center),
    axisAUnit: direction(frame, axis),
    axisBUnit: direction(rotor, axis),
    limitsRad: null,
    bearingSeats: fixture.frame.supportPartIds.map((supportPartId) => ({
      supportPartId,
      holeIndex: 0,
      journalPartIds: fixture.shaft.shaftPartIds,
      radialClearanceMm: 0.2,
    })),
    axialStops: fixture.shaft.collarPartIds.map((movingPartId, i) => ({
      movingPartId,
      supportPartId: fixture.frame.supportPartIds[i],
      direction: i ? 'positive' : 'negative',
      allowanceMm: 0.2,
    })),
  });
  data.drives.push({
    id: 'transform-drive',
    name: '手摇输入',
    type: 'revolute-velocity',
    shaftId: 'transform-shaft',
    jointId: 'transform-bearing',
    angularVelocityRadPerSec: 2 * Math.PI,
    torqueLimitNmm: 5,
  });
  data.mechanisms.push({
    id: 'transform-product',
    name: '实际可运行全板件范围',
    bodyIds: data.bodies.map((b) => b.id),
    shaftIds: ['transform-shaft'],
    gearIds: ['transform-gear'],
    meshIds: [],
    motionJointIds: ['transform-bearing'],
    driveIds: ['transform-drive'],
    sliderCrankIds: [],
    generatedModuleIds: [],
    frameBodyIds: ['transform-frame'],
  });
  data.requiredFeatures = ['external-spur', 'board-shaft'];
  p.cameras.push({
    id: 'existing-camera',
    name: '既有取景',
    position: [100, 100, 100],
    target: [0, 30, 0],
    projection: 'perspective',
    zoom: 1,
  });
  p.steps[0].cameraId = 'existing-camera';
  return p;
}

test('真实Engine整机构任意三维变换后runtime仍能prepare/sample，步骤方向/局部约束正确且一次undo恢复', async () => {
  const source = await transformRuntimeFixture();
  const engine = new EditorEngine();
  await engine.execute('kap_project_import_data', { project: source });
  const p = engine.getProject(source.id);
  const before = await prepareMechanismRuntime(p, 'transform-product');
  const baseline = before.sample(0.123);
  const metadata = JSON.stringify(p.mechanics);
  const cameras = JSON.stringify(p.cameras);
  const sharedSample = await engine.execute('kap_mechanism_sample', {
    projectId: p.id,
    mechanismId: 'transform-product',
    timeSec: 0.123,
    partIds: ['off-axis-cut-board'],
  });
  assert.deepEqual(sharedSample.shafts, baseline.shafts);
  assert.deepEqual(sharedSample.poses[0].position, baseline.poses.get('off-axis-cut-board')!.position);
  assert.equal(sharedSample.poses.length, 1);
  assert.ok(
    !(await engine.execute('kap_mechanism_sample', { projectId: p.id, mechanismId: 'transform-product' }))
      .poses,
  );
  await assert.rejects(
    () =>
      engine.execute('kap_mechanism_sample', {
        projectId: p.id,
        mechanismId: 'transform-product',
        inputAngleRad: 1,
        inputAngleDeltaRad: 1,
      }),
    /只选一个/,
  );
  const args = {
    projectId: p.id,
    mechanismId: 'transform-product',
    expectedRevision: p.revision,
    translation: [100, -20, 40],
    rotation: [47, 17, -29],
    pivot: [3, 7, 11],
  };
  const preview = await engine.execute('kap_mechanism_transform_preview', args);
  assert.equal(preview.transformPossible, true);
  assert.equal(engine.getProject(p.id).revision, 0);
  const result = await engine.execute('kap_mechanism_transform', args);
  const moved = engine.getProject(p.id);
  assert.equal(result.revision, 1);
  assert.equal(JSON.stringify(moved.mechanics), metadata);
  assert.equal(JSON.stringify(moved.cameras), cameras);
  assert.deepEqual(result.referencedCameraIds, ['existing-camera']);
  assert.match(result.cameraNote, /重新取景/);
  assert.equal(result.changedPartIds.length, p.parts.length);
  const q = partQuaternion({ rotation: [47, 17, -29] });
  const pivot = new THREE.Vector3(3, 7, 11);
  const translation = new THREE.Vector3(100, -20, 40);
  for (let i = 0; i < moved.steps.length; i++) {
    assert.ok(
      new THREE.Vector3(...p.steps[i].direction)
        .applyQuaternion(q)
        .distanceTo(new THREE.Vector3(...moved.steps[i].direction)) < 1e-12,
    );
  }
  const runtime = await prepareMechanismRuntime(moved, 'transform-product');
  const sampled = runtime.sample(0.123);
  for (const [id, pose] of baseline.poses) {
    const actual = sampled.poses.get(id)!;
    const expectedPosition = new THREE.Vector3(...pose.position)
      .sub(pivot)
      .applyQuaternion(q)
      .add(pivot)
      .add(translation);
    assert.ok(expectedPosition.distanceTo(new THREE.Vector3(...actual.position)) < 1e-8);
    const expectedQ = q.clone().multiply(new THREE.Quaternion(...pose.quaternion));
    const actualQ = new THREE.Quaternion(...actual.quaternion);
    const sign = expectedQ.dot(actualQ) >= 0 ? 1 : -1;
    assert.ok(
      ['x', 'y', 'z', 'w'].every(
        (key) => Math.abs(expectedQ[key as 'x'] - sign * actualQ[key as 'x']) < 1e-9,
      ),
    );
  }
  assert.ok(Math.abs(sampled.shafts[0].rpm - 60) < 1e-9);
  assert.equal(sampled.model, 'ideal-kinematics');
  await engine.execute('kap_history_undo', { projectId: p.id });
  assert.deepEqual(engine.getProject(p.id).parts, p.parts);
  assert.deepEqual(engine.getProject(p.id).steps, p.steps);
  invalidateMechanismRuntimeCache(p.id);
});
