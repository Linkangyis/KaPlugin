import { normalizeProfile } from '../core/geometry';
import { EditorError, type Diagnostic, type Vec2 } from '../core/types';
import {
  inspectRotatingProfiles,
  type RotationInspection,
  type RotationInspectionOptions,
} from './continuous-rotation';
import type { GeneratedSpurGear } from './gear-profile';

export interface InternalSpurGearParameters {
  teeth: number;
  moduleMm: number;
  pressureAngleDeg?: number;
  profileShift?: number;
  backlashMm?: number;
  rimWidthMm?: number;
  minimumFeatureMm?: number;
  minimumBridgeMm?: number;
  chordToleranceMm?: number;
}
export interface InternalGearCurveSegment {
  kind: 'involute' | 'tip-circle' | 'root-circle';
  tooth: number;
  side?: 'left' | 'right';
  startIndex: number;
  endIndex: number;
  parameterStart: number;
  parameterEnd: number;
  certifiedChordErrorMm: number;
}
export interface GeneratedInternalSpurGear {
  outline: Vec2[];
  holes: Vec2[][];
  parameters: Required<InternalSpurGearParameters>;
  metrics: {
    pitchDiameterMm: number;
    tipDiameterMm: number;
    rootDiameterMm: number;
    baseDiameterMm: number;
    outerDiameterMm: number;
    circularPitchMm: number;
    basePitchMm: number;
    pitchToothThicknessMm: number;
    tipToothThicknessMm: number;
    rootToothThicknessMm: number;
    rootSpaceWidthMm: number;
    rimLigamentMm: number;
    halfBaseToothAngleRad: number;
    halfTipToothAngleRad: number;
    halfRootToothAngleRad: number;
    involuteStartParameter: number;
    involuteEndParameter: number;
    certifiedMaxChordErrorMm: number;
  };
  /** Segment indexes describe this CCW nominal hole; Part holes are its reversal. */
  nominalHole: Vec2[];
  segments: InternalGearCurveSegment[];
  generatorVersion: 'internal-involute-unshifted/1';
  diagnostics: Diagnostic[];
}
const TAU = 2 * Math.PI;
const inv = (t: number) => t - Math.atan(t);
const polar = (r: number, theta: number): Vec2 => [r * Math.cos(theta), r * Math.sin(theta)];
const fail = (field: string, message: string): never => {
  throw new EditorError('INVALID_INTERNAL_GEAR_PARAMETERS', message, { field });
};

/** Unshifted true inward-facing involute teeth, circular rim and an actual
 * toothed cutout. Nothing is an inverted display-only external mesh.
 * At r: half material-tooth angle = s/(2*rp)-inv(alpha)+inv(alpha_r).
 * Tip below rb is explicitly unsupported: no imaginary involute extrapolation.
 * https://khkgears.us/media/beqhhrye/gear-solutions_khk_internal-ring-gears-design-and-considerations.pdf
 */
