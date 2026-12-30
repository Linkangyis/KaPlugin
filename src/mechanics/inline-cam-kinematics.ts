import {
  generateInlineRollerCam,
  sampleInlineRollerCam,
  type InlineRollerCamParameters,
  type CamMotionSample,
} from './cam-profile';
import { EditorError } from '../core/types';

/** Nominal circular roller under the explicit IDEAL no-slip constraint. Actual
 * cut polygons/shaft support/return closure are separate source/material checks.
 * phi' = 1 - hypot(r,r')/rr follows equality of the tangential contact velocity,
 * not a guessed gear ratio. A cam turn generally does NOT repeat roller phase. */
export interface CompiledCamFollower {
  kind: 'inline-roller-cam-follower';
  model: 'ideal-kinematics';
  parameters: Required<InlineRollerCamParameters>;
  initialCamAngleRad: number;
  initialRollerAngleRad: number;
  driveCycleInputTurns: '1';
  fullPoseRepeatInputTurns: null;
  maximumFollowerSpeedMmPerInputRad: number;
  maximumFollowerAccelerationMmPerInputRad2: number;
  maximumRollerAngularSpeedPerInputRad: number;
  maximumRollerAngularAccelerationPerInputRad2: number;
  rollerSpinIntegrationErrorBoundRadPerCycle: number;
  camGeometryCertification: 'passed' | 'incomplete';
  scope: string;
}
export interface CamFollowerSample {
  model: 'ideal-kinematics';
  cam: CamMotionSample;
  inputAngleDeltaRad: number;
  followerDisplacementMm: number;
  followerVelocityMmPerSec: number;
  rollerAngleRad: number;
  rollerAngleDeltaRad: number;
  rollerAngularVelocityRadPerSec: number;
  rollerSpinErrorBoundRad: number;
}
type Span = {
  start: number;
  end: number;
  step: number;
  count: number;
  prefix: Float64Array;
  startIntegral: number;
  secondDerivativeBound: number;
};
type ArcTable = { spans: Span[]; fullIntegralMm: number; integralErrorBoundMm: number };
const tables = new WeakMap<CompiledCamFollower, ArcTable>();
const TAU = Math.PI * 2;
const finite = (values: number[], label: string) => {
  if (!values.every(Number.isFinite)) {
    throw new EditorError('G2_CAM_NUMERIC', `${label}超出有限数值范围`);
  }
};
export function compileCamFollower(
  parameters: InlineRollerCamParameters,
  initialCamAngleRad: number,
  initialRollerAngleRad = 0,
  spinToleranceRad = 1e-7,
): CompiledCamFollower {
  finite([initialCamAngleRad, initialRollerAngleRad, spinToleranceRad], '凸轮初态/积分精度');
  if (spinToleranceRad <= 0) {
    throw new EditorError('INVALID_ARGUMENT', '滚轮积分误差必须为正');
  }
  const generated = generateInlineRollerCam(parameters);
  const p = generated.parameters;
  const rmin = p.baseRadiusMm + p.rollerRadiusMm;
  const rmax = rmin + p.liftMm;
  const v = generated.metrics.maximumLiftDerivativeMmPerRad;
  const a = generated.metrics.maximumLiftAccelerationMmPerRad2;
  const j = Math.max(
    ...[p.riseAngleDeg, p.returnAngleDeg].map((deg) => (TAU ** 2 * p.liftMm) / ((deg * Math.PI) / 180) ** 3),
  );
  const speedSecondBound = (v * v + rmax * a + a * a + v * j) / rmin + (rmax * v + v * a) ** 2 / rmin ** 3;
  finite([rmin, rmax, v, a, j, speedSecondBound], '凸轮积分导数界');
  const requestedErrorMm = (spinToleranceRad * p.rollerRadiusMm) / 2;
  const step = speedSecondBound ? Math.sqrt((24 * requestedErrorMm) / (TAU * speedSecondBound)) : TAU;
  if (!Number.isFinite(step) || step <= 0) {
    throw new EditorError('G2_CAM_NUMERIC', '凸轮弧长积分区间无效');
  }
  let start = 0;
  let sum = 0;
  let compensation = 0;
  let error = 0;
  let totalCount = 0;
  const spans: Span[] = [];
  for (const [index, degrees] of [
    p.riseAngleDeg,
    p.highDwellAngleDeg,
    p.returnAngleDeg,
    p.lowDwellAngleDeg,
  ].entries()) {
    const width = (degrees * Math.PI) / 180;
    if (!width) {
      continue;
    }
    const bound = index % 2 ? 0 : speedSecondBound;
    const count = bound ? Math.max(1, Math.ceil(width / step)) : 1;
    const h = width / count;
    totalCount += count;
    if (!Number.isSafeInteger(totalCount) || totalCount > 1000000) {
      throw new EditorError(
        'G2_CAM_INTEGRATION_BUDGET',
        '所需弧长误差超过一百万个认证积分区间，不会降低精度或伪造滚轮相位',
      );
    }
    const prefix = new Float64Array(count + 1);
    const startIntegral = sum;
    for (let i = 0; i < count; i++) {
      const s = sampleInlineRollerCam(p, start + (i + 0.5) * h);
      const r = p.baseRadiusMm + p.rollerRadiusMm + s.liftMm;
      const arc = Math.hypot(r, s.derivativeMmPerRad) * h;
      const value = arc - compensation;
      const next = sum + value;
      compensation = next - sum - value;
      sum = next;
      prefix[i + 1] = sum - startIntegral;
    }
    error += (bound * width * h * h) / 24;
    spans.push({
      start,
      end: start + width,
      step: h,
      count,
      prefix,
      startIntegral,
      secondDerivativeBound: bound,
    });
    start += width;
  }
  // Kahan summation plus a conservative transcendental evaluation allowance.
  error += 128 * Number.EPSILON * sum + 16 * totalCount * Number.EPSILON ** 2 * sum;
  finite([sum, error], '凸轮积分账本');
  if (error / p.rollerRadiusMm > spinToleranceRad) {
    throw new EditorError('G2_CAM_INTEGRATION_BUDGET', '滚轮完整圈积分未达到声明误差，不能视为相位已解');
  }
  const definition: CompiledCamFollower = Object.freeze({
    kind: 'inline-roller-cam-follower',
    model: 'ideal-kinematics',
    parameters: Object.freeze({ ...p }),
    initialCamAngleRad,
    initialRollerAngleRad,
    driveCycleInputTurns: '1',
    fullPoseRepeatInputTurns: null,
    maximumFollowerSpeedMmPerInputRad: v,
    maximumFollowerAccelerationMmPerInputRad2: a,
    maximumRollerAngularSpeedPerInputRad: 1 + Math.hypot(rmax, v) / p.rollerRadiusMm,
    maximumRollerAngularAccelerationPerInputRad2: (v + a) / p.rollerRadiusMm,
    rollerSpinIntegrationErrorBoundRadPerCycle: error / p.rollerRadiusMm,
    camGeometryCertification: generated.geometryCertification.status,
    scope:
      'Nominal inline circular roller under explicit ideal no-slip; certified midpoint integral error from a whole-span second derivative bound. One cam cycle does not assert full roller/board pose repetition. Return-force closure, material, friction and load remain separate.',
  });
  tables.set(definition, { spans, fullIntegralMm: sum, integralErrorBoundMm: error });
  return definition;
}
function integral(p: CompiledCamFollower, theta: number) {
  const table = tables.get(p);
  if (!table) {
    throw new EditorError('G2_RUNTIME_DISPOSED', '凸轮积分运行态已释放');
  }
  const cycles = Math.floor(theta / TAU);
  const q = ((theta % TAU) + TAU) % TAU;
  if (!Number.isSafeInteger(cycles)) {
    throw new EditorError('G2_CAM_NUMERIC', '累计cam圈数超过安全整数，不能声称滚轮相位仍准确');
  }
  const span = table.spans.find((span) => q < span.end) ?? table.spans.at(-1)!;
  const u = Math.max(0, Math.min(span.end - span.start, q - span.start));
  const cell = Math.min(span.count, Math.floor(u / span.step));
  const remainder = u - cell * span.step;
  let arc = cycles * table.fullIntegralMm + span.startIntegral + span.prefix[cell];
  if (cell < span.count && remainder > 0) {
    const s = sampleInlineRollerCam(p.parameters, span.start + cell * span.step + remainder / 2);
    arc +=
      Math.hypot(p.parameters.baseRadiusMm + p.parameters.rollerRadiusMm + s.liftMm, s.derivativeMmPerRad) *
      remainder;
  }
  const error = (Math.abs(cycles) + 1) * table.integralErrorBoundMm + 64 * Number.EPSILON * Math.abs(arc);
  finite([arc, error], '累计滚轮积分');
  return { arc, error };
}
export function sampleCamFollower(
  p: CompiledCamFollower,
  inputAngleDeltaRad: number,
  omega = 0,
): CamFollowerSample {
  finite([inputAngleDeltaRad, omega], '凸轮输入');
  const theta = p.initialCamAngleRad + inputAngleDeltaRad;
  finite([theta], '凸轮累计角');
  if (inputAngleDeltaRad !== 0 && theta === p.initialCamAngleRad) {
    throw new EditorError('G2_CAM_NUMERIC', '初始角过大，无法保留输入增量');
  }
  const initial = sampleInlineRollerCam(p.parameters, p.initialCamAngleRad);
  const cam = sampleInlineRollerCam(p.parameters, theta);
  const start = integral(p, p.initialCamAngleRad);
  const end = integral(p, theta);
  const rr = p.parameters.rollerRadiusMm;
  const delta = inputAngleDeltaRad - (end.arc - start.arc) / rr;
  const angle = p.initialRollerAngleRad + delta;
  const r = p.parameters.baseRadiusMm + rr + cam.liftMm;
  const velocity = (1 - Math.hypot(r, cam.derivativeMmPerRad) / rr) * omega;
  const displacement = cam.liftMm - initial.liftMm;
  const followerVelocity = cam.derivativeMmPerRad * omega;
  const uncertainty =
    (start.error + end.error) / rr + 64 * Number.EPSILON * (Math.abs(angle) + Math.abs(delta));
  finite([delta, angle, velocity, displacement, followerVelocity, uncertainty], '凸轮滚轮派生姿态/误差');
  return {
    model: 'ideal-kinematics',
    cam,
    inputAngleDeltaRad,
    followerDisplacementMm: displacement,
    followerVelocityMmPerSec: followerVelocity,
    rollerAngleRad: angle,
    rollerAngleDeltaRad: delta,
    rollerAngularVelocityRadPerSec: velocity,
    rollerSpinErrorBoundRad: inputAngleDeltaRad === 0 ? 0 : uncertainty,
  };
}
export function releaseCamFollower(p: CompiledCamFollower) {
  tables.delete(p);
}
