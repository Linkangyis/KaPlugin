import assert from 'node:assert/strict';
import test from 'node:test';
import { EditorEngine } from '../src/core/engine';
import { G2_TOOLS, G2_CREATORS } from '../src/mechanics/g2-tools-schema';
import { validateMechanics, validateMechanicsReadiness } from '../src/mechanics/validation';
import { readG2Command, g2References, reconcileG2PartChanges } from '../src/mechanics/g2-commands';
import { decodeProject, zipProject } from '../src/io/project';

async function referenceFixture() {
  const engine = new EditorEngine();
  const made = await engine.execute('kap_project_create', { name: '实际板件的完整G2引用' });
  const projectId = made.id;
  const call = (name: string, args: Record<string, any> = {}) => engine.execute(name, { projectId, ...args });
  const stock = await call('kap_stock_create', {
    name: '3mm',
    manufacturing: { materialThickness: 3, minBridge: 1, minFeature: 0.2 },
  });
  const frame = await call('kap_part_create', {
    name: '地杆孔板',
    shape: 'rectangle',
    width: 100,
    height: 30,
    stockId: stock.id,
  });
  const frameBody = await call('kap_body_create', { partIds: [frame.id], role: 'frame' });
  const inputModule = await call('kap_board_mechanism_module_create', {
    recipe: { type: 'shaft-stack', discCount: 3, stockId: stock.id },
    createBodies: true,
  });
  const outputModule = await call('kap_board_mechanism_module_create', {
    recipe: { type: 'shaft-stack', discCount: 3, stockId: stock.id },
    position: [50, 0, 0],
    createBodies: true,
  });
  const axis = { originMm: [0, 0, 3], axisUnit: [0, 0, 1], zeroDirectionUnit: [1, 0, 0] };
  const input = await call('kap_shaft_create', {
    bodyId: inputModule.outputRefs.bodyId,
    journalPartIds: inputModule.outputRefs.journalPartIds,
    axis,
  });
  const output = await call('kap_shaft_create', {
    bodyId: outputModule.outputRefs.bodyId,
    journalPartIds: outputModule.outputRefs.journalPartIds,
    axis,
  });
  const rod = await call('kap_board_mechanism_module_create', {
    recipe: { type: 'connecting-rod', pinDistanceMm: 40, stockId: stock.id },
    createBodies: true,
  });
  // These are valid actual-record reference fixtures. Missing bearing/pivot
  // material closure stays an explicit draft; no physical result is claimed.
  const inputFrame = await call('kap_motion_joint_create', {
    type: 'revolute',
    bodyAId: frameBody.id,
    bodyBId: inputModule.outputRefs.bodyId,
  });
  const outputFrame = await call('kap_motion_joint_create', {
    type: 'revolute',
    bodyAId: frameBody.id,
    bodyBId: outputModule.outputRefs.bodyId,
  });
  const inputPin = await call('kap_motion_joint_create', {
    type: 'revolute',
    bodyAId: inputModule.outputRefs.bodyId,
    bodyBId: rod.outputRefs.bodyId,
  });
  const outputPin = await call('kap_motion_joint_create', {
    type: 'revolute',
    bodyAId: rod.outputRefs.bodyId,
    bodyBId: outputModule.outputRefs.bodyId,
  });
  const four = {
    frameBodyId: frameBody.id,
    inputShaftId: input.id,
    outputShaftId: output.id,
    couplerBodyId: rod.outputRefs.bodyId,
    inputFrameJointId: inputFrame.id,
    inputCouplerJointId: inputPin.id,
    couplerOutputJointId: outputPin.id,
    outputFrameJointId: outputFrame.id,
    groundLengthMm: 50,
    inputLengthMm: 10,
    couplerLengthMm: 40,
    outputLengthMm: 30,
  };
  const cam = await call('kap_cam_create', {
    parameters: { baseRadiusMm: 40, liftMm: 5, rollerRadiusMm: 3 },
    stockId: stock.id,
    shaftId: input.id,
  });
  const slider = await call('kap_board_mechanism_module_create', {
    recipe: { type: 'slider-guide', stockId: stock.id },
    createBodies: true,
  });
  const guide = await call('kap_motion_joint_create', {
    type: 'prismatic',
    bodyAId: slider.outputRefs.frameBodyId,
    bodyBId: slider.outputRefs.sliderBodyId,
    axisAUnit: [1, 0, 0],
    axisBUnit: [1, 0, 0],
    limitsMm: [-20, 20],
    guidePartIds: slider.outputRefs.guidePartIds,
    movingPartIds: slider.outputRefs.movingPartIds,
  });
  const roller = await call('kap_board_mechanism_module_create', {
    recipe: {
      type: 'ring',
      purpose: 'washer',
      outerDiameterMm: 6,
      boreDiameterMm: 2,
      discCount: 1,
      stockId: stock.id,
    },
    createBodies: true,
  });
  const pin = await call('kap_motion_joint_create', {
    type: 'revolute',
    bodyAId: roller.outputRefs.bodyId,
    bodyBId: slider.outputRefs.sliderBodyId,
  });
  const follower = {
    camId: cam.id,
    followerBodyId: slider.outputRefs.sliderBodyId,
    guideJointId: guide.id,
    rollerBodyId: roller.outputRefs.bodyId,
    rollerPartIds: roller.partIds,
    rollerJointId: pin.id,
  };
  return {
    engine,
    call,
    projectId,
    frame,
    frameBody,
    input,
    output,
    rod,
    inputModule,
    outputModule,
    inputFrame,
    outputFrame,
    inputPin,
    outputPin,
    four,
    cam,
    slider,
    roller,
    pin,
    guide,
    follower,
  };
}

