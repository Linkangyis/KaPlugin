import { normalizeProfile } from '../core/geometry';
import { EditorError, type Diagnostic, type Vec2 } from '../core/types';

/** Units are millimetres. Backlash is the total paired pitch-circle clearance:
 * each generated gear gives up half of this value in circular tooth thickness.
 * Nominal outlines do not include laser kerf compensation. */
export interface SpurGearParameters {
  teeth: number;
  moduleMm: number;
  pressureAngleDeg?: number;
  profileShift?: number;
  backlashMm?: number;
  boreDiameterMm?: number;
  chordToleranceMm?: number;
}

export interface SpurGearMetrics {
  pitchDiameterMm: number;
  outerDiameterMm: number;
  rootDiameterMm: number;
  baseDiameterMm: number;
  circularPitchMm: number;
  basePitchMm: number;
  pitchToothThicknessMm: number;
  tipToothThicknessMm: number;
  rootToothThicknessMm: number;
  boreRootLigamentMm: number;
  minimumNonUndercutTeeth: number;
  involuteStartRadiusMm: number;
  involuteStartParameter: number;
  involuteEndParameter: number;
  halfBaseToothAngleRad: number;
  halfRootToothAngleRad: number;
  halfTipToothAngleRad: number;
  certifiedMaxChordErrorMm: number;
  outlineVertexCount: number;
}

/** Segment end indexes wrap around the open ring. An involute parameter t
 * describes rb * (cos(t)+t*sin(t), sin(t)-t*cos(t)). */
export interface SpurGearCurveSegment {
  kind: 'involute' | 'tip-circle' | 'root-circle' | 'root-relief';
  tooth: number;
  side?: 'left' | 'right';
  startIndex: number;
  endIndex: number;
  parameterStart: number;
  parameterEnd: number;
  certifiedChordErrorMm: number;
}

export interface GeneratedSpurGear {
  outline: Vec2[];
  holes: Vec2[][];
  parameters: Required<SpurGearParameters>;
  metrics: SpurGearMetrics;
  segments: SpurGearCurveSegment[];
  generatorVersion: 'spur-involute-radial-relief/1';
  rootTransition: 'radial-relief' | 'involute-to-root';
  diagnostics: Diagnostic[];
}

const TAU = 2 * Math.PI;
const radians = (degrees: number) => (degrees * Math.PI) / 180;
const polar = (r: number, a: number): Vec2 => [r * Math.cos(a), r * Math.sin(a)];
const fail = (field: string, message: string): never => {
  throw new EditorError('INVALID_GEAR_PARAMETERS', message, { field });
};
const finite = (value: number, field: string) => {
  if (!Number.isFinite(value)) {
    fail(field, `齿轮参数 ${field} 必须是有限数值`);
  }
};
const involuteAngle = (t: number) => t - Math.atan(t);
const parameterAtRadius = (radius: number, baseRadius: number) =>
  Math.sqrt(Math.max(0, (radius / baseRadius) ** 2 - 1));

/** This is a manufacturing-ready nominal 2D cut profile, not a display mesh.
 * Active tooth faces are true involutes. Below the base circle we use a
 * separately identified radial relief, as in MIT OCW 2.611's geometric
 * construction, never an imaginary/extrapolated involute. This relieved root
 * is NOT an ISO rack-generated trochoid and makes no tooth-strength claim.
 * Sources: https://ocw.mit.edu/courses/2-611-marine-power-and-propulsion-fall-2006/c0dade71c6dfe8f7770fdd3f2eecd673_25gear_dsgn_anim.pdf
 * https://khkgears.net/new/gear_knowledge/gear_technical_reference/calculation_gear_dimensions.html */
