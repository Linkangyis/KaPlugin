import { normalizeProfile } from '../core/geometry';
import { EditorError, type Diagnostic, type Vec2 } from '../core/types';

export interface InlineRollerCamParameters {
  baseRadiusMm: number;
  liftMm: number;
  rollerRadiusMm: number;
  riseAngleDeg?: number;
  highDwellAngleDeg?: number;
  returnAngleDeg?: number;
  lowDwellAngleDeg?: number;
  boreDiameterMm?: number;
  maximumPressureAngleDeg?: number;
  minimumBridgeMm?: number;
  chordToleranceMm?: number;
}
export interface CamMotionSample {
  angleRad: number;
  phase: 'rise' | 'high-dwell' | 'return' | 'low-dwell';
  liftMm: number;
  derivativeMmPerRad: number;
  secondDerivativeMmPerRad2: number;
  thirdDerivativeMmPerRad3: number;
  rollerCenterWorldMm: Vec2;
  camContactLocalMm: Vec2;
  contactNormalLocalUnit: Vec2;
  pressureAngleDeg: number;
  pitchCurvaturePerMm: number;
}
export interface CamCurveSegment {
  phase: CamMotionSample['phase'];
  startIndex: number;
  endIndex: number;
  angleStartRad: number;
  angleEndRad: number;
  secondDerivativeBoundMmPerRad2: number;
  certifiedChordErrorMm: number;
}
export interface GeneratedInlineRollerCam {
  outline: Vec2[];
  holes: Vec2[][];
  parameters: Required<InlineRollerCamParameters>;
  /** Original clockwise parametrization corresponding to increasing physical cam angle. */
  nominalOutline: Vec2[];
  segments: CamCurveSegment[];
  metrics: {
    maximumLiftMm: number;
    maximumLiftDerivativeMmPerRad: number;
    maximumLiftAccelerationMmPerRad2: number;
    certifiedMaximumPressureAngleDeg: number;
    minimumPitchCurvatureRadiusBoundMm: number;
    minimumOffsetRegularity: number;
    minimumConvexityNumeratorBoundMm2: number;
    certifiedMaxChordErrorMm: number;
    boreLigamentBoundMm: number;
    maximumRadiusBoundMm: number;
  };
  geometryCertification: { status: 'passed' | 'incomplete'; scope: string };
  generatorVersion: 'inline-roller-cycloidal-normal-offset/1';
  diagnostics: Diagnostic[];
}
const TAU = 2 * Math.PI;
const deg = (angle: number) => (angle * Math.PI) / 180;
const fail = (field: string, message: string, diagnostics?: Diagnostic[]): never => {
  throw new EditorError('INVALID_CAM_PARAMETERS', message, { field, diagnostics });
};

function normalized(input: InlineRollerCamParameters): Required<InlineRollerCamParameters> {
  const p: Required<InlineRollerCamParameters> = {
    ...input,
    riseAngleDeg: input.riseAngleDeg ?? 120,
    highDwellAngleDeg: input.highDwellAngleDeg ?? 60,
    returnAngleDeg: input.returnAngleDeg ?? 120,
    lowDwellAngleDeg: input.lowDwellAngleDeg ?? 60,
    boreDiameterMm: input.boreDiameterMm ?? 0,
    maximumPressureAngleDeg: input.maximumPressureAngleDeg ?? 30,
    minimumBridgeMm: input.minimumBridgeMm ?? 1,
    chordToleranceMm: input.chordToleranceMm ?? 0.01,
  };
  for (const [field, value] of Object.entries(p)) {
    if (!Number.isFinite(value)) {
      fail(field, `凸轮参数 ${field} 必须有限`);
    }
  }
  if (p.baseRadiusMm <= 0 || p.rollerRadiusMm <= 0 || p.liftMm < 0 || p.boreDiameterMm < 0) {
    fail('baseRadiusMm', '基圆/滚轮半径必须为正，升程和轴孔不能为负');
  }
  if (
    p.riseAngleDeg <= 0 ||
    p.returnAngleDeg <= 0 ||
    p.highDwellAngleDeg < 0 ||
    p.lowDwellAngleDeg < 0 ||
    Math.abs(p.riseAngleDeg + p.highDwellAngleDeg + p.returnAngleDeg + p.lowDwellAngleDeg - 360) > 1e-10
  ) {
    fail('riseAngleDeg', '升程/停歇/回程/停歇角必须组成完整360°，升程与回程必须为正');
  }
  if (
    p.maximumPressureAngleDeg <= 0 ||
    p.maximumPressureAngleDeg >= 90 ||
    p.minimumBridgeMm <= 0 ||
    p.chordToleranceMm <= 0 ||
    p.chordToleranceMm > Math.min(p.baseRadiusMm, p.rollerRadiusMm) * 0.1
  ) {
    fail('chordToleranceMm', '压力角阈值、板材桥宽和采样误差无效；误差不得超过最小半径10%');
  }
  if (p.baseRadiusMm - p.boreDiameterMm / 2 <= p.minimumBridgeMm + 2 * p.chordToleranceMm) {
    fail('boreDiameterMm', '凸轮轴孔到基圆的材料桥不足');
  }
  return p;
}

