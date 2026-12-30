import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorEngine } from '../src/core/engine';
import { MECHANICS_TOOLS } from '../src/mechanics/tools-schema';
import { createGearMechanismDemo } from '../src/io/gear-demo';

test('所有公开机构领域工具均通过真实Engine执行，包含完整构造CRUD、共享采样与原子整体变换', {}, async () => {
  const known = new Set(MECHANICS_TOOLS.map((t) => t.name));
  const used = new Set<string>();
  class CoveredEngine extends EditorEngine {
    override async execute(name: string, args: Record<string, any> = {}) {
      const result = await super.execute(name, args);
      if (known.has(name)) {
        used.add(name);
      }
      if (name === 'kap_edit_stage' || name === 'kap_batch') {
        for (const cmd of args.commands) {
          if (known.has(cmd.name)) {
            used.add(cmd.name);
          }
        }
      }
      return result;
    }
  }
  const engine = new CoveredEngine();
  const demo = await createGearMechanismDemo(engine);
  const projectId = demo.projectId;
  const run = (name: string, args: Record<string, any> = {}) =>
    engine.execute(name, { projectId, expectedRevision: engine.getProjectRevision(projectId), ...args });
  const p = engine.getProject(projectId);
  const m = p.mechanics!;
  await run('kap_gear_preview', { parameters: { teeth: 20, moduleMm: 2 }, stockId: p.stocks![0].id });
  await run('kap_board_mechanism_module_preview', { recipe: m.generatedModules[0].recipe });
  await run('kap_gear_list');
  await run('kap_gear_get', { gearId: m.gears[0].id });
  await run('kap_gear_update', { gearId: m.gears[0].id, changes: { name: '真实输入20齿轮' } });
  await run('kap_board_mechanism_module_list');
  await run('kap_board_mechanism_module_get', { generatedModuleId: m.generatedModules[0].id });
  await run('kap_board_mechanism_module_update', {
    generatedModuleId: m.generatedModules[0].id,
    changes: { name: '真实双端孔座' },
  });
  const entities = [
    ['body', 'bodyId', 'bodies'],
    ['shaft', 'shaftId', 'shafts'],
    ['gear_mesh', 'meshId', 'meshes'],
    ['motion_joint', 'motionJointId', 'motionJoints'],
    ['drive', 'driveId', 'drives'],
    ['mechanism', 'mechanismId', 'mechanisms'],
    ['slider_crank', 'sliderCrankId', 'sliderCranks'],
  ] as const;
  for (const [kind, key, collection] of entities) {
    const entity = m[collection][0];
    await run(`kap_${kind}_list`);
    await run(`kap_${kind}_get`, { [key]: entity.id });
    await run(`kap_${kind}_update`, { [key]: entity.id, changes: { name: entity.name + ' · 已核对' } });
  }
  await run('kap_mechanism_query_graph', { mechanismId: demo.mechanismId });
  const sample = await run('kap_mechanism_sample', {
    mechanismId: demo.mechanismId,
    timeSec: 3,
    partIds: [
      m.sliderCranks[0].rodBodyId
        ? m.bodies.find((b) => b.id === m.sliderCranks[0].rodBodyId)!.referencePartId
        : m.gears[0].partId,
    ],
  });
  assert.equal(sample.model, 'ideal-kinematics');
  assert.equal(sample.fullPoseRepeatInputTurns, '6');
  const spare = await run('kap_part_create', {
    name: '独立板件操作测试',
    shape: 'rectangle',
    width: 10,
    height: 10,
    position: [220, 20, 80],
  });
  const spareBody = await run('kap_body_create', {
    name: '独立单片刚体',
    role: 'frame',
    partIds: [spare.id],
    referencePartId: spare.id,
    fixedSourceJointIds: [],
  });
  await run('kap_body_transform_preview', { bodyId: spareBody.id, translation: [1, 0, 0] });
  await run('kap_body_transform', { bodyId: spareBody.id, translation: [1, 0, 0] });
  const moved = await run('kap_mechanism_transform_preview', {
    mechanismId: demo.mechanismId,
    translation: [2, 1, 0],
    rotation: [8, 12, 5],
  });
  assert.ok(moved.partIds.length >= 107);
  await run('kap_mechanism_transform', {
    mechanismId: demo.mechanismId,
    translation: [2, 1, 0],
    rotation: [8, 12, 5],
  });
  await run('kap_mechanism_sample', { mechanismId: demo.mechanismId, inputAngleDeltaRad: Math.PI });
  await run('kap_gear_detach', { gearId: m.gears[0].id });
  await run('kap_board_mechanism_module_detach', { generatedModuleId: m.generatedModules[0].id });
  await run('kap_mechanism_delete', { mechanismId: demo.mechanismId, cascade: true });
  for (const [kind, key, collection] of [...entities].reverse()) {
    if (kind === 'mechanism') {
      continue;
    }
    if (kind === 'shaft') {
      for (const gear of [...engine.getProject(projectId).mechanics!.gears]) {
        await run('kap_gear_delete', { gearId: gear.id, cascade: true });
      }
    }
    for (const record of [...engine.getProject(projectId).mechanics![collection]]) {
      await run(`kap_${kind}_delete`, { [key]: record.id, cascade: true });
    }
  }
  for (const mod of [...engine.getProject(projectId).mechanics!.generatedModules]) {
    await run('kap_board_mechanism_module_delete', { generatedModuleId: mod.id, cascade: true });
  }
  assert.equal(
    engine.getProject(projectId).parts.length,
    108,
    'logical deletion cannot discard any manufacturing Part',
  );
  assert.deepEqual(
    MECHANICS_TOOLS.filter((t) => !used.has(t.name)).map((t) => t.name),
    [],
  );
});
