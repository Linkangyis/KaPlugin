import test from 'node:test';
import assert from 'node:assert/strict';
import { createMechanismPlayback } from '../src/editor/mechanism-playback';
import type { Project } from '../src/core/types';
import type { MechanismRuntimeSample, PreparedMechanismRuntime } from '../src/mechanics/runtime';
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-10, `${a} != ${b}`);

function fixture(omega = 2 * Math.PI) {
  let project = {
    id: 'project',
    revision: 1,
    mechanics: {
      mechanisms: [{ id: 'mechanism', driveIds: ['drive'] }],
      drives: [{ id: 'drive', shaftId: 'shaft' }],
    },
  } as unknown as Project;
  let blocked = false;
  let requests = 0;
  let cancels = 0;
  let preparations = 0;
  let disposals = 0;
  let handle = 0;
  const frames = new Map<number, FrameRequestCallback>();
  const presented: (number | null)[] = [];
  const errors: unknown[] = [];
  const sample = (timeSec: number): MechanismRuntimeSample => ({
    model: 'ideal-kinematics',
    projectId: 'project',
    sourceRevision: 1,
    mechanismId: 'mechanism',
    timeSec,
    inputAngleDeltaRad: omega * timeSec,
    poses: new Map(),
    shafts: [
      {
        id: 'shaft',
        angleRad: omega * timeSec,
        angularVelocityRadPerSec: omega,
        rpm: (omega * 60) / (2 * Math.PI),
      },
    ],
    gears: [],
    sliderCranks: [],
    fullPoseRepeatInputTurns: '6',
    assumptions: 'test',
  });
  const runtime: PreparedMechanismRuntime = {
    projectId: 'project',
    sourceRevision: 1,
    mechanismId: 'mechanism',
    disposed: false,
    sample,
    sampleAtInputAngle: (angle, velocity = omega, time = 0) => ({
      ...sample(time),
      inputAngleDeltaRad: angle,
      shafts: [
        {
          id: 'shaft',
          angleRad: angle,
          angularVelocityRadPerSec: velocity,
          rpm: (velocity * 60) / (2 * Math.PI),
        },
      ],
    }),
    reset: () => sample(0),
    describeMotion: () => [],
    describePivots: () => [],
    certifyAngularLimits: (a, b) => ({ status: 'passed', inputRangeRad: [a, b], constraints: [] }),
    dispose() {
      disposals++;
      (this as any).disposed = true;
    },
  };
  const controller = createMechanismPlayback({
    getProject: () => project,
    blocked: () => blocked,
    present: (s) => presented.push(s?.timeSec ?? null),
    onError: (e) => errors.push(e),
    prepare: async () => {
      preparations++;
      return runtime;
    },
    requestFrame: (callback) => {
      requests++;
      frames.set(++handle, callback);
      return handle;
    },
    cancelFrame: (id) => {
      cancels++;
      frames.delete(id);
    },
  });
  const tick = (timestamp: number) => {
    const entry = [...frames][0];
    assert.ok(entry, 'expected scheduled frame');
    frames.delete(entry[0]);
    entry[1](timestamp);
  };
  return {
    controller,
    tick,
    frames,
    presented,
    errors,
    project,
    runtime,
    setBlocked(value: boolean) {
      blocked = value;
    },
    edit() {
      project = { ...project, revision: project.revision + 1 };
    },
    get counters() {
      return { requests, cancels, preparations, disposals };
    },
  };
}
test('机构播放循环只改变瞬态姿态，暂停和阻塞无帧轮询并不把后台时间算入运动', async () => {
  const f = fixture();
  const source = JSON.stringify(f.project);
  assert.equal(f.frames.size, 0);
  await f.controller.start('mechanism');
  assert.equal(f.controller.state.periodSec, 6);
  assert.equal(f.counters.preparations, 1);
  f.tick(100);
  f.tick(1100);
  assert.equal(f.controller.state.timeSec, 1);
  f.setBlocked(true);
  f.controller.suspendClock();
  assert.equal(f.frames.size, 0);
  f.setBlocked(false);
  f.controller.sync();
  f.tick(20000);
  assert.equal(f.controller.state.timeSec, 1);
  f.tick(21000);
  assert.equal(f.controller.state.timeSec, 2);
  f.controller.pause();
  assert.equal(f.frames.size, 0);
  assert.equal(f.controller.state.status, 'paused');
  await f.controller.start('mechanism');
  assert.equal(f.counters.preparations, 1);
  f.tick(22000);
  f.tick(23000);
  assert.equal(f.controller.state.timeSec, 3);
  f.controller.seek(6);
  assert.equal(f.controller.state.timeSec, 6);
  assert.equal(f.frames.size, 0);
  assert.equal(JSON.stringify(f.project), source);
  assert.equal(f.errors.length, 0);
  f.controller.reset();
  assert.equal(f.presented.at(-1), null);
  assert.equal(f.counters.disposals, 1);
  assert.equal(f.controller.state.status, 'idle');
  f.controller.dispose();
});
test('修改或切换工程会停止旧机构播放，延迟核验结果不得覆盖新工程', async () => {
  const f = fixture();
  await f.controller.start('mechanism');
  f.edit();
  f.controller.sync();
  assert.equal(f.controller.state.status, 'idle');
  assert.equal(f.frames.size, 0);
  assert.equal(f.counters.disposals, 1);
  let resolve!: (r: PreparedMechanismRuntime) => void;
  let project = f.project;
  let presentations = 0;
  const c = createMechanismPlayback({
    getProject: () => project,
    blocked: () => false,
    present: (s) => {
      if (s) {
        presentations++;
      }
    },
    prepare: () =>
      new Promise((r) => {
        resolve = r;
      }),
    requestFrame: () => 1,
    cancelFrame: () => {},
  });
  const pending = c.start('mechanism');
  await Promise.resolve();
  project = { ...project, id: 'other' };
  c.sync();
  resolve({ ...f.runtime, disposed: false });
  await pending;
  assert.equal(presentations, 0);
  assert.equal(c.state.status, 'idle');
  c.dispose();
  f.controller.dispose();
});