/** C² displacement at dwell joins. Inline follower moves on world +Y.
 * P(theta)=R(-theta)*(0,Rb+Rroller+s(theta)); the actual cam is the
 * inward unit-normal offset C=P-Rroller*N. Physical cam turns CCW.
 * tan(pressure)=|s'|/(Rb+Rroller+s), and k_pitch=(r²+2r'²-r*r'')/(r²+r'²)^(3/2).
 * https://ocw.metu.edu.tr/pluginfile.php/6886/mod_resource/content/1/ch8/8-3.htm
 * https://ocw.metu.edu.tr/pluginfile.php/6886/mod_resource/content/1/ch8/8-4a.htm
 */
function sampleNormalized(p: Required<InlineRollerCamParameters>, angle: number): CamMotionSample {
  if (!Number.isFinite(angle)) {
    fail('angleRad', '凸轮角度必须有限');
  }
  const q = ((angle % TAU) + TAU) % TAU;
  const rise = deg(p.riseAngleDeg);
  const high = deg(p.highDwellAngleDeg);
  const back = deg(p.returnAngleDeg);
  let phase: CamMotionSample['phase'];
  let s = 0;
  let v = 0;
  let a = 0;
  let j = 0;
  const cycloidal = (u: number, span: number, sign: number, start: number) => {
    const t = u / span;
    s = start + sign * p.liftMm * (t - Math.sin(TAU * t) / TAU);
    v = ((sign * p.liftMm) / span) * (1 - Math.cos(TAU * t));
    a = ((sign * TAU * p.liftMm) / span ** 2) * Math.sin(TAU * t);
    j = ((sign * TAU ** 2 * p.liftMm) / span ** 3) * Math.cos(TAU * t);
  };
  if (q < rise) {
    phase = 'rise';
    cycloidal(q, rise, 1, 0);
  } else if (q < rise + high) {
    phase = 'high-dwell';
    s = p.liftMm;
  } else if (q < rise + high + back) {
    phase = 'return';
    cycloidal(q - rise - high, back, -1, p.liftMm);
  } else {
    phase = 'low-dwell';
  }
  const r = p.baseRadiusMm + p.rollerRadiusMm + s;
  const speed = Math.hypot(r, v);
  if (![s, v, a, j, r, speed].every(Number.isFinite) || r <= 0 || speed <= 0) {
    fail('baseRadiusMm', '凸轮采样派生尺寸/导数超出有限范围，不能返回NaN运行姿态');
  }
  // e(theta)=R(-theta)*(0,1), e_perp=J*e; N=(r*e+v*e_perp)/sqrt(r²+v²).
  const e: Vec2 = [Math.sin(q), Math.cos(q)];
  const ep: Vec2 = [-e[1], e[0]];
  const normal: Vec2 = [(r * e[0] + v * ep[0]) / speed, (r * e[1] + v * ep[1]) / speed];
  const contact: Vec2 = [r * e[0] - p.rollerRadiusMm * normal[0], r * e[1] - p.rollerRadiusMm * normal[1]];
  const numerator = r * r + 2 * v * v - r * a;
  const denominator = speed ** 3;
  if (![numerator, denominator].every(Number.isFinite) || denominator <= 0) {
    fail('baseRadiusMm', '凸轮采样曲率的派生尺寸超出有限范围');
  }
  const pressure = (Math.atan2(Math.abs(v), r) * 180) / Math.PI;
  const curvature = numerator / denominator;
  if (![...normal, ...contact, pressure, curvature].every(Number.isFinite)) {
    fail('baseRadiusMm', '凸轮采样法向/接触/曲率超出有限范围，不能返回NaN运行姿态');
  }
  return {
    angleRad: angle,
    phase,
    liftMm: s,
    derivativeMmPerRad: v,
    secondDerivativeMmPerRad2: a,
    thirdDerivativeMmPerRad3: j,
    rollerCenterWorldMm: [0, r],
    camContactLocalMm: contact,
    contactNormalLocalUnit: normal,
    pressureAngleDeg: pressure,
    pitchCurvaturePerMm: curvature,
  };
}
export function sampleInlineRollerCam(
  input: InlineRollerCamParameters | GeneratedInlineRollerCam,
  angleRad: number,
): CamMotionSample {
  return sampleNormalized(normalized('parameters' in input ? input.parameters : input), angleRad);
}

