import assert from 'node:assert/strict';
import test from 'node:test';
import { planAssemblyVideo, videoFrameTiming } from '../src/io/video-plan';
import type { Project } from '../src/core/types';

const project: Pick<Project, 'steps'> = {
  steps: [
    {
      id: 'first',
      name: 'first',
      partIds: [],
      direction: [0, 1, 0],
      distance: 10,
      duration: 2,
      notes: '',
      cameraId: null,
    },
    {
      id: 'second',
      name: 'second',
      partIds: [],
      direction: [1, 0, 0],
      distance: 10,
      duration: 3,
      notes: '',
      cameraId: null,
    },
  ],
};

test('video plan quantizes a selected range once and produces contiguous microsecond frame timestamps', () => {
  const defaults = planAssemblyVideo(project);
  assert.deepEqual(defaults, {
    width: 1280,
    height: 720,
    fps: 30,
    bitrateMbps: 12,
    startTime: 0,
    endTime: 5,
    frameCount: 150,
    duration: 5,
  });
  for (const fps of [1, 24, 30, 59, 60]) {
    const plan = planAssemblyVideo(project, { fps, startTime: 0.123, endTime: 4.987 });
    const frames = Array.from({ length: plan.frameCount }, (_, i) => videoFrameTiming(plan, i));
    assert.equal(frames[0].timestamp, 0);
    assert.equal(frames[0].time, 0.123);
    frames.forEach((frame, i) => {
      assert.equal(frame.time, 0.123 + i / fps);
      assert.ok(frame.duration > 0 && Number.isInteger(frame.duration));
      if (i) {
        assert.equal(frames[i - 1].timestamp + frames[i - 1].duration, frame.timestamp);
      }
    });
    const last = frames.at(-1)!;
    assert.equal(last.timestamp + last.duration, Math.round(plan.duration * 1e6));
    assert.ok(last.time < plan.endTime);
    assert.ok(
      plan.duration >= plan.endTime - plan.startTime &&
        plan.duration - (plan.endTime - plan.startTime) < 1 / fps,
    );
    assert.throws(() => videoFrameTiming(plan, -1), RangeError);
    assert.throws(() => videoFrameTiming(plan, plan.frameCount), RangeError);
  }
});

test('video plan rejects unsupported dimensions, timing, bitrate and oversized files before rendering', () => {
  assert.throws(() => planAssemblyVideo({ steps: [] }), { code: 'VIDEO_NO_STEPS' });
  for (const options of [
    { width: 257 },
    { height: 255 },
    { width: 3842 },
    { height: 2162 },
    { width: NaN },
    { fps: 0 },
    { fps: 61 },
    { fps: 29.97 },
    { bitrateMbps: 0 },
    { bitrateMbps: 51 },
    { startTime: -1 },
    { startTime: 2, endTime: 2 },
    { endTime: 6 },
    { endTime: Infinity },
  ]) {
    assert.throws(() => planAssemblyVideo(project, options), { code: 'INVALID_ARGUMENT' });
  }
  const longProject = { steps: [{ ...project.steps[0], duration: 7200 }] };
  assert.throws(() => planAssemblyVideo(longProject, { bitrateMbps: 50 }), { code: 'VIDEO_TOO_LARGE' });
});
