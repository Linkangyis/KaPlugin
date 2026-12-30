import { normalizeProfile } from '../core/geometry';
import { EditorError, type Diagnostic, type Vec2 } from '../core/types';
import {
  inspectRotatingProfiles,
  type RotationInspection,
  type RotationInspectionOptions,
} from './continuous-rotation';
import type { GeneratedSpurGear } from './gear-profile';

export interface RackProfileParameters {
  teeth: number;
  moduleMm: number;
  pressureAngleDeg?: number;
  profileShift?: number;
  backlashMm?: number;
  backingDepthMm?: number;
  minimumFeatureMm?: number;
  minimumBridgeMm?: number;
  chordToleranceMm?: number;
  mountingHoles?: { center: Vec2; diameterMm: number }[];
}
export interface GeneratedRackProfile {
  outline: Vec2[];
  holes: Vec2[][];
  parameters: Required<RackProfileParameters>;
  metrics: {
    lengthMm: number;
    pitchMm: number;
    basePitchMm: number;
    pitchToothThicknessMm: number;
    tipToothThicknessMm: number;
    rootToothThicknessMm: number;
    rootSpaceMm: number;
    backingDepthMm: number;
    certifiedMaxChordErrorMm: number;
    toothCenterOffsetsMm: number[];
  };
  generatorVersion: 'standard-straight-rack/1';
  diagnostics: Diagnostic[];
}
const fail = (field: string, message: string): never => {
  throw new EditorError('INVALID_RACK_PARAMETERS', message, { field });
};
const TAU = 2 * Math.PI;

/** Standard unshifted rack. Local pitch line is y=0, teeth point +y, travel is +x.
 * True straight working faces; no mesh-only approximation or kerf compensation.
 * p=pi*m, h_a=m, h_f=1.25*m; circular backlash is shared with a mating pinion.
 * https://khkgears.net/new/gear_knowledge/gear_technical_reference/calculation_gear_dimensions.html
 * https://www.sdp-si.com/D815/D815-Technical-Section.pdf (rack/pinion geometry).
 */
