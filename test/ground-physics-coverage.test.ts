import test from 'node:test';
import assert from 'node:assert/strict';
import type { Part, Project } from '../src/core/types';
import { createProject } from '../src/core/defaults';
import { createEmptyMechanics } from '../src/mechanics/model';
import { getPhysicsSettings } from '../src/physics/types';
import {
  groundPhysicalCoverageProblem,
  groundPhysicsSourceDigest,
  hasCompleteGroundPhysicsInterval,
  type GroundMechanismPhysicsReport,
  type GroundMechanismPhysicsOptions,
} from '../src/mechanics/ground-physics-coverage';
import type { FloatingPhysicsReport } from '../src/mechanics/floating-base-physics';
import { EditorEngine } from '../src/core/engine';
import { createMechanismPhysicsService, type MechanismPhysicsRunner } from '../src/mechanics/physics-tools';
import { mechanismPhysicsHTML } from '../src/editor/mechanics-physics-report';

/** Protocol-only two-board fixture. No physical simulation is performed and
 * the positive envelope case is not a whole-machine/production certificate. */
function projectFixture(): Project {
  const project = createProject('公开受载边界协议夹具');
  const materialId = project.materials[0].id;
  const board = (id: string, y: number): Part => ({
    id,
    code: id,
    name: id,
    outline: [
      [-5, -5],
      [5, -5],
      [5, 5],
      [-5, 5],
    ],
    holes: [],
    thickness: 2,
    position: [0, y, 0],
    rotation: [0, 0, 0],
    stockId: null,
    moduleId: null,
    materialId,
    visible: true,
    locked: false,
    notes: '协议边界测试，未模拟实物',
  });
  project.parts = [board('base-board', 1), board('rotor-board', 12)];
  const m = (project.mechanics = createEmptyMechanics());
  m.bodies = [
    {
      id: 'frame',
      name: '真实字段机架',
      role: 'frame',
      referencePartId: 'base-board',
      partIds: ['base-board'],
      fixedSourceJointIds: [],
    },
    {
      id: 'rotor',
      name: '真实字段转动成员',
      role: 'rotor',
      referencePartId: 'rotor-board',
      partIds: ['rotor-board'],
      fixedSourceJointIds: [],
    },
  ];
  m.mechanisms = [
    {
      id: 'scope',
      name: '仅测试报告边界',
      bodyIds: ['frame', 'rotor'],
      shaftIds: [],
      gearIds: [],
      meshIds: [],
      motionJointIds: [],
      driveIds: [],
      sliderCrankIds: [],
      generatedModuleIds: [],
      frameBodyIds: ['frame'],
    },
  ];
  return project;
}

