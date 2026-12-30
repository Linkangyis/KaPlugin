import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileCamFollower,
  sampleCamFollower,
  releaseCamFollower,
} from '../src/mechanics/inline-cam-kinematics';
const near = (a: number, b: number, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} != ${b}`);
const parameters = { baseRadiusMm: 30, liftMm: 10, rollerRadiusMm: 6 };
test('cam no-slip follows real tangential velocities throughout signed cycles, preserving nominal phase and an explicit integral error bound', () => {
  const source = { ...parameters };
  const before = JSON.stringify(source);
  const p = compileCamFollower(source, 0.2, 0.4);
  assert.equal(p.driveCycleInputTurns, '1');
  assert.equal(p.fullPoseRepeatInputTurns, null);
  assert.ok(p.rollerSpinIntegrationErrorBoundRadPerCycle <= 1e-7);
  for (const sign of [-1, 1]) {
    for (let i = 0; i <= 720; i++) {
      const angle = (sign * Math.PI * 2 * i) / 720;
      const omega = sign * 2;
      const s = sampleCamFollower(p, angle, omega);
      const theta = s.cam.angleRad;
      const n = s.cam.contactNormalLocalUnit;
      const C = s.cam.camContactLocalMm;
      const nx = Math.cos(theta) * n[0] - Math.sin(theta) * n[1];
      const ny = Math.sin(theta) * n[0] + Math.cos(theta) * n[1];
      const cx = Math.cos(theta) * C[0] - Math.sin(theta) * C[1];
      const cy = Math.sin(theta) * C[0] + Math.cos(theta) * C[1];
      const tx = -ny;
      const ty = nx;
      const camTangent = -cy * omega * tx + cx * omega * ty;
      const rollerTangent =
        s.followerVelocityMmPerSec * ty - parameters.rollerRadiusMm * s.rollerAngularVelocityRadPerSec;
      near(camTangent, rollerTangent, 1e-10);
      assert.ok(s.rollerSpinErrorBoundRad < 5e-7);
      if (i % 30 === 0) {
        const h = 1e-4;
        const lo = sampleCamFollower(p, angle - h);
        const hi = sampleCamFollower(p, angle + h);
        near(
          ((hi.rollerAngleRad - lo.rollerAngleRad) / (2 * h)) * omega,
          s.rollerAngularVelocityRadPerSec,
          2e-5,
        );
      }
    }
  }
  const forward = sampleCamFollower(p, Math.PI * 2);
  const reverse = sampleCamFollower(p, -Math.PI * 2);
  near(forward.rollerAngleDeltaRad, -reverse.rollerAngleDeltaRad, 1e-9);
  assert.ok(
    Math.abs(
      forward.rollerAngleDeltaRad / (2 * Math.PI) - Math.round(forward.rollerAngleDeltaRad / (2 * Math.PI)),
    ) > 0.001,
  );
  assert.equal(JSON.stringify(source), before);
  releaseCamFollower(p);
  assert.throws(() => sampleCamFollower(p, 1), { code: 'G2_RUNTIME_DISPOSED' });
});
test('constant-radius cam has exact analytic roller winding while invalid inputs and unattainable integration budgets reject', () => {
  const p = compileCamFollower({ ...parameters, liftMm: 0 }, 0);
  for (const sign of [-1, 1]) {
    const s = sampleCamFollower(p, sign * 20 * Math.PI, sign * 2);
    near(s.rollerAngleDeltaRad, -sign * 100 * Math.PI, 1e-10);
    near(s.followerDisplacementMm, 0);
    near(s.rollerAngularVelocityRadPerSec, -sign * 10);
  }
  releaseCamFollower(p);
  assert.throws(() => compileCamFollower(parameters, NaN));
  assert.throws(() => compileCamFollower(parameters, 0, 0, 1e-30), { code: 'G2_CAM_INTEGRATION_BUDGET' });
});