test('12 new linkage tools execute real Engine handlers; optional arrays appear only on first relevant edit and previews remain read-only', async () => {
  const f = await referenceFixture();
  const seen = new Set<string>();
  const initial = JSON.stringify(f.engine.getProject(f.projectId));
  assert.ok(!f.engine.getProject(f.projectId).mechanics!.g2!.camFollowers);
  assert.ok(!f.engine.getProject(f.projectId).mechanics!.g2!.fourBars);
  const call = async (name: string, args: Record<string, any> = {}) => {
    const before = f.engine.getProject(f.projectId).revision;
    const result = await f.call(name, args);
    seen.add(name);
    if (name.endsWith('_get') || name.endsWith('_list') || name.endsWith('_preview')) {
      assert.equal(f.engine.getProject(f.projectId).revision, before);
    }
    return result;
  };
  for (const [kind, key, parameters] of [
    ['cam_follower', 'camFollowerId', f.follower],
    ['four_bar', 'fourBarId', f.four],
  ] as const) {
    const preview = await call(`kap_${kind}_preview`, parameters);
    assert.equal(preview.referencesValid, true);
    assert.ok(!preview[kind].id);
    assert.ok(
      preview.partIds.every((id: string) =>
        f.engine.getProject(f.projectId).parts.some((part) => part.id === id),
      ),
    );
    if (kind === 'cam_follower') {
      assert.equal(JSON.stringify(f.engine.getProject(f.projectId)), initial);
    }
    const created = await call(`kap_${kind}_create`, parameters);
    assert.equal(created.outputRefs[key], created.id);
    assert.equal(G2_CREATORS[`kap_${kind}_create`].primary, 'id');
    await call(`kap_${kind}_get`, { [key]: created.id, includeGeometry: true });
    await call(`kap_${kind}_list`);
    await call(`kap_${kind}_update`, { [key]: created.id, changes: { name: `updated ${kind}` } });
    await call(`kap_${kind}_delete`, { [key]: created.id });
  }
  const tools = G2_TOOLS.filter((tool) => /^kap_(cam_follower|four_bar)_/.test(tool.name));
  assert.equal(tools.length, 12);
  assert.equal(G2_TOOLS.length, 53);
  assert.deepEqual(
    tools.filter((tool) => !seen.has(tool.name)),
    [],
  );
  const p = f.engine.getProject(f.projectId);
  assert.equal(p.mechanics!.g2!.camFollowers!.length, 0);
  assert.equal(p.mechanics!.g2!.fourBars!.length, 0);
  assert.ok(p.parts.some((part) => part.id === f.roller.partIds[0]));
});

