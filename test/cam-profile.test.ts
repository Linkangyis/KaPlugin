import test from 'node:test';
import assert from 'node:assert/strict';
import { createPartGeometry, normalizeProfile, signedArea } from '../src/core/geometry';
import {
  generateBoardRollerFollower,
  generateInlineRollerCam,
  sampleInlineRollerCam,
  type InlineRollerCamParameters,
} from '../src/mechanics/cam-profile';
import type { Vec2 } from '../src/core/types';
const TAU = 2 * Math.PI;
const near = (a: number, b: number, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} vs ${b}`);
const parameters: InlineRollerCamParameters = {
  baseRadiusMm: 30,
  liftMm: 10,
  rollerRadiusMm: 6,
  boreDiameterMm: 7.2,
  minimumBridgeMm: 2,
};

/** Independent Cartesian construction from the three cycloidal derivatives.
 * Starting P=(r sin theta,r cos theta), normal=(-P'y,P'x)/|P'|. */
function independentPoint(p: Required<InlineRollerCamParameters>, theta: number): Vec2 {
  const q = theta === TAU ? 0 : theta;
  const rise = (p.riseAngleDeg * Math.PI) / 180;
  const high = (p.highDwellAngleDeg * Math.PI) / 180;
  const back = (p.returnAngleDeg * Math.PI) / 180;
  let s = 0;
  let d = 0;
  const move = (u: number, span: number, sign: number, initial: number) => {
    s = initial + sign * p.liftMm * (u / span - Math.sin((TAU * u) / span) / TAU);
    d = ((sign * p.liftMm) / span) * (1 - Math.cos((TAU * u) / span));
  };
  if (q < rise) {
    move(q, rise, 1, 0);
  } else if (q < rise + high) {
    s = p.liftMm;
  } else if (q < rise + high + back) {
    move(q - rise - high, back, -1, p.liftMm);
  }
  const r = p.baseRadiusMm + p.rollerRadiusMm + s;
  const x = r * Math.sin(q);
  const y = r * Math.cos(q);
  const dx = d * Math.sin(q) + r * Math.cos(q);
  const dy = d * Math.cos(q) - r * Math.sin(q);
  const speed = Math.hypot(dx, dy);
  return [x + (p.rollerRadiusMm * dy) / speed, y - (p.rollerRadiusMm * dx) / speed];
}
const distanceToSegment = (p: Vec2, a: Vec2, b: Vec2) => {
  const x = b[0] - a[0];
  const y = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / (x * x + y * y)));
  return Math.hypot(p[0] - a[0] - t * x, p[1] - a[1] - t * y);
};

test('凸轮真法线偏置/孔/板厚与滚轮从动板件匹配，解析全周期界不含隐藏弹簧', () => {
  const cam = generateInlineRollerCam(parameters);
  assert.equal(cam.geometryCertification.status, 'passed');
  assert.ok(cam.metrics.certifiedMaxChordErrorMm <= 0.01);
  assert.ok(cam.metrics.minimumOffsetRegularity > 0);
  assert.ok(cam.metrics.minimumConvexityNumeratorBoundMm2 > 0);
  assert.ok(cam.metrics.minimumPitchCurvatureRadiusBoundMm > parameters.rollerRadiusMm);
  assert.ok(cam.metrics.boreLigamentBoundMm > 2);
  assert.equal(cam.holes.length, 1);
  assert.deepEqual(normalizeProfile(cam), { outline: cam.outline, holes: cam.holes });
  assert.ok(signedArea(cam.outline) > 0);
  cam.outline.forEach((a, i) => {
    const b = cam.outline[(i + 1) % cam.outline.length];
    const c = cam.outline[(i + 2) % cam.outline.length];
    assert.ok(
      (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) > 0,
      'certified actual cam polygon must be strictly convex',
    );
  });
  const g = createPartGeometry({ ...cam, thickness: 3 });
  g.computeBoundingBox();
  near(g.boundingBox!.min.z, -1.5);
  near(g.boundingBox!.max.z, 1.5);
  g.dispose();
  assert.ok(cam.diagnostics.some((d) => d.code === 'CAM_FORCE_CLOSURE_UNPROVEN'));
  const follower = generateBoardRollerFollower({
    rollerRadiusMm: 6,
    pinHoleDiameterMm: 7.2,
    minimumBridgeMm: 2,
  });
  assert.equal(follower.interfaces.attachment, 'revolute-board-journal');
  assert.equal(follower.interfaces.requiresSeparateBoardLayers, true);
  assert.equal(follower.roller.holes.length, 1);
  assert.equal(follower.carriage.holes.length, 1);
  for (const profile of [follower.roller, follower.carriage]) {
    assert.deepEqual(normalizeProfile(profile), profile);
    const geometry = createPartGeometry({ ...profile, thickness: 3 });
    geometry.dispose();
  }
});

test('独立曲线遍历验证每段解析C″误差界，整周期压力/曲率界覆盖实际连续曲线', () => {
  const cam = generateInlineRollerCam(parameters);
  for (const s of cam.segments) {
    const n = s.endIndex === 0 ? cam.nominalOutline.length - s.startIndex : s.endIndex - s.startIndex;
    for (let i = 0; i < n; i++) {
      for (let f = 0; f <= 1; f += 0.125) {
        const angle = s.angleStartRad + ((s.angleEndRad - s.angleStartRad) * (i + f)) / n;
        const a = cam.nominalOutline[(s.startIndex + i) % cam.nominalOutline.length];
        const b = cam.nominalOutline[(s.startIndex + i + 1) % cam.nominalOutline.length];
        assert.ok(
          distanceToSegment(independentPoint(cam.parameters, angle), a, b) <= s.certifiedChordErrorMm + 1e-10,
        );
      }
    }
  }
  for (let i = 0; i < 2000; i++) {
    const angle = (TAU * i) / 2000;
    const s = sampleInlineRollerCam(cam, angle);
    assert.ok(s.pressureAngleDeg <= cam.metrics.certifiedMaximumPressureAngleDeg + 1e-10);
    assert.ok(s.pitchCurvaturePerMm > 0);
    assert.ok(1 / s.pitchCurvaturePerMm >= cam.metrics.minimumPitchCurvatureRadiusBoundMm - 1e-10);
    // Exact contact point, after the cam's physical CCW rotation, remains one
    // real roller radius from its prescribed world center for the entire cycle.
    const [x, y] = s.camContactLocalMm;
    const contact: Vec2 = [
      x * Math.cos(angle) - y * Math.sin(angle),
      x * Math.sin(angle) + y * Math.cos(angle),
    ];
    near(Math.hypot(contact[0], contact[1] - s.rollerCenterWorldMm[1]), 6);
  }
});

test('cycloidal升/停/回/停在所有衔接保持位移/速度/加速度连续，零升程退化为真实基圆', () => {
  const cam = generateInlineRollerCam(parameters);
  const p = cam.parameters;
  for (const angle of [
    0,
    p.riseAngleDeg,
    p.riseAngleDeg + p.highDwellAngleDeg,
    p.riseAngleDeg + p.highDwellAngleDeg + p.returnAngleDeg,
  ].map((a) => (a * Math.PI) / 180)) {
    const before = sampleInlineRollerCam(cam, angle - 1e-7);
    const after = sampleInlineRollerCam(cam, angle + 1e-7);
    near(before.liftMm, after.liftMm, 1e-9);
    near(before.derivativeMmPerRad, after.derivativeMmPerRad, 1e-9);
    near(before.secondDerivativeMmPerRad2, after.secondDerivativeMmPerRad2, 1e-5);
  }
  const circle = generateInlineRollerCam({ ...parameters, liftMm: 0 });
  circle.outline.forEach((v) => near(Math.hypot(...v), 30));
  near(sampleInlineRollerCam(cam, -1).liftMm, sampleInlineRollerCam(cam, TAU - 1).liftMm);
});

test('曲率未证明明确拒绝，压力角保守界超限为未完成，坏孔/采样/角度不能通过', () => {
  assert.throws(
    () => generateInlineRollerCam({ ...parameters, baseRadiusMm: 5, liftMm: 30, boreDiameterMm: 0 }),
    /未证明.*曲率/,
  );
  const pressure = generateInlineRollerCam({ ...parameters, maximumPressureAngleDeg: 5 });
  assert.equal(pressure.geometryCertification.status, 'incomplete');
  assert.ok(pressure.diagnostics.some((d) => d.code === 'CAM_PRESSURE_ANGLE_UNCERTIFIED'));
  assert.throws(() => generateInlineRollerCam({ ...parameters, riseAngleDeg: 90 }), /360/);
  assert.throws(() => generateInlineRollerCam({ ...parameters, boreDiameterMm: 58 }), /材料桥/);
  assert.throws(() => generateInlineRollerCam({ ...parameters, chordToleranceMm: 2 }), /采样误差/);
  assert.throws(() => generateInlineRollerCam({ ...parameters, liftMm: NaN }), /有限/);
  assert.throws(
    () => generateBoardRollerFollower({ rollerRadiusMm: 4, pinHoleDiameterMm: 7.2, minimumBridgeMm: 2 }),
    /材料桥/,
  );
  assert.throws(() => sampleInlineRollerCam(parameters, NaN), /角度必须有限/);
  assert.throws(
    () => sampleInlineRollerCam({ ...parameters, baseRadiusMm: 1e308, rollerRadiusMm: 1e308 }, 0),
    /有限范围/,
  );
  assert.throws(
    () => sampleInlineRollerCam({ ...parameters, baseRadiusMm: 1e120, rollerRadiusMm: 1e120 }, 0),
    /有限范围/,
  );
});