export function generateRackProfile(input: RackProfileParameters): GeneratedRackProfile {
  const p: Required<RackProfileParameters> = {
    teeth: input.teeth,
    moduleMm: input.moduleMm,
    pressureAngleDeg: input.pressureAngleDeg ?? 20,
    profileShift: input.profileShift ?? 0,
    backlashMm: input.backlashMm ?? 0,
    backingDepthMm: input.backingDepthMm ?? 8,
    minimumFeatureMm: input.minimumFeatureMm ?? 0.2,
    minimumBridgeMm: input.minimumBridgeMm ?? 1,
    chordToleranceMm: input.chordToleranceMm ?? 0.01,
    mountingHoles: (input.mountingHoles ?? []).map((h) => ({
      center: [...h.center] as Vec2,
      diameterMm: h.diameterMm,
    })),
  };
  for (const [field, value] of Object.entries(p)) {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      fail(field, `齿条参数 ${field} 必须有限`);
    }
  }
  if (!Number.isSafeInteger(p.teeth) || p.teeth < 1 || p.teeth > 100000) {
    fail('teeth', '齿条齿数必须为1至100000的整数');
  }
  const { moduleMm: m, chordToleranceMm: tol, minimumFeatureMm: feature, minimumBridgeMm: bridge } = p;
  if (m <= 0 || p.pressureAngleDeg < 14.5 || p.pressureAngleDeg > 30) {
    fail('moduleMm', '模数必须大于零，压力角支持14.5°至30°');
  }
  if (p.profileShift !== 0) {
    fail('profileShift', '当前齿条纯核心仅支持零变位，不能借用未验证的变位装配公式');
  }
  if (tol <= 0 || tol > m * 0.1 || feature <= 0 || bridge <= 0 || p.backlashMm < 0) {
    fail('chordToleranceMm', '误差、最小特征和桥宽必须为正数；误差不得超过模数10%，侧隙不能为负');
  }
  if (p.backingDepthMm < bridge + 2 * tol) {
    fail('backingDepthMm', '齿条背板小于要求的实际最小桥宽及轮廓误差裕量');
  }
  const pitch = Math.PI * m;
  const tangent = Math.tan((p.pressureAngleDeg * Math.PI) / 180);
  const s = pitch / 2 - p.backlashMm / 2;
  const tip = s - 2 * m * tangent;
  const root = s + 2 * 1.25 * m * tangent;
  const rootSpace = pitch - root;
  if (tip <= Math.max(feature + 2 * tol, 4 * tol)) {
    fail('backlashMm', '齿条齿顶过尖/过薄，未达到最小可制造特征');
  }
  if (root <= bridge + 2 * tol || rootSpace <= Math.max(feature + 2 * tol, 4 * tol)) {
    fail('pressureAngleDeg', '齿根桥宽不足或相邻齿根之间的切口过窄');
  }
  const length = p.teeth * pitch;
  const yRoot = -1.25 * m;
  const yBottom = yRoot - p.backingDepthMm;
  if (![length, yBottom, tip, root].every(Number.isFinite)) {
    fail('moduleMm', '尺寸超出有限几何范围');
  }
  const outline: Vec2[] = [
    [-length / 2, yBottom],
    [length / 2, yBottom],
    [length / 2, yRoot],
  ];
  const centers = Array.from({ length: p.teeth }, (_, i) => (i - (p.teeth - 1) / 2) * pitch);
  // Trace right-to-left to give the finished material a CCW outer boundary.
  for (const x of [...centers].reverse()) {
    outline.push([x + root / 2, yRoot], [x + tip / 2, m], [x - tip / 2, m], [x - root / 2, yRoot]);
  }
  outline.push([-length / 2, yRoot]);
  let chordError = 0;
  let pointCount = outline.length;
  const holes = p.mountingHoles.map((hole, index) => {
    const [x, y] = hole.center;
    const r = hole.diameterMm / 2;
    if (![x, y, r].every(Number.isFinite) || r <= 0) {
      fail('mountingHoles', `第${index + 1}个安装孔无效`);
    }
    // All mounting holes are in the complete solid backing rectangle, never
    // guessed inside tooth valleys. Account for polygonal-circle chord error.
    if (Math.min(x + length / 2, length / 2 - x, y - yBottom, yRoot - y) < r + bridge + tol) {
      fail('mountingHoles', `第${index + 1}个孔到背板边界/齿根的材料桥不足`);
    }
    for (let i = 0; i < index; i++) {
      if (
        Math.hypot(x - p.mountingHoles[i].center[0], y - p.mountingHoles[i].center[1]) <
        r + p.mountingHoles[i].diameterMm / 2 + bridge + 2 * tol
      ) {
        fail('mountingHoles', '安装孔之间的材料桥不足');
      }
    }
    const n = Math.max(12, Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - tol / r))));
    pointCount += n;
    if (!Number.isFinite(n) || pointCount > 1000000) {
      fail('chordToleranceMm', '所选尺寸/精度超过一百万轮廓点，不会静默降低精度');
    }
    chordError = Math.max(chordError, r * (1 - Math.cos(Math.PI / n)));
    return Array.from({ length: n }, (_, i): Vec2 => [
      x + r * Math.cos((-TAU * i) / n),
      y + r * Math.sin((-TAU * i) / n),
    ]);
  });
  return {
    ...normalizeProfile({ outline, holes }),
    parameters: p,
    metrics: {
      lengthMm: length,
      pitchMm: pitch,
      basePitchMm: pitch * Math.cos((p.pressureAngleDeg * Math.PI) / 180),
      pitchToothThicknessMm: s,
      tipToothThicknessMm: tip,
      rootToothThicknessMm: root,
      rootSpaceMm: rootSpace,
      backingDepthMm: p.backingDepthMm,
      certifiedMaxChordErrorMm: chordError,
      toothCenterOffsetsMm: centers,
    },
    generatorVersion: 'standard-straight-rack/1',
    diagnostics: [
      {
        code: 'RACK_PRODUCTION_SCOPE',
        severity: 'info',
        message:
          '生成未补刀缝的真实标准齿条刀模；最小桥/特征阈值须来自实际板材。尚不证明胶接、受载强度、滑轨约束和有限齿条端部行程。',
      },
    ],
  };
}

export interface RackPinionInspectionOptions extends RotationInspectionOptions {
  inputAngleDeltaRad?: number;
  initialPinionAngleRad?: number;
  pinionHeightMm?: number;
}
/** Fixed pinion axis with a FINITE rack in prescribed straight translation.
 * At each midpoint use actual material separation, subtract the pointwise
 * maximum rotational displacement and half the rack's affine displacement.
 * This certifies each whole interval; it is not a frame sampling pass.
 */