/** Nominal manufacturable 2D cam. Curve error is bounded over whole intervals:
 * |C''| <= P2 + rr*(P3/rmin+3*P2²/rmin²), where P2 bounds |P''| and P3 |P'''|.
 * The unit-normal second derivative inequality does not rely on midpoint tests.
 * Conservative positive pitch curvature + rr*kmax<1 excludes offset cusps and
 * global self-intersection for this strictly convex closed inline profile.
 * Force closure on return is a SEPARATE requirement; no invisible spring exists.
 */
export function generateInlineRollerCam(input: InlineRollerCamParameters): GeneratedInlineRollerCam {
  const p = normalized(input);
  const rmin = p.baseRadiusMm + p.rollerRadiusMm;
  const rmax = rmin + p.liftMm;
  const spans = [
    { phase: 'rise' as const, deg: p.riseAngleDeg, moving: true },
    { phase: 'high-dwell' as const, deg: p.highDwellAngleDeg, moving: false },
    { phase: 'return' as const, deg: p.returnAngleDeg, moving: true },
    { phase: 'low-dwell' as const, deg: p.lowDwellAngleDeg, moving: false },
  ];
  const rates = spans.map((span) => {
    const beta = deg(span.deg);
    return {
      v: span.moving ? (2 * p.liftMm) / beta : 0,
      a: span.moving ? (TAU * p.liftMm) / beta ** 2 : 0,
      j: span.moving ? (TAU ** 2 * p.liftMm) / beta ** 3 : 0,
    };
  });
  const vmax = Math.max(...rates.map((rate) => rate.v));
  const amax = Math.max(...rates.map((rate) => rate.a));
  const convexity = rmin ** 2 - rmax * amax;
  const kmax = (rmax ** 2 + 2 * vmax ** 2 + rmax * amax) / rmin ** 3;
  const regularity = 1 - p.rollerRadiusMm * kmax;
  if (![rmax, vmax, amax, convexity, kmax, regularity].every(Number.isFinite)) {
    fail('baseRadiusMm', '凸轮派生尺寸或导数超出有限范围');
  }
  if (convexity <= 0 || regularity <= 0) {
    fail(
      'rollerRadiusMm',
      '未证明整个周期凸轮曲率和滚轮法线偏置无根切/尖点，请增大基圆、延长升回程角或缩小滚轮',
      [
        {
          code: 'CAM_CURVATURE_UNCERTIFIED',
          severity: 'error',
          message: '全区间保守曲率界未通过；采样看起来平滑不能替代无根切证明',
        },
      ],
    );
  }
  const pressureBound = (Math.atan(vmax / rmin) * 180) / Math.PI;
  const diagnostics: Diagnostic[] = [];
  const certified = pressureBound <= p.maximumPressureAngleDeg;
  if (!certified) {
    diagnostics.push({
      code: 'CAM_PRESSURE_ANGLE_UNCERTIFIED',
      severity: 'warning',
      message: '完整周期压力角保守上界超过指定阈值；未按少量采样把该凸轮视为通过',
    });
  }
  diagnostics.push({
    code: 'CAM_FORCE_CLOSURE_UNPROVEN',
    severity: 'warning',
    message:
      '回程必须明确采用可制造的重力回位、板件闭合槽或其它已设计约束；当前外凸轮/滚轮轮廓不证明回位力和受载跟随，未加入隐藏弹簧或购入轴承',
  });
  const outline: Vec2[] = [];
  const segments: CamCurveSegment[] = [];
  let start = 0;
  let maxError = 0;
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i];
    const beta = deg(span.deg);
    if (!beta) {
      continue;
    }
    const { v, a, j } = rates[i];
    const boundP2 = rmax + 2 * v + a;
    const boundP3 = rmax + 3 * v + 3 * a + j;
    const boundC2 = boundP2 + p.rollerRadiusMm * (boundP3 / rmin + (3 * boundP2 ** 2) / rmin ** 2);
    const n = Math.max(1, Math.ceil(beta * Math.sqrt(boundC2 / (8 * p.chordToleranceMm))));
    if (!Number.isFinite(n) || outline.length + n > 1000000) {
      fail('chordToleranceMm', '所选尺寸/精度超过一百万轮廓点，不会静默降低精度');
    }
    if (!outline.length) {
      outline.push(sampleNormalized(p, start).camContactLocalMm);
    }
    const startIndex = outline.length - 1;
    for (let j = 1; j <= n; j++) {
      outline.push(sampleNormalized(p, start + (beta * j) / n).camContactLocalMm);
    }
    const error = (boundC2 * (beta / n) ** 2) / 8;
    maxError = Math.max(maxError, error);
    segments.push({
      phase: span.phase,
      startIndex,
      endIndex: outline.length - 1,
      angleStartRad: start,
      angleEndRad: start + beta,
      secondDerivativeBoundMmPerRad2: boundC2,
      certifiedChordErrorMm: error,
    });
    start += beta;
  }
  outline.pop();
  segments.at(-1)!.endIndex = 0;
  let holeError = 0;
  const holes: Vec2[][] = [];
  if (p.boreDiameterMm) {
    const radius = p.boreDiameterMm / 2;
    const n = Math.max(12, Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - p.chordToleranceMm / radius))));
    if (!Number.isFinite(n) || outline.length + n > 1000000) {
      fail('chordToleranceMm', '所选轴孔精度超过一百万轮廓点');
    }
    holes.push(
      Array.from({ length: n }, (_, i): Vec2 => [
        radius * Math.cos((-TAU * i) / n),
        radius * Math.sin((-TAU * i) / n),
      ]),
    );
    holeError = radius * (1 - Math.cos(Math.PI / n));
  }
  return {
    ...normalizeProfile({ outline, holes }),
    parameters: p,
    nominalOutline: outline,
    segments,
    generatorVersion: 'inline-roller-cycloidal-normal-offset/1',
    diagnostics,
    geometryCertification: {
      status: certified ? 'passed' : 'incomplete',
      scope:
        '标准共线外凸轮与规定中心轨迹的滚轮：解析全周期压力角上界、严格凸性、法线偏置无尖点与整段离散误差；不证明回程力闭合、实际板件销轴/滑轨支撑、受载或生产放行。',
    },
    metrics: {
      maximumLiftMm: p.liftMm,
      maximumLiftDerivativeMmPerRad: vmax,
      maximumLiftAccelerationMmPerRad2: amax,
      certifiedMaximumPressureAngleDeg: pressureBound,
      minimumPitchCurvatureRadiusBoundMm: 1 / kmax,
      minimumOffsetRegularity: regularity,
      minimumConvexityNumeratorBoundMm2: convexity,
      certifiedMaxChordErrorMm: Math.max(maxError, holeError),
      boreLigamentBoundMm: p.baseRadiusMm - p.boreDiameterMm / 2 - p.chordToleranceMm,
      maximumRadiusBoundMm: rmax + p.rollerRadiusMm,
    },
  };
}