test('follower preserves real roller freedom and actual gravity; nullable shaft needs no phantom cylinder and capture slots protect real hole IDs', async () => {
  const f = await referenceFixture();
  const created = await f.call('kap_cam_follower_create', f.follower);
  const p = f.engine.getProject(f.projectId);
  const before = JSON.stringify(p);
  const record = p.mechanics!.g2!.camFollowers![0];
  assert.equal(record.rollerShaftId, null);
  assert.equal(record.rollerSpin, 'free');
  assert.deepEqual(record.closure, { type: 'unassigned' });
  assert.ok(validateMechanicsReadiness(p).some((item) => item.code === 'MECHANICS_DRAFT_G2_ROLLER_SPIN'));
  assert.equal(p.parts.length, JSON.parse(before).parts.length);
  assert.ok(!created.outputRefs.shaftId);
  assert.ok(g2References(p, f.pin.id).some((ref) => ref.id === created.id));
  await assert.rejects(
    () =>
      f.call('kap_cam_follower_update', {
        camFollowerId: created.id,
        changes: { rollerBodyId: f.follower.followerBodyId },
      }),
    /独立真实刚体/,
  );
  await assert.rejects(
    () =>
      f.call('kap_cam_follower_update', {
        camFollowerId: created.id,
        changes: { closure: { type: 'gravity', gravityDirectionWorldUnit: [0, 1, 0] } },
      }),
    /实际世界-Y/,
  );
  await f.call('kap_cam_follower_update', {
    camFollowerId: created.id,
    changes: {
      rollerSpin: 'ideal-no-slip',
      closure: { type: 'gravity', gravityDirectionWorldUnit: [0, -1, 0] },
    },
  });
  assert.ok(
    !validateMechanics(f.engine.getProject(f.projectId)).some(
      (item) => item.code === 'MECHANICS_DRAFT_G2_ROLLER_SPIN',
    ),
  );
  const trackId = f.rod.partIds[0];
  await f.call('kap_cam_follower_update', {
    camFollowerId: created.id,
    changes: {
      closure: {
        type: 'closed-track',
        trackBodyId: f.rod.outputRefs.bodyId,
        trackPartIds: [trackId],
        slots: [{ partId: trackId, holeIndex: 0 }],
      },
    },
  });
  const original = structuredClone(f.engine.getProject(f.projectId));
  const edited = structuredClone(original);
  edited.parts.find((part) => part.id === trackId)!.holes[0][0][0] += 0.01;
  await assert.rejects(() => reconcileG2PartChanges(original, edited), /回程槽/);
  await assert.rejects(() => f.call('kap_cam_delete', { camId: f.cam.id }), /依赖/);
  const transform = await f.call('kap_body_transform_preview', {
    bodyId: f.follower.rollerBodyId,
    translation: [1, 0, 0],
  });
  assert.ok(
    transform.diagnostics.some((item: any) => item.code === 'MECHANICS_TRANSFORM_EXTERNAL_G2_REFERENCE'),
  );
  await f.call('kap_cam_delete', { camId: f.cam.id, cascade: true });
  assert.equal(f.engine.getProject(f.projectId).mechanics!.g2!.camFollowers!.length, 0);
});

