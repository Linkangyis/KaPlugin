import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorEngine } from '../src/core/engine';
import { createGearMechanismDemo } from '../src/io/gear-demo';
import { mechanismProductionDocuments } from '../src/io/mechanism-production-documents';
import { groundPhysicsSourceDigest } from '../src/mechanics/ground-physics-coverage';
import type { MechanismProductionReport } from '../src/mechanics/production-check';

test(
  'operations formatter preserves the actual 107 boards, stock separation, glue anchors and blank physical measurements',
  {},
  async () => {
    const engine = new EditorEngine();
    const demo = await createGearMechanismDemo(engine);
    const project = engine.getProject(demo.projectId);
    const before = JSON.stringify(project);
    // Formatting contract only. This fixture is never fed to production/cache
    // and does not assert that any physical trajectory has passed.
    const fixture: MechanismProductionReport = {
      projectId: project.id,
      revision: project.revision,
      status: 'passed',
      sourceDigest: await groundPhysicsSourceDigest(project),
      sourcePartIds: project.parts.map((p) => p.id),
      diagnostics: [],
      checks: [],
      elapsedMs: 0,
      scope: 'Document formatting fixture only; no physical acceptance evidence.',
    };
    const document = await mechanismProductionDocuments(project, fixture);
    assert.equal(document.data.inventory.length, 107);
    assert.equal(new Set(document.data.inventory.map((p) => p.partId)).size, 107);
    assert.equal(new Set(document.data.inventory.map((p) => p.stockId)).size, 2);
    assert.deepEqual([...new Set(document.data.inventory.map((p) => p.thicknessMm))].sort(), [1, 3]);
    assert.ok(document.data.inventory.every((part) => /^[0-9a-f]{64}$/.test(part.geometryDigest)));
    assert.deepEqual(document.data.assembly, project.steps);
    assert.equal(document.data.glueFaces.length, project.joints.filter((j) => j.type === 'glue').length);
    assert.equal(document.data.physicalPrototypeEvidence, 'not-tested');
    const operation = document.data.operations[0] as any;
    assert.ok(Math.abs(operation.inputRpm - 60) < 1e-10);
    assert.deepEqual(
      operation.shafts.map((shaft: any) => Math.round(shaft.referenceRpm)),
      [60, -30, 10],
    );
    assert.equal(operation.fullPoseRepeatInputTurns, '6');
    for (const part of project.parts) {
      assert.ok(document.html.includes(part.code));
    }
    assert.ok(document.html.includes('实际接触区域'));
    assert.ok(document.calibrationCSV.includes('尚未实测'));
    assert.ok(document.calibrationCSV.includes('胶接批次 / 固化'));
    assert.ok(document.calibrationCSV.includes('"",""'));
    assert.equal(JSON.stringify(project), before);
    const changed = structuredClone(project);
    changed.parts[0].outline[0][0] += 0.01;
    await assert.rejects(() => mechanismProductionDocuments(changed, fixture), /同一源版本/);
    await assert.rejects(
      () => mechanismProductionDocuments(project, { ...fixture, status: 'incomplete' }),
      /完整生产检查/,
    );
  },
);