export interface BoardRollerFollowerParameters {
  rollerRadiusMm: number;
  pinHoleDiameterMm: number;
  carriageWidthMm?: number;
  carriageLengthMm?: number;
  minimumBridgeMm?: number;
  chordToleranceMm?: number;
}
/** Real two Part cut profiles: free roller and rigid carriage. They require
 * separate thickness layers, an existing all-board journal pin, collars and a
 * slider guide. No invisible cylinder/ball bearing or false roller glue joint.
 */
export function generateBoardRollerFollower(input: BoardRollerFollowerParameters) {
  const p: Required<BoardRollerFollowerParameters> = {
    ...input,
    carriageWidthMm: input.carriageWidthMm ?? 12,
    carriageLengthMm: input.carriageLengthMm ?? 30,
    minimumBridgeMm: input.minimumBridgeMm ?? 1,
    chordToleranceMm: input.chordToleranceMm ?? 0.01,
  };
  if (
    !Object.values(p).every(Number.isFinite) ||
    p.rollerRadiusMm <= 0 ||
    p.pinHoleDiameterMm <= 0 ||
    p.minimumBridgeMm <= 0 ||
    p.chordToleranceMm <= 0 ||
    p.chordToleranceMm > Math.min(p.rollerRadiusMm, p.pinHoleDiameterMm / 2) * 0.1
  ) {
    fail('rollerRadiusMm', '板件滚轮/销孔/采样精度参数无效');
  }
  const bore = p.pinHoleDiameterMm / 2;
  const margin = p.minimumBridgeMm + 2 * p.chordToleranceMm;
  if (
    p.rollerRadiusMm - bore <= margin ||
    p.carriageWidthMm / 2 - bore <= margin ||
    p.carriageLengthMm < p.carriageWidthMm
  ) {
    fail('pinHoleDiameterMm', '滚轮或从动板的销孔材料桥不足，或从动板长度不足');
  }
  const circle = (radius: number) => {
    const n = Math.max(12, Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - p.chordToleranceMm / radius))));
    if (!Number.isFinite(n) || n > 1000000) {
      fail('chordToleranceMm', '滚轮精度超过一百万轮廓点');
    }
    return Array.from({ length: n }, (_, i): Vec2 => [
      radius * Math.cos((TAU * i) / n),
      radius * Math.sin((TAU * i) / n),
    ]);
  };
  const roller = normalizeProfile({ outline: circle(p.rollerRadiusMm), holes: [circle(bore)] });
  const w = p.carriageWidthMm / 2;
  const carriage = normalizeProfile({
    outline: [
      [-w, -w],
      [w, -w],
      [w, p.carriageLengthMm],
      [-w, p.carriageLengthMm],
    ],
    holes: [circle(bore)],
  });
  return {
    parameters: p,
    roller,
    carriage,
    interfaces: {
      rollerPinLocalMm: [0, 0] as Vec2,
      carriagePinLocalMm: [0, 0] as Vec2,
      requiresSeparateBoardLayers: true as const,
      attachment: 'revolute-board-journal' as const,
    },
    diagnostics: [
      {
        code: 'ROLLER_FOLLOWER_ASSEMBLY_PENDING',
        severity: 'warning' as const,
        message:
          '两个真实板件必须在不同板层用已设计的板轴/限位圈连接，滚轮可转动、从动板接真实滑轨；本刀模不伪造固定胶接或自动声明生产通过',
      },
    ],
  };
}
