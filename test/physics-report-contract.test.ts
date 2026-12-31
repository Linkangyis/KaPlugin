import test from 'node:test';
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import { createProject } from '../src/core/defaults';
import { rectangle } from '../src/core/geometry';
import { packSheets } from '../src/manufacturing/model';
import { inspectProduction } from '../src/manufacturing/preflight';
import { exportProduction } from '../src/manufacturing/export-production';
import { checkPhysics, clearPhysicsCache } from '../src/physics/check';
import { makePhysicsInput, DEFAULT_PHYSICS, PHYSICS_STEP_SEC } from '../src/physics/types';
import { simulateGravity } from '../src/physics/simulate';
import { tightFitProject } from './fixtures/tight-fit';

test('reports expose physical millimetre integration and only actual glue-dependent pieces', async () => {
  const project = tightFitProject();
  const report = await simulateGravity(makePhysicsInput(project, { durationSec: 0.5 }));
  assert.equal(report.status, 'passed');
  assert.equal(report.passed, true);
  assert.equal(report.contactQuality?.status, 'passed');
  assert.equal(report.contactQuality?.checkedPartCount, 5);
  assert.equal(report.contactQuality?.toleranceMm, 0.02);
  assert.deepEqual(report.numerics, {
    lengthUnit: 'mm',
    integrationStepSeconds: PHYSICS_STEP_SEC / 4,
    integrationSteps: 240,
    substeps: 4,
    contactFrequencyHz: 1600,
    allowedLinearErrorMm: 0.001,
    predictionDistanceMm: 0.2,
    solverIterations: 12,
    internalIterations: 3,
    boxCount: 1,
    maxCoreInsetMm: 0.001,
  });
  assert.equal(
    report.simulatedSeconds,
    report.numerics!.integrationSteps * report.numerics!.integrationStepSeconds,
  );
  assert.equal(report.glueAssumptions?.jointCount, 3);
  assert.deepEqual(
    report.glueAssumptions?.glueOnlyParts.map((p) => p.partId),
    ['base'],
    'posts have genuine slots; the free beam must never be described as glued',
  );
});

test(
  'unreliable contacts block production even when displacement thresholds pass and are never cached',
  { concurrency: false },
  async () => {
    clearPhysicsCache();
    const project = createProject('数值穿模不能生产放行');
    project.parts = [
      {
        id: 'sheet',
        code: 'P01',
        name: '平板',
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
    project.physics = { ...DEFAULT_PHYSICS, durationSec: 0.5 };
    project.layout = packSheets(project);
    const original = RAPIER.World.prototype.step;
    // Inject a numerical fault after each real integration step: a resting sheet
    // ends 0.5 mm inside the ground, while motion remains below every user limit.
    RAPIER.World.prototype.step = function (...args) {
      original.apply(this, args);
      this.forEachRigidBody((body) => {
        if (body.collider(0)?.volume() < 100_000) {
          body.setTranslation({ x: 0, y: 0.5, z: 0 }, true);
        }
      });
    };
    try {
      const report = await checkPhysics(project);
      assert.equal(report.status, 'error');
      assert.equal(report.passed, false);
      assert.equal(report.error?.code, 'PHYSICS_CONTACT_QUALITY_ERROR');
      assert.equal(report.parts.length, 1);
      assert.equal(
        report.parts[0].failed,
        false,
        'the quality gate must not depend on movement exceeding a threshold',
      );
      assert.equal(report.contactQuality?.status, 'error');
      assert.ok(report.contactQuality!.maxGroundPenetrationMm > 0.49);
      assert.ok(report.diagnostics.some((d) => d.code === 'PHYSICS_FINAL_GROUND_INTERSECTION'));
      assert.equal(report.cache?.hit, false);
      const preflight = await inspectProduction(project);
      assert.equal(preflight.valid, false);
      assert.equal(preflight.physics?.error?.code, 'PHYSICS_CONTACT_QUALITY_ERROR');
      assert.equal(preflight.checks.find((c) => c.id === 'physics')?.status, 'failed');
      await assert.rejects(
        exportProduction(project, { includeTutorial: false }),
        (error: any) =>
          error.code === 'PHYSICS_FAILED' &&
          error.details.physics.error.code === 'PHYSICS_CONTACT_QUALITY_ERROR',
      );
    } finally {
      RAPIER.World.prototype.step = original;
    }
    try {
      const retry = await checkPhysics(project);
      assert.equal(retry.status, 'passed');
      assert.equal(retry.cache?.hit, false, 'the earlier invalid result must not be reusable');
    } finally {
      clearPhysicsCache();
    }
  },
);
