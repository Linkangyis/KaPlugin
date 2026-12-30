import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileFourBar,
  sampleFourBar,
  certifyFourBarInputRange,
  FourBarError,
  type FourBarDefinition,
} from '../src/mechanics/purefourbar';
const near = (a: number, b: number, epsilon = 1e-8) => assert.ok(Math.abs(a - b) <= epsilon, `${a} != ${b}`);
const cross = (a: [number, number], b: [number, number]) => a[0] * b[1] - a[1] * b[0];
const fixture = (branch: FourBarDefinition['branch'] = 'positive'): FourBarDefinition => ({
  groundLengthMm: 40,
  inputLengthMm: 10,
  couplerLengthMm: 40,
  outputLengthMm: 30,
  initialInputAngleRad: 0.2,
  inputAngleRangeRad: [0.2, 0.2 + 2 * Math.PI],
  branch,
});
test('both four-bar branches close every pin throughout ten signed revolutions with exact phase, speed and source preservation', () => {
  for (const branch of ['positive', 'negative'] as const) {
    const source = fixture(branch);
    const before = JSON.stringify(source);
    const p = compileFourBar(source);
    assert.equal(p.fullPoseRepeatInputTurns, '1');
    assert.equal(p.inputWorkingRangeRad, null);
    for (const sign of [-1, 1]) {
      for (let i = 0; i <= 5000; i++) {
        const angle = (sign * 20 * Math.PI * i) / 5000;
        const s = sampleFourBar(p, angle, sign * 2 * Math.PI);
        const B = s.inputPinMm;
        const C = s.outputPinMm;
        near(Math.hypot(...B), 10);
        near(Math.hypot(C[0] - B[0], C[1] - B[1]), 40);
        near(Math.hypot(C[0] - 40, C[1]), 30);
        assert.equal(
          Math.sign(cross([40 - B[0], -B[1]], [C[0] - B[0], C[1] - B[1]])),
          branch === 'positive' ? 1 : -1,
        );
        assert.ok(Math.hypot(...s.outputPinDerivativeMmPerRad) <= p.maximumCouplerPinSpeedMmPerInputRad);
        assert.ok(
          Math.abs(s.couplerAngularVelocityRadPerSec / (sign * 2 * Math.PI)) <=
            p.maximumCouplerAngularSpeedPerInputRad,
        );
        if (i % 50 === 0) {
          const h = 1e-5;
          const lo = sampleFourBar(p, angle - h);
          const hi = sampleFourBar(p, angle + h);
          for (const j of [0, 1]) {
            near((hi.outputPinMm[j] - lo.outputPinMm[j]) / (2 * h), s.outputPinDerivativeMmPerRad[j], 2e-7);
          }
          near(
            ((hi.couplerAngleRad - lo.couplerAngleRad) / (2 * h)) * sign * 2 * Math.PI,
            s.couplerAngularVelocityRadPerSec,
            3e-7,
          );
          near(
            ((hi.outputAngleRad - lo.outputAngleRad) / (2 * h)) * sign * 2 * Math.PI,
            s.outputAngularVelocityRadPerSec,
            3e-7,
          );
        }
      }
    }
    assert.equal(JSON.stringify(source), before);
    assert.equal(certifyFourBarInputRange(p, -20 * Math.PI, 20 * Math.PI).status, 'passed');
  }
});
test('double-crank retains unwrapped output/coupler winding; finite rocker range never becomes a fabricated cycle', () => {
  const p = compileFourBar({
    ...fixture(),
    groundLengthMm: 10,
    inputLengthMm: 30,
    couplerLengthMm: 30,
    outputLengthMm: 20,
  });
  for (const sign of [-1, 1]) {
    const s = sampleFourBar(p, sign * 20 * Math.PI);
    near(s.couplerAngleDeltaRad, sign * 20 * Math.PI);
    near(s.outputAngleDeltaRad, sign * 20 * Math.PI);
  }
  const bounded = compileFourBar({
    ...fixture(),
    inputLengthMm: 30,
    couplerLengthMm: 15,
    outputLengthMm: 20,
    initialInputAngleRad: 0,
    inputAngleRangeRad: [-0.6, 0.6],
  });
  assert.equal(bounded.fullPoseRepeatInputTurns, null);
  assert.deepEqual(bounded.inputWorkingRangeRad, [-0.6, 0.6]);
  assert.equal(certifyFourBarInputRange(bounded, -0.6, 0.6).status, 'passed');
  assert.equal(certifyFourBarInputRange(bounded, -0.61, 0.6).status, 'incomplete');
  assert.throws(() => sampleFourBar(bounded, 0.61), { code: 'range' });
});
test('whole-range reach rejects a middle dead zone even with legal endpoints, and rejects toggles, ambiguous pivots and nonfinite derived values', () => {
  assert.throws(
    () =>
      compileFourBar({
        ...fixture(),
        inputLengthMm: 30,
        couplerLengthMm: 15,
        outputLengthMm: 20,
        initialInputAngleRad: 0,
        inputAngleRangeRad: [0, 2 * Math.PI],
      }),
    { code: 'unreachable' },
  );
  assert.throws(
    () =>
      compileFourBar({
        ...fixture(),
        groundLengthMm: 40,
        inputLengthMm: 10,
        couplerLengthMm: 30,
        outputLengthMm: 20,
      }),
    { code: 'unreachable' },
  );
  assert.throws(() => compileFourBar({ ...fixture(), inputLengthMm: 40 }), { code: 'unreachable' });
  assert.throws(() => compileFourBar({ ...fixture(), groundLengthMm: 0 }), { code: 'invalid-parameter' });
  assert.throws(() => compileFourBar({ ...fixture(), inputAngleRangeRad: undefined as any }), {
    code: 'invalid-parameter',
  });
  assert.throws(
    () =>
      compileFourBar({
        ...fixture(),
        groundLengthMm: 4e307,
        inputLengthMm: 1e307,
        couplerLengthMm: 4e307,
        outputLengthMm: 3e307,
      }),
    FourBarError,
  );
  const p = compileFourBar(fixture());
  assert.throws(() => sampleFourBar(p, Infinity), FourBarError);
});