test('an explicitly requested one-second load interval accepts only its complete interval and never claims a full cycle', async () => {
  const project = projectFixture();
  const report = await envelope(project);
  for (const { physical: p } of report.directions) {
    p.requestedSeconds = p.simulatedSeconds = 1;
    p.steps =
      p.groundCertifiedIntervals =
      p.materialCertifiedIntervals =
      p.singleStepEnergyCertifiedIntervals =
      p.trajectoryWorkCertifiedIntervals =
        2000;
    p.requiredInputTurns = 0;
    p.inputTurns = Math.sign(p.inputTurns) * 0.25;
    p.acceptedToothImpulseTicks = 1000;
  }
  assert.equal(groundPhysicalCoverageProblem(report, project, { durationSec: 1 }), null);
  reject(report, project, {}, /圈数/);
  reject(report, project, { durationSec: 1, minimumInputTurns: 6 }, /圈数/);
  reject(report, project, { durationSec: 2 }, /时长/);
  report.directions[0].physical.materialCertifiedIntervals--;
  reject(report, project, { durationSec: 1 }, /覆盖/);
});
function physical(
  project: Project,
  direction: 'forward' | 'reverse',
  options: GroundMechanismPhysicsOptions = {},
): FloatingPhysicsReport {
  const settings = getPhysicsSettings(project);
  const duration = options.durationSec ?? 65;
  const sign = direction === 'forward' ? 1 : -1;
  return {
    model: 'ideal-pin-floating-board-mechanism-ground-contact',
    status: 'passed',
    projectId: project.id,
    revision: project.revision,
    mechanismId: 'scope',
    sourcePartIds: project.parts.map((part) => part.id),
    conditions: {
      driveReaction: options.driveReaction ?? 'frame',
      densityKgM3: settings.densityKgM3,
      groundYmm: settings.groundYmm,
      groundFrictionCoefficient: settings.friction,
      toothFrictionCoefficient: 0,
      stepSec: 1 / 2000,
      targetAngularVelocityRadPerSec: sign * 2 * Math.PI,
      potentialEnergyReferenceHeightMm: 0,
      positionStabilization: 'split-mass-metric-configuration',
      energyNormalization: 'absolute-actual-trajectory-work-throughput',
      contactIntegration: 'fixed-step-coupled-unilateral',
      maximumCorrectionMm: 0.01,
      maximumRelativeEnergyResidual: 0.02,
      maximumRelativeProjectionEnergyAdded: 0.0005,
      controller: 'bounded-proportional-velocity',
      velocityGainPerSec: 40,
    },
    steps: duration * 2000,
    simulatedSeconds: duration,
    requestedSeconds: duration,
    inputTurns: sign * 6.25,
    requiredInputTurns: 6,
    finalPose: {
      positionWorldMm: [0, 0, 0],
      rotationWorld: [0, 0, 0, 1],
      angleDeltaRad: [sign * 6.25 * 2 * Math.PI],
    },
    velocity: [0, 0, 0, 0, 0, 0, sign * 2 * Math.PI],
    maximumBaseDisplacementMm: 0,
    maximumBaseDropMm: 0,
    maximumBaseRotationRad: 0,
    maximumCorrectionMm: 0.001,
    groundCertifiedIntervals: duration * 2000,
    materialCertifiedIntervals: duration * 2000,
    maximumAcceptedMaterialOverlapMm: 0,
    acceptedToothImpulseTicks: 100,
    maximumAcceptedToothNormalImpulseKgMmPerSec: 0.01,
    maximumAcceptedGroundNormalImpulseKgMmPerSec: 0.1,
    acceptedRattleProjectionCount: 0,
    acceptedPositionStabilizationCount: 0,
    acceptedContactContinuationCertificates: 0,
    acceptedContactContinuationIntervals: 0,
    initialKineticEnergyKgMm2PerSec2: 0,
    finalKineticEnergyKgMm2PerSec2: 1,
    potentialEnergyChangeKgMm2PerSec2: 0,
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
    singleStepEnergyCertifiedIntervals: duration * 2000,
    trajectoryWorkCertifiedIntervals: duration * 2000,
    positiveContactWorkKgMm2PerSec2: 0,
    initialTotalEnergyKgMm2PerSec2: 0,
    finalTotalEnergyKgMm2PerSec2: 1,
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
    elapsedMs: 1,
    scope: 'Hypothetical transport envelope only; no solver, actual load, material or production evidence.',
  };
}
async function envelope(
  project: Project,
  options: GroundMechanismPhysicsOptions = {},
): Promise<GroundMechanismPhysicsReport> {
  const settings = getPhysicsSettings(project);
  const directions: ('forward' | 'reverse')[] =
    options.direction === 'forward'
      ? ['forward']
      : options.direction === 'reverse'
        ? ['reverse']
        : ['forward', 'reverse'];
  return {
    model: 'ideal-free-ground-board-mechanism-boundary-contact',
    projectId: project.id,
    revision: project.revision,
    mechanismId: 'scope',
    status: 'passed',
    sourcePartIds: project.parts.map((part) => part.id),
    supportedFramePartIds: ['base-board'],
    unsupportedBodyIds: [],
    directions: directions.map((direction) => ({
      direction,
      physical: physical(project, direction, options),
    })),
    preparation: null,
    elapsedMs: 1,
    sourceDigest: await groundPhysicsSourceDigest(project),
    freeWorldFrameSupport: 'validated-declared-model',
    materialStrength: 'not-validated',
    scope: 'Only tests the public protocol boundary; never use this fixture as physical acceptance.',
    stabilityLimits: {
      displacementMm: settings.displacementThresholdMm,
      dropMm: settings.dropThresholdMm,
      rotationDeg: settings.rotationThresholdDeg,
    },
  };
}
const reject = (
  report: GroundMechanismPhysicsReport,
  project: Project,
  options: GroundMechanismPhysicsOptions = {},
  pattern?: RegExp,
) => {
  const problem = groundPhysicalCoverageProblem(report, project, options);
  assert.notEqual(problem, null);
  if (pattern) {
    assert.match(problem!, pattern);
  }
};

