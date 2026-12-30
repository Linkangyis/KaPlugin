import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorEngine } from '../src/core/engine';
import { createG2MechanismDemo } from '../src/io/g2-demo';
import {
  prepareG2FloatingBoardMechanism,
  createG2FloatingBoardStepper,
} from '../src/mechanics/g2-floating-adapter';
import type { FloatingPhysicsSample } from '../src/mechanics/floating-base-physics';

test(
  'real 35-board inner gear survives initial contact and continued curved normals with original energy/geometry gates; zero friction and real free fall remain distinct',
  {},
  async () => {
    const engine = new EditorEngine();
    const demo = await createG2MechanismDemo(engine, 'internal');
    const project = engine.getProject(demo.projectId);
    const before = JSON.stringify(project);
    const prepared = await prepareG2FloatingBoardMechanism(project, demo.mechanismId, {
      driveReaction: 'frame',
    });
    assert.equal(prepared.status, 'ready', prepared.reason);
    assert.equal(prepared.sourcePartIds.length, 35);
    const run = (durationSec: number, groundYmm: number, friction: number) => {
      const samples: FloatingPhysicsSample[] = [];
      const stepper = createG2FloatingBoardStepper(project, prepared, {
        durationSec,
        groundYmm,
        groundFrictionCoefficient: friction,
        targetAngularVelocityRadPerSec: 2 * Math.PI,
        onStep: (sample) => samples.push(sample),
      });
      let batch = stepper.advance(20);
      while (!batch.done) {
        batch = stepper.advance(20);
      }
      return { report: batch.report!, samples };
    };
    for (const friction of [0.6, 0]) {
      const { report, samples } = run(0.01, 0, friction);
      assert.equal(report.status, 'passed', JSON.stringify(report.problem));
      assert.equal(report.conditions.stepSec, 0.0005);
      assert.equal(report.steps, 20);
      assert.equal(report.groundCertifiedIntervals, 20);
      assert.equal(report.materialCertifiedIntervals, 20);
      assert.equal(report.singleStepEnergyCertifiedIntervals, 20);
      assert.equal(report.trajectoryWorkCertifiedIntervals, 20);
      assert.equal(report.maximumAcceptedMaterialOverlapMm, 0);
      assert.ok(report.acceptedToothImpulseTicks > 0);
      assert.ok(report.acceptedContactContinuationCertificates > 0);
      assert.ok(report.acceptedContactContinuationIntervals > 0);
      assert.ok(
        report.acceptedContactContinuationIntervals < 20,
        'no continuation is invented before the genuine first impact',
      );
      assert.ok(
        report.contactWorkKgMm2PerSec2 < -0.39,
        'first physical impact still dissipates measured energy',
      );
      assert.ok(report.maximumSingleStepWorkResidualRatio < 0.02);
      assert.ok(report.relativeTrajectoryEnergyResidual < 0.02);
      assert.ok(report.maximumSingleStepRepairGainRatio < 0.0005);
      assert.ok(report.relativeProjectionPositiveEnergy < 0.0005);
      assert.ok(
        samples[9].correctionMm > 0.005 && samples[10].correctionMm === 0,
        'the real initial correction and later unrepaired drift stay distinct',
      );
      assert.equal(report.conditions.groundFrictionCoefficient, friction);
    }
    const fall = run(0.0025, -100, 0).report;
    assert.equal(fall.status, 'passed', JSON.stringify(fall.problem));
    assert.ok(fall.maximumBaseDropMm > 0.03);
    assert.equal(fall.maximumAcceptedGroundNormalImpulseKgMmPerSec, 0);
    assert.equal(
      fall.acceptedContactContinuationCertificates,
      0,
      'no ground or tooth support is invented during pre-impact free fall',
    );
    assert.equal(JSON.stringify(project), before);
    assert.equal(JSON.stringify(engine.getProject(project.id)), before);
  },
);
