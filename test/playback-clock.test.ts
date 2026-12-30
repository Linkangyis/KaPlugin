import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlaybackClock, type PlaybackClockSample } from '../src/editor/playback-clock';

const settle = async () => {
  for (let index = 0; index < 8; index++) {
    await Promise.resolve();
  }
};

function fixture(
  commit?: (sample: PlaybackClockSample & { playing: boolean }, current: () => boolean) => Promise<unknown>,
) {
  let callback: FrameRequestCallback | undefined;
  let requestId = 0;
  const value = { key: 'project:1:0', time: 0, duration: 10, playing: true, visible: true };
  const samples: Array<PlaybackClockSample & { playing: boolean }> = [];
  const clock = createPlaybackClock({
    read: () => (value.playing && value.visible ? value : null),
    commit: async (sample, current) => {
      samples.push(sample);
      if (commit) {
        return commit(sample, current);
      }
      if (current()) {
        Object.assign(value, { time: sample.time, playing: sample.playing });
      }
    },
    requestFrame: (fn) => {
      callback = fn;
      return ++requestId;
    },
    cancelFrame: () => {
      callback = undefined;
    },
  });
  return {
    value,
    samples,
    clock,
    get pendingFrame() {
      return !!callback;
    },
    async frame(at: number) {
      const run = callback;
      callback = undefined;
      run?.(at);
      await settle();
    },
  };
}

test('playback uses every display frame and real elapsed time instead of a 70 ms timer', async () => {
  const f = fixture();
  await f.frame(1000);
  for (let index = 1; index <= 60; index++) {
    await f.frame(1000 + (index * 1000) / 60);
  }
  assert.equal(f.samples.length, 60);
  assert.equal(f.value.time, 1);
  assert.ok(f.samples.every((sample, index) => Math.abs(sample.time - (index + 1) / 60) < 1e-9));
  f.clock.dispose();
});

test('slow commands never build a frame backlog and the next frame catches up to elapsed time', async () => {
  let release: (() => void) | undefined;
  const f = fixture(async (sample, current) => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    if (current()) {
      Object.assign(f.value, { time: sample.time, playing: sample.playing });
    }
  });
  await f.frame(0);
  await f.frame(16);
  for (let time = 32; time <= 160; time += 16) {
    await f.frame(time);
  }
  assert.equal(f.samples.length, 1, 'only one domain command can be in flight');
  release!();
  await settle();
  await f.frame(176);
  assert.equal(f.samples.length, 2);
  assert.equal(f.samples[1].time, 0.176, 'elapsed time is not discarded while the command is pending');
  release!();
  await settle();
  f.clock.dispose();
});

test('hidden pages invalidate queued frames and resume from the last acknowledged time', async () => {
  let release: (() => void) | undefined;
  const f = fixture(async (sample, current) => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    if (current()) {
      Object.assign(f.value, { time: sample.time, playing: sample.playing });
    }
  });
  await f.frame(0);
  await f.frame(16);
  f.value.visible = false;
  f.clock.reset();
  release!();
  await settle();
  assert.equal(f.value.time, 0, 'a queued frame must not update the hidden scene');
  f.value.visible = true;
  f.clock.reset();
  await f.frame(100000);
  await f.frame(100016);
  assert.equal(f.samples.at(-1)?.time, 0.016, 'background wall time must not skip the assembly');
  release!();
  await settle();
  f.clock.dispose();
});

test('pause, seek, project changes, and duration changes establish a new playback origin', async () => {
  const f = fixture();
  await f.frame(0);
  await f.frame(100);
  f.value.playing = false;
  await f.frame(1000);
  f.value.playing = true;
  f.clock.sync();
  await f.frame(2000);
  await f.frame(2100);
  assert.equal(f.value.time, 0.2);
  Object.assign(f.value, { key: 'project:1:1', time: 4 });
  await f.frame(2200);
  await f.frame(2300);
  assert.equal(f.value.time, 4.1);
  Object.assign(f.value, { key: 'other:0:2', time: 0, duration: 2 });
  await f.frame(2400);
  await f.frame(2500);
  assert.equal(f.value.time, 0.1);
  f.value.duration = 1;
  await f.frame(4000);
  await f.frame(4100);
  assert.equal(f.value.time, 0.2);
  f.clock.dispose();
});

test('paused and blocked playback schedules no frames and wakes only on a state change', async () => {
  const f = fixture();
  f.value.playing = false;
  f.clock.sync();
  assert.equal(f.pendingFrame, false);
  for (let i = 0; i < 120; i++) {
    await f.frame(i * 16);
  }
  assert.equal(f.pendingFrame, false);
  assert.equal(f.samples.length, 0);
  f.value.playing = true;
  f.clock.sync();
  assert.equal(f.pendingFrame, true);
  await f.frame(2000);
  await f.frame(2100);
  assert.equal(f.value.time, 0.1);
  f.value.visible = false;
  f.clock.reset();
  assert.equal(f.pendingFrame, false);
  f.value.visible = true;
  f.clock.reset();
  await f.frame(100000);
  await f.frame(100100);
  assert.equal(f.value.time, 0.2);
  f.clock.dispose();
  assert.equal(f.pendingFrame, false);
});

test('playback commits the exact endpoint once and stops; disposal suppresses later work', async () => {
  const f = fixture();
  f.value.duration = 0.035;
  await f.frame(0);
  await f.frame(16);
  await f.frame(32);
  await f.frame(48);
  await f.frame(64);
  assert.equal(f.value.time, 0.035);
  assert.equal(f.value.playing, false);
  assert.equal(f.samples.filter((sample) => !sample.playing).length, 1);
  f.clock.dispose();
  f.value.playing = true;
  await f.frame(1000);
  assert.equal(f.samples.length, 3);
});