export function generateSpurGear(input: SpurGearParameters): GeneratedSpurGear {
  const parameters: Required<SpurGearParameters> = {
    teeth: input.teeth,
    moduleMm: input.moduleMm,
    pressureAngleDeg: input.pressureAngleDeg ?? 20,
    profileShift: input.profileShift ?? 0,
    backlashMm: input.backlashMm ?? 0,
    boreDiameterMm: input.boreDiameterMm ?? 0,
    chordToleranceMm: input.chordToleranceMm ?? 0.01,
  };
  for (const [field, value] of Object.entries(parameters)) {
    finite(value, field);
  }
  const {
    teeth: z,
    moduleMm: m,
    pressureAngleDeg,
    profileShift: x,
    backlashMm: backlash,
    boreDiameterMm: bore,
    chordToleranceMm: tolerance,
  } = parameters;
  if (!Number.isSafeInteger(z) || z < 3) {
    fail('teeth', '齿数必须是至少 3 的安全整数');
  }
  if (m <= 0) {
    fail('moduleMm', '模数必须大于零');
  }
  if (pressureAngleDeg < 14.5 || pressureAngleDeg > 30) {
    fail('pressureAngleDeg', '当前直齿轮生成器支持 14.5° 至 30° 压力角');
  }
  if (x < -0.5 || x > 0.5) {
    fail('profileShift', '当前直齿轮生成器支持 -0.5 至 0.5 变位系数');
  }
  if (backlash < 0) {
    fail('backlashMm', '齿侧隙不能是负数');
  }
  if (bore < 0) {
    fail('boreDiameterMm', '轴孔直径不能是负数');
  }
  if (tolerance <= 0 || tolerance > m * 0.1) {
    fail('chordToleranceMm', '轮廓误差必须大于零且不超过模数的 10%，不能用低精度隐藏齿形');
  }
  const alpha = radians(pressureAngleDeg);
  const rp = (m * z) / 2;
  const rb = rp * Math.cos(alpha);
  const ra = rp + m * (1 + x);
  const rr = rp - m * (1.25 - x);
  const minimumTeeth = Math.ceil((2 * (1 - x)) / Math.sin(alpha) ** 2 - 1e-12);
  if (z < minimumTeeth) {
    fail(
      'teeth',
      `该压力角和变位存在根切风险；当前无根切生成器至少需要 ${minimumTeeth} 齿，不能用直线掩盖根切`,
    );
  }
  if (![rp, rb, ra, rr].every(Number.isFinite) || rr <= 0 || ra <= rb) {
    fail('moduleMm', '齿轮尺寸无效或超出有限几何范围');
  }
  const pitch = Math.PI * m;
  const pitchThickness = pitch / 2 + 2 * x * m * Math.tan(alpha) - backlash / 2;
  if (pitchThickness <= Math.max(4 * tolerance, m * 0.05) || pitchThickness >= pitch) {
    fail('backlashMm', '齿侧隙或变位使分度圆齿厚无效');
  }
  const beta = pitchThickness / (2 * rp) + Math.tan(alpha) - alpha;
  const startRadius = Math.max(rr, rb);
  const t0 = parameterAtRadius(startRadius, rb);
  const t1 = parameterAtRadius(ra, rb);
  const rootHalfAngle = beta - involuteAngle(t0);
  const tipHalfAngle = beta - involuteAngle(t1);
  const toothAngle = TAU / z;
  const tipThickness = 2 * ra * Math.sin(tipHalfAngle);
  const rootThickness = 2 * rr * Math.sin(rootHalfAngle);
  if (tipHalfAngle <= 0 || tipThickness <= Math.max(4 * tolerance, m * 0.1)) {
    fail('profileShift', '齿顶过尖或过薄，请减少变位/侧隙或增大模数');
  }
  if (
    rootHalfAngle <= 0 ||
    2 * rootHalfAngle >= toothAngle ||
    rootThickness <= Math.max(4 * tolerance, m * 0.1)
  ) {
    fail('profileShift', '齿根过薄或相邻齿根重叠');
  }
  const ligament = rr - bore / 2;
  if (bore > 0 && ligament <= Math.max(4 * tolerance, m * 0.25)) {
    fail('boreDiameterMm', '轴孔距齿根太近或越过齿根；请缩小轴孔或增大齿轮');
  }

  // For vector-valued C(t), linear interpolation error is <= max|C''| h²/8.
  // An involute has |C''(t)| = rb*sqrt(1+t²); this is a bound over the ENTIRE
  // interval, not merely midpoint probing. Circular-arc sagitta is exact.
  const involuteSteps = Math.max(
    1,
    Math.ceil((t1 - t0) * Math.sqrt((rb * Math.sqrt(1 + t1 * t1)) / (8 * tolerance))),
  );
  const stepBound = (rb * Math.sqrt(1 + t1 * t1) * ((t1 - t0) / involuteSteps) ** 2) / 8;
  const arcStep = (r: number) => 2 * Math.acos(Math.max(-1, Math.min(1, 1 - tolerance / r)));
  const tipSteps = Math.max(1, Math.ceil((2 * tipHalfAngle) / arcStep(ra)));
  const rootSweep = toothAngle - 2 * rootHalfAngle;
  const rootSteps = Math.max(1, Math.ceil(rootSweep / arcStep(rr)));
  const boreSteps = bore > 0 ? Math.max(12, Math.ceil(TAU / arcStep(bore / 2))) : 0;
  const rootRelief = rr < rb;
  const verticesPerTooth = 2 * involuteSteps + tipSteps + rootSteps + (rootRelief ? 2 : 0);
  if (
    !Number.isFinite(verticesPerTooth) ||
    !Number.isFinite(boreSteps) ||
    z * verticesPerTooth + boreSteps > 1_000_000
  ) {
    fail('chordToleranceMm', '所选尺寸/精度需要超过一百万轮廓点；请拆分或调整精度，不会静默降低精度');
  }
  const outline: Vec2[] = [];
  const segments: SpurGearCurveSegment[] = [];
  const append = (p: Vec2) => {
    const previous = outline.at(-1);
    if (!previous || Math.hypot(previous[0] - p[0], previous[1] - p[1]) > 1e-10) {
      outline.push(p);
    }
    return outline.length - 1;
  };
  const record = (segment: Omit<SpurGearCurveSegment, 'endIndex'>) =>
    segments.push({ ...segment, endIndex: outline.length - 1 });
  for (let tooth = 0; tooth < z; tooth++) {
    const center = tooth * toothAngle;
    append(polar(rr, center - rootHalfAngle));
    if (rootRelief) {
      const startIndex = outline.length - 1;
      append(polar(rb, center - beta));
      record({
        kind: 'root-relief',
        tooth,
        side: 'left',
        startIndex,
        parameterStart: rr,
        parameterEnd: rb,
        certifiedChordErrorMm: 0,
      });
    }
    let startIndex = outline.length - 1;
    for (let i = 1; i <= involuteSteps; i++) {
      const t = t0 + ((t1 - t0) * i) / involuteSteps;
      append(polar(rb * Math.sqrt(1 + t * t), center - beta + involuteAngle(t)));
    }
    record({
      kind: 'involute',
      tooth,
      side: 'left',
      startIndex,
      parameterStart: t0,
      parameterEnd: t1,
      certifiedChordErrorMm: stepBound,
    });
    startIndex = outline.length - 1;
    for (let i = 1; i <= tipSteps; i++) {
      append(polar(ra, center - tipHalfAngle + (2 * tipHalfAngle * i) / tipSteps));
    }
    record({
      kind: 'tip-circle',
      tooth,
      startIndex,
      parameterStart: center - tipHalfAngle,
      parameterEnd: center + tipHalfAngle,
      certifiedChordErrorMm: ra * (1 - Math.cos(tipHalfAngle / tipSteps)),
    });
    startIndex = outline.length - 1;
    for (let i = 1; i <= involuteSteps; i++) {
      const t = t1 - ((t1 - t0) * i) / involuteSteps;
      append(polar(rb * Math.sqrt(1 + t * t), center + beta - involuteAngle(t)));
    }
    record({
      kind: 'involute',
      tooth,
      side: 'right',
      startIndex,
      parameterStart: t1,
      parameterEnd: t0,
      certifiedChordErrorMm: stepBound,
    });
    if (rootRelief) {
      startIndex = outline.length - 1;
      append(polar(rr, center + beta));
      record({
        kind: 'root-relief',
        tooth,
        side: 'right',
        startIndex,
        parameterStart: rb,
        parameterEnd: rr,
        certifiedChordErrorMm: 0,
      });
    }
    startIndex = outline.length - 1;
    for (let i = 1; i <= rootSteps; i++) {
      append(polar(rr, center + rootHalfAngle + (rootSweep * i) / rootSteps));
    }
    record({
      kind: 'root-circle',
      tooth,
      startIndex,
      parameterStart: center + rootHalfAngle,
      parameterEnd: center + rootHalfAngle + rootSweep,
      certifiedChordErrorMm: rr * (1 - Math.cos(rootSweep / (2 * rootSteps))),
    });
  }
  // The last root arc has already reached the first point. Rings in Part are open.
  outline.pop();
  segments.at(-1)!.endIndex = 0;
  const holes: Vec2[][] =
    bore > 0 ? [Array.from({ length: boreSteps }, (_, i) => polar(bore / 2, (-TAU * i) / boreSteps))] : [];
  const normalized = normalizeProfile({ outline, holes });
  const diagnostics: Diagnostic[] = rootRelief
    ? [
        {
          code: 'RADIAL_ROOT_RELIEF',
          severity: 'info',
          message:
            '基圆以下采用径向非工作根段，未伪造渐开线；这是可切几何方案，不等同滚刀齿根，也不证明木料强度，须进行啮合和试切标定。',
        },
      ]
    : [];
  return {
    ...normalized,
    parameters,
    segments,
    generatorVersion: 'spur-involute-radial-relief/1',
    rootTransition: rootRelief ? 'radial-relief' : 'involute-to-root',
    diagnostics,
    metrics: {
      pitchDiameterMm: 2 * rp,
      outerDiameterMm: 2 * ra,
      rootDiameterMm: 2 * rr,
      baseDiameterMm: 2 * rb,
      circularPitchMm: pitch,
      basePitchMm: pitch * Math.cos(alpha),
      pitchToothThicknessMm: pitchThickness,
      tipToothThicknessMm: tipThickness,
      rootToothThicknessMm: rootThickness,
      boreRootLigamentMm: ligament,
      minimumNonUndercutTeeth: minimumTeeth,
      involuteStartRadiusMm: startRadius,
      involuteStartParameter: t0,
      involuteEndParameter: t1,
      halfBaseToothAngleRad: beta,
      halfRootToothAngleRad: rootHalfAngle,
      halfTipToothAngleRad: tipHalfAngle,
      certifiedMaxChordErrorMm: Math.max(
        stepBound,
        ra * (1 - Math.cos(tipHalfAngle / tipSteps)),
        rr * (1 - Math.cos(rootSweep / (2 * rootSteps))),
        bore > 0 ? (bore / 2) * (1 - Math.cos(Math.PI / boreSteps)) : 0,
      ),
      outlineVertexCount: normalized.outline.length,
    },
  };
}
