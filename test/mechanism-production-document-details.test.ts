import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../src/core/defaults';
import { rectangle } from '../src/core/geometry';
import type { Part, Project } from '../src/core/types';
import { createEmptyMechanics } from '../src/mechanics/model';
import type { FloatingPhysicsReport } from '../src/mechanics/floating-base-physics';
import type { MechanismProductionReport, MechanismProductionRow } from '../src/mechanics/production-check';
import { groundPhysicsSourceDigest } from '../src/mechanics/ground-physics-coverage';
import { DEFAULT_MANUFACTURING } from '../src/manufacturing/stocks';
import {
  boardMechanismDocumentationHTML,
  type BoardMechanismDocumentation,
} from '../src/io/g2-design-documents';
import {
  mechanismProductionDocuments,
  summarizeMechanismLoadedEvidence,
} from '../src/io/mechanism-production-documents';

function source() {
  const project = createProject('资料映射夹具，未运行物理');
  project.mechanics = createEmptyMechanics();
  project.settings.defaultThickness = 3;
  project.manufacturing = {
    ...DEFAULT_MANUFACTURING,
    materialName: '默认桦木板',
    materialThickness: 3,
    process: 'laser',
    kerf: 0.12,
  };
  project.stocks = [
    {
      id: 'stock-explicit',
      name: '垫片<薄板>',
      manufacturing: {
        ...DEFAULT_MANUFACTURING,
        materialName: '定制纤维板',
        materialThickness: 1,
        process: 'die-cut',
      },
    },
  ];
  const part = (id: string, stockId?: string | null): Part => ({
    id,
    code: id,
    name: '实际板件 ' + id,
    outline: rectangle(-12, -8, 24, 16),
    holes: [rectangle(-2, -2, 4, 4)],
    thickness: stockId ? 1 : 3,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    stockId,
    moduleId: null,
    materialId: project.materials[0].id,
    visible: false,
    locked: false,
    notes: '',
  });
  project.parts = [part('A', null), part('B'), part('C', 'stock-explicit')];
  project.steps = [
    {
      id: 'step-A',
      name: '装配',
      partIds: ['A', 'B', 'C'],
      direction: [0, 1, 0],
      distance: 30,
      duration: 2,
      notes: '真实零件编号映射',
      cameraId: null,
    },
  ];
  project.joints = [
    {
      id: 'actual-glue',
      name: '层间定位',
      type: 'glue',
      partA: 'A',
      partB: 'B',
      anchorA: [2, 3, 1.5],
      anchorB: [2, 3, -1.5],
      clearance: 0.08,
      notes: '待胶面固化；孔面不要涂胶 <记录>',
    },
  ];
  return project;
}
function htmlData(project: Project): BoardMechanismDocumentation {
  return {
    projectId: project.id,
    sourceRevision: project.revision,
    partCount: project.parts.length,
    softwareScope: 'Document mapping fixture only; no load/physical/production acceptance.',
    operatingConditions: [],
    calibration: [],
    glueFaces: [],
  };
}
async function documentFixture(project: Project): Promise<MechanismProductionReport> {
  return {
    projectId: project.id,
    revision: project.revision,
    status: 'passed',
    sourceDigest: await groundPhysicsSourceDigest(project),
    sourcePartIds: project.parts.map((part) => part.id),
    diagnostics: [],
    checks: [],
    elapsedMs: 0,
    scope: 'Document formatter fixture only, never submitted to manufacturing or production acceptance.',
  };
}

/** Deliberate transport-format fixture only. None of these values originate
 * from a solver, and it is never supplied to an acceptance/export boundary. */