test('正反倍率只影响瞬态速度，整圈后角度不取模而显示时间保持循环相位', async () => {
  const f = fixture();
  const source = JSON.stringify(f.project);
  await f.controller.start('mechanism', { direction: -1, playbackRate: 2, expectedRevision: 1 });
  assert.equal(f.controller.state.direction, -1);
  assert.equal(f.controller.state.playbackRate, 2);
  near(f.controller.state.sample!.shafts[0].rpm, -120);
  f.tick(100);
  f.tick(1100);
  assert.equal(f.controller.state.inputAngleDeltaRad, -4 * Math.PI);
  assert.equal(f.controller.state.timeSec, 4);
  f.controller.reverse();
  near(f.controller.state.sample!.shafts[0].rpm, 120);
  assert.equal(f.controller.state.inputAngleDeltaRad, -4 * Math.PI);
  f.tick(1200);
  f.tick(8200);
  assert.equal(f.controller.state.inputAngleDeltaRad, 24 * Math.PI);
  assert.equal(f.controller.state.timeSec, 0);
  f.controller.pause();
  assert.equal(f.controller.state.sample!.shafts[0].rpm, 0);
  assert.equal(f.frames.size, 0);
  f.controller.reverse();
  assert.equal(f.controller.state.direction, -1);
  assert.equal(f.controller.state.sample!.shafts[0].rpm, 0);
  assert.equal(f.frames.size, 0);
  assert.equal(JSON.stringify(f.project), source);
  f.controller.dispose();
});

test('时间定位与逐步移动使用工程驱动速度，角度定位支持反向和多周期且暂停时速度为零', async () => {
  const f = fixture();
  await f.controller.start('mechanism', { direction: -1, playbackRate: 3 });
  f.controller.seek(6);
  assert.equal(f.controller.state.timeSec, 6);
  assert.equal(f.controller.state.inputAngleDeltaRad, 12 * Math.PI);
  assert.equal(f.controller.state.sample!.shafts[0].rpm, 0);
  f.controller.step(-0.5);
  assert.equal(f.controller.state.inputAngleDeltaRad, 11 * Math.PI);
  assert.equal(f.controller.state.timeSec, 5.5);
  f.controller.seekAngle(-Math.PI);
  assert.equal(f.controller.state.inputAngleDeltaRad, -Math.PI);
  assert.equal(f.controller.state.timeSec, 5.5);
  f.controller.stepAngle(3 * Math.PI);
  assert.equal(f.controller.state.inputAngleDeltaRad, 2 * Math.PI);
  assert.equal(f.controller.state.timeSec, 1);
  assert.equal(f.controller.state.direction, -1);
  assert.equal(f.controller.state.playbackRate, 3);
  assert.equal(f.controller.state.status, 'paused');
  assert.equal(f.frames.size, 0);
  await f.controller.start('mechanism');
  near(f.controller.state.sample!.shafts[0].rpm, -180);
  assert.equal(f.counters.preparations, 1);
  f.controller.dispose();
});