test('four-bar references require four actual independent links and pivots, explicit branch/range, locks and cascade atomically protect every G2 member', async () => {
  const f = await referenceFixture();
  const made = await f.call('kap_four_bar_create', f.four);
  const p = f.engine.getProject(f.projectId);
  assert.deepEqual(p.mechanics!.g2!.fourBars![0].inputAngleRangeRad, [0, 2 * Math.PI]);
  assert.equal(p.mechanics!.g2!.fourBars![0].branch, 'positive');
  assert.ok(p.mechanics!.requiredFeatures.includes('linkage'));
  const mechanism = await f.call('kap_mechanism_create', { fourBarIds: [made.id] });
  assert.ok(
    validateMechanics(f.engine.getProject(f.projectId)).some(
      (item) => item.code === 'MECHANICS_DRAFT_G2_MEMBERS',
    ),
  );
  await assert.rejects(
    () => f.call('kap_four_bar_update', { fourBarId: made.id, changes: { outputShaftId: f.input.id } }),
    /四个独立真实刚体/,
  );
  await assert.rejects(
    () =>
      f.call('kap_four_bar_update', {
        fourBarId: made.id,
        changes: { inputCouplerJointId: f.inputFrame.id },
      }),
    /四个不同/,
  );
  await assert.rejects(
    () => f.call('kap_four_bar_update', { fourBarId: made.id, changes: { inputAngleRangeRad: [2, 1] } }),
    /下限/,
  );
  await assert.rejects(
    () => f.call('kap_four_bar_update', { fourBarId: made.id, changes: { groundLengthMm: 500 } }),
    /闭合四边形/,
  );
  await f.call('kap_four_bar_update', {
    fourBarId: made.id,
    changes: { branch: 'negative', inputAngleRangeRad: [0.2, 2.5] },
  });
  await f.call('kap_part_update', { partId: f.rod.partIds[0], changes: { locked: true } });
  const locked = JSON.stringify(f.engine.getProject(f.projectId));
  await assert.rejects(() => f.call('kap_four_bar_delete', { fourBarId: made.id, cascade: true }), /锁定/);
  assert.equal(JSON.stringify(f.engine.getProject(f.projectId)), locked);
  await f.call('kap_part_update', { partId: f.rod.partIds[0], changes: { locked: false } });
  await assert.rejects(() => f.call('kap_motion_joint_delete', { motionJointId: f.outputPin.id }), /依赖/);
  await f.call('kap_motion_joint_delete', { motionJointId: f.outputPin.id, cascade: true });
  const after = f.engine.getProject(f.projectId);
  assert.equal(after.mechanics!.g2!.fourBars!.length, 0);
  assert.deepEqual(after.mechanics!.mechanisms.find((item) => item.id === mechanism.id)!.fourBarIds, []);
});

test('new linkage IDs and source topology survive JSON/ZIP and schema; unsupported closure/unknown fields cannot silently drop', async () => {
  const f = await referenceFixture();
  await f.call('kap_cam_follower_create', f.follower);
  await f.call('kap_four_bar_create', f.four);
  const p = f.engine.getProject(f.projectId);
  const text = JSON.stringify(p);
  assert.equal(JSON.stringify(await decodeProject(new Blob([text]), 'full-g2.json')), text);
  assert.equal(JSON.stringify(await decodeProject(await zipProject(p), 'full-g2.kaproj')), text);
  for (const mutate of [
    (draft: typeof p) => {
      (draft.mechanics!.g2!.camFollowers![0].closure as any).type = 'hidden-spring';
    },
    (draft: typeof p) => {
      (draft.mechanics!.g2!.fourBars![0] as any).renderOnlyAxis = 'mesh';
    },
    (draft: typeof p) => {
      draft.mechanics!.g2!.fourBars![0].id = draft.parts[0].id;
    },
  ]) {
    const candidate = structuredClone(p);
    mutate(candidate);
    await assert.rejects(() => f.engine.execute('kap_project_import_data', { project: candidate }));
  }
  const before = JSON.stringify(p);
  await readG2Command(p, 'kap_cam_follower_list', {});
  await readG2Command(p, 'kap_four_bar_list', {});
  assert.equal(JSON.stringify(p), before);
});
