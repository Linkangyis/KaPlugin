import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import type { Part, Project, Vec3 } from '../src/core/types';
import { EditorEngine } from '../src/core/engine';
import { partQuaternion } from '../src/core/geometry';
import { createGearMechanismDemo } from '../src/io/gear-demo';
import { inspectMechanismMotion } from '../src/mechanics/motion-inspection';
import { prepareIsolatedMechanismRuntime, type MechanismPartPose } from '../src/mechanics/runtime';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

let fixture: Promise<Project> | undefined;
async function demo(): Promise<Project> {
  fixture ??= (async () => {
    const engine = new EditorEngine();
    const result = await createGearMechanismDemo(engine);
    return engine.getProject(result.projectId);
  })();
  return JSON.parse(JSON.stringify(await fixture));
}
const id = (project: Project) => project.mechanics!.mechanisms[0].id;
const posePoint = (part: Part, pose: MechanismPartPose, local: Vec3) =>
  new THREE.Vector3(...local)
    .applyQuaternion(new THREE.Quaternion(...pose.quaternion))
    .add(new THREE.Vector3(...pose.position));
const obstacle = (project: Project, position: Vec3): Part => ({
  ...project.parts[0],
  id: 'test-thin-obstacle',
  code: 'OBSTACLE',
  name: '真实薄障碍板',
  outline: [
    [-0.025, -0.025],
    [0.025, -0.025],
    [0.025, 0.025],
    [-0.025, 0.025],
  ],
  holes: [],
  position,
  rotation: [0, 0, 0],
  thickness: 0.1,
  moduleId: null,
});

test('all 107 actual boards certify both entire six-input-turn cycles using continuous geometry and real holes', async () => {
  const project = await demo();
  const before = JSON.stringify(project);
  const result = await inspectMechanismMotion(project, id(project));
  assert.equal(project.parts.length, 107);
  assert.equal(result.status, 'passed', result.reason);
  assert.equal(result.completeCycleCertified, true);
  assert.equal(result.inputTurnsPerCycle, '6');
  assert.deepEqual(result.directions, ['forward', 'reverse']);
  assert.equal(result.checkedPairCount, result.consideredPairCount);
  assert.equal(result.consideredPairCount, 5481);
  assert.equal(result.proofs.unresolved, 0);
  assert.equal(result.proofs['tooth-symmetry-interval'], 2);
  assert.ok(result.proofs['real-pivot-hole'] >= 18);
  assert.equal(result.proofs['slider-range-plane'], 2);
  assert.ok(result.visitedIntervals > result.certifiedIntervals);
  assert.ok(result.certifiedIntervals > 0);
  assert.ok(
    result.pairs
      .filter((p) => p.proof === 'tooth-symmetry-interval')
      .every((p) => p.guaranteedGapMm! > 0.001),
  );
  assert.equal(JSON.stringify(project), before);
  assert.deepEqual(result.affectedPartIds, []);
  assert.match(result.scope, /不证明力矩/);
});

test('arbitrary common 3D placement preserves invariant slabs and complete cycle proofs', async () => {
  const project = await demo();
  const placement = partQuaternion({ rotation: [47, 17, -29] });
  const translation = new THREE.Vector3(100, -20, 40);
  for (const part of project.parts) {
    part.position = new THREE.Vector3(...part.position)
      .applyQuaternion(placement)
      .add(translation)
      .toArray() as Vec3;
    const q = placement.clone().multiply(partQuaternion(part));
    const euler = new THREE.Euler().setFromQuaternion(q, 'XYZ');
    part.rotation = [euler.x, euler.y, euler.z].map(THREE.MathUtils.radToDeg) as Vec3;
  }
  const before = JSON.stringify(project);
  const result = await inspectMechanismMotion(project, id(project));
  assert.equal(result.status, 'passed', result.reason);
  assert.equal(result.completeCycleCertified, true);
  assert.equal(JSON.stringify(project), before);
  assert.equal(result.proofs['tooth-symmetry-interval'], 2);
  assert.equal(result.proofs.unresolved, 0);
});

test('an actual obstacle at an interior crank phase fails despite clear full-period endpoints', async () => {
  const project = await demo();
  const angle = 0.43123 * 2 * Math.PI;
  const block = obstacle(project, [60 + 10 * Math.cos(angle), 78 + 10 * Math.sin(angle), 46.5]);
  project.parts.push(block);
  const result = await inspectMechanismMotion(project, id(project), { direction: 'forward' });
  assert.equal(result.status, 'failed', result.reason);
  assert.equal(result.completeCycleCertified, false);
  const pair = result.pairs.find((p) => p.partIds.includes(block.id) && p.witness)!;
  assert.ok(pair);
  assert.ok(pair.witness!.inputAngleRad > 0);
  assert.ok(pair.witness!.inputAngleRad < 12 * Math.PI);
  assert.ok(result.affectedPartIds.includes(block.id));
  assert.ok(pair.witness!.intersectionAreaMm2! > 0);
});