export function generateInternalSpurGear(input: InternalSpurGearParameters): GeneratedInternalSpurGear {
  const p: Required<InternalSpurGearParameters> = {
    teeth: input.teeth,
    moduleMm: input.moduleMm,
    pressureAngleDeg: input.pressureAngleDeg ?? 20,
    profileShift: input.profileShift ?? 0,
    backlashMm: input.backlashMm ?? 0,
    rimWidthMm: input.rimWidthMm ?? 6,
    minimumFeatureMm: input.minimumFeatureMm ?? 0.2,
    minimumBridgeMm: input.minimumBridgeMm ?? 1,
    chordToleranceMm: input.chordToleranceMm ?? 0.01,
  };
  for (const [field, value] of Object.entries(p)) {
    if (!Number.isFinite(value)) {
      fail(field, `内齿轮参数 ${field} 必须有限`);
    }
  }
  const {
    teeth: z,
    moduleMm: m,
    chordToleranceMm: tol,
    minimumFeatureMm: feature,
    minimumBridgeMm: bridge,
  } = p;
  if (!Number.isSafeInteger(z) || z < 3) {
    fail('teeth', '内齿齿数必须为至少3的安全整数');
  }
  if (m <= 0 || p.pressureAngleDeg < 14.5 || p.pressureAngleDeg > 30) {
    fail('moduleMm', '模数必须大于零，压力角支持14.5°至30°');
  }
  if (p.profileShift !== 0) {
    fail('profileShift', '当前内齿轮纯核心仅支持零变位，不能用外齿变位公式替代');
  }
  if (tol <= 0 || tol > m * 0.1 || feature <= 0 || bridge <= 0 || p.backlashMm < 0) {
    fail('chordToleranceMm', '误差、最小特征和桥宽必须为正数；误差不得超过模数10%，侧隙不能为负');
  }
  if (p.rimWidthMm < bridge + 2 * tol) {
    fail('rimWidthMm', '齿圈外环不足以保留实际最小桥宽及轮廓误差裕量');
  }
  const alpha = (p.pressureAngleDeg * Math.PI) / 180;
  const rp = (m * z) / 2;
  const rb = rp * Math.cos(alpha);
  const rt = rp - m;
  const rr = rp + 1.25 * m;
  const ro = rr + p.rimWidthMm;
  if (![rp, rb, rt, rr, ro].every(Number.isFinite) || rt <= rb) {
    fail('teeth', '当前无根切内齿轮要求齿顶圆严格位于基圆之外；不能在基圆以内伪造渐开线');
  }
  const pitch = Math.PI * m;
  const s = pitch / 2 - p.backlashMm / 2;
  const beta = s / (2 * rp) - Math.tan(alpha) + alpha;
  const t0 = Math.sqrt((rt / rb) ** 2 - 1);
  const t1 = Math.sqrt((rr / rb) ** 2 - 1);
  const tipHalf = beta + inv(t0);
  const rootHalf = beta + inv(t1);
  const toothAngle = TAU / z;
  const tipWidth = 2 * rt * Math.sin(tipHalf);
  const rootWidth = 2 * rr * Math.sin(rootHalf);
  const rootSweep = toothAngle - 2 * rootHalf;
  const rootSpace = 2 * rr * Math.sin(rootSweep / 2);
  if (tipHalf <= 0 || tipWidth <= Math.max(feature + 2 * tol, 4 * tol)) {
    fail('backlashMm', '内齿齿顶过尖/过薄，未达到最小可制造特征');
  }
  if (
    rootHalf <= 0 ||
    rootSweep <= 0 ||
    rootWidth <= bridge + 2 * tol ||
    rootSpace <= Math.max(feature + 2 * tol, 4 * tol)
  ) {
    fail('pressureAngleDeg', '内齿根部桥宽不足、相邻根部重叠或切口过窄');
  }
  const steps = Math.max(1, Math.ceil((t1 - t0) * Math.sqrt((rb * Math.sqrt(1 + t1 * t1)) / (8 * tol))));
  const invError = (rb * Math.sqrt(1 + t1 * t1) * ((t1 - t0) / steps) ** 2) / 8;
  const arcSteps = (r: number, sweep: number) =>
    Math.max(1, Math.ceil(sweep / (2 * Math.acos(Math.max(-1, 1 - tol / r)))));
  const tips = arcSteps(rt, 2 * tipHalf);
  const roots = arcSteps(rr, rootSweep);
  // A Part contains a POLYGON rim, not an ideal circle. Make its point count an
  // integer multiple of z so the whole actual material has tooth-period symmetry.
  const outside = Math.max(z, Math.ceil(Math.max(12, arcSteps(ro, TAU)) / z) * z);
  if (
    ![steps, tips, roots, outside].every(Number.isFinite) ||
    z * (2 * steps + tips + roots) + outside > 1000000
  ) {
    fail('chordToleranceMm', '所选尺寸/精度超过一百万轮廓点，不会静默降低精度');
  }
  const hole: Vec2[] = [];
  const segments: InternalGearCurveSegment[] = [];
  const append = (point: Vec2) => {
    const last = hole.at(-1);
    if (!last || Math.hypot(last[0] - point[0], last[1] - point[1]) > 1e-11) {
      hole.push(point);
    }
  };
  for (let tooth = 0; tooth < z; tooth++) {
    const center = tooth * toothAngle;
    append(polar(rr, center - rootHalf));
    let start = hole.length - 1;
    for (let i = 1; i <= steps; i++) {
      const t = t1 - ((t1 - t0) * i) / steps;
      append(polar(rb * Math.sqrt(1 + t * t), center - beta - inv(t)));
    }
    segments.push({
      kind: 'involute',
      tooth,
      side: 'left',
      startIndex: start,
      endIndex: hole.length - 1,
      parameterStart: t1,
      parameterEnd: t0,
      certifiedChordErrorMm: invError,
    });
    start = hole.length - 1;
    for (let i = 1; i <= tips; i++) {
      append(polar(rt, center - tipHalf + (2 * tipHalf * i) / tips));
    }
    segments.push({
      kind: 'tip-circle',
      tooth,
      startIndex: start,
      endIndex: hole.length - 1,
      parameterStart: center - tipHalf,
      parameterEnd: center + tipHalf,
      certifiedChordErrorMm: rt * (1 - Math.cos(tipHalf / tips)),
    });
    start = hole.length - 1;
    for (let i = 1; i <= steps; i++) {
      const t = t0 + ((t1 - t0) * i) / steps;
      append(polar(rb * Math.sqrt(1 + t * t), center + beta + inv(t)));
    }
    segments.push({
      kind: 'involute',
      tooth,
      side: 'right',
      startIndex: start,
      endIndex: hole.length - 1,
      parameterStart: t0,
      parameterEnd: t1,
      certifiedChordErrorMm: invError,
    });
    start = hole.length - 1;
    for (let i = 1; i <= roots; i++) {
      append(polar(rr, center + rootHalf + (rootSweep * i) / roots));
    }
    segments.push({
      kind: 'root-circle',
      tooth,
      startIndex: start,
      endIndex: hole.length - 1,
      parameterStart: center + rootHalf,
      parameterEnd: center + rootHalf + rootSweep,
      certifiedChordErrorMm: rr * (1 - Math.cos(rootSweep / (2 * roots))),
    });
  }
  hole.pop();
  segments.at(-1)!.endIndex = 0;
  const outline = Array.from({ length: outside }, (_, i) => polar(ro, (TAU * i) / outside));
  return {
    ...normalizeProfile({ outline, holes: [hole] }),
    parameters: p,
    nominalHole: hole,
    segments,
    generatorVersion: 'internal-involute-unshifted/1',
    metrics: {
      pitchDiameterMm: 2 * rp,
      tipDiameterMm: 2 * rt,
      rootDiameterMm: 2 * rr,
      baseDiameterMm: 2 * rb,
      outerDiameterMm: 2 * ro,
      circularPitchMm: pitch,
      basePitchMm: pitch * Math.cos(alpha),
      pitchToothThicknessMm: s,
      tipToothThicknessMm: tipWidth,
      rootToothThicknessMm: rootWidth,
      rootSpaceWidthMm: rootSpace,
      rimLigamentMm: p.rimWidthMm - ro * (1 - Math.cos(Math.PI / outside)),
      halfBaseToothAngleRad: beta,
      halfTipToothAngleRad: tipHalf,
      halfRootToothAngleRad: rootHalf,
      involuteStartParameter: t0,
      involuteEndParameter: t1,
      certifiedMaxChordErrorMm: Math.max(
        invError,
        rt * (1 - Math.cos(tipHalf / tips)),
        rr * (1 - Math.cos(rootSweep / (2 * roots))),
        ro * (1 - Math.cos(Math.PI / outside)),
      ),
    },
    diagnostics: [
      {
        code: 'INTERNAL_PAIR_NOT_CHECKED',
        severity: 'warning',
        message:
          '此真实刀模尚未配对；内啮合须另外核验渐开线/退啮干涉、连续材料间隙和装入路径，不能仅凭齿圈生成成功放行。',
      },
    ],
  };
}