test('well-formed typed transport envelope covers both directions and each actual source board without mutating the project', async () => {
  const project = projectFixture();
  const before = JSON.stringify(project);
  const report = await envelope(project);
  assert.equal(groundPhysicalCoverageProblem(report, project, {}), null);
  assert.equal(JSON.stringify(project), before);
  for (const direction of ['forward', 'reverse'] as const) {
    const only = await envelope(project, { direction });
    assert.equal(groundPhysicalCoverageProblem(only, project, { direction }), null);
    reject(only, project, {}, /方向/);
  }
});
test('source IDs, source revisions and requested directions cannot be omitted, duplicated or replaced', async () => {
  const project = projectFixture();
  const base = await envelope(project);
  for (const mutate of [
    (report: GroundMechanismPhysicsReport) => report.sourcePartIds.pop(),
    (report: GroundMechanismPhysicsReport) => report.sourcePartIds.push('base-board'),
    (report: GroundMechanismPhysicsReport) => (report.sourcePartIds[0] = 'unlisted-board'),
    (report: GroundMechanismPhysicsReport) => report.unsupportedBodyIds.push('rotor'),
    (report: GroundMechanismPhysicsReport) => report.revision++,
    (report: GroundMechanismPhysicsReport) => (report.projectId = 'other'),
    (report: GroundMechanismPhysicsReport) => (report.mechanismId = 'unknown'),
    (report: GroundMechanismPhysicsReport) => report.directions.pop(),
    (report: GroundMechanismPhysicsReport) => (report.directions[1].direction = 'forward'),
    (report: GroundMechanismPhysicsReport) => report.directions[1].physical.sourcePartIds.pop(),
    (report: GroundMechanismPhysicsReport) => report.directions[1].physical.revision++,
  ]) {
    const report = structuredClone(base);
    mutate(report);
    reject(report, project);
  }
});
test('a short pilot, wrong direction, incomplete interval, zero clock or fractional accepted tooth ticks never become full coverage', async () => {
  const project = projectFixture();
  const base = await envelope(project);
  const mutations: ((p: FloatingPhysicsReport) => void)[] = [
    (p) => (p.status = 'incomplete'),
    (p) => (p.status = 'cancelled'),
    (p) => (p.problem = { code: 'UNRESOLVED', message: 'not complete', timeSec: 0 }),
    (p) => (p.steps = 0),
    (p) => (p.steps = 1.5),
    (p) => p.groundCertifiedIntervals--,
    (p) => p.materialCertifiedIntervals--,
    (p) => (p.simulatedSeconds -= 0.0005),
    (p) => (p.requestedSeconds = p.simulatedSeconds = 0),
    (p) => (p.conditions.stepSec = 1 / 120),
    (p) => (p.inputTurns = -6.25),
    (p) => (p.requiredInputTurns = 0),
    (p) => (p.acceptedToothImpulseTicks = 0),
    (p) => (p.acceptedToothImpulseTicks = 0.5),
    (p) => (p.acceptedToothImpulseTicks = p.steps + 1),
    (p) => (p.maximumAcceptedToothNormalImpulseKgMmPerSec = 0),
  ];
  for (const mutate of mutations) {
    const report = structuredClone(base);
    mutate(report.directions[0].physical);
    reject(report, project);
  }
  const pilot = structuredClone(base);
  for (const { physical: p } of pilot.directions) {
    p.requestedSeconds = p.simulatedSeconds = 0.03;
    p.steps =
      p.groundCertifiedIntervals =
      p.materialCertifiedIntervals =
      p.singleStepEnergyCertifiedIntervals =
      p.trajectoryWorkCertifiedIntervals =
        60;
    p.inputTurns = Math.sign(p.inputTurns) * 0.001;
    p.acceptedToothImpulseTicks = 40;
  }
  reject(pilot, project, { durationSec: 0.03 }, /圈数/);
  reject(base, project, { durationSec: 64 }, /时长/);
  reject(base, project, { minimumInputTurns: 7 }, /圈数/);
});
test('nonfinite clocks and a different internal kernel cannot satisfy the public free-ground boundary', async () => {
  const project = projectFixture();
  const base = await envelope(project);
  for (const value of [Infinity, -Infinity, NaN]) {
    const report = structuredClone(base);
    report.directions[0].physical.requestedSeconds = report.directions[0].physical.simulatedSeconds = value;
    reject(report, project);
  }
  const wrongKernel = structuredClone(base);
  Object.assign(wrongKernel.directions[0].physical, { model: 'ideal-supported-board-contact' });
  reject(wrongKernel, project);
});
test('actual physics parameters, fall/tip limits, zero-overlap proof and work-scaled energy limits remain independent of an arbitrary PE reference', async () => {
  const project = projectFixture();
  const base = await envelope(project);
  const settings = getPhysicsSettings(project);
  const mutations: ((p: FloatingPhysicsReport) => void)[] = [
    (p) => p.conditions.densityKgM3++,
    (p) => (p.conditions.groundYmm = 1),
    (p) => (p.conditions.groundFrictionCoefficient = 2),
    (p) => (p.conditions.driveReaction = 'external-world'),
    (p) => (p.maximumBaseDisplacementMm = settings.displacementThresholdMm + 0.0001),
    (p) => (p.maximumBaseDropMm = settings.dropThresholdMm + 0.0001),
    (p) => (p.maximumBaseRotationRad = ((settings.rotationThresholdDeg + 0.0001) * Math.PI) / 180),
    (p) => (p.maximumCorrectionMm = 0.010001),
    (p) => (p.maximumAcceptedMaterialOverlapMm = 0.003),
    (p) => (p.relativePhysicalEnergyResidual = 0.020001),
    (p) => (p.relativeProjectionPositiveEnergy = 0.000500001),
  ];
  for (const mutate of mutations) {
    const report = structuredClone(base);
    mutate(report.directions[0].physical);
    report.directions[0].physical.initialTotalEnergyKgMm2PerSec2 = 1e30;
    reject(report, project);
  }
  const changed = structuredClone(base);
  changed.stabilityLimits.dropMm = 100;
  reject(changed, project, {}, /门槛/);
  const boundary = structuredClone(base);
  const p = boundary.directions[0].physical;
  p.maximumBaseDisplacementMm = settings.displacementThresholdMm;
  p.maximumBaseDropMm = settings.dropThresholdMm;
  p.maximumBaseRotationRad = (settings.rotationThresholdDeg * Math.PI) / 180;
  p.relativePhysicalEnergyResidual = 0.02;
  p.relativeProjectionPositiveEnergy = 0.0005;
  p.acceptedProjectionPositiveEnergyKgMm2PerSec2 = 0.0005;
  p.maximumSingleStepRepairGainRatio = 0.0005;
  assert.equal(groundPhysicalCoverageProblem(boundary, project, {}), null);
});
test('negative maxima or absolute relative-error values cannot conceal invalid finite metrics', async () => {
  const project = projectFixture();
  const base = await envelope(project);
  for (const key of [
    'maximumBaseDisplacementMm',
    'maximumBaseDropMm',
    'maximumBaseRotationRad',
    'maximumCorrectionMm',
    'maximumAcceptedMaterialOverlapMm',
    'relativePhysicalEnergyResidual',
    'relativeProjectionPositiveEnergy',
  ] as const) {
    const report = structuredClone(base);
    report.directions[0].physical[key] = -1;
    reject(report, project);
  }
  for (const key of [
    'maximumBaseDisplacementMm',
    'maximumBaseDropMm',
    'maximumBaseRotationRad',
    'maximumCorrectionMm',
    'maximumAcceptedMaterialOverlapMm',
    'relativePhysicalEnergyResidual',
    'relativeProjectionPositiveEnergy',
    'motorWorkKgMm2PerSec2',
  ] as const) {
    const report = structuredClone(base);
    report.directions[0].physical[key] = NaN;
    reject(report, project);
  }
});

