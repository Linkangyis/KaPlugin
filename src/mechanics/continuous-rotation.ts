import polygonClipping from 'polygon-clipping';
import { normalizeProfile, pointInRing, signedArea } from '../core/geometry';
import { EditorError, type Vec2 } from '../core/types';
import { spatialTree, visitNearestPairs, type SpatialBox } from '../core/spatial-index';

/** A bounded planar proof for affine rotation about fixed, parallel axes. Not a 3D sweep. */
export interface RotatingProfile2D {
  id: string;
  outline: Vec2[];
  holes: Vec2[][];
  center: Vec2;
  initialAngleRad: number;
  angleDeltaRad: number;
}
export interface RotationInspectionOptions {
  requiredClearanceMm?: number;
  maxIntervals?: number;
  maxDepth?: number;
  cancelled?: () => boolean;
}
export interface RotationInspection {
  status: 'passed' | 'failed' | 'incomplete' | 'cancelled';
  partIds: [string, string];
  checkedRange: [number, number];
  visitedIntervals: number;
  certifiedIntervals: number;
  minimumMeasuredGapMm: number;
  guaranteedClearanceMm: number | null;
  witness?: { parameter: number; intersectionAreaMm2: number; gapMm: number };
  reason?: string;
  scope: string;
}
type Profile = { outline: Vec2[]; holes: Vec2[][] };
interface Edge {
  a: Vec2;
  b: Vec2;
  box: SpatialBox;
}
const EPS = 1e-10;
const scope =
  '固定平行轴、同层二维实体、角度随参数线性变化的完整区间证明；每个区间以真实边界距离减去旋转最大位移界，不用稀疏帧冒充连续通过。未覆盖轴移动、三维非平行轴、接触摩擦和材料强度。';

function at(input: RotatingProfile2D, profile: Profile, u: number): Profile {
  // Reduce the initial pose before adding an advance: a huge initial angle must not
  // swallow a small, physically meaningful motion through floating-point addition.
  const phase = Math.atan2(Math.sin(input.initialAngleRad), Math.cos(input.initialAngleRad));
  const angle = phase + input.angleDeltaRad * u;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const ring = (points: Vec2[]): Vec2[] =>
    points.map(([x, y]) => [input.center[0] + x * c - y * s, input.center[1] + x * s + y * c]);
  return { outline: ring(profile.outline), holes: profile.holes.map(ring) };
}
function edges(profile: Profile): Edge[] {
  return [profile.outline, ...profile.holes].flatMap((ring) =>
    ring.map((a, i) => {
      const b = ring[(i + 1) % ring.length];
      return {
        a,
        b,
        box: {
          min: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), 0],
          max: [Math.max(a[0], b[0]), Math.max(a[1], b[1]), 0],
        },
      };
    }),
  );
}
function pointSegmentDistanceSquared(p: Vec2, a: Vec2, b: Vec2) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = dx * dx + dy * dy;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length));
  return (p[0] - a[0] - t * dx) ** 2 + (p[1] - a[1] - t * dy) ** 2;
}
function segmentDistanceSquared(a: Edge, b: Edge) {
  const cross = (x: Vec2, y: Vec2, p: Vec2) => (y[0] - x[0]) * (p[1] - x[1]) - (y[1] - x[1]) * (p[0] - x[0]);
  const s1 = cross(a.a, a.b, b.a);
  const s2 = cross(a.a, a.b, b.b);
  const s3 = cross(b.a, b.b, a.a);
  const s4 = cross(b.a, b.b, a.b);
  if (s1 * s2 < 0 && s3 * s4 < 0) {
    return 0;
  }
  return Math.min(
    pointSegmentDistanceSquared(a.a, b.a, b.b),
    pointSegmentDistanceSquared(a.b, b.a, b.b),
    pointSegmentDistanceSquared(b.a, a.a, a.b),
    pointSegmentDistanceSquared(b.b, a.a, a.b),
  );
}
function inMaterial(p: Vec2, shape: Profile) {
  return pointInRing(p, shape.outline) > 0 && shape.holes.every((hole) => pointInRing(p, hole) < 0);
}
function separation(a: Profile, b: Profile) {
  const ea = edges(a);
  const eb = edges(b);
  const ta = spatialTree(ea, (e) => e.box);
  const tb = spatialTree(eb, (e) => e.box);
  let best = Infinity;
  visitNearestPairs(
    ta,
    tb,
    (edge) => edge.box,
    () => best,
    (x, y) => {
      best = Math.min(best, segmentDistanceSquared(x, y));
    },
  );
  // If boundaries do not meet, a connected material can only overlap by containment.
  const contained = inMaterial(a.outline[0], b) || inMaterial(b.outline[0], a);
  if (best <= EPS * EPS || contained) {
    const polygons = polygonClipping.intersection([a.outline, ...a.holes], [b.outline, ...b.holes]);
    const intersectionAreaMm2 = polygons.reduce(
      (total, polygon) =>
        total +
        polygon.reduce((sum, ring, i) => sum + (i === 0 ? 1 : -1) * Math.abs(signedArea(ring as Vec2[])), 0),
      0,
    );
    if (intersectionAreaMm2 > 0) {
      return { gapMm: 0, intersectionAreaMm2 };
    }
    // A containment predicate that cannot be confirmed by clipping stays unresolved.
    // Boundary distance alone could otherwise green-light a very small solid inside another.
    if (contained) {
      return { gapMm: 0, intersectionAreaMm2: 0 };
    }
  }
  return { gapMm: Math.sqrt(best), intersectionAreaMm2: 0 };
}