test('even explicitly glued rigid members cannot bypass initial material penetration', async () => {
  const project = await demo();
  const block = obstacle(project, [60, 78, 0]);
  project.parts.push(block);
  const result = await inspectMechanismMotion(project, id(project));
  assert.equal(result.status, 'failed');
  assert.equal(result.completeCycleCertified, false);
  assert.match(result.reason!, /初态/);
  assert.ok(result.affectedPartIds.includes(block.id));
  assert.ok(result.pairs.some((p) => p.witness?.inputAngleRad === 0 && p.witness.penetrationMm! > 0));
});

test('a declared mesh with a physically wrong tooth phase still fails real material overlap', async () => {
  const project = await demo();
  const data = project.mechanics!;
  const gear = data.gears.find((gear) => gear.parameters.teeth === 40)!;
  const shaft = data.shafts.find((shaft) => shaft.id === gear.shaftId)!;
  const body = data.bodies.find((body) => body.id === shaft.bodyId)!;
  const axis = new THREE.Vector3(-20, 78, 0);
  const change = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 40);
  for (const part of project.parts.filter((part) => body.partIds.includes(part.id))) {
    part.position = new THREE.Vector3(...part.position)
      .sub(axis)
      .applyQuaternion(change)
      .add(axis)
      .toArray() as Vec3;
    const q = change.clone().multiply(partQuaternion(part));
    const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
    part.rotation = [e.x, e.y, e.z].map(THREE.MathUtils.radToDeg) as Vec3;
  }
  for (const onShaft of data.gears.filter((gear) => gear.shaftId === shaft.id)) {
    onShaft.phaseRad -= Math.PI / 40;
  }
  for (const mesh of data.meshes) {
    const a = data.gears.find((g) => g.id === mesh.gearAId)!;
    const b = data.gears.find((g) => g.id === mesh.gearBId)!;
    mesh.phaseSumRad = a.parameters.teeth * a.phaseRad + b.parameters.teeth * b.phaseRad;
  }
  const result = await inspectMechanismMotion(project, id(project));
  assert.equal(result.status, 'failed', result.reason);
  assert.equal(result.completeCycleCertified, false);
  assert.match(result.reason!, /初态/);
  assert.ok(result.affectedPartIds.includes(gear.partId));
});

test('explicit interval exhaustion cannot turn clear endpoints into a passed trajectory', async () => {
  const project = await demo();
  const result = await inspectMechanismMotion(project, id(project), { maximumIntervals: 1 });
  assert.equal(result.status, 'incomplete');
  assert.equal(result.completeCycleCertified, false);
  assert.ok(result.checkedPairCount < result.consideredPairCount);
  assert.equal(result.visitedIntervals, 1);
  assert.ok(result.pairs.some((p) => p.proof === 'unresolved'));
  assert.match(result.reason!, /全部区间|预算/);
});

test('cancellation before and during actual checking retains incomplete coverage', async () => {
  const project = await demo();
  const before = await inspectMechanismMotion(project, id(project), { cancelled: () => true });
  assert.equal(before.status, 'cancelled');
  assert.equal(before.completeCycleCertified, false);
  assert.equal(before.checkedPairCount, 0);
  let cancelled = false;
  const during = await inspectMechanismMotion(project, id(project), {
    cancelled: () => cancelled,
    onProgress: (ratio) => {
      if (ratio > 0.5) {
        cancelled = true;
      }
    },
  });
  assert.equal(during.status, 'cancelled');
  assert.equal(during.completeCycleCertified, false);
  assert.ok(during.checkedPairCount < during.consideredPairCount);
  cancelled = false;
  const final = await inspectMechanismMotion(project, id(project), {
    cancelled: () => cancelled,
    onProgress: (ratio) => {
      if (ratio === 1) {
        cancelled = true;
      }
    },
  });
  assert.equal(final.status, 'cancelled');
  assert.equal(final.completeCycleCertified, false);
  assert.equal(final.checkedPairCount, final.consideredPairCount);
});

test('a visibly small but real shaft or guide tilt cannot receive a false invariant-slab certificate', async () => {
  const project = await demo();
  const shaft = project.mechanics!.shafts[2];
  shaft.axis.axisUnit = [0, Math.sin(0.001), Math.cos(0.001)];
  const output = await inspectMechanismMotion(project, id(project));
  assert.equal(output.status, 'incomplete');
  assert.equal(output.completeCycleCertified, false);
  assert.match(output.reason!, /轴线不平行/);
  const other = await demo();
  const guide = other.mechanics!.motionJoints.find((joint) => joint.type === 'prismatic')!;
  if (guide.type !== 'prismatic') {
    throw new Error('fixture');
  }
  guide.axisAUnit = [Math.cos(0.001), -Math.sin(0.001), 0];
  guide.axisBUnit = [Math.cos(0.001), 0, Math.sin(0.001)];
  const tilted = await inspectMechanismMotion(other, id(other));
  assert.equal(tilted.status, 'incomplete');
  assert.equal(tilted.completeCycleCertified, false);
  assert.match(tilted.reason!, /转动平面/);
});

