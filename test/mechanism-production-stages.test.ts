import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { getG2DesignPrototype } from '../src/io/g2-demo';
import {
  checkMechanismProduction,
  mechanismProductionStages,
  aggregateMechanismProductionStage,
  type MechanismProductionRow,
  type MechanismProductionReport,
} from '../src/mechanics/production-check';

const construction = () => ({
  projectId: 'p',
  revision: 1,
  mechanismId: 'm',
  status: 'passed',
  diagnostics: [],
  evidence: [{ check: 'body-glue', entityId: 'b', status: 'passed', partIds: ['real-part'], details: {} }],
  elapsedMs: 1,
  scope: 'Actual report formatting fixture; no production pass.',
});
const row = (overrides: Record<string, unknown> = {}): MechanismProductionRow => ({
  mechanismId: 'm',
  name: '机构 <script>',
  sourcePartIds: ['real-part'],
  requiredInputTurns: 0,
  construction: construction() as any,
  physics: null,
  ...overrides,
});

test('construction, finite motion and loaded state preserve failed/incomplete/skipped instead of a visual pass', () => {
  const failed = row({
    construction: {
      ...construction(),
      status: 'failed',
      evidence: [{ ...construction().evidence[0], status: 'failed' }],
    },
  });
  assert.deepEqual(mechanismProductionStages(failed), {
    construction: 'failed',
    motion: 'skipped',
    physics: 'skipped',
  });
  const partial = row({
    construction: {
      ...construction(),
      status: 'incomplete',
      motion: { status: 'incomplete', completeCycleCertified: false },
    },
    physicsReason: 'No load after incomplete motion',
  });
  assert.deepEqual(mechanismProductionStages(partial), {
    construction: 'passed',
    motion: 'incomplete',
    physics: 'skipped',
  });
  const finite = row({
    construction: {
      ...construction(),
      g2: {
        status: 'passed',
        completeWorkingRangeCertified: true,
        completeCycleCertified: false,
        inputRangeRad: [-0.5, 0.5],
      },
    },
    physicsStatus: 'incomplete',
    physicsReason: 'Unavailable load backend',
  });
  assert.deepEqual(mechanismProductionStages(finite), {
    construction: 'passed',
    motion: 'passed',
    physics: 'incomplete',
  });
  const stale = row({
    construction: {
      ...finite.construction!,
      status: 'incomplete',
      diagnostics: [{ severity: 'warning', code: 'G2_SOURCE_CHANGED', message: 'Source changed' }],
    },
  });
  assert.equal(mechanismProductionStages(stale).construction, 'incomplete');
  assert.equal(mechanismProductionStages(stale).motion, 'incomplete');
  const report = { checks: [finite, failed] } as MechanismProductionReport;
  assert.equal(aggregateMechanismProductionStage(report, 'construction'), 'failed');
  assert.equal(aggregateMechanismProductionStage(report, 'motion'), 'incomplete');
  assert.equal(aggregateMechanismProductionStage(report, 'physics'), 'incomplete');
  const falsePhysical = row({
    physics: { status: 'passed' },
    physicsStatus: 'incomplete',
    physicsReason: 'Full interval coverage missing',
  });
  assert.equal(mechanismProductionStages(falsePhysical).physics, 'incomplete');
});