export function inspectRotatingProfiles(
  a: RotatingProfile2D,
  b: RotatingProfile2D,
  options: RotationInspectionOptions = {},
): RotationInspection {
  const clearance = options.requiredClearanceMm ?? 0;
  const maxIntervals = options.maxIntervals ?? 65536;
  const maxDepth = options.maxDepth ?? 40;
  if (
    a.id === b.id ||
    !a.id ||
    !b.id ||
    ![
      ...a.center,
      ...b.center,
      a.initialAngleRad,
      b.initialAngleRad,
      a.angleDeltaRad,
      b.angleDeltaRad,
      clearance,
    ].every(Number.isFinite) ||
    clearance < 0 ||
    !Number.isSafeInteger(maxIntervals) ||
    maxIntervals < 1 ||
    !Number.isSafeInteger(maxDepth) ||
    maxDepth < 1 ||
    maxDepth > 52
  ) {
    throw new EditorError('INVALID_ROTATION_CHECK', '转动检查的坐标、角度、间隙或计算范围无效');
  }
  const pa = normalizeProfile(a);
  const pb = normalizeProfile(b);
  const radiusA = pa.outline.reduce((r, [x, y]) => Math.max(r, Math.hypot(x, y)), 0);
  const radiusB = pb.outline.reduce((r, [x, y]) => Math.max(r, Math.hypot(x, y)), 0);
  // Every point stays within 2R sin(half-angle/2) of the midpoint pose (at most 2R).
  const movement = (radius: number, delta: number, width: number) =>
    2 * radius * Math.sin(Math.min((Math.abs(delta) * width) / 4, Math.PI / 2));
  const numericUncertaintyMm =
    32 *
    Number.EPSILON *
    (radiusA * (1 + Math.abs(a.angleDeltaRad)) +
      radiusB * (1 + Math.abs(b.angleDeltaRad)) +
      Math.hypot(...a.center) +
      Math.hypot(...b.center));
  const result: RotationInspection = {
    status: 'passed',
    partIds: [a.id, b.id],
    checkedRange: [0, 1],
    visitedIntervals: 0,
    certifiedIntervals: 0,
    minimumMeasuredGapMm: Infinity,
    guaranteedClearanceMm: Infinity,
    scope,
  };
  const check = (u: number) => {
    const state = separation(at(a, pa, u), at(b, pb, u));
    result.minimumMeasuredGapMm = Math.min(result.minimumMeasuredGapMm, state.gapMm);
    if (state.intersectionAreaMm2 > 0 || state.gapMm + EPS < clearance) {
      result.status = 'failed';
      result.guaranteedClearanceMm = null;
      result.witness = { parameter: u, ...state };
      result.reason =
        state.intersectionAreaMm2 > 0 ? '完整转动区间内存在真实材料交叠' : '完整转动区间内的材料间隙不足';
    }
    return state;
  };
  for (const u of [0, 1]) {
    check(u);
    if (result.status === 'failed') {
      return result;
    }
  }
  const pending = [{ lo: 0, hi: 1, depth: 0 }];
  while (pending.length) {
    if (options.cancelled?.()) {
      result.status = 'cancelled';
      result.reason = '用户取消完整区间检查';
      break;
    }
    if (result.visitedIntervals >= maxIntervals) {
      result.status = 'incomplete';
      result.reason = '尚未证明全部区间；需要增加计算预算或修正接触/间隙';
      break;
    }
    const interval = pending.pop()!;
    const width = interval.hi - interval.lo;
    const midpoint = (interval.lo + interval.hi) / 2;
    result.visitedIntervals++;
    const state = check(midpoint);
    if (result.status === 'failed') {
      return result;
    }
    const bound =
      movement(radiusA, a.angleDeltaRad, width) +
      movement(radiusB, b.angleDeltaRad, width) +
      numericUncertaintyMm;
    const certifiedGap = state.gapMm - bound;
    if (certifiedGap > clearance + EPS) {
      result.certifiedIntervals++;
      result.guaranteedClearanceMm = Math.min(result.guaranteedClearanceMm!, certifiedGap);
      continue;
    }
    if (interval.depth >= maxDepth) {
      result.status = 'incomplete';
      result.reason = '零间隙接触或未决区间无法证明分离；不能视为通过';
      break;
    }
    pending.push(
      { lo: midpoint, hi: interval.hi, depth: interval.depth + 1 },
      { lo: interval.lo, hi: midpoint, depth: interval.depth + 1 },
    );
  }
  if (result.status !== 'passed') {
    result.guaranteedClearanceMm = null;
  }
  return result;
}