test('pin limits are checked across interior rod angles even though full-period endpoints coincide', async () => {
  const project = await demo();
  const linkage = project.mechanics!.sliderCranks[0];
  const joint = project.mechanics!.motionJoints.find((joint) => joint.id === linkage.sliderPinJointId)!;
  if (joint.type !== 'revolute') {
    throw new Error('fixture');
  }
  joint.limitsRad = [-0.05, 0.05];
  const runtime = await prepareIsolatedMechanismRuntime(project, id(project));
  try {
    runtime.sampleAtInputAngle(0);
    runtime.sampleAtInputAngle(12 * Math.PI);
    const limits = runtime.certifyAngularLimits(0, 12 * Math.PI);
    const pin = limits.constraints.find((item) => item.jointId === joint.id)!;
    assert.equal(limits.status, 'incomplete');
    assert.equal(pin.certified, false);
    assert.ok(pin.boundedRelativeAngleRad[0] < -0.25);
    assert.ok(pin.boundedRelativeAngleRad[1] > 0.25);
  } finally {
    runtime.dispose();
  }
  const result = await inspectMechanismMotion(project, id(project));
  assert.equal(result.status, 'incomplete');
  assert.equal(result.completeCycleCertified, false);
  assert.match(result.reason!, /限位/);
});

test('derived motion envelopes and point derivative bounds contain every true board vertex over both cycles', async () => {
  const project = await demo();
  const before = JSON.stringify(project);
  const runtime = await prepareIsolatedMechanismRuntime(project, id(project));
  try {
    const motions = runtime.describeMotion();
    const parts = new Map(project.parts.map((p) => [p.id, p]));
    assert.equal(motions.length, 107);
    assert.equal(Object.isFrozen(motions), true);
    assert.equal(runtime.describePivots().length, 5);
    assert.throws(() => {
      motions[0].completeCycleBoundsWorldMm.min[0] = 123;
    }, TypeError);
    for (const input of [-1, 1]) {
      for (let i = 0; i <= 120; i++) {
        const theta = (input * 12 * Math.PI * i) / 120;
        const h = 1e-4;
        const state = runtime.sampleAtInputAngle(theta);
        const plus = runtime.sampleAtInputAngle(theta + h);
        const minus = runtime.sampleAtInputAngle(theta - h);
        for (const motion of motions) {
          const part = parts.get(motion.partId)!;
          const pose = state.poses.get(part.id)!;
          const point = new THREE.Vector3();
          const orientation = new THREE.Quaternion(...pose.quaternion);
          const origin = new THREE.Vector3(...pose.position);
          const normal = new THREE.Vector3(...motion.axisUnit);
          for (const [x, y] of part.outline) {
            for (const z of [-part.thickness / 2, part.thickness / 2]) {
              point.set(x, y, z).applyQuaternion(orientation).add(origin);
              point
                .toArray()
                .forEach((v, axis) =>
                  assert.ok(
                    v >= motion.completeCycleBoundsWorldMm.min[axis] - 1e-8 &&
                      v <= motion.completeCycleBoundsWorldMm.max[axis] + 1e-8,
                  ),
                );
              const axial = point.dot(normal);
              assert.ok(axial >= motion.axialRangeMm[0] - 1e-8 && axial <= motion.axialRangeMm[1] + 1e-8);
            }
          }
          const local: Vec3 = [...part.outline[0], part.thickness / 2];
          const p = posePoint(part, pose, local);
          const a = posePoint(part, plus.poses.get(part.id)!, local);
          const b = posePoint(part, minus.poses.get(part.id)!, local);
          const speed = a.clone().sub(b).length() / (2 * h);
          const acceleration = a.clone().add(b).addScaledVector(p, -2).length() / (h * h);
          assert.ok(speed <= motion.maximumPointSpeedMmPerInputRad + 1e-7, `${part.name} speed`);
          assert.ok(
            acceleration <= motion.maximumPointAccelerationMmPerInputRad2 + 1e-4,
            `${part.name} acceleration ${acceleration}`,
          );
        }
      }
    }
    assert.equal(JSON.stringify(project), before);
  } finally {
    runtime.dispose();
  }
});

test(
  'real Edge certifies the saved Node project through both full cycles without source writes or browser errors',
  {},
  async () => {
    const project = await demo();
    const server = await startBrowserTestServer(
      'mechanism-motion',
      '/__mechanism_motion',
      '<!doctype html><html><body>mechanism motion proof</body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addInitScript('window.__name = value => value;');
      await page.goto(server.url);
      const result = await page.evaluate(async (project) => {
        const modulePath = '/src/mechanics/motion-inspection.ts';
        const module = await import(modulePath);
        const before = JSON.stringify(project);
        const report = await module.inspectMechanismMotion(project, project.mechanics!.mechanisms[0].id);
        return { report, unchanged: before === JSON.stringify(project) };
      }, project);
      assert.deepEqual(errors, []);
      assert.equal(result.unchanged, true);
      assert.equal(result.report.status, 'passed', result.report.reason);
      assert.equal(result.report.completeCycleCertified, true);
      assert.equal(result.report.inputTurnsPerCycle, '6');
      assert.equal(result.report.checkedPairCount, 5481);
      assert.equal(result.report.proofs.unresolved, 0);
      assert.equal(result.report.proofs['tooth-symmetry-interval'], 2);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