test('负工程驱动与预览反向保持各自符号，禁止参数失败改动当前时钟或姿态', async () => {
  const f = fixture(-2 * Math.PI);
  await f.controller.start('mechanism');
  f.tick(0);
  f.tick(1000);
  assert.equal(f.controller.state.inputAngleDeltaRad, -2 * Math.PI);
  assert.equal(f.controller.state.timeSec, 1);
  near(f.controller.state.sample!.shafts[0].rpm, -60);
  f.controller.reverse();
  near(f.controller.state.sample!.shafts[0].rpm, 60);
  f.tick(1100);
  f.tick(2100);
  assert.equal(f.controller.state.inputAngleDeltaRad, 0);
  const before = f.controller.state;
  const frames = f.frames.size;
  await assert.rejects(() => f.controller.start('mechanism', { expectedRevision: 0 }), {
    code: 'REVISION_CONFLICT',
  });
  await assert.rejects(() => f.controller.start('mechanism', { playbackRate: NaN }), {
    code: 'INVALID_ARGUMENT',
  });
  assert.throws(() => f.controller.seek(-1), { code: 'INVALID_ARGUMENT' });
  assert.throws(() => f.controller.stepAngle(Infinity), { code: 'INVALID_ARGUMENT' });
  assert.deepEqual(f.controller.state, before);
  assert.equal(f.frames.size, frames);
  f.controller.dispose();
});

test('被限位拒绝的seek、step和播放采样保持最后成功的时间与位置', async () => {
  const f = fixture();
  const original = f.runtime.sampleAtInputAngle;
  f.runtime.sampleAtInputAngle = (angle, ...args) => {
    if (angle > Math.PI) {
      throw new Error('limited');
    }
    return original(angle, ...args);
  };
  await f.controller.start('mechanism');
  f.controller.pause();
  const before = f.controller.state;
  assert.throws(() => f.controller.seek(1), /limited/);
  assert.throws(() => f.controller.step(1), /limited/);
  assert.throws(() => f.controller.seekAngle(2 * Math.PI), /limited/);
  assert.deepEqual(f.controller.state, before);
  await f.controller.start('mechanism');
  f.tick(100);
  f.tick(1100);
  assert.equal(f.controller.state.status, 'paused');
  assert.equal(f.controller.state.timeSec, 0);
  assert.equal(f.controller.state.inputAngleDeltaRad, 0);
  assert.equal(f.controller.state.sample!.shafts[0].rpm, 0);
  assert.equal(f.frames.size, 0);
  assert.equal(f.errors.length, 1);
  f.controller.dispose();
});

test('取消准备释放晚到实例与缓存，非法周期也清理已准备的运行态', async () => {
  const f = fixture();
  const invalidated: string[] = [];
  const presented: (number | null)[] = [];
  let resolve!: (r: PreparedMechanismRuntime) => void;
  const pendingController = createMechanismPlayback({
    getProject: () => f.project,
    blocked: () => false,
    present: (s) => presented.push(s?.timeSec ?? null),
    prepare: () => new Promise((r) => (resolve = r)),
    invalidateCache: (id) => invalidated.push(id!),
    requestFrame: () => 1,
    cancelFrame: () => {},
  });
  const pending = pendingController.start('mechanism');
  await Promise.resolve();
  pendingController.pause();
  resolve(f.runtime);
  await pending;
  assert.equal(pendingController.state.status, 'idle');
  assert.equal(f.runtime.disposed, true);
  assert.deepEqual(invalidated, ['project']);
  assert.equal(presented.filter((v) => v !== null).length, 0);
  pendingController.dispose();
  const zero = fixture(0);
  const failedIds: string[] = [];
  const zeroController = createMechanismPlayback({
    getProject: () => zero.project,
    blocked: () => false,
    present: () => {},
    prepare: async () => zero.runtime,
    invalidateCache: (id) => failedIds.push(id!),
    requestFrame: () => 1,
    cancelFrame: () => {},
  });
  await assert.rejects(() => zeroController.start('mechanism'), { code: 'MECHANISM_PREVIEW_PERIOD' });
  assert.equal(zero.runtime.disposed, true);
  assert.deepEqual(failedIds, ['project']);
  assert.equal(zeroController.state.status, 'idle');
  zeroController.dispose();
});
