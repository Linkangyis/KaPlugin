import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mechanismPhysicsExecutionError,
  recordMechanismPhysicsExecutionError,
} from '../src/mechanics/physics-execution-error';
import { getDiagnosticEvents } from '../src/diagnostics/client-log';

test('mechanism exceptions retain stack and accepted progress through Worker serialization and diagnostic logs', () => {
  const cause = new TypeError('t.reduce is not a function');
  cause.stack =
    'TypeError: t.reduce is not a function\n    at dot (http://127.0.0.1/assets/physics.js?token=hidden:50:12)';
  const error = structuredClone(
    mechanismPhysicsExecutionError(cause, {
      phase: 'simulation',
      direction: 'forward',
      simulatedSeconds: 0.421,
      steps: 842,
    }),
  );
  assert.equal(error.code, 'MECHANISM_PHYSICS_RUNTIME_ERROR');
  assert.equal(error.name, 'TypeError');
  assert.match(error.stack!, /at dot/);
  assert.doesNotMatch(error.stack!, /hidden|token=/);
  recordMechanismPhysicsExecutionError({
    projectId: 'runtime-error-regression',
    revision: 26,
    executionError: error,
  });
  const event = getDiagnosticEvents()
    .reverse()
    .find((e) => e.context?.projectId === 'runtime-error-regression')!;
  assert.equal(event.level, 'error');
  assert.equal(event.event, 'execution-failed');
  assert.equal(event.context?.steps, 842);
  assert.equal(event.context?.simulatedSeconds, 0.421);
  assert.equal(event.context?.direction, 'forward');
  assert.match(String(event.context?.stack), /at dot/);
});

test('non-Error throws are bounded metadata, never raw model payloads', () => {
  const error = mechanismPhysicsExecutionError(
    { parts: ['private source'] },
    { phase: 'preparation', simulatedSeconds: 0, steps: 0 },
  );
  assert.equal(error.stack, undefined);
  assert.doesNotMatch(error.message, /private source/);
  assert.equal(error.steps, 0);
});