test(
  'actual unsupported rack still receives original construction and complete finite-range checks, and broken supports cannot pass',
  {},
  async () => {
    const project = await getG2DesignPrototype('rack');
    const before = JSON.stringify(project);
    const report = await checkMechanismProduction(project);
    assert.equal(report.status, 'incomplete');
    assert.equal(report.checks.length, 1);
    assert.equal(report.checks[0].construction?.status, 'passed');
    assert.equal(report.checks[0].construction?.g2?.completeWorkingRangeCertified, true);
    assert.equal(report.checks[0].physics, null);
    assert.deepEqual(mechanismProductionStages(report.checks[0]), {
      construction: 'passed',
      motion: 'passed',
      physics: 'incomplete',
    });
    assert.ok(report.diagnostics.some((d) => d.code === 'MECHANISM_LOAD_CHECK_UNAVAILABLE'));
    assert.equal(JSON.stringify(project), before);
    const broken = structuredClone(project);
    const bearing = broken.mechanics!.motionJoints.find((j) => j.type === 'revolute')!;
    if (bearing.type !== 'revolute') {
      throw new Error('Actual bearing absent');
    }
    broken.parts.find((p) => p.id === bearing.bearingSeats[0].supportPartId)!.holes = [];
    const bad = await checkMechanismProduction(broken);
    assert.notEqual(bad.status, 'passed');
    assert.ok(bad.checks[0].construction);
    assert.notEqual(mechanismProductionStages(bad.checks[0]).construction, 'passed');
    assert.equal(bad.checks[0].physics, null);
    assert.equal(mechanismProductionStages(bad.checks[0]).physics, 'skipped');
    await mkdir('tmp/mechanism-production-stages', { recursive: true });
    await writeFile(
      'tmp/mechanism-production-stages/actual-rack.json',
      JSON.stringify(
        {
          partCount: project.parts.length,
          status: report.status,
          stages: mechanismProductionStages(report.checks[0]),
          constructionStatus: report.checks[0].construction?.status,
          workingRange: report.checks[0].construction?.g2?.inputRangeRad,
          broken: { status: bad.status, stages: mechanismProductionStages(bad.checks[0]) },
        },
        null,
        2,
      ),
    );
  },
);

test('production panel includes per-mechanism construction evidence, motion detail, honest load state and reusable focus targets', async () => {
  await mkdir('tmp/mechanism-production-stages', { recursive: true });
  const path = resolve('tmp/mechanism-production-stages/panel.mjs');
  await build({
    entryPoints: ['src/editor/preflight-panel.ts'],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: path,
    loader: { '.css': 'empty' },
    packages: 'external',
    logLevel: 'silent',
  });
  const { preflightPanelHTML, preflightPartIds } = await import(pathToFileURL(path).href);
  const r = row({
    construction: {
      ...construction(),
      g2: {
        status: 'passed',
        repeatInputTurns: null,
        driveCycleInputTurns: null,
        inputRangeRad: [-0.5, 0.5],
        consideredPairs: 1,
        checkedPairs: 1,
        completeWorkingRangeCertified: true,
        pairs: [],
      },
    },
    physicsStatus: 'incomplete',
    physicsReason: '完整受载后端尚未完成',
  });
  const report = {
    projectId: 'p',
    revision: 1,
    valid: false,
    diagnostics: [
      {
        severity: 'error',
        code: 'MECHANISM_LOAD_CHECK_UNAVAILABLE',
        message: 'Missing load backend',
        mechanismId: 'm',
      },
    ],
    checks: [
      { id: 'mechanism-construction', name: '机构构造与连接', status: 'passed' },
      { id: 'mechanism-motion', name: '完整周期 / 有限行程', status: 'passed' },
      { id: 'physics', name: '机构受载与稳定性', status: 'incomplete' },
    ],
    mechanismPhysics: {
      projectId: 'p',
      revision: 1,
      status: 'incomplete',
      checks: [r],
      diagnostics: [],
      sourcePartIds: ['real-part'],
      sourceDigest: 'fixture',
      scope: 'Fixture only',
      elapsedMs: 1,
    },
  };
  const html = preflightPanelHTML(report);
  assert.match(html, /机构生产检查/);
  assert.match(html, /构造与运动明细/);
  assert.match(html, /实际工作范围/);
  assert.match(html, /真实胶接体/);
  assert.match(html, /受载与稳定性：未完成/);
  assert.match(html, /data-mechanism-focus=/);
  assert.match(html, /机构 &lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /预检通过<\/b>/);
  const project = {
    parts: [{ id: 'real-part' }],
    joints: [],
    steps: [],
    modules: [],
    mechanics: { mechanisms: [{ id: 'm', bodyIds: ['b'] }], bodies: [{ id: 'b', partIds: ['real-part'] }] },
  };
  assert.deepEqual(preflightPartIds(report, 0, project), ['real-part']);
  const ordinary = preflightPanelHTML({
    projectId: 'p',
    revision: 1,
    valid: false,
    diagnostics: [],
    checks: [{ id: 'physics', name: '重力稳定性', status: 'skipped' }],
  });
  assert.match(ordinary, /重力稳定性/);
  assert.doesNotMatch(ordinary, /机构生产检查/);
});