function physicalFixture(): FloatingPhysicsReport {
  return {
    model: 'ideal-pin-floating-board-mechanism-ground-contact',
    status: 'passed',
    projectId: 'format-project',
    revision: 37,
    mechanismId: 'format-mechanism',
    sourcePartIds: ['A', 'B', 'C'],
    conditions: {
      driveReaction: 'frame',
      densityKgM3: 700,
      groundYmm: 0,
      groundFrictionCoefficient: 0.6,
      toothFrictionCoefficient: 0,
      stepSec: 0.0005,
      targetAngularVelocityRadPerSec: 2 * Math.PI,
      potentialEnergyReferenceHeightMm: 0,
      controller: 'bounded-proportional-velocity',
      velocityGainPerSec: 40,
      positionStabilization: 'split-mass-metric-configuration',
      energyNormalization: 'absolute-actual-trajectory-work-throughput',
      contactIntegration: 'fixed-step-coupled-unilateral',
      maximumCorrectionMm: 0.01,
      maximumRelativeEnergyResidual: 0.02,
      maximumRelativeProjectionEnergyAdded: 0.0005,
    },
    steps: 20,
    simulatedSeconds: 0.01,
    requestedSeconds: 0.01,
    inputTurns: 6.25,
    requiredInputTurns: 6,
    finalPose: {
      positionWorldMm: [0, 0, 0],
      rotationWorld: [0, 0, 0, 1],
      angleDeltaRad: [6.25 * 2 * Math.PI, 0.13],
    },
    velocity: [0, 0, 0, 0, 0, 0, 1, 0.3],
    maximumBaseDisplacementMm: 0,
    maximumBaseDropMm: 0,
    maximumBaseRotationRad: 0,
    maximumCorrectionMm: 0.001,
    groundCertifiedIntervals: 20,
    materialCertifiedIntervals: 20,
    maximumAcceptedMaterialOverlapMm: 0,
    acceptedToothImpulseTicks: 2,
    maximumAcceptedToothNormalImpulseKgMmPerSec: 0.001,
    maximumAcceptedGroundNormalImpulseKgMmPerSec: 0.01,
    acceptedContactContinuationCertificates: 0,
    acceptedContactContinuationIntervals: 0,
    acceptedRattleProjectionCount: 0,
    acceptedPositionStabilizationCount: 0,
    initialTotalEnergyKgMm2PerSec2: 0,
    finalTotalEnergyKgMm2PerSec2: 1,
    initialKineticEnergyKgMm2PerSec2: 0,
    finalKineticEnergyKgMm2PerSec2: 1,
    potentialEnergyChangeKgMm2PerSec2: 0,
    motorWorkKgMm2PerSec2: 1,
    gravityWorkKgMm2PerSec2: 0,
    biasWorkKgMm2PerSec2: 0,
    contactWorkKgMm2PerSec2: 0,
    inertiaGeometryEnergyChangeKgMm2PerSec2: 0,
    positionEnergyChangeKgMm2PerSec2: 0,
    positionPositiveEnergyKgMm2PerSec2: 0,
    potentialDriftChangeKgMm2PerSec2: 0,
    postPositionContactKineticEnergyChangeKgMm2PerSec2: 0,
    acceptedProjectionPositiveEnergyKgMm2PerSec2: 0,
    discreteEnergyResidualKgMm2PerSec2: 0,
    physicalEnergyResidualKgMm2PerSec2: 0,
    relativePhysicalEnergyResidual: 0,
    relativeProjectionPositiveEnergy: 0,
    trajectoryMotorWorkKgMm2PerSec2: 1,
    trajectoryMotorPositiveWorkKgMm2PerSec2: 1,
    trajectoryMotorNegativeWorkKgMm2PerSec2: 0,
    trajectoryMotorAbsoluteWorkKgMm2PerSec2: 1,
    trajectoryGravityWorkKgMm2PerSec2: 0,
    trajectoryGravityPositiveWorkKgMm2PerSec2: 0,
    trajectoryGravityNegativeWorkKgMm2PerSec2: 0,
    trajectoryGravityAbsoluteWorkKgMm2PerSec2: 0,
    energyReferenceKgMm2PerSec2: 1,
    independentTrajectoryEnergyResidualKgMm2PerSec2: 0,
    relativeTrajectoryEnergyResidual: 0,
    relativeMotorTrajectoryWorkDiscrepancy: 0,
    relativeGravityTrajectoryWorkDiscrepancy: 0,
    maximumSingleStepWorkResidualRatio: 0,
    maximumSingleStepRepairGainRatio: 0,
    singleStepEnergyCertifiedIntervals: 20,
    trajectoryWorkCertifiedIntervals: 20,
    positiveContactWorkKgMm2PerSec2: 0,
    elapsedMs: 1,
    scope: 'Transport fixture only; no actual load, source construction, material or production proof.',
  };
}
function rowFixture(): MechanismProductionRow {
  const physical = physicalFixture();
  return {
    mechanismId: physical.mechanismId,
    requiredInputTurns: 6,
    construction: null,
    physicsStatus: 'passed',
    physics: {
      model: 'ideal-free-ground-board-mechanism-boundary-contact',
      projectId: physical.projectId,
      revision: physical.revision,
      mechanismId: physical.mechanismId,
      status: 'passed',
      sourcePartIds: [...physical.sourcePartIds],
      supportedFramePartIds: ['A'],
      unsupportedBodyIds: [],
      directions: [{ direction: 'forward', physical }],
      preparation: null,
      elapsedMs: 1,
      sourceDigest: 'd'.repeat(64),
      freeWorldFrameSupport: 'validated-declared-model',
      materialStrength: 'not-validated',
      scope: 'Transport formatting fixture only.',
      stabilityLimits: { displacementMm: 2, dropMm: 2, rotationDeg: 2 },
    },
  };
}

