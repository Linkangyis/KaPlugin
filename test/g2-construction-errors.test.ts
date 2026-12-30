import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../src/core/defaults';
import { inspectG2Construction, isG2ConstructionCurrent } from '../src/mechanics/g2-construction';
import { getDiagnosticEvents } from '../src/diagnostics/client-log';

test('non-Error rejection does not crash construction reporting, replay callbacks or issue a source certificate', async () => {
  for (const value of [
    undefined,
    null,
    'source callback failed',
    new TypeError('source callback typed failure'),
  ]) {
    const p = createProject();
    const before = JSON.stringify(p);
    let calls = 0;
    const result = await inspectG2Construction(p, 'missing', {
      cancelled: () => {
        calls++;
        throw value;
      },
    });
    assert.equal(calls, 1);
    assert.equal(result.status, 'incomplete');
    assert.equal(result.sourceDigest, '');
    assert.deepEqual(result.connectionEdges, []);
    assert.equal(isG2ConstructionCurrent(p, result), false);
    assert.equal(JSON.stringify(p), before);
    assert.equal(result.diagnostics[0].code, 'G2_CONSTRUCTION_EXCEPTION');
    assert.doesNotMatch(result.diagnostics[0].message, /Cannot read properties/);
    const logged = getDiagnosticEvents().at(-1)!;
    assert.equal(logged.event, 'construction-error');
    assert.equal(logged.context?.phase, 'initial');
    assert.equal(logged.context?.projectId, p.id);
    if (value instanceof Error) {
      assert.match(logged.context!.stack as string, /source callback typed failure/);
    }
  }
});