async function serviceFixture() {
  const engine = new EditorEngine();
  const project = projectFixture();
  engine.hydrate({ ...engine.state, projects: [project], activeProjectId: project.id });
  return { engine, projectId: project.id };
}
test(
  'free-ground service preserves raw request conditions and rejects source digest, kernel or unvalidated-world substitutions',
  {},
  async () => {
    for (const kind of ['request', 'digest', 'kernel', 'world', 'source-mutation'] as const) {
      const { engine, projectId } = await serviceFixture();
      const before = JSON.stringify(engine.state);
      let actualRequest: unknown;
      const runner: MechanismPhysicsRunner = async (project, _id, request) => {
        actualRequest = request;
        if (kind === 'source-mutation') {
          project.parts[0].outline[0][0] += 0.1;
        }
        const report = await envelope(project, request);
        if (kind === 'digest') {
          report.sourceDigest = '0'.repeat(64);
        }
        if (kind === 'kernel') {
          Object.assign(report, { model: 'ideal-supported-board-mechanism-boundary-contact' });
        }
        if (kind === 'world') {
          report.freeWorldFrameSupport = 'not-validated';
        }
        return report;
      };
      const service = createMechanismPhysicsService(engine, () => {}, runner);
      try {
        const result = await service.execute('kap_mechanism_physics_check', {
          projectId,
          mechanismId: 'scope',
          mode: 'free-ground',
          driveReaction: 'external-world',
          direction: 'reverse',
          durationSec: 65,
          minimumInputTurns: 6,
          background: false,
        });
        assert.deepEqual(actualRequest, {
          mode: 'free-ground',
          driveReaction: 'external-world',
          direction: 'reverse',
          durationSec: 65,
          minimumInputTurns: 6,
        });
        if (kind === 'request') {
          assert.equal(result.status, 'completed');
          assert.equal(
            result.result?.status,
            'passed',
            'only a mock transport-envelope acceptance, not a physical proof',
          );
        } else {
          assert.equal(result.status, 'failed');
          assert.equal(
            result.error!.code,
            kind === 'world' ? 'MECHANISM_PHYSICS_COVERAGE_MISSING' : 'MECHANISM_PHYSICS_SOURCE_MISMATCH',
          );
        }
        assert.equal(JSON.stringify(engine.state), before);
      } finally {
        service.dispose();
      }
    }
  },
);