export function inspectRackPinionPair(
  rack: GeneratedRackProfile,
  pinion: GeneratedSpurGear,
  options: RackPinionInspectionOptions = {},
): RotationInspection {
  const a = rack.parameters;
  const b = pinion.parameters;
  if (a.moduleMm !== b.moduleMm || a.pressureAngleDeg !== b.pressureAngleDeg || b.profileShift !== 0) {
    throw new EditorError('RACK_PAIR_UNSUPPORTED', '当前标准齿条要求相同模数/压力角及零变位外齿轮');
  }
  const rp = pinion.metrics.pitchDiameterMm / 2;
  const delta = options.inputAngleDeltaRad ?? TAU / b.teeth;
  const initialPhase =
    options.initialPinionAngleRad ??
    -Math.PI / 2 + Math.PI / b.teeth + (a.teeth % 2 ? 0 : rack.metrics.pitchMm / (2 * rp));
  // Normalize BEFORE adding motion: a huge initial angle must not swallow a
  // small but meaningful phase advance through floating-point addition.
  const phase = Math.atan2(Math.sin(initialPhase), Math.cos(initialPhase));
  const height = options.pinionHeightMm ?? rp;
  const travel = rp * delta;
  const radius = pinion.metrics.outerDiameterMm / 2;
  const clearance = options.requiredClearanceMm ?? 0;
  const budget = options.maxIntervals ?? 65536;
  const depthLimit = options.maxDepth ?? 40;
  if (
    ![delta, initialPhase, phase, height, travel, clearance].every(Number.isFinite) ||
    height <= 0 ||
    clearance < 0 ||
    !Number.isSafeInteger(budget) ||
    budget < 1 ||
    !Number.isSafeInteger(depthLimit) ||
    depthLimit < 1 ||
    depthLimit > 52
  ) {
    throw new EditorError('INVALID_RACK_PAIR_CHECK', '齿条配对运动、间隙或预算无效');
  }
  const report: RotationInspection = {
    status: 'passed',
    partIds: ['rack', 'pinion'],
    checkedRange: [0, 1],
    visitedIntervals: 0,
    certifiedIntervals: 0,
    minimumMeasuredGapMm: Infinity,
    guaranteedClearanceMm: Infinity,
    scope:
      '真实有限齿条平移与固定平行轴外齿轮的同层二维材料完整区间，按中点材料间距减旋转/直线位移界认证；不证明驱动力、木料强度、滑轨/轴座和有限行程支撑。',
  };
  // Keep the complete pinion projection plus one tooth pitch within the toothed
  // interval at BOTH travel extrema. Otherwise separation could mean that the
  // finite rack simply left the mesh. We deliberately use a conservative limit.
  if (Math.abs(travel) + radius + rack.metrics.pitchMm > rack.metrics.lengthMm / 2) {
    report.status = 'incomplete';
    report.guaranteedClearanceMm = null;
    report.minimumMeasuredGapMm = 0;
    report.reason = '有限齿条端部不能覆盖整个输入行程的有效啮合区；材料未交叠也不能视为持续传动通过';
    return report;
  }
  const at = (u: number) => {
    const check = inspectRotatingProfiles(
      {
        id: 'rack',
        outline: rack.outline,
        holes: rack.holes,
        center: [travel * u, 0],
        initialAngleRad: 0,
        angleDeltaRad: 0,
      },
      {
        id: 'pinion',
        outline: pinion.outline,
        holes: pinion.holes,
        center: [0, height],
        initialAngleRad: phase + delta * u,
        angleDeltaRad: 0,
      },
    );
    report.minimumMeasuredGapMm = Math.min(report.minimumMeasuredGapMm, check.minimumMeasuredGapMm);
    if (check.status === 'failed' || check.minimumMeasuredGapMm + 1e-10 < clearance) {
      report.status = 'failed';
      report.guaranteedClearanceMm = null;
      report.witness = {
        parameter: u,
        intersectionAreaMm2: check.witness?.intersectionAreaMm2 ?? 0,
        gapMm: check.minimumMeasuredGapMm,
      };
      report.reason = '齿条与外轮完整行程内存在材料交叠或间隙不足';
    }
    return check.minimumMeasuredGapMm;
  };
  at(0);
  at(1);
  if (report.status === 'failed') {
    return report;
  }
  const pending = [{ lo: 0, hi: 1, depth: 0 }];
  const numeric =
    64 *
    Number.EPSILON *
    (rack.metrics.lengthMm + Math.abs(height) + radius * (1 + Math.abs(delta)) + Math.abs(travel));
  while (pending.length) {
    if (options.cancelled?.()) {
      report.status = 'cancelled';
      report.reason = '用户取消连续配对检查';
      break;
    }
    if (report.visitedIntervals >= budget) {
      report.status = 'incomplete';
      report.reason = '连续配对预算不足，未决区间不能视为通过';
      break;
    }
    const interval = pending.pop()!;
    const width = interval.hi - interval.lo;
    report.visitedIntervals++;
    const gap = at((interval.lo + interval.hi) / 2);
    if ((report.status as RotationInspection['status']) === 'failed') {
      return report;
    }
    const bound =
      2 * radius * Math.sin(Math.min((Math.abs(delta) * width) / 4, Math.PI / 2)) +
      (Math.abs(travel) * width) / 2 +
      numeric;
    const certified = gap - bound;
    if (certified > clearance + 1e-10) {
      report.certifiedIntervals++;
      report.guaranteedClearanceMm = Math.min(report.guaranteedClearanceMm!, certified);
      continue;
    }
    if (interval.depth >= depthLimit) {
      report.status = 'incomplete';
      report.reason = '零间隙接触或连续配对区间未决，不能视为通过';
      break;
    }
    pending.push(
      { lo: interval.lo, hi: (interval.lo + interval.hi) / 2, depth: interval.depth + 1 },
      { lo: (interval.lo + interval.hi) / 2, hi: interval.hi, depth: interval.depth + 1 },
    );
  }
  if (report.status !== 'passed') {
    report.guaranteedClearanceMm = null;
  }
  return report;
}
