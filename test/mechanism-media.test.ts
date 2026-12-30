import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import Ajv from 'ajv';
import { EditorEngine } from '../src/core/engine';
import { createGearMechanismDemo } from '../src/io/gear-demo';
import { planImage } from '../src/io/image-plan';
import { planAssemblyVideo } from '../src/io/video-plan';
import { mechanismMotionEnvelope, mechanismVideoDefaultDuration } from '../src/io/mechanism-media';
import { prepareIsolatedMechanismRuntime } from '../src/mechanics/runtime';
import { IO_TOOLS } from '../src/io/tool-catalog';

test('机构媒体规划明确装配/机构时间和current角增量，默认全周期来自真实共享runtime', async () => {
  const engine = new EditorEngine();
  const created = await createGearMechanismDemo(engine);
  const project = engine.getProject(created.projectId);
  const before = JSON.stringify(project);
  const current = {
    activeProjectId: project.id,
    poseMode: 'mechanism' as const,
    currentMechanism: { mechanismId: created.mechanismId, timeSec: 0.37, inputAngleDeltaRad: -2.1 },
  };
  const image = planImage(project, { pose: 'current' }, current);
  assert.equal(image.poseMode, 'mechanism');
  assert.equal(image.metadata.mechanismId, created.mechanismId);
  assert.equal(image.metadata.timeSec, 0.37);
  assert.equal(image.mechanism!.inputAngleDeltaRad, -2.1);
  assert.equal(image.playback.playing, false);
  assert.equal(
    image.metadata.partIds.length,
    107,
    'mechanism t0 is fully assembled, not assembly first-step visibility',
  );
  const frame = planImage(project, { poseMode: 'mechanism', mechanismId: created.mechanismId, timeSec: 123 });
  assert.equal(frame.mechanism!.timeSec, 123, 'mechanism seconds are not capped by assembly duration');
  assert.throws(
    () => planImage(project, { poseMode: 'mechanism', mechanismId: created.mechanismId, time: 0 }),
    { code: 'INVALID_ARGUMENT' },
  );
  assert.throws(() => planImage(project, { poseMode: 'assembly', mechanismId: created.mechanismId }), {
    code: 'INVALID_ARGUMENT',
  });
  assert.throws(
    () =>
      planImage(project, {
        poseMode: 'mechanism',
        mechanismId: created.mechanismId,
        timeSec: 1,
        inputAngleDeltaRad: 1,
      }),
    { code: 'INVALID_ARGUMENT' },
  );
  assert.throws(
    () => planImage(project, { pose: 'current', poseMode: 'mechanism', mechanismId: 'other' }, current),
    { code: 'INVALID_ARGUMENT' },
  );
  assert.throws(
    () => planImage(project, { pose: 'current', poseMode: 'mechanism' }, { activeProjectId: project.id }),
    { code: 'VIEWPORT_NOT_READY' },
  );
  assert.throws(
    () => planAssemblyVideo(project, { poseMode: 'mechanism', mechanismId: created.mechanismId }),
    { code: 'MECHANISM_VIDEO_DURATION_PENDING' },
  );
  const runtime = await prepareIsolatedMechanismRuntime(project, created.mechanismId);
  try {
    const duration = mechanismVideoDefaultDuration(project, created.mechanismId, runtime.sample(0));
    assert.ok(Math.abs(duration - 6) < 1e-9);
    const plan = planAssemblyVideo(
      { ...project, steps: [] },
      {
        poseMode: 'mechanism',
        mechanismId: created.mechanismId,
        mechanismDurationSec: duration,
        startTime: 8,
        fps: 24,
      },
    );
    assert.equal(plan.endTime, 14);
    assert.equal(plan.frameCount, 144);
    assert.equal(plan.poseMode, 'mechanism');
    assert.equal(
      planAssemblyVideo(
        { ...project, steps: [] },
        { poseMode: 'mechanism', mechanismId: created.mechanismId, endTime: 1 },
      ).frameCount,
      30,
    );
  } finally {
    runtime.dispose();
  }
  assert.equal(JSON.stringify(project), before);
  const ajv = new Ajv({ strict: false });
  for (const toolName of ['kap_export_image', 'kap_preview_image', 'kap_export_video']) {
    const validate = ajv.compile(IO_TOOLS.find((t) => t.name === toolName)!.inputSchema);
    assert.ok(
      validate({
        projectId: project.id,
        poseMode: 'mechanism',
        mechanismId: created.mechanismId,
        ...(toolName === 'kap_export_video' ? { startTime: 0, endTime: 1 } : { timeSec: 0.5 }),
      }),
    );
  }
});

test('固定相机包络覆盖实际厚度/倾斜轴/复合轮及完整连杆滑块运动，未知移动刚体不作已完成取景', async () => {
  const engine = new EditorEngine();
  const created = await createGearMechanismDemo(engine);
  await engine.execute('kap_mechanism_transform', {
    projectId: created.projectId,
    mechanismId: created.mechanismId,
    translation: [80, -40, 55],
    rotation: [47, 17, -29],
    pivot: [3, 7, 11],
  });
  const project = engine.getProject(created.projectId);
  const before = JSON.stringify(project);
  const runtime = await prepareIsolatedMechanismRuntime(project, created.mechanismId);
  try {
    const envelope = mechanismMotionEnvelope(project, created.mechanismId, runtime);
    const low = envelope.bounds.min;
    const high = envelope.bounds.max;
    assert.equal(envelope.method, 'analytic-conservative-whole-mechanism');
    assert.equal(envelope.partIds.length, 107);
    // Independent real-material trajectory probes test implementation of the
    // analytic bounds; certification itself uses full-turn support functions,
    // guide endpoints and the rigid rod's pin radius, not these sample frames.
    for (const direction of [1, -1]) {
      for (let frame = 0; frame <= 90; frame++) {
        const sample = runtime.sampleAtInputAngle(
          (direction * 12 * Math.PI * frame) / 90,
          direction * 2 * Math.PI,
        );
        for (const part of project.parts) {
          const pose = sample.poses.get(part.id)!;
          assert.ok(pose);
          const q = new THREE.Quaternion(...pose.quaternion);
          const position = new THREE.Vector3(...pose.position);
          for (const [x, y] of part.outline) {
            for (const z of [-part.thickness / 2, part.thickness / 2]) {
              const point = new THREE.Vector3(x, y, z).applyQuaternion(q).add(position).toArray();
              assert.ok(
                point.every((v, axis) => v >= low[axis] - 1e-8 && v <= high[axis] + 1e-8),
                `${part.code} escaped envelope at ${direction}/${frame}`,
              );
            }
          }
        }
      }
    }
    const unknown = structuredClone(project);
    const extra = { ...structuredClone(project.parts[0]), id: 'unknown-media-part', code: 'UNKNOWN' };
    unknown.parts.push(extra);
    unknown.mechanics!.bodies.push({
      id: 'unknown-media-body',
      name: '没有运动解的实体',
      partIds: [extra.id],
      referencePartId: extra.id,
      role: 'link',
      fixedSourceJointIds: [],
    });
    unknown.mechanics!.mechanisms[0].bodyIds.push('unknown-media-body');
    assert.throws(() => mechanismMotionEnvelope(unknown, created.mechanismId), {
      code: 'MECHANISM_MEDIA_ENVELOPE_INCOMPLETE',
    });
  } finally {
    runtime.dispose();
  }
  assert.equal(JSON.stringify(project), before);
});
