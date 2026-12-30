import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorEngine } from '../src/core/engine';
import {
  prepareIsolatedUnifiedMechanismRuntime,
  invalidateUnifiedMechanismRuntimeCache,
} from '../src/mechanics/unified-runtime';
import { createMechanismPlayback } from '../src/editor/mechanism-playback';
import { executeMechanismPlayback } from '../src/mechanics/playback-tools';
import {
  inspectUnifiedMechanism,
  hasCompleteMechanismMaterialCertificate,
} from '../src/mechanics/unified-inspection';
import { mechanismConstructionHTML } from '../src/editor/mechanics-report';
import {
  mechanismMotionEnvelope,
  mechanismVideoDefaultDuration,
  mechanismVideoDefaultRange,
} from '../src/io/mechanism-media';
import { planAssemblyVideo } from '../src/io/video-plan';
import { planImage } from '../src/io/image-plan';
import { internalProject, rackProject } from './fixtures/g2-projects';
import { camProject } from './fixtures/cam-project';

test.afterEach(() => invalidateUnifiedMechanismRuntimeCache());
test('existing MCP sample and media use the actual G2 source, all boards, same-direction internal ratio and independent snapshot', async () => {
  const project = await internalProject();
  const engine = new EditorEngine();
  await engine.execute('kap_project_import_data', { project });
  const before = JSON.stringify(engine.getProject(project.id));
  const read = await engine.execute('kap_mechanism_sample', {
    projectId: project.id,
    mechanismId: 'actual-inner',
    timeSec: 0.5,
    partIds: ['RING-PART'],
  });
  assert.equal(read.fullPoseRepeatInputTurns, '4');
  assert.equal(read.members.length, 2);
  assert.equal(read.poses.length, 1);
  assert.ok(Math.abs(read.gears[0].rpm - 60) < 1e-10);
  const runtime = await prepareIsolatedUnifiedMechanismRuntime(project, 'actual-inner');
  try {
    assert.equal(runtime.sample(0.5).sliderCranks.length, 0);
    assert.equal(mechanismVideoDefaultDuration(project, 'actual-inner', runtime.sample(0)), 4);
    const envelope = mechanismMotionEnvelope(project, 'actual-inner', runtime);
    assert.equal(envelope.partIds.length, project.parts.length);
    invalidateUnifiedMechanismRuntimeCache(project.id);
    assert.equal(runtime.disposed, false);
    assert.equal(runtime.sample(0.5).poses.size, project.parts.length);
  } finally {
    runtime.dispose();
  }
  assert.equal(JSON.stringify(engine.getProject(project.id)), before);
});
test('actual finite rack stops at both real travel limits; MCP state retains finite range and rejected seek changes nothing', async () => {
  const project = await rackProject();
  const engine = new EditorEngine();
  await engine.execute('kap_project_import_data', { project });
  const before = JSON.stringify(engine.getProject(project.id));
  const frames = new Map<number, FrameRequestCallback>();
  let next = 0;
  const controller = createMechanismPlayback({
    getProject: () => engine.getGeometryProject(project.id),
    blocked: () => false,
    present: () => {},
    requestFrame: (f) => {
      frames.set(++next, f);
      return next;
    },
    cancelFrame: (i) => {
      frames.delete(i);
    },
  });
  const tick = (time: number) => {
    const entry = [...frames][0];
    assert.ok(entry);
    frames.delete(entry[0]);
    entry[1](time);
  };
  try {
    await executeMechanismPlayback(engine, () => controller, 'kap_mechanism_playback_start', {
      projectId: project.id,
      mechanismId: 'actual-rack',
    });
    const start = controller.state;
    assert.equal(start.cyclic, false);
    assert.deepEqual(start.inputWorkingRangeRad, [-0.5, 0.5]);
    assert.equal(start.sample!.fullPoseRepeatInputTurns, null);
    tick(0);
    tick(1000);
    assert.equal(controller.state.status, 'paused');
    assert.equal(controller.state.inputAngleDeltaRad, 0.5);
    assert.equal(frames.size, 0);
    assert.equal(controller.state.sample!.shafts[0].rpm, 0);
    const stopped = controller.state;
    assert.throws(() => controller.seek(0.1), /实际有限工作范围/);
    assert.deepEqual(controller.state, stopped);
    controller.reverse();
    await controller.start('actual-rack');
    tick(2000);
    tick(3000);
    assert.equal(controller.state.inputAngleDeltaRad, -0.5);
    assert.equal(controller.state.status, 'paused');
    assert.equal(frames.size, 0);
    const state = await executeMechanismPlayback(engine, () => controller, 'kap_mechanism_playback_status', {
      projectId: project.id,
    });
    assert.equal(state.cyclic, false);
    assert.equal(state.rack!.positionMm, -10);
    assert.deepEqual(state.timeRangeSec, [-0.5 / (2 * Math.PI), 0.5 / (2 * Math.PI)]);
    const runtime = await prepareIsolatedUnifiedMechanismRuntime(project, 'actual-rack');
    try {
      assert.equal(
        mechanismVideoDefaultDuration(project, 'actual-rack', runtime.sample(0)),
        0.5 / (2 * Math.PI),
      );
      const range = mechanismVideoDefaultRange(project, 'actual-rack', runtime.sample(0));
      assert.deepEqual(range, [-0.5 / (2 * Math.PI), 0.5 / (2 * Math.PI)]);
      const plan = planAssemblyVideo(project, {
        poseMode: 'mechanism',
        mechanismId: 'actual-rack',
        mechanismDefaultTimeRangeSec: range,
      });
      assert.equal(plan.startTime, range[0]);
      assert.equal(plan.endTime, range[1]);
      const image = planImage(
        project,
        { pose: 'current' },
        {
          activeProjectId: project.id,
          poseMode: 'mechanism',
          currentMechanism: {
            mechanismId: 'actual-rack',
            timeSec: controller.state.timeSec,
            inputAngleDeltaRad: -0.5,
          },
        },
      );
      assert.equal(image.mechanism!.timeSec, range[0]);
    } finally {
      runtime.dispose();
    }
  } finally {
    controller.dispose();
  }
  assert.equal(JSON.stringify(engine.getProject(project.id)), before);
});
test('shared check reports certify real finite world and original board sources without inventing a cycle', async () => {
  const project = await rackProject();
  const before = JSON.stringify(project);
  const report = await inspectUnifiedMechanism(project, 'actual-rack');
  assert.equal(report.status, 'passed');
  assert.equal(report.g2!.completeWorkingRangeCertified, true);
  assert.equal(report.g2!.completeCycleCertified, false);
  assert.equal(hasCompleteMechanismMaterialCertificate(report), true);
  assert.deepEqual(report.mechanismMembers!.rackIds, ['RACK-PROFILE']);
  assert.ok(report.evidence.length >= project.parts.length);
  assert.equal(report.g2CertificateVersion, 1);
  assert.match(report.sourceDigest!, /^[a-f0-9]{64}$/);
  const html = mechanismConstructionHTML(report);
  assert.ok(html.includes('构造与有限行程'));
  assert.ok(html.includes('实际工作范围'));
  assert.ok(html.includes('不代表受载物理'));
  const incomplete = { ...report, g2: { ...report.g2!, completeWorkingRangeCertified: false } };
  assert.equal(hasCompleteMechanismMaterialCertificate(incomplete), false);
  const cancelled = await inspectUnifiedMechanism(project, 'actual-rack', 'full-cycle', {
    cancelled: () => true,
  });
  assert.equal(cancelled.status, 'incomplete');
  assert.equal(hasCompleteMechanismMaterialCertificate(cancelled), false);
  assert.equal(JSON.stringify(project), before);
});
test('actual cam exposes a drive cycle while the roller keeps accumulated spin across UI/MCP/media and complete checking', async () => {
  const project = await camProject();
  const engine = new EditorEngine();
  await engine.execute('kap_project_import_data', { project });
  const before = JSON.stringify(engine.getProject(project.id));
  const controller = createMechanismPlayback({
    getProject: () => engine.getGeometryProject(project.id),
    blocked: () => true,
    present: () => {},
    requestFrame: () => 1,
    cancelFrame: () => {},
  });
  try {
    await controller.start('actual-cam');
    assert.equal(controller.state.cycleKind, 'drive');
    assert.equal(controller.state.periodSec, 1);
    assert.equal(controller.state.sample!.fullPoseRepeatInputTurns, null);
    controller.seekAngle(2 * Math.PI);
    const sample = await engine.execute('kap_mechanism_sample', {
      projectId: project.id,
      mechanismId: 'actual-cam',
      inputAngleDeltaRad: 2 * Math.PI,
    });
    const status = await executeMechanismPlayback(engine, () => controller, 'kap_mechanism_playback_status', {
      projectId: project.id,
      partIds: ['CAM-FREE-WHEEL'],
    });
    assert.equal(status.cycleKind, 'drive');
    assert.equal(status.fullPoseRepeatInputTurns, null);
    assert.equal(status.driveCycleInputTurns, '1');
    assert.equal(sample.camFollower.liftMm, 0);
    assert.ok(Math.abs(status.partPoses[0].quaternion[2]) > 0.01);
    assert.deepEqual(mechanismVideoDefaultRange(project, 'actual-cam', controller.state.sample!), [0, 1]);
    const report = await inspectUnifiedMechanism(project, 'actual-cam');
    assert.equal(report.status, 'passed');
    assert.equal(hasCompleteMechanismMaterialCertificate(report), true);
    assert.equal(report.g2!.completeCycleCertified, false);
    assert.equal(report.g2!.completeDriveCycleCertified, true);
    assert.ok(mechanismConstructionHTML(report).includes('滚轮保留累计自转'));
  } finally {
    controller.dispose();
  }
  assert.equal(JSON.stringify(engine.getProject(project.id)), before);
});