test('offline stock inventory resolves omitted/null/default and explicit stock with the production contract, retaining actual Parts and glue instructions', async () => {
  const project = source();
  const before = JSON.stringify(project);
  const document = await mechanismProductionDocuments(project, await documentFixture(project));
  assert.equal(document.data.inventory.length, 3);
  assert.deepEqual(
    document.data.inventory.map((part) => part.stockId),
    [null, null, 'stock-explicit'],
  );
  assert.deepEqual(
    document.data.inventory.map((part) => part.materialName),
    ['默认桦木板', '默认桦木板', '定制纤维板'],
  );
  assert.deepEqual(
    document.data.inventory.map((part) => part.nominalStockThicknessMm),
    [3, 3, 1],
  );
  assert.deepEqual(
    document.data.inventory.map((part) => part.process),
    ['laser', 'laser', 'die-cut'],
  );
  assert.ok(document.data.inventory.every((part) => /^[0-9a-f]{64}$/.test(part.geometryDigest)));
  assert.match(document.html, /默认桦木板 · 名义厚度 3 mm/);
  assert.match(document.html, /stock-explicit/);
  assert.match(document.html, /垫片&lt;薄板&gt;/);
  assert.match(document.html, /激光 · 刀缝 0.12 mm/);
  assert.match(document.html, /模切 · 不施加激光刀缝补偿/);
  assert.match(document.html, /孔面不要涂胶 &lt;记录&gt;/);
  assert.match(document.html, /不代表胶层厚度或强度/);
  assert.equal(document.data.glueFaces[0].anchorCoordinateSpace, 'part-local-mm');
  assert.deepEqual(document.data.glueFaces[0].faceA, [2, 3, 1.5]);
  assert.equal(document.data.physicalPrototypeEvidence, 'not-tested');
  assert.deepEqual(document.data.assembly, project.steps);
  assert.equal(JSON.stringify(project), before);
});
test('a missing named stock is an error in both offline HTML and operations data, never silently displayed as default', async () => {
  const project = source();
  project.parts[2].stockId = 'missing-stock';
  assert.throws(() => boardMechanismDocumentationHTML(project, htmlData(project)), /板材不存在/);
  const fixture = await documentFixture(project);
  await assert.rejects(() => mechanismProductionDocuments(project, fixture), /板材不存在/);
});
test('loaded evidence cannot claim completion without a report or after an incomplete/cancelled interval', () => {
  assert.equal(summarizeMechanismLoadedEvidence(undefined).status, 'skipped');
  const missing = { ...rowFixture(), physics: null };
  const absent = summarizeMechanismLoadedEvidence(missing);
  assert.equal(absent.reportAvailable, false);
  assert.equal(absent.status, 'incomplete');
  assert.deepEqual(absent.directions, []);
  assert.equal(absent.actualPoseCycleCertified, false);
  for (const status of ['incomplete', 'cancelled', 'failed'] as const) {
    const row = rowFixture();
    const physical = row.physics!.directions[0].physical;
    row.physics!.status = status;
    physical.status = status;
    physical.simulatedSeconds = 0.003;
    physical.steps = 6;
    physical.groundCertifiedIntervals =
      physical.materialCertifiedIntervals =
      physical.singleStepEnergyCertifiedIntervals =
      physical.trajectoryWorkCertifiedIntervals =
        6;
    physical.problem = { code: 'UNFINISHED', message: 'Unaccepted suffix', timeSec: 0.003 };
    const summary = summarizeMechanismLoadedEvidence(row);
    assert.equal(summary.status, status);
    assert.equal(summary.directions[0].completeRequestedInterval, false);
    assert.equal(summary.directions[0].simulatedSeconds, 0.003);
    assert.equal(summary.directions[0].requestedSeconds, 0.01);
    assert.equal(summary.actualPoseCycleCertified, false);
  }
  const missingCoverage = rowFixture();
  missingCoverage.physics!.directions[0].physical.materialCertifiedIntervals--;
  assert.equal(summarizeMechanismLoadedEvidence(missingCoverage).status, 'incomplete');
});
test('input turns and ideal period do not certify actual all-body pose closure; source, conditions and actual response stay traceable and read-only', () => {
  const row = rowFixture();
  const before = JSON.stringify(row);
  const summary = summarizeMechanismLoadedEvidence(row);
  assert.equal(summary.status, 'passed');
  assert.equal(summary.directions[0].completeRequestedInterval, true);
  assert.equal(summary.actualPoseCycleCertified, false);
  assert.deepEqual(summary.source, {
    projectId: 'format-project',
    revision: 37,
    mechanismId: 'format-mechanism',
    sourceDigest: 'd'.repeat(64),
    sourcePartIds: ['A', 'B', 'C'],
  });
  assert.equal(summary.directions[0].actualInputTurns, 6.25);
  assert.equal(summary.directions[0].finalPose.angleDeltaRad[1], 0.13);
  assert.match(summary.scope, /未单独核验/);
  assert.equal(summary.directions[0].conditions.stepSec, 0.0005);
  assert.equal(summary.directions[0].coverage.acceptedToothImpulseTicks, 2);
  summary.directions[0].finalPose.angleDeltaRad[1] = 999;
  summary.source!.sourcePartIds.push('invented');
  summary.directions[0].conditions.densityKgM3 = 1;
  assert.equal(JSON.stringify(row), before);
});
test('the formatter rejects a nested physical report with a different source before opening any kinematic runtime', async () => {
  const project = source();
  const row = rowFixture();
  project.mechanics!.mechanisms = [
    {
      id: row.mechanismId,
      name: 'Source rejection before runtime',
      bodyIds: [],
      shaftIds: [],
      gearIds: [],
      meshIds: [],
      motionJointIds: [],
      driveIds: [],
      sliderCrankIds: [],
      generatedModuleIds: [],
      frameBodyIds: [],
    },
  ];
  const fixture = await documentFixture(project);
  fixture.checks = [row];
  await assert.rejects(() => mechanismProductionDocuments(project, fixture), /实际受载资料.*源版本不一致/);
});