export interface InternalSpurPairInspection extends RotationInspection {
  diagnostics: Diagnostic[];
  centerDistanceMm: number;
  theoreticalContactRatio: number;
}
export interface InternalSpurPairOptions extends RotationInspectionOptions {
  initialPinionAngleRad?: number;
  initialRingAngleRad?: number;
  centerDistanceMm?: number;
}
/** Fixed axes only. Internal mesh turns in the SAME direction. No carrier or
 * planetary relation is implied. The one-tooth interval has exact tooth-period
 * symmetry of the complete two material outlines, including the circular rim.
 */
export function inspectInternalSpurPair(
  ring: GeneratedInternalSpurGear,
  pinion: GeneratedSpurGear,
  options: InternalSpurPairOptions = {},
): InternalSpurPairInspection {
  const r = ring.parameters;
  const p = pinion.parameters;
  if (
    r.moduleMm !== p.moduleMm ||
    r.pressureAngleDeg !== p.pressureAngleDeg ||
    p.profileShift !== 0 ||
    r.teeth <= p.teeth
  ) {
    throw new EditorError(
      'INTERNAL_PAIR_UNSUPPORTED',
      '内啮合要求相同模数/压力角、零变位，且内齿数大于外齿数',
    );
  }
  const center =
    options.centerDistanceMm ?? (ring.metrics.pitchDiameterMm - pinion.metrics.pitchDiameterMm) / 2;
  if (!Number.isFinite(center) || center <= 0) {
    throw new EditorError('INVALID_INTERNAL_PAIR_CHECK', '内啮合中心距必须为有限正数');
  }
  const alpha = (r.pressureAngleDeg * Math.PI) / 180;
  const rt = ring.metrics.tipDiameterMm / 2;
  const rb = ring.metrics.baseDiameterMm / 2;
  const ra = pinion.metrics.outerDiameterMm / 2;
  const rpb = pinion.metrics.baseDiameterMm / 2;
  const workingCos = (ring.metrics.baseDiameterMm - pinion.metrics.baseDiameterMm) / (2 * center);
  const diagnostics: Diagnostic[] = [];
  let ratio = NaN;
  if (workingCos <= 0 || workingCos > 1) {
    diagnostics.push({
      code: 'INTERNAL_WORKING_ANGLE_INVALID',
      severity: 'error',
      message: '中心距无法形成有效渐开线工作压力角',
    });
  } else {
    const alphaW = Math.acos(workingCos);
    const alphaTipRing = Math.acos(rb / rt);
    const lowerRatio = 1 - Math.tan(alphaTipRing) / Math.tan(alphaW);
    if (p.teeth / r.teeth < lowerRatio - 1e-12) {
      diagnostics.push({
        code: 'INTERNAL_INVOLUTE_INTERFERENCE',
        severity: 'error',
        message: '内齿顶将进入外轮的非工作根段，未满足KHK渐开线干涉条件',
      });
    }
    ratio =
      (Math.sqrt(ra * ra - rpb * rpb) - Math.sqrt(rt * rt - rb * rb) + center * Math.sin(alphaW)) /
      pinion.metrics.basePitchMm;
    if (!Number.isFinite(ratio) || ratio <= 1) {
      diagnostics.push({
        code: 'INTERNAL_CONTACT_RATIO_INSUFFICIENT',
        severity: 'error',
        message: '名义内啮合重合度不大于1，不能保证连续齿面传递',
      });
    }
  }
  // This documented sufficient tooth-difference rule is only for unshifted 20°.
  // Other angles require their actual continuous outline check AND a separate
  // working-face/contact-topology proof, not a borrowed 20° rule.
  if (Math.abs(alpha - (20 * Math.PI) / 180) > 1e-12) {
    diagnostics.push({
      code: 'INTERNAL_TROCHOID_CONDITION_UNIMPLEMENTED',
      severity: 'warning',
      message: '非20°内啮合尚未实现退啮干涉解析条件；材料分离不等同工作接触验证',
    });
  } else if (r.teeth - p.teeth <= 9) {
    diagnostics.push({
      code: 'INTERNAL_TOOTH_DIFFERENCE_INTERFERENCE',
      severity: 'error',
      message: '标准20°内外轮齿差不大于9，未满足已支持的退啮干涉条件',
    });
  }
  const check = inspectRotatingProfiles(
    {
      id: 'internal-ring',
      outline: ring.outline,
      holes: ring.holes,
      center: [0, 0],
      initialAngleRad: options.initialRingAngleRad ?? 0,
      angleDeltaRad: TAU / r.teeth,
    },
    // Fill the pinion bore for a conservative material superset: a polygonal
    // bore need not share tooth symmetry, but removing bore material cannot
    // create an overlap with a ring proven clear of this solid superset.
    {
      id: 'pinion',
      outline: pinion.outline,
      holes: [],
      center: [center, 0],
      initialAngleRad: options.initialPinionAngleRad ?? Math.PI / p.teeth,
      angleDeltaRad: TAU / p.teeth,
    },
    options,
  );
  const result: InternalSpurPairInspection = {
    ...check,
    diagnostics,
    centerDistanceMm: center,
    theoreticalContactRatio: ratio,
  };
  if (diagnostics.some((d) => d.severity === 'error')) {
    result.status = 'failed';
    result.guaranteedClearanceMm = null;
    result.reason = diagnostics
      .filter((d) => d.severity === 'error')
      .map((d) => d.message)
      .join('；');
  } else if (diagnostics.some((d) => d.severity === 'warning') && check.status === 'passed') {
    result.status = 'incomplete';
    result.guaranteedClearanceMm = null;
    result.reason = '工作接触干涉条件尚未证明，不能把材料分离检查作为完整内啮合通过';
  }
  result.scope +=
    ' 仅固定中心内啮合；内圈外多边形及齿孔均具有齿周期，外轮采用填满轴孔的材料超集认证，因此一齿证书可延拓所有输入转角。名义重合度不证明木料受载、动力摩擦、轴向装入路径、工业滚刀根形或行星轮架。';
  return result;
}
