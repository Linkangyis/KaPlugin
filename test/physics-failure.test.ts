import test from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import { createProject } from '../src/core/defaults';
import { rectangle } from '../src/core/geometry';
import { getDiagnosticEvents } from '../src/diagnostics/client-log';
import { checkPhysics, clearPhysicsCache } from '../src/physics/check';
import { simulateGravity } from '../src/physics/simulate';
import { makePhysicsInput, physicsError, type PhysicsFailureContext } from '../src/physics/types';

function restingSheet(name: string) {
  const project = createProject(name);
  project.parts = [
    {
      id: 'stable-sheet',
      code: 'P01',
      name: '稳定平板',
      outline: rectangle(-30, -20, 60, 40),
      holes: [],
      thickness: 2,
      position: [0, 1, 0],
      rotation: [-90, 0, 0],
      moduleId: null,
      materialId: project.materials[0].id,
      visible: true,
      locked: false,
      notes: '',
    },
  ];
  return project;
}

// Node's test runner isolates files; these tests are sequential inside this file.
// Each patch frees the real world first and restores prototypes in finally.
test(
  'the primary physics trap survives a second cleanup error, is logged, and cannot poison the next check',
  { concurrency: false },
  async () => {
    clearPhysicsCache();
    const project = restingSheet('保留首个物理错误');
    const input = makePhysicsInput(project, { durationSec: 0.5 });
    const primary = Object.assign(new Error('unreachable: injected simulation trap'), {
      code: 'PHYSICS_TEST_TRAP',
    }) as Error & { code: string; physicsContext?: PhysicsFailureContext; cleanupMessage?: string };
    const originalStack = primary.stack;
    const cleanupMessage = 'attempted to take ownership of Rust value while it was borrowed';
    const originalStep = RAPIER.World.prototype.step;
    const originalFree = RAPIER.World.prototype.free;
    let remainingFailures = 1;
    let freed = 0;
    RAPIER.World.prototype.step = function (...args) {
      if (remainingFailures-- > 0) {
        throw primary;
      }
      return originalStep.apply(this, args);
    };
    RAPIER.World.prototype.free = function () {
      originalFree.call(this);
      freed++;
      throw new Error(cleanupMessage);
    };
    try {
      await assert.rejects(simulateGravity(input), (error) => {
        assert.equal(error, primary, 'cleanup must not replace the original exception');
        assert.equal(primary.stack, originalStack);
        assert.equal(primary.cleanupMessage, cleanupMessage);
        assert.equal(primary.physicsContext?.phase, 'simulating');
        assert.equal(primary.physicsContext?.step, 1);
        assert.equal(primary.physicsContext?.colliderCount, 1);
        return true;
      });
      const report = physicsError(input, primary);
      assert.equal(report.status, 'error');
      assert.equal(report.passed, false);
      assert.deepEqual(report.parts, []);
      assert.equal(report.error?.code, 'PHYSICS_TEST_TRAP');
      assert.equal(report.error?.message, primary.message);
      assert.equal(report.error?.stack, originalStack);
      assert.equal(report.error?.cleanupMessage, cleanupMessage);
      assert.equal(report.error?.context?.step, 1);
      assert.match(report.diagnostics[0].message, /重力计算第 1 步.*unreachable/);
      remainingFailures = 1;
      const checked = await checkPhysics(project, { settings: { durationSec: 0.5 } });
      assert.equal(checked.status, 'error');
      assert.equal(checked.passed, false);
      assert.equal(checked.cache?.hit, false);
      assert.equal(checked.error?.code, 'PHYSICS_TEST_TRAP');
      assert.equal(checked.error?.cleanupMessage, cleanupMessage);
      assert.equal(checked.error?.context?.step, 1);
      assert.equal(freed, 2);
      const events = getDiagnosticEvents().filter((event) => event.context?.projectId === project.id);
      assert.ok(
        events.some(
          (event) =>
            event.event === 'check-incomplete' &&
            event.context?.errorCode === 'PHYSICS_TEST_TRAP' &&
            event.context?.phase === 'simulating' &&
            event.context?.success === false &&
            event.message?.includes('unreachable'),
        ),
      );
      assert.ok(
        events.some(
          (event) =>
            event.event === 'cleanup-failed' && event.level === 'warn' && event.message === cleanupMessage,
        ),
      );
    } finally {
      RAPIER.World.prototype.step = originalStep;
      RAPIER.World.prototype.free = originalFree;
    }
    try {
      const retry = await checkPhysics(project, { settings: { durationSec: 0.5 } });
      assert.equal(retry.status, 'passed');
      assert.equal(retry.passed, true);
      assert.equal(retry.cache?.hit, false, 'error result must not be cached');
      assert.equal(retry.parts.length, 1);
      assert.equal(retry.steps, 60);
      assert.equal((await checkPhysics(project, { settings: { durationSec: 0.5 } })).cache?.hit, true);
    } finally {
      clearPhysicsCache();
    }
  },
);

test(
  'cleanup failure alone cannot turn a completed calculation into a successful production check',
  { concurrency: false },
  async () => {
    clearPhysicsCache();
    const project = restingSheet('释放失败不能放行');
    const input = makePhysicsInput(project, { durationSec: 0.5 });
    const cleanup = Object.assign(new Error('injected cleanup failure'), { code: 'PHYSICS_TEST_CLEANUP' });
    const originalFree = RAPIER.World.prototype.free;
    let freed = 0;
    RAPIER.World.prototype.free = function () {
      originalFree.call(this);
      freed++;
      throw cleanup;
    };
    try {
      await assert.rejects(simulateGravity(input), (error) => {
        assert.equal(error, cleanup);
        return true;
      });
      const report = await checkPhysics(project, { settings: { durationSec: 0.5 } });
      assert.equal(report.status, 'error');
      assert.equal(report.passed, false);
      assert.equal(report.error?.code, 'PHYSICS_TEST_CLEANUP');
      assert.deepEqual(report.parts, []);
      assert.equal(report.cache?.hit, false);
      assert.equal(freed, 2);
    } finally {
      RAPIER.World.prototype.free = originalFree;
    }
    try {
      const retry = await checkPhysics(project, { settings: { durationSec: 0.5 } });
      assert.equal(retry.status, 'passed');
      assert.equal(retry.passed, true);
      assert.equal(retry.cache?.hit, false);
    } finally {
      clearPhysicsCache();
    }
  },
);