test('MCP and UI never call an empty or accepted-prefix-only ground trajectory complete', async () => {
  for (const acceptedTicks of [0, 10]) {
    const { engine, projectId } = await serviceFixture();
    const runner: MechanismPhysicsRunner = async (project, _id, request) => {
      const report = await envelope(project, request);
      report.status = 'incomplete';
      report.freeWorldFrameSupport = 'not-validated';
      for (const { physical: p } of report.directions) {
        p.status = 'incomplete';
        p.steps =
          p.groundCertifiedIntervals =
          p.materialCertifiedIntervals =
          p.singleStepEnergyCertifiedIntervals =
          p.trajectoryWorkCertifiedIntervals =
            acceptedTicks;
        p.simulatedSeconds = acceptedTicks / 2000;
        p.inputTurns = 0;
        p.problem = {
          code: 'SINGLE_STEP_ENERGY_BUDGET',
          message: 'Unaccepted next step',
          timeSec: p.simulatedSeconds,
        };
      }
      return report;
    };
    const service = createMechanismPhysicsService(engine, () => {}, runner);
    try {
      const result = await service.execute('kap_mechanism_physics_check', {
        projectId,
        mechanismId: 'scope',
        mode: 'free-ground',
        direction: 'forward',
        durationSec: 1,
        background: false,
      });
      assert.equal(result.status, 'completed');
      assert.equal(result.result?.status, 'incomplete');
      assert.equal(result.result?.directions[0].trajectoryCertification, 'incomplete');
      const queried = await service.execute('kap_mechanism_physics_status', {
        projectId,
        jobId: result.jobId,
        includeReport: true,
      });
      assert.equal(queried.result?.directions[0].trajectoryCertification, 'incomplete');
      const html = mechanismPhysicsHTML(queried.report!, engine.getProject(projectId));
      assert.match(html, /请求区间未完成/);
      assert.doesNotMatch(html, /请求区间材料已覆盖/);
      assert.match(html, /该步未被接受/);
      assert.match(html, new RegExp(`${(acceptedTicks / 2000).toFixed(3)} / 1.000`));
    } finally {
      service.dispose();
    }
  }
  const project = projectFixture();
  const p = physical(project, 'forward');
  assert.equal(hasCompleteGroundPhysicsInterval(p), true);
  for (const field of [
    'groundCertifiedIntervals',
    'materialCertifiedIntervals',
    'singleStepEnergyCertifiedIntervals',
    'trajectoryWorkCertifiedIntervals',
  ] as const) {
    const copy = structuredClone(p);
    copy[field]--;
    assert.equal(hasCompleteGroundPhysicsInterval(copy), false);
  }
});
